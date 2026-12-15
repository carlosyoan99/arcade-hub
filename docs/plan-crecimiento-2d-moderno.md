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

**Decisión del usuario (30-nov-2026): las campañas conservan los IDs arcade.** No se crean ids nuevos: cada juego mantiene su `id` (`tetris`, `pac-man`, …) y añade modos (`arcade`, `campaign`, `season`, `roadtrip`) dentro de `GameMeta.modes`, con un `runConfig` versionado que selecciona el conjunto de reglas. El HUB filtra por modo, no por juego. Los hashes y el golden `2e062b88-168` se conservan para el modo arcade; cada modo nuevo tiene su propio golden explícito.

### 4.1 GTA 2D — Costa Neón (integrado en la oleada 0)

El prototipo externo `gta2d` (JS + Canvas, 1 690 líneas, sin bucle de población ni eventos) se ha portado como **juego nuevo** `engine/src/games/gta2d/` con la ciudad procedural de tres distritos, la conducción arcade (superficies, derrape, freno de mano), el tráfico por carriles con azar `ctx.rng` y una carrera de entregas con temporizador y progresión. El mapa es derivado de la semilla y se cachea: no entra en el hash.

La población ya está integrada: peatones que pasean, evitan paredes y huyen/se apartan de los coches en marcha (`pedFlee`/`pedDodge`), y streaming determinista de peatones y tráfico por distancia al jugador (retirada con histéresis y radio de aparición adaptado al zoom, para que la calle nunca se vea vacía). El estado de la población vive en `state.peds`/`state.cars` y sobrevive a `snapshot()`/`restore()`; la decisión de aparición usa solo `ctx.rng`, la posición del jugador y la cámara. El destino de la entrega se marca con una flecha de borde cuando queda fuera de la vista.

Los atropellos ya tienen consecuencias (nada de gore): a más de `crime.hitSpeed` el peatón cae durante `downTime`, la entrega pierde `timePenalty` segundos y `scorePenalty` puntos, y sube una estrella de búsqueda (máx. 3) que decae cada `heatTime` segundos sin delinquir. El HUD dibuja las estrellas y el motor emite `pedHit`/`crime` como juice. Todo el estado (`wanted`, `wantedTimer`, `peds[].downT`) entra en `snapshot()`/`restore()`.

La búsqueda atrae patrullas: una por estrella, aparecen en la red de carreteras fuera de la vista, persiguen al jugador con la misma física y, si lo alcanzan, la partida termina con `busted` y el HUD muestra `CAPTURADO`. Al bajar a cero estrellas se retiran y se emite `heatCleared`. El HUD indica estrellas y patrullas activas, y hay logros para el primer delito, la primera captura y despistar a la policía. Los coches de policía viven en `state.cars` (`driver: 'police'`), no se pueden robar y también entran en el snapshot.

Fuera de esta vertical quedan a propósito las armas/apuntado con puntero, los vehículos múltiples persistentes entre runs y las misiones encadenadas sobre `game/missions.ts`.

Los checkpoints de partida se persisten con `store/run-save.ts` (semilla + `SimulationSnapshot` + tick + hash): GTA 2D guarda en cada entrega (`checkpoint`) y Out Run al empezar cada tramo (`stage`). Además, cualquier juego guarda un autocheckpoint cada 15 s (nunca en campaña ni en sala online), de modo que `Continuar` y la tarjeta `Partida guardada` funcionan en los 33 títulos. El HUB reanuda recreando la simulación con la semilla guardada y `simulation.restore`; al terminar la partida (`gameOver`, `win`, `lose` o `crash`) el slot se borra. Cada tarjeta con slot ofrece `Borrar` para descartarlo sin entrar al juego.

### 4.2 Campaña piloto (Tetris)

`game/campaign.ts` une los tres servicios de contenido en un runtime de host: grafo de niveles + tablero de misiones + economía, con `runConfig()` por nivel, `start()`, `record(evento)`, `complete()` y snapshot/restore. La primera campaña es contenido puro en `games/tetris/campaign.ts` (tres niveles, tres misiones alimentadas por `lineClear`/`tetris` y un catálogo de cosméticos con prerrequisitos), sin tocar la mecánica de Tetris ni el hash del motor.

La persistencia ya está conectada: `store/campaign-save.ts` envuelve `save-slots` con validación de `CampaignSnapshot` y slot por `gameId`, y el HUB guarda tras cada evento de misión y al cerrar el nivel. La vitrina pinta el panel (`campaignPanel` en `ui/hub-model.ts`) con progreso, niveles desbloqueados, misiones y créditos, y el botón lanza el siguiente nivel con su `runConfig`. Cada nivel cierra al limpiar sus `linesGoal` líneas (8/10/12) y entonces se acredita la recompensa.

La tienda ya está en el panel: lista los cosméticos con su coste, bloquea los que exigen prerrequisitos o créditos y compra contra `campaign.economy.buy()`, persistiendo el slot al instante. Las compras viajan en `runConfig.params` (`skin`, `theme`): Tetris aplica la paleta neón en su tablero y el tema amanecer tiñe toda la vitrina y el escenario del HUB mediante `data-campaign-theme`, no solo el render de Tetris. El resto de modos conserva el aspecto clásico salvo el tema global.

GTA 2D muestra patrullas activas en el HUD y, al ser capturado, una pantalla de resultados con puntos, entregas y estrellas, más `Reintentar` con la misma semilla.

El HUD del HUB limita el `simulation.hash()` completo a una actualización cada 15 ticks en lugar de recalcularlo en cada fotograma; el autoguardado también está acotado a 15 s. Cada tarjeta de la vitrina muestra el récord máximo y los logros desbloqueados del juego, leídos de `store/scores.ts` y `store/achievements.ts`.

Primer lote de profundidad: Breakout añade los patrones `fortress` y `zigzag` y el objetivo de tablero perfecto (bonus y evento `perfectBoard`); Space Invaders añade `pincer` y `spiral` y la oleada sin bajas (`flawlessWave`); Asteroids añade `ring` y `cross` y también premia la oleada sin bajas. Los objetivos se muestran en el HUD como `PERFECT n`.

Quedan pendientes los modos temporada/road trip y ampliar el resto de juegos por lotes.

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
- **Decisiones ya tomadas (30-nov-2026)**: (a) **hoja de ruta y orden aprobados**; (b) metaprogresión **local por ahora**, con un adaptador de sincronización remota preparado para **Supabase** (base de datos, logins y sincronización) cuando se aporten credenciales; (c) las campañas **conviven con los mismos IDs arcade** como modos nuevos.

La integración real con Supabase requiere credenciales del proyecto (URL y clave) y decisión de esquema RLS; hasta entonces el adaptador remoto es una interfaz con implementación local/no-op y tests, sin dependencias ni llamadas de red.

**Este documento es un plan: no se ejecuta hasta tu aprobación.**
