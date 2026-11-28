/**
 * Juice centralizado (F1): shake, hit-stop, squash y flash como capa de render.
 * El estado de simulación nunca se toca: `step()` no se pausa y no se consume
 * el RNG del juego. Todo es función de eventos + dt + tick, sin reloj real.
 */

import type { GameEvent } from '../core/types.js';
import type { EnginePlugin, PluginAPI } from '../core/plugins.js';
import { EVENT_FANOUT_SERVICE, type EventFanout } from './event-fanout.js';

export const GAME_FEEL_SERVICE = 'presentation.gameFeel';
export const GAME_FEEL_PLUGIN_ID = 'presentation.gameFeel';

const MAX_HITSTOP_TICKS = 12;
const DEFAULT_DECAY = 1.2;
const DEFAULT_MAX_OFFSET = 12;
const DEFAULT_MAX_ROLL = 0.1;
const SHAKE_FREQUENCY = 30;
const FLASH_DECAY = 8;
const SQUASH_DECAY = 4;

export interface FeelPreset {
  /** Trauma añadido (0..1). El shake se calcula como trauma². */
  readonly trauma: number;
  /** Ticks de simulación de hit-stop contados en la capa de render. */
  readonly hitStopTicks: number;
  /** Alfa inicial del flash (0..1). */
  readonly flash: number;
  /** Amplitud inicial del squash (0..1). */
  readonly squash: number;
  readonly color: string;
}

const SMALL: FeelPreset = { trauma: 0.12, hitStopTicks: 0, flash: 0.06, squash: 0.12, color: '#fff' };
const MEDIUM: FeelPreset = { trauma: 0.35, hitStopTicks: 2, flash: 0.18, squash: 0.25, color: '#ffe9a8' };
const LARGE: FeelPreset = { trauma: 0.7, hitStopTicks: 5, flash: 0.35, squash: 0.38, color: '#fff1c4' };
const BOSS: FeelPreset = { trauma: 0.95, hitStopTicks: 8, flash: 0.5, squash: 0.45, color: '#ff8a5c' };

/** Presets por tipo de evento (importancia tier), extensibles por el host. */
export const GAME_FEEL_PRESETS: Readonly<Record<string, FeelPreset>> = {
  hit: MEDIUM,
  paddleHit: SMALL,
  wallHit: SMALL,
  shoot: SMALL,
  explode: LARGE,
  crash: LARGE,
  dig: SMALL,
  card: MEDIUM,
  turbo: MEDIUM,
  boss: BOSS,
  gameOver: BOSS,
  gameover: BOSS,
  win: MEDIUM,
  victory: MEDIUM,
  deliver: MEDIUM,
  coin: SMALL,
  score: SMALL,
  levelUp: MEDIUM,
  powerUp: MEDIUM,
  chain: SMALL,
  spawn: SMALL,
  flap: SMALL,
  jump: SMALL,
  serve: SMALL,
};

export interface GameFeelOptions {
  /** undefined = detectar `(prefers-reduced-motion: reduce)` al crear. */
  readonly reducedMotion?: boolean;
  readonly decay?: number;
  readonly maxOffset?: number;
  readonly maxRoll?: number;
  readonly presets?: Readonly<Record<string, FeelPreset>>;
}

export interface GameFeelFrameContext {
  /** Tick lógico actual; se usa para derivar ticks transcurridos. */
  readonly tick?: number;
  /** Ticks transcurridos; tiene prioridad sobre la diferencia de `tick`. */
  readonly ticks?: number;
  /** Tamaño lógico de la vista (flash a pantalla completa y origen por defecto). */
  readonly width?: number;
  readonly height?: number;
}

export interface ShakeOffset {
  readonly x: number;
  readonly y: number;
  readonly roll: number;
  /** trauma² atenuado; 0 cuando no hay shake. */
  readonly magnitude: number;
}

export interface SquashState {
  readonly x: number;
  readonly y: number;
  readonly amount: number;
  readonly originX: number;
  readonly originY: number;
  readonly active: boolean;
}

/** Estado serializable del juice. No incluye ni reloj real ni referencias. */
export interface GameFeelState {
  readonly trauma: number;
  readonly phase: number;
  readonly hitStopTicks: number;
  readonly lastTick: number;
  readonly flash: number;
  readonly flashColor: string;
  readonly squash: number;
  readonly originX: number;
  readonly originY: number;
  readonly viewWidth: number;
  readonly viewHeight: number;
}

export interface GameFeel {
  readonly reducedMotion: boolean;
  readonly trauma: number;
  readonly hitStopTicks: number;
  readonly frozen: boolean;
  readonly flash: number;
  readonly shake: ShakeOffset;
  readonly squash: SquashState;
  /** Distribuye eventos del fanout en canales de juice. Devuelve cuántos aplicó. */
  feed(events: readonly GameEvent[]): number;
  /** Avanza el juice en render: `dt` en segundos, ticks según `ctx`. */
  frame(dt: number, ctx?: GameFeelFrameContext): GameFeelState;
  /** Aplica shake + squash al canvas 2D. El llamador debe hacer `restore()`. */
  apply(ctx: CanvasRenderingContext2D): void;
  /** Dibuja el flash a pantalla completa (llamar tras el scene/renderer.end()). */
  drawOverlay(ctx: CanvasRenderingContext2D): void;
  clear(): void;
  snapshot(): GameFeelState;
  restore(state: GameFeelState): void;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function positionOf(payload: unknown): { x: number; y: number } | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const candidate = payload as { x?: unknown; y?: unknown };
  if (
    typeof candidate.x !== 'number' ||
    typeof candidate.y !== 'number' ||
    !Number.isFinite(candidate.x) ||
    !Number.isFinite(candidate.y)
  ) {
    return null;
  }
  return { x: candidate.x, y: candidate.y };
}

/** Consulta la preferencia del host; en Node (sin matchMedia) devuelve false. */
export function detectReducedMotion(): boolean {
  const host = globalThis as {
    matchMedia?: (query: string) => { readonly matches?: boolean } | null;
  };
  try {
    return host.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  } catch {
    return false;
  }
}

interface MutableGameFeelState {
  trauma: number;
  phase: number;
  hitStopTicks: number;
  lastTick: number;
  flash: number;
  flashColor: string;
  squash: number;
  originX: number;
  originY: number;
  viewWidth: number;
  viewHeight: number;
}

function initialState(): MutableGameFeelState {
  return {
    trauma: 0,
    phase: 0,
    hitStopTicks: 0,
    lastTick: 0,
    flash: 0,
    flashColor: '#fff',
    squash: 0,
    originX: 0,
    originY: 0,
    viewWidth: 0,
    viewHeight: 0,
  };
}

export function createGameFeel(options: GameFeelOptions = {}): GameFeel {
  const reducedMotion = options.reducedMotion ?? detectReducedMotion();
  const decay = Math.max(0, finite(options.decay, DEFAULT_DECAY));
  const maxOffset = Math.max(0, finite(options.maxOffset, DEFAULT_MAX_OFFSET));
  const maxRoll = Math.max(0, finite(options.maxRoll, DEFAULT_MAX_ROLL));
  const presets = options.presets ?? GAME_FEEL_PRESETS;
  const shakeFactor = reducedMotion ? 0.15 : 1;
  const flashFactor = reducedMotion ? 0.4 : 1;
  const squashFactor = reducedMotion ? 0.35 : 1;
  const hitStopFactor = reducedMotion ? 0 : 1;

  let state: MutableGameFeelState = initialState();

  function shakeNow(): ShakeOffset {
    const magnitude = clamp01(state.trauma) ** 2 * shakeFactor;
    return {
      x: maxOffset * magnitude * Math.sin(state.phase * 1.7),
      y: maxOffset * magnitude * Math.sin(state.phase * 2.3),
      roll: maxRoll * magnitude * Math.sin(state.phase * 1.1),
      magnitude,
    };
  }

  function squashNow(): SquashState {
    const amount = clamp01(state.squash) * squashFactor;
    return {
      x: 1 + amount,
      y: 1 - amount,
      amount,
      originX: state.originX,
      originY: state.originY,
      active: amount > 0,
    };
  }

  return {
    get reducedMotion(): boolean {
      return reducedMotion;
    },
    get trauma(): number {
      return state.trauma;
    },
    get hitStopTicks(): number {
      return state.hitStopTicks;
    },
    get frozen(): boolean {
      return state.hitStopTicks > 0;
    },
    get flash(): number {
      return state.flash;
    },
    get shake(): ShakeOffset {
      return shakeNow();
    },
    get squash(): SquashState {
      return squashNow();
    },
    feed(events: readonly GameEvent[]): number {
      let applied = 0;
      for (const event of events) {
        const preset = presets[event.type];
        if (!preset) continue;
        applied++;
        state.trauma = clamp01(state.trauma + Math.max(0, finite(preset.trauma, 0)));
        state.hitStopTicks = Math.min(
          MAX_HITSTOP_TICKS,
          state.hitStopTicks +
            Math.max(0, Math.round(finite(preset.hitStopTicks, 0) * hitStopFactor)),
        );
        state.flash = Math.max(state.flash, clamp01(finite(preset.flash, 0) * flashFactor));
        state.squash = Math.max(state.squash, clamp01(finite(preset.squash, 0) * squashFactor));
        state.flashColor = preset.color;
        const position = positionOf(event.payload);
        state.originX = position?.x ?? state.viewWidth / 2;
        state.originY = position?.y ?? state.viewHeight / 2;
      }
      return applied;
    },
    frame(dt: number, ctx: GameFeelFrameContext = {}): GameFeelState {
      const elapsed = Math.max(0, finite(dt, 0));
      if (ctx.width !== undefined && Number.isFinite(ctx.width) && ctx.width > 0) {
        state.viewWidth = ctx.width;
      }
      if (ctx.height !== undefined && Number.isFinite(ctx.height) && ctx.height > 0) {
        state.viewHeight = ctx.height;
      }

      let ticks: number;
      if (ctx.tick !== undefined && Number.isFinite(ctx.tick)) {
        // El tick es autoritativo: se registra aunque `ticks` venga explícito.
        ticks =
          ctx.ticks !== undefined
            ? Math.max(0, Math.floor(finite(ctx.ticks, 0)))
            : Math.max(0, Math.floor(ctx.tick - state.lastTick));
        state.lastTick = ctx.tick;
      } else if (ctx.ticks !== undefined) {
        ticks = Math.max(0, Math.floor(finite(ctx.ticks, 0)));
      } else {
        ticks = 1;
      }

      if (state.hitStopTicks > 0) {
        state.hitStopTicks = Math.max(0, state.hitStopTicks - ticks);
      }
      state.phase += elapsed * SHAKE_FREQUENCY;
      state.trauma = Math.max(0, state.trauma - decay * elapsed);
      state.flash = Math.max(0, state.flash - FLASH_DECAY * elapsed);
      state.squash = Math.max(0, state.squash - SQUASH_DECAY * elapsed);
      return { ...state };
    },
    apply(ctx: CanvasRenderingContext2D): void {
      const shake = shakeNow();
      const squash = squashNow();
      if (shake.magnitude === 0 && !squash.active) return;
      ctx.save();
      if (shake.x !== 0 || shake.y !== 0) ctx.translate(shake.x, shake.y);
      if (shake.roll !== 0) ctx.rotate(shake.roll);
      if (squash.active) {
        ctx.translate(squash.originX, squash.originY);
        ctx.scale(squash.x, squash.y);
        ctx.translate(-squash.originX, -squash.originY);
      }
    },
    drawOverlay(ctx: CanvasRenderingContext2D): void {
      const alpha = clamp01(state.flash);
      if (alpha <= 0) return;
      const width = state.viewWidth > 0 ? state.viewWidth : (ctx.canvas?.width ?? 0);
      const height = state.viewHeight > 0 ? state.viewHeight : (ctx.canvas?.height ?? 0);
      if (!(width > 0) || !(height > 0)) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = state.flashColor;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    },
    clear(): void {
      state = initialState();
    },
    snapshot(): GameFeelState {
      return { ...state };
    },
    restore(next: GameFeelState): void {
      const safe = next ?? initialState();
      state = {
        trauma: clamp01(finite(safe.trauma, 0)),
        phase: finite(safe.phase, 0),
        hitStopTicks: Math.min(
          MAX_HITSTOP_TICKS,
          Math.max(0, Math.floor(finite(safe.hitStopTicks, 0))),
        ),
        lastTick: Math.max(0, Math.floor(finite(safe.lastTick, 0))),
        flash: clamp01(finite(safe.flash, 0)),
        flashColor: typeof safe.flashColor === 'string' ? safe.flashColor : '#fff',
        squash: clamp01(finite(safe.squash, 0)),
        originX: finite(safe.originX, 0),
        originY: finite(safe.originY, 0),
        viewWidth: Math.max(0, finite(safe.viewWidth, 0)),
        viewHeight: Math.max(0, finite(safe.viewHeight, 0)),
      };
    },
  };
}

export interface GameFeelPluginOptions {
  readonly feel?: GameFeel;
  readonly options?: GameFeelOptions;
  readonly reducedMotion?: boolean;
}

/** Plugin: una sola suscripción al fanout, sin drenar la cola dos veces. */
export interface GameFeelPlugin extends EnginePlugin {
  readonly feel: GameFeel;
  snapshot(): GameFeelState;
  restore(state: GameFeelState): void;
}

export function gameFeelPlugin(options: GameFeelPluginOptions = {}): GameFeelPlugin {
  const reducedMotion = options.reducedMotion ?? options.options?.reducedMotion;
  const feel =
    options.feel ??
    createGameFeel({
      ...(options.options ?? {}),
      ...(reducedMotion !== undefined ? { reducedMotion } : {}),
    });
  let unsubscribe: (() => void) | undefined;

  return {
    id: GAME_FEEL_PLUGIN_ID,
    version: '1.0.0',
    requires: [EVENT_FANOUT_SERVICE],
    install(api: PluginAPI): void {
      const fanout = api.services.get<EventFanout>(EVENT_FANOUT_SERVICE);
      unsubscribe = fanout.subscribe((events) => {
        feel.feed(events);
      });
      api.services.provide(GAME_FEEL_SERVICE, feel);
    },
    dispose(): void {
      unsubscribe?.();
      unsubscribe = undefined;
      feel.clear();
    },
    get feel(): GameFeel {
      return feel;
    },
    snapshot(): GameFeelState {
      return feel.snapshot();
    },
    restore(state: GameFeelState): void {
      feel.restore(state);
    },
  };
}
