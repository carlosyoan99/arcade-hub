import { describe, expect, it } from 'vitest';
import { createGameSimulation } from '../src/game/adapter.js';
import { createTetrisCampaign, TETRIS_CAMPAIGN } from '../src/games/tetris/campaign.js';
import { tetrisGame } from '../src/games/tetris/game.js';

describe('campaña piloto de Tetris', () => {
  it('declara niveles, misiones y catálogo coherentes', () => {
    const campaign = createTetrisCampaign();
    expect(TETRIS_CAMPAIGN.gameId).toBe('tetris');
    expect(campaign.graph.order()).toEqual(['taller', 'fabrica', 'reactor']);
    expect(campaign.graph.entry).toBe('taller');
    expect(campaign.progress()).toMatchObject({
      completed: [],
      unlocked: ['taller'],
      next: 'taller',
      done: 0,
      total: 3,
    });
    expect(campaign.economy.items().map((item) => item.id)).toEqual([
      'mode.marathon',
      'skin.neon',
      'theme.dawn',
    ]);
  });

  it('solo arranca niveles desbloqueados y genera su runConfig', () => {
    const campaign = createTetrisCampaign();
    expect(() => campaign.start('fabrica')).toThrow(/bloqueado/);
    expect(() => campaign.start('no-existe')).toThrow(/desconocido/);

    const run = campaign.start();
    expect(run.mode).toBe('campaign');
    expect(run.ruleset).toBe('arcade');
    expect(run.levelId).toBe('taller');
    expect(run.params).toEqual({ gravity: 1, startLevel: 1, linesGoal: 8 });
    expect(campaign.active()).toBe('taller');
  });

  it('alimenta misiones con los eventos reales de Tetris', () => {
    const campaign = createTetrisCampaign();
    expect(campaign.record({ type: 'lineClear', payload: { cleared: 4, points: 400 } })).toEqual([]);
    campaign.record({ type: 'lineClear', payload: { cleared: 4, points: 400 } });
    const done = campaign.record({ type: 'lineClear', payload: { cleared: 4, points: 400 } });
    expect(done.map((mission) => mission.id)).toEqual(['clears-10']);
    expect(campaign.board.progress('clears-10')?.completed).toBe(true);
    expect(campaign.economy.state().balance).toBe(120);

    const tetris = campaign.record({ type: 'tetris', payload: { points: 800 } });
    expect(tetris.map((mission) => mission.id)).toEqual(['tetris-1']);
    expect(campaign.economy.owns('skin.neon')).toBe(true);
    expect(campaign.economy.state().balance).toBe(370);
    // El evento que no coincide con ningún objetivo no rompe nada.
    expect(campaign.record({ type: 'gameOver', payload: {} })).toEqual([]);
  });

  it('completa niveles, desbloquea el siguiente y paga créditos', () => {
    const campaign = createTetrisCampaign();
    const first = campaign.complete();
    expect(first).toEqual({
      level: 'taller',
      next: 'fabrica',
      unlocked: ['fabrica'],
      credits: 60,
    });
    expect(campaign.active()).toBe('fabrica');
    expect(campaign.economy.state().balance).toBe(60);
    expect(campaign.start('fabrica').levelId).toBe('fabrica');

    campaign.complete('fabrica');
    expect(campaign.progress().unlocked).toEqual(['reactor']);
    const last = campaign.complete('reactor');
    expect(last).toMatchObject({ level: 'reactor', next: null, credits: 60 });
    expect(campaign.progress()).toMatchObject({
      completed: ['taller', 'fabrica', 'reactor'],
      unlocked: [],
      next: null,
      done: 3,
    });
    expect(campaign.complete('reactor').credits).toBe(0);
  });

  it('la economía respeta costes y prerrequisitos', () => {
    const campaign = createTetrisCampaign();
    campaign.economy.earn(200);
    expect(campaign.economy.buy('theme.dawn')).toBe(false);
    expect(campaign.economy.owns('theme.dawn')).toBe(false);

    campaign.record({ type: 'tetris', payload: { points: 0 } });
    expect(campaign.economy.owns('skin.neon')).toBe(true);
    expect(campaign.economy.state().balance).toBe(450);
    expect(campaign.economy.buy('theme.dawn')).toBe(true);
    expect(campaign.economy.state().balance).toBe(300);
    expect(campaign.economy.buy('mode.marathon')).toBe(true);
    expect(campaign.economy.owns('mode.marathon')).toBe(true);
    expect(campaign.economy.state().balance).toBe(0);
  });

  it('snapshot/restore conserva progreso, misiones y monedero', () => {
    const campaign = createTetrisCampaign();
    campaign.record({ type: 'lineClear', payload: { cleared: 4, points: 400 } });
    campaign.complete();
    campaign.economy.earn(25);
    const snapshot = structuredClone(campaign.snapshot());

    const other = createTetrisCampaign();
    other.restore(snapshot);
    expect(other.state()).toEqual(snapshot);
    expect(other.progress().completed).toEqual(['taller']);

    expect(() => other.restore({ ...snapshot, gameId: 'pong' })).toThrow(/campaña distinta/);
    expect(() => other.restore({ ...snapshot, active: 'reactor' })).toThrow(/bloqueado/);
    expect(() => other.restore({ ...snapshot, completed: ['no-existe'] })).toThrow(/desconocido/);
  });

  it('la run de campaña llega intacta a la simulación de Tetris', () => {
    const campaign = createTetrisCampaign();
    const run = campaign.start('taller');
    const sim = createGameSimulation(tetrisGame, { seed: 7, runConfig: run });
    expect(sim.ctx.runConfig).toBe(run);
    expect(sim.ctx.runConfig.mode).toBe('campaign');
    expect(sim.ctx.runConfig.levelId).toBe('taller');
    for (let i = 0; i < 30; i++) sim.tick([]);
    expect(sim.state.over || sim.state.score >= 0).toBe(true);
  });
});
