import { defineGame } from '../../game/contract.js';
import { handleLifecycle } from '../../game/lifecycle.js';
import { ARCADE_PALETTE } from '../../core/palette.js';

export const FLAPPY = {
  width: 480,
  height: 640,
  birdX: 120,
  birdRadius: 14,
  gravity: 1400,
  flapVelocity: -430,
  pipeWidth: 72,
  pipeGap: 170,
  pipeSpeed: 190,
  pipeIntervalTicks: 100,
  minGapY: 80,
} as const;

export interface FlappyPipe {
  x: number;
  gapY: number;
  gap: number;
  scored: boolean;
}

export interface FlappyState {
  birdY: number;
  birdVy: number;
  pipes: FlappyPipe[];
  score: number;
  paused: boolean;
  over: boolean;
  ticks: number;
  nextPipeAt: number;
}

function createInitialState(): FlappyState {
  return {
    birdY: FLAPPY.height / 2,
    birdVy: 0,
    pipes: [],
    score: 0,
    paused: false,
    over: false,
    ticks: 0,
    nextPipeAt: 40,
  };
}

export const flappyGame = defineGame<FlappyState>({
  id: 'flappy',
  meta: { title: 'Flappy Bird', players: [1], modes: ['solo', 'vsAI', 'demo'] },
  actions: ['flap', 'restart', 'pause'],
  progression: {
    id: 'flappy',
    levels: [
      { speed: 1, spawnInterval: 100, hazard: 0, label: 'Nivel 1' },
      { speed: 1.1, spawnInterval: 90, hazard: 0.1, label: 'Nivel 2' },
      { speed: 1.22, spawnInterval: 78, hazard: 0.2, label: 'Nivel 3' },
      { speed: 1.35, spawnInterval: 66, hazard: 0.35, label: 'Nivel 4' },
    ],
    pointsPerLevel: 5,
    dda: { enabled: true, window: 400, maxAdjust: 0.08 },
    patterns: ['high', 'center', 'low', 'zigzag'],
    avoidRepeat: 2,
  },

  init() {
    return createInitialState();
  },

  step(state, ctx) {
    const skip = handleLifecycle(state, ctx, state.score, () =>
      Object.assign(state, createInitialState()),
    );
    if (skip) return;
    const dt = ctx.clock.dt;
    const progress = ctx.progression.state;

    if (ctx.actions.consume('flap')) {
      state.birdVy = FLAPPY.flapVelocity;
      ctx.emit('flap', { y: state.birdY });
    }

    state.birdVy += FLAPPY.gravity * dt;
    state.birdY += state.birdVy * dt;

    if (state.ticks >= state.nextPipeAt) {
      const gap = FLAPPY.pipeGap * (1 - progress.hazard * 0.4);
      const maxGapY = FLAPPY.height - FLAPPY.minGapY - gap;
      const pattern = ctx.progression.nextPattern() ?? 'center';
      const last = state.pipes[state.pipes.length - 1];
      const zone =
        pattern === 'high'
          ? 0
          : pattern === 'low'
            ? 1
            : pattern === 'zigzag' && last !== undefined
              ? last.gapY > FLAPPY.height / 2
                ? 0
                : 1
              : ctx.rng.next();
      state.pipes.push({
        x: FLAPPY.width,
        gapY: FLAPPY.minGapY + zone * Math.max(1, maxGapY - FLAPPY.minGapY),
        gap,
        scored: false,
      });
      state.nextPipeAt = state.ticks + (progress.spawnInterval ?? FLAPPY.pipeIntervalTicks);
    }

    for (const pipe of state.pipes) {
      pipe.x -= FLAPPY.pipeSpeed * progress.speed * dt;
      if (
        !pipe.scored &&
        pipe.x + FLAPPY.pipeWidth < FLAPPY.birdX - FLAPPY.birdRadius
      ) {
        pipe.scored = true;
        state.score++;
        ctx.emit('score', { score: state.score });
      }
      const overlapsX =
        FLAPPY.birdX + FLAPPY.birdRadius > pipe.x &&
        FLAPPY.birdX - FLAPPY.birdRadius < pipe.x + FLAPPY.pipeWidth;
      const hitsPipe =
        state.birdY - FLAPPY.birdRadius < pipe.gapY ||
        state.birdY + FLAPPY.birdRadius > pipe.gapY + pipe.gap;
      if (overlapsX && hitsPipe) {
        state.over = true;
        ctx.emit('crash', { x: FLAPPY.birdX, y: state.birdY });
      }
    }
    state.pipes = state.pipes.filter((pipe) => pipe.x + FLAPPY.pipeWidth > -10);

    if (state.birdY + FLAPPY.birdRadius >= FLAPPY.height) {
      state.birdY = FLAPPY.height - FLAPPY.birdRadius;
      state.over = true;
      ctx.emit('crash', { x: FLAPPY.birdX, y: state.birdY });
    }
    if (state.birdY - FLAPPY.birdRadius <= 0) {
      state.birdY = FLAPPY.birdRadius;
      state.birdVy = 0;
    }
    state.ticks++;
  },

  observe(state) {
    const nextPipe = state.pipes.find((pipe) => pipe.x + FLAPPY.pipeWidth > FLAPPY.birdX);
    return new Float32Array([
      state.birdY / FLAPPY.height,
      state.birdVy / 800,
      nextPipe ? (nextPipe.x - FLAPPY.birdX) / FLAPPY.width : 1,
      nextPipe ? (nextPipe.gapY + FLAPPY.pipeGap / 2) / FLAPPY.height : 0.5,
      FLAPPY.pipeGap / FLAPPY.height,
    ]);
  },

  render(renderer, state) {
    const ctx = renderer as CanvasRenderingContext2D | null;
    if (!ctx || typeof ctx.clearRect !== 'function') return;
    const W = FLAPPY.width;
    const H = FLAPPY.height;
    const groundH = 90;
    const playableH = H - groundH;
    ctx.clearRect(0, 0, W, H);

    // --- Cielo con degradado ---
    const skyGrad = typeof ctx.createLinearGradient === 'function' ? ctx.createLinearGradient(0, 0, 0, playableH) : null;
    if (skyGrad && typeof skyGrad.addColorStop === 'function') {
      skyGrad.addColorStop(0, '#0284c7');
      skyGrad.addColorStop(0.6, '#38bdf8');
      skyGrad.addColorStop(1, '#bae6fd');
      ctx.fillStyle = skyGrad as unknown as string;
    } else {
      ctx.fillStyle = ARCADE_PALETTE.sky;
    }
    ctx.fillRect(0, 0, W, playableH);

    // --- Nubes deterministas (parallax lento) ---
    const cloudSpeed = 0.3;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = 0; i < 5; i++) {
      const cx = ((i * 137 + state.ticks * cloudSpeed) % (W + 120)) - 60;
      const cy = 40 + (i * 47) % 120;
      const sc = 0.6 + (i % 3) * 0.2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.arc(22, -6, 28, 0, Math.PI * 2);
      ctx.arc(46, 0, 22, 0, Math.PI * 2);
      ctx.arc(22, 10, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // --- Silueta de ciudad (parallax) ---
    const cityOffset = (state.ticks * 0.2) % 240;
    ctx.fillStyle = '#7dd3fc';
    for (let x = -cityOffset; x < W + 240; x += 240) {
      ctx.fillRect(x + 10, playableH - 75, 45, 75);
      ctx.fillRect(x + 65, playableH - 105, 55, 105);
      ctx.fillRect(x + 130, playableH - 60, 50, 60);
      ctx.fillRect(x + 190, playableH - 85, 40, 85);
    }
    // Arbustos verdes sobre el horizonte.
    ctx.fillStyle = '#4ade80';
    for (let x = 0; x < W + 60; x += 50) {
      ctx.beginPath();
      ctx.arc(x, playableH, 26, Math.PI, 0);
      ctx.fill();
    }

    // --- Tuberias con gradiente cilindrico ---
    for (const pipe of state.pipes) {
      const capH = 26;
      const capOver = 5;
      const bottomY = pipe.gapY + pipe.gap;
      const bottomH = H - groundH - bottomY;
      const drawPipe = (x: number, y: number, w: number, h: number, isTop: boolean): void => {
        if (h <= 0) return;
        const grad = typeof ctx.createLinearGradient === 'function' ? ctx.createLinearGradient(x, 0, x + w, 0) : null;
        if (grad && typeof grad.addColorStop === 'function') {
          grad.addColorStop(0, '#16a34a');
          grad.addColorStop(0.25, '#4ade80');
          grad.addColorStop(0.55, '#22c55e');
          grad.addColorStop(1, '#14532d');
          ctx.fillStyle = grad as unknown as string;
        } else {
          ctx.fillStyle = ARCADE_PALETTE.primary;
        }
        ctx.fillRect(x, y, w, h);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#052e16';
        ctx.strokeRect(x, y, w, h);
        // Capuchon.
        const capY = isTop ? y + h - capH : y;
        if (grad && typeof grad.addColorStop === 'function') {
          ctx.fillStyle = grad as unknown as string;
        }
        ctx.fillRect(x - capOver, capY, w + capOver * 2, capH);
        ctx.strokeRect(x - capOver, capY, w + capOver * 2, capH);
        // Brillo especular.
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(x + 8, y, 6, h);
      };
      drawPipe(pipe.x, 0, FLAPPY.pipeWidth, pipe.gapY, true);
      drawPipe(pipe.x, bottomY, FLAPPY.pipeWidth, bottomH, false);
    }

    // --- Suelo ---
    ctx.fillStyle = '#ded895';
    ctx.fillRect(0, playableH, W, groundH);
    // Franja de cesped.
    const grassH = 20;
    ctx.fillStyle = '#65a30d';
    ctx.fillRect(0, playableH, W, grassH);
    // Franjas diagonales animadas.
    const groundOff = Math.floor(state.ticks * 1.2) % 32;
    ctx.fillStyle = '#84cc16';
    for (let x = -groundOff - 32; x < W + 32; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, playableH + grassH);
      ctx.lineTo(x + 16, playableH + grassH);
      ctx.lineTo(x + 26, playableH);
      ctx.lineTo(x + 10, playableH);
      ctx.closePath();
      ctx.fill();
    }
    // Bordes.
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#365314';
    ctx.beginPath();
    ctx.moveTo(0, playableH);
    ctx.lineTo(W, playableH);
    ctx.moveTo(0, playableH + grassH);
    ctx.lineTo(W, playableH + grassH);
    ctx.stroke();

    // --- Pajaro detallado ---
    const r = FLAPPY.birdRadius;
    const bx = FLAPPY.birdX;
    const by = state.birdY;
    // Rotacion basada en velocidad.
    const rot = state.birdVy < 0 ? -0.42 : Math.min(Math.PI / 2.2, (state.birdVy / 800) * (Math.PI / 2));
    const wingFlap = Math.sin(state.ticks * 0.45) * 0.6;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(rot);
    // Cuerpo.
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.15, r * 0.95, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#000';
    ctx.stroke();
    // Barriga.
    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    ctx.ellipse(-2, r * 0.45, r * 0.85, r * 0.4, 0, 0, Math.PI);
    ctx.fill();
    // Ojo.
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(r * 0.45, -r * 0.25, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.stroke();
    // Pupila.
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(r * 0.6, -r * 0.25, r * 0.16, 0, Math.PI * 2);
    ctx.fill();
    // Brillo.
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(r * 0.55, -r * 0.32, r * 0.06, 0, Math.PI * 2);
    ctx.fill();
    // Pico.
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.moveTo(r * 0.8, -r * 0.05);
    ctx.lineTo(r * 1.55, r * 0.15);
    ctx.lineTo(r * 0.8, r * 0.38);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(r * 0.85, r * 0.17);
    ctx.lineTo(r * 1.45, r * 0.17);
    ctx.stroke();
    // Ala animada.
    ctx.save();
    ctx.translate(-r * 0.2, r * 0.1);
    ctx.rotate(wingFlap);
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.ellipse(-2, 0, r * 0.6, r * 0.38, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.restore();

    // --- Puntuacion ---
    ctx.font = '24px "Press Start 2P", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.shadowColor = '#000000';
    ctx.shadowBlur = 0;
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#000000';
    ctx.strokeText(String(state.score), W / 2, 44);
    ctx.fillText(String(state.score), W / 2, 44);
    ctx.textAlign = 'left';
  },

  rules: {
    isOver: (state) => state.over,
    winner: (state) => (state.over ? 0 : null),
    score: (state) => state.score,
    fitness: (state) => state.score + (state.over ? 0 : state.ticks / 600),
  },
});
