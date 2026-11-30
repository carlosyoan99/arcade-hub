# Crecimiento desde arcade 2D de una pantalla hacia juegos 2D modernos, reales y complejos

> 30-nov-2026 · Investigación de diseño, **solo lectura**: no se ha modificado código.
> Audiencia: decisiones de producto/arquitectura del Arcade Engine.
> Fuentes: las *skills* de `.agents/skills/` del repo, documentos de arquitectura/decisiones, código verificado de `engine/`, y páginas de Wikipedia indexadas con `ctx_index` y consultadas con `ctx_search`.

---

## 0. Tesis y estado de partida

**No hace falta abandonar el 2D para hacer un juego moderno y complejo.** La diferencia entre un arcade de una pantalla y un juego 2D "real" hoy no es la dimensionalidad: es que el primero es un *bucle con estado efímero* y el segundo es un **sistema de sistemas** con (a) progresión persistente entre sesiones, (b) contenido estructurado en niveles/hitos, (c) reglas y economía que interactúan, (d) pulido medible, y (e) un pipeline de herramientas, datos y actualizaciones.

Wikipedia lo resume bien en dos definiciones complementarias:

- Un *roguelite* se define por **runs cortos con condición de victoria** y rejugabilidad como valor alto, en contraste con roguelikes que pueden jugarse indefinidamente; además, los *roguelites* suelen tener **eventos fijos** (p. ej. número fijo de biomas culminando en jefe) aunque el acceso esté procedimentalizado ([Wikipedia, *Roguelike* § Rogue-lites](https://en.wikipedia.org/wiki/Roguelite), hallazgo verificado).
- Un *Metroidvania* es un **mapa interconnectado grande** con zonas inaccesibles hasta obtener objetos/habilidades, rutas de vuelta, atajos y secretos, con integración estrecha entre narrativa y diseño de niveles ([Wikipedia, *Metroidvania*](https://en.wikipedia.org/wiki/Metroidvania), hallazgo verificado).

Ambas cosas son 2D. Nuestro motor ya posee los cimientos correctos para crecer en esa dirección, y conviene no Inventar otra vez lo que ya hay:

| Pieza ya existente (verificada en `engine/`) | Sirve para |
| --- | --- |
| `step()` puro, 60 Hz fijos, `ctx.rng`, `ctx.schedule`, `ctx.emit` | run determinista y reproducible |
| `snapshot()/restore()/hash()` (FNV-1a sobre serialización canónica) | replay, desync-check, auditoría |
| `GameDefinition.progression` declarativo + DDA acotado + bolsa de patrones | dificultad y variedad sin tocar `step()` |
| `store/` con `{v, data}`, validador y migración; `localStorage` en `try/catch` | progreso persistente versionado |
| `game/progress-tracking.ts`: eventos → scores/logros/contadores, con `owner: 'human'|'ai'` | telemetría local y separación humano/IA |
| `input/virtual.ts`: cinta de acciones por tick + puntero; `tools/replay.ts` | replay y seeds compartibles |
| Acciones nombradas (`p1Up`, `jump`, `fire`) compartidas por humano/IA/red/replay | accesibilidad, rebinding, online |
| `brain.ts` con `checksum` y validación estricta | patrón de integridad ya probado en el repo |

**Lo que falta no es un motor nuevo, sino una capa de *perfil/meta* fuera de la simulación y un pipeline de contenido.**

> Honestidad metodológica: el documento v0 (`docs/Arcade Engine — definición del proyecto (v0).md`) está marcado como histórico y, en el punto 10, afirma que "los replays llevan checksum". **En el código actual verificado (`engine/src/input/virtual.ts`), `Replay` es `{ seed, tickRate, frames, pointers? }`: no tiene versión ni checksum.** Sí los tienen los cerebros de IA (`engine/src/ai/brain.ts`). Tratar el checksum de replays como trabajo pendiente, no como hecho.

---

## 1. Patrones de diseño modernos aplicables a 2D

### 1.1 Progresión meta vs. run

El patrón central del juego moderno de rejugabilidad es la **separación de dos escalas de tiempo**:

| Escala | Estado | Determina | Persistencia |
| --- | --- | --- | --- |
| **Run** (una partida) | posición, hp, inventario temporal, oleada, RNG del run | habilidad del jugador *ahora* | Se descarta al morir; se puede grabar como replay |
| **Meta** (perfil) | flags de desbloqueo, moneda, mejoras compradas, personajes desbloqueados, opciones | punto de partida del *siguiente* run | Sobrevive a reinstalaciones parciales; versionado |
| **Sesión/HUB** | selección de juego, última dificultad, estadísticas agregadas | presentación y navegación | Store local |

Wikipedia describe el equivalente clásico: con permadeath, al morir el jugador empieza un **run** nuevo y los niveles se regeneran; un "save game" solo **suspende** la partida y se borra al reanudar o al morir ([Wikipedia, *Roguelike* § Rogue-lites](https://en.wikipedia.org/wiki/Roguelite), hallazgo verificado). La skill `save-systems.md` traduce esto a ingeniería: guardar **datos** (`hp`, `pos`, `seed`, `flags`), nunca objetos del motor ni referencias de escena; reconstruir objetos al cargar.

**Aplicación a nuestro motor:** `init(seed, ctx)` recibe un `RunConfig` inmutable derivado del perfil (unlocks y mejoras **congeladas al iniciar el run**). El `step()` nunca lee el perfil. Así el hash depende de `(seed, RunConfig, cinta de inputs)` y no de un `localStorage` que puede cambiar a mitad de partida.

> Caso real en el repo: `engine/src/games/neon-nexus/game.ts` guarda `state.perm` (compras permanentes de la tienda) **dentro del estado de simulación** y `resetNexus()` no lo reinicia (comentario en líneas ~183–191, verificado). Funciona para partida local, pero significa que un replay grabado con `perm=X` no reproducirá el mismo estado si el perfil cambió. Es el ejemplo concreto del trade-off de la sección 4.

### 1.2 Unlocks y economía

- **Unlocks** son flags booleanos y listas de IDs; la skill `save-systems.md` recomendó explícitamente migrar `completed_quests: []` → mapa de flags, y validates IDs en carga.
- **Economía**: moneda blanda por run + contadores persistentes; tablas ponderadas para recompensas (`procedural-gen.md`: `weighted_pick` con pesos relativos) y sistema de **pity/bolsa** para evitar rachas malas (`references/dungeon-generation.md`, citado por la skill).
- **Auditoría**: un unlock es un dato con versión; nunca una referencia a un nodo, ni un ID que pueda desaparecer en un parche sin migración (`references/versioning-and-migration.md`: validar que los IDs de ítems/quests siguen existiendo, o descartarlos/sustituirlos, nunca crashear).
- **Regla de integridad**: el perfil local **no es autoritativo** para modo online (`save-systems.md`, pitfalls). Solo el servidor decide recompensas compartidas.

### 1.3 Niveles e hitos

La skill `level-design.md` da un proceso que escala perfectamente a 2D complejo:

1. **Derivar métricas del personaje** (velocidad, salto, alcance) y dimensionar huecos en esas unidades (`SAFE_GAP`, `HARD_GAP`).
2. **Blockout → probar → iterar → vestir**, nunca al revés.
3. **Critical path + golden path** con ramas opcionales que vuelven a unirse.
4. **Curva de tensión en diente de sierra**: subida general con descansos; introduce → desarrolla → tuerce → prueba. `references/pacing-and-flow.md` añade: **descanso justo antes del clímax** (save room/vista) y "la lección plan del nivel".
5. **Gating con intención**: llaves, habilidades, caídas de un solo sentido, y **validación por flood-fill** de que la meta es alcanzable con los objetos obtenibles en orden (evita soft-locks).
6. **2D específico**: el jugador ve una porción fija; hay que **telegrafiar las amenazas fuera de pantalla** con audio o tiempo de aproximación.

El patrón Metroidvania encaja con esto: habilidades que abren zonas ya vistas, atajos que reducen el backtracking y "epifanías" del jugador más que simples llaves ([Wikipedia, *Metroidvania*](https://en.wikipedia.org/wiki/Metroidvania), hallazgos verificados). Wikipedia de *Level design* coincide en que el primer nivel suele enseñar mecánicas (World 1-1 de Super Mario Bros.), que el proceso se itera, y que los niveles pueden ser lineales o interconectados ([Wikipedia, *Level design*](https://en.wikipedia.org/wiki/Level_design), hallazgo verificado).

**Aplicación:** varios "niveles" por juego, con hitos declarativos, no una sola pantalla. En nuestro motor esto son **datos** (`rooms`, `beats`, `gates`) junto a `progression`, con un validador de alcanzabilidad en tests.

### 1.4 Dificultad adaptativa

La definición canónica: *dynamic game difficulty balancing* ajusta parámetros, escenarios y comportamientos **en tiempo real según la habilidad del jugador**, para evitar aburrimiento o frustración ([Wikipedia, *Dynamic game difficulty balancing*](https://en.wikipedia.org/wiki/Dynamic_difficulty_adjustment), hallazgo verificado). Parámetros típicos: velocidad/vida/frecuencia de enemigos, frecuencia de power-ups, poder del jugador y duración de la experiencia (misma fuente).

**La trampa, citada literalmente por la misma fuente:** Rollings y Adams describen un juego que adaptaba cada nivel según el rendimiento previo y los jugadores **aprendieron a jugar mal a propósito** para facilitarse el siguiente; por eso la adaptación debe estar oculta. El repo ya lo resolvió así en `docs/investigacion-dificultad-variedad.md`: columna vertebral visible por nivel + DDA **oculto, acotado y lento** (`window` de cientos de ticks, `maxAdjust ≤ 0.08–0.1`), nunca reescribir la física (eso sería *cheating AI*, distinguido de DDA en la Wikipedia). El código `progression/curve.ts` y `progression/progression.ts` ya guardan `rngState`, `patternBag` y `ddaSamples` **en el snapshot**, que es exactamente lo que hay que hacer para que un restore no cambie la dificultad.

### 1.5 Daily seeds y seeds compartibles

La Wikipedia de roguelike lo describe con precisión: los juegos con partidas cortas incluyen **daily challenges** con una semilla predefinida que genera niveles de forma **determinista**, de modo que todos los jugadores tienen los mismos encuentros y compiten en leaderboards; además, algunos juegos permiten **introducir la semilla** para repetir o compartir un conjunto de niveles ([Wikipedia, *Roguelike*](https://en.wikipedia.org/wiki/Roguelite), hallazgo verificado). La skill `procedural-gen.md` lo llama "el hilo conductor de la buena generación procedural: una semilla reproduce el mismo mundo, así los bugs son repetibles y los jugadores pueden compartir seeds".

**Aplicación:** un *daily seed* debe derivarse de `fecha UTC + gameId + versión del ruleset`, no solo de la fecha: si cambias curvas o patrones, la misma fecha ya no produce el mismo run. Publicar el seed como cadena compartible `gameId@rulesetVersion#seed` y validar el resultado por **hash de replay**, no por score declarado por el cliente.

### 1.6 Seasons / eventos (sin convertir el juego en live-service)

La Wikipedia de *Live service game* define el modelo: juegos diseñados para recibir un flujo largo o indefinido de contenido monetizado tras el lanzamiento, con *season passes* y **battle passes** (recompensas cosméticas por retos, a menudo disponibles solo por tiempo limitado; ejemplos: Dota 2, Rocket League, Rainbow Six Siege, Fortnite Battle Royale) ([Wikipedia, *Live service game*](https://en.wikipedia.org/wiki/Live_service_game), hallazgos verificados). La misma fuente documenta el coste: exige planificar contenido continuo y soporte, y muchos títulos se cierran antes de lo previsto (Anthem; MultiVersus cerró servidores el 30-mar-2025 tras su quinta temporada, con packs de fundador de $100).

**Recomendación para un proyecto pequeño:** *seasons ligeras*, offline-first: rotates de reglas, skins y catálogo de desafíos con fecha, **sin currency real ni FOMO agresivo**. Un evento semanal puede ser solo un seed compartible + leaderboard local + unlock cosmético. La escala de live-service se adopta solo si hay equipo y telemetría para sostenerla.

### 1.7 Narrative ligero

- La Wikipedia de *Metroidvania* señala que las obras modernas cuentan historias **a través del entorno**, sin depender necesariamente de cutscenes o diálogo, y que los indies citan la exploración y el descubrimiento como núcleo ([Wikipedia, *Metroidvania*](https://en.wikipedia.org/wiki/Metroidvania), hallazgo verificado).
- La referencia `references/ink-and-yarn.md` del repo describe cómo hacer narrativa ligera sin ENGINE propio: variables globales (`VAR gold`), flags de visita, choice gated por variable, `SEED_RANDOM(n)` para pruebas repetibles, y **puente de variables** con el estado del juego persistido vía `save-systems`. Externalizar strings a tablas por locale.
- `game-ui-ux.md` exige HUD **event-driven** (no polling por frame) y pila de pantallas (push/pop), imprescindible cuando hay menús de inventario, mapa y diálogo.

**Aplicación:** 3–4 líneas de texto por hito, un flag en el perfil, y audio/color del entorno como narrativa. Sin cinemáticas: el texto se dispara desde eventos del motor y las variables se guardan con el perfil.

### 1.8 Accesibilidad

- `input-systems.md` y `references/buffering-and-accessibility.md`: remapeo completo con detección de conflictos, toggle-vs-hold, sensibilidad/deadzone ajustables, buffer ~100–150 ms y coyote ~80–120 ms **en segundos**, prompts que cambian de dispositivo, alternativas a pulsaciones simultáneas.
- `game-ui-ux.md`: anclas y contenedores (no píxeles absolutos), safe area para muescas/TV, foco inicial y vecinos de foco para gamepad, tamaño de texto configurable.
- `game-feel.md`: reducir shake y flashing como opción; el juice debe volver al reposo y no bloquear input.
- Wikipedia: un estudio de PopCap estimó que **1 de cada 5 jugadores casuales** tiene algún impedimento físico, mental o de desarrollo; y las barreras típicas incluyen no poder oír pistas de audio o distinguir colores ([Wikipedia, *Game accessibility*](https://en.wikipedia.org/wiki/Game_accessibility), hallazgo verificado). Existen guías IGDA (19 pautas, 2004) y Medialt (34 pautas) citadas en esa página.

**Trade-off determinista:** las preferencias puramente de presentación (volumen, texto, shake) viven fuera del hash; los **timing windows que afectan a la física** (buffer/coyote) sí deben entrar en el `RunConfig` y quedar registrados en el replay, o un replay validado en otro dispositivo dará un hash distinto.

---

## 2. Qué significa "gran desarrollo" en 2D hoy

| Dimensión | Qué exige hoy | Evidencia / soporte |
| --- | --- | --- |
| **Contenido** | Varios biomas/actos, jefes con fases, ramas opcionales, secretos y rutas de vuelta; mezcla de autoría y generación | `level-design.md` ("generación da variedad, no ritmo autorado"); Wikipedia *Metroidvania*: Cave Story fue elogiado por lo que podía hacer **una sola persona** y revitalizó el 2D indie; Hollow Knight (2017), Ori and the Blind Forest (2015) y Blasphemous (2019) como ejemplos independientes modernos |
| **Sistemas** | Run+meta, unlock tree, economía, IA con FSM/árbol de conducta + A*, cámara con deadzone/look-ahead,audio adaptativo | `game-ai.md` (decidir/steer/path separados; A* admisible); `camera-systems.md`; `audio-design.md` + `references/adaptive-music.md` (capas verticales y re-secuenciación horizontal con transiciones en compás) |
| **Pulido** | Feedback por capas, escalado por importancia, accesibilidad del juice | Wikipedia *Game feel*: Swink lo define como "control en tiempo real de objetos virtuales en un espacio simulado, con interacciones enfatizadas por pulido", y advierte que **no hay estándar industrial para medirlo**; `game-feel.md`: 5–8 respuestas en ~100 ms, trauma² para shake, hit-stop con temporizador en tiempo real |
| **Tooling** | Blockout editable como datos, validador de critical path, corpus de saves/replays para regresiones, presupuestos de rendimiento en CI | `level-design.md` (flood-fill de gates), `procedural-gen.md` (validar conectividad antes de entregar el mapa), `references/versioning-and-migration.md` (corpus de saves reales de cada versión), `performance-optimization.md` (presupuesto 60 FPS = 16.67 ms, medir en build de release) |
| **Telemetría** | Eventos estructurados → embudos: inicio→run→muerte→reintento→meta compra→retención D1/D7; medición proxy del "feel" | Ya existe el cableado: `ctx.emit` + `game/progress-tracking.ts` deriva contadores de eventos. Wikipedia *Live service* cita ARPU ~20× la línea base como justificación económica del servicio continuo; **no encontramos una fuente verificada sobre privacidad/regulatoria en las páginas consultadas** → tratar el consentimiento como requisito por definir, no como hecho investigado |
| **Actualizaciones** | Saves con versión+migración+backup, replays versionados, golden tests por versión, contenido nuevo sin romper partidas antiguas | `save-systems.md` (temp+rename, `.bak`, migraciones puras vN→vN+1), `references/versioning-and-migration.md`; Wikipedia *Live service* como advertencia de coste y cierre de servidores |

**Ejemplos concretos y citados (todos 2D salvo los marcados):**

- **Cave Story**: una sola persona, 2D platforms, revitalizó el formato indie ([Wikipedia, *Metroidvania*](https://en.wikipedia.org/wiki/Metroidvania)).
- **Hollow Knight / Ori / Blasphemous**: metroidvanias indie modernos que combinan exploración, habilidades y narrativa ambiental (misma fuente).
- **Hades, Slay the Spire, Crypt of the NecroDancer, Enter the Gungeon, Vampire Survivors, Balatro**: roguelites que llevan progresión/run a distintos géneros (shooter, deckbuilder, rhythm, score attack) ([Wikipedia, *Roguelike*](https://en.wikipedia.org/wiki/Roguelite)).
- **No Man's Sky** (3D, citado solo como evidencia de escala): usa **una semilla aleatoria única** para que todo jugador vea el mismo contenido en el mismo sitio ([Wikipedia, *Procedural generation*](https://en.wikipedia.org/wiki/Procedural_generation)); la misma página advierte que la generación con parámetros y assets fijos produce **repetición** y fue criticada en No Man's Sky y Starfield → más contenido procedural no equivale automáticamente a mejor contenido.

**Pulido sin métrica mágica:** dado que la Wikipedia de *Game feel* admite que no hay métrica estándar, la forma honesta de medir es con **proxies**: tasa de reintento tras muerte, tiempo hasta el primer/logro, abandono por nivel, picos de input, y hash estable de replay. No reportar "se siente mejor" como dato.

---

## 3. Qué NO copiar del arcade (y qué conservar)

### No copiar

| Arcade clásico | Por qué no escala | Alternativa moderna 2D |
| --- | --- | --- |
| Una sola pantalla y partida efímera | No hay arco, ni hitos, ni retención entre sesiones | Run + meta + HUB con mapa/progreso (`save-systems.md`; Wikipedia *Roguelite*) |
| Reinicio duro yscore local como único recuerdo | Sin continuidad ni razón para volver | Perfil versionado, unlocks, contadores, logros por dueño |
| `Math.random` / `Date.now` / `setTimeout` en lógica | Rompe pausa, replay, IA y red (reglas 1 y 5 de `AGENTS.md`) | `ctx.rng`, `ctx.schedule`, `ctx.emit` |
| Teclas cableadas en la lógica | Bloquea rebinding, gamepad, táctil, IA y red | Acciones nombradas (`input-systems.md`) |
| Lógica que dibuja y suena | Acopla simulación y presentación | Eventos de juice drenados por plugins (`game-feel.md`; regla 4 de `AGENTS.md`) |
| Curvas de dificultad escritas dentro de `step()` | No son testeables ni compartibles | `progression` declarativo + `ctx.progression` (regla 3 de `AGENTS.md`) |
| DDA visible/exploitable | Los jugadores lo engañan (Rollings y Adams vía Wikipedia *DDA*) | Oculto, lento y acotado; legibilidad de la progresión visible por nivel |
| Juice parejo en cada acción | Fatiga y nausea; oculta impactos reales | Juice por niveles de importancia + opción de reducir shake/flashing |
| Contenido procedural sin validar | Salas inalcanzables y mapas repetitivos | Flood-fill de conectividad, bolsa de patrones, authoría para el ritmo |
| Live-service agresivo | Coste continuo y cierres de servidores (Wikipedia *Live service*) | Temporadas ligeras, offline-first, cosmética |

### Conservar (son ventajas competitivas del motor)

1. **Determinismo bit a bit** con hash golden (`2e062b88-168`) y mismo `step()` en navegador, headless y servidor: habilita replay, daily seeds, lockstep y auditoría.
2. **Acciones nombradas y cinta de inputs**: la misma abstracción sirve a humano, IA, replay y red (`input/virtual.ts`).
3. **Juice basado en eventos**: `hit`, `score`, `levelUp`, `explode` alimentan audio/partículas sin ensuciar la simulación.
4. **Dificultad legible por niveles + patrones con bolsa**: la columna vertebral arcade (subida de velocidad por puntos/oleadas) es justa y comprensible; solo hay que envolverla en un arco mayor.
5. **Presupuesto de rendimiento y `step()` puro**: < 4 ms/tick y 60 FPS en móvil medio (doc v0); `performance-optimization.md` exige perfilar antes de optimizar y medir en build de release.
6. **Récords por modo con `owner` humano/IA**: ya implementado en `progress-tracking.ts`; imprescindible para leaderboards de daily seeds creíbles.
7. **Integridad de datos**: store con versión+validador+migración y cerebros con checksum: extensible a perfiles y replays.

---

## 4. Trade-offs para nuestro motor determinista

| Decisión | Beneficio | Coste / riesgo | Mitigación concreta |
| --- | --- | --- | --- |
| **Meta fuera del hash de simulación** (perfil en `store/`, run en `state`) | Replays y daily seeds estables; lockstep no lee `localStorage`; el perfil puede migrar sin tocar el tick | Dos fuentes de verdad; un unlock que cambia a mitad de run rompe la reproducibilidad | Congelar el perfil en `RunConfig` al iniciar; incluir un `profileDigest` en la cabecera del replay; aplicar cambios solo entre runs. Revisar `neon-nexus` (`state.perm` dentro de `state`) como caso a migrar o a versionar |
| **Seeds compartibles / daily seeds** | Competencia justa y bugs repetibles; sin servidor | Si cambian curvas/patrones, el mismo seed ya no da el mismo run | Derivar `seed = hash(UTC_date, gameId, rulesetVersion)`; compartir `gameId@ruleset#seed`; versionar `progression` y el ruleset con el replay |
| **Replay de partidas largas** | Auditoría y validación de leaderboards | La cinta `InputFrame[]` crece linealmente con los ticks y el replay actual no tiene versión ni checksum | Cabecera `{v, gameId, rulesetVersion, seed, tickRate, profileDigest, checksum}`; segmentos con checkpoint cada N ticks + RLE/delta de frames; límite configurable y poda; reutilizar el patrón FNV-1a de `brain.ts` |
| **Auditoría de datos** | Detecta saves truncados, edits y desyncs | Un checksum local disuade pero no impide manipulación; la migración puede perder datos | Mantener cadena de migraciones puras y corpus de saves por versión; `.bak` y autosave en slot separado; validar IDs y rangos en carga; en online, **re-simular el replay en servidor** y comparar hash (F5, aún pendiente) |
| **DDA y procedurales dentro de la simulación** | Adaptación reproducible en replay/red | Cualquier lectura de reloj real o telemetría en `step()` destruye el determinismo | Usar solo `ctx.progression.observe()` con rendimiento derivado de eventos; `rngState`, `patternBag` y `ddaSamples` ya están en el snapshot; prohibir `Date.now` en la capa de decisión |
| **Accesibilidad que afecta a la física** | Juegos jugables con distintos dispositivos | Un buffer/coyote distinto cambia el hash | Preferencias visuales/audio fuera del hash; timing windows dentro del `RunConfig` y registrados en el replay; perfiles de accesibilidad como datos versionados |
| **Contenido autorado + procedural** | Variedad sin perder ritmo | La generación sin validación produce mapas rotos o repetitivos (Wikipedia *Procedural generation*) | Generar en rejilla de datos, validar conectividad/reachability, y reservar beats/clímax al diseño manual; sembrar elevación y humedad con streams distintos (`rngFor`) |
| **Temporadas/eventos** | Retención sin equipo de live-service | Cambiar reglas por temporada invalida replays antiguos y golden hashes | Versionar el ruleset por temporada; mantener replay + golden por versión; cosmética separada de estadísticas; apagado graceful (todo jugable offline) |

**Consecuencia práctica para `hash()`:** hoy el hash cubre `clock`, `rng`, `scheduler`, `actions`, `progression` y `state` (verificado en `core/simulation.ts`). El perfil persistente queda fuera, correctamente. El riesgo aparece cuando un juego mete metaprogresión dentro de `state` (caso `neon-nexus`): ahí el hash sí la incluye, pero el replay no la restaura porque `init()` la reinicia a valores base. Hay que elegir una de estas dos reglas, no mezclarlas:

- **Regla A (recomendada):** meta siempre fuera; `init()` recibe unlocks; replay solo necesita seed + RunConfig + inputs.
- **Regla B:** meta dentro del state; el replay debe guardar un snapshot inicial del state y validarlo con checksum.

---

## 5. Referencias

### Skills del repo (leídas; ruta relativa a `arcade-hub/`)

| Fuente | Hallazgo usado |
| --- | --- |
| `.agents/skills/game-feel.md` | 5–8 respuestas en ~100 ms; trauma² para shake; hit-stop en tiempo real; juice por importance tiers; reducir shake/flashing |
| `.agents/skills/level-design.md` | Métricas del jugador, blockout→test→dress, critical/golden path, gating con flood-fill, sawtooth de tensión |
| `.agents/skills/procedural-gen.md` | Determinismo por seed, RNG dedicado, tablas ponderadas, validar conectividad, bolsa/pity |
| `.agents/skills/save-systems.md` | Serializar datos no objetos; temp+rename+`.bak`; versión desde v1; autosave en slot separado; cliente no autoritativo |
| `.agents/skills/references/adaptive-music.md` | Capas verticales vs re-secuenciación horizontal; transiciones en compás; intensidad suavizada con histéresis |
| `.agents/skills/input-systems.md` | Acciones nombradas, edge vs held, deadzone radial, rebinding con conflictos |
| `.agents/skills/game-ui-ux.md` | Anclas, safe area, foco de gamepad, pila de pantallas, HUD event-driven |
| `.agents/skills/performance-optimization.md` | Perfilar primero; presupuesto 16.67 ms; pooling, batching, cero allocations por frame; medir en release |
| `.agents/skills/camera-systems.md` | Follow con `1-exp(-rate*dt)`, deadzone, look-ahead, clamp a límites, shake como offset aditivo |
| `.agents/skills/game-ai.md` | Decidir/steer/path separados; FSM vs BT vs utility; A* admisible; no pathfind cada frame |
| `.agents/skills/audio-design.md` | Buses en dB, ducking por sidechain, variación de SFX, sincronía con reloj de audio |
| `.agents/skills/references/pacing-and-flow.md` | Diente de sierra, descanso antes del clímax, ciclo introduce→develop→twist→test, consideraciones 2D |
| `.agents/skills/references/versioning-and-migration.md` | Cadena de migraciones puras, backups/rollback, corpus de saves, validación en carga, qué almacenar vs recalcular |
| `.agents/skills/references/buffering-and-accessibility.md` | Buffer 100–150 ms, coyote 80–120 ms en segundos, checklist de accesibilidad de input |
| `.agents/skills/references/ink-and-yarn.md` | Variables/flags, `SEED_RANDOM`, command bridge, externalizar strings |
| `.agents/skills/references/game-publishing.md` | Distribución/monetización de HTML5; útil para decidir canales, no probado en este repo |

> Nota de ruta: la tarea citaba `.agents/skills/adaptive-music.md`; **el archivo real está en `.agents/skills/references/adaptive-music.md`**. El resto está en la ruta indicada.

### Web (indexadas con `ctx_index`, consultadas con `ctx_search`)

| URL | Hallazgo citado |
| --- | --- |
| https://en.wikipedia.org/wiki/Roguelite | Redirige a *Roguelike* § Rogue-lites: run corto con victoria, permadeath/save como suspensión, eventos fijos, **daily challenges con seed predefinido y leaderboards**; ejemplos Hades/Slay the Spire/Vampire Survivors/Balatro |
| https://en.wikipedia.org/wiki/Metroidvania | Mapa interconectado con ability gates, backtracking y atajos; narrativa ambiental; Cave Story/Hollow Knight/Ori/Blasphemous |
| https://en.wikipedia.org/wiki/Procedural_generation | Algoritmos + randomness para generar contenido; semilla única para contenido compartido (No Man's Sky); crítica por repetición/monotonía |
| https://en.wikipedia.org/wiki/Level_design | Nivel = locale/stage/misión; World 1-1 enseña mecánicas; procesos iterados; niveles lineales o interconectados; salas ocultas que inducen la exploración |
| https://en.wikipedia.org/wiki/Live_service_game | Definición de juego como servicio; season pass y battle pass; ARPU ~20×; coste de contenido continuo; Anthem y MultiVersus como advertencias |
| https://en.wikipedia.org/wiki/Game_feel | Definición de Swink; seis áreas (input, response, context, polish, metaphor, rules); **sin métrica estándar**; coyote time como soporte al jugador |
| https://en.wikipedia.org/wiki/Dynamic_difficulty_adjustment | Definición de DDA; parámetros ajustables; DDA vs cheating AI; el caso documentado de jugadores que juegan mal a propósito |
| https://en.wikipedia.org/wiki/Game_accessibility | 1 de cada 5 jugadores casuales con discapacidad (PopCap); barreras sensoriales; guías IGDA/Medialt |

**Fuentes fallidas / no verificadas (se dice explícitamente):**

- `ctx_index` con `https://en.wikipedia.org/wiki/<página>` falló para las seis URL iniciales con `Fetch failed: ABORT_ERR`. Se solventó usando `https://en.m.wikipedia.org/wiki/<página>`, que redirigió a la URL canónica mostrada arriba. **Todas las citas de Wikipedia proceden de esa ruta alternativa y su contenido redirigido.**
- Un intento con `https://www.gamedeveloper.com/design/the-definition-of-a-roguelite` redirigió a una sección genérica (`gamedeveloper.com/design`); **no se usó**.
- `webfetch` está desactivado por context-mode en este entorno (sugiere `ctx_index`); `websearch` no se usó (da 402 según instrucciones).
- No se verificó documentación de proveedores de analítica/telemetría ni normativa de privacidad: la sección de telemetría es una propuesta basada en el event stream existente, no una recomendación de vendor contrastada.
- No se ejecutaron tests ni se comprobó el comportamiento en navegador; las afirmaciones sobre código son de **lectura estática** de `engine/`.

---

## 6. Conclusión accionable

**Objetivo:** un vertical slice 2D "moderno" que demuestre progreso persistente y complejidad sin salir del 2D ni romper el determinismo.

1. **Fase A — contrato de meta (sin cambiar `step()`):** definir `Profile` versionado en `store/` (unlocks, moneda, mejoras, flags de narrativa, preferencias) y `RunConfig` inmutable entregado a `init()`. Mover `state.perm` de `neon-nexus` a ese perfil, o documentar la Regla B. Añadir `profileDigest` y `rulesetVersion` a la cabecera de `Replay` (hoy no los tiene).
2. **Fase B — contenido y herramientas:** un juego de 2D multi-pantalla con 3 biomas, jefe por acto, rama opcional y **validador de critical path** en tests; blockout como datos tipados; daily seed `UTC+gameId+rulesetVersion`; leaderboard local validado por hash de replay.
3. **Fase C — pulido y datos:** juice por importance tiers con opción de reducir shake/flashing, remapeo y toggle/hold, HUD event-driven,audio por buses con capas adaptativas, y telemetría **opt-in** derivada de `ctx.emit` (inicio→muerte→reintento→compra→retención). Presupuesto de 16.67 ms verificado en release.
4. **Fase D — actualizaciones sin dolor:** migraciones puras vN→vN+1 con corpus de saves y replays por versión, `.bak`, golden hash versionado por ruleset; temporadas ligeras offline-first; **no** adoptar live-service monetizado sin equipo de soporte.

**Criterios de aceptación:** (i) misma semilla + mismo `RunConfig` + misma cinta ⇒ mismo hash, con perfil mutado entre runs; (ii) replay grabado con `rulesetVersion` antiguo se re-simula o se rechaza explícitamente; (iii) load de saves v1→vN y fallback a `.bak` cubiertos por test; (iv) todo gate alcanzable validado por flood-fill; (v) opciones de accesibilidad que afectan al timing quedan registradas en el replay; (vi) ninguna fuente no determinista dentro de `step()`.

**Respuesta corta a la pregunta de partida:** crecer en 2D moderno consiste en convertir el arcade de *"una pantalla que se reinicia"* en *"un run determinista dentro de un perfil persistente, con niveles diseñados, sistemas que se combinan, juice medible y un pipeline de datos y versiones"*. Nuestro motor ya hace la parte difícil (determinismo, eventos, progresión, store); el siguiente paso es separar limpiamente meta de simulación y tratar cada regla/registro como algo versionado y auditable.
