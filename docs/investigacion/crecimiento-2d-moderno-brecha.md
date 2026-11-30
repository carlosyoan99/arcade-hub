# Brecha de crecimiento para juegos 2D modernos complejos

> 30-nov-2026 · Versión analizada: `0.3.0-beta.0` (`package.json:3`, `engine/package.json:3`).
> Trabajo de **solo lectura**: no se modifica código. Todas las afirmaciones llevan `archivo:línea`.
> Fuentes: `docs/arquitectura.md`, `docs/estandar-juego-y-hub.md`, `engine/src/{core,sim,game,progression,store,ai,render,net}/**`, `engine/test/catalog.test.ts`.
> Convención de frontera vigente: `docs/arquitectura.md:27-29` (`sim/`, `ai/`, `progression/`, `game/` no importan `render/`, `audio/`, `ui/` ni DOM).

## 0. Resumen ejecutivo

El motor es **excelente para 32 arcades de pantalla única y partidas cortas** (determinismo, hash dorado, cinta de inputs, plugins, curvas, persistencia versionada, juice, IA y lockstep). No es un motor de mundo: no hay world/tilemap con chunks, ids de entidad estables, grafo de niveles, contenidos narrativos, economía/misiones, slots de guardado ni serialización incremental. El contrato `GameDefinition<S>.step(state, ctx)` (`engine/src/game/contract.ts:28-39`) y el estado plano (`engine/src/core/state.ts:1-12`) son el cuello: todo lo que crece se paga con `structuredClone` + `stableStringify` completos en cada snapshot/hash (`engine/src/core/state.ts:18-21,23-48,65-77`). La salida es **arquitectura incremental de servicios/plugins**, no reescribir los juegos.

---

## 1. Qué soporta hoy bien (evidencia)

| Capacidad | Evidencia | Comentario |
| --- | --- | --- |
| Bucle 60 Hz determinista, acumulador, `alpha` solo para render, tope 5 subpasos/250 ms | `engine/src/core/loop.ts:27-36,50-61,109-111`; `docs/arquitectura.md:31-33` | `stepOnce()` para tests/replay en `engine/src/core/loop.ts:103-107`. |
| Reloj y timers de simulación (sin `Date.now`/`setTimeout`) | `engine/src/core/clock.ts:7-15,38-55`; `engine/src/core/scheduler.ts:15-28,36-57` | `generation`/`clear` y handlers recuperables tras restore (`scheduler.ts:58-80`). |
| RNG xorshift32 sembrable y `fork(namespace)` sin consumir el stream principal | `engine/src/core/rng.ts:1-18,30-37,61-69`; `engine/src/core/simulation.ts:106-108` | Base para generación procedural por chunk si se deriva por coordenadas. |
| Snapshot/restore y hash canónico FNV-1a con claves ordenadas | `engine/src/core/state.ts:6-12,23-48,65-77`; `engine/src/core/simulation.ts:60-67,159-189` | Envelope incluye tick, rng, progresión, entradas, timers y estado (`simulation.ts:162-169`). |
| Golden hash y verificación en catálogo | `engine/test/catalog.test.ts:32-40`; `docs/arquitectura.md:33,56`; `AGENTS.md` regla 5 | 32 juegos mismos seed ⇒ mismo hash; 32 ids únicos (`catalog.test.ts:7-12`). |
| Plugins con `requires` topológico, hooks y registro de servicios | `engine/src/core/plugins.ts:11-32,34-58,75-106,108-150` | `provide/get/has` (`plugins.ts:17-32`); `preStep`/`postStep` (`plugins.ts:43-44,141-146`). |
| Adaptador de juego y plugin de acciones | `engine/src/game/adapter.ts:13-42`; `engine/src/core/simulation.ts:125-137` | Inyecta `progression`, `collision`, `pathfinding`, `grid` por defecto. |
| Contrato de juego declarativo + reglas comunes + ciclo de vida | `engine/src/game/contract.ts:28-43`; `engine/src/game/rules.ts:10-18`; `engine/src/game/lifecycle.ts:17-36` | `handleLifecycle` centraliza restart/pause/progresión. |
| Input nombrado con teclado, gamepad, puntero/táctil e IA y red como productores de cinta | `engine/src/input/actions.ts:18-36,58-84,96-116`; `engine/src/input/host.ts:23-49,52-82`; `engine/src/input/virtual.ts:4-46` | `InputFrame` es la misma para humano, IA, replay y red (`input/virtual.ts:4-8`). |
| Replay indexado por tick y runner headless | `engine/src/tools/replay.ts:3-14`; `engine/src/tools/headless.ts:16-34` | Cinta simple, sin checkpoints (ver §3). |
| Curvas declarativas, DDA acotado, bolsa con veto | `engine/src/progression/curve.ts:7-58`; `engine/src/progression/progression.ts:13-43,45-127`; `engine/src/progression/variety.ts:20-61` | `currentPattern`, `rngState` y `ddaSamples` en snapshot (`progression.ts:22-31,108-126`). Crecimiento >=3 niveles verificado en `engine/test/catalog.test.ts:14-30`. |
| Grid / colisión / pathfinding BFS y greedy | `engine/src/sim/grid.ts:12-49`; `engine/src/sim/collision.ts:19-66`; `engine/src/sim/pathfinding.ts:6-96` | Servicios inyectados por defecto en `simulation.ts:128-136`. |
| IA: perceptrón MLP, cerebros versionados/checksum, entrenador/evolución, bots, perfiles de dificultad | `engine/src/ai/mlp.ts`; `engine/src/ai/brain.ts:9-39,78-99`; `engine/src/ai/agents.ts:6-89`; `engine/src/ai/evolution.ts`; `engine/src/ai/trainer.ts`; `engine/src/ai/difficulty.ts:13-55,66-83` | `observe()` del juego alimenta la misma simulación (`contract.ts:37`). |
| Juice: eventos, fanout único, partículas, audio y game feel | `engine/src/game/events.ts:3-28`; `engine/src/core/events.ts:3-33`; `engine/src/render/event-fanout.ts:10-58`; `engine/src/render/particles.ts:1-12,61-75`; `engine/src/audio/manager.ts:11-44,82-120`; `engine/src/render/game-feel.ts:11-65` | `eventFanoutPlugin` hace el único `drain()` en `postStep` (`event-fanout.ts:53-55`); reduc motion en `game-feel.ts:67-74`. |
| Render compartido: letterbox, cámara, sprites/atlas, miniaturas y UI | `engine/src/render/canvas2d.ts:6-32,69-99`; `engine/src/render/camera.ts:27-127`; `engine/src/render/sprites.ts:3-31,52-107`; `engine/src/render/thumbnail.ts` | `camera.visible()` ya expone el rect del mundo (`camera.ts:110-117`), base para culling. |
| Persistencia versionada, validada y migrada; récords, logros y contadores | `engine/src/store/storage.ts:19-37,112-177`; `engine/src/store/scores.ts:6-75`; `engine/src/store/achievements.ts:6-95`; `engine/src/store/progress.ts:5-75` | Adaptador memory para tests/headless (`storage.ts:85-101`). |
| Orquestación eventos → progreso sin DOM en `game/` | `engine/src/game/progress-tracking.ts:11-29,64-102`; `engine/src/store/progress-tracking.ts`; `engine/src/game/achievement-rules.ts` | Contrato `ProgressBackend` inyectado (`progress-tracking.ts:50-62`). |
| Red: protocolo versionado, lockstep con retardo y hashes, cliente de sala | `engine/src/net/protocol.ts:1-41`; `engine/src/net/lockstep.ts:13-48,81-86,116-181`; `engine/src/net/room-client.ts:19-83` | `HASH_INTERVAL=30` (`protocol/index.js:13`), poda de hashes (`lockstep.ts:81-86`). |
| Catálogo y estándar verificable | `engine/src/games/index.ts:37,76,89,125`; `engine/test/catalog.test.ts:6-49`; `docs/estandar-juego-y-hub.md:12-27` | 32 juegos con viewport declarado y 11 requisitos medibles. |

---

## 2. Qué NO soporta para juegos complejos

| # | Hueco | Evidencia de lo que hay hoy | Consecuencia |
| --- | --- | --- | --- |
| 2.1 | **World / tilemap con chunks y streaming** | `engine/src/sim/grid.ts:12-18` solo `get/isSolid/inBounds/toWorld/toGrid` sobre `readonly (readonly Cell[])[]`; el mapa del juego vive entero en el estado (`engine/src/games/pac-man/game.ts:9-34,36-68,96-104`). No existen `tilemap`, `chunk`, `streaming` en `engine/src/**`. | Un mundo mayor que la pantalla obliga a cargar todo en memoria y a clonar/hashear el mapa completo; no hay carga por rect visible ni generación determinista por coordenadas. |
| 2.2 | **Level graph y triggers** | `ProgressionConfig.levels` es un array lineal (`engine/src/progression/curve.ts:17-36`); `levelForProgress` solo umbral de puntos (`curve.ts:46-51`) y `handleLifecycle` solo `update(progress)` (`engine/src/game/lifecycle.ts:34`). No hay `levelGraph`, `trigger`, `room`, `edge` en `engine/src/**`. | No se pueden expresar mundos con salas ramificadas, puertas condicionadas, backtracking, checkpoints por habitación ni entradas/salidas con efectos. |
| 2.3 | **Entidades con ids y referencias estables** | Los juegos guardan arrays planos: `Ghost`/`PacmanState` (`engine/src/games/pac-man/game.ts:84-120`), `Barrel/Fire/Elevator/Barrier[]` (`engine/src/games/donkey-kong/game.ts:52-100`). El único id generacional del motor es `TimerId` (`engine/src/core/types.ts:5`, `scheduler.ts:31-44`). | Sprite, partícula, cámara, misión o lockstep no pueden referirse a una entidad de forma estable: al borrar del array se reindexa todo; los snapshots por índice son frágiles. |
| 2.4 | **Serialización incremental / delta** | `StateOps.snapshot` = `clone(state)` y `hash` = `hashString(stableStringify(state))` (`engine/src/core/state.ts:18-21,23-48,65-77`); `restore` recorre todo el árbol (`state.ts:50-63`). No hay `delta`, `patch` ni dirty flags en `engine/src/**`. | Guardado, replay y red transmiten el estado completo; no hay checkpoints diferenciales ni hash por subsistema. |
| 2.5 | **Eventos de contenido** | `JUICE_EVENTS` cataloga solo feedback (`engine/src/game/events.ts:3-22`); `GameEvent` es `{type, payload: unknown, tick}` (`engine/src/core/types.ts:7-11`). No hay eventos de dominio (`areaEnter`, `pickup`, `cutscene`, `questStep`, `checkpoint`). | Los sistemas de contenido no pueden suscribirse: el fanout existe (`engine/src/render/event-fanout.ts:15-44`) pero solo tiene consumidores de presentación. |
| 2.6 | **Diálogo / narrativa** | `ui/shell.ts:70` usa `role="dialog"` solo por accesibilidad; no hay `dialog`, `narrative`, `script`, `choice` en `engine/src/**`. `render?(r: unknown, state, alpha)` está sin tipar (`engine/src/game/contract.ts:36`). | Cada juego tendría que reinventar caja de texto, avance por tick, elecciones y su snapshot (rompiendo la regla de no duplicar, `docs/arquitectura.md:29`). |
| 2.7 | **Economía / unlocks de contenido** | `Achievements.unlock(id)` es un booleano de logro (`engine/src/store/achievements.ts:18-26,78-89`); no hay moneda, precios, inventario ni gating de contenido (`economy`, `inventory` ausentes en `engine/src/**`). | No se pueden comprar mejoras ni desbloquear niveles/personajes con persistencia versionada y reglas compartidas. |
| 2.8 | **Misiones** | Lo más cercano es `AchievementRule` (evento + `count`/`field`/`min`) en `engine/src/game/progress-tracking.ts:16-29`, sin estado de pasos ni ramas. No hay `mission`, `quest` (los hits de `quest` son `request`). | No hay objetivos multi-paso, recompensas ni progreso por capsula persistible con snapshot. |
| 2.9 | **Guardados múltiples slots** | Las claves son fijas por juego: `arcade.scores.<gameId>` (`engine/src/store/scores.ts:36-46`), `arcade.progress.<gameId>` (`engine/src/store/progress.ts:18-28`), `arcade.achievements.<gameId>` (`engine/src/store/achievements.ts:30-37`). `Store` expone una sola clave por schema (`engine/src/store/storage.ts:24-37,137-176`). | No hay `slot`, `save`, metadata de seed/tick/hash ni borrado por ranura; un guardado de mundo no cabe en el modelo de contadores. |
| 2.10 | **Tool de edición de niveles** | `engine/src/tools/` contiene solo `headless-cli.ts`, `headless.ts` y `replay.ts` (ver `engine/src/index.ts:78-79`). | No hay formato de contenido, validación de mapas ni pipeline editor → datos del juego; los mapas se escriben a mano como literales (`pac-man/game.ts:36-68`). |
| 2.11 | **Culling / spatial hash** | `camera.visible()` calcula el rect (`engine/src/render/camera.ts:110-117`) pero ningún sistema lo consume; `grid.get` indexa directamente el array (`engine/src/sim/grid.ts:29-34`). No hay `spatial`, `quadtree`, culling en `engine/src/**`. | Con miles de entidades, colisiones, dibujo e IA son O(n) por tick y O(n) por frame sin particionamiento. |
| 2.12 | **Pathfinding A\*** | `PathfindingService` expone `bfsStep/greedyStep/bfsPath` sobre rejilla (`engine/src/sim/pathfinding.ts:6-27,45-95`) con vecinos 4-dir (`engine/src/sim/grid.ts:20-25`). | No hay costes de terreno, diagonales, heurística ni caché; BFS explora todo el mapa y no escala a chunks. |
| 2.13 | **Cámara avanzada** | `createCamera` tiene `set/follow/clamp/apply/visible/snapshot/restore`, `lerp` y zoom (`engine/src/render/camera.ts:5-14,27-42,71-125`). | No hay deadzone, lookahead, ruido/separación por objetivo, transiciones cinematográficas por tick, límites por sala ni capas parallax. |
| 2.14 | **ADP / audio adaptativo** | `DEFAULT_AUDIO_MAPPING` es un mapa estático evento→preset (`engine/src/audio/manager.ts:13-44`); `createMusic` reproduce secuencias fijas (`engine/src/audio/music.ts:11-30,37-90`). No hay capas, stems, crossfade ni intensidad. | La música no reacciona a `progression.level`, `hazard`, combate o exploración; no hay parámetros musicales en snapshot. |

Nota: el grafo de imports `sim/`, `game/` ↛ `render/`, `audio/`, `ui/` (`docs/arquitectura.md:27`) es una **restricción a preservar**: los servicios de contenido deben vivir en `sim/`/`game/` y sus presentadores en `render/`/`audio/`, conectados por `eventFanout` (`engine/src/render/event-fanout.ts:46-58`).

---

## 3. Riesgos de escalar el modelo actual

1. **Hash FNV sobre todo el estado = O(n) por llamada.** `stableStringify` recorre y ordena todas las claves (`engine/src/core/state.ts:23-39`) y `hashString` itera carácter a carácter (`state.ts:41-48`); `Simulation.hash()` vuelve a serializar tick+rng+progresión+entradas+timers+estado completo (`engine/src/core/simulation.ts:159-169`). En lockstep se exige cada `HASH_INTERVAL=30` ticks (`protocol/index.js:13`, `engine/src/net/lockstep.ts:166-181`): con un tilemap de 200×150 celdas (30 000 celdas) cada nodo hace dos seriados completos por segundo, además de `Math.imul` por carácter. El golden hash (`engine/test/catalog.test.ts:32-40`) hace que cualquier optimización que cambie la cadena canónica sea un cambio de protocolo.
2. **`step(state, ctx)` con estado plano acopla simulación y presentación de datos.** `GameDefinition<S extends object>` expone `init/step/render/observe` sobre el mismo `S` (`engine/src/game/contract.ts:28-39`), con `render(r: unknown, …)` sin tipar (`contract.ts:36`). Los mapas y entidades se guardan como literales y arrays (`engine/src/games/pac-man/game.ts:36-68,96-120`, `engine/src/games/donkey-kong/game.ts:85-100`): no hay ids, ni componentes, ni índices, ni forma de inyectar un renderer de tiles común. Crecer implica duplicar lógica en los 32 juegos, que `docs/arquitectura.md:29` prohíbe explícitamente.
3. **Snapshot/restore son copia profunda y recorrido completo.** `clone(state)` usa `structuredClone` (o `JSON.parse(JSON.stringify)` en fallback) (`engine/src/core/state.ts:18-21,67-69`) y `assignInto` recursivo (`state.ts:50-63,70-72`). Cada checkpoint de mundo grande cuesta una copia entera; no hay dirty tracking, ni paginación, ni hashes por chunk para detectar qué cambió. Además `restore` exige que todo estado sobreviva (AGENTS.md regla 5), lo que desincentiva almacenar índices derivados.
4. **Replays de larga duración no escalan.** `Replay` guarda `frames: readonly InputFrame[]` indexado por tick (`engine/src/input/virtual.ts:48-62`; `engine/src/tools/replay.ts:11-14`) y `runHeadless` drena eventos tick a tick (`engine/src/tools/headless.ts:24-31`). No hay seek, checkpoints periódicos, compresión ni saltos: 10 min a 60 Hz = 36 000 frames en memoria y 36 000 `step()` para volver al punto de interés. Los timers guardan handlers por id en un `Map` interno (`engine/src/core/scheduler.ts:33,58-80`), lo que hace frágil reconstruir un estado.en un proceso distinto.
5. **Lockstep con mundos grandes.** `LockstepController` guarda `frames` por tick y jugador y exige input de **todos** los activos para avanzar (`engine/src/net/lockstep.ts:72-79,123-153`): un jugador lento hace *stall* a toda la sala. `alignBase` nunca retrocede (`lockstep.ts:98-103`), así que un cliente que se une tarde no puede reconstruir un mundo ya generado solo con la cinta. El delay fijo de 2-3 ticks (`lockstep.ts:19-21,60-62`) y el hash global (`simulation.ts:162-169`) agravan el coste: hoy solo se sincronizan inputs y un hash, sin canales de estado, chunks, entidades ni interés por jugador (`engine/src/net/protocol.ts:1-41`).
6. **Los eventos no son estado.** La cola `EventBus` (`engine/src/core/events.ts:14-33`) no entra en `Snapshot` (`engine/src/core/simulation.ts:60-67,171-188`) y `eventFanoutPlugin` la drena en `postStep` (`engine/src/render/event-fanout.ts:53-55`). Cualquier misión/diálogo que se apoye en eventos debe convertirlos a estado explícito (como hace `ProgressTrackingSnapshot.observed`, `engine/src/game/progress-tracking.ts:72-78`) o un restore perderá el progreso narrativo.
7. **Persistencia de un solo valor por clave.** `Store.load/save` trabaja con un `StorageSchema` por clave y versión (`engine/src/store/storage.ts:24-37,137-176`), con migración de v0 (`storage.ts:112-125,148-162`). Un "guardado" de mundo complejo no cabe en `CounterTable`/`ScoreTable`/`UnlockedIds` (`engine/src/store/progress.ts:7`, `scores.ts:25`, `achievements.ts:28`).

---

## 4. Propuesta de arquitectura incremental (servicios/plugins del motor)

**Principios.** (a) Nada de esto dentro de `engine/src/games/**`: los juegos solo declararán datos y consumirán servicios por `ctx.services.get(ID)`; (b) la ruta actual de hash/snapshot **no cambia** por defecto (golden `2e062b88-168` intacto): las capacidades nuevas son *opt-in* por plugin; (c) todo lo derivado (índices espaciales, caché de chunks) se reconstruye en `restore()` y **no se hashea**; (d) la generación de contenido es función pura de `(seed, coordenada/id)`, nunca de `Math.random`.

### 4.1 `sim/` — mundo, entidades, índices y pathfinding

```ts
// engine/src/sim/world.ts
export const WORLD_SERVICE = 'world';
export type ChunkKey = string;                       // `${cx},${cy}` canónico
export interface Tile { readonly kind: number; readonly meta?: number }
export interface Chunk<S = Tile> {
  readonly key: ChunkKey;
  readonly cx: number; readonly cy: number;
  readonly size: number;
  readonly cells: readonly S[];                      // datos planos, serializables
}
export type ChunkFactory<S> = (seed: number, cx: number, cy: number) => Chunk<S>;
export interface WorldService<S = Tile> {
  tileAt(layer: string, x: number, y: number): S | null;
  ensure(rect: Rect, radius: number): void;          // streaming determinista
  visibleChunks(rect: Rect): readonly ChunkKey[];
  setTile(layer: string, x: number, y: number, value: S): void;  // edición → dirty
  dirty(): readonly ChunkKey[];
  snapshot(): { readonly seed: number; readonly overrides: readonly [string, S][]; readonly loaded: readonly ChunkKey[] };
  restore(s: ReturnType<WorldService<S>['snapshot']>): void;     // regenera desde seed
}
export function worldPlugin<S>(id: string, factory: ChunkFactory<S>): EnginePlugin;
// requires: [] · instala en `api.services`, precarga en `api.onPreStep()` con cámara inyectada
```

```ts
// engine/src/sim/entity-registry.ts
export const ENTITY_REGISTRY_SERVICE = 'entities';
export type EntityId = number & { readonly __entityId: unique symbol };
export interface Entity { readonly id: EntityId; readonly kind: string; [key: string]: unknown }
export interface EntityRegistry {
  spawn(kind: string, components: object): EntityId; // id monotonamente creciente
  destroy(id: EntityId): void;
  get(id: EntityId): Entity | null;
  all(kind?: string): readonly Entity[];             // orden estable por id
  nextId(): EntityId;
  snapshot(): { readonly next: number; readonly entities: readonly Entity[] };
  restore(s: { readonly next: number; readonly entities: readonly Entity[] }): void;
}
export function entityRegistryPlugin(): EnginePlugin;
```

```ts
// engine/src/sim/spatial.ts
export const SPATIAL_SERVICE = 'spatial';
export interface SpatialHash {
  insert(id: number, box: AABB): void;
  remove(id: number): void;
  query(rect: Rect): readonly number[];              // ids ordenados → determinista
  queryCircle(x: number, y: number, r: number): readonly number[];
  rebuild(entities: readonly { id: number; box: AABB }[]): void; // tras restore
}
export function spatialHashPlugin(cellSize: number): EnginePlugin; // requires: []
```

```ts
// engine/src/sim/pathfinding.ts (extensión, no sustitución)
export interface PathfindingService {
  // ...bfsStep/greedyStep/bfsPath existentes (pathfinding.ts:6-27)
  aStarPath(grid: GridLike, from: GridPosition, to: GridPosition, opts?: {
    readonly cost?: (cell: Cell, at: GridPosition) => number;
    readonly heuristic?: (a: GridPosition, b: GridPosition) => number;
    readonly diagonal?: boolean;                    // desempate determinista por (col,row)
  }): GridPosition[];
}
// A* con heap y tie-break por key `${col},${row}`; caché opcional por `worldVersion`.
```

** streaming + culling:** `onPreStep` de `worldPlugin` pide `ensure(camera.visible(), radius)`; el renderer de tiles (en `render/`) consulta `visibleChunks()` y `spatial.query(camera.visible())`. La cámara se inyecta al plugin por `services.provide('camera.view', …)` desde el host, sin que `sim/` importe `render/`.

### 4.2 `game/` — grafo de niveles, triggers, diálogo, economía y misiones

```ts
// engine/src/game/level-graph.ts
export const LEVEL_GRAPH_SERVICE = 'levelGraph';
export interface Trigger {
  readonly id: string;
  readonly event?: string;                          // reutiliza AchievementRule (progress-tracking.ts:16-29)
  readonly field?: string; readonly min?: number;
  readonly count?: number;
  readonly requires?: readonly string[];            // ids de flags/misiones
}
export interface LevelNode {
  readonly id: string;
  readonly chunk?: string;
  readonly spawns?: Readonly<Record<string, GridPosition>>;
  readonly exits: readonly { readonly to: string; readonly trigger?: Trigger }[];
}
export interface LevelGraphService {
  enter(id: string, ctx: StepContext): void;
  current(): string;
  observe(events: readonly GameEvent[]): void;      // disparadores por eventos de contenido
  snapshot(): { readonly current: string; readonly visited: readonly string[]; readonly flags: readonly string[] };
  restore(s: ReturnType<LevelGraphService['snapshot']>): void;
}
export function levelGraphPlugin(nodes: readonly LevelNode[]): EnginePlugin; // requires: [WORLD_SERVICE]
```

```ts
// engine/src/game/dialogue.ts
export const DIALOGUE_SERVICE = 'dialogue';
export interface DialogueNode {
  readonly id: string; readonly speaker?: string; readonly text: string;
  readonly choices?: readonly { readonly text: string; readonly to: string; readonly action?: string }[];
  readonly next?: string;
}
export interface DialogueService {
  start(scriptId: string): void;
  advance(choice: number, ctx: StepContext): void;  // choice viene de actions/puntero, no de DOM
  active(): { readonly script: string; readonly node: string } | null;
  snapshot(): { readonly script: string | null; readonly node: string | null; readonly history: readonly string[] };
  restore(s: ReturnType<DialogueService['snapshot']>): void;
}
export function dialoguePlugin(scripts: Readonly<Record<string, readonly DialogueNode[]>>): EnginePlugin;
```

```ts
// engine/src/game/economy.ts
export const ECONOMY_SERVICE = 'economy';
export interface EconomyService {
  balance(currency: string): number;
  earn(currency: string, amount: number, owner?: 'human' | 'ai'): boolean;
  spend(currency: string, amount: number): boolean;  // falla si no alcanza; nunca escribe AI
  isUnlocked(id: string): boolean;
  unlock(id: string): boolean;                      // gating de contenido
  snapshot(): { readonly balances: Readonly<Record<string, number>>; readonly unlocked: readonly string[] };
  restore(s: ReturnType<EconomyService['snapshot']>): void;
}
// require: backend de store inyectado (misma técnica que ProgressBackend, progress-tracking.ts:50-62)

// engine/src/game/missions.ts
export const MISSIONS_SERVICE = 'missions';
export interface MissionStep { readonly id: string; readonly trigger: Trigger; readonly reward?: { readonly currency: string; readonly amount: number } }
export interface MissionService {
  observe(events: readonly GameEvent[]): void;      // vía fanout de contenido
  active(): readonly string[]; completed(): readonly string[];
  accept(id: string): boolean;
  snapshot(): { readonly active: readonly string[]; readonly done: readonly string[]; readonly step: Readonly<Record<string, number>> };
  restore(s: ReturnType<MissionService['snapshot']>): void;
}
```

**Eventos de contenido:** ampliar `engine/src/game/events.ts` con `CONTENT_EVENTS` (`areaEnter`, `pickup`, `checkpoint`, `dialogueStart`, `dialogueEnd`, `questStep`, `missionComplete`, `unlock`, `bossPhase`) y payloads tipados, reutilizando `eventFanoutPlugin` (`engine/src/render/event-fanout.ts:46-58`). Un único `fanout.publish()` sigue siendo la regla; los servicios de contenido se suscriben como listeners, igual que audio/partículas. La UI de diálogo vive en `engine/src/render/ui-draw.ts` y escucha, sin importar `game/` desde el host.

### 4.3 `core/` — serialización incremental

```ts
// engine/src/core/delta.ts
export interface StatePatch<S> {
  readonly base: string;                            // hash de la base
  readonly changes: readonly { readonly path: string; readonly value: unknown }[];
}
export interface DeltaOps<S extends object> {
  mark(path: string, value?: unknown): void;        // dirty tracking explícito
  patch(baseHash: string): StatePatch<S>;
  apply(base: S, patch: StatePatch<S>): S;
  hashIncremental(state: S, previous?: { hash: string; paths: readonly string[] }): string;
}
export function createDeltaOps<S extends object>(paths: readonly string[]): DeltaOps<S>;
```

`core/simulation.ts` añadiría un `Simulation.checkpoint()` opt-in (versionado, `tick`/`rng`/timers + patches) **sin tocar** `hash()` ni `snapshot()` actuales; el golden se mantiene porque la ruta por defecto sigue siendo `envelopeOps.hash` (`simulation.ts:162-169`).

### 4.4 `store/` — slots y persistencia de contenido

```ts
// engine/src/store/save-slots.ts
export interface SlotMeta {
  readonly slot: number; readonly gameId: string; readonly seed: number;
  readonly tick: number; readonly hash: string; readonly version: number;
}
export interface SaveSlots {
  list(): readonly SlotMeta[];
  save(slot: number, meta: SlotMeta, payload: object): boolean;
  load<T>(slot: number, schema: StorageSchema<T>): T | null;
  remove(slot: number): void;
}
// clave: `arcade.save.${gameId}.${slot}`; reutiliza StorageSchema/version/migrate (storage.ts:24-37,112-177)
```

### 4.5 `tools/` — editor de niveles

`engine/src/tools/level-editor.ts` + `tools/level-editor-cli.ts`: importa `sim/world.ts` y `game/level-graph.ts`, valida con los mismos `StorageSchema` y emite JSON/TS de contenido versionado; modo headless (`tools/headless.ts:16-34`) para verificar que `captureThumbnail`/hash del mapa editado es estable. Sin dependencias de runtime nuevas (AGENTS.md regla 6).

### 4.6 `render/` y `audio/` — presentación

- `render/tilemap.ts`: `drawTiles(ctx, camera, world, layers)` usando `camera.visible()` (`camera.ts:110-117`) y el índice `spatial.query()`; atlas vía `render/sprites.ts:3-31,52-107`.
- `render/camera.ts` (extensión): `deadzone`, `lookahead`, `panTo(target, ticks)` con `ctx.schedule`, `boundsPorSala`, capas parallax; conservar `snapshot/restore` (`camera.ts:118-125`).
- `audio/adaptive.ts`: `AdaptiveAudioService` con capas por `progression.level`/`hazard`/eventos, crossfade medido en ticks y estado en snapshot; se suscribe al fanout (`event-fanout.ts:15-19`) y usa `audio/music.ts:37-44` como secuenciador base.

### 4.7 Registro y orden de ejecución de plugins

Los plugins nuevos se declaran con `requires` (`engine/src/core/plugins.ts:52-58`) para que el orden topológico (`plugins.ts:75-106`) resuelva:
`world` → `entities` → `spatial` → `pathfinding(A*)` → `levelGraph` → `dialogue`/`economy` → `missions` → (`render`/`audio` adapters en el host) → `eventFanout` en `postStep`. Los juegos opt-in los declaran en `gameSimulationOptions` (`engine/src/game/adapter.ts:24-34`, array `config.plugins` ya existe).

---

## 5. Orden de implementación y reutilización

| Fase | Entregable (destino) | Se reutiliza de hoy | Criterio de aceptación |
| --- | --- | --- | --- |
| **0. Contrato y guardarraíl** | Test de grafo de imports y de golden hash antes de tocar nada (`engine/test/catalog.test.ts:32-40`; regla `docs/arquitectura.md:27-29`). | `catalog.test.ts`, `import-graph.test.ts` | `npm test` verde, hash `2e062b88-168` intacto. |
| **1. Fundamentos de mundo** | `sim/world.ts`, `sim/entity-registry.ts`, `sim/spatial.ts`, `sim/pathfinding.ts` (A*). | `GridService` (`grid.ts:12-49`), `CollisionService` (`collision.ts:19-66`), BFS (`pathfinding.ts:45-95`), `rng.fork` (`rng.ts:61-63`) | Chunk generado dos veces con el mismo seed da el mismo `stableStringify`; ids estables tras `snapshot/restore`. |
| **2. Render y culling** | `render/tilemap.ts`, extensión de `render/camera.ts`. | `camera.visible()` (`camera.ts:110-117`), `sprites.ts:52-107`, `canvas2d.computeLetterbox` (`canvas2d.ts:27-32`) | Con 10 000 entidades, `draw` solo visita las del rect; salida determinista por seed/tick. |
| **3. Contenido** | `game/level-graph.ts`, `game/dialogue.ts`, `CONTENT_EVENTS` en `game/events.ts`, `game/missions.ts`, `game/economy.ts`. | `AchievementRule`/`ProgressBackend` (`game/progress-tracking.ts:16-29,50-62`), `EventBus` (`core/events.ts:14-33`), `eventFanoutPlugin` (`render/event-fanout.ts:46-58`) | Trigger por evento cambia estado y sobrevive a `restore`; `step()` sigue sin DOM. |
| **4. Persistencia** | `store/save-slots.ts`, adaptadores de economía/misiones. | `StorageSchema`/`createStorage` (`store/storage.ts:19-37,112-177`), migración v0 (`storage.ts:148-162`) | Tres slots independientes; versión futura se descarta (`storage.ts:161`); IA no escribe. |
| **5. Serialización incremental y red** | `core/delta.ts`, `Simulation.checkpoint()`, canales de red. | `StateOps` (`core/state.ts:6-12,65-77`), `LockstepController` (`net/lockstep.ts:60-190`), `HASH_INTERVAL` (`protocol/index.js:13`) | Checkpoint ahorra >90 % de bytes vs estado completo; lockstep con chunks no desync; camino legacy intacto. |
| **6. Herramientas y juego piloto** | `tools/level-editor.ts`, un juego piloto migrado *después* de validar servicios. | `runHeadless` (`tools/headless.ts:16-34`), `captureThumbnail` (`render/thumbnail.ts`), `gameSimulationOptions` (`game/adapter.ts:13-35`) | Editor → contenido → mismo hash en dos máquinas; ningún servicio reimplementado dentro del piloto. |

**Reglas de oro para la migración:** si dos juegos necesitan lo mismo, sube a `sim/`/`game/` como servicio (`docs/arquitectura.md:29`); los plugins nuevos son opcionales y con `version` (`core/plugins.ts:52-58`); todo handler de timer, RNG y progresión sigue entrando en el envelope de hash (`core/simulation.ts:162-169`) salvo los índices derivados, que se reconstruyen.

---

## 6. Resumen — 10 líneas bloqueantes

1. **BLOQUEANTE 1 — Estado plano:** `GameDefinition.step(state, ctx)` sobre `S extends object` (`game/contract.ts:28-39`) no admite ids/componentes; cualquier mundo grande obliga a duplicar lógica en 32 juegos (`docs/arquitectura.md:29`).
2. **BLOQUEANTE 2 — Hash O(n):** `stableStringify` + FNV carácter a carácter (`core/state.ts:23-48`) sobre todo el envelope (`core/simulation.ts:159-169`), exigido cada 30 ticks (`protocol/index.js:13`).
3. **BLOQUEANTE 3 — Golden hash:** `2e062b88-168` (`catalog.test.ts:32-40`, `AGENTS.md`) congela la serialización canónica: toda optimización debe ser opt-in y compatible.
4. **BLOQUEANTE 4 — Snapshot completo:** `structuredClone` + `assignInto` recursivos (`core/state.ts:18-21,50-77`) hacen prohibitivo checkpointer mundos con chunks; no hay dirty tracking.
5. **BLOQUEANTE 5 — Replay lineal:** cinta `InputFrame[]` sin checkpoints ni seek (`input/virtual.ts:48-62`, `tools/replay.ts:11-14`); 10 min = 36 000 pasos para recuperar un punto.
6. **BLOQUEANTE 6 — Lockstep rígido:** requiere input de todos los jugadores (`net/lockstep.ts:123-153`), `alignBase` nunca retrocede (`lockstep.ts:98-103`) y no hay canales de chunks/entidades (`net/protocol.ts:1-41`).
7. **BLOQUEANTE 7 — Sin world/tilemap:** `GridService` solo opera sobre un array en memoria (`sim/grid.ts:12-49`); no hay chunks, streaming ni generación por coordenadas.
8. **BLOQUEANTE 8 — SIN ids ni índices:** entidades son arrays por posición (`games/pac-man/game.ts:96-120`, `games/donkey-kong/game.ts:85-100`); no hay `EntityRegistry`, `SpatialHash` ni A* (`sim/pathfinding.ts:6-27`).
9. **BLOQUEANTE 9 — Sin capa de contenido:** eventos solo de juice (`game/events.ts:3-22`), sin grafo de niveles, triggers, diálogo, misiones, economía ni slots (`store/storage.ts:24-37`).
10. **BLOQUEANTE 10 — Render/audio no inyectables:** `render(r: unknown, …)` sin tipar (`game/contract.ts:36`), cámara simple (`render/camera.ts:27-42`), audio estático (`audio/manager.ts:13-44`, `audio/music.ts:25-30`) y `tools/` sin editor (`index.ts:78-79`).
