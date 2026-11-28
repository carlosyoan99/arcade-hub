import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSimulation, type Simulation } from '../src/core/simulation.js';
import type { GameMode } from '../src/game/contract.js';
import {
  PROGRESS_TRACKING_SERVICE,
  type ProgressSummary,
  type ProgressTrackingService,
} from '../src/game/progress-tracking.js';
import { ACHIEVEMENT_RULES, achievementRulesFor } from '../src/game/achievement-rules.js';
import { GAME_IDS } from '../src/games/index.js';
import { installAchievements } from '../src/index.js';
import { eventFanoutPlugin } from '../src/render/event-fanout.js';
import { createStorage, memoryStorage } from '../src/store/storage.js';

interface TestState {
  ticks: number;
}

function makeSimulation(gameId: string, mode: GameMode = 'solo'): Simulation<TestState> {
  return createSimulation<TestState>({
    seed: 12345,
    plugins: [
      eventFanoutPlugin(),
      installAchievements(gameId, mode, createStorage(memoryStorage())),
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

function emit(
  simulation: Simulation<TestState>,
  type: string,
  payload: unknown = null,
): void {
  simulation.ctx.emit(type, payload);
  simulation.tick();
}

describe('reglas de logros declaradas por juego', () => {
  it('los 32 juegos del catálogo tienen reglas válidas y únicas', () => {
    expect(GAME_IDS).toHaveLength(32);
    expect(Object.keys(ACHIEVEMENT_RULES).sort()).toEqual([...GAME_IDS].sort());

    for (const gameId of GAME_IDS) {
      const rules = achievementRulesFor(gameId);
      expect(rules.length, `sin reglas para ${gameId}`).toBeGreaterThan(0);
      expect(new Set(rules.map((rule) => rule.id)).size, `ids repetidos en ${gameId}`).toBe(
        rules.length,
      );
      for (const rule of rules) {
        expect(rule.id.length, `id vacío en ${gameId}`).toBeGreaterThan(0);
        expect(rule.title.length, `título vacío en ${rule.id}`).toBeGreaterThan(0);
        expect(rule.event, `sin evento en ${rule.id}`).toBeTruthy();
        if (rule.count !== undefined) expect(rule.count).toBeGreaterThan(0);
        if (rule.min !== undefined) {
          expect(rule.field, `${rule.id}: min sin field`).toBeTruthy();
          expect(rule.min).toBeGreaterThan(0);
        }
      }
    }
    expect(achievementRulesFor('desconocido')).toEqual([]);
  });

  it('usa eventos que los juegos emiten realmente', () => {
    for (const gameId of GAME_IDS) {
      const source = readFileSync(
        fileURLToPath(new URL(`../src/games/${gameId}/game.ts`, import.meta.url)),
        'utf8',
      );
      expect(source.includes('emit('), `${gameId}: sin eventos`).toBe(true);
      for (const rule of achievementRulesFor(gameId)) {
        expect(
          source.includes(`'${rule.event}'`) || source.includes(`"${rule.event}"`),
          `${gameId}:${rule.id} usa el evento no emitido '${rule.event}'`,
        ).toBe(true);
      }
    }
  });

  it('la IA no desbloquea logros ni alimenta contadores', () => {
    const sim = makeSimulation('paperboy');
    const service = serviceOf(sim);

    emit(sim, 'deliver', { x: 1, lane: 0, owner: 'ai' });
    emit(sim, 'deliver', { x: 2, lane: 1, ai: true });
    emit(sim, 'gameOver', { score: 99999, source: 'ai' });
    emit(sim, 'deliver', { x: 3, lane: 2, owner: 'ai', score: 5000 });

    expect(service.summary().achievements).toEqual([]);
    expect(service.summary().best).toBe(0);
    expect(service.snapshot().counters).toEqual({});

    emit(sim, 'deliver', { x: 4, lane: 0 });
    expect(service.summary().achievements).toEqual(['paperboy_first_delivery']);
  });

  it('una regla count se cumple solo tras N eventos', () => {
    const sim = makeSimulation('paperboy');
    const service = serviceOf(sim);
    for (let i = 0; i < 19; i += 1) emit(sim, 'deliver', { x: i, lane: i % 3 });

    expect(service.summary().achievements).toContain('paperboy_first_delivery');
    expect(service.summary().achievements).not.toContain('paperboy_twenty_deliveries');

    emit(sim, 'deliver', { x: 19, lane: 1 });
    expect(service.summary().achievements).toContain('paperboy_twenty_deliveries');
    expect(service.summary().achievements).not.toContain('paperboy_500_points');
  });

  it('un id duplicado no se desbloquea dos veces', () => {
    const sim = makeSimulation('paperboy');
    const service = serviceOf(sim);

    expect(service.unlock('paperboy_first_delivery')).toBe(true);
    expect(service.unlock('paperboy_first_delivery')).toBe(false);
    emit(sim, 'deliver', { x: 1, lane: 0 });
    emit(sim, 'deliver', { x: 2, lane: 1 });

    const summary = service.summary();
    expect(summary.achievements).toEqual(['paperboy_first_delivery']);
    expect(summary.unlockedCount).toBe(1);
    expect(service.snapshot().achievements).toEqual(['paperboy_first_delivery']);
  });

  it('summary() es determinista con la misma cinta de eventos', () => {
    const tape: ReadonlyArray<readonly [string, unknown]> = [
      ['turbo', { stage: 1 }],
      ['stage', { stage: 5, pattern: 'curve' }],
      ['win', { score: 12000 }],
      ['gameOver', { score: 9000 }],
    ];

    function run(): ProgressSummary {
      const sim = makeSimulation('out-run');
      for (const [type, payload] of tape) emit(sim, type, payload);
      return serviceOf(sim).summary();
    }

    const first = run();
    const second = run();
    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.achievements).toEqual(['ou_first_race', 'ou_stage_clear']);
    expect(first.best).toBe(12000);
    expect(first.totalCount).toBe(3);
  });
});
