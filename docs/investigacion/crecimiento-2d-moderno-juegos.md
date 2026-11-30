# Investigación — Crecimiento 2D moderno de los juegos arcade

> 30-nov-2026 · **Planificación, solo lectura de código.** No se modifica ningún `game.ts`, ningún servicio del motor ni ningún test. Único artefacto escrito: este documento.
>
> Objetivo: proponer cómo convertir **4 de los 32 juegos migrados** en juegos 2D *modernos completos* (progresión, niveles, contenido, complejidad) conservando la identidad original y el motor determinista. Sin frameworks ni dependencias nuevas.

## 0. Resumen ejecutivo (10 líneas)

1. La base ya está lista: 32 juegos, 468 tests, golden hash `2e062b88-168`, `progression` declarativo, DDA acotado y `snapshot()/restore()` con `rngState`+`ddaSamples` restaurados.
2. Elegimos insignia por profundidad, variedad sembrada, facilidad de añadir niveles, retención y riesgo determinista; el shortlist entrega **Tetris, Pac-Man, Bomberman y Out Run**.
3. Tetris → campaña roguelite con relics/draft y "Zone" por ticks; reutiliza 7-bag, SRS, T-Spin, B2B y los eventos ya emitidos.
4. Pac-Man → expedición de laberintos mutables con misiones, patrón `angry` y compras entre laberintos; el laberinto clásico queda byte-idéntico en el modo arcade.
5. Bomberman → temporada de arenas con modificadores, perks por draft y (después) reglas de partida 4 jugadores; reutiliza grid y pathfinding.
6. Out Run → road trip con bifurcación de rutas, coches desbloqueables, "OutRun Miles" y misiones de etapa; exige un `roadService` compartido por física y render.
7. Arquitectura recomendada: **definiciones nuevas con id propio** (`tetris-campaign`, …) que comparten helpers puros con el arcade, en lugar de meter la campaña dentro del `step()` del juego original.
8. Así los 32 ids, sus hashes por juego y el golden siguen intactos; el HUB filtra «Arcade clásico» frente a «Campaña moderna».
9. Oleadas: 0 = servicios/persistencia; 1 = Tetris (M); 2 = Pac-Man (L); 3 = Bomberman (M, +L con 4P); 4 = Out Run (L).
10. Éxito se mide con tests de hash/snapshot/fuzz/E2E/lockstep y contadores locales versionados (sin telemetría de red): nunca se lee `localStorage`, reloj ni azar global dentro de `step()`.

## 1. Contexto y restricciones no negociables

Tomadas de `AGENTS.md`, `CLAUDE.md`, `docs/Arcade Engine — definición del proyecto (v0).md`, `docs/investigacion-dificultad-variedad.md` y las auditorías:

- **`step()` es puro.** Prohibidos `Math.random`, `Date.now`, `setTimeout`, DOM, render y audio. Azar = `ctx.rng`; timers = `ctx.schedule`/contadores de ticks; feedback = `ctx.emit`.
- **Progresión declarativa.** `progression` en la definición (`levels`, `pointsPerLevel`, `dda`, `patterns`, `avoidRepeat`); `ctx.progression.update()/observe()/nextPattern()` resuelve la curva. Nada de curvas escritas a mano dentro de `step()`.
- **DDA oculto, lento y acotado:** ventanas de cientos de ticks y `maxAdjust` 0.08–0.1 (`docs/investigacion-dificultad-variedad.md` §2). La progresión visible por nivel es la columna vertebral; la adaptación nunca reescribe la física.
- **Variedad con bolsa sembrada y veto de repetición** (`engine/src/progression/variety.ts`): misma semilla ⇒ misma secuencia. El patrón se elige en el motor, no en el juego.
- **Todo estado sobrevive a `snapshot()`/`restore()` y al hash.** `engine/src/core/simulation.ts:158-177` hashea un envelope con tick, RNG, progresión, entradas, timers y estado; `ProgressionState` incluye `rngState` y `ddaSamples` (`engine/src/progression/progression.ts`). El golden `2e062b88-168` solo cubre `demoGame` (`engine/test/determinism.test.ts:20-22`): **no debe cambiar**; los juegos nuevos tendrán sus propias referencias documentadas.
- **Persistencia fuera de `step()`.** Ya existen `store/storage.ts` (esquemas versionados + validación + migración), `store/scores.ts` (récords por `GameMode`), `store/achievements.ts`, `store/progress.ts` (contadores) y `store/progress-tracking.ts` (plugin que drena el fanout de eventos). `game/achievement-rules.ts` declara 62 reglas para los 32 juegos. La IA y los replays nunca escriben récords humanos.
- **Juice por eventos.** `eventFanoutPlugin`, partículas, audio y `render/game-feel.ts` (shake, squash, `detectReducedMotion`) ya están en el motor; el juego solo emite.
- **Sin dependencias de runtime nuevas.** Se reutilizan servicios existentes: `CollisionService`, `PathfindingService`, `GridService`, `ctx.schedule`, `replay`, `headless`, `captureThumbnail`, `GAME_VIEWPORTS`.
- **Grafo de dependencias:** `games` solo importa del motor; `game/` no arrastra `store/` ni `render/`; la persistencia se inyecta desde la raíz (`engine/src/index.ts` → `installAchievements`).

### 1.1 Brechas detectadas en las auditorías (insumo para el diseño)

| Brecha | Fuente | Consecuencia para el crecimiento 2D |
| --- | --- | --- |
| Metaprogresión (tienda de Neon Nexus, poderes permanentes) se resetea; `store/` existe pero no se consumía | `docs/auditoria/conduccion.md` §5 y §9.5 | La capa "moderna" debe apoyarse en el plugin de progreso, no en variables sueltas del juego |
| No hay reglas de victoria multijugador; `singlePlayerRules` es la única estándar | `docs/auditoria/laberintos.md` §1 y `conduccion.md` §9.1 | Las temporadas 4P de Bomberman van en oleada tardía |
| `hazard`/`spawnInterval` declarados pero sin uso en 5 juegos (Bomberman, Pac-Man, Q\*bert, Dig Dug, Burger Time) | `docs/auditoria/laberintos.md` §0.1 | Los juegos insignia deben *consumir* esos parámetros en lugar de escalar solo `dt` |
| Sin servicio de carretera/proyección; Out Run y Pole Position duplican curvas y perspectiva en `render()` con fórmulas distintas a `step()` | `docs/auditoria/conduccion.md` §9.3 | Bloqueante previo al road trip de Out Run |
| Falta un overlay declarativo para cartas/tienda (el shell tiene `openOverlay`, pero `step()` no puede usarlo) | `docs/auditoria/conduccion.md` §7 y §9.1 | Los drafts se modelan como estado + acciones (`card1..3` ya existen en Neon Nexus) y el host solo dibuja lo que el estado dice |
| `snapshot/restore` perdía el RNG del selector de patrones y la ventana DDA; el hash ignoraba progresión/entradas/timers | `docs/auditoria/beta-03-estatico.md` B-02 y A-01 | **Ya corregido** en el árbol actual; es la salvaguarda que hace viables campañas largas con restore en mitad de un draft |
| Golden y tests no cubren juegos con `progression` activa | `docs/auditoria/beta-03-estatico.md` §6 | Añadir golden por juego moderno; no tocar el golden de `demoGame` |

## 2. Criterios para elegir juegos insignia

### 2.1 Hard gates (si falla, no es insignia)

1. Identidad reconocible conservable **byte a byte en el modo arcade** (laberinto de Pac-Man, tablas SRS de Tetris, constantes de Out Run, grid 13×11 de Bomberman).
2. `step()` puro y estado íntegramente serializable; cualquier contenido nuevo entra como datos declarativos.
3. Unidad de progreso natural (líneas, laberintos, oleadas, tramos) que ya exista en `progression` y pueda ampliarse sin cambiar la física.
4. Al menos un patrón sembrado ya declarado y una bolsa de variedad.
5. Persistencia implementable con los módulos `store/` actuales, sin leer almacenamiento desde la simulación.
6. Cero dependencias nuevas y mismo viewport lógico (`GAME_VIEWPORTS`).

### 2.2 Criterios ponderados

| # | Criterio | Peso | Qué se mide |
| --- | --- | --- | --- |
| C1 | **Potencial de profundidad** | 25 % | Nº de subsistemas que interactúan sin añadir física: cola/hold/T-Spin, 4 IAs, cadenas de explosión, turbo/tráfico. |
| C2 | **Variedad disponible** | 15 % | Patrones declarados y riqueza de la bolsa (`queue7/tspin/holes`, `chase/scatter/ambush`, `cross/corridor/rush`, `curve/traffic/night`). |
| C3 | **Facilidad de añadir niveles** | 20 % | ¿Existe una frontera de fin de nivel clara y un contador de progreso? Cuánto código nuevo hace falta para un nivel más. |
| C4 | **Retención** | 25 % | Bucle de 1–3 min + meta a largo plazo + modo competitivo/diario + posibilidad de shared seed/replay. |
| C5 | **Coste / riesgo determinista** | 15 % | Superficie de render/puntero/audio touched, riesgo de divergencia de cinta, effort estimado. |

Puntuación 1–5 (5 = mejor). Pesos aplicados: `0,25·C1 + 0,15·C2 + 0,20·C3 + 0,25·C4 + 0,15·C5`.

| Juego | C1 | C2 | C3 | C4 | C5 | Total | Decisión |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Tetris** | 5 | 4 | 5 | 5 | 5 | **4,85** | Insignia, oleada 1 |
| **Pac-Man** | 5 | 4 | 5 | 5 | 3 | **4,55** | Insignia, oleada 2 |
| **Bomberman** | 4 | 4 | 5 | 5 | 4 | **4,45** | Insignia, oleada 3 |
| **Out Run** | 4 | 4 | 4 | 5 | 3 | **4,15** | Insignia, oleada 4 |
| Neon Nexus | 4 | 4 | 4 | 3 | 3 | 3,65 | Reserva: ya tiene cartas/tienda, pero depende de overlay y su bucle es menos reconocible |
| Puyo Puyo | 4 | 3 | 4 | 4 | 3 | 3,65 | Reserva: P2 humano diferido a v1.1, solapa con Tetris |
| Double Dragon | 3 | 3 | 3 | 3 | 3 | 3,00 | Descartado ahora: requiere reglas de combate/actos y más representación |
| Snake / Breakout / Pong | 2–3 | 3 | 3 | 2–3 | 5 | ≈2,8 | No insignia: poca profundidad sin inventar mecánicas ajenas |
| Resto (24) | — | — | — | — | — | — | Se mantienen como arcade puro; se reevaluarán tras la oleada 4 |

**Por qué estos cuatro:** cubren cuatro géneros distintos (puzzle, laberinto, arena, conducción) con un mismo patrón arquitectónico; así se valida que la capa "moderna" es del motor y no un parche de un juego. Ninguno requiere 3D, física general ni dependencias nuevas.

## 3. Propuestas concretas

Nota común: en todos los casos la **identidad se conserva en una definición arcade intacta** y la versión moderna es una definición nueva que comparte únicamente helpers puros. Los IDs nuevos propuestos son `tetris-campaign`, `pacman-expedition`, `bomberman-season`, `out-run-roadtrip`.

### 3.1 Tetris → `tetris-campaign`: campaña roguelite de bloques

**Identidad conservada:** tablero 10×20 + 2 filas ocultas, 7-bag sembrada, SRS completo, T-Spin full/mini, B2B, hold, ghost, hard drop, lock delay y la curva actual de 5 niveles a 8 líneas (`engine/src/games/tetris/game.ts:277-296`). Eventos existentes: `lineClear`, `tspin`, `tetris`, `levelUp`, `hardDrop`, `hold`, `gameOver`.

**Transformación:** una campaña de **12 salas en 4 actos** con un objetivo declarado por sala (p. ej. «12 líneas», «3 T-Spins», «sobrevive 300 ticks con basura», «limpia 4 columnas con la pieza final»). Al terminar una sala entra un estado `intermission` (dentro de `step()`, sin reloj real) que ofrece **3 módulos/relics**; se elige con `card1|card2|card3` (acciones ya existentes en Neon Nexus, sin nuevos bindings). Los relics son datos: tabla `id → { grade, maxStack, event }` con modificadores numéricos acotados.

**Mecánicas nuevas:**
- **Zone** (de Tetris Effect, adaptado): presupuesto de ticks en los que la gravedad se congela; se gasta con `hardDrop`/`hold` y se emite `zone`; siempre contado en ticks, nunca en segundos reales.
- **Relics** de ejemplo: `comboEngine` (bonus por combo), `garbageFilter` (reduce huecos de la basura entrante), `deepHold` (segundo slot), `lockAnchor` (+reset de lock delay), `tspinLens` (puntaje T-Spin). Sinergias = reglas declarativas sobre la tabla, no `if` de física.
- **Basura con propósito:** la inyección por `holes`/`hazard` ya existe (`game.ts:153-163,328-331`); en campaña se usa como obstáculo de sala, no como castigo aleatorio.
- **Semilla diaria:** misma seed + misma cinta + mismo `runConfig` ⇒ mismo draft y misma sala.

**Progreso persistente:** código de relics desbloqueados, mejor sala alcanzada, mejor campaña por modo, logros nuevos (`tetris_zone_clear`, `tetris_act4`, …) añadidos a `ACHIEVEMENT_RULES`; contadores de drafts y de clears por tipo de pieza. Todo vía `progressTrackingPlugin` + `store/` versionado; la IA no escribe récords.

**Niveles y "gran desarrollo":** 12 salas × 4 actos, 5 niveles de velocidad por sala, 3 patrones actuales + `zone`, `mirror`, `garbage` como patrones nuevos de la bolsa; Marathon infinito, desafío diario y replay compartible como contenidos secundarios.

**Sistemas del motor requeridos:**
| Sistema | Estado | Uso |
| --- | --- | --- |
| `ctx.progression` + bolsa de patrones | Existente | Velocidad, `nextPattern()`, DDA acotado |
| `ctx.rng.fork('tetris-draft')` | Existente | Ofertas de relics sin tocar el RNG principal |
| `ctx.schedule`/contador de ticks | Existente | Zone y duración de sala |
| `card1..3` + bindings | Existentes (Neon Nexus) | Selección determinista |
| `progressTrackingPlugin` + `achievement-rules.ts` | Existentes | Metaprogresión y logros |
| `gameFeel`/eventFanout/audio mapping | Existentes | Juice de `zone`, `tetris`, `levelUp` |
| Tabla de contenido `relics.ts` | **Nueva, dato puro** | Sin lógica de motor ni dependencias |

**Riesgo determinismo/hash:** **Medio-bajo.** El peligro es que el draft consuma RNG global distinto según la rama (humano/IA/replay). Regla: el fork siempre consume el mismo número de valores aunque el jugador no elija; la elección llega por acción, nunca por azar. Los relics se guardan en el estado como array ordenado de ids y entran en el hash. Añadir campos a `TetrisState` cambia el hash *del nuevo id*, no el golden (que cubre `demoGame`) ni el del arcade intacto. Zone debe ser un contador de ticks, jamás `Date.now`.

**Effort: M** (capa de contenido + relics + 12 salas; sin servicios nuevos de render).

### 3.2 Pac-Man → `pacman-expedition`: laberintos vivos con misiones

**Identidad conservada:** laberinto 28×31 byte-idéntico (`game.ts:37-67`), 244 puntos, 4 fantasmas con IA propia (incluido el bug de Pinky), schedule scatter/chase, túnel, Cruise Elroy, frutas, vidas extra y el contrato de victoria documentado. El modo arcade mantiene `winGame()` al vaciar el laberinto; la campaña documenta explícitamente que encadena laberintos (adaptación ya señalada en `docs/auditoria/laberintos.md` §2, no un bug a corregir a ciegas).

**Transformación:** expedición de **12 laberintos en 3 distritos**. El laberinto 1 es el original; los siguientes son variantes generadas con `ctx.rng.fork('maze')` a partir de una bolsa de plantillas que conservan dimensiones, túnel y paridad de puntos. Cada laberinto lleva una **misión** elegida por `nextPattern()`: `chase`, `scatter`, `ambush` y la nueva `angry` (fantasmas aguantan hasta 3 golpes, de Pac-Man Championship Edition 2, `docs/auditoria/laberintos.md` §2). Misiones de ejemplo: «vacía el laberinto», «come 3 frutas», «devora 4 fantasmas en fright», «llega a la salida antes de N ticks».

**Mecánicas nuevas:**
- **Mutación entre laberintos:** al limpiarse, el laberinto cambia (muros/puntos reorganizados desde la bolsa) y se emite `mazeShift`; el render lo consume, `step()` solo cambia datos.
- **Cintas y mejoras:** entre laberintos se gastan cintas en 4 mejoras acotadas (vida extra, fright más largo, combo +1 nivel, "radar" que muestra el objetivo de Blinky). Se eligen con `card1..3`; nivel máximo por mejora declarado en datos.
- **Uso real de parámetros muertos:** `hazard` modula la frecuencia de `angry` y la velocidad relativa de los fantasmas; `spawnInterval` gobierna la aparición de frutas (hoy solo escala `dt`).
- **Estela de fantasmas** como contenido visual derivado de eventos (sin lógica nueva en `step()`).

**Progreso persistente:** mejor distancia de expedición, laberintos desbloqueados, mejoras permanentes compradas con cintas *fuera de la simulación*, logros `pacman_*` existentes más nuevos (`pacmaze_angry`, `pacmaze_district3`); récords por modo. La configuración de mejoras se inyecta como dato inmutable en `init(seed, ctx)`/`runConfig` para que todos los participantes de una sala online vean la misma partida (ver §3.5).

**Niveles y "gran desarrollo":** 4 niveles de la curva actual × 12 laberintos, 3 distritos, misiones diarias con seed compartible, modo entrenamiento de fantasmas contra la IA (`demo`) y, como extensión diferida, co-op 2P (mismo motivo que Puyo P2: `rules.winner` de dos jugadores queda fuera del contrato actual, `docs/informe-caracteristicas-juegos.md` §7).

**Sistemas del motor requeridos:**
| Sistema | Estado | Uso |
| --- | --- | --- |
| `ctx.progression` con patrón `angry` añadido | Existente + dato nuevo | Bolsa `chase/scatter/ambush/angry` |
| `ctx.rng.fork('maze')` | Existente | Variantes de laberinto y reorden de misiones |
| `PathfindingService` + `GridService` | Existentes (`game.ts:386, sim/pathfinding.ts`) | Objetivos de fantasmas y salida |
| `card1..3` + `offerPending` | Existentes (Neon Nexus) | Compras entre laberintos |
| `progressTrackingPlugin` + `store/` | Existentes | Cintas, mejoras, logros, récords |
| Generador de laberintos | **Nuevo, helpers puros** | Plantillas + mutación; debe respetar el túnel y la conectividad |

**Riesgo determinismo/hash:** **Alto si se genera mal.** El laberinto ya vive en el estado (`PacmanState.maze`), así que la mutación es snapshot-safe *si* usa solo `ctx.rng` y datos declarados; prohibido `Math.random`, `Date.now` o depender del orden de iteración de un `Set`/objeto sin ordenar. La misión y la oferta deben decidirse antes de que el jugador introduzca entradas para que humano, IA y replay consuman la misma cinta. El laberinto clásico se mantiene como constante inmutable para que el hash del arcade no cambie. **Effort: L.**

### 3.3 Bomberman → `bomberman-season`: arenas por temporadas

**Identidad conservada:** grid 13×11 con borde sólido, muros pares y ladrillos, cadena de detonación, 5 power-ups (incluido detonador), `balloon`/`oneal` con `greedyStep`, puerta trasera, 3 vidas (`engine/src/games/bomberman/game.ts:331-344`; `docs/auditoria/laberintos.md` §1).

**Transformación:** temporada de **12 arenas** con un modificador por arena elegido de la bolsa (`cross`, `corridor`, `rush` existentes más `rebuild` — los ladrillos se regeneran por oleada —, `fog` — solo oscurece el render, no cambia información en `step()` — y `timed` — la puerta se cierra tras N ticks). Objetivos por arena: «elimina a todos», «llega a la puerta», «destruye 12 ladrillos», «sobrevive N ticks». Entre arenas, draft de **1 de 3 perks** (+bomba, +rango, +velocidad, detonador, escudo), con límites declarados.

**Mecánicas nuevas:**
- **Reglas de partida** (fase posterior): último en pie y por equipos, con `rules.winner` multijugador; el motor ya declara slots humano/IA/remoto y lockstep, pero `singlePlayerRules` es la única regla estándar (`docs/auditoria/laberintos.md` §1).
- **Temporada con seed:** misma seed ⇒ mismas arenas, mismos drops y mismos perks ofertados.
- **Uso de `hazard`/`spawnInterval`:** densidad de ladrillos/número de enemigos y cadencia de pickups (hoy declarados y sin uso).
- **Efectos y audio** ya emitidos (`explode`, `brick`, `enemyHit`, `doorOpen`, `bomb`) alimentan `gameFeel` y el mapping de audio.

**Progreso persistente:** mejor arena de temporada, arenas y modificadores desbloqueados, perks permanentes de bajo nivel (capados para no romper el equilibrio), logros `bomberman_*` existentes y contadores de bajas/detonaciones; todo por modo, sin que la IA escriba récords.

**Niveles y "gran desarrollo":** 3 niveles de la curva actual × 12 arenas, tabla de temporadas rotativas, desafío diario y, en la extensión, salas 4 jugadores con clasificación local (sin ranking global, fuera de alcance según la definición v0).

**Sistemas del motor requeridos:**
| Sistema | Estado | Uso |
| --- | --- | --- |
| `GridService` + `PathfindingService` | Existentes, **infrautilizados** en este juego | Generación y enemigos |
| `ctx.progression` + bolsa ampliada | Existente + patrones nuevos | Modificadores de arena |
| `card1..3`, `offerPending` | Existentes | Perks |
| `gameFeel`/partículas/audio | Existentes | Explosiones y shake |
| `rules` de victoria 1v1/equipos | **Nuevo, dato/regla declarativa** | Solo para la extensión 4P |
| Persistencia `store/` | Existente | Temporada y desbloqueos |

**Riesgo determinismo/hash:** **Medio.** La generación del grid y los drops de power-ups ya usan `ctx.rng`; los perks deben guardarse como ids ordenados en el estado y aplicarse como multiplicadores declarados, nunca como ramas que cambien el orden de consumo RNG. En 4P, todos los clientes deben compartir la misma configuración de temporada; si un jugador tiene un perk desbloqueado que otro no, la cinta diverge (§3.5). El grid del arcade se deja intacto. **Effort: M** (temporada individual) / **L** (con reglas 4P y salas online).

### 3.4 Out Run → `out-run-roadtrip`: road trip con etapas y mejoras

**Identidad conservada:** carretera pseudo-3D de 300 segmentos × 12, 5 tramos, curvas/colinas/árboles, 8 rivales con 5 colores, turbo 2,5 s / 6 s, límite de 75 s +15 s por tramo y las constantes físicas de `engine/src/games/out-run/game.ts:13-27`. Eventos `turbo`, `stage`, `levelUp`, `crash`, `hit`, `explode`, `engineSound`, `win`.

**Transformación:** viaje de **5 etapas con bifurcación**. Al final de cada etapa se ofrecen dos rutas (A/B) y se elige con `left/right` en un estado `fork` declarado; hay 3 rutas temáticas (coastal, alpine, night) que alteran la bolsa de segmentos y el clima (`curve`, `traffic`, `night` existentes + `rain`). Coches desbloqueables con datos declarados `accel/topSpeed/handling/turboMult` (sin cambiar la física, solo sus parámetros). Misiones de etapa: «adelanta a 3 rivales de color X», «llega al checkpoint antes de N ticks», «termina sin crash».

**Mecánicas nuevas:**
- **Bifurcación de rutas** (de OutRun 2006: Coast 2 Coast, `docs/auditoria/conduccion.md` §6): la elección entra en el estado y se hashea.
- **OutRun Miles:** moneda local acumulada por distancia, gastada en desbloquear rutas, coches y playlist de música; persistida en contadores versionados (`store/progress.ts`).
- **Rivales con personalidad:** patrones de la bolsa (`aggressive`, `defensive`, `slipstream`) que cambian su velocidad y deriva lateral con datos, no con lógica de física nueva.
- **Time attack con fantasma** usando `tools/replay.ts`, y campeonato `vsAI`/`demo` con los checkpoints de IA existentes.

**Progreso persistente:** millas, rutas/coches desbloqueados, mejor tiempo por ruta+coche+modo, logros `ou_*` existentes y nuevos (`ou_roadtrip`, `ou_fork3`); seed diaria compartible.

**Niveles y "gran desarrollo":** 3 niveles por etapa × 5 etapas × 3 rutas, 4 clases de coche, dificultad Fácil/Normal/Difícil por checkpoints de IA y tableros locales por modo.

**Sistemas del motor requeridos:**
| Sistema | Estado | Uso |
| --- | --- | --- |
| `roadService` (`curveAt`, `project`, `bandAt`) compartido por `step()` y `render()` | **Nuevo, puro** (auditoría §9.3) | Evita dos proyecciones divergentes |
| `ctx.progression` + bolsa `curve/traffic/night/rain` | Existente + dato nuevo | Dificultad y clima |
| `ctx.schedule`/ticks | Existente | Turbo, temporizador y forks |
| `gameFeel` + `DEFAULT_AUDIO_MAPPING` (`engineSound`, `turbo`) | Existentes | Shake en crash, motor y turbo |
| Overlay declarativo para `fork`/garage | **Nuevo en la capa UI**, estado + `left/right` en `step()` | Sin DOM en la simulación |
| `progressTrackingPlugin`/`store/` | Existente | Millas, desbloqueos y récords |
| `captureThumbnail` + `GAME_VIEWPORTS` | Existentes | Tarjetas del nuevo id (480×360) |

**Riesgo determinismo/hash:** **Alto en la capa de presentación.** La proyección y el clipping son render puro: si el `roadService` alimenta la física con valores distintos entre navegadores (p. ej. `Math.sin` no tabulado), el lockstep diverge. Regla: el servicio devuelve datos enteros/tablas precalculadas y **render consume, nunca escribe estado**; la deriva lateral ya usada por `step()` y el dibujo (`curveDrift`) se unifica como dato. El temporizador y el turbo siguen siendo ticks. La configuración de coche/ruta se inyecta en `init` y entra en el hash. **Effort: L** (M si la primera entrega usa una sola ruta y pospone el `roadService`).

### 3.5 Regla transversal: metaprogresión sin romper la cinta

Los desbloqueos persistentes **no pueden leerse dentro de `step()`**: dos jugadores con distinta colección de relics/coches generarían cintas distintas. Solución sin dependencias nuevas:

1. El `store/` (fuera de la simulación) produce un `runConfig` inmutable y versionado: `{ v, gameId, seed, loadout: string[] (ordenado), difficulty, mode }`.
2. `init(seed, ctx)` recibe ese `runConfig` por inyección del host (o un servicio de configuración en `ctx.services`); el `runConfig` entra en el snapshot y, por tanto, en el hash del envelope.
3. En `solo`/`vsAI`/`demo` cualquier loadout es válido; en `online` la sala fuerza un loadout común (o limita la campaña a `solo` hasta que haya negociación de configuración en el protocolo).
4. La IA y los replays usan el mismo `runConfig`; `progressTrackingPlugin` con `owner: 'ai'` nunca escribe récords humanos.

## 4. Tabla comparativa final

| Juego moderno | Transformación | Sistemas nuevos del motor | Riesgo determinismo | Effort |
| --- | --- | --- | --- | --- |
| `tetris-campaign` | Campaña 12 salas + relics + Zone | Tabla de relics (dato) | Medio-bajo (draft con fork) | **M** |
| `pacman-expedition` | 12 laberintos + misiones + patrón `angry` | Generador de laberintos (helpers puros) | Alto (mutación y RNG) | **L** |
| `bomberman-season` | 12 arenas + perks + temporada | Reglas 4P (solo extensión) | Medio (loadout compartido) | **M / L con 4P** |
| `out-run-roadtrip` | 5 etapas + rutas + coches + miles | `roadService` + overlay de fork | Alto (render ↔ física) | **L** |

## 5. Plan por oleadas y convivencia con los 32 arcade

### 5.1 Arquitectura de convivencia (decisión recomendada)

**Crear definiciones nuevas con id propio**, no añadir un interruptor de campaña dentro del `step()` del juego actual:

- `engine/src/games/<id>/game.ts` (arcade) **se deja intacto**: mismo id, mismo estado, mismo hash, mismos logros y misma miniatura.
- `engine/src/games/<id>/core.ts` (helpers puros, opcional) se extrae **solo cuando un test demuestre hash idéntico**; si no, la versión moderna duplica deliberadamente la regla pura y se documenta.
- `engine/src/games/<id>-campaign/game.ts` declara su propio `GameDefinition` con el mismo `render` y viewport (`GAME_VIEWPORTS` añade la entrada nueva).
- `GAMES`, `GAME_IDS`, `findGame`, `achievement-rules.ts` y el generador de miniaturas se amplían con los 4 ids nuevos: el catálogo pasa a 36, de los cuales **32 siguen siendo los arcade originales sin cambios**.
- El HUB añade un filtro «Arcade clásico / Campaña moderna» usando `GameMeta.modes` + un campo de presentación; **no se amplía el enum `GameMode`** (`store/scores.ts` valida solo `solo|local|vsAI|online|demo`). La campaña es un juego distinto, no un modo nuevo.
- Se rechaza la alternativa «mismo id con `mode: campaign`» porque introduce ramas en `init`/`step`, hace depender el hash de un flag externo y abre la puerta a cintas divergentes en lockstep.

### 5.2 Oleadas

| Oleada | Contenido | Por qué ahora | Puerta de salida |
| --- | --- | --- | --- |
| **0 — Cimientos** (sin juegos nuevos) | `runConfig` versionado, helpers de contenido (tablas de relics/perks/misiones), validación de `card1..3` en bindings, overlays declarativos en la vista, `roadService` puro, golden por juego, tests de snapshot en mitad de un draft | Ningún juego debe inventar su propia persistencia ni su propio overlay | `npm run check` en verde; golden `2e062b88-168` intacto; 32 hashes por juego idénticos |
| **1 — Tetris** (`M`) | 12 salas, relics, Zone, seed diaria | Es el juego con más profundidad ya implementada y no necesita servicios de render nuevos; valida el patrón "definición nueva + metaprogresión" con coste mínimo | Determinismo + snapshot en intermission + E2E de `card1..3` + logros nuevos |
| **2 — Pac-Man** (`L`) | Laberintos mutables, misiones, `angry`, cintas | Segundo juego más reconocible: demuestra que la capa de contenido funciona sobre estado espacial complejo y patrón de bolsa; reutiliza grid/pathfinding | Laberinto clásico byte-idéntico; variantes snapshot-safe; misión y oferta decididas antes de las entradas |
| **3 — Bomberman** (`M`; extensión 4P `L`) | Temporada de arenas, perks, modificadores; después reglas de victoria 1v1/equipos | Comparte infraestructura con Pac-Man (grid + pathfinding), así que el coste marginal baja; habilita el salto multijugador | Temporada determinista con loadout compartido; en la extensión, lockstep 4P sin desync |
| **4 — Out Run** (`L`) | Road trip, rutas, coches, millas, misiones | El `roadService` de la oleada 0 ya está probado y el patrón de campaña está validado por tres juegos; es el de mayor riesgo visual, por eso va último | `step()` y render usan la misma curva; hash estable entre Chromium/Firefox; E2E de fork y turbo |

Después de la oleada 4 se reevalúa el shortlist (Neon Nexus y Puyo Puyo son los candidatos naturales) con los mismos criterios del §2.

### 5.3 Cómo se mantienen jugables los 32 arcade

- Ninguna oleada toca el `game.ts` arcade salvo correcciones de bugs ya documentadas; por eso sus hashes y sus 62 reglas de logros siguen vigentes.
- Las tarjetas del HUB crecen de 32 a 36; los filtros por modo y el «juego al azar» siguen funcionando sobre el catálogo ampliado (`hub-model.ts`).
- Los E2E actuales (19–23 casos, incluidas 32 miniaturas, 3 temas, fullscreen, letterbox, semilla y relay de 36 000 ticks) se ejecutan como gate en cada oleada; se añaden los casos de los nuevos ids sin relajar los antiguos.
- El modo `demo`/IA y el entrenador headless siguen usable en ambos catálogos; la IA nunca escribe récords humanos.
- Si una oleada se retrasa, **no se funde la campaña en el juego arcade**: se publica solo la definición nueva que esté lista y el resto queda como arcade puro.

## 6. Cómo medir el éxito

### 6.1 Tests unitarios y de motor (gate de cada oleada)

1. **Determinismo:** misma `(seed, cinta, runConfig)` ⇒ mismo hash a N ticks para cada id moderno; la campaña completa (todas las salas/arenas/etapas) se recorre en `runHeadless` sin errores.
2. **Golden intacto:** `engine/test/determinism.test.ts` sigue devolviendo `2e062b88-168`; cada juego moderno añade su propia referencia con su justificación.
3. **Snapshot/restore en puntos delicados:** mitad de un draft, laberinto mutado, arena con perks activos, `fork` de Out Run sin elegir, turbo activo; el hash posterior debe coincidir. Esto cubre explícitamente el riesgo B-02 ya corregido.
4. **Fuzz de entradas:** secuencias aleatorias sembradas de `card1..3`, direcciones y turbo; `observe()` finito en todo momento; cero APIs prohibidas (test de frontera).
5. **Progresión:** `levels.length >= 3`, patrones no vacíos, `hazard`/`spawnInterval` realmente consultados, DDA `maxAdjust <= 0.1` y `observe(-1)` repetido no degrada la dificultad más allá del límite (detección de explotación del DDA, §2 de la investigación).
6. **Grafo de imports y persistencia:** `games` no importa `store/` ni DOM; `achievement-rules` solo declara datos; récords por modo con `owner: 'ai'` rechazados.
7. **Lockstep:** dos simulaciones con el mismo `runConfig` y cinta de N ticks (reutilizar el patrón del E2E de 36 000 ticks) producen hashes idénticos; test positivo de desync al alterar un solo campo del estado.

### 6.2 E2E (navegador, Firefox like el actual)

- Tarjetas de los 36 juegos con miniatura no vacía y distinta; filtro arcade/campaña; `alt` no vacío.
- Misma URL `#game/<id>?seed=<n>` en dos contextos ⇒ mismo hash a N ticks (ya cubierto para arcade; ampliar a campaña).
- Todas las acciones declaradas alcanzables por teclado, gamepad y táctil, en especial `card1..3`, `hold`, `hardDrop`, `turbo` (lección de los P0 de `docs/informe-caracteristicas-juegos.md`).
- Overlay de draft/fork/garage: se abre, se elige con acciones, se cierra y el tick avanza; pausa/reinicio devuelven al hash del tick 0 con la misma semilla.
- Letterbox por viewport, fullscreen, `prefers-reduced-motion`, `forced-colors`, CSP y 0 errores de consola.

### 6.3 Métricas de progresión y retención sin telemetría intrusiva

Todo se deriva de contadores versionados en `store/` y se muestra en un panel **local y opcional**; nada se envía a la red, no hay identificadores ni servicios externos.

| Métrica | Cómputo local | Qué indica |
| --- | --- | --- |
| `runsStarted`, `stageReached`, `actReached` | contadores `bump()` al emitir `levelStart`/`stage`/`win` | Profundidad media y dónde se abandona |
| `stageClearRate` | `stageClear / stageReached` por seed diaria | Si las misiones son justas o imposibles |
| `deathsByCause` | contadores por causa (`spawn`, `hit`, `timeout`, `garbage`) | Detección de picos de dificultad |
| `draftPicks`, `relicsOwned`, `milesEarned` | contadores y logros | Adopción de la capa moderna |
| `retrySameSeed` | contador al reiniciar con la misma seed | Si el jugador quiere mejorar la run (retención) |
| `firstClearTicks` | ticks hasta el primer `levelUp`, guardados como número | Curva de aprendizaje; sin reloj real en `step()` |
| `returnSessions`, `daysActive` | marcas de sesión escritas **fuera de `step()`** por el host | Retención D1/D7 aproximada, 100 % local |
| `ddaSamples` max/min por juego | ya en `ProgressionState` | Que el DDA siga oculto, lento y acotado |

**Umbrales de éxito propuestos (para revisar con el usuario):** ≥90 % de finalización de la campaña en tests headless; 0 desyncs en 36 000 ticks; ≥80 % de jugadores de prueba que llegan al acto 2 en la primera sesión; `stageClearRate` entre 0,4 y 0,8 por sala; incremento de `retrySameSeed` respecto al arcade; ninguna subida de dificultad fuera del `maxAdjust` declarado. Estos umbrales son *objetivos de diseño locales*, no métricas de producto enviadas a ningún servidor.

## 7. Decisiones pendientes y límites

1. **¿Campañas solo en `solo`/`vsAI` o también online?** Recomendación: solo hasta que el protocolo negocie `runConfig`; el lockstep actual no puede garantizar loadouts distintos.
2. **¿Cuánto contenido por oleada?** Se propone 12 unidades por campaña; si el tiempo aprieta, 6 unidades y mismos sistemas (escalar datos, no código).
3. **Extracción de `core.ts`:** solo si un test de hash idéntico lo demuestra; en caso de duda, duplicar la regla pura antes que tocar el arcade.
4. **Co-op 2P de Pac-Man y 4P de Bomberman:** diferidos por `rules.winner` de múltiples jugadores (mismo criterio que Puyo P2 en v1.1).
5. **Este documento no ejecuta la suite** ni valida visualmente los prototipos; las cifras de tests y el estado de cierre se toman de `docs/informe-caracteristicas-juegos.md` §7–8 y de las auditorías `beta-03-*`.

## 8. Fuentes consultadas

- `AGENTS.md`, `CLAUDE.md` (reglas del motor), `docs/Arcade Engine — definición del proyecto (v0).md` (visión, contrato, modos, IA, red, decisiones D1–D9).
- `docs/informe-caracteristicas-juegos.md` (estado 0.3.0-beta.0, regresiones cerradas, evidencia de tests).
- `docs/investigacion-dificultad-variedad.md` (curvas concretas, DDA, variedad con bolsa, criterio de aceptación).
- `engine/src/games/index.ts` (catálogo de 32 ids y `GAME_VIEWPORTS`).
- `docs/auditoria/puzzles.md`, `laberintos.md`, `conduccion.md`, `shooters.md`, `hub-y-estandar.md`, `beta-03-estatico.md`, `beta-03-runtime.md`, `beta-03-red.md`, `beta-03-docs-ci.md`.
- `game.ts` de los cuatro candidatos y de `neon-nexus` (precedente de cartas/tienda).
- Contrato y servicios: `engine/src/game/contract.ts`, `game/events.ts`, `game/progress-tracking.ts`, `game/achievement-rules.ts`, `progression/progression.ts`, `core/simulation.ts`, `store/{progress,progress-tracking,scores,storage}.ts`, `render/game-feel.ts`, `render/thumbnail.ts`.
