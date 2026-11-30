/**
 * Adaptador de sala sobre un socket inyectado. No referencia WebSocket global:
 * funciona con un WebSocket del navegador, un socket de `ws` o un mock en Node.
 */
import type { InputFrame } from '../input/virtual.js';
import {
  NET_VERSION,
  ProtocolError,
  encode,
  parseServerMessage,
  type ClientMessage,
  type ErrorMessage,
  type JoinedMessage,
  type PlayerInfo,
  type ServerMessage,
} from './protocol.js';
import { createLockstep, type DesyncReport, type LockstepController } from './lockstep.js';

export type NetSocketEvent = 'message' | 'close' | 'error';

export interface NetSocket {
  send(data: string): void;
  close(): void;
  /** OPEN=1 en el WebSocket del navegador y en `ws`. Opcional para mocks. */
  readonly readyState?: number;
  addEventListener?(type: NetSocketEvent, listener: (event: { data?: unknown }) => void): void;
  removeEventListener?(type: NetSocketEvent, listener: (event: { data?: unknown }) => void): void;
  on?(event: NetSocketEvent, listener: (...args: unknown[]) => void): void;
  off?(event: NetSocketEvent, listener: (...args: unknown[]) => void): void;
}

export type RoomClientState = 'idle' | 'hello' | 'joining' | 'joined' | 'closed';

export interface RoomClientConfig {
  readonly socket: NetSocket;
  readonly name: string;
  readonly code: string;
  readonly role?: 'player' | 'spectator';
  readonly delay?: 2 | 3;
  readonly hashInterval?: number;
  onJoined?(message: JoinedMessage): void;
  onPeerJoined?(player: PlayerInfo, tick: number): void;
  onPeerLeft?(id: string): void;
  onDesync?(report: DesyncReport): void;
  onError?(error: ErrorMessage): void;
}

export interface RoomClient {
  readonly state: RoomClientState;
  readonly id: string | undefined;
  readonly joined: JoinedMessage | undefined;
  readonly lockstep: LockstepController | undefined;
  hello(): void;
  join(): void;
  /** Parsea, valida y enruta un mensaje del servidor. Nunca lanza. */
  handleMessage(raw: unknown): ServerMessage | undefined;
  /** Devuelve el tick destino, o undefined si no se puede enviar. */
  submitInput(currentTick: number, actions: InputFrame): number | undefined;
  /** Registra y envía el hash local; devuelve un desync si corresponde. */
  recordHash(tick: number, value: string): DesyncReport | undefined;
  /** Reinicia cinta y hashes conservando el roster (R5/R6). */
  reset(): void;
  leave(): void;
  close(): void;
}

/** Acepta texto JSON, objetos del navegador ({ data }) y vistas de bytes de Node. */
function decodePayload(raw: unknown): unknown {
  let payload = raw;
  for (let i = 0; i < 2 && typeof payload === 'object' && payload !== null && 'data' in payload; i++) {
    payload = (payload as { data: unknown }).data;
  }
  if (typeof payload !== 'string') {
    if (ArrayBuffer.isView(payload) && !(payload instanceof DataView)) {
      const bytes = new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
      return JSON.parse([...bytes].map((byte) => String.fromCharCode(byte)).join('')) as unknown;
    }
    return payload;
  }
  return JSON.parse(payload) as unknown;
}

export function createRoomClient(config: RoomClientConfig): RoomClient {
  let state: RoomClientState = 'idle';
  let id: string | undefined;
  let joined: JoinedMessage | undefined;
  let lockstep: LockstepController | undefined;
  /** Tick autoritativo recibido en `peer-joined`, por si llega antes que el snapshot. */
  const peerJoinTicks = new Map<string, number>();
  let detach: (() => void) | undefined;

  /** Igual que eventFanout: un callback defectuoso no debe romper el socket. */
  const safeCall = <T, U = undefined>(
    callback: ((value: T, extra: U) => void) | undefined,
    value: T,
    extra?: U,
  ): void => {
    if (callback === undefined) return;
    try {
      callback(value, extra as U);
    } catch {
      // Se reporta el error al consumidor; el transporte sigue vivo.
    }
  };

  const detachAll = (): void => {
    detach?.();
    detach = undefined;
  };

  const onRemoteClose = (): void => {
    if (state === 'closed') return;
    state = 'closed';
    lockstep?.reset();
    lockstep = undefined;
    joined = undefined;
    peerJoinTicks.clear();
    detachAll();
  };

  const send = (message: ClientMessage): void => {
    if (state === 'closed' || state === 'idle') return;
    if (config.socket.readyState !== undefined && config.socket.readyState !== 1) return;
    try {
      config.socket.send(encode(message));
    } catch {
      onRemoteClose();
    }
  };

  const reportError = (code: string, message: string): void => {
    safeCall(config.onError, { v: NET_VERSION, t: 'error', code, message });
  };

  const handleMessage = (raw: unknown): ServerMessage | undefined => {
    if (state === 'closed') return undefined;
    let message: ServerMessage;
    try {
      message = parseServerMessage(decodePayload(raw));
    } catch (error) {
      reportError(
        error instanceof ProtocolError ? error.code : 'bad-message',
        error instanceof Error ? error.message : 'mensaje inválido',
      );
      return undefined;
    }

    switch (message.t) {
      case 'welcome':
        id = message.id;
        state = 'hello';
        // El handshake es automático: welcome → join con el código configurado.
        api.join();
        break;
      case 'joined': {
        joined = message;
        state = 'joined';
        if (id === undefined) id = message.id;
        const players = message.players.filter((p) => p.role === 'player').map((p) => p.id);
        if (lockstep === undefined) {
          lockstep = createLockstep({
            players,
            localId: id,
            requireLocalInput: config.role !== 'spectator',
            ...(config.delay !== undefined ? { delay: config.delay } : {}),
            ...(config.hashInterval !== undefined ? { hashInterval: config.hashInterval } : {}),
            onInput: (tick, actions) => {
              if (config.role !== 'spectator') send({ v: NET_VERSION, t: 'input', tick, actions });
            },
            onDesync: (report) => safeCall(config.onDesync, report),
          });
        } else {
          // El snapshot se reenvía al añadir/unirse: conservar la cinta evita
          // perder frames que ya llegaron por el relay.
          for (const playerId of players) {
            if (!lockstep.players().includes(playerId)) {
              lockstep.addPlayer(playerId, peerJoinTicks.get(playerId) ?? 0);
            }
          }
        }
        safeCall(config.onJoined, message);
        break;
      }
      case 'peer-joined': {
        if (message.player.role === 'player') {
          // A-02: el servidor fecha el ingreso; ni `joinedAt` ni la base se
          // derivan del `lastAdvanced` local, que diverge entre clientes.
          peerJoinTicks.set(message.player.id, message.tick);
          lockstep?.alignBase(message.tick);
          lockstep?.addPlayer(message.player.id, message.tick);
        }
        safeCall(config.onPeerJoined, message.player, message.tick);
        if (joined !== undefined) {
          const list = message.player.role === 'player' ? joined.players : joined.spectators;
          const exists = list.some((player) => player.id === message.player.id);
          if (!exists) {
            joined =
              message.player.role === 'player'
                ? { ...joined, players: [...joined.players, message.player] }
                : { ...joined, spectators: [...joined.spectators, message.player] };
          }
        }
        break;
      }
      case 'peer-left':
        lockstep?.removePlayer(message.id);
        safeCall(config.onPeerLeft, message.id);
        if (joined !== undefined) {
          joined = {
            ...joined,
            players: joined.players.filter((player) => player.id !== message.id),
            spectators: joined.spectators.filter((player) => player.id !== message.id),
          };
        }
        break;
      case 'input':
        // El espectador también arma la cinta, pero no puede aportar input propio.
        // Un frame que llega antes que el `joined` con el nuevo roster se
        // descarta: `submit` lanzaría por un jugador aún no registrado.
        if (
          message.from !== id &&
          lockstep !== undefined &&
          lockstep.players().includes(message.from)
        ) {
          lockstep.submit(message.from, message.tick, message.actions);
        }
        break;
      case 'hash':
        if (message.from !== id && lockstep !== undefined && id !== undefined) {
          lockstep.recordHash(message.from, message.tick, message.value);
          lockstep.checkHashes(message.tick);
        }
        break;
      case 'desync':
        safeCall(config.onDesync, { tick: message.tick, hashes: message.hashes });
        break;
      case 'error':
        safeCall(config.onError, message);
        if (message.code === 'room-closed' || message.code === 'room-timeout') onRemoteClose();
        break;
    }
    return message;
  };

  const api: RoomClient = {
    get state() {
      return state;
    },
    get id() {
      return id;
    },
    get joined() {
      return joined;
    },
    get lockstep() {
      return lockstep;
    },
    hello(): void {
      state = 'hello';
      send({ v: NET_VERSION, t: 'hello', name: config.name });
    },
    join(): void {
      if (id === undefined) throw new Error('welcome requerido antes de join');
      state = 'joining';
      send({
        v: NET_VERSION,
        t: 'join',
        code: config.code.toUpperCase(),
        ...(config.role !== undefined ? { role: config.role } : {}),
      });
    },
    handleMessage,
    submitInput(currentTick: number, actions: InputFrame): number | undefined {
      if (state !== 'joined' || config.role === 'spectator' || lockstep === undefined) {
        return undefined;
      }
      return lockstep.submitLocal(currentTick, actions);
    },
    recordHash(tick: number, value: string): DesyncReport | undefined {
      if (state !== 'joined' || lockstep === undefined || id === undefined) return undefined;
      lockstep.recordHash(id, tick, value);
      send({ v: NET_VERSION, t: 'hash', tick, value });
      return lockstep.checkHashes(tick);
    },
    reset(): void {
      lockstep?.reset();
    },
    leave(): void {
      send({ v: NET_VERSION, t: 'left' });
      api.close();
    },
    close(): void {
      if (state === 'closed') return;
      onRemoteClose();
      config.socket.close();
    },
  };

  const onRawMessage = (raw: unknown): void => {
    if (state === 'closed') return;
    handleMessage(raw);
  };
  const removers: Array<() => void> = [];
  if (config.socket.addEventListener !== undefined) {
    const messageListener = (event: { data?: unknown }): void => onRawMessage(event.data);
    const closeListener = (): void => onRemoteClose();
    config.socket.addEventListener('message', messageListener);
    config.socket.addEventListener('close', closeListener);
    config.socket.addEventListener('error', closeListener);
    removers.push(
      () => config.socket.removeEventListener?.('message', messageListener),
      () => config.socket.removeEventListener?.('close', closeListener),
      () => config.socket.removeEventListener?.('error', closeListener),
    );
  } else if (config.socket.on !== undefined) {
    config.socket.on('message', onRawMessage);
    config.socket.on('close', onRemoteClose);
    config.socket.on('error', onRemoteClose);
    removers.push(
      () => config.socket.off?.('message', onRawMessage),
      () => config.socket.off?.('close', onRemoteClose),
      () => config.socket.off?.('error', onRemoteClose),
    );
  }
  detach = () => {
    for (const remove of removers) remove();
  };

  return api;
}
