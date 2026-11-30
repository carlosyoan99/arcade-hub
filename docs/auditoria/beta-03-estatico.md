# Auditoría estática de código — v0.3.0-beta.0 (pre-RC)

> 29-nov-2026 · **Auditoría de solo lectura**. Único archivo escrito en el repo: este informe.
> Alcance: `engine/src/**` (32 juegos + `core`, `sim`, `ai`, `progression`, `game`, `net` y capas de apoyo), `server/**`, `protocol/**`.
> Instantánea: árbol de trabajo con cambios concurrentes de otros agentes en `engine/src/net/**`, `server/**`, `protocol/**` y `e2e/**`. Los números de línea corresponden al estado observado el 29-nov-2026 ~06:40 UTC; revalidar al confirmar esos cambios.

## 0. Método y estado de ejecución

| Comando / comprobación | Resultado observado |
| --- | --- |
| `npm run check` (primera pasada, 28-nov 21:38) | ✅ exit 0 (457 tests engine, 11 servidor, build + build:hub). |
| `npm run check` (tras cambios concurrentes, 28-nov 21:51) | ❌ exit 1: 4 tests de `net-room-client.test.ts` en rojo (estado transitorio; al repetir el archivo aislado pasó). |
| `npx vitest run test/determinism.test.ts` | ✅ 5/5; golden `2e062b88-168` intacto. |
| `npm run test:server` (revalidación 29-nov) | ✅ 18/18 **después** de que otro agente actualizara los tests para aceptar el rechazo de `actions: []`. Ese rechazo es el hallazgo B-01. |
| `npx playwright test e2e/net.spec.js --reporter=list` | ❌ primer intento `✘ ... (5.0m)` por timeout y retries hasta la interrupción del comando. **Causa exacta no verificada**; corregir B-01 y repetir. |
| `grep` de APIs prohibidas en las 7 capas y los 32 juegos | ✅ sin usos reales de `Math.random`, `Date.now`, `performance.now`, `setTimeout`, `setInterval`, DOM en `init`/`step` (solo menciones en comentarios y `core/loop.ts`, que es presentación). |
| `engine/test/import-graph.test.ts` | ✅ pasa. No se detectaron violaciones de frontera ni imports cruzados entre juegos. |
| `innerHTML` / `eval` / `new Function` / `document.write` | ✅ sin ocurrencias en `engine/src`, `server/src`, `protocol`, `engine/demo`. |

**Convención**: BLOQUEANTE = impide promocionar a RC; ALTA = riesgo grave de determinismo/seguridad; MEDIA = defecto funcional o deuda que debe cerrarse en RC; BAJA = limpieza.

---

## 1. Hallazgos BLOQUEANTE

### B-01 — El relay rechaza `actions: []`, rompiendo el lockstep online
- `server/src/transport.js:122-125`: `(message.actions.length === 0 || ...)` → `fail('bad-actions', ...)`.
- `protocol/index.js:72-83` (`readActions`) y `protocol/index.d.ts:42` aceptan `actions: []`; `engine/src/input/virtual.ts:8` define `InputFrame` como array que puede estar vacío; `engine/src/core/simulation.ts:149` usa `[]` por defecto; `engine/test/net-lockstep.test.ts:25,32` y `engine/src/net/room-client.ts:242-246` envían frames vacíos en ticks sin pulsación.
- **Impacto**: el par remoto no recibe el frame de los ticks «sin movimiento»; `engine/src/net/lockstep.ts:138-140` (`advance`) devuelve `undefined` y la cinta se detiene. Es el caso normal de juego (la mayoría de los ticks no hay tecla pulsada). El E2E tuvo que sustituir `[]` por un action ficticio `'idle'` (`e2e/net.spec.js:13-14`), que ningún juego registra: el test pasa por alto el fallo en lugar de cubrirlo. El E2E ejecutado en esta auditoría terminó en timeout de 5 min (causa no verificada en detalle; correlaciona con este rechazo y el rate limit recién añadido).
- **Propuesta**: permitir `0..MAX_ACTIONS_PER_INPUT` en el transporte (el límite superior sí es una política razonable) y restaurar `actionsFor` del E2E a `[]`. Añadir un test `transport` que relaye un frame vacío y un test `room-client` ↔ relay real con ticks vacíos.

### B-02 — `snapshot()`/`restore()` no conservan el estado que decide patrones ni la ventana DDA
- `engine/src/progression/progression.ts:42-45` crea `PatternPicker` con un `rng.fork(...)`; `snapshot()` (`:101-104`) guarda solo `bag`/`recent`; `restore()` (`:105-108`) no restaura el RNG del picker. `samples` (`:61`) tampoco entra en el snapshot, aunque `observe()` (`:86-94`) promedia sobre esa ventana.
- **Reproducción verificada** con `createProgression` (semilla 42, 6 patrones): tras `snapshot`, 20 `nextPattern()` dan `eadbfaedcbfbaedfcbcf`; con `restore(snap)` dan `eadbfcfaebdcdaebfacd`. Con DDA, `observe(-1)` tras restore da `-0.0333...` frente a `+0.0333...` en la línea temporal original.
- **Impacto**: viola la regla 5 de `AGENTS.md` («todo estado debe sobrevivir a snapshot/restore»). Replays, reanudaciones y lockstep tras restore cambian la secuencia de oleadas/patrones y la dificultad adaptativa en juegos que usan `nextPattern()`/`observe()` (los 32 declaran DDA; p. ej. `asteroids`, `pac-man`, `tetris`). Además `simulation.hash()` no lo detecta (A-01).
- **Propuesta**: extender `ProgressionState` con `rngState: number` y `samples: readonly number[]`; añadir `PatternPicker.snapshot()/restore()` del estado del RNG forkeado (`RNG.snapshot()` ya existe en `core/rng.ts:39`); restaurar ambos y añadir un test de divergencia tras snapshot/restore con patrones y DDA activos.

---

## 2. Hallazgos ALTA

### A-01 — `Simulation.hash()` no cubre progresión, acciones, scheduler ni eventos
- `engine/src/core/simulation.ts:158-160`: `${clock.tick}:${rng.state}:${stateOps.hash(state)}` .
- El snapshot sí incluye `scheduler`, `actions` y `progression` (`:161-170`), pero el hash no. `engine/src/game/progress-tracking.ts` y los plugins de render consumen eventos que tampoco se hashean.
- **Impacto**: un desync en la cola de timers, en el estado de entrada o en la curva/patrones (B-02) puede pasar desapercibido en la comparación de hashes del relay; el golden `2e062b88-168` solo cubre `demoGame`, que no tiene `progression` (`engine/src/game/example.ts:15-40`).
- **Propuesta**: mantener el hash legacy para compatibilidad del golden y añadir `hashExtended()` con `progression.snapshot()` + `actions.snapshot()` + `scheduler.snapshot()`; usarlo en `net` para detección de desync y en tests de los 32 juegos. No cambiar el golden sin explicación (`AGENTS.md`).

### A-02 — Un jugador que se une a mitad de partida puede crear cintas divergentes
- `engine/src/net/lockstep.ts:96-100`: `addPlayer(id, fromTick = lastAdvanced + 1)`; `engine/src/net/room-client.ts:168` llama `addPlayer(id)` sin tick; el mensaje `peer-joined` (`protocol/index.d.ts:84-87`) no incluye tick.
- **Impacto**: cada cliente calcula `joinedAt` con su propio `lastAdvanced`; si difieren (latencia/stall), el conjunto de jugadores activos por tick diverge y `advance()` entrega cintas distintas sin que el protocolo lo detecte. `joined` tampoco transporta ticks de ingreso para los jugadores ya presentes.
- **Propuesta**: añadir `fromTick` a `peer-joined`/`joined`, asignarlo en el servidor (`server/src/room.js:71-88`) y pasarlo en `room-client.ts:168`. Test con dos clientes en ticks locales distintos.

### A-03 — La ventana de tick del transporte se aplica también a `hash` y es demasiado estrecha para `delay: 3`
- `server/src/transport.js:18-24` (`tickInWindow`, `TICK_WINDOW_BACK=2`) y `:127-134`: la misma `lastTick` (actualizada por inputs y hashes) valida ambos tipos de mensaje.
- `engine/src/net/room-client.ts:248-252` envía el hash del tick local `t` mientras los inputs se envían en `t + delay` (`engine/src/net/lockstep.ts:108-113`); con `delay: 3`, `hash(t)` queda fuera de `[lastTick-2, ...]` y se rechaza.
- **Impacto**: se pierden hashes legítimos → `checkHashes()` (`lockstep.ts:158-169`) no reporta desyncs reales. Los inputs atrasados más de 2 ticks también se descartan silenciosamente.
- **Propuesta**: ventanas separadas para input y hash, parametrizar el margen según `delay` (o usar el tick de la sala, no el último mensaje recibido), y test con `delay: 3` + hash en el tick corriente.

### A-04 — El HUB no cablea el cliente online aunque el catálogo anuncia el modo
- `engine/src/games/pong/game.ts:70` declara `modes: ['solo','local','vsAI','online']`; `engine/src/ui/hub-model.ts:55` muestra la etiqueta `online`; `engine/demo/main.ts` no importa `createRoomClient` (verificado por grep) y solo monta `createGameSimulation` (`:430-455`). `e2e/net.spec.js` habla WebSocket crudo desde la página, sin `room-client.ts`/`lockstep.ts`.
- **Impacto**: el modo «online» del catálogo no es jugable desde el HUB publicado; los 10 minutos de relay no validan la integración cliente → servidor.
- **Propuesta**: cablear `createRoomClient` en el demo (hello → join → `submitInput`/`recordHash` desde `simulation.hash()`) o retirar `online` del catálogo hasta que exista. Añadir E2E que use el cliente real.

### A-05 — El puntero virtual no es reproducible en replay ni en red
- `engine/src/games/cell-swarm/game.ts:444` y `engine/src/games/missile-command/game.ts:250` leen `ctx.actions.pointer` dentro de `step()`.
- `engine/src/input/virtual.ts:48-53` define `Replay.pointers` pero `engine/src/tools/replay.ts:3-13` (`recordReplay`/`inputsFromReplay`) nunca lo rellena ni lo usa; `engine/src/core/simulation.ts:149` aplica `applyInputFrame` (no `applyInputFrameWithPointer`); `protocol/index.js:72-83` solo transporta acciones.
- **Impacto**: partidas de esos dos juegos no se pueden reproducir ni sincronizar por red aunque la semilla y la cinta de acciones sean iguales (el puntero lo fija el host con `setPointer` en `engine/demo/main.ts:336`).
- **Propuesta**: meter el puntero en `InputFrame` (o en un `InputPacket` versionado), usar `applyInputFrameWithPointer` en `Simulation.tick`, serializarlo en `Replay` y en el contrato v1 (nueva versión de protocolo o campo opcional con defaults fijos).

---

## 3. Código duplicado (helpers que ya existen en el motor)

| Hallazgo | Severidad | Impacto y propuesta |
| --- | --- | --- |
| `engine/src/games/defender/game.ts:98` y `engine/src/games/double-dragon/game.ts:81`: `scheduleGame()` **idéntico** (cuerpo 202/202 chars, similitud 1.00). | MEDIA | Timer con generación/reintento en pausa copiado. Subir a `core/scheduler.ts` como `scheduleGameAware(stateLike, ctx, ticks, fn)` o servicio y consumirlo desde ambos juegos. |
| `engine/src/games/columns/game.ts:42` y `engine/src/games/puyo-puyo/game.ts:45`: `emptyBoard()` con el mismo cuerpo (0.93). | BAJA | Unificar en `sim/grid.ts` (`createGrid(rows, cols, fill)`), que ya es la capa de cuadrículas. |
| `engine/src/core/state.ts:41` y `engine/src/ai/brain.ts:79`: `hashString()` FNV-1a duplicado (mismo offset, mismo multiplicador, mismo formato de salida). | MEDIA | Extraer a `core/hash.ts` y reutilizar en ambos; hoy dos implementaciones pueden divergir y cambiar formatos de hash/checksum. |
| `clamp01`: `engine/src/input/host.ts:100`, `engine/src/render/game-feel.ts:139`, `engine/src/audio/synth.ts:81`, `clamp` local en `engine/src/ai/evolution.ts:42` (más `core/math.ts:3`). | MEDIA | Cuatro copias de `clamp(v,0,1)` cuando `core/math.ts` ya exporta `clamp`; las capas externas pueden importar `core`. Sustituir por `clamp`. |
| `finite()`: `engine/src/render/game-feel.ts:143` y `engine/src/render/particles.ts:91`; `isRecord()` en `core/state.ts:14` y `ai/brain.ts:48`. | BAJA | Extraer a un módulo común de sanitización. |
| `state.pattern = ctx.progression.nextPattern() ?? state.pattern` + `emit('levelUp', ...)` repetido en `columns:315-323`, `dino-runner:168-173`, `puyo-puyo:330-340`, `tetris:315-319`. | MEDIA | Lógica de aplicación de patrón por nivel repetida en 4 juegos aunque `handleLifecycle` ya centraliza progression.update; subir a `game/lifecycle.ts` como helper `applyLevelPattern`. |
| `engine/src/games/flappy/game.ts:176-181` y `engine/src/games/pong/game.ts:227-232`: `rules` inline en vez de `singlePlayerRules` (`game/rules.ts:10`). | BAJA | Flappy y Pong son los únicos de 32 que no usan el helper; unificar, conservando la fitness particular de Flappy como parámetro. |

No se encontraron copias de la validación del protocolo fuera de `protocol/index.js`: `engine/src/net/protocol.ts` y `server/src/protocol.js` son solo reexports (coherente con `beta-03-red.md` §6).

---

## 4. Código muerto / constantes no aplicadas / exports huérfanos

| Hallazgo | Severidad | Impacto y propuesta |
| --- | --- | --- |
| `hazard` declarado en las curvas pero **nunca leído** en: `columns/game.ts:281-283`, `dino-runner/game.ts:138-140`, `missile-command/game.ts:195-197`, `pole-position/game.ts:205-207`, `puyo-puyo/game.ts:295-297`, `tetris/game.ts:284-288`, `pong/game.ts:76-78`. | MEDIA | `progression.state.hazard`Sube con el nivel pero no afecta al juego: la dificultad declarada es mentira en 7/32 títulos. Aplicarlo (velocidad/tamaño/frecuencia) o declarar `hazard: 0` con comentario explícito y ajustar el test `games-*.test.ts` que solo comprueba la curva, no su uso. |
| `engine/src/games/flappy/game.ts:62-63,90-99`: `dda.enabled: true` pero **ningún** `progression.observe()` en el juego; el patrón `'center'` cae en `ctx.rng.next()` en lugar de fijar el centro. | MEDIA | DDA inerte y patrón declarado no aplicado. Llamar `ctx.progression.observe(...)` en score/crash y hacer que `'center'` use `zone = 0.5` (sin consumir RNG, oconsumiéndolo de forma explícita y documentada). |
| `engine/src/core/simulation.ts:47,105-107`: `StepContext.rngFor(namespace)` no es usado por ningún juego ni plugin. | BAJA | API huérfana con una promesa de aislamiento de streams que nadie verifica; documentar su uso previsto o retirarla. Si se mantiene, debe entrar en `Snapshot` (hoy cada llamada crea un fork nuevo). |
| `engine/src/index.ts:161` y `:168`: `export * from './render/thumbnail.js'` dos veces. | BAJA | Export duplicado inofensivo pero ruidoso en `.d.ts`; eliminar una línea. |
| `engine/src/render/game-feel.ts:41-59`: presets `chain`, `coin`, `gameover`, `powerUp`, `victory` nunca coinciden con eventos emitidos; en paralelo, >100 tipos emitidos por los juegos (`extraLife`, `bonus`, `hardDrop`, `stage`, …) no tienen preset ni regla en `engine/src/audio/manager.ts:20-44`. | MEDIA | La mayoría del «juice» declarado por los juegos no produce sonido ni feedback visual. Unificar nombres (`gameOver` vs `gameover`) y añadir un test que compruebe que todo evento `JUICE_EVENTS` (`game/events.ts:3-22`) tiene preset y mapeo audio. |
| `engine/src/core/state.ts:28-33`: `undefined` se serializa como `null` (`JSON.stringify(undefined) ?? 'null'`); `{a: undefined}` y `{a: null}` colisionan en el hash. | BAJA | Cambiar a un centinela explícito (`'"undefined"'`) o prohibir `undefined` en el estado y validarlo en tests. |
| `engine/src/core/scheduler.ts:75-78`: `restore()` lanza si el handler fue cancelado tras el snapshot (`cancel()` borra de `handlers`). | BAJA | `SchedulerSnapshot` no puede serializar closures; documentar la limitación o conservar handlers en un historial acotado para que restore sea siempre posible. |

`GameMeta` y la mayoría de los `export`s sin referencias internas son API pública intencionada (`engine/src/index.ts` los reexporta); no se han marcado como muertos. `todos los imports` están usados: `tsconfig.json` tiene `noUnusedLocals/noUnusedParameters` y `npm run typecheck` pasa.

---

## 5. Frontera de dependencias y regla «el motor coordina todo»

- `engine/test/import-graph.test.ts` pasa: `sim/ai/progression/core/game` no importan capas externas, `games` solo importa rutas relativas internas, `render/audio` no arrastran `sim/game` (salvo la excepción documentada `render/thumbnail.ts`), `net` no usa DOM. **Sin hallazgos nuevos**.
- Los juegos usan los servicios del motor (`ctx.rng`, `ctx.schedule`, `ctx.emit`, `ctx.progression`, `services.get<CollisionService/PathfindingService>`) y no reimplementan el bucle ni la persistencia. `installAchievements` (`engine/src/index.ts:146-155`) es el único punto que inyecta el plugin de persistencia, y el demo lo usa (`engine/demo/main.ts:72`): correcto.
- Excepción a revisar: la capa `game` declara datos pero `game/progress-tracking.ts` contiene toda la lógica de observación/counters; está permitido por el grafo porque no importa `store/`. **No es una violación**, pero conviene documentar que «el motor coordina» incluye esta orquestación pura.
- **No verificado**: comportamiento en navegador de la integración online (ver A-04); el E2E usa un socket crudo.

---

## 6. Determinismo y golden hash

- APIs prohibidas: **limpio** en las capas y los 32 juegos (ver §0). `core/loop.ts:69-101` usa RAF/`performance.now` fuera de `init`/`step`, y `render/thumbnail.ts:33` usa DOM en presentación: ambos legítimos.
- Golden `2e062b88-168`: **verificado** (`test/determinism.test.ts` 5/5). Cubre solo `demoGame`; no cubre los 32 juegos con `progression` activa.
- Orden de consumo RNG: `progressionPlugin` usa `api.rng.fork(0x50524f47)` (`progression.ts:42-45`), por lo que el RNG principal no se altera: correcto. El RNG derivado **no se restaura** (B-02). Los plugins reciben el RNG compartido (`core/plugins.ts:126-133`) y se ordenan topológicamente (`core/plugins.ts:70-99`); el orden es estable mientras la configuración de plugins sea idéntica en todos los nodos (no hay test que lo garantice en red).
- Serialización: `core/state.ts:23-39` ordena claves y trata finitos/infinitos de forma determinista; `stableStringify` colisiona `undefined` con `null` (§4). `structuredClone` con fallback a JSON pierde `NaN`/`Infinity` si el entorno no lo soporta (BAJA, no verificado en navegadores antiguos).
- `lockstep.canonical()` (`engine/src/net/lockstep.ts:50-52`) deduplica y ordena acciones: determinista. La cinta se deriva de `activeAt(tick)` ordenado (`:76`): determinista **si** `joinedAt` es igual en todos (A-02).
- `scheduler.advance()` (`core/scheduler.ts:44-53`) itera por orden de inserción: estable; los callbacks que reprograman timers se ejecutan en el mismo tick de forma predecible.

---

## 7. Seguridad y robustez

- `innerHTML`, `eval`, `Function`, `document.write`: **ausentes**. La UI usa `textContent` (`ui/shell.ts:105-122`, `ui/hud.ts:57-61`).
- `protocol/index.js` valida envelopes, longitudes, caracteres de control, `tick`, acciones únicas y hashes antes de relayar; `server/src/transport.js` responden errores sin lanzar en el parseo. Correcto.
- Correcciones concurrentes ya aplicadas en el árbol (R1/R2/R3 de `beta-03-red.md`): `joined()` valida `hostId` (`protocol/index.js:269-278`), la sala se cierra antes de emitir host nulo (`server/src/room.js:71-108, 184-206`), `NetSocket` escucha `close`/`error` y `send()` respeta `readyState` (`engine/src/net/room-client.ts:91-120`), `maxPayload`/rate limit/heartbeat/TTL en `server/src/transport.js:10-15,159-172`. **Revalidar tras confirmar**; ver B-01 y A-03 por regresiones de esas correcciones.
- Riesgo restante: no hay límite de salas por conexión/IP (`server/src/room.js:180-185` crea sala en cualquier `join`); un único cliente puede crear un número ilimitado de salas hasta el TTL de 5 min. MEDIA: añadir cuota por socket/IP o `verifyClient`.
- `server/src/index.js:12-17` valida el puerto; `createRealtimeServer` (`transport.js:27-30`) no valida `options.port` (R10 de la auditoría de red, aún abierto). BAJA.
- `randomUUID().replaceAll('-','').slice(0,12)` (`transport.js:74`) reduce un UUID a 48 bits sin comprobación de colisión; bajo riesgo pero los ids son la clave de `Room.members`. BAJA.

---

## 8. Cobertura de tests

- Los 32 juegos tienen test de determinismo, subida de dificultad, `observe()` finito y evento de juice en `engine/test/games-*.test.ts` + `flappy.test.ts` + `pong.test.ts`. Inventario de imports: 93/97 módulos de `engine/src` son referenciados por algún test.
- Módulos críticos **sin test directo**: `engine/src/core/state.ts` (serialización/hash: donde viven B-02/A-01), `engine/src/game/events.ts`, `engine/src/store/progress.ts`, `engine/src/tools/headless-cli.ts`. Cubiertos solo de forma indirecta. ALTA para `core/state.ts` + `progression`.
- La prohibición de APIs se comprueba por regex solo en 7 juegos (`games-puzzle.test.ts:136-143`) y en el batch de shooters (`games-shooters.test.ts:168-178`); `games-maze`/`games-driving` no la verifican. El escaneo manual de los 32 salió limpio, pero falta un test de catálogo que proteja a futuros juegos. MEDIA.
- `net/room-client.test.ts` usa `MockSocket`: no hay test de `room-client` ↔ relay real (`ws`) con desync, caída del host, `delay: 3` ni `peer-joined` a mitad de partida (A-02). ALTA.
- `e2e/net.spec.js:9` usa `HASH_VALUE` **constante** (`2e062b88-168`) en lugar de calcular `simulation.hash()`: los 36 000 hashes relayados son idénticos por construcción. El test demuestra relay, no determinismo de dos simulaciones reales. ALTA (falso positivo de «10 min online idénticos»).
- `npm run check` no incluye `protocol` ni E2E (ver `beta-03-docs-ci.md`); B-01/A-04 pudieron pasar desapercibidos por ello.

---

## 9. No verificado

- No se ejecutó una sesión humana de 10 minutos (fuera de alcance estático).
- No se comprobó el efecto de B-02 en las 32 partidas completas; la divergencia se demostró en `createProgression` de forma aislada.
- No se determinó la causa exacta del timeout del E2E de red (ejecución interrumpida tras el primer fallo por timeout de 5 min y retries).
- No se auditarón artefactos generados, CI ni documentación (cubiertos por `beta-03-docs-ci.md`).
- No se comprobó el comportamiento de `structuredClone` en todos los navegadores soportados.

---

## 10. Recomendación de RC

**No promocionar a RC** mientras estén abiertos B-01 y B-02, y sin cerrar A-01 a A-05 o aceptarlas explícitamente como riesgo conocido. La base estática (fronteras, APIs prohibidas, golden hash, ausencia de `innerHTML`/`eval`) está en buen estado; el riesgo concentra en determinismo de snapshot/progresión y en el contrato de input online.

---

## 11. Cierre de A-02, A-03 y A-04 (30-nov-2026)

Revisión del árbol de trabajo tras la implementación de los hallazgos altos de esta
auditoría. **Las líneas de las secciones 0-10 corresponden a la instantánea del
29-nov y no se han reescrito**; las referencias de abajo son las vigentes hoy.

### A-02 — `peer-joined` con tick de sala: CERRADO
- `protocol/index.js:64-70` valida `tick` con `readTick()`; `:193-200` exige el campo en
  `peer-joined` (sin él: `bad-tick`); `:289-290` lo construye y lo valida al crear el mensaje.
- `protocol/index.d.ts:84-88` tipa `PeerJoinedMessage.tick` y `:159` declara
  `peerJoined(client, tick)`.
- `server/src/room.js:27-31` mantiene `currentTick` (máximo relayado) y `:88` lo emite en
  cada `peer-joined`; `:125` lo actualiza para inputs y hashes.
- `engine/src/net/lockstep.ts:98-103` añade `alignBase()` (nunca retrocede) y `:104-109`
  acepta `fromTick` explícito; `engine/src/net/room-client.ts:184-192` guarda el tick del
  servidor, alinea la base y registra al jugador con ese tick; `:172-180` reutiliza el tick
  guardado si el snapshot llega después.
- Tests: `protocol/test/protocol.test.js:32`, `server/test/room.test.js:66`,
  `engine/test/net-protocol.test.ts:141`, `engine/test/net-lockstep.test.ts:140` (dos
  clientes con `lastAdvanced` distinto convergen) y `engine/test/net-room-client.test.ts:275`.
- **Límite conocido**: el snapshot `joined` sigue sin llevar ticks por jugador; el base
  compartido depende de que `peer-joined` llegue al cliente (el servidor lo emite antes
  del snapshot). Un cliente que se une a una sala ya avanzada y se queda sin ese evento
  no recupera el tick por la vía del snapshot.

### A-03 — Ventana de ticks con delay 3: CERRADO
- `server/src/transport.js:16-19` separa constantes (`TICK_WINDOW_BACK=2`,
  `TICK_WINDOW_AHEAD=300`, `INPUT_DELAY_MARGIN=3`); `:34` configura la ventana de input
  como `2 + 3` hacia atrás; `:139-149` la aplica solo a `input`; `:150-158` valida `hash`
  contra `max(room.currentTick, lastTick) + 300` sin margen hacia atrás (un hash atrasado
  se relaya y la sala decide si lo compara).
- Tests: `server/test/transport.test.js:170` (tick fuera de ventana y hash atrasado),
  `:205` (input en tick 3 + hash en tick 0 sin error) y
  `engine/test/net-room-client.test.ts:299` (delay 3, hash en tick corriente y desync).
- Consecuencia: el tick «sin movimiento» con `actions: []` se relaya tal cual (B-01 ya
  cerrado en el árbol) y los hashes legítimos con `delay: 3` ya no se descartan.

### A-04 — Modo online cableado en el HUB: CERRADO
- `engine/demo/main.ts:12` importa `createRoomClient`; `:64-74` enlaza los elementos de la
  vista de sala; `:462-501` ejecuta el bucle lockstep (`submitInput` + `recordHash` desde
  `simulation.hash()`, delay 3); `:504-559` hace hello/join sobre un `NetSocket` inyectado
  y actualiza roster, tick, hash y desync. El modo local sigue intacto y la sala es
  opt-in (`showHub()` desconecta).
- `engine/index.html:172-204` y el generado `index.html:172-204` contienen código,
  nombre, roster, estado, tick, hash y desync; `engine/demo/hub.css:283-327` da estilo al
  panel; `engine/src/ui/hub-model.ts:161-166,173-180` aporta la URL del relay y el roster.
- `e2e/hub.spec.js:703-776`: dos páginas, `page.waitForEvent('websocket')` en `:738`,
  mismo código/semilla, roster con ambos nombres, tick > 30, hashes iguales y `desync = 0`
  en las dos, y abandono limpio. Tests nuevos de modelo en `engine/test/hub-model.test.ts:214`.

### Validación ejecutada (30-nov-2026)

| Comando | Resultado |
| --- | --- |
| `npm test` | ✅ 42 archivos / 475 tests (473 + 2 nuevos de `hub-model`). |
| `npm test -w @arcade/server` | ✅ 20/20, 0 fallos. |
| `npm test -w @arcade/protocol` | ✅ 3/3, 0 fallos. |
| `npm run typecheck` | ✅ exit 0. |
| `npm run test:e2e` | ✅ 24 passed (23 HUB + 1 red de 36 000 ticks), incluido el caso online. |
| `npm run build:hub` | ✅ exit 0; `index.html` + `assets/` regenerados en la raíz. |

**Estado de RD pendiente**: B-01 y B-02 (bloqueantes) y A-01, A-05 (alta) no se han
tocado en esta revisión; la recomendación de RC de la sección 10 sigue vigente para
esos puntos. Sí se consideran cerrados A-02, A-03 y A-04 dentro del alcance descrito.
