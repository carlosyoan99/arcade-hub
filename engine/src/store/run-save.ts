/**
 * Checkpoint persistente de una partida: semilla + snapshot completo.
 *
 * Restaurar exige recrear la simulación con la misma semilla y los mismos
 * plugins, y después `simulation.restore(snapshot)`. El slot guarda también
 * tick y hash para que el host pueda mostrar y verificar la continuación.
 */

import type { SimulationSnapshot } from '../core/simulation.js';
import { createSaveSlots, type SaveSlot } from './save-slots.js';
import { createStorage, type Store } from './storage.js';

export const RUN_SAVE_VERSION = 1;

export interface RunSaveData<S extends object> {
  readonly seed: number;
  readonly tick: number;
  readonly hash: string;
  readonly snapshot: SimulationSnapshot<S>;
}

export interface RunSnapshot<S extends object> extends RunSaveData<S> {
  readonly gameId: string;
}

export interface RunSaveOptions {
  readonly gameId: string;
  readonly store?: Store;
  readonly slot?: number;
}

export interface RunSave<S extends object> {
  readonly gameId: string;
  readonly slot: number;
  readonly available: boolean;
  read(): RunSnapshot<S> | null;
  write(data: RunSaveData<S>): SaveSlot<RunSnapshot<S>> | null;
  clear(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validación estructural; el checksum del slot detecta corrupción o edición. */
export function isRunSnapshot(value: unknown): value is RunSnapshot<object> {
  if (!isRecord(value)) return false;
  if (typeof value.gameId !== 'string' || value.gameId.length === 0) return false;
  if (!Number.isInteger(value.seed)) return false;
  if (!Number.isInteger(value.tick) || (value.tick as number) < 0) return false;
  if (typeof value.hash !== 'string' || value.hash.length === 0) return false;
  const snapshot = value.snapshot;
  if (!isRecord(snapshot)) return false;
  return (
    isRecord(snapshot.state) &&
    isRecord(snapshot.clock) &&
    typeof snapshot.rng === 'number' &&
    isRecord(snapshot.scheduler) &&
    isRecord(snapshot.actions) &&
    isRecord(snapshot.progression)
  );
}

export function createRunSave<S extends object>(options: RunSaveOptions): RunSave<S> {
  if (typeof options.gameId !== 'string' || options.gameId.trim().length === 0) {
    throw new RangeError('createRunSave: gameId es obligatorio');
  }
  const slot = options.slot ?? 1;
  if (!Number.isInteger(slot) || slot < 1) {
    throw new RangeError('createRunSave: slot debe ser un entero >= 1');
  }
  const store = options.store ?? createStorage();
  const slots = createSaveSlots<RunSnapshot<S>>({
    gameId: options.gameId,
    slots: slot,
    version: RUN_SAVE_VERSION,
    validate: (value): value is RunSnapshot<S> => isRunSnapshot(value),
    store,
  });

  return {
    gameId: options.gameId,
    slot,
    get available(): boolean {
      return store.available;
    },
    read(): RunSnapshot<S> | null {
      return slots.read(slot)?.data ?? null;
    },
    write(data: RunSaveData<S>): SaveSlot<RunSnapshot<S>> | null {
      return slots.write(slot, { gameId: options.gameId, ...data });
    },
    clear(): void {
      slots.remove(slot);
    },
  };
}
