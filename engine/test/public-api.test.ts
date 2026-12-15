import { describe, expect, it } from 'vitest';
import {
  ARCADE_RULESET,
  createCheckpoints,
  createEconomy,
  createEntityRegistry,
  createLevelGraph,
  createMissionBoard,
  createNoopRemoteSync,
  createReplayDocument,
  createRunConfig,
  createSaveSlots,
  createSpatialHash,
  createWorld,
  DEFAULT_RUN_CONFIG,
  isRunConfig,
  REPLAY_FORMAT,
  RUN_CONFIG_VERSION,
  SAVE_SLOT_FORMAT,
  WORLD_SERVICE,
  worldPlugin,
} from '../src/index.js';

describe('barrel público', () => {
  it('expone los servicios de mundo y entidades', () => {
    expect(typeof createWorld).toBe('function');
    expect(typeof worldPlugin).toBe('function');
    expect(typeof createEntityRegistry).toBe('function');
    expect(typeof createSpatialHash).toBe('function');
    expect(WORLD_SERVICE).toBe('world');
    expect(createWorld().entities.revision).toBe(0);
  });

  it('expone checkpoints y replay versionado', () => {
    expect(typeof createCheckpoints).toBe('function');
    expect(REPLAY_FORMAT).toBe('arcade-replay');
    expect(typeof createReplayDocument).toBe('function');
  });

  it('expone persistencia y sync remota sin red', () => {
    expect(SAVE_SLOT_FORMAT).toBe('arcade-save-slot');
    expect(typeof createSaveSlots).toBe('function');
    const sync = createNoopRemoteSync();
    expect(typeof sync.signIn).toBe('function');
    expect(typeof sync.push).toBe('function');
    expect(typeof sync.resolveConflict).toBe('function');
  });

  it('expone contenido, economía y run config', () => {
    const graph = createLevelGraph({
      entry: 'a',
      levels: [
        { id: 'a' },
        { id: 'b', requires: ['a'] },
      ],
    });
    expect(graph.order()).toEqual(['a', 'b']);
    expect(typeof createMissionBoard).toBe('function');
    expect(typeof createEconomy).toBe('function');

    const run = createRunConfig({ mode: 'campaign', levelId: 'a', ruleset: ARCADE_RULESET });
    expect(run.version).toBe(RUN_CONFIG_VERSION);
    expect(run.ruleset).toBe(ARCADE_RULESET);
    expect(isRunConfig(run)).toBe(true);
    expect(isRunConfig(DEFAULT_RUN_CONFIG)).toBe(true);
  });
});
