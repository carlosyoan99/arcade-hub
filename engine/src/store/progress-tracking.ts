/** Cableado concreto del backend de progreso: scores + achievements + contadores. */

import {
  createProgressTrackingService as createService,
  progressTrackingPlugin as createPlugin,
  type AchievementRule,
  type ProgressBackend,
  type ProgressTrackingService,
} from '../game/progress-tracking.js';
import type { EnginePlugin } from '../core/plugins.js';
import { EVENT_FANOUT_SERVICE } from '../render/event-fanout.js';
import { createAchievements } from './achievements.js';
import { createCounters } from './progress.js';
import { createScores, SCORE_MODES } from './scores.js';
import type { Store } from './storage.js';

function storeOption(store: unknown): { readonly store?: Store } {
  return store === undefined ? {} : { store: store as Store };
}

/** Backend único: reutiliza los módulos versionados, no reimplementa su lógica. */
export const PROGRESS_TRACKING_BACKEND: ProgressBackend = {
  eventServiceId: EVENT_FANOUT_SERVICE,
  scoreModes: SCORE_MODES,
  createScores(gameId, store) {
    return createScores({ gameId, ...storeOption(store) });
  },
  createAchievements(gameId, definitions, store) {
    return createAchievements({ gameId, definitions, ...storeOption(store) });
  },
  createCounters(gameId, store) {
    return createCounters({ gameId, ...storeOption(store) });
  },
};

export type ProgressTrackingOptions = {
  readonly gameId: string;
  readonly mode: import('../game/contract.js').GameMode;
  readonly store?: Store;
  readonly achievements?: readonly AchievementRule[];
};

export function createProgressTrackingService(
  options: ProgressTrackingOptions,
): ProgressTrackingService {
  return createService({
    gameId: options.gameId,
    mode: options.mode,
    backend: PROGRESS_TRACKING_BACKEND,
    ...(options.store === undefined ? {} : { store: options.store }),
    ...(options.achievements === undefined ? {} : { achievements: options.achievements }),
  });
}

/** API pública: observa el fanout de eventos y persiste fuera de `step()`. */
export function progressTrackingPlugin(options: ProgressTrackingOptions): EnginePlugin {
  return createPlugin({
    gameId: options.gameId,
    mode: options.mode,
    backend: PROGRESS_TRACKING_BACKEND,
    ...(options.store === undefined ? {} : { store: options.store }),
    ...(options.achievements === undefined ? {} : { achievements: options.achievements }),
  });
}
