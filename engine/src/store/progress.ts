/** Contadores declarativos versionados, derivados de eventos del motor. */

import { createStorage, type Store, type StorageSchema } from './storage.js';

export const PROGRESS_VERSION = 1;

export type CounterTable = Record<string, number>;

export function isCounterTable(value: unknown): value is CounterTable {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  for (const [key, entry] of Object.entries(value)) {
    if (key.length === 0) return false;
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0) return false;
  }
  return true;
}

export function progressSchema(gameId: string): StorageSchema<CounterTable> {
  return {
    key: `arcade.progress.${gameId}`,
    version: PROGRESS_VERSION,
    validate: isCounterTable,
    migrate(value: unknown): CounterTable | null {
      // v0 guardaba la tabla sin sobre; se acepta solo si ya es válida.
      return isCounterTable(value) ? value : null;
    },
  };
}

export interface Counters {
  readonly key: string;
  all(): Readonly<CounterTable>;
  bump(name: string, amount?: number): number;
  /** Reemplazo atómico, usado por restore() del servicio de progreso. */
  replace(table: CounterTable): void;
  reset(): void;
}

export function createCounters(options: { gameId: string; store?: Store }): Counters {
  if (!options.gameId) throw new RangeError('createCounters: gameId es obligatorio');
  const store = options.store ?? createStorage();
  const schema = progressSchema(options.gameId);
  let table: CounterTable = { ...(store.load(schema) ?? {}) };

  function write(next: CounterTable): boolean {
    if (Object.keys(next).length === 0) {
      store.remove(schema.key);
      table = {};
      return true;
    }
    if (!store.save(schema, next)) return false;
    table = { ...next };
    return true;
  }

  return {
    key: schema.key,
    all(): Readonly<CounterTable> {
      return { ...table };
    },
    bump(name: string, amount = 1): number {
      const previous = table[name] ?? 0;
      if (name.length === 0 || !Number.isFinite(amount) || amount <= 0) return previous;
      const next = previous + amount;
      if (!Number.isFinite(next)) return previous;
      return write({ ...table, [name]: next }) ? next : previous;
    },
    replace(next: CounterTable): void {
      if (!isCounterTable(next)) return;
      write(next);
    },
    reset(): void {
      write({});
    },
  };
}
