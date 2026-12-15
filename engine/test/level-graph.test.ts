import { describe, expect, it } from 'vitest';
import { createLevelGraph, validateLevelGraph } from '../src/game/level-graph.js';

const campaign = {
  entry: 'intro',
  levels: [
    { id: 'intro', order: 0 },
    { id: 'salon-1', requires: ['intro'], order: 1 },
    { id: 'salon-2', requires: ['salon-1'], order: 2 },
    { id: 'secreto', requires: ['salon-1'], order: 3, data: { boss: true } },
    { id: 'final', requires: ['salon-2', 'secreto'], order: 4 },
  ],
};

describe('grafo de niveles', () => {
  it('ordena de forma determinista y expone prerrequisitos', () => {
    const graph = createLevelGraph(campaign);
    expect(graph.ids()).toEqual(['intro', 'salon-1', 'salon-2', 'secreto', 'final']);
    expect(graph.entry).toBe('intro');
    expect(graph.order()).toEqual(['intro', 'salon-1', 'salon-2', 'secreto', 'final']);
    expect(graph.requires('final')).toEqual(['salon-2', 'secreto']);
    expect(graph.get('secreto')?.data).toEqual({ boss: true });
    expect(createLevelGraph(campaign).order()).toEqual(graph.order());
  });

  it('calcula desbloqueos, siguiente y progreso', () => {
    const graph = createLevelGraph(campaign);
    expect(graph.isUnlocked('intro', [])).toBe(true);
    expect(graph.isUnlocked('salon-1', [])).toBe(false);
    expect(graph.isUnlocked('no-existe', [])).toBe(false);
    expect(graph.available([])).toEqual(['intro']);
    expect(graph.next([])).toBe('intro');
    expect(graph.next(['intro'])).toBe('salon-1');
    expect(graph.available(['intro', 'salon-1'])).toEqual(['salon-2', 'secreto']);
    expect(graph.progress(['intro', 'salon-1', 'desconocido'])).toEqual({
      completed: ['intro', 'salon-1'],
      unlocked: ['salon-2', 'secreto'],
      next: 'salon-2',
      done: 2,
      total: 5,
    });
    expect(graph.isComplete(['intro'])).toBe(false);
    expect(graph.isComplete(['intro'], 'intro')).toBe(true);
    expect(graph.isComplete(['intro', 'salon-1', 'salon-2', 'secreto', 'final'])).toBe(true);
  });

  it('rechaza duplicados, dependencias desconocidas y ciclos', () => {
    const duplicate = {
      levels: [
        { id: 'a' },
        { id: 'a' },
      ],
    };
    expect(validateLevelGraph(duplicate)).toContain('id de nivel duplicado: a');
    expect(() => createLevelGraph(duplicate)).toThrow(RangeError);

    const unknown = { levels: [{ id: 'a', requires: ['b'] }] };
    expect(validateLevelGraph(unknown)).toEqual(['a requiere "b", que no existe']);

    const cyclic = {
      levels: [
        { id: 'a', requires: ['c'] },
        { id: 'b', requires: ['a'] },
        { id: 'c', requires: ['b'] },
      ],
    };
    expect(validateLevelGraph(cyclic)).toEqual(['el grafo de niveles tiene un ciclo']);
    expect(() => createLevelGraph(cyclic)).toThrow(/ciclo/);

    expect(validateLevelGraph({ levels: [{ id: 'a' }], entry: 'z' })).toEqual([
      'entry desconocido: z',
    ]);
    expect(validateLevelGraph({ levels: [{ id: 'a', order: -1 }] })).toEqual([
      'orden inválido en a: -1',
    ]);
    expect(validateLevelGraph({ levels: [{ id: 'a' }] })).toEqual([]);
  });
});
