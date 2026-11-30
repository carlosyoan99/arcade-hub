import { describe, expect, it } from 'vitest';
import { createGameSimulation } from '../src/game/adapter.js';
import { pongGame } from '../src/games/pong/game.js';
import type { InputFrame } from '../src/input/virtual.js';
import { createLockstep, type DesyncReport } from '../src/net/lockstep.js';

describe('net/lockstep — cinta por tick, delay y hashes', () => {
  it('aplica el delay local y publica el input con el tick destino', () => {
    const sent: { tick: number; actions: InputFrame }[] = [];
    const lockstep = createLockstep({
      players: ['p1', 'p2'],
      localId: 'p1',
      delay: 3,
      onInput: (tick, actions) => sent.push({ tick, actions }),
    });
    expect(lockstep.delay).toBe(3);
    expect(lockstep.submitLocal(5, ['p1Up', 'p1Up'])).toBe(8);
    expect(sent).toEqual([{ tick: 8, actions: ['p1Up'] }]);
  });

  it('entrega la cinta combinada solo cuando todos aportaron y hace stall si falta input', () => {
    const lockstep = createLockstep({ players: ['p1', 'p2'], localId: 'p1', delay: 2 });
    lockstep.submit('p1', 1, ['p1Up']);
    lockstep.submit('p2', 1, ['p2Down']);
    lockstep.submit('p1', 2, []);

    expect(lockstep.hasFrame(1)).toBe(true);
    expect(lockstep.advance(1)).toEqual(['p1Up', 'p2Down']);
    expect(lockstep.hasFrame(2)).toBe(false);
    expect(lockstep.advance(2)).toBeUndefined();

    lockstep.submit('p2', 2, ['serve']);
    expect(lockstep.advance(2)).toEqual(['serve']);
    expect(lockstep.advance(2)).toEqual(['serve']); // tick repetido devuelve la cinta
    expect(() => lockstep.advance(1)).toThrow(RangeError); // tick antiguo
    expect(() => lockstep.advance(0)).toThrow(RangeError);
  });

  it('replay de la misma cinta produce el mismo hash de simulación', () => {
    const run = (seed: number): string => {
      const simulation = createGameSimulation(pongGame, { seed });
      const lockstep = createLockstep({ players: ['p1', 'p2'], localId: 'p1', delay: 2 });
      for (let tick = 1; tick <= 120; tick++) {
        lockstep.submit('p1', tick, tick % 7 === 0 ? ['p1Up'] : []);
        lockstep.submit('p2', tick, tick % 5 === 0 ? ['p2Down'] : []);
        const tape = lockstep.advance(tick);
        expect(tape).toBeDefined();
        simulation.tick(tape ?? []);
      }
      return simulation.hash();
    };

    const first = run(4242);
    expect(first).toBe(run(4242));
    expect(first).not.toBe(run(9001));
  });

  it('compara hashes cada N ticks y reporta desync una sola vez', () => {
    const reports: DesyncReport[] = [];
    const lockstep = createLockstep({
      players: ['p1', 'p2'],
      localId: 'p1',
      hashInterval: 10,
      onDesync: (report) => reports.push(report),
    });

    lockstep.recordHash('p1', 10, '10:1:aaa');
    lockstep.recordHash('p2', 10, '10:1:aaa');
    expect(lockstep.checkHashes(10)).toBeUndefined();
    expect(lockstep.checkHashes(11)).toBeUndefined();

    lockstep.recordHash('p1', 20, '20:2:aaa');
    lockstep.recordHash('p2', 20, '20:2:bbb');
    const report = lockstep.checkHashes(20);
    expect(report?.tick).toBe(20);
    expect(report?.hashes).toEqual([
      { from: 'p1', value: '20:2:aaa' },
      { from: 'p2', value: '20:2:bbb' },
    ]);
    expect(lockstep.checkHashes(20)).toBeUndefined();
    expect(reports).toHaveLength(1);
  });

  it('mantiene los hashes acotados aunque todos coincidan (R4)', () => {
    const lockstep = createLockstep({
      players: ['p1', 'p2'],
      localId: 'p1',
      hashInterval: 10,
    });
    for (let tick = 10; tick <= 2000; tick += 10) {
      lockstep.recordHash('p1', tick, `${tick}:aaa`);
      lockstep.recordHash('p2', tick, `${tick}:aaa`);
      expect(lockstep.checkHashes(tick)).toBeUndefined();
      expect(lockstep.hashTicks).toBeLessThanOrEqual(2 + 2);
    }
  });

  it('reset limpia cinta, hashes y reportes conservando el roster (R5/R6)', () => {
    const reports: DesyncReport[] = [];
    const lockstep = createLockstep({
      players: ['p1', 'p2'],
      localId: 'p1',
      hashInterval: 10,
      onDesync: (report) => reports.push(report),
    });

    lockstep.submit('p1', 1, ['up']);
    lockstep.submit('p2', 1, []);
    expect(lockstep.hasFrame(1)).toBe(true);
    lockstep.recordHash('p1', 10, '10:aaa');
    lockstep.recordHash('p2', 10, '10:bbb');
    expect(lockstep.checkHashes(10)?.tick).toBe(10);

    lockstep.reset();

    expect(lockstep.players()).toEqual(['p1', 'p2']);
    expect(lockstep.hasFrame(1)).toBe(false);
    expect(lockstep.hashTicks).toBe(0);
    expect(lockstep.advance(0)).toBeUndefined();
    lockstep.submit('p1', 0, []);
    lockstep.submit('p2', 0, []);
    expect(lockstep.advance(0)).toEqual([]);
    lockstep.recordHash('p1', 10, '10:ccc');
    lockstep.recordHash('p2', 10, '10:ddd');
    expect(lockstep.checkHashes(10)?.tick).toBe(10);
    expect(reports).toHaveLength(2);
  });

  it('alignBase alinea la base con el tick de la sala sin retroceder', () => {
    const lockstep = createLockstep({ players: ['p1'], localId: 'p1' });
    lockstep.submit('p1', 0, []);
    expect(lockstep.advance(0)).toEqual([]); // lastAdvanced = 0

    lockstep.alignBase(8); // base local → 7
    expect(() => lockstep.advance(6)).toThrow(RangeError);
    lockstep.alignBase(2); // nunca retrocede
    expect(() => lockstep.advance(6)).toThrow(RangeError);
  });

  it('con el tick de peer-joined, dos clientes con lastAdvanced distinto convergen', () => {
    const joinTick = 8;
    const makeClient = (advanced: number) => {
      const lockstep = createLockstep({
        players: ['p1', 'p2'],
        localId: 'p1',
        delay: 3,
        hashInterval: 10,
      });
      for (let tick = 0; tick < advanced; tick++) {
        lockstep.submit('p1', tick, []);
        lockstep.submit('p2', tick, []);
        lockstep.advance(tick);
      }
      return lockstep;
    };
    // A lleva 8 ticks de cinta; B solo 2 (latencia/stall distinta).
    const a = makeClient(8);
    const b = makeClient(2);
    for (const lockstep of [a, b]) {
      lockstep.alignBase(joinTick);
      lockstep.addPlayer('p3', joinTick);
      // Ambos comparten base: ningún tick anterior al ingreso es avanzable.
      expect(() => lockstep.advance(joinTick - 2)).toThrow(RangeError);
    }

    const simA = createGameSimulation(pongGame, { seed: 4242 });
    const simB = createGameSimulation(pongGame, { seed: 4242 });
    const tapes: InputFrame[] = [];
    for (let tick = joinTick + 1; tick <= joinTick + 12; tick++) {
      for (const lockstep of [a, b]) {
        lockstep.submit('p1', tick, tick % 4 === 0 ? ['p1Up'] : []);
        lockstep.submit('p2', tick, []);
        lockstep.submit('p3', tick, tick % 3 === 0 ? ['p2Down'] : []);
      }
      const tapeA = a.advance(tick);
      const tapeB = b.advance(tick);
      expect(tapeA).toBeDefined();
      expect(tapeA).toEqual(tapeB);
      tapes.push(tapeA ?? []);
      simA.tick(tapeA ?? []);
      simB.tick(tapeB ?? []);
      if (tick % 10 === 0) {
        expect(simA.hash()).toBe(simB.hash());
      }
    }
    expect(tapes).toHaveLength(12);
    expect(simA.hash()).toBe(simB.hash());
  });

  it('soporta jugadores que llegan tarde y eliminar jugadores', () => {
    const lockstep = createLockstep({ players: ['p1'], localId: 'p1' });
    lockstep.addPlayer('p2', 3);
    expect(lockstep.players()).toEqual(['p1', 'p2']);
    lockstep.submit('p1', 2, []);
    expect(lockstep.advance(2)).toEqual([]); // p2 aún no había entrado
    lockstep.submit('p1', 3, []);
    lockstep.submit('p2', 3, ['serve']);
    expect(lockstep.advance(3)).toEqual(['serve']);
    lockstep.removePlayer('p2');
    expect(lockstep.players()).toEqual(['p1']);
  });
});
