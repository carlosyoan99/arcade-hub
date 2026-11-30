# DDT F5 — Online (implementado, v1)

> 28-nov-2026 (actualizado 30-nov-2026) · Diseño técnico y estado actual de la fase
> de salas online tras la auditoría pre-RC de `beta.0`. El contrato v1 existe y vive
> **solo** en `@arcade/protocol` (`protocol/index.js` + `protocol/index.d.ts`); el engine
> y el servidor solo lo reexportan (`engine/src/net/protocol.ts`, `server/src/protocol.js`).
> El cierre de A-02/A-03/A-04 se resume en §9; las secciones 1-8 conservan el diseño
> original salvo los puntos expresamente corregidos.

## 1. Objetivo

Pong, Snake y Tetris en modo versus online con **lockstep determinista** y relay
pequeño, sin desync. D3 (lockstep + relay) y D8 (servidor Node propio) quedan
confirmados aquí; plan B: servidor autoritativo con snapshots.

## 2. Arquitectura

- `server/`: Node + `ws` (única dependencia de runtime). Capas: transporte → sala →
  relay. Sin frameworks, Zod, Pino ni base de datos. Validación manual en la frontera.
- `engine/src/net/`: `protocol.ts` (reexport), `lockstep.ts` (delay 2-3 ticks, cinta
  por tick, hashes) y `room-client.ts` (handshake, enrutado, cierre y errores).
- Mensajes v1: `hello`, `join`, `input{tick,actions}`, `hash{tick,value}`, `left`.
  Servidor→cliente: `welcome`, `joined`, `peer-joined{tick}`, `peer-left`, `input`,
  `hash`, `desync`, `error`. Todos versionados y validados antes de tocar el estado de
  la sala. `peer-joined` incluye el `tick` autoritativo de la sala (A-02).
- `protocol/index.js` es la única fuente de constantes y validación. El E2E importa
  `NET_VERSION` y `HASH_INTERVAL` desde `@arcade/protocol`; no hay copias locales.

## 3. Determinismo

- Misma semilla y misma cinta de inputs en todos los clientes; `step()` es puro y usa
  `ctx.rng`, `ctx.clock` y timers en estado.
- Hash del estado cada `HASH_INTERVAL = 30` ticks; el servidor y cada cliente comparan
  y emiten `desync` una sola vez por tick cuando dos hashes difieren.
- Trigonometría tabulada; los 32 juegos se comprueban con tests de determinismo y el
  barrido de APIs prohibidas. El golden hash no se ha tocado.

## 4. Salas

- Código de sala manual (4-8 alnum, se normaliza a mayúsculas), sin matchmaking ni
  descubrimiento. Hasta 4 jugadores y hasta 8 espectadores; estos reciben la misma
  cinta pero no pueden enviar inputs ni hashes (`spectator-read-only`).
- `hostId` es **siempre** un id válido: al irse el host se promueve al siguiente
  jugador. Si no queda ningún jugador, se emite `room-closed` y la sala se cierra;
  nunca se envía un `joined` con `hostId: null`.
- Heartbeat (ping/pong, 30 s por defecto) y TTL de salas inactivas (5 min por defecto,
  `room-timeout`). `createRealtimeServer` expone `close()` que cancela el temporizador.
- Reconexión, matchmaking, latencia/adaptación y servidor autoritativo quedan **fuera
  de v1**.

## 5. Límites y seguridad del relay

- `maxPayload = 64 KiB` por frame; los frames mayores se cierran con código 1009.
- Rate limit por conexión: bucket de tokens, 1000 mensajes/segundo de recarga y
  ráfaga inicial de 5000, con un único `rate-limited` mientras esté vacío.
- Ventana de ticks por conexión **solo para inputs**: `[último_tick - 5, último_tick + 300]`
  (`TICK_WINDOW_BACK=2` + `INPUT_DELAY_MARGIN=3`, configurable con `inputWindowBack`).
  Los hashes se validan contra `[0, max(tick_sala, último_input) + 300]` (A-03): un hash
  atrasado se relaya y la sala decide si lo compara; fuera de rango se responde
  `bad-tick-window` y no se relaya.
- `input.actions` debe tener entre 1 y `MAX_ACTIONS_PER_INPUT = 16` nombres únicos
  (`bad-actions`). El tick «sin movimiento» se representa con una acción `idle`.
- El cliente (`room-client.ts`) escucha `close`/`error`: pasa a `closed`, desacopla
  listeners, reinicia el lockstep y deja de enviar. Los callbacks de usuario se
  ejecutan en un `safeCall` (misma filosofía que `eventFanout`): un handler que lanza
  no rompe el socket.
- `reset()` reinicia cinta/hashes conservando el roster; `hashTicks` queda acotado por
  una ventana deslizante aunque todos los hashes coincidan.
- CSP del HUB: `connect-src 'self' ws: wss:`. Pendiente de endurecer al relay previsto.

## 6. Criterios de aceptación

1. `npm test -w @arcade/engine` en verde; golden hash inalterado.
2. `npm test -w @arcade/server`, `npm test -w @arcade/protocol` y
   `npx vitest run test/net-*.test.ts` en verde.
3. E2E con dos clientes WebSocket reales: 36 000 ticks (10 min de simulación) con
   la cinta relayada y hashes coincidentes, sin `desync` ni `error`.
4. E2E del HUB publicado con dos páginas que usan `createRoomClient`: roster compartido,
   tick > 30, hashes iguales y 0 desync (A-04).
5. `ws` es la única dependencia de runtime del servidor; el cliente no añade
   dependencias.

## 7. Cobertura de tests

- `server/test/protocol.test.js` y `protocol/test/protocol.test.js`: frontera y
  constructores (incluido el rechazo de `hostId` nulo).
- `server/test/room.test.js`: roster, host migrado, límite de sala, cierre sin
  jugadores, TTL/prune y desync.
- `server/test/transport.test.js`: socket real con mensajes malformados, binario,
  tick fuera de ventana, `actions` vacías, flood, payload gigante y heartbeat.
- `engine/test/net-*.test.ts`: protocolo, lockstep (delay, stall, desync, reset,
  memoria, `alignBase` y convergencia con el tick de `peer-joined`) y room-client
  (handshake, drops, callbacks que lanzan, socket estilo Node, delay 3 con hash en el
  tick corriente).
- `protocol/test/protocol.test.js`: constructor `peerJoined(client, tick)` y rechazo de
  ticks inválidos en la frontera.
- `server/test/room.test.js`: `peer-joined` con `currentTick` de la sala.
- `server/test/transport.test.js`: input en tick 3 + hash en tick 0 relayados sin error.
- `engine/test/hub-model.test.ts`: URL del relay y formato del roster.
- `e2e/net.spec.js`: relay de 36 000 ticks entre dos clientes con constantes
  importadas del workspace.
- `e2e/hub.spec.js`: sala online del HUB con dos páginas (`waitForEvent('websocket')`).

## 8. Riesgos y fuera de alcance

- Determinismo bit a bit entre navegadores: mitigado por RNG propio y tablas
  trigonométricas; plan B autoritativo si falla.
- No hay autenticación ni control de `Origin` en el relay: se asume despliegue local
  o red de confianza; endurecer antes de exponerlo a Internet.
- Sin reconexión: si un par cae, la sala sigue con los demás y el host se migra;
  el cliente caído debe volver a hacer `hello`/`join`.

## 9. Estado real a 30-nov-2026 (cierre de A-02/A-03/A-04)

- **A-02 cerrado**: `peer-joined` lleva `tick`, validado en `protocol/index.js:64-70,193-200`
  y tipado en `protocol/index.d.ts:84-88,159`. `server/src/room.js:27-31,88,125` emite y
  actualiza `currentTick`. `engine/src/net/lockstep.ts:98-109` alinea la base y fecha al
  jugador; `engine/src/net/room-client.ts:172-192` aplica el tick del servidor. Queda como
  límite conocido que el snapshot `joined` no incluye ticks por jugador.
- **A-03 cerrado**: ventanas separadas en `server/src/transport.js:16-19,34,139-158`;
  inputs con margen de delay 3 y hashes contra el tick de la sala.
- **A-04 cerrado**: `engine/demo/main.ts:12,462-559` cablea `createRoomClient` en un panel
  opt-in; la vista está en `engine/index.html:172-204` (y en el `index.html` generado) y
  `e2e/hub.spec.js:703-776` comprueba dos páginas con roster, tick > 30 y 0 desync.
- **No incluido en este cierre**: `Simulation.hash()` extendido (A-01), puntero en la
  cinta de red (A-05) y los bloqueantes B-01/B-02 de `docs/auditoria/beta-03-estatico.md`.
- **Validación**: `npm test` 42/42 archivos y 475/475 tests; `npm test -w @arcade/server`
  20/20; `npm test -w @arcade/protocol` 3/3; `npm run typecheck` exit 0;
  `npm run test:e2e` 24 passed; `npm run build:hub` exit 0. Golden `2e062b88-168` intacto.
