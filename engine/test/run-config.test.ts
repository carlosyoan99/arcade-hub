import { describe, expect, it } from 'vitest';
import { createSimulation } from '../src/core/simulation.js';
import { gameSimulationOptions } from '../src/game/adapter.js';
import { GAME_MODES, defineGame, isGameMode, type GameDefinition } from '../src/game/contract.js';
import {
  DEFAULT_RUN_CONFIG,
  createRunConfig,
  isRunConfig,
  runConfigDigest,
  RUN_CONFIG_VERSION,
} from '../src/game/run-config.js';

interface State {
  ticks: number;
  mode: string;
}

function makeGame(overrides: Partial<GameDefinition<State>> = {}): GameDefinition<State> {
  return defineGame<State>({
    id: 'campaign-demo',
    meta: {
      title: 'Demo',
      players: [1],
      modes: ['solo', 'campaign', 'season', 'roadtrip'],
    },
    actions: ['move'],
    ...overrides,
    init: () => ({ ticks: 0, mode: 'none' }),
    step: (state) => {
      state.ticks += 1;
    },
    rules: {
      isOver: () => false,
      winner: () => 0,
      score: (state) => state.ticks,
      fitness: (state) => state.ticks,
    },
  });
}

describe('modos y runConfig', () => {
  it('los nuevos modos conviven con los arcade', () => {
    expect(GAME_MODES).toEqual(
      expect.arrayContaining(['solo', 'local', 'vsAI', 'online', 'demo', 'campaign', 'season', 'roadtrip']),
    );
    expect(isGameMode('campaign')).toBe(true);
    expect(isGameMode('roadtrip')).toBe(true);
    expect(isGameMode('arcade')).toBe(false);
  });

  it('crea runs validadas, inmutables y con digest estable', () => {
    const campaign = createRunConfig({
      mode: 'campaign',
      ruleset: 'tetris-campaign-v1',
      levelId: 'salon-03',
      params: { b: 2, a: 1 },
    });
    expect(campaign).toEqual({
      version: RUN_CONFIG_VERSION,
      mode: 'campaign',
      ruleset: 'tetris-campaign-v1',
      levelId: 'salon-03',
      params: { a: 1, b: 2 },
    });
    expect(Object.isFrozen(campaign)).toBe(true);
    expect(Object.isFrozen(campaign.params)).toBe(true);
    expect(isRunConfig(campaign)).toBe(true);

    const reordered = createRunConfig({
      mode: 'campaign',
      ruleset: 'tetris-campaign-v1',
      levelId: 'salon-03',
      params: { a: 1, b: 2 },
    });
    expect(runConfigDigest(reordered)).toBe(runConfigDigest(campaign));
    expect(runConfigDigest(campaign)).toMatch(/^[0-9a-f]{8}-[0-9a-f]+$/);
    expect(runConfigDigest()).toBe(runConfigDigest(DEFAULT_RUN_CONFIG));
    expect(runConfigDigest(createRunConfig({ mode: 'season' }))).not.toBe(
      runConfigDigest(createRunConfig({ mode: 'roadtrip' })),
    );
  });

  it('rechaza runs inválidas', () => {
    expect(() => createRunConfig({ mode: 'arcade' as never })).toThrow(RangeError);
    expect(() => createRunConfig({ mode: 'campaign', ruleset: '  ' })).toThrow(RangeError);
    expect(() =>
      createRunConfig({ mode: 'campaign', params: { nan: Number.NaN } }),
    ).toThrow(RangeError);
    expect(() =>
      createRunConfig({ mode: 'campaign', params: { fn: (() => 1) as never } }),
    ).toThrow(RangeError);
    expect(isRunConfig({ version: 0, mode: 'solo' })).toBe(false);
    expect(isRunConfig({ version: 1, mode: '' })).toBe(false);
    expect(isRunConfig({ version: 1, mode: 'solo', params: { x: Number.POSITIVE_INFINITY } })).toBe(
      false,
    );
  });

  it('la simulación expone la run y por defecto usa la arcade', () => {
    const campaign = createRunConfig({ mode: 'campaign', levelId: 'salon-01' });
    const sim = createSimulation<State>({
      seed: 3,
      runConfig: campaign,
      init: (_seed, ctx) => ({ ticks: 0, mode: ctx.runConfig.mode }),
      step: () => {},
    });
    expect(sim.ctx.runConfig).toBe(campaign);
    expect(sim.state.mode).toBe('campaign');

    const plain = createSimulation<State>({
      seed: 3,
      init: (_seed, ctx) => ({ ticks: 0, mode: ctx.runConfig.mode }),
      step: () => {},
    });
    expect(plain.state.mode).toBe('solo');
    expect(plain.ctx.runConfig).toBe(DEFAULT_RUN_CONFIG);
  });

  it('el adaptador resuelve config > juego > defecto', () => {
    const gameRun = createRunConfig({ mode: 'season' });
    const game = makeGame({ runConfig: gameRun });

    expect(gameSimulationOptions(game, { seed: 1 }).runConfig).toBe(gameRun);

    const override = createRunConfig({ mode: 'roadtrip', levelId: 'etapa-2' });
    expect(gameSimulationOptions(game, { seed: 1, runConfig: override }).runConfig).toBe(override);

    const bare = makeGame();
    expect(gameSimulationOptions(bare, { seed: 1 }).runConfig).toBeUndefined();
  });

  it('inyectar una run no cambia el hash si el juego no la usa', () => {
    const game = makeGame();
    const options = (runConfig?: ReturnType<typeof createRunConfig>) =>
      gameSimulationOptions(game, { seed: 99, ...(runConfig === undefined ? {} : { runConfig }) });
    const a = createSimulation(options());
    const b = createSimulation(
      options(createRunConfig({ mode: 'campaign', ruleset: 'x', levelId: 'y' })),
    );
    for (let i = 0; i < 60; i++) {
      a.tick([]);
      b.tick([]);
    }
    expect(a.hash()).toBe(b.hash());
    expect(b.state.ticks).toBe(60);
  });
});
