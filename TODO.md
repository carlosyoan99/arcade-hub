# TODO — Arcade Engine

> Estado: **F0-F7 completados y validados**. Versión **`0.3.1-beta.0`**, ciclo de auditoría final; `rc` solo tras aprobar la auditoría. Hub legacy retirado el 26-nov-2026 (referencia histórica en `docs/`).

## Hecho

- **F0 Fundamentos:** bucle de paso fijo, clock, RNG sembrable, scheduler, eventos, snapshot/restore/hash, acciones nombradas, entrada virtual (puntero, `axis`), headless runner, plugins nativos, servicios de `math`, `grid`, `collision` y `pathfinding`.
- **F1 Presentación:** canvas2d/DPR/letterbox, cámara, sprites, partículas, fanout de eventos, synth/music/manager de audio, shell/HUD/help/settings, storage versionado, scores por modo y achievements.
- **F2 Primeros juegos:** Pong y Flappy Bird como validación del contrato.
- **F3 IA neuronal:** MLP, cerebros v1 con checksum, neuroevolución, agentes, sensores, brain-store, trainer headless con validación honesta, dificultad por checkpoints conectada a la UI (Fácil/Normal/Difícil).
- **F4 / F7 Migración:** los **32 juegos** del hub migrados, con `render`, curva de dificultad, patrones, eventos de juice, `observe()` y tests propios. Simplificaciones iniciales eliminadas; Pole Position corregido para poder clasificar.
- **Correcciones B1-B8** y bugs nuevos (Tempest `spawnTimer`, Dig Dug sin cota, hitboxes, timers en pausa/reinicio), con evidencia en `docs/Arcade Hub — investigación completa.md`.
- **Progresión y variedad:** curvas declarativas, DDA oculto acotado, selector de patrones con bolsa y veto; `ctx.progression.observe()` conectado.
- **F5 Online:** servidor `ws`, protocolo unificado en el workspace `protocol/`, lockstep con input delay, salas 2-4 jugadores y espectadores, detección de desync.
- **F6 Pulido:** HUB minimalista sin iframes con SEO, foco visible, `aria-live` y `prefers-reduced-motion`; render de los 32 juegos sin mutar estado; input real de teclado/gamepad/táctil; puntero virtual usado por Missile Command; selectors de dificultad.
- **Calidad:** grafo de imports automatizado, E2E real en Firefox (Playwright), 348 tests Vitest + 11 servidor + 2 protocolo, `tsc` limpio, builds de librería y HUB.
- **Retirada del legacy:** código viejo eliminado; ver `docs/plan-retirada-legacy.md` (rollback con `git revert`).
- **Documentación:** `docs/arquitectura.md`, DDT F0/F1/F2/F3/F5, investigación de dificultad, decisiones de skills, README/AGENTS/CLAUDE/CONTRIBUTING/TODO.
- **Estética arcade:** migración completa a Press Start 2P, cabinet, CRT, paleta compartida (`core/palette.ts`), glow en los 33 juegos, CSP para Google Fonts. Ver `docs/plan-estetica-arcade.md`.

**Validado:** golden hash `2e062b88-168`; 0 `<iframe>` en la raíz; 5/5 tests E2E (incluye relay de 600 ticks sin desync).

## Pendiente

1. Cerrar los hallazgos de la auditoría `0.3.1-beta.0` (`docs/auditoria/beta-03-*.md`) y solo entonces proponer `rc`.
2. Verificar el despliegue en GitHub Pages tras el push a `main` y promocionar `rc` → `1.0.0`.
2. Prueba manual de 10 minutos de Pong/Snake/Tetris online (la E2E cubre 600 ticks automatizados; falta la sesión humana).
