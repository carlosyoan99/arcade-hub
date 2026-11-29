# Auditoría de red — v0.3.0-beta.0 (pre-RC)

> 28-nov-2026 · Auditoría **solo de lectura**. Alcance: `server/**`, `protocol/**`,
> `engine/src/net/**`, `e2e/net.spec.js`, `docs/DDT-F5-online.md` y CSP del HUB.
> No se modificó código de producción ni de tests.

## 1. Resultado de los tests solicitados

| Comando | Resultado |
| --- | --- |
| `npm test -w @arcade/server` | 11/11 OK (4.3 s) |
| `npm test -w @arcade/protocol` | 2/2 OK (1.4 s) |
| `npx vitest run test/net-*.test.ts` (desde `engine/`) | 15/15 OK (3 archivos, 10.2 s) |

Los tests están en verde, pero cubren poco del comportamiento de red real: el test E2E
no usa `room-client.ts`/`lockstep.ts`, no hay prueba de desync positivo ni de caída
de un par. Ver §5.

## 2. Bloqueantes para RC

### R1. `joined` con `hostId: null` es rechazado por el cliente [ALTA]

- `server/src/room.js:80` asigna `hostId = this.players[0]?.id ?? null` al irse el host;
  si quedan solo espectadores, emite `null` en `broadcastSnapshot()` (`room.js:82`).
- `protocol/index.js:264-274` construye el mensaje sin validar, y `protocol/index.js:185`
  aplica `readId(obj.hostId)` → lanza `bad-id`.
- `protocol/index.d.ts:73` declara `hostId: string` (no admite `null`).
- Verificado: `parseServerMessage(joined({..., hostId: null, ...}))` lanza
  `ProtocolError('bad-id', 'id malformado')`.
- Efecto: al desconectarse el último jugador, los espectadores reciben un `joined`
  inválido, lo reportan como error (`engine/src/net/room-client.ts:169-170`) y conservan
  el roster/host obsoleto. `engine/test/net-room-client.test.ts` no cubre este caso.
- **Propuesta**: declarar `hostId: string | null` en `protocol/index.d.ts`, añadir un
  lector nullable en `parseServerMessage`, gestionar `null` en `room-client.ts:111-129`
  y añadir un test servidor→cliente con host nulo. Alternativa mínima: no enviar
  `joined` cuando no hay jugadores, pero el tipo sigue mintiendo.

### R2. El cliente no reacciona a desconexiones remotas y puede lanzar desde el socket [ALTA]

- `engine/src/net/room-client.ts:19-26`: `NetSocket` solo expone listeners de `message`;
  no hay `close`/`error`. `close()` (`:220-225`) solo se llama desde `leave()`.
- Si el relay cierra la conexión, `state` sigue siendo `'joined'`; `submitInput()`
  (`:204-208`) y `recordHash()` (`:210-215`) siguen llamando a `send()` (`:84-86`)
  sobre un WebSocket cerrado → `InvalidStateError` en el navegador.
- `handleMessage()` está documentado como «Nunca lanza» (`:51`), pero los callbacks
  de usuario (`:109`, `:127`, `:131`, `:140`, `:146`, `:163`, `:167`, `:170`) se invocan
  fuera del `try/catch` (`:94-102`): una excepción del callback escapa al handler del
  socket. En Node (`socket.on`, `:235-237`) eso es una excepción no manejada del proceso.
- **Propuesta**: registrar `onclose/onerror` en `NetSocket`, transicionar a `'closed'`,
  limpiar `lockstep`, envolver los callbacks en `try/catch` y proteger `send()` por
  `readyState`. Añadir test de «drop del par» con callback que lanza.

### R3. Sin límite de payload ni de ritmo: amplificación y stall del lockstep [ALTA]

- `server/src/transport.js:15` crea `WebSocketServer` sin `maxPayload`: el valor
  efectivo es **104 857 600 bytes** (verificado en caliente). Tampoco hay rate limit,
  heartbeat ni `verifyClient`.
- `protocol/index.js:61-67` valida `tick` como entero seguro ≥ 0, pero no impone
  ventana respecto al tick de la sala; `server/src/room.js:87-102` relaya tal cual.
- `protocol/index.js:69-83` acepta `actions: []` (verificado; el propio E2E lo usa en
  `e2e/net.spec.js:12`), por lo que un emisor puede inundar la sala con mensajes
  válidos y baratos que se multiplican por todos los miembros.
- En el cliente, `engine/src/net/lockstep.ts:103-113` almacena un frame por `tick`
  arbitrario y `:124-129` solo poda al avanzar: un tick futuro enorme puede mantener
  el juego en stall y crecer la memoria sin cota.
- **Propuesta**: `maxPayload` ~8-16 KiB, límite de mensajes/segundo por socket,
  ventana de tick relativa al host (rechazar ticks pasados/futuros lejanos) y tope de
  frames pendientes por jugador. Documentar `actions: []` como «sin input» permitido.

## 3. Hallazgos medios

### R4. Fuga de memoria en `LockstepController.checkHashes` [MEDIA]

`engine/src/net/lockstep.ts:135-144` (`recordHash`) inserta hashes sin podar;
`:145-165` solo ejecuta la poda (`:157-162`) **después** de detectar un desync.
Con hashes coincidentes —el caso normal y lo que hace el E2E— el `Map` crece
indefinidamente (a 60 Hz, ~1200 ticks × N jugadores en 10 min, y sin límite en sesiones
largas). El servidor sí poda en cada inserción (`server/src/room.js:111-116`).
**Propuesta**: podar al inicio de `checkHashes` (o en `recordHash`) en todos los casos
y añadir un test que avance muchos ticks con hashes iguales.

### R5. Espectadores ilimitados y sin control de origen [MEDIA]

`server/src/room.js:64-75` solo limita jugadores a `MAX_PLAYERS_PER_ROOM=4`; los
espectadores no tienen cota y `server/test/room.test.js:110-124` lo afirma
explícitamente («espectadores ilimitados»). Cada input se reenvía a todos
(`room.js:43-47`, `:86-101`). Además `transport.js:17` no valida `Origin`, así que
cualquier página puede abrir un WebSocket al relay local (WS no aplica CORS).
**Propuesta**: `MAX_SPECTATORS` (p. ej. 8) y `verifyClient` con allowlist de origen
o token en `hello`; test de rechazo de espectador excedido/origen inválido.

### R6. No hay `generation` ni timers de sala [MEDIA]

No existe ningún concepto de época/generación de partida en la capa de red (las únicas
coincidencias de `generation` en el repo son de la IA). `engine/src/net/lockstep.ts:166-172`
`reset()` limpia cintas y hashes pero conserva `ids`/`joinedAt`, y no tiene ningún
llamador ni test; no hay mensaje `start` que sincronice el inicio de simulación entre
clientes que se unen en momentos distintos. Tampoco hay ping/pong ni TTL: una sala con
un solo miembro inactivo permanece para siempre (`room.js:39-41`, `:150-168`).
`RoomRegistry.closeAll()` (`room.js:175-177`) solo hace `clear()` y nunca se invoca
(el shutdown de `server/src/index.js:28-42` cierra sockets, no salas explícitamente).
**Propuesta**: incluir `generation` en `joined`/mensajes relayados para descartar
inputs stale tras `reset`/reunión, y heartbeat + TTL de salas; o documentar
explícitamente como fuera de v1 (DDT F5 ya excluye reconexión, pero no esto).

### R7. Detección de desync incompleta y sin prueba positiva [MEDIA]

- `server/src/room.js:121-133` compara solo en ticks múltiplos de `HASH_INTERVAL` y
  solo entre jugadores **presentes** que enviaron hash en ese tick exacto; si un jugador
  no envía hash en el tick de control, no hay reporte (desync silencioso).
- `room.js:104-117` permite que el mismo jugador sobrescriba su hash (`byPlayer.set`),
  lo que hace posible enmascarar o provocar un desync.
- `engine/src/net/room-client.ts:160-164` solo dispara `checkHashes` al recibir un hash
  ajeno; no hay temporizador que detecte la ausencia.
- `e2e/net.spec.js:112-126` usa siempre el mismo `HASH_VALUE` y solo comprueba que no
  haya desync; nunca se ejercita el broadcast de `desync` real.
**Propuesta**: exigir hashes de todos los jugadores activos en el tick de control,
reportar `missing`, ignorar reenvíos duplicados por `(from, tick)` y añadir un E2E con
un cliente que envía un hash divergente y verifica `onDesync` en todos los pares.

### R8. Deriva documental del contrato duplicado [MEDIA]

- La única fuente está efectivamente en `protocol/index.js` + `protocol/index.d.ts`;
  `engine/src/net/protocol.ts:7-41` y `server/src/protocol.js:6` **solo reexportan**
  (verificado). No hay lógica de validación duplicada en producción.
- Sin embargo, `server/README.md:11` dice que `server/src/protocol.js` «es espejo de
  `engine/src/net/protocol.ts`; si cambias un mensaje, cambia ambos».
- `e2e/net.spec.js:3-8` también dice «espejo» y hardcodea `V`, `HASH_INTERVAL`,
  `HASH_VALUE` y `ROOM_CODE`, en lugar de importar `@arcade/protocol`.
- `docs/DDT-F5-online.md:1-3` sigue marcado como «pendiente / Aún no implementado» y
  `:12-13` ubica el contrato en `engine/src/net/protocol.ts`.
**Propuesta**: reescribir esos tres textos apuntando a `@arcade/protocol` como fuente
única e importar constantes en el E2E; actualizar el DDT F5 al estado real pre-RC.

## 4. Hallazgos bajos / informativos

- **R9** — `protocol/index.js:186` (`seed: Number(obj.seed) >>> 0`) convierte
  silenciosamente cualquier basura a `0` (verificado con `seed: 'abc'`);
  `:123-129` (`readHashes`) no limita el tamaño del array y `:48-59` no filtra
  caracteres de control Unicode/bidi. Endurecer la validación servidor→cliente.
- **R10** — `server/src/transport.js:12-13` solo respeta `ARCADE_HOST`/`ARCADE_PORT`,
  mientras `server/src/index.js:12-13` también respeta `HOST`/`PORT` y valida el puerto
  (`:15-17`). Unificar y validar también en `createRealtimeServer`.
- **R11** — `server/src/room.js:180-185` `generateCode()` no se usa: los códigos los
  elige el cliente (`engine/src/net/room-client.ts:195-200`) y dos grupos que elijan
  el mismo código se fusionan sin aviso. Usar el generador en el HUB o avisar de
  colisión en `join`.
- **R12** — `server/src/room.js:64-68` no impone el mínimo de 2 jugadores que indica
  `docs/DDT-F5-online.md:23` (solo el máximo de 4). Confirmar que una sala de 1 jugador
  en espera es intencionado o añadir un estado `start` que valide el mínimo.
- **R13** — `server/src/transport.js:20-23` no envuelve `socket.send()` en `try/catch`.
  El parseo y la validación sí están protegidos (`:25-40`): no encontré paths que
  lancen excepción desde un payload malformado, pero un `send` fallido en el broadcast
  de `room.js:43-47` escaparía del handler de `message`.
- **R14** — CSP del HUB (`index.html:11-12`): `connect-src 'self' ws: wss:` permite
  conectar con **cualquier** host WebSocket. Restringir al relay previsto
  (`ws://127.0.0.1:8787`, `wss://<dominio>`). `'unsafe-inline'` en `script-src` está
  justificado por el comentario de la propia línea (JSON-LD + anti-FOUC).

## 5. Escenarios de test que faltan

1. **Drops**: desconexión del host con jugadores y con solo espectadores (R1),
   desconexión de un par durante un stall, cierre remoto y reenvío posterior (R2),
   limpieza de sala vacía y de sala con 1 miembro inactivo (R6).
2. **Mensajes malformados por socket**:binario, JSON roto, envelope no objeto,
   campos faltantes, tipos inválidos, acciones duplicadas/vacías, longitud excesiva y
   hash malformado. Hoy solo se prueba `bad-version` sobre `ws`
   (`server/test/transport.test.js:107-109`); el resto se prueba solo en el parser.
3. **Desync real**: dos jugadores con hashes divergentes propagados por el relay y
   `onDesync` en jugadores y espectadores; hash ausente en el tick de control;
   duplicados del mismo `(from, tick)`.
4. **Reconexión**: confirmar con un test/negativo o con documentación que está fuera
   de alcance (DDT F5 `:23`, `:35`; `server/README.md:51-53`). Hoy no hay ninguna
   comprobación de que un id/host viejo sea rechazado tras reconectar.
5. **Carga ywrapper de seguridad**: frame gigante, flood de inputs/hashes y ticks
   futuros extremos (R3); 4 jugadores + varios espectadores en E2E; sala con código
   colisionado.
6. **Lockstep**: `reset()` no tiene test ni llamador; `addPlayer/removePlayer` solo se
   prueban en `engine/test/net-lockstep.test.ts:84-95`, nunca vía `peer-joined`/
   `peer-left` en `room-client` durante una partida; tampoco hay test de poda de
   hashes coincidentes (R4).

## 6. Verificación del contrato único

- `protocol/index.js` contiene toda la validación y los constructores;
  `protocol/index.d.ts` declara los tipos.
- `engine/src/net/protocol.ts:7-41`: solo `export type {...}` y `export {...}` desde
  `@arcade/protocol`. **Sin lógica propia**.
- `server/src/protocol.js:6`: `export * from '@arcade/protocol'`. **Sin lógica propia**.
- No se encontraron otras copias de `NET_VERSION`/`HASH_INTERVAL`/`MAX_ACTIONS` en
  producción fuera de `protocol/` (las coincidencias restantes son imports o
  constantes del E2E, ver R8).

## 7. Conclusión

La red v1 está funcionalmente completa y los tests pedidos pasan, pero **no está lista
para RC** mientras queden R1 (snapshot `joined` inválido al migrar host sin jugadores),
R2 (desconexión remota no gestionada / callbacks que pueden lanzar) y R3 (payload y
ritmo sin límites, con amplificación y stall). R4-R7 deben entrar en el mismo RC o
quedar explícitamente aceptados como riesgo conocido con seguimiento.
