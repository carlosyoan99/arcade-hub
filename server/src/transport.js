/* global process */
/**
 * Capa de transporte: ws → validación → sala → relay.
 * El socket solo habla mensajes v1; cualquier error se responde, nunca se lanza.
 */
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { MAX_ACTIONS_PER_INPUT, ProtocolError, encode, errorMessage, parseClientText, welcome } from './protocol.js';
import { RoomRegistry } from './room.js';

/** Límites operacionales del socket (no forman parte del contrato v1). */
export const DEFAULT_MAX_PAYLOAD = 64 * 1024;
export const MESSAGE_RATE_LIMIT = 1000;
/** Ráfaga inicial permitida: no castigar a productores legítimos que envían por lotes. */
export const MESSAGE_BURST_LIMIT = 5000;
export const TICK_WINDOW_BACK = 2;
export const TICK_WINDOW_AHEAD = 300;
/** Margen extra para inputs: el lockstep publica en `currentTick + delay` (delay 3). */
export const INPUT_DELAY_MARGIN = 3;
export const DEFAULT_HEARTBEAT_MS = 30_000;

function tickInWindow(previous, tick, back = TICK_WINDOW_BACK) {
  return tick >= 0 && tick >= previous - back && tick <= previous + TICK_WINDOW_AHEAD;
}

export function createRealtimeServer(options = {}) {
  const host = options.host ?? process.env.ARCADE_HOST ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.ARCADE_PORT ?? 8787);
  const rooms = options.rooms ?? new RoomRegistry();
  const maxPayload = options.maxPayload ?? DEFAULT_MAX_PAYLOAD;
  const messagesPerSecond = options.messagesPerSecond ?? MESSAGE_RATE_LIMIT;
  const burstLimit = options.burstLimit ?? MESSAGE_BURST_LIMIT;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const inputWindowBack = options.inputWindowBack ?? TICK_WINDOW_BACK + INPUT_DELAY_MARGIN;
  const wss = new WebSocketServer({ host, port, maxPayload });

  wss.on('connection', (socket) => {
    let client;
    let lastTick = -1;
    let tokens = burstLimit;
    let lastRefill = Date.now();
    let limitedNotice = false;
    socket.isAlive = true;
    socket.on('pong', () => {
      socket.isAlive = true;
    });

    const send = (message) => {
      if (socket.readyState === 1) socket.send(encode(message));
    };
    const fail = (code, message) => send(errorMessage(code, message));

    socket.on('message', (raw, isBinary) => {
      // Bucket de tokens: ráfaga inicial + recarga constante; un único aviso
      // mientras el bucket esté vacío para no amplificar el flood.
      const now = Date.now();
      tokens = Math.min(
        burstLimit,
        tokens + ((now - lastRefill) * messagesPerSecond) / 1000,
      );
      lastRefill = now;
      if (tokens < 1) {
        if (!limitedNotice) {
          fail('rate-limited', `máximo ${messagesPerSecond} mensajes por segundo`);
          limitedNotice = true;
        }
        return;
      }
      limitedNotice = false;
      tokens -= 1;

      if (isBinary) {
        fail('binary-not-allowed', 'solo se aceptan mensajes de texto');
        return;
      }

      let message;
      try {
        message = parseClientText(String(raw));
      } catch (error) {
        fail(
          error instanceof ProtocolError ? error.code : 'bad-message',
          error instanceof Error ? error.message : 'mensaje inválido',
        );
        return;
      }

      switch (message.t) {
        case 'hello': {
          if (client !== undefined) {
            fail('already-helloed', 'ya se envió hello en esta conexión');
            return;
          }
          client = {
            id: randomUUID().replaceAll('-', '').slice(0, 12),
            name: message.name,
            role: 'player',
            room: undefined,
            send,
          };
          lastTick = -1;
          tokens = burstLimit;
          lastRefill = Date.now();
          limitedNotice = false;
          send(welcome(client.id));
          return;
        }
        case 'join': {
          if (client === undefined) {
            fail('hello-required', 'envía hello antes de join');
            return;
          }
          if (client.room !== undefined) {
            fail('already-joined', 'esta conexión ya está en una sala');
            return;
          }
          const result = rooms.join(message.code, client, message.role);
          if (!result.ok) {
            fail(result.error, result.error);
            return;
          }
          client.room = result.room;
          client.role = message.role;
          return;
        }
        case 'input':
        case 'hash': {
          if (client === undefined || client.room === undefined) {
            fail('join-required', 'envía join antes de input/hash');
            return;
          }
          // Un tick sin acciones es válido: es la cinta de un jugador que no
          // pulsa nada. Solo se limita el tamaño del array.
          if (message.t === 'input' && message.actions.length > MAX_ACTIONS_PER_INPUT) {
            fail('bad-actions', `actions no puede superar ${MAX_ACTIONS_PER_INPUT} acciones`);
            return;
          }
          if (message.t === 'input') {
            // Los inputs llegan fechados en `currentTick + delay` (2 o 3): el
            // margen hacia atrás debe cubrir ese delay para no descartarlos.
            if (!tickInWindow(lastTick, message.tick, inputWindowBack)) {
              fail(
                'bad-tick-window',
                `tick fuera de ventana [${Math.max(0, lastTick - inputWindowBack)}, ${lastTick + TICK_WINDOW_AHEAD}]`,
              );
              return;
            }
            lastTick = Math.max(lastTick, message.tick);
          } else {
            // El hash se emite en el tick *corriente* de la simulación, no en
            // el tick destino del input. Compararlo con `lastTick` (el último
            // input de esta conexión) descarta hashes legítimos con delay 3.
            // Se valida contra el tick de la sala, con margen hacia atrás
            // completo: un hash atrasado solo se ignora en la comparación.
            const upper = Math.max(client.room.currentTick, lastTick) + TICK_WINDOW_AHEAD;
            if (message.tick < 0 || message.tick > upper) {
              fail('bad-tick-window', `hash fuera de ventana [0, ${upper}]`);
              return;
            }
          }
          const result = rooms.relay(client, message);
          if (!result.ok) fail(result.error, result.error);
          return;
        }
        case 'left': {
          if (client !== undefined) rooms.leave(client);
          client = undefined;
          socket.close(1000, 'left');
          return;
        }
        default:
          fail('unknown-type', 'mensaje no soportado');
      }
    });

    socket.on('close', () => {
      if (client !== undefined) rooms.leave(client);
      client = undefined;
    });
    socket.on('error', () => {
      // La desconexión se limpia en 'close'; evitar errores no manejados.
    });
  });

  // R6: heartbeat + poda de salas inactivas. `unref` evita que el test mantenga
  // el proceso vivo sólo por este temporizador.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      if (socket.readyState === 1) socket.ping();
    }
    rooms.prune();
  }, heartbeatMs);
  heartbeat.unref?.();

  return {
    wss,
    rooms,
    host,
    port,
    close() {
      clearInterval(heartbeat);
      return new Promise((resolve, reject) => {
        for (const socket of wss.clients) socket.terminate();
        wss.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
