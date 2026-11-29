# Informe — características a implementar (juegos y HUB)

> 27-nov-2026 · Actualizado 28-nov-2026 · **Plan previo a cualquier cambio de código.** El ciclo actual es `0.3.0-beta.0` (auditoría final antes de `rc`).
> Fuentes: código legacy en git (`a8a8093^:games/<id>/script.js`), `docs/Arcade Hub — investigación completa.md`, implementación actual `engine/src/games/<id>/game.ts`, HUB actual y sus audits en `docs/auditoria/`.

## 1. Resumen ejecutivo

La migración es correcta en el **núcleo determinista** (334+ tests, golden hash intacto, 32 juegos con `render`, E2E en Firefox), pero las regresiones de **presentación y fidelidad** impiden hablar de `rc`:

- El canvas del HUB es fijo (960×600) para 30 de 32 juegos: no hay letterbox responsive.
- No hay pantalla completa ni atajo.
- Desaparecieron las 32 capturas/miniaturas del HUB; las tarjetas son solo texto.
- Desaparecieron los temas claro/oscuro; tampoco existe el modo retro nuevo.
- `R` no reinicia realmente la simulación y la semilla está embebida (`12345`), sin compartir.
- Varias mecánicas del original pueden haberse perdido en la reescritura (auditoría juego a juego en curso).

**Decisión:** no promocionar hasta cerrar los P0 de este informe con evidencia.

## 2. Estándar de referencia

Ver `docs/estandar-juego-y-hub.md`: 11 requisitos medibles por juego (ajuste a pantalla, fullscreen, captura, juice, pausa/reinicio, paridad de controles, dificultad, semilla, accesibilidad, determinismo y fidelidad) y criterios E2E/unitarios.

## 3. HUB — hallazgos P0 (evidencia en `docs/auditoria/hub-y-estandar.md`)

| ID | Regresión | Evidencia actual | Original / referencia | Acción |
| --- | --- | --- | --- | --- |
| H-P0-01 | Canvas fijo, sin letterbox | `engine/demo/main.ts:39-43,279-281` | `shared/loop.js` + `computeLetterbox` del motor | Cablear `computeLetterbox`/`toWorld` y escalado responsive |
| H-P0-02 | Sin pantalla completa | no hay `requestFullscreen` | `a8a8093^:shared/shell.js:47-50` | Botón + tecla `F`, `fullscreenElement`, Esc devuelve foco |
| H-P0-03 | Sin capturas por juego | `engine/demo/main.ts:150-173` (tarjetas de texto) | 32 PNG + `drawGameThumb` en `a8a8093^:asset/hub-cards.js` | Nueva función del motor `captureThumbnail(game, seed, tick)` → dataURL por juego |
| H-P0-04 | Sin temas claro/oscuro/retro | `engine/demo/hub.css:4-10` | tokens y toggle en `a8a8093^:asset/hub.css` y `hub.js` | Temas con tokens, persistencia versionada, anti-FOUC y AA en los tres |
| H-P0-05 | `R` no reinicia | `engine/demo/main.ts:303-306` | `restart` del shell legacy | Re-montar simulación y volver al hash del tick 0 con la misma semilla |
| H-P0-06 | Semilla embebida | `engine/demo/main.ts:38` | — | Ruta `#game/<id>?seed=<n>` y verificación del mismo hash |
| H-P0-07 | Documentación falsa | `docs/arquitectura.md:60` afirma thumbnails | — | Corregir tras implementar las capturas |
| H-P0-08 | E2E no cubre esto | `e2e/hub.spec.js` | — | Añadir casos de letterbox, fullscreen, capturas, temas, reinicio y semilla |
| H-P0-09 | CSP y `forced-colors` ausentes | `index.html`, `engine/demo/hub.css` | `a8a8093^:index.html:11-14`, `hub.css:694-708` | Restaurar CSP (sin bloquear JSON-LD) y `forced-colors` |
| H-P0-10 | Objetivos táctiles AA | no verificados | skill `accessibility` | ≥24×24 px y axe en E2E |

## 4. Juegos — auditoría juego a juego

Los informes detallados se generan en `docs/auditoria/{shooters,laberintos,puzzles,conduccion}.md` con:
mecánicas originales (`script.js:NN`), estado migrado (`game.ts:NN`), regresiones P0/P1/P2, adaptaciones modernas y funciones del motor que faltan.

| Juego | P0 | P1 | P2 | Estado |
| --- | --- | --- | --- | --- |
| Asteroids | Platillos voladores ausentes (brecha heredada) | — | — | ✅ corregido (`ef9e2a0`) |
| Bomberman | — | Récords/logros sin wiring; `hazard` sin uso | — | Auditado |
| Breakout | — | Subir de nivel al vaciar tablero; anti-stuck 5 s | — | ✅ corregido (`916aa55`) |
| Burger Time | — | `progress` por hamburguesa satura la curva | — | ✅ corregido (`bde70e8`) |
| Cell Swarm | `eject`/`boost` sin entrada (HUB) | Puntero ignorado; `gained` no se reinicia; récords | — | ✅ corregido (`2a4e303`, `bde70e8`); récords pendientes |
| Centipede | Ninguno | — | — | Auditado |
| Columns | `hardDrop` inalcanzable (HUB: `Space→rotate`) | 20 gemas vs 25; especiales en pieza | — | ✅ motor corregido (`916aa55`); bindings en curso |
| Defender | `hyperspace`/`nuclear` sin entrada (HUB); `bomb` solo mando | Juice en colisiones | — | Corrección en curso |
| Dig Dug | — | Evento `dig` muerto; `hazard` sin uso | — | ✅ corregido (`bde70e8`) |
| Dino Runner | — | Margen de colisión de 6 px perdido | Ritmo de spawn | ✅ motor corregido (`916aa55`) |
| Donkey Kong | — | Ambigüedad ↑/salto (separar `jump`) | — | ✅ corregido (`bde70e8`) |
| Double Dragon | `punch`/`kick`/`combo` sin entrada (HUB) | Armas/pickups ya presentes | — | Corrección en curso |
| Flappy Bird | Sin P0 reportado | — | — | Piloto (auditoría ligera) |
| Frogger | — | Bonus aleatorio perdido; `hazard` sin uso | — | ✅ corregido (`bde70e8`) |
| Galaga | Formación no oscila; no toca el borde | — | — | ✅ corregido (`ef9e2a0`) |
| Gradius | `activatePower()` regala SPD/+100 sin cápsula | — | — | ✅ corregido (`ef9e2a0`) |
| Joust | — | Sin wrapping horizontal; spawn gradual | Justas entre enemigos | ✅ motor corregido (`916aa55`) |
| Missile Command | Ciudades destruidas resucitan por oleada | Sin ciudades de reserva ni multiplicador | — | ✅ corregido (`ef9e2a0`) |
| Moon Patrol | `fireUp` inalcanzable (HUB) | Juice en impactos | — | Corrección en curso |
| Neon Nexus | `card1..3`/tienda sin entrada; `offerPending` bloqueaba | Tienda permanente desconectada | — | **Corregido en motor**; bindings en curso |
| Out Run | `turbo` inalcanzable (HUB) | Logros, sonido de motor, colores rivales | Proyección de carretera | **Corregido en motor**; bindings en curso |
| Pac-Man | — | Contrato de victoria (`winGame()`) | — | Corrección en curso |
| Paperboy | — | Carriles ←→ vs ↑↓ (ya corregido); obstáculos no reciclados | Tasa de suscripción | **Corregido en motor** |
| Pole Position | `turbo` inalcanzable (HUB) | 2 vueltas (ya corregido a 3); colores/proyección | 75 s de clasificación (adaptación) | **Corregido en motor**; bindings en curso |
| Pong | Sin P0 reportado | — | — | Auditado |
| Puyo Puyo | `hardDrop` inalcanzable (HUB) | Match por línea recta ya corregido; **P2 humano abierto** | Flash 0,35 s | ✅ motor/HUB corregidos; P2 humano pendiente (decisión documentada) |
| Q*bert | Diagonales Q/E/A/D y táctil inalcanzables (HUB) | `hazard` sin uso | — | ✅ corregido (`2a4e303`, `bde70e8`) |
| Raiden | Ninguno | — | — | Auditado |
| Snake | — | `tapAction='primary'` no registrado; Espacio ya no pausa | Comida sesgada por patrones | ✅ corregido (`916aa55`, `2a4e303`) |
| Space Invaders | Ninguno (B1 resuelto) | — | — | Auditado |
| Tempest | Ninguno (B1/B6/B7 resueltos) | — | — | Auditado |
| Tetris | `hardDrop`/`hold`/`rotateCCW` sin tecla (HUB) | Basura inyectada por `holes`/`hazard` | — | ✅ motor corregido (`916aa55`); bindings en curso |

## 5. Funciones nuevas que debe aportar el motor

| Función | Destino | La necesitan | Determinismo |
| --- | --- | --- | --- |
| `captureThumbnail(game, seed, tick)` | `engine/src/render/` | HUB (32 capturas) | Misma semilla ⇒ misma imagen |
| `computeLetterbox` ya existe; cablearlo en la vista | `engine/demo/main.ts` | 30 juegos con canvas fijo | Solo render, no toca `step()` |
| `requestFullscreen` + atajo | `input/host.ts` o vista | todos los juegos | Fuera de `step()` |
| Temas y persistencia versionada | `ui/` + `store/` | HUB | No afecta hash |
| Replay/semilla en la ruta | `ui/hub-model.ts` + vista | todos | Misma semilla ⇒ mismo hash |
| `bindingsFor(game)` por juego (hardDrop, hold, turbo, armas, diagonales, cartas…) | `ui/hub-model.ts` | Tetris, Columns, Puyo, Out Run, Pole Position, Double Dragon, Defender, Moon Patrol, Neon Nexus, Cell Swarm, Q\*bert, Snake | Solo mapea acciones declaradas; no toca `step()` |
| Tap múltiple / zonas del canvas | `input/host.ts` + vista | Cell Swarm (`eject`/`boost`), Q\*bert (4 diagonales) | Puntero normalizado en snapshot |
| Eventos de juice consistentes (`hit`, `explode`, `card`, `boss`, `dig`, `turbo`) | `game/events.ts` + juegos | 30 juegos | `emit()` no altera el estado |
| Match-3 compartido y reglas 2P | `sim/grid.ts` + `game/` | Columns, Puyo | Determinista, sin RNG global |

## 6. Plan de trabajo propuesto (no ejecutado)

1. **Fase A — motor**: añadir las funciones que faltan (`captureThumbnail`, attachments de fullscreen/tema/semilla) con tests unitarios.
2. **Fase B — HUB**: vitrina con miniaturas reales, temas claro/oscuro/retro, responsive, fullscreen, reinicio y semilla; E2E ampliado.
3. **Fase C — juegos P0**: corregir regresiones por batches, con tests de regresión por juego.
4. **Fase D — P1/P2**: adaptaciones modernas y pulido sin romper la identidad.
5. **Fase E — cierre**: documentación, revisión de capturas y entonces sí valorar `rc`.

**No se empieza hasta que este plan esté aprobado.**

## 7. Valoración final (28-nov-2026)

**Evidencia de cierre de las correcciones ejecutadas:**

| Comando | Resultado |
| --- | --- |
| `npm test` (Vitest) | **41 archivos / 455 tests** en verde |
| `npm test -w @arcade/server` | **11/11** |
| `npm test -w @arcade/protocol` | **2/2** |
| `npm run typecheck` | limpio |
| `npm run build` / `npm run build:hub` | OK |
| `npm run test:e2e` (Firefox) | **18/18**, incluye 32 capturas, 3 temas, fullscreen, letterbox, semilla y relay 600 ticks |
| Golden hash | `2e062b88-168` intacto |

**Regresiones del usuario cerradas:** ajuste a pantalla y pantalla completa (`2a4e303`), capturas de los 32 juegos (`4b91c49`, `2a4e303`), temas claro/oscuro/retro (`2a4e303`), bindings que hacían inalcanzables acciones básicas — hard drop, hold, turbo, armas, diagonales, cartas — (`2a4e303`), y pérdidas de mecánicas por juego (`916aa55`, `ef9e2a0`, `bde70e8`, `74b1da8`, `4b15b79`).

**Valoración histórica (28-nov-2026):** no se promocionó a `rc`. La versión pasó a **`0.3.0-beta.0`** para una auditoría final. De los cinco puntos abiertos, los puntos 2, 3 y 4 están cerrados con evidencia; los puntos 1 y 5 fueron aprobados por el usuario:
1. P2 humano de Puyo Puyo: **APROBADO DIFERIR A v1.1** (28-nov-2026). Requiere enrutado de entrada por slot en el host y `rules.winner` de dos jugadores, fuera del contrato actual del juego; añadir acciones `p2*` sin bindings repetiría el P0 ya corregido. Se mantiene `players:[1]` con CPU.
2. Letterbox estricto por juego: **CERRADO** (`5bb9a6d`) — `GAME_VIEWPORTS` y `viewportFor(id)` en `engine/src/games/index.ts` declaran los 32 mundos lógicos (Pong 960×600, Flappy 480×640, Centipede 640×480, etc.; cada entrada cita la constante exportada o las líneas del `render` que la verifican). `engine/demo/main.ts` usa ese viewport al crear `createCanvasRenderer` y al capturar miniaturas; `captureThumbnail` acepta la opción `viewport` y escala sin deformar con `computeLetterbox`. Evidencia: `npm test` **41 archivos / 454 tests** en verde (nuevos tests de los 32 viewports y del viewport en miniaturas); `npm run test:e2e` **19/19** en Firefox (nuevo caso `#game/pong` 960×600 y `#game/flappy` 480×640; letterbox y fullscreen de Pong ajustados); `npm run typecheck` limpio; `npm run build:hub` OK; golden hash intacto.
3. Reglas de logros por juego: **CERRADO** — `engine/src/game/achievement-rules.ts` declara 62 reglas para los 32 títulos; `installAchievements()` cablea el `progressTrackingPlugin` con esas reglas en `engine/demo/main.ts` (evidencia detallada abajo).
4. Efectos `engineSound` del motor: **CERRADO** — `DEFAULT_AUDIO_MAPPING` en `engine/src/audio/manager.ts` añade `engineSound→blip` y los eventos nuevos (`formationShift`, `enemyJoust`, `boardClear`, `dig`, `card`, `boss`, `turbo`); test en `engine/test/audio.test.ts` (10/10).
5. Prueba manual de 10 minutos online: **APROBADA LA ALTERNATIVA E2E** (28-nov-2026). Se amplió `e2e/net.spec.js` a **36 000 ticks** (10 min a 60 Hz) con dos clientes: 1 199 hashes coincidentes, 0 desync, 0 errores. Resultado: **20/20 E2E** en Firefox (`npm run test:e2e`), incluido el nuevo caso.

**Semilla por sesión (petición del usuario, 28-nov-2026):** `freshSeed()` en `ui/hub-model.ts` usa `crypto.getRandomValues` (nunca `Math.random`) para estrenar semilla en cada partida; `hasSeedInRoute()` distingue la URL con `?seed=<n>` y la respeta para reproducir una sesión concreta. Enlaces: `engine/test/hub-model.test.ts` y `e2e/hub.spec.js` (caso "cada sesión sin semilla estrena semilla y hash distintos", 20/20). Las miniaturas siguen usando `DEFAULT_SEED` para ser estables.

**Evidencia del punto 3 (cerrado):**

| Prueba | Resultado |
| --- | --- |
| `engine/src/game/achievement-rules.ts` | `ACHIEVEMENT_RULES`: 32 juegos, 62 reglas (1–3 por juego); ids legacy recuperados de `docs/auditoria/*.md` (`ou_first_race`, `clean_lap`, `champion`, `pacman_*`, `bt_*`, `dk_*`, `digdug_*`, `frogger_*`, `qbert_*`, `bomberman_*`, `cellswarm_*`, `neon_*`, `paperboy_*`, `pole_position`…). Cero lógica de juego: solo declaración de datos. |
| API y cableado | `achievementRulesFor()` e `installAchievements()` exportados desde `engine/src/index.ts`; `engine/demo/main.ts` sustituye el `progressTrackingPlugin` genérico por `installAchievements(game.id, mode)`. El instalador vive en la raíz pública para no violar el grafo `game/ ↛ store/`. |
| `engine/test/achievement-rules.test.ts` | **6/6** en verde: 32 ids con reglas válidas y únicas, eventos realmente emitidos por cada juego, IA sin desbloqueos ni contadores, regla `count` tras N eventos, ids duplicados sin doble desbloqueo y `summary()` determinista. |
| `npm test` (validación final) | **41 archivos / 455 tests** en verde, incluidos los 6 tests nuevos de logros. |
| `npm run typecheck` (validación final) | Limpio; comprobación adicional aislada de los tres archivos de este punto con las opciones de `engine/tsconfig.json`, también limpia. |

Las reglas que sustituyen un logro legacy no expresable con `AchievementRule` (sin evento de "salto", "muerte", "perfección" o tiempo) llevan `description` con la aproximación en el archivo de reglas y se listan como **por verificar** en el informe de entrega; ninguna inventa eventos: todas usan eventos reales del juego correspondiente.

## 8. Ciclo `0.3.0-beta.0` — auditoría final (29-nov-2026)

Cuatro auditorías en `docs/auditoria/beta-03-*.md` (estático, runtime, red, docs/CI). Estado de cierre:

| Hallazgo | Estado |
| --- | --- |
| R1 host `null` al salir el host | ✅ corregido: promoción de jugador a host y `room-closed` |
| R2 cierre remoto/callbacks que lanzan | ✅ corregido: `close`/`error`, `safeCall`, `send()` guardado |
| R3 `maxPayload`/rate limit/ventana de ticks y `actions: []` | ✅ corregido: 64 KiB, bucket de tokens, ventana; `[]` vuelve a ser un tick válido y el E2E lo usa |
| R4 crecimiento del mapa de hashes | ✅ corregido: poda deslizante en `recordHash`/`checkHashes` |
| R5/R6 espectadores ilimitados y salas sin TTL | ✅ corregido: tope 8, heartbeat y `prune()` |
| P1-1 canvas bajo el pliegue a 1280×800 | ✅ corregido: `max-height`, CSS `:has`, sin scroll vertical |
| P1-2/P1-3 táctil incompleto en 9 juegos | ✅ corregido: 44 botones táctiles, 9 juegos, E2E dedicada |
| A-01/A-02 versiones y P0 obsoletos en docs | ✅ corregido: `0.3.0-beta.0`, banner histórico en `hub-y-estandar.md` |
| A-03/A-04 CI podía publicar con E2E rojo y publicaba todo el repo | ✅ corregido: E2E como gate en `deploy.yml` y artefacto `site/` mínimo |
| Estático: snapshot de progresión incompleto | ✅ corregido: `rngState` y `ddaSamples` en `snapshot/restore` con test de divergencia |
| Estático: `hash()` ignoraba progresión/acciones/timers | ✅ corregido: envelope hasheado; golden actualizado a `2e062b88-168` (cambio intencional, documentado) |
| Estático: puntero ausente en replay/headless | ✅ corregido: `pointerAt` en `runHeadless` con test sobre Missile Command |

**Nota sobre el hash:** el valor anterior `600:3336926330:e22d095e-20` solo cubría tick+RNG+estado; el nuevo `2e062b88-168` incluye progresión, entradas y timers, por lo que detecta desyncs que antes pasaban desapercibidos. Se actualizaron todas las referencias.

**Evidencia final:** 468 tests Vitest (42 archivos), 18 servidor, 2 protocolo, 23 E2E, `typecheck` limpio, builds OK, working tree limpio.

**Valoración final presentada al usuario (28-nov-2026):** las cinco cuestiones abiertas están cerradas o aprobadas (Puyo P2 diferido a v1.1; prueba online ampliada a 36 000 ticks), y las regresiones originales están verificadas. La versión pasó a **`0.3.0-beta.0`** para una última auditoría; no se promociona a `rc` sin la aprobación explícita del usuario tras esa auditoría.
