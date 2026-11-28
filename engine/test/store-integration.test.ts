import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/core/types.js';
import { createSimulation, type Simulation } from '../src/core/simulation.js';
import type { GameMode } from '../src/game/contract.js';
import {
  createProgressTrackingService,
  progressTrackingPlugin,
} from '../src/store/progress-tracking.js';
import {
  PROGRESS_TRACKING_SERVICE,
  type AchievementRule,
  type ProgressSummary,
  type ProgressTrackingService,
} from '../src/game/progress-tracking.js';
import { eventFanoutPlugin } from '../src/render/event-fanout.js';
import { createAchievements } from '../src/store/achievements.js';
import { createScores } from '../src/store/scores.js';
import { createStorage, memoryStorage, type StorageAdapter } from '../src/store/storage.js';

interface TestState {
  ticks: number;
}

interface SimOptions {
  readonly gameId: string;
  readonly mode: GameMode;
  readonly adapter: StorageAdapter;
  readonly rules?: readonly AchievementRule[];
}

function makeSimulation(options: SimOptions): Simulation<TestState> {
  return createSimulation<TestState>({
    seed: 12345,
    plugins: [
      eventFanoutPlugin(),
      progressTrackingPlugin({
        gameId: options.gameId,
        mode: options.mode,
        store: createStorage(options.adapter),
        ...(options.rules === undefined ? {} : { achievements: options.rules }),
      }),
    ],
    init: () => ({ ticks: 0 }),
    step(state: TestState): void {
      state.ticks += 1;
    },
  });
}

function serviceOf(simulation: Simulation<TestState>): ProgressTrackingService {
  return simulation.services.get<ProgressTrackingService>(PROGRESS_TRACKING_SERVICE);
}

function emit(simulation: Simulation<TestState>, type: string, payload: unknown = null): void {
  simulation.ctx.emit(type, payload);
  simulation.tick();
}

describe('integración store ↔ motor', () => {
  it('escribe récords separados por modo a partir de eventos del motor', () => {
    const adapter = memoryStorage();
    const solo = makeSimulation({ gameId: 'pacman', mode: 'solo', adapter });
    emit(solo, 'score', { score: 1200 });
    expect(serviceOf(solo).summary().best).toBe(1200);

    const local = makeSimulation({ gameId: 'pacman', mode: 'local', adapter });
    emit(local, 'score', { score: 400 });
    expect(serviceOf(local).summary().scores).toEqual({ solo: 1200, local: 400 });
    expect(serviceOf(local).summary().best).toBe(400);

    emit(solo, 'gameOver', { score: 2000, winner: 0 });
    const scores = createScores({ gameId: 'pacman', store: createStorage(adapter) });
    expect(scores.best()).toEqual({ solo: 2000, local: 400 });
  });

  it('la IA no escribe récords ni logros, y no alimenta contadores', () => {
    const adapter = memoryStorage();
    const rules: AchievementRule[] = [
      { id: 'first_score', title: 'Primer punto', event: 'score' },
      { id: 'three_hits', title: 'Tres impactos', event: 'hit', count: 3 },
    ];
    const sim = makeSimulation({ gameId: 'pong', mode: 'solo', adapter, rules });

    emit(sim, 'score', { score: 9999, owner: 'ai' });
    emit(sim, 'score', { score: 8888, ai: true });
    emit(sim, 'gameOver', { score: 7777, source: 'ai' });
    emit(sim, 'hit', { x: 1, y: 1, owner: 'ai' });
    emit(sim, 'hit', { x: 2, y: 2, owner: 'ai' });

    expect(createScores({ gameId: 'pong', store: createStorage(adapter) }).best()).toEqual({});
    expect(
      createAchievements({ gameId: 'pong', definitions: rules, store: createStorage(adapter) }).list(),
    ).toEqual([]);
    expect(serviceOf(sim).snapshot().counters).toEqual({});

    emit(sim, 'score', { score: 10 });
    expect(serviceOf(sim).summary().best).toBe(10);
    expect(serviceOf(sim).summary().achievements).toEqual(['first_score']);
  });

  it('desbloquea logros declarativos una sola vez', () => {
    const adapter = memoryStorage();
    const rules: AchievementRule[] = [
      { id: 'first_score', title: 'Primer punto', event: 'score' },
      { id: 'big_score', title: 'Dos mil', event: 'score', field: 'score', min: 2000 },
      { id: 'three_hits', title: 'Tres impactos', event: 'hit', count: 3 },
    ];
    const sim = makeSimulation({ gameId: 'dk', mode: 'solo', adapter, rules });

    emit(sim, 'score', { score: 2100 });
    emit(sim, 'hit', { x: 1, y: 2 });
    emit(sim, 'hit', { x: 2, y: 3 });
    expect(serviceOf(sim).summary().achievements).toEqual(['first_score', 'big_score']);

    emit(sim, 'hit', { x: 3, y: 4 });
    expect(serviceOf(sim).summary().achievements).toEqual([
      'first_score',
      'big_score',
      'three_hits',
    ]);
    expect(serviceOf(sim).summary().unlockedCount).toBe(3);
    expect(serviceOf(sim).summary().totalCount).toBe(3);

    emit(sim, 'score', { score: 3000 });
    expect(serviceOf(sim).summary().achievements).toEqual([
      'first_score',
      'big_score',
      'three_hits',
    ]);
    expect(
      createAchievements({ gameId: 'dk', definitions: rules, store: createStorage(adapter) }).list(),
    ).toEqual(['first_score', 'big_score', 'three_hits']);
  });

  it('ignora datos corruptos y de versiones futuras', () => {
    const adapter = memoryStorage({
      'arcade.scores.bad': '{json roto',
      'arcade.achievements.bad': JSON.stringify({ v: 1, data: 'no-array' }),
      'arcade.progress.bad': JSON.stringify({ v: 1, data: { 'event:score': -1 } }),
      'arcade.scores.future': JSON.stringify({ v: 99, data: { solo: 9999 } }),
      'arcade.achievements.future': JSON.stringify({ v: 99, data: ['first_score'] }),
    });
    const rules: AchievementRule[] = [{ id: 'first_score', title: 'Primer punto', event: 'score' }];

    const bad = makeSimulation({ gameId: 'bad', mode: 'solo', adapter, rules });
    expect(serviceOf(bad).summary().best).toBe(0);
    expect(serviceOf(bad).summary().achievements).toEqual([]);
    expect(serviceOf(bad).snapshot().counters).toEqual({});
    emit(bad, 'score', { score: 50 });
    expect(serviceOf(bad).summary().best).toBe(50);
    expect(serviceOf(bad).summary().achievements).toEqual(['first_score']);

    const future = makeSimulation({ gameId: 'future', mode: 'solo', adapter, rules });
    expect(serviceOf(future).summary().best).toBe(0);
    expect(serviceOf(future).summary().achievements).toEqual([]);
  });

  it('resumen determinista: misma cinta, mismo resultado; snapshot/restore round-trip', () => {
    const rules: AchievementRule[] = [
      { id: 'first_score', title: 'Primer punto', event: 'score' },
      { id: 'level_two', title: 'Nivel 2', event: 'levelUp' },
    ];
    const tape: ReadonlyArray<readonly [string, unknown]> = [
      ['score', { score: 100 }],
      ['levelUp', { level: 2 }],
      ['score', { score: 500 }],
      ['gameOver', { score: 500 }],
      ['win', { score: 900 }],
    ];

    function run(adapter: StorageAdapter): ProgressSummary {
      const sim = makeSimulation({ gameId: 'dk', mode: 'solo', adapter, rules });
      for (const [type, payload] of tape) emit(sim, type, payload);
      return serviceOf(sim).summary();
    }

    const first = run(memoryStorage());
    const second = run(memoryStorage());
    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));

    const source = makeSimulation({ gameId: 'dk', mode: 'solo', adapter: memoryStorage(), rules });
    for (const [type, payload] of tape) emit(source, type, payload);
    const snapshot = serviceOf(source).snapshot();

    const target = makeSimulation({ gameId: 'dk', mode: 'online', adapter: memoryStorage(), rules });
    serviceOf(target).restore(snapshot);
    expect(serviceOf(target).snapshot()).toEqual(serviceOf(source).snapshot());
    expect(serviceOf(target).summary()).toEqual({ ...first, mode: 'online', best: 0 });
  });

  it('el servicio funciona sin plugin y sin reloj real', () => {
    const service = createProgressTrackingService({
      gameId: 'manual',
      mode: 'solo',
      store: createStorage(memoryStorage()),
      achievements: [{ id: 'first_score', title: 'Primer punto', event: 'score' }],
    });
    const events: GameEvent[] = [{ type: 'score', payload: { score: 7 }, tick: 999 }];
    service.observe(events);

    expect(service.summary()).toMatchObject({
      best: 7,
      achievements: ['first_score'],
      observed: 1,
    });
    expect(service.unlock('first_score')).toBe(false);
    expect(service.submitScore(3)).toBe(false);
    expect(service.submitScore(9)).toBe(true);
    expect(service.summary().best).toBe(9);
  });
});
