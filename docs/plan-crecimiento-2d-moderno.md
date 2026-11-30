# Plan — de arcade 2D a juegos 2D modernos

> 30-nov-2026 · **Propuesta para aprobación. No se ha tocado código.**
> Informes de base: `docs/investigacion/crecimiento-2d-moderno-diseno.md`, `...-brecha.md`, `...-juegos.md`.

## 1. Tesis

La evolución no significa abandonar el 2D ni el determinismo. Un juego 2D moderno se distingue del arcade por **run + metaprogresión**, contenido estructurado, sistemas que se combinan, pulido y un pipeline de datos. Nuestro motor ya resuelve lo difícil (simulación determinista, acciones nombradas, plugins, juice versionado); lo que falta son **sistemas de contenido y persistencia**, no más física.

## 2. Estado actual y brecha

- ✅ Motor: hash determinista, snapshot/restore, plugins con `requires`, RNG sembrado, curvas de dificultad, partículas/audio/cámara, store versionado, IA y relay online.
- ❌ Para juegos complejos: world/tilemap con chunks, entidades con ids estables, snapshots delta, A*/spatial hash, grafo de niveles y triggers, misiones/economía, slots de guardado, editor de niveles, cámara avanzada y audio adaptativo.
- ⚠️ Riesgos de escalar: `GameDefinition.step(state, ctx)` usa estado plano; el hash FNV recorre todo el estado (coste O(n)); el replay no tiene seek; lockstep asume inputs de todos los jugadores y no tiene canales de chunks.

Detalle con `archivo:línea` en `docs/investigacion/crecimiento-2d-moderno-brecha.md`.

## 3. Patrones modernos adoptables (ver informe de diseño)

- **Run vs meta**: la run es determinista y hasheable; la metaprogresión (unlocks, moneda, perfil) vive en `store/` versionado y entra a la run como `runConfig` inmutable, nunca se lee dentro de `step()`.
- **Niveles e hitos**: blockout → validación por flood-fill → dress; tensión en diente de sierra con descanso antes del clímax; las curvas ya existen en `progression/`.
- **Daily seeds**: derivar de `UTC + gameId + rulesetVersion`, compartibles y reproducibles; el DDA ya es oculto y acotado (evita la explotación documentada por Wikipedia).
- **Seasons ligeras y narrativa ambiental**: datos, no sistemas nuevos; sin frameworks ni telemetría intrusiva.
- **Accesibilidad**: remapeo, `prefers-reduced-motion`, AA y equivalencias visuales del juice.
- **No copiar**: pantalla única, estado efímero, RNG global, teclas cableadas, lógica que dibuja, DDA visible. **Conservar**: hash, acciones nombradas, eventos de juice y presupuesto de 16,67 ms.

## 4. Juegos insignia (ver informe de juegos)

| Juego | Transformación | Esfuerzo | Riesgo |
| --- | --- | --- | --- |
| Tetris | Campaña de 12 salas con relics/draft (`card1..3`), Zone por ticks y seed diaria | M | Medio-bajo |
| Pac-Man | 12 laberintos mutables, misiones, patrón `angry`, cintas/compras | L | Alto (generación con RNG) |
| Bomberman | Temporada de 12 arenas con perks y modificadores; 4P opcional | M / L | Medio |
| Out Run | Road trip de 5 etapas con rutas, coches y OutRun Miles | L | Medio-alto (road service compartido con render) |

Los 32 ids arcade, sus hashes y el golden `2e062b88-168` se conservan: las versiones modernas son **definiciones nuevas** (`tetris-campaign`, `pacman-journey`, …) y el HUB filtra «arcade» vs «campaña».

## 5. Servicios nuevos del motor (todos opcionales vía plugins)

| Servicio | Destino | Para qué |
| --- | --- | --- |
| `world`/`entity-registry`/`spatial` | `sim/` | Chunks, ids estables, consultas espaciales y culling |
| `delta`/checkpoints parciales | `core/` | Snapshots incrementales y replay de partidas largas con seek |
| `pathfinding` A*/navmesh | `sim/` | Persecución y navegación en laberintos y arenas |
| `level-graph`/triggers/diálogo | `game/` | Campañas, misiones y narrativa ambiental |
| `economy`/unlocks/misiones | `game/` + `store/` | Metaprogresión versionada y separada del hash |
| `save-slots` | `store/` | Múltiples partidas, migraciones y backup |
| `level-editor` | `tools/` | Pipeline de datos y validación de niveles |
| `camera`/`audio` adaptativo | `render/`, `audio/` | Lookahead, deadzone, capas musicales |

Regla inmutable: `sim`/`game`/`ai` no importan `render`/`audio`/`ui`/DOM. El golden hash es opt-in para cualquier cambio de serialización.

## 6. Oleadas de trabajo

0. **Cimentación**: servicios de world/entidades/delta/slots + tests de hash y replay.
1. **Tetris campaign** (M): prueba del modelo run+meta con menor riesgo.
2. **Pac-Man journey** (L): laberintos generados y misiones.
3. **Bomberman season** (M/L): arena con perks y reglas 4P.
4. **Out Run road trip** (L): etapas, ruta y progreso de coche.

Los 32 juegos arcade siguen jugables durante todo el proceso; no se migran ni se rompen.

## 7. Métricas de éxito y decisiones pendientes

- Tests de hash/snapshot/fuzz/lockstep por servicio nuevo; E2E de bindings, overlay y progresión; contadores locales (profundidad, clears, reintentos con la misma seed, D1/D7) sin telemetría externa.
- Sin dependencias de runtime nuevas; `ws` sigue siendo la única.
- **Decisiones que necesito antes de empezar**: (a) aprobar esta hoja de ruta y el orden de oleadas; (b) confirmar si la metaprogresión se guarda solo localmente o se sincroniza entre hosts; (c) definir si las campañas nuevas sustituyen o conviven con los ids arcade en el HUB (la propuesta es convivir).

**Este documento es un plan: no se ejecuta hasta tu aprobación.**
