import { describe, expect, it } from 'vitest';
import { createEconomy, isEconomyState } from '../src/game/economy.js';
import { createMissionBoard } from '../src/game/missions.js';

const missions = [
  {
    id: 'clear-40',
    title: 'Cuarenta líneas',
    goal: { event: 'lines.cleared', target: 40, amount: 'lines' },
    reward: 50,
    unlocks: ['skin-neon'],
  },
  {
    id: 'tetris-twice',
    goal: { event: 'lines.cleared', target: 2, filter: { tetris: true } },
    reward: 10,
  },
] as const;

describe('misiones', () => {
  it('suma por campo, respeta filtros y devuelve recompensas al completar', () => {
    const board = createMissionBoard(missions);
    expect(board.apply({ type: 'lines.cleared', payload: { lines: 4 } })).toEqual([]);
    expect(board.progress('clear-40')?.progress).toBe(4);

    const first = board.apply({ type: 'lines.cleared', payload: { lines: 4, tetris: true } });
    expect(first).toEqual([]);
    expect(board.progress('tetris-twice')?.progress).toBe(1);

    expect(board.apply({ type: 'lines.cleared', payload: { lines: 4, tetris: true } })).toEqual([
      { id: 'tetris-twice', reward: 10, unlocks: [] },
    ]);

    // Completada una vez, no vuelve a disparar aunque siga llegando el evento.
    expect(board.apply({ type: 'lines.cleared', payload: { lines: 4, tetris: true } })).toEqual([]);

    const done = board.apply({ type: 'lines.cleared', payload: { lines: 40 } });
    expect(done).toEqual([
      {
        id: 'clear-40',
        title: 'Cuarenta líneas',
        reward: 50,
        unlocks: ['skin-neon'],
      },
    ]);
    expect(board.completed()).toEqual(['clear-40', 'tetris-twice']);
    expect(board.progress('clear-40')).toMatchObject({ progress: 40, completed: true });
    expect(board.progress('nada')).toBeNull();
  });

  it('cuenta un evento como 1 cuando no hay amount y exige payload válido', () => {
    const board = createMissionBoard([
      { id: 'jumps', goal: { event: 'jumped', target: 2 } },
      { id: 'filtered', goal: { event: 'used', target: 1, filter: { kind: 'bomb' } } },
    ]);
    expect(board.apply({ type: 'jumped' })).toEqual([]);
    expect(board.apply({ type: 'jumped' })).toEqual([{ id: 'jumps', reward: 0, unlocks: [] }]);
    expect(board.apply({ type: 'used', payload: { kind: 'gun' } })).toEqual([]);
    expect(board.apply({ type: 'used', payload: { kind: 'bomb' } })).toHaveLength(1);
    expect(board.apply({ type: 'lines.cleared', payload: { lines: 'x' } })).toEqual([]);
    expect(board.apply({ type: '' })).toEqual([]);
  });

  it('snapshot/restore y reset son deterministas', () => {
    const board = createMissionBoard(missions);
    board.apply({ type: 'lines.cleared', payload: { lines: 12 } });
    const snapshot = board.snapshot();
    expect(snapshot).toEqual([
      { id: 'clear-40', progress: 12, target: 40, completed: false },
      { id: 'tetris-twice', progress: 0, target: 2, completed: false },
    ]);

    board.apply({ type: 'lines.cleared', payload: { lines: 30 } });
    board.restore(snapshot);
    expect(board.progress('clear-40')?.progress).toBe(12);

    board.reset('clear-40');
    expect(board.progress('clear-40')?.progress).toBe(0);
    board.reset();
    expect(board.state().every((entry) => entry.progress === 0)).toBe(true);

    expect(() => board.restore([{ id: 'nada', progress: 0, target: 1, completed: false }])).toThrow(
      RangeError,
    );
    expect(() =>
      board.restore([{ id: 'clear-40', progress: 99, target: 40, completed: false }]),
    ).toThrow(RangeError);
  });

  it('valida las definiciones', () => {
    expect(() => createMissionBoard([{ id: 'a', goal: { event: 'x', target: 0 } }])).toThrow(
      RangeError,
    );
    expect(() =>
      createMissionBoard([{ id: 'a', goal: { event: 'x', target: 1 } }, { id: 'a', goal: { event: 'x', target: 1 } }]),
    ).toThrow(RangeError);
  });
});

describe('economía', () => {
  const items = [
    { id: 'hat', cost: 30 },
    { id: 'car', cost: 50, requires: ['hat'] },
    { id: 'rocket', cost: 500 },
  ] as const;

  it('gana, gasta y compra respetando prerrequisitos', () => {
    const economy = createEconomy({ startingBalance: 100, items });
    expect(economy.currency).toBe('credits');
    expect(economy.canAfford(100)).toBe(true);
    expect(economy.canAfford(101)).toBe(false);
    expect(economy.spend(101)).toBe(false);
    expect(economy.buy('car')).toBe(false);
    expect(economy.buy('hat')).toBe(true);
    expect(economy.owns('hat')).toBe(true);
    expect(economy.buy('hat')).toBe(false);
    expect(economy.buy('car')).toBe(true);
    expect(economy.state()).toEqual({
      balance: 20,
      earned: 0,
      spent: 80,
      unlocked: ['car', 'hat'],
    });
    expect(economy.price('car')).toBe(50);
    expect(economy.price('nada')).toBeUndefined();
    expect(economy.available().map((item) => item.id)).toEqual(['rocket']);
    expect(economy.earn(10)).toBe(true);
    expect(economy.earn(-1)).toBe(false);
    expect(economy.canAfford(Number.NaN)).toBe(false);
  });

  it('desbloquea recompensas gratis y restaura su estado', () => {
    const economy = createEconomy({ items, startingBalance: 10 });
    expect(economy.unlock('skin')).toBe(true);
    expect(economy.unlock('skin')).toBe(false);
    expect(economy.earn(5)).toBe(true);
    const snapshot = economy.snapshot();
    expect(isEconomyState(snapshot)).toBe(true);

    economy.spend(10);
    economy.unlock('otra');
    economy.restore(snapshot);
    expect(economy.state()).toEqual({ balance: 15, earned: 5, spent: 0, unlocked: ['skin'] });
    expect(() => economy.restore({ balance: -1, earned: 0, spent: 0, unlocked: [] })).toThrow(
      RangeError,
    );
  });

  it('valida catálogo y configuración', () => {
    expect(() => createEconomy({ items: [{ id: 'a', cost: 1 }, { id: 'a', cost: 2 }] })).toThrow(
      RangeError,
    );
    expect(() => createEconomy({ items: [{ id: 'a', cost: 1, requires: ['z'] }] })).toThrow(
      RangeError,
    );
    expect(() => createEconomy({ startingBalance: -5 })).toThrow(RangeError);
    expect(isEconomyState({ balance: 0, earned: 0, spent: 0, unlocked: ['a', 'a'] })).toBe(false);
  });
});
