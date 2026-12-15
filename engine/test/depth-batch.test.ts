import { describe, expect, it } from 'vitest';
import { createGameSimulation } from '../src/game/adapter.js';
import { breakoutGame } from '../src/games/breakout/game.js';
import { spaceInvadersGame } from '../src/games/space-invaders/game.js';
import { asteroidsGame } from '../src/games/asteroids/game.js';

describe('lote de profundidad: rondas, patrones y objetivos', () => {
  it('Breakout premia el tablero perfecto y usa los patrones nuevos', () => {
    expect(breakoutGame.progression?.patterns).toEqual([
      'straight',
      'bank',
      'power',
      'fortress',
      'zigzag',
    ]);
    const sim = createGameSimulation(breakoutGame, { seed: 11 });
    const before = sim.state.score;
    for (const brick of sim.state.bricks) brick.alive = false;
    sim.state.lives = sim.state.livesAtBoardStart;
    sim.tick([]);
    const types = sim.events.drain().map((event) => event.type);
    expect(types).toContain('perfectBoard');
    expect(sim.state.perfectBoards).toBe(1);
    expect(sim.state.score).toBeGreaterThan(before);
  });

  it('Breakout no premia dos veces el mismo tablero', () => {
    const sim = createGameSimulation(breakoutGame, { seed: 12 });
    for (const brick of sim.state.bricks) brick.alive = false;
    sim.tick([]);
    sim.state.bricks = [];
    sim.tick([]);
    expect(sim.state.perfectBoards).toBe(1);
  });

  it('Space Invaders premia la oleada sin bajas y usa los patrones nuevos', () => {
    expect(spaceInvadersGame.progression?.patterns).toContain('pincer');
    expect(spaceInvadersGame.progression?.patterns).toContain('spiral');
    const sim = createGameSimulation(spaceInvadersGame, { seed: 21 });
    const lives = sim.state.lives;
    sim.state.livesAtWaveStart = lives;
    for (const invader of sim.state.invaders) invader.alive = false;
    sim.tick([]);
    expect(sim.state.flawlessWaves).toBe(1);
    expect(sim.state.score).toBeGreaterThan(0);
    expect(sim.events.drain().map((event) => event.type)).toContain('flawlessWave');
  });

  it('Asteroids premia la oleada sin bajas y usa los patrones nuevos', () => {
    expect(asteroidsGame.progression?.patterns).toContain('ring');
    expect(asteroidsGame.progression?.patterns).toContain('cross');
    const sim = createGameSimulation(asteroidsGame, { seed: 31 });
    sim.state.asteroids = [];
    sim.state.saucer = null;
    sim.state.livesAtWaveStart = sim.state.lives;
    const wave = sim.state.wave;
    sim.tick([]);
    expect(sim.state.flawlessWaves).toBe(1);
    expect(sim.state.wave).toBe(wave + 1);
    expect(sim.events.drain().map((event) => event.type)).toContain('flawlessWave');
  });
});
