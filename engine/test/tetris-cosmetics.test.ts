import { describe, expect, it } from 'vitest';
import { createGameSimulation } from '../src/game/adapter.js';
import { tetrisGame } from '../src/games/tetris/game.js';

describe('cosméticos de campaña en Tetris', () => {
  it('aplica skin y tema desde los params de la run', () => {
    const sim = createGameSimulation(tetrisGame, {
      seed: 123,
      runConfig: {
        version: 1,
        mode: 'campaign',
        params: { skin: 'neon', theme: 'dawn' },
      },
    });
    expect(sim.state.skin).toBe('neon');
    expect(sim.state.theme).toBe('dawn');
  });

  it('sin compras la run arcade se queda en el aspecto clásico', () => {
    const sim = createGameSimulation(tetrisGame, { seed: 123 });
    expect(sim.state.skin).toBe('classic');
    expect(sim.state.theme).toBe('classic');
  });
});
