import { describe, expect, it } from 'vitest';
import { createGameSimulation } from '../src/game/adapter.js';
import type { GameDefinition } from '../src/game/contract.js';
import { gta2dGame } from '../src/games/gta2d/game.js';
import { outRunGame } from '../src/games/out-run/game.js';
import { createRunSave, isRunSnapshot } from '../src/store/run-save.js';
import { createStorage, memoryStorage } from '../src/store/storage.js';

describe('checkpoints persistentes de partida', () => {
  it.each([
    ['gta2d', gta2dGame],
    ['out-run', outRunGame],
  ] as const)('%s: guarda un snapshot y lo reanuda con el mismo hash', (gameId, game) => {
    const definition = game as unknown as GameDefinition<object>;
    const save = createRunSave<object>({
      gameId,
      store: createStorage(memoryStorage()),
    });
    const sim = createGameSimulation(definition, { seed: 777 });
    for (let i = 0; i < 120; i++) sim.tick([]);
    const slot = save.write({
      seed: 777,
      tick: sim.clock.tick,
      hash: sim.hash(),
      snapshot: sim.snapshot(),
    });
    expect(slot).not.toBeNull();
    expect(slot?.gameId).toBe(gameId);

    const saved = save.read();
    expect(saved).not.toBeNull();
    expect(saved?.tick).toBe(120);
    expect(isRunSnapshot(saved)).toBe(true);

    const resumed = createGameSimulation(definition, { seed: saved!.seed });
    resumed.restore(saved!.snapshot);
    expect(resumed.clock.tick).toBe(sim.clock.tick);
    expect(resumed.hash()).toBe(sim.hash());

    // Un tick más en ambos mundos mantiene la igualdad (RNG y timers incluidos).
    sim.tick([]);
    resumed.tick([]);
    expect(resumed.hash()).toBe(sim.hash());
  });

  it('rechaza datos corruptos y limpia el slot', () => {
    const storage = memoryStorage();
    const save = createRunSave<object>({
      gameId: 'gta2d',
      store: createStorage(storage),
    });
    expect(save.read()).toBeNull();
    storage.set('arcade.saves.gta2d.1', '{"v":1,"data":{"gameId":"gta2d"}}');
    expect(save.read()).toBeNull();
    expect(isRunSnapshot({ gameId: 'gta2d', seed: 1, tick: -1 })).toBe(false);
    expect(isRunSnapshot({ gameId: 'gta2d', seed: 1, tick: 2, hash: 'x' })).toBe(false);
  });

  it('cada juego usa su propio slot', () => {
    const storage = memoryStorage();
    const store = createStorage(storage);
    const gta = createRunSave<object>({ gameId: 'gta2d', store });
    const outRun = createRunSave<object>({ gameId: 'out-run', store });
    const sim = createGameSimulation(gta2dGame, { seed: 42 });
    gta.write({ seed: 42, tick: 0, hash: sim.hash(), snapshot: sim.snapshot() });
    expect(gta.read()).not.toBeNull();
    expect(outRun.read()).toBeNull();
    gta.clear();
    expect(gta.read()).toBeNull();
  });
});
