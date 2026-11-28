/**
 * Orquestación pura eventos → progreso. Vive en la capa `game`, por lo que no
 * importa persistencia ni presentación: el backend concreto se inyecta desde
 * `store/progress-tracking.ts`. Así `step()` sigue sin tocar localStorage.
 */

import type { GameEvent } from '../core/types.js';
import type { EnginePlugin, PluginAPI } from '../core/plugins.js';
import type { GameMode } from './contract.js';

export const PROGRESS_TRACKING_SERVICE = 'game.progressTracking';
export const PROGRESS_TRACKING_PLUGIN_ID = 'game.progressTracking';

export type ProgressOwner = 'human' | 'ai';

/** Logro declarativo: se desbloquea cuando el event stream satisface la regla. */
export interface AchievementRule {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  /** Tipo de evento del motor que satisface la regla. */
  readonly event?: string;
  /** Nº de eventos coincidentes requeridos (por defecto 1). */
  readonly count?: number;
  /** Campo numérico del payload a comparar (p. ej. 'score'). */
  readonly field?: string;
  /** Valor mínimo de `field` (requiere `field`). */
  readonly min?: number;
}

/** Interfaces mínimas del backend; las implementan store/scores.ts y compañía. */
export interface ScoreBoard {
  best(): Readonly<Partial<Record<GameMode, number>>>;
  submit(mode: GameMode, score: number, options?: { readonly owner?: ProgressOwner }): boolean;
  reset(mode?: GameMode): void;
}

export interface AchievementBoard {
  list(): readonly string[];
  unlock(id: string, options?: { readonly owner?: ProgressOwner }): boolean;
  reset(): void;
}

export interface CounterBoard {
  all(): Readonly<Record<string, number>>;
  bump(name: string, amount?: number): number;
  replace(table: Record<string, number>): void;
}

export interface ProgressBackend {
  /** Id del servicio de fanout de eventos (inyectado, sin importar `render`). */
  readonly eventServiceId: string;
  /** Modos válidos, inyectados desde `store/scores.ts` (fuente única). */
  readonly scoreModes: readonly GameMode[];
  createScores(gameId: string, store?: unknown): ScoreBoard;
  createAchievements(
    gameId: string,
    definitions: readonly AchievementRule[],
    store?: unknown,
  ): AchievementBoard;
  createCounters(gameId: string, store?: unknown): CounterBoard;
}

export interface ProgressTrackingOptions {
  readonly gameId: string;
  readonly mode: GameMode;
  readonly store?: unknown;
  readonly achievements?: readonly AchievementRule[];
  readonly backend: ProgressBackend;
}

export interface ProgressTrackingSnapshot {
  readonly scores: Readonly<Partial<Record<GameMode, number>>>;
  readonly achievements: readonly string[];
  readonly counters: Readonly<Record<string, number>>;
  /** Nº de eventos observados; sustituye al reloj real en el estado. */
  readonly observed: number;
}

export interface ProgressSummary {
  readonly gameId: string;
  readonly mode: GameMode;
  readonly best: number;
  readonly scores: Readonly<Partial<Record<GameMode, number>>>;
  readonly achievements: readonly string[];
  readonly unlockedCount: number;
  readonly totalCount: number;
  readonly observed: number;
}

export interface ProgressTrackingService {
  readonly gameId: string;
  readonly mode: GameMode;
  /** Consume un lote de eventos ya drenados por el fanout. */
  observe(events: readonly GameEvent[]): void;
  submitScore(score: number, owner?: ProgressOwner): boolean;
  unlock(id: string, owner?: ProgressOwner): boolean;
  snapshot(): ProgressTrackingSnapshot;
  restore(snapshot: ProgressTrackingSnapshot): void;
  /** Vista inmutable y determinista para la UI. */
  summary(): ProgressSummary;
}

const SCORE_EVENTS = new Set(['score', 'gameOver', 'win']);

function ownerOf(payload: unknown): ProgressOwner {
  if (typeof payload !== 'object' || payload === null) return 'human';
  const candidate = payload as { owner?: unknown; ai?: unknown; source?: unknown };
  return candidate.owner === 'ai' || candidate.ai === true || candidate.source === 'ai'
    ? 'ai'
    : 'human';
}

function numericField(payload: unknown, field: string): number | null {
  if (typeof payload === 'number') return Number.isFinite(payload) ? payload : null;
  if (typeof payload !== 'object' || payload === null) return null;
  const value = (payload as Record<string, unknown>)[field];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function scoreOf(payload: unknown): number | null {
  const value = numericField(payload, 'score');
  return value !== null && value >= 0 ? value : null;
}

export function createProgressTrackingService(
  options: ProgressTrackingOptions,
): ProgressTrackingService {
  if (!options.gameId) {
    throw new RangeError('createProgressTrackingService: gameId es obligatorio');
  }
  const backend = options.backend;
  const rules = options.achievements ?? [];
  const scores = backend.createScores(options.gameId, options.store);
  const achievements = backend.createAchievements(options.gameId, rules, options.store);
  const counters = backend.createCounters(options.gameId, options.store);

  const known = new Set(rules.map((rule) => rule.id));
  const valueKeys = new Set<string>();
  for (const rule of rules) {
    if (rule.event && rule.field) valueKeys.add(`${rule.event}:${rule.field}`);
  }

  let scoreCache: Partial<Record<GameMode, number>> = { ...scores.best() };
  let unlockedCache: string[] = [...achievements.list()];
  let counterCache: Record<string, number> = { ...counters.all() };
  let observed = 0;

  function countKey(type: string): string {
    return `event:${type}`;
  }

  function valueKey(type: string, field: string): string {
    return `value:${type}:${field}`;
  }

  function bump(key: string, amount: number): void {
    const next = counters.bump(key, amount);
    counterCache = { ...counterCache, [key]: next };
  }

  function submitScore(score: number, owner: ProgressOwner = 'human'): boolean {
    if (!scores.submit(options.mode, score, { owner })) return false;
    scoreCache = { ...scoreCache, [options.mode]: score };
    return true;
  }

  function unlock(id: string, owner: ProgressOwner = 'human'): boolean {
    if (!achievements.unlock(id, { owner })) return false;
    unlockedCache = [...unlockedCache, id];
    return true;
  }

  function satisfied(rule: AchievementRule): boolean {
    if (!rule.event) return false;
    if ((counterCache[countKey(rule.event)] ?? 0) < (rule.count ?? 1)) return false;
    if (rule.field !== undefined && rule.min !== undefined) {
      if ((counterCache[valueKey(rule.event, rule.field)] ?? 0) < rule.min) return false;
    }
    return true;
  }

  function observe(events: readonly GameEvent[]): void {
    for (const event of events) {
      observed += 1;
      const owner = ownerOf(event.payload);
      // La IA nunca escribe récords ni logros humanos, ni alimenta contadores.
      if (owner === 'ai') continue;

      bump(countKey(event.type), 1);
      for (const key of valueKeys) {
        const separator = key.indexOf(':');
        const type = key.slice(0, separator);
        const field = key.slice(separator + 1);
        if (type !== event.type) continue;
        const value = numericField(event.payload, field);
        if (value === null) continue;
        const keyValue = valueKey(type, field);
        const current = counterCache[keyValue] ?? 0;
        if (value > current) bump(keyValue, value - current);
      }

      if (SCORE_EVENTS.has(event.type)) {
        const score = scoreOf(event.payload);
        if (score !== null) submitScore(score, owner);
      }

      for (const rule of rules) {
        if (satisfied(rule)) unlock(rule.id, owner);
      }
    }
  }

  return {
    gameId: options.gameId,
    mode: options.mode,
    observe,
    submitScore,
    unlock,
    snapshot(): ProgressTrackingSnapshot {
      return {
        scores: { ...scoreCache },
        achievements: [...unlockedCache],
        counters: { ...counterCache },
        observed,
      };
    },
    restore(snapshot: ProgressTrackingSnapshot): void {
      const nextScores: Partial<Record<GameMode, number>> = {};
      for (const mode of backend.scoreModes) {
        const value = snapshot.scores[mode];
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          nextScores[mode] = value;
        }
      }

      const seen = new Set<string>();
      const nextAchievements: string[] = [];
      for (const id of snapshot.achievements) {
        if (typeof id !== 'string' || !known.has(id) || seen.has(id)) continue;
        seen.add(id);
        nextAchievements.push(id);
      }

      const nextCounters: Record<string, number> = {};
      for (const [key, value] of Object.entries(snapshot.counters)) {
        if (key.length > 0 && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          nextCounters[key] = value;
        }
      }

      scores.reset();
      for (const mode of backend.scoreModes) {
        const value = nextScores[mode];
        if (value !== undefined) scores.submit(mode, value);
      }
      achievements.reset();
      for (const id of nextAchievements) achievements.unlock(id);
      counters.replace(nextCounters);

      scoreCache = nextScores;
      unlockedCache = nextAchievements;
      counterCache = nextCounters;
      observed =
        Number.isSafeInteger(snapshot.observed) && snapshot.observed >= 0 ? snapshot.observed : 0;
    },
    summary(): ProgressSummary {
      const allScores: Partial<Record<GameMode, number>> = {};
      for (const mode of backend.scoreModes) {
        const value = scoreCache[mode];
        if (value !== undefined && value > 0) allScores[mode] = value;
      }
      const unlocked = rules
        .filter((rule) => unlockedCache.includes(rule.id))
        .map((rule) => rule.id);

      return {
        gameId: options.gameId,
        mode: options.mode,
        best: scoreCache[options.mode] ?? 0,
        scores: allScores,
        achievements: unlocked,
        unlockedCount: unlocked.length,
        totalCount: rules.length,
        observed,
      };
    },
  };
}

/** Plugin primitivo: recibe el backend inyectado; la API pública lo suministra store/. */
export function progressTrackingPlugin(options: ProgressTrackingOptions): EnginePlugin {
  let unsubscribe: (() => void) | null = null;

  return {
    id: PROGRESS_TRACKING_PLUGIN_ID,
    version: '1.0.0',
    requires: [options.backend.eventServiceId],
    install(api: PluginAPI): void {
      const service = createProgressTrackingService(options);
      api.services.provide(PROGRESS_TRACKING_SERVICE, service);
      const fanout = api.services.get<{ subscribe(listener: (events: readonly GameEvent[]) => void): () => void }>(
        options.backend.eventServiceId,
      );
      unsubscribe = fanout.subscribe((events) => service.observe(events));
    },
    dispose(): void {
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
