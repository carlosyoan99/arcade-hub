import { describe, expect, it } from 'vitest';
import { gameSimulationOptions } from '../src/game/adapter.js';
import { missileCommandGame } from '../src/games/missile-command/game.js';
import { runHeadless } from '../src/tools/headless.js';

describe('puntero en replay/headless', () => {
  it('el puntero viaja en la cinta y es determinista', () => {
    const options = gameSimulationOptions(missileCommandGame as never, { seed: 777 });
    const pointerAt = (tick: number) => ({ x: 0.2 + (tick % 5) * 0.1, y: 0.4 });
    const a = runHeadless({ ...options, ticks: 120, pointerAt });
    const b = runHeadless({ ...options, ticks: 120, pointerAt });
    expect(a.hash).toBe(b.hash);
  });

  it('cambia el resultado respecto a una partida sin puntero', () => {
    const options = gameSimulationOptions(missileCommandGame as never, { seed: 777 });
    const without = runHeadless({ ...options, ticks: 120 });
    const withPointer = runHeadless({
      ...options,
      ticks: 120,
      pointerAt: () => ({ x: 0.9, y: 0.1 }),
    });
    expect(withPointer.hash).not.toBe(without.hash);
  });
});
