import { describe, expect, it } from 'vitest';
import {
  createNoopRemoteSync,
  type RemoteSnapshot,
  type RemoteSyncAdapter,
} from '../src/store/remote-sync.js';
import { createSaveSlots, saveSlotChecksum } from '../src/store/save-slots.js';
import { createStorage, memoryStorage } from '../src/store/storage.js';

interface Profile {
  readonly name: string;
  readonly level: number;
}

function isProfile(value: unknown): value is Profile {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === 'string' &&
    typeof candidate.level === 'number' &&
    Number.isFinite(candidate.level)
  );
}

function setup() {
  const memory = memoryStorage();
  const store = createStorage(memory);
  const slots = createSaveSlots<Profile>({
    gameId: 'tetris',
    slots: 3,
    validate: isProfile,
    store,
  });
  return { memory, store, slots };
}

describe('slots de guardado', () => {
  it('escribe, lee y lista con checksum y marca del host', () => {
    const { slots } = setup();
    const written = slots.write(1, { name: 'Neo', level: 2 }, { savedAt: 1000 });
    expect(written).not.toBeNull();
    expect(written?.checksum).toBe(saveSlotChecksum('tetris', 1, 1, { name: 'Neo', level: 2 }));
    expect(slots.read(1)).toEqual(written);
    expect(slots.read(2)).toBeNull();
    expect(slots.list().map((slot) => slot.slot)).toEqual([1]);
    expect(() => slots.write(4, { name: 'X', level: 1 })).toThrow(RangeError);
    expect(() => slots.read(0)).toThrow(RangeError);
    expect(slots.write(2, { name: 'X' } as unknown as Profile)).toBeNull();
    slots.remove(1);
    expect(slots.read(1)).toBeNull();
  });

  it('rechaza un slot manipulado aunque el JSON sea válido', () => {
    const { memory, slots } = setup();
    const written = slots.write(1, { name: 'Neo', level: 2 });
    expect(written).not.toBeNull();
    if (written === null) return;
    memory.set(
      'arcade.saves.tetris.1',
      JSON.stringify({ v: 1, data: { ...written, data: { name: 'Hack', level: 99 } } }),
    );
    expect(slots.read(1)).toBeNull();
  });

  it('envuelve datos legacy sin sobre y migra versiones de datos', () => {
    const memory = memoryStorage({ 'arcade.saves.tetris.1': JSON.stringify({ name: 'Old', level: 1 }) });
    const store = createStorage(memory);
    const slots = createSaveSlots<Profile>({ gameId: 'tetris', slots: 1, validate: isProfile, store });
    expect(slots.read(1)).toEqual({
      slot: 1,
      gameId: 'tetris',
      version: 1,
      savedAt: 0,
      checksum: saveSlotChecksum('tetris', 1, 1, { name: 'Old', level: 1 }),
      data: { name: 'Old', level: 1 },
    });

    const v2 = createSaveSlots<Profile>({
      gameId: 'tetris',
      slots: 1,
      validate: isProfile,
      store,
      version: 2,
      migrate: (value, fromVersion) =>
        fromVersion === 1 && isProfile(value) ? { name: value.name, level: value.level + 10 } : null,
    });
    expect(v2.read(1)?.data).toEqual({ name: 'Old', level: 11 });
    expect(v2.read(1)?.version).toBe(2);
    expect(v2.read(1)?.checksum).toBe(saveSlotChecksum('tetris', 1, 2, { name: 'Old', level: 11 }));

    const v3 = createSaveSlots<Profile>({
      gameId: 'tetris',
      slots: 1,
      validate: isProfile,
      store,
      version: 3,
    });
    expect(v3.read(1)).toBeNull();
  });

  it('exporta e importa snapshots con verificación de checksum', () => {
    const source = setup();
    source.slots.write(1, { name: 'Ana', level: 4 }, { savedAt: 50 });
    const snapshot = source.slots.exportSnapshot();
    expect(snapshot.slots).toHaveLength(1);
    expect(snapshot.gameId).toBe('tetris');

    const target = setup();
    expect(target.slots.importSnapshot(snapshot)).toBe(1);
    expect(target.slots.read(1)?.data).toEqual({ name: 'Ana', level: 4 });
    expect(target.slots.exportSnapshot()).toEqual(snapshot);

    const tampered: RemoteSnapshot = {
      ...snapshot,
      slots: [{ ...snapshot.slots[0]!, checksum: 'malo' }],
    };
    expect(setup().slots.importSnapshot(tampered)).toBe(0);
    expect(() =>
      setup().slots.importSnapshot({ ...snapshot, gameId: 'pong' }),
    ).toThrow(RangeError);
    expect(() =>
      setup().slots.importSnapshot({ ...snapshot, format: 'otro' as unknown as RemoteSnapshot['format'] }),
    ).toThrow(RangeError);
  });

  it('sincroniza con un adaptador: sesión, conflicto y push', async () => {
    const local = setup();
    local.slots.write(1, { name: 'Local', level: 1 });

    const remoteSource = setup();
    remoteSource.slots.write(2, { name: 'Remoto', level: 9 });
    const remote = remoteSource.slots.exportSnapshot();

    const pushed: RemoteSnapshot[] = [];
    let signedOut = false;
    const adapter: RemoteSyncAdapter = {
      async signIn() {
        return signedOut ? null : 'user-1';
      },
      async signOut() {},
      async push(snapshot) {
        pushed.push(snapshot);
        return true;
      },
      async pull() {
        return remote;
      },
      resolveConflict(_localSnapshot, remoteSnapshot) {
        return remoteSnapshot;
      },
    };

    const result = await local.slots.sync(adapter);
    expect(result).toEqual({ status: 'merged', userId: 'user-1', slotsImported: 1, pushed: true });
    expect(local.slots.read(2)?.data).toEqual({ name: 'Remoto', level: 9 });
    expect(local.slots.read(1)).not.toBeNull();
    expect(pushed).toHaveLength(1);
    expect(pushed[0]?.slots).toHaveLength(2);

    signedOut = true;
    expect(await local.slots.sync(adapter)).toEqual({
      status: 'signed-out',
      userId: null,
      slotsImported: 0,
      pushed: false,
    });
    expect(await local.slots.sync(createNoopRemoteSync())).toEqual({
      status: 'signed-out',
      userId: null,
      slotsImported: 0,
      pushed: false,
    });
  });

  it('sin copia remota sube la local', async () => {
    const { slots } = setup();
    slots.write(1, { name: 'Solo', level: 3 });
    const adapter: RemoteSyncAdapter = {
      async signIn() {
        return 'user-2';
      },
      async signOut() {},
      async push() {
        return true;
      },
      async pull() {
        return null;
      },
      resolveConflict(localSnapshot) {
        return localSnapshot;
      },
    };
    const result = await slots.sync(adapter);
    expect(result.status).toBe('pushed');
    expect(result.pushed).toBe(true);
  });
});
