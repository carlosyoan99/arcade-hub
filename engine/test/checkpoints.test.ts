import { describe, expect, it } from 'vitest';
import { createCheckpoints, restoreTo, seekTo } from '../src/core/checkpoints.js';
import { createSimulation, type Simulation } from '../src/core/simulation.js';
import type { InputFrame } from '../src/input/virtual.js';

interface State {
  steps: number;
  ups: number;
}

const inputsAt = (tick: number): InputFrame => (tick % 3 === 0 ? ['up'] : []);

function makeSim(): Simulation<State> {
  return createSimulation<State>({
    seed: 7,
    plugins: [
      {
        id: 'actions',
        install(api) {
          api.registerAction('up');
        },
      },
    ],
    init: () => ({ steps: 0, ups: 0 }),
    step: (state, ctx) => {
      state.steps += 1;
      if (ctx.actions.isDown('up')) state.ups += 1;
    },
  });
}

function run(sim: Simulation<State>, ticks: number): void {
  for (let i = 0; i < ticks; i++) sim.tick(inputsAt(sim.clock.tick + 1));
}

describe('checkpoints', () => {
  it('guarda cada N ticks de forma idempotente y ordenada', () => {
    const sim = makeSim();
    const timeline = createCheckpoints<State>({ interval: 5 });
    run(sim, 5);
    expect(timeline.record(sim)).not.toBeNull();
    expect(timeline.record(sim)).toBeNull();
    run(sim, 5);
    timeline.record(sim);
    expect(timeline.size()).toBe(2);
    expect(timeline.all().map((checkpoint) => checkpoint.tick)).toEqual([5, 10]);
    expect(timeline.at(5)?.hash).toBe(timeline.at(5)?.hash);
    expect(timeline.at(6)).toBeUndefined();
    expect(timeline.nearest(9)?.tick).toBe(5);
    expect(timeline.nearest(10)?.tick).toBe(10);
    expect(timeline.nearest(4)).toBeUndefined();
  });

  it('prune conserva los más recientes', () => {
    const sim = makeSim();
    const timeline = createCheckpoints<State>({ interval: 10 });
    for (let i = 0; i < 5; i++) {
      run(sim, 10);
      timeline.record(sim);
    }
    expect(timeline.all().map((checkpoint) => checkpoint.tick)).toEqual([10, 20, 30, 40, 50]);
    expect(timeline.prune(2)).toBe(3);
    expect(timeline.all().map((checkpoint) => checkpoint.tick)).toEqual([40, 50]);
    expect(timeline.prune(5)).toBe(0);
  });

  it('max recorta automáticamente al grabar', () => {
    const sim = makeSim();
    const timeline = createCheckpoints<State>({ interval: 1, max: 2 });
    for (let i = 0; i < 4; i++) {
      sim.tick(inputsAt(sim.clock.tick + 1));
      timeline.record(sim);
    }
    expect(timeline.all().map((checkpoint) => checkpoint.tick)).toEqual([3, 4]);
    expect(timeline.size()).toBe(2);
  });

  it('restaura el checkpoint anterior y re-simula hasta el tick pedido', () => {
    const reference = makeSim();
    run(reference, 40);
    const expected = reference.hash();

    const sim = makeSim();
    const timeline = createCheckpoints<State>({ interval: 10 });
    for (let i = 0; i < 40; i++) {
      sim.tick(inputsAt(sim.clock.tick + 1));
      timeline.record(sim);
    }
    expect(sim.hash()).toBe(expected);

    // Avanza más allá y rebobina: el resultado debe coincidir con la referencia.
    run(sim, 15);
    const result = restoreTo(sim, timeline, 40, inputsAt, expected);
    expect(result).toEqual({ from: 40, tick: 40, hash: expected, verified: true });
    expect(sim.state.steps).toBe(40);

    const mid = restoreTo(sim, timeline, 25, inputsAt);
    expect(mid?.from).toBe(20);
    expect(mid?.tick).toBe(25);
    expect(mid?.verified).toBeNull();
    expect(sim.state.steps).toBe(25);
  });

  it('informa del desajuste de hash en lugar de lanzar', () => {
    const sim = makeSim();
    const timeline = createCheckpoints<State>({ interval: 10 });
    run(sim, 20);
    timeline.record(sim);
    const result = restoreTo(sim, timeline, 20, inputsAt, 'hash-equivocado');
    expect(result?.verified).toBe(false);
    expect(seekTo).toBe(restoreTo);
  });

  it('sin checkpoint anterior devuelve null y valida los ticks', () => {
    const sim = makeSim();
    const timeline = createCheckpoints<State>({ interval: 10 });
    run(sim, 5);
    expect(restoreTo(sim, timeline, 3, inputsAt)).toBeNull();
    timeline.record(sim);
    expect(restoreTo(sim, timeline, 2, inputsAt)).toBeNull();
    expect(() => restoreTo(sim, timeline, -1, inputsAt)).toThrow(RangeError);
    expect(() => createCheckpoints({ interval: 0 })).toThrow(RangeError);
  });
});
