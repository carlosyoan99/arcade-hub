import { describe, expect, it } from 'vitest';
import { createSimulation } from '../src/core/simulation.js';
import { createEntityRegistry } from '../src/sim/entity-registry.js';
import { createSpatialHash } from '../src/sim/spatial.js';
import { createWorld, ENTITY_BOX, worldPlugin, WORLD_SERVICE } from '../src/sim/world.js';

describe('registro de entidades', () => {
  it('asigna ids estables, no reutiliza y ordena por id', () => {
    const registry = createEntityRegistry();
    const a = registry.create({ pos: { x: 1, y: 2 } });
    const b = registry.create();
    expect([a, b]).toEqual([1, 2]);
    expect(registry.destroy(a)).toBe(true);
    expect(registry.destroy(a)).toBe(false);
    expect(registry.create()).toBe(3);
    expect(registry.ids()).toEqual([2, 3]);
    expect(registry.get<{ x: number }>(a, 'pos')).toBeUndefined();
  });

  it('componentes son copias planas y rechazan funciones', () => {
    const registry = createEntityRegistry();
    const id = registry.create({ pos: { x: 0, y: 0 } });
    const pos = registry.get<{ x: number; y: number }>(id, 'pos');
    expect(pos).toEqual({ x: 0, y: 0 });
    if (pos !== undefined) pos.x = 99;
    expect(registry.get<{ x: number }>(id, 'pos')?.x).toBe(0);
    expect(() => registry.set(id, 'bad', () => 1)).toThrow(TypeError);
    expect(() => registry.set(id, 'bad', undefined)).toThrow(TypeError);
  });

  it('snapshot/restore conserva nextId y componentes', () => {
    const registry = createEntityRegistry();
    const id = registry.create({ tag: 'player', hp: 3 });
    registry.create({ tag: 'enemy' });
    registry.destroy(id);
    const snapshot = registry.snapshot();
    expect(snapshot.nextId).toBe(3);
    expect(snapshot.entities.map((entry) => entry.id)).toEqual([2]);

    const other = createEntityRegistry();
    other.restore(snapshot);
    expect(other.nextId).toBe(3);
    expect(other.create({ tag: 'new' })).toBe(3);
    expect(other.components(2)).toEqual({ tag: 'enemy' });
  });

  it('restore rechaza ids duplicados o fuera de rango', () => {
    const registry = createEntityRegistry();
    expect(() =>
      registry.restore({
        nextId: 1,
        entities: [{ id: 1, components: { a: 1 } }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      registry.restore({
        nextId: 5,
        entities: [
          { id: 2, components: {} },
          { id: 2, components: {} },
        ],
      }),
    ).toThrow(RangeError);
  });
});

describe('índice espacial', () => {
  it('consulta por rect y círculo, sin falsos positivos y ordenado', () => {
    const hash = createSpatialHash(10);
    hash.insert(3, { x: 0, y: 0, w: 5, h: 5 });
    hash.insert(1, { x: 20, y: 20, w: 5, h: 5 });
    hash.insert(2, { x: 100, y: 100, w: 5, h: 5 });
    expect(hash.query({ x: -1, y: -1, w: 8, h: 8 })).toEqual([3]);
    expect(hash.query({ x: 0, y: 0, w: 200, h: 200 })).toEqual([1, 2, 3]);
    expect(hash.queryCircle(2, 2, 5)).toEqual([3]);
    expect(hash.queryCircle(50, 50, 10)).toEqual([]);
    hash.remove(1);
    expect(hash.size()).toBe(2);
    expect(hash.snapshot().map((entry) => entry.id)).toEqual([2, 3]);
  });
});

describe('mundo por chunks', () => {
  it('guarda tiles en chunks, los elimina al quedar vacíos y snapshotea', () => {
    const world = createWorld({ chunkSize: 4 });
    world.setTile(0, 0, 1);
    world.setTile(5, -1, 2);
    expect(world.getTile(5, -1)).toBe(2);
    expect(world.getTile(99, 99)).toBe(0);
    expect(world.chunkCoords()).toEqual([
      { cx: 1, cy: -1 },
      { cx: 0, cy: 0 },
    ]);
    expect(world.tileCount()).toBe(2);

    world.fillTiles({ col: 0, row: 0, cols: 2, rows: 2 }, 7);
    expect(world.tileCount()).toBe(5);
    world.setTile(5, -1, 0);
    expect(world.chunkCoords()).toEqual([{ cx: 0, cy: 0 }]);

    const snapshot = world.snapshot();
    const other = createWorld({ chunkSize: 4 });
    other.restore(snapshot);
    expect(other.getTile(1, 1)).toBe(7);
    expect(other.tileCount()).toBe(4);
    expect(other.snapshot()).toEqual(world.snapshot());
  });

  it('rechaza chunkSize incompatible y tiles no finitos', () => {
    const world = createWorld({ chunkSize: 4 });
    expect(() => createWorld({ chunkSize: 0 })).toThrow(RangeError);
    expect(() => world.setTile(0, 0, Number.NaN)).toThrow(TypeError);
    const other = createWorld({ chunkSize: 8 });
    expect(() => other.restore(world.snapshot())).toThrow(RangeError);
  });

  it('culling por rect sobre el componente box, ordenado y actualizado', () => {
    const world = createWorld({ chunkSize: 16, spatialCellSize: 32 });
    const far = world.entities.create({ [ENTITY_BOX]: { x: 500, y: 500, w: 10, h: 10 } });
    const near = world.entities.create({ [ENTITY_BOX]: { x: 10, y: 10, w: 10, h: 10 } });
    expect(world.visible({ x: 0, y: 0, w: 100, h: 100 })).toEqual([near]);
    expect(world.visible({ x: 0, y: 0, w: 1000, h: 1000 })).toEqual([far, near]);

    world.entities.set(near, ENTITY_BOX, { x: -100, y: -100, w: 4, h: 4 });
    expect(world.visible({ x: 0, y: 0, w: 100, h: 100 })).toEqual([]);
    world.entities.destroy(far);
    expect(world.visible({ x: 0, y: 0, w: 1000, h: 1000 })).toEqual([]);
  });

  it('el plugin expone el mundo como servicio', () => {
    const plugin = worldPlugin({ chunkSize: 8 });
    const simulation = createSimulation({ seed: 1, plugins: [plugin], init: () => ({}), step: () => {} });
    const world = simulation.services.get<ReturnType<typeof createWorld>>(WORLD_SERVICE);
    world.setTile(2, 2, 5);
    expect(world.getTile(2, 2)).toBe(5);
    expect(plugin.id).toBe(WORLD_SERVICE);
  });
});
