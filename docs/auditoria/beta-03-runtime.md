# Auditoría runtime del HUB — v0.3.0-beta.0

> 28-nov-2026 · **Auditoría de solo lectura** (único archivo escrito en el repo: este informe).
> Alcance: HUB publicado (`index.html` + `assets/` generados), los 32 juegos en `#game/<id>?seed=12345`,
> vitrina, temas, fullscreen, letterbox, semilla, reinicio, búsqueda, foco y `aria-live`.
> No se modificó `engine/**`, `e2e/**`, configuración ni ningún archivo de producción.

## 0. Método y evidencia

| Paso | Comando / herramienta | Resultado |
| --- | --- | --- |
| Build | `npm run build:hub` (desde la raíz) | ✅ exit 0, 100 módulos, 2.66 s. Aviso no bloqueante: `build.outDir` es padre de `root`. |
| Reproducibilidad | `sha256sum index.html assets/*` antes y después | ✅ idénticos (`8a139179…`, `bf49cd74…`, `a11c212f…`). El build no ensucia el árbol. |
| E2E | `npm run test:e2e` (Firefox de Playwright, 2 workers) | ✅ **20/20 en 4.5 min**, incluido el relay online de 10 min (`net.spec.js`). |
| Recorrido de juegos | Script temporal `/tmp/opencode/audit-hub.mjs` + Firefox headless, servidor estático en `127.0.0.1:4187` | 32/32 rutas `#game/<id>?seed=12345` abiertas; consola, excepciones, red, píxeles, HUD, teclado, táctil y tiempo de carga. |
| Confirmaciones | `/tmp/opencode/audit-recheck.mjs`, `audit-touch.mjs`, `audit-touch2.mjs` | Re-medición de reinicio (muestreo por frame), letterbox y toques sostenidos/con `scrollIntoView`. |
| Datos crudos | `/tmp/opencode/audit-results.json` | No commiteado. |
| Capturas | `/tmp/opencode/shots/<id>.png` (32 PNG, 1280×800) | No commiteadas; se listan en §5. |

**Criterios.** «Blanco/negro» = fracción de fondo ≥ 0.98, ≤ 2 colores cuantizados o luminancia media < 2 / > 250.
«Mundo» = `canvas.dataset.worldWidth/worldHeight` frente a `GAME_VIEWPORTS` (`engine/src/games/index.ts:89-121`).
«Teclado/táctil» = acción observada en `#actions` con una pulsación sostenida ≥ 140 ms (un tap instantáneo puede caer entre frames y dar falsos negativos).

## 1. Resultado de build y tests

| Verificación | Resultado | Detalle |
| --- | --- | --- |
| `npm run build:hub` | ✅ | `vite v6.4.6`, `✓ 100 modules transformed`, salida `index.html` 6.98 kB, CSS 6.34 kB, JS 353.35 kB (gzip 109.71 kB). |
| `npm run test:e2e` | ✅ | 20 tests [firefox] pasados, 0 fallos, 0 retries. Incluye vitrina, búsqueda+`aria-live`, canvas/HUD, viewports declarados, reduced-motion, 3 letterbox, fullscreen, miniaturas, 3 temas con contraste AA, reinicio, Cell Swarm, Neon Nexus, Q*bert, CSP, semilla compartida, semilla por sesión y 36 000 ticks de relay. |

## 2. Tabla por juego

Leyenda: ✅ = pasa; ❌ = falla; ⚠️ = matiz recogido en hallazgos. Columna «Errores» = consola / excepciones / red (404, fetch fallido).
«col.» = colores distintos cuantizados (4 bits por canal) muestreados en todo el backing store; `bg` = fracción del color de fondo `#080a12`; `lum` = luminancia media 0–255.
Carga = `performance.navigation.loadEventEnd` (no incluye la espera de 700 ms del script).

| # | Juego | Mundo real = declarado | Píxeles (evidencia no vacío) | Teclado (acciones vistas) | Táctil | Errores | Carga |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | `asteroids` | ✅ 800×600 | 29 col., bg 0.000, lum 8 | ✅ left, right, thrust, fire | ✅ fire | ✅ 0/0/0 | 1685 ms |
| 02 | `bomberman` | ✅ 572×484 | 40 col., bg 0.000, lum 35 | ✅ left, right, up, down, bomb | ✅ bomb | ✅ 0/0/0 | 692 ms |
| 03 | `breakout` | ✅ 700×500 | 42 col., bg 0.000, lum 49 | ✅ left, right, launch | ✅ launch | ✅ 0/0/0 | 596 ms |
| 04 | `burger-time` | ✅ 400×400 | 32 col., bg 0.000, lum 25 | ✅ left, right, up, down, pepper | ✅ pepper | ✅ 0/0/0 | 626 ms |
| 05 | `cell-swarm` | ✅ 960×600 | 19 col., bg 0.000, lum 8 | ✅ left, right, up, down, split, eject, boost | ✅ 3 botones (split/eject/boost) | ✅ 0/0/0 | 574 ms |
| 06 | `centipede` | ✅ 640×480 | 25 col., bg 0.000, lum 14 | ✅ left, right, up, down, fire | ✅ fire | ✅ 0/0/0 | 607 ms |
| 07 | `columns` | ✅ 396×480 | 19 col., bg 0.000, lum 15 | ✅ left, right, softDrop, hardDrop, rotateCCW, rotate | ✅ rotate | ✅ 0/0/0 | 590 ms |
| 08 | `defender` | ✅ 600×480 | 17 col., bg 0.000, lum 9 | ✅ left, right, up, down, fire | ✅ fire ⚠️ | ✅ 0/0/0 | 584 ms |
| 09 | `dig-dug` | ✅ 320×352 | 30 col., bg 0.000, lum 30 | ✅ left, right, up, down, pump | ✅ pump | ✅ 0/0/0 | 674 ms |
| 10 | `dino-runner` | ✅ 800×400 | 25 col., bg 0.010, lum 205 | ✅ jump, duck | ✅ jump | ✅ 0/0/0 | 601 ms |
| 11 | `donkey-kong` | ✅ 480×540 | 30 col., bg 0.000, lum 24 | ✅ left, right, up, down, jump | ✅ jump | ✅ 0/0/0 | 655 ms |
| 12 | `double-dragon` | ✅ 480×320 | 29 col., bg 0.000, lum 20 | ✅ left, right, up, down, punch, kick, combo | ✅ punch ⚠️ | ✅ 0/0/0 | 676 ms |
| 13 | `flappy` | ✅ 480×640 | 4 col., bg 0.000, lum 12 | ✅ flap | ✅ flap | ✅ 0/0/0 | 632 ms |
| 14 | `frogger` | ✅ 468×540 | 42 col., bg 0.000, lum 50 | ✅ left, right, up, down | ❌ ninguna | ✅ 0/0/0 | 1030 ms |
| 15 | `galaga` | ✅ 800×600 | 7 col., bg 0.000, lum 7 | ✅ left, right, fire | ✅ fire | ✅ 0/0/0 | 588 ms |
| 16 | `gradius` | ✅ 880×560 | 19 col., bg 0.000, lum 8 | ✅ left, right, up, down, fire | ✅ fire | ✅ 0/0/0 | 686 ms |
| 17 | `joust` | ✅ 480×540 | 30 col., bg 0.000, lum 30 | ✅ left, right, flap | ✅ flap | ✅ 0/0/0 | 747 ms |
| 18 | `missile-command` | ✅ 800×600 | 12 col., bg 0.000, lum 8 | ✅ aimLeft, aimRight, aimUp, aimDown, fire | ✅ fire ⚠️ | ✅ 0/0/0 | 535 ms |
| 19 | `moon-patrol` | ✅ 480×320 | 28 col., bg 0.000, lum 15 | ✅ jump, fire | ✅ fire ⚠️ | ✅ 0/0/0 | 555 ms |
| 20 | `neon-nexus` | ✅ 680×680 | 51 col., bg 0.000, lum 11 | ✅ left, right, up, down, fire, closeShop, card1, card2, card3 | ✅ fire ⚠️ | ✅ 0/0/0 | 699 ms |
| 21 | `out-run` | ✅ 480×360 | 47 col., bg 0.000, lum 24 | ✅ left, right, accel, brake, turbo | ❌ ninguna | ✅ 0/0/0 | 706 ms |
| 22 | `pac-man` | ✅ 504×558 | 59 col., bg 0.000, lum 49 | ✅ left, right, up, down | ❌ ninguna | ✅ 0/0/0 | 585 ms |
| 23 | `paperboy` | ✅ 480×320 | 41 col., bg 0.000, lum 21 | ✅ up, down, throw | ✅ throw | ✅ 0/0/0 | 604 ms |
| 24 | `pole-position` | ✅ 480×640 | 41 col., bg 0.000, lum 28 | ✅ left, right, accel, brake, turbo | ❌ ninguna | ✅ 0/0/0 | 692 ms |
| 25 | `pong` | ✅ 960×600 | 6 col., bg 0.000, lum 8 | ✅ p1Up, p1Down, serve | ✅ serve | ✅ 0/0/0 | 558 ms |
| 26 | `puyo-puyo` | ✅ 416×432 | 23 col., bg 0.000, lum 20 | ✅ left, right, softDrop, hardDrop, rotateCCW, rotate | ✅ rotate | ✅ 0/0/0 | 520 ms |
| 27 | `qbert` | ✅ 720×470 | 34 col., bg 0.000, lum 16 | ✅ downRight, upRight, upLeft, downLeft | ✅ 4 botones (diagonales) | ✅ 0/0/0 | 610 ms |
| 28 | `raiden` | ✅ 720×640 | 17 col., bg 0.000, lum 11 | ✅ left, right, up, down, fire, confirm | ✅ fire | ✅ 0/0/0 | 707 ms |
| 29 | `snake` | ✅ 560×448 | 12 col., bg 0.000, lum 13 | ✅ left, right, up, down | ✅ primary | ✅ 0/0/0 | 607 ms |
| 30 | `space-invaders` | ✅ 800×600 | 32 col., bg 0.000, lum 16 | ✅ left, right, fire | ✅ fire | ✅ 0/0/0 | 708 ms |
| 31 | `tempest` | ✅ 800×600 | 28 col., bg 0.000, lum 8 | ✅ left, right, jump, fire | ✅ fire | ✅ 0/0/0 | 727 ms |
| 32 | `tetris` | ✅ 552×560 | 21 col., bg 0.000, lum 17 | ✅ left, right, softDrop, hardDrop, rotateCCW, rotate, hold | ✅ rotate | ✅ 0/0/0 | 1059 ms |

**Lectura de la tabla.** 32/32 juegos arrancan (`#stage` visible, `#hash` con valor, `Juego activo: …` en `#status`),
32/32 mundos coinciden con `GAME_VIEWPORTS`, 32/32 pintan contenido real (ningún canvas en blanco/negro),
32/32 responden al teclado y 0 errores de consola, 0 excepciones y 0 fallos de red en todo el recorrido.
Los valores bajos de color en `flappy` (4), `pong` (6) y `galaga` (7) son correctos: son juegos de fondos planos con pocos elementos;
las capturas muestran marcador, bola/pájaros y naves respectivamente (§5).

## 3. HUB y experiencia real

| Comprobación | Resultado | Evidencia |
| --- | --- | --- |
| Vitrina 32 tarjetas, sin iframes | ✅ | `#grid > li` = 32, `#grid a.card` = 32, `#count` = «32 títulos», `iframe` = 0. |
| 32 miniaturas distintas | ✅ | 32 `img.card__thumb`, **32 hashes SHA-256 distintos**, 0 `naturalWidth=0`, 0 `.card__fallback`. Cada una es `captureThumbnail()` con semilla 12345 y tick 12 sobre el viewport declarado. |
| 3 temas cambian tokens y contrastan | ✅ | `dark` `#080a12`/`#f0f2fa` **17.68:1**; `light` `#f4f5f8`/`#141824` **16.24:1**; `retro` `#080c07`/`#e0ffc0` **18.04:1**. Los 8 tokens (`--bg`, `--panel`, `--ink`, `--muted`, `--line`, `--accent`, `--accent-soft`, `--radius`) difieren entre los 3; persistencia `arcadehub_theme` v1. |
| Fullscreen | ✅ | Botón `data-testid="fullscreen"` → `document.fullscreenElement.id === 'stage'`; el letterbox se recalcula sin deformar; `Esc` sale y devuelve el foco a `#fullscreen`; `#status` anuncia entrada/salida. |
| Letterbox | ✅ con matiz | 360×640, 1280×720 y 1920×1080: proporción del world conservada (error < 0.002), `scale = min(rect.w/W, rect.h/H)`, caja dentro del canvas, **0 scroll horizontal**, rect del canvas dentro del viewport. Hay scroll vertical en 360×640 y 1280×720 (el título del test E2E dice «sin scroll» pero sólo comprueba el horizontal). |
| Semilla por sesión | ✅ | Dos contextos sin `?seed=` → semillas y hashes iniciales distintos; con `?seed=12345` la semilla viaja en la URL y el hash inicial coincide entre contextos (E2E). |
| Reinicio `R` | ✅ | Muestreo por frame: tras `R` aparece el hash `0:3336926330:ed1477ee-a4` (tick 0) y `#status` = «Pong reiniciado · semilla 12345 · hash 0:…». La comparación inmediata en el primer script dio falso negativo porque el bucle ya había avanzado; verificado con `audit-recheck.mjs`. |
| Búsqueda | ✅ con matiz | «pong» → 1 tarjeta, `href="#game/pong"`, `#results` = «1 juego encontrados»; «zzzznada» → 0 tarjetas y `#empty` visible. Detalle de concordancia en §4 (P2-1). |
| Foco | ✅ | Primer `Tab` deja foco visible con `outline-width: 2px`; `prefers-reduced-motion` y `forced-colors` cubiertos por E2E. |
| `aria-live` | ✅ | `#status` y `#results` con `role="status"` y `aria-live="polite"`; anuncian juego activo, tema, fullscreen, reinicio y resultados de búsqueda. |
| Red / assets | ✅ | 0 `requestfailed` y 0 respuestas ≥ 400 en los 32 juegos y en la vitrina; `favicon.svg` 200; sin fuentes externas (CSP `font-src 'self' data:`). |
| Tiempo de carga | ✅ | `responseEnd` 4–36 ms (estático local); `DOMContentLoaded` 498–984 ms; `load` 520–1685 ms (el máximo es la primera página, en frío). Ningún juego supera 1.7 s. |

## 4. Hallazgos

### P1-1 — El canvas excede el área visible en 28 de 32 juegos [P1, UX]
A 1280×800, `#stage` consume ~137 px de cabecera y `#screen` se dimensiona al 100 % del ancho
(`engine/demo/hub.css:#screen` + `aspect-ratio`), sin `max-height` que lo ate a la altura disponible.
28/32 juegos tienen el canvas más alto que los ~663 px visibles: `flappy` y `pole-position` 1385 px
(**52 % fuera de pantalla**), `columns` 1259 px (47 %), `donkey-kong`/`joust` 1168 px (43 %),
`pac-man` 1149 px, `dig-dug` 1142 px, `tetris` 1053 px, `burger-time`/`neon-nexus` 1038 px…
Evidencia: `audit-results.json → games[].metrics.canvasH`, captura `/tmp/opencode/shots/flappy.png`
(sólo se ve el marcador «0»; el pájaro y las tuberías quedan por debajo del pliegue).
El letterbox es correcto: el defecto es de layout, no de escalado. El E2E no lo detecta porque
sólo comprueba scroll horizontal y el rect dentro del viewport. Sin bloqueo de arranque, pero el
jugador debe desplazarse para ver el mundo en juegos verticales.

### P1-2 — Cuatro juegos no tienen ninguna entrada táctil [P1, jugabilidad móvil]
`frogger`, `pac-man`, `out-run` y `pole-position` no registran acción preferida para
`tapActionFor()` (sus acciones son direccionales / `accel`/`brake`) y `touchActionsFor()` sólo
crea botones para `cell-swarm` y `qbert`. Con pulsación sostenida en el canvas y con botones:
**0 acciones observadas**. En un dispositivo táctil puro estos cuatro juegos son injugables.
Evidencia: `audit-touch.mjs` + `audit-touch2.mjs`, `engine/src/ui/hub-model.ts:274-320`.

### P1-3 — Acciones secundarias inalcanzables por táctil [P1/P2, jugabilidad móvil]
Sólo `cell-swarm` (3) y `qbert` (4) tienen botones en pantalla; el resto expone una sola acción
mediante tap. Quedan sin vía táctil, aunque sí por teclado:
`defender` → `bomb`/`hyperspace`/`nuclear`; `double-dragon` → `kick`/`combo`;
`moon-patrol` → `jump`/`fireUp`; `neon-nexus` → `card1-3`, `upgradeAtk/Hp/Spd`, `shop`,
`buyMaxHp/AtkBonus/StartShield/RegenBonus`, `closeShop`; `missile-command` → `aim*`;
`tetris`/`columns`/`puyo-puyo` → moved/hold/rotate que no sean `rotate`.
En `neon-nexus` el bucle de cartas/mejoras depende de esas acciones, por lo que en táctil se bloquea.

### P2-1 — Concordancia del contador de búsqueda [P2, texto]
Con 1 resultado se muestra «**1 títulos**» (`#count`) y «**1 juego encontrados**» (`#results`).
Fuente: `engine/demo/main.ts` (`renderGrid` y el `textContent` de `results`). Cosmético; no afecta al filtro.

### P2-2 — Generación de 32 miniaturas en cada carga directa [P2, rendimiento]
`renderGrid('')` se ejecuta al arrancar incluso en `#game/<id>`, por lo que `thumbFor()` corre 32
veces (simulación de 12 ticks + render + `toDataURL`) antes del primer pintado. `DOMContentLoaded`
está entre 498 y 984 ms aunque el HTML llega en 4–36 ms. No bloquea (carga < 1.7 s), pero es trabajo
innecesario en la ruta de juego.

### P2-3 — Aviso de Vite en `build:hub` [P2, build]
`(!) build.outDir must not be the same directory of root or a parent directory of root`.
El build es reproducible y no modifica fuentes (checksums idénticos), pero la configuración
(`engine/vite.hub.config.ts`) tiene `outDir: '..'` sobre la raíz del repo: riesgo latente de
sobrescribir fuentes si cambia el nombre de los chunks. No es bloqueante para esta beta.

### P2-4 — Cobertura E2E del letterbox [P2, test]
El test «sin scroll ni recorte» (`e2e/hub.spec.js:150`) comprueba `scrollWidth <= viewport.width`
(horizontal) pero no `scrollHeight`. Existe scroll vertical en 360×640 (725 px) y 1280×720 (942 px),
relacionado con P1-1. La afirmación del título es más fuerte que la aserción.

## 5. Capturas de referencia

Todas en `/tmp/opencode/shots/` (1280×800, **no commiteadas**). Las más representativas:

| Juego | Captura | Qué muestra |
| --- | --- | --- |
| `pong` | `pong.png` | HUD en canvas (0–1), paddles y bola; mundo 960×600 sin deformar. |
| `flappy` | `flappy.png` | Ejemplo de P1-1: marcador visible, resto del mundo bajo el pliegue. |
| `galaga` | `galaga.png` | Formación, HUD (`PTS`, `VIDAS`, `OLEADA`) y render correcto pese a tener sólo 7 colores. |
| `dino-runner` | `dino-runner.png` | Caso más luminoso (lum 205): cielo, obstáculos y distancia; no es canvas en blanco. |
| `cell-swarm` | `cell-swarm.png` | Botones táctiles renderizados (`#touch-actions`). |
| `qbert` | `qbert.png` | Cuatro diagonales en pantalla. |
| `neon-nexus` | `neon-nexus.png` | Mayor diversidad de color (51), HUD y tablero. |
| `tetris` | `tetris.png` | Carga más lenta de las medibles (1059 ms) y render completo. |

El resto: `asteroids.png`, `bomberman.png`, `breakout.png`, `burger-time.png`, `centipede.png`,
`columns.png`, `defender.png`, `dig-dug.png`, `donkey-kong.png`, `double-dragon.png`, `frogger.png`,
`gradius.png`, `joust.png`, `missile-command.png`, `moon-patrol.png`, `out-run.png`, `pac-man.png`,
`paperboy.png`, `pole-position.png`, `puyo-puyo.png`, `raiden.png`, `snake.png`,
`space-invaders.png`, `tempest.png`.

## 6. Resumen de 10 líneas con los bloqueantes

1. **No hay bloqueante P0**: 32/32 juegos arrancan, pintan y responden al teclado; build y E2E en verde (20/20).
2. **Bloqueante P1-1**: 28/32 canvas quedan por debajo del pliegue a 1280×800 (hasta 52 % en `flappy`/`pole-position`).
3. **Bloqueante P1-2**: `frogger`, `pac-man`, `out-run`, `pole-position` tienen **0 entradas táctiles**: injugables en móvil.
4. **Bloqueante P1-3**: acciones secundarias sin táctil en `defender`, `double-dragon`, `moon-patrol`, `missile-command` y `neon-nexus`.
5. **P1-3 agravado**: el bucle de cartas/tienda de `neon-nexus` se bloquea en táctil (sólo `fire` accesible).
6. **P2-1**: contador «1 títulos» / «1 juego encontrados» en la búsqueda.
7. **P2-2**: 32 miniaturas se generan también al abrir un juego (DCL 498–984 ms).
8. **P2-3**: `build:hub` avisa de `outDir` sobre la raíz; build reproducible, sin cambios en fuentes.
9. **P2-4**: E2E de letterbox sólo valida scroll horizontal; hay scroll vertical en viewports bajos.
10. **Sin regresiones de red ni accesibilidad bases**: 0 errores de consola, 0 excepciones, 0 404, 32/32 mundos y miniaturas correctos, 3 temas a >16:1, fullscreen, semilla, reinicio y `aria-live` verificados.

## 7. Cierre de los P1 y de P2-1/P2-2/P2-4 (2026-11-29)

Ámbito aplicado: `engine/demo/main.ts`, `engine/demo/hub.css`, `engine/index.html`
(sin cambios necesarios), `engine/src/ui/hub-model.ts`, `engine/test/hub-model.test.ts`,
`e2e/hub.spec.js` y esta sección. Sin dependencias nuevas; el hash golden
`2e062b88-168` y su test permanecen intactos.

- **P1-1 (layout) resuelto.** El alto del lienzo se limita a `calc(100vh - 336px)` y su ancho se
  deriva de la proporción declarada por cada juego (`object-fit: contain` como red de seguridad);
  en vista de juego el relleno inferior de `.shell` baja de 56 a 12 px para que la barra táctil no
  empuje el HUD bajo el pliegue. En móvil el límite es `52vh` con scroll vertical controlado.
  Medido en Firefox: a **1280×800** los nueve juegos con barra táctil tienen
  `scrollHeight = 800 = innerHeight` (antes 812 en `pole-position` y 826 en `neon-nexus`);
  el canvas de los mundos 480×640 mide 348×464 px (proporción 0.75 exacta) y el último control
  acaba en y=769,5. A **360×640** el canvas mide 249,6×332,8 px (0,75), `scrollWidth = 360` sin
  scroll horizontal y `scrollHeight` 772 (`flappy`) / 880 (`pole-position`, barra en dos filas):
  scroll vertical controlado, sin deformación.
- **P1-2 y P1-3 (táctil) resueltos.** `touchActionsFor()` cubre los **9 juegos** del informe con
  **44 botones** en total (4+4+5+5+4+3+2+5+12): D-pad de `frogger`/`pac-man`, dirección+freno+
  turbo de `out-run`/`pole-position`, y las acciones secundarias de `defender`, `double-dragon`,
  `moon-patrol`, `missile-command` y `neon-nexus` (cartas, mejoras, tienda y cierre). Toda la
  barra se filtra por `game.actions`; cada botón lleva `aria-label="Acción …"`, mide al menos
  56×44 px (objetivo ≥24×24) y conserva `outline: 2px solid` con `:focus-visible`. El E2E pulsa
  los 44 botones y comprueba que cada acción llega a `#actions` (Visible + ancho/alto + foco).
- **P2-1 resuelto.** `#count` y `#results` usan singular cuando hay un resultado: «1 título» y
  «1 juego encontrado»; aserción E2E dedicada.
- **P2-2 resuelto.** `thumbnailCache` guarda el dataURL por id: abrir un juego genera **0**
  miniaturas (`#grid img.card__thumb` = 0) y reentrar en la vitrina reutiliza las **32** imágenes
  cacheadas (mismo conjunto de 32 dataURLs distintos antes y después, por navegación con hash).
- **P2-4 resuelto.** El test de letterbox comprueba ahora `scrollHeight` en escritorio y el rect
  del canvas en móvil; se añaden dos E2E nuevos (layout 1280×800 + 360×640 en Flappy/Pole
  Position, y barra táctil de los 9 juegos). P2-3 (aviso de `outDir` de Vite) queda fuera de este
  ámbito y sigue abierto.

**Validación final:** `npm test` 41/41 ficheros y **465/465 tests**; `npm run typecheck` sin errores;
`npm run build:hub` ✓ 100 módulos (`index.html` 6,98 kB, CSS 6,99 kB, JS 355,28 kB / 110,09 kB
gzip); `npm run test:e2e` **23/23 tests [firefox]** en 3,5 min (22 de `hub.spec.js` + 1 de relay),
0 fallos y 0 retries. Los E2E preexistentes de `prefers-reduced-motion`, `forced-colors` y los
tres temas siguen en verde; 0 errores de consola en los recorridos nuevos.
