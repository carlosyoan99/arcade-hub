/**
 * Checkpoints periódicos de una simulación: bases para seek en replays largos.
 *
 * Un checkpoint es un snapshot completo + hash, así que restaurar es exacto.
 * No usa reloj real, ni azar, ni DOM: el host decide cuándo llamar a `record`
 * (normalmente después de cada tick) y de dónde salen los inputs al rebobinar.
 */

import type { InputFrame } from '../input/virtual.js';
import type { Simulation, SimulationSnapshot } from './simulation.js';

export interface Checkpoint<S extends object> {
  readonly tick: number;
  readonly hash: string;
  readonly snapshot: SimulationSnapshot<S>;
}

export interface CheckpointOptions {
  /** Cada cuántos ticks se conserva uno. Entero positivo. */
  readonly interval: number;
  /** Máximo de checkpoints; al superarlo se descartan los más antiguos. */
  readonly max?: number;
}

export interface CheckpointRestore {
  /** Tick del checkpoint desde el que se rebobinó. */
  readonly from: number;
  readonly tick: number;
  readonly hash: string;
  /** `null` si no se pidió verificar; si no, si el hash coincide. */
  readonly verified: boolean | null;
}

export interface CheckpointTimeline<S extends object> {
  readonly interval: number;
  /** Guarda el tick actual si toca por intervalo. Idempotente por tick. */
  record(sim: Simulation<S>): Checkpoint<S> | null;
  at(tick: number): Checkpoint<S> | undefined;
  /** Checkpoint con el mayor tick <= `tick`; `undefined` si no hay ninguno. */
  nearest(tick: number): Checkpoint<S> | undefined;
  all(): readonly Checkpoint<S>[];
  /** Conserva los `keep` más recientes; devuelve cuántos eliminó. */
  prune(keep: number): number;
  size(): number;
  clear(): void;
}

function checkInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} debe ser un entero no negativo`);
  }
}

export function createCheckpoints<S extends object>(
  options: CheckpointOptions,
): CheckpointTimeline<S> {
  checkInteger(options.interval, 'interval');
  if (options.interval === 0) throw new RangeError('interval debe ser mayor que 0');
  if (options.max !== undefined) checkInteger(options.max, 'max');
  const interval = options.interval;
  const max = options.max;
  const checkpoints: Checkpoint<S>[] = [];

  function prune(keep: number): number {
    checkInteger(keep, 'keep');
    const remove = Math.max(0, checkpoints.length - keep);
    if (remove > 0) checkpoints.splice(0, remove);
    return remove;
  }

  return {
    interval,
    record(sim: Simulation<S>): Checkpoint<S> | null {
      const tick = sim.clock.tick;
      if (tick % interval !== 0) return null;
      if (checkpoints.some((checkpoint) => checkpoint.tick === tick)) return null;
      const checkpoint: Checkpoint<S> = {
        tick,
        hash: sim.hash(),
        snapshot: sim.snapshot(),
      };
      checkpoints.push(checkpoint);
      checkpoints.sort((a, b) => a.tick - b.tick);
      if (max !== undefined && checkpoints.length > max) prune(max);
      return checkpoint;
    },
    at(tick: number): Checkpoint<S> | undefined {
      return checkpoints.find((checkpoint) => checkpoint.tick === tick);
    },
    nearest(tick: number): Checkpoint<S> | undefined {
      let found: Checkpoint<S> | undefined;
      for (const checkpoint of checkpoints) {
        if (checkpoint.tick <= tick) found = checkpoint;
        else break;
      }
      return found;
    },
    all(): readonly Checkpoint<S>[] {
      return checkpoints.map((checkpoint) => checkpoint);
    },
    prune,
    size(): number {
      return checkpoints.length;
    },
    clear(): void {
      checkpoints.length = 0;
    },
  };
}

/**
 * Restaura el checkpoint más cercano <= `tick` y re-simula hasta él con la
 * cinta de inputs. Devuelve `null` si no hay checkpoint anterior (no se puede
 * rebobinar antes del primero guardado).
 *
 * `expectedHash` permite detectar un replay roto: no lanza, informa en
 * `verified` para que el llamador decida.
 */
export function restoreTo<S extends object>(
  sim: Simulation<S>,
  timeline: CheckpointTimeline<S>,
  tick: number,
  inputsAt: (tick: number) => InputFrame,
  expectedHash?: string,
): CheckpointRestore | null {
  checkInteger(tick, 'tick');
  const base = timeline.nearest(tick);
  if (base === undefined) return null;
  sim.restore(base.snapshot);
  while (sim.clock.tick < tick) {
    sim.tick(inputsAt(sim.clock.tick + 1));
  }
  const hash = sim.hash();
  return {
    from: base.tick,
    tick: sim.clock.tick,
    hash,
    verified: expectedHash === undefined ? null : hash === expectedHash,
  };
}

/** Alias explícito de `restoreTo`: seek de playback (saltar a un tick). */
export const seekTo = restoreTo;
