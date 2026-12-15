/**
 * Slots de guardado versionados por juego, con migración y checksum.
 *
 * La persistencia es local por ahora. `sync()` acepta un `RemoteSyncAdapter`
 * (`store/remote-sync.ts`) y la implementación por defecto no hace nada: la
 * sincronización real con Supabase requiere credenciales y RLS del proyecto.
 * Nada de esto entra en el hash de simulación.
 */

import { createStateOps } from '../core/state.js';
import {
  createNoopRemoteSync,
  REMOTE_SNAPSHOT_FORMAT,
  type RemoteSlot,
  type RemoteSnapshot,
  type RemoteSyncAdapter,
} from './remote-sync.js';
import { createStorage, type Store, type StorageSchema } from './storage.js';

/** Versión del contenedor de slot (el sobre de `store/`). */
export const SAVE_SLOTS_VERSION = 1;
/** Identificador del slot exportado/importado. */
export const SAVE_SLOT_FORMAT = 'arcade-save-slot';

export interface SaveSlot<T> {
  readonly slot: number;
  readonly gameId: string;
  /** Versión de los datos (migrable con `options.migrate`). */
  readonly version: number;
  /** Marca del host; por defecto 0 para no leer el reloj dentro del motor. */
  readonly savedAt: number;
  readonly checksum: string;
  readonly data: T;
}

export interface SaveSlotsOptions<T> {
  readonly gameId: string;
  /** Número de slots; se indexan de 1 a `slots`. */
  readonly slots: number;
  readonly validate: (value: unknown) => value is T;
  readonly migrate?: (value: unknown, fromVersion: number) => T | null;
  readonly store?: Store;
  /** Versión de los datos guardados. Por defecto la del contenedor. */
  readonly version?: number;
}

export interface SaveWriteOptions {
  /** Marca temporal del host (ms). Por defecto 0: el motor no lee el reloj. */
  readonly savedAt?: number;
}

export type SaveSyncStatus = 'signed-out' | 'pulled' | 'merged' | 'pushed' | 'failed';

export interface SaveSyncResult {
  readonly status: SaveSyncStatus;
  readonly userId: string | null;
  readonly slotsImported: number;
  readonly pushed: boolean;
}

export interface SaveSlots<T> {
  readonly gameId: string;
  readonly slotCount: number;
  readonly version: number;
  read(slot: number): SaveSlot<T> | null;
  /** Devuelve el slot escrito, o `null` si el dato es inválido o no hay store. */
  write(slot: number, data: T, options?: SaveWriteOptions): SaveSlot<T> | null;
  remove(slot: number): void;
  list(): readonly SaveSlot<T>[];
  exportSnapshot(): RemoteSnapshot;
  /** Importa un snapshot remoto válido; devuelve cuántos slots escribió. */
  importSnapshot(snapshot: RemoteSnapshot): number;
  sync(adapter?: RemoteSyncAdapter): Promise<SaveSyncResult>;
}

const slotOps = createStateOps<Record<string, unknown>>();

/** Checksum estable de un slot; detecta corrupción y ediciones manuales. */
export function saveSlotChecksum(
  gameId: string,
  slot: number,
  version: number,
  data: unknown,
): string {
  return slotOps.hash({ format: SAVE_SLOT_FORMAT, gameId, slot, version, data });
}

function slotKey(gameId: string, slot: number): string {
  return `arcade.saves.${gameId}.${slot}`;
}

function checkSlot(slot: number, count: number): void {
  if (!Number.isInteger(slot) || slot < 1 || slot > count) {
    throw new RangeError(`slot fuera de rango: ${String(slot)} (1..${count})`);
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createSaveSlots<T>(options: SaveSlotsOptions<T>): SaveSlots<T> {
  const { gameId } = options;
  if (typeof gameId !== 'string' || gameId.trim().length === 0) {
    throw new RangeError('createSaveSlots: gameId es obligatorio');
  }
  if (!Number.isInteger(options.slots) || options.slots < 1) {
    throw new RangeError('createSaveSlots: slots debe ser un entero >= 1');
  }
  const count = options.slots;
  const version = options.version ?? SAVE_SLOTS_VERSION;
  if (!Number.isInteger(version) || version < 1) {
    throw new RangeError('createSaveSlots: version debe ser un entero >= 1');
  }
  const store = options.store ?? createStorage();
  const validate = options.validate;
  const migrate = options.migrate;

  function envelopeSchema(slot: number): StorageSchema<SaveSlot<T>> {
    return {
      key: slotKey(gameId, slot),
      version: SAVE_SLOTS_VERSION,
      validate(value: unknown): value is SaveSlot<T> {
        if (!isPlainRecord(value)) return false;
        return (
          value.slot === slot &&
          value.gameId === gameId &&
          typeof value.version === 'number' &&
          Number.isInteger(value.version) &&
          value.version >= 1 &&
          typeof value.savedAt === 'number' &&
          Number.isFinite(value.savedAt) &&
          typeof value.checksum === 'string'
        );
      },
      migrate(value: unknown): SaveSlot<T> | null {
        // Sin envoltorio de slot, el dato es legacy y equivale a la versión 1.
        // Se envuelve con ESA versión (no con la del llamador) para que la
        // migración de datos de `read()` siga teniendo lugar.
        if (!validate(value)) return null;
        return {
          slot,
          gameId,
          version: 1,
          savedAt: 0,
          checksum: saveSlotChecksum(gameId, slot, 1, value),
          data: value,
        };
      },
    };
  }

  function read(slot: number): SaveSlot<T> | null {
    checkSlot(slot, count);
    const stored = store.load(envelopeSchema(slot));
    if (stored === null) return null;
    // Un dato de una versión futura no se interpreta.
    if (stored.version > version) return null;
    if (stored.checksum !== saveSlotChecksum(gameId, slot, stored.version, stored.data)) {
      return null;
    }
    if (stored.version === version) {
      return validate(stored.data) ? stored : null;
    }
    if (migrate === undefined) return null;
    let migrated: T | null;
    try {
      migrated = migrate(stored.data, stored.version);
    } catch {
      return null;
    }
    if (migrated === null || !validate(migrated)) return null;
    return {
      slot,
      gameId,
      version,
      savedAt: stored.savedAt,
      checksum: saveSlotChecksum(gameId, slot, version, migrated),
      data: migrated,
    };
  }

  function write(slot: number, data: T, writeOptions: SaveWriteOptions = {}): SaveSlot<T> | null {
    checkSlot(slot, count);
    if (!validate(data)) return null;
    const savedAt = writeOptions.savedAt ?? 0;
    if (!Number.isFinite(savedAt) || savedAt < 0) return null;
    const entry: SaveSlot<T> = {
      slot,
      gameId,
      version,
      savedAt,
      checksum: saveSlotChecksum(gameId, slot, version, data),
      data,
    };
    return store.save(envelopeSchema(slot), entry) ? entry : null;
  }

  function list(): readonly SaveSlot<T>[] {
    const result: SaveSlot<T>[] = [];
    for (let slot = 1; slot <= count; slot++) {
      const entry = read(slot);
      if (entry !== null) result.push(entry);
    }
    return result;
  }

  function exportSnapshot(): RemoteSnapshot {
    const slots: RemoteSlot[] = list().map((entry) => ({
      slot: entry.slot,
      key: slotKey(gameId, entry.slot),
      lastPlayed: entry.savedAt,
      checksum: entry.checksum,
      data: entry.data,
    }));
    return {
      format: REMOTE_SNAPSHOT_FORMAT,
      version: SAVE_SLOTS_VERSION,
      gameId,
      slots,
    };
  }

  function importSnapshot(snapshot: RemoteSnapshot): number {
    if (snapshot.format !== REMOTE_SNAPSHOT_FORMAT) {
      throw new RangeError('importSnapshot: formato de snapshot desconocido');
    }
    if (snapshot.gameId !== gameId) {
      throw new RangeError(
        `importSnapshot: snapshot de "${snapshot.gameId}" no aplica a "${gameId}"`,
      );
    }
    if (!Number.isInteger(snapshot.version) || snapshot.version > SAVE_SLOTS_VERSION) {
      return 0;
    }
    let imported = 0;
    for (const remote of snapshot.slots) {
      if (!Number.isInteger(remote.slot) || remote.slot < 1 || remote.slot > count) continue;
      if (remote.checksum !== saveSlotChecksum(gameId, remote.slot, version, remote.data)) {
        continue;
      }
      if (!validate(remote.data)) continue;
      const entry: SaveSlot<T> = {
        slot: remote.slot,
        gameId,
        version,
        savedAt: Number.isFinite(remote.lastPlayed) ? remote.lastPlayed : 0,
        checksum: remote.checksum,
        data: remote.data,
      };
      if (store.save(envelopeSchema(remote.slot), entry)) imported += 1;
    }
    return imported;
  }

  async function sync(adapter: RemoteSyncAdapter = createNoopRemoteSync()): Promise<SaveSyncResult> {
    const userId = await adapter.signIn();
    if (userId === null) {
      return { status: 'signed-out', userId: null, slotsImported: 0, pushed: false };
    }
    const remote = await adapter.pull(userId);
    const local = exportSnapshot();
    if (remote === null) {
      const pushed = await adapter.push(local);
      return { status: pushed ? 'pushed' : 'failed', userId, slotsImported: 0, pushed };
    }
    // `resolveConflict` es puro: el adaptador decide, nunca lo hace la red.
    const merged = adapter.resolveConflict(local, remote);
    const slotsImported = importSnapshot(merged);
    const pushed = await adapter.push(exportSnapshot());
    return {
      status: slotsImported > 0 ? 'merged' : 'pulled',
      userId,
      slotsImported,
      pushed,
    };
  }

  return {
    gameId,
    slotCount: count,
    version,
    read,
    write,
    remove(slot: number): void {
      checkSlot(slot, count);
      store.remove(slotKey(gameId, slot));
    },
    list,
    exportSnapshot,
    importSnapshot,
    sync,
  };
}
