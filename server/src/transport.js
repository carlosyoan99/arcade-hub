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
export const DEFAULT_HEARTBEAT_MS = 30_000;

function tickInWindow(previous, tick) {
  return (
    tick >= 0 &&
    tick >= previous - TICK_WINDOW_BACK &&
    tick <= previous + TICK_WINDOW_AHEAD
  );
}

export function createRealtimeServer(options = {}) {
  const host = options.host ?? process.env.ARCADE_HOST ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.ARCADE_PORT ?? 8787);
  const rooms = options.rooms ?? new RoomRegistry();
  const maxPayload = options.maxPayload ?? DEFAULT_MAX_PAYLOAD;
  const messagesPerSecond = options.messagesPerSecond ?? MESSAGE_RATE_LIMIT;
  const burstLimit = options.burstLimit ?? MESSAGE_BURST_LIMIT;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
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
          if (!tickInWindow(lastTick, message.tick)) {
            fail(
              'bad-tick-window',
              `tick fuera de ventana [${Math.max(0, lastTick - TICK_WINDOW_BACK)}, ${lastTick + TICK_WINDOW_AHEAD}]`,
            );
            return;
          }
          lastTick = Math.max(lastTick, message.tick);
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
