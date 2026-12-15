# Plan de migración a la nueva estética arcade

Fecha: 2026-12-13. Referencia visual: los tres HTML de descarga
(`Craft Arcade 2D`, `Flappy Bird Retro`, `Space Invaders Retro`).

## 1. Tokens de la nueva estética

- **Tipografía:** `Press Start 2P` (Google Fonts) para títulos, HUD y botones;
  texto de cuerpo en monoespaciado del sistema.
- **Paleta base (slate):** fondo `#0f172a`, panel `#090d16`/`#1e293b`,
  borde `#1e293b`/`#475569`, acento oro `#ecc94b`/`#facc15`.
- **Acentos de juego:** esmeralda `#4ade80` (primario), amarillo `#facc15`
  (puntos), sky `#38bdf8`, rosa `#fb7185`, fucsia `#e879f9`, cian `#22d3ee`.
- **Cabinet:** contenedor redondeado (16 px) con borde en capas
  (`6 px slate + 10 px oro`) y sombra profunda.
- **CRT:** overlay de líneas de escaneo (gradiente 4 px, opacidad ~0.16-0.22)
  sobre el canvas, `pointer-events: none`.
- **Botones arcade:** gradiente vertical, borde negro 4 px, resalte interior,
  sombra inferior 6 px, animación de pulsación (translateY 4 px).
- **Slots (hotbar):** borde biselado, estado seleccionado con oro y glow.
- **Controles táctiles:** pads cuadrados con sombra y estado activo.
- **Render de canvas:** `image-rendering: pixelated`; textos con
  `text-shadow` retro; temblor/destello en impactos.
- **Sonido:** Web Audio synth (beeps) ya presente en el motor (`audio/`).
- **Motion:** respetar `prefers-reduced-motion` (ya en hub.css).

## 2. Fases

### Fase A — HUB (shell + CSS) [implementada en este commit]

- Importar `Press Start 2P` en `engine/index.html`.
- Reescribir tokens de `engine/demo/hub.css` para la nueva paleta, añadir
  clase `.cabinet`, `.crt-overlay`, `.arcade-btn`, `.hotbar-slot`, `.touch-pad`.
- Mantener los tres temas (dark/light/retro) y la prueba e2e de temas.
- Aplicar el overlay CRT al `#screen` mediante pseudo-elemento del contenedor.

### Fase B — Paleta compartida para juegos

- Crear `engine/src/render/arcade-palette.ts` con los tokens de color.
- Los juegos importan colores de ahí en lugar de literales hex.
- No cambia `step()` ni determinismo (solo render).

### Fase C — Migración de render por juego

- Actualizar los `render()` de los 33 juegos a la nueva paleta y tipografía.
- Prioridad: Space Invaders, Flappy, Pong (validación).
- Cada juego: PR pequeño, test de determinismo sin cambios.

### Fase D — Cabinet en partidas

- Envolver `#screen` en un contenedor `.cabinet` con marquesina y HUD.
- Reutilizar el patrón de los HTML de referencia (HUD superior, botón de sonido,
  pantalla de inicio, game over).

### Fase E — Pulido

- Miniaturas con el nuevo look.
- Accesibilidad: contraste AA en los tres temas (ya verificado por e2e).

## 3. Reglas que no se rompen

- `step()` sigue puro: solo cambia render/CSS.
- Hash golden `2e062b88-168` no cambia.
- Tests de determinismo, dificultad, `observe()` y eventos de juice siguen verdes.
- No se añaden dependencias de runtime.

## 4. Alcance de este commit

Solo Fase A: tokens CSS + fuente + overlay. Las fases B-E quedan para iteraciones
posteriores y se documentan aquí para no perder el plan.

## 5. Estado final (2026-12-13)

- Fases A-E implementadas.
- Paleta compartida en `engine/src/core/palette.ts` (`ARCADE_PALETTE`, `ArcadeColor`), exportada en `engine/src/index.ts`.
- 33 juegos migrados a paleta y tipografía Press Start 2P.
- Rediseños profundos: Flappy Bird (cielo, nubes, ciudad, suelo, tuberías, pájaro), Space Invaders (sprites pixel-art por fila), Breakout (bisel, glow), Centipede, Galaga, Joust, Burger Time, Donkey Kong, Double Dragon, Columns, Puyo Puyo, Q*Bert, Frogger.
- Glow (shadowBlur) añadido a elementos clave en todos los 33 juegos.
- CSP actualizada para Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`); link con `crossorigin="anonymous"`.
- Overlay CRT y contenedor `.cabinet` envolviendo el canvas del HUB.
- `npm run build:hub` regenera `index.html` + `assets/` (limpiados los assets obsoletos).
- Verificación: typecheck limpio, 558 tests engine en verde, 20/20 server, e2e 26/26 (Firefox), hash golden `2e062b88-168` intacto.
- Versión: 0.3.1-beta.0.
