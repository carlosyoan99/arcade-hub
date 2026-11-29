# @arcade/server — relay online

Relay mínimo para el modo versus online del Arcade Engine. Node ESM + **`ws` como única dependencia de runtime**. Sin Express, Zod, Pino ni base de datos.

## Capas

1. `src/transport.js` — `WebSocketServer`, validación de texto entrante, asignación de id, envío de errores.
2. `src/room.js` — salas por código (2-4 jugadores + espectadores), relay y detección de desync.
3. `src/index.js` — arranque, variables de entorno y shutdown limpio.

El contrato v1 validado a mano vive en `@arcade/protocol` (`protocol/index.js` +
`protocol/index.d.ts`). `src/protocol.js` y `engine/src/net/protocol.ts` solo lo
reexportan: si cambias un mensaje, cambia `@arcade/protocol`.

## Arrancar

```bash
npm install            # desde la raíz del monorepo
npm start -w @arcade/server
# o: ARCADE_HOST=0.0.0.0 ARCADE_PORT=9000 node server/src/index.js
```

`ARCADE_HOST` (o `HOST`) y `ARCADE_PORT` (o `PORT`). Defaults: `127.0.0.1:8787`. `SIGINT`/`SIGTERM` cierran sockets y salas antes de salir.

## Protocolo v1

Todo mensaje lleva `v: 1` y `t`. La frontera rechaza versión incorrecta, tipo desconocido y campos malformados con `{ v, t: 'error', code, message }`; nunca propaga un payload inválido al estado de la sala.

Cliente → servidor:

| `t`     | Campos                                             |
| ------- | -------------------------------------------------- |
| `hello` | `name` (1-24)                                      |
| `join`  | `code` (4-8 alnum), `role?` (`player`/`spectator`) |
| `input` | `tick` (>= 0), `actions` (≤ 64 nombres únicos)     |
| `hash`  | `tick`, `value` (hash de `Simulation.hash()`)      |
| `left`  | —                                                  |

Servidor → cliente: `welcome{id}`, `joined{code,id,hostId,seed,players,spectators}`, `peer-joined{player}`, `peer-left{id}`, `input{from,tick,actions}`, `hash{from,tick,value}`, `desync{tick,hashes}`, `error{code,message}`.

El relay reenvía cada `input`/`hash` a todos los demás miembros de la sala, **incluidos los espectadores**. Estos reciben la misma cinta pero no pueden enviar inputs ni hashes (`spectator-read-only`). El `seed` de la sala viaja en `joined` para que todos arranquen la misma simulación. Máximo 4 jugadores y 8 espectadores por sala; `hostId` siempre es válido (si no queda ningún jugador, la sala se cierra con `room-closed`).

Cada 30 ticks el servidor compara los hashes recibidos para ese tick; si dos jugadores difieren, emite `desync` a toda la sala (una sola vez por tick).

Límites del socket: `maxPayload` 64 KiB, 1000 mensajes/s por conexión (bucket con ráfaga de 5000) y ticks dentro de `[último-2, último+300]`. `actions` debe tener 1-16 entradas únicas (usa `idle` para «sin movimiento»). Heartbeat ping/pong y TTL de salas inactivas de 5 min.

## Tests

```bash
npm test -w @arcade/server
```

`test/protocol.test.js` valida la frontera; `test/room.test.js` cubre salas, relay y desync sin sockets; `test/transport.test.js` usa `ws` en puerto efímero.

## Fuera de v1

Reconexión, matchmaking, latencia/adaptación y servidor autoritativo (plan B si el determinismo bit a bit falla).
