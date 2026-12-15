/**
 * Mundo 2D del motor: tilemap por chunks + entidades con ids estables.
 *
 * Todo es datos planos y determinista: nada de DOM, reloj real ni `Math.random`.
 * `snapshot()` cubre chunks y entidades, de modo que una run puede guardarse y
 * restaurarse sin reconstruir el nivel a mano. El índice espacial es derivado y
 * se reconstruye solo cuando el registro de entidades cambia.
 */

import type { EnginePlugin, PluginAPI } from '../core/plugins.js';
import {
  createEntityRegistry,
  type EntityId,
  type EntityRegistry,
  type EntityRegistrySnapshot,
} from './entity-registry.js';
import { createSpatialHash, type SpatialRect } from './spatial.js';

export const WORLD_SERVICE = 'world';
/** Nombre del componente que sitúa una entidad en el mundo. */
export const ENTITY_BOX = 'box';
export const DEFAULT_CHUNK_SIZE = 32;
export const DEFAULT_SPATIAL_CELL_SIZE = 64;

export interface EntityBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface WorldChunk {
  readonly cx: number;
  readonly cy: number;
  /** `chunkSize²` celdas en orden fila-mayor. */
  readonly tiles: readonly number[];
}

export interface WorldSnapshot {
  readonly chunkSize: number;
  readonly chunks: readonly WorldChunk[];
  readonly entities: EntityRegistrySnapshot;
}

export interface WorldOptions {
  readonly chunkSize?: number;
  readonly spatialCellSize?: number;
}

export interface TileRect {
  readonly col: number;
  readonly row: number;
  readonly cols: number;
  readonly rows: number;
}

export interface World {
  readonly chunkSize: number;
  readonly entities: EntityRegistry;
  getTile(col: number, row: number): number;
  setTile(col: number, row: number, value: number): void;
  /** Rellena un rectángulo en coordenadas de tile. */
  fillTiles(rect: TileRect, value: number): void;
  tileCount(): number;
  /** Chunks no vacíos, ordenados por `cy` y después `cx`. */
  chunkCoords(): readonly { readonly cx: number; readonly cy: number }[];
  /** Ids cuyas cajas solapan el rect, ascendente. */
  visible(rect: SpatialRect): readonly EntityId[];
  /** Reconstruye el índice espacial desde el componente `box`. */
  refreshIndex(): void;
  snapshot(): WorldSnapshot;
  restore(snapshot: WorldSnapshot): void;
  clear(): void;
}

function checkInteger(value: number, name: string): void {
  if (!Number.isInteger(value)) throw new TypeError(`${name} debe ser entero`);
}

function assertChunkSize(value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError('chunkSize debe ser un entero positivo');
  }
}

function isBox(value: unknown): value is EntityBox {
  if (typeof value !== 'object' || value === null) return false;
  const box = value as EntityBox;
  return (
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.w) &&
    Number.isFinite(box.h)
  );
}

export function createWorld(options: WorldOptions = {}): World {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  assertChunkSize(chunkSize);
  const cells = chunkSize * chunkSize;
  const chunks = new Map<string, number[]>();
  const entities = createEntityRegistry();
  const index = createSpatialHash(options.spatialCellSize ?? DEFAULT_SPATIAL_CELL_SIZE);
  let indexedRevision = -1;

  const keyOf = (cx: number, cy: number): string => `${cx},${cy}`;

  function localOf(col: number, row: number): { cx: number; cy: number; i: number } {
    checkInteger(col, 'col');
    checkInteger(row, 'row');
    const cx = Math.floor(col / chunkSize);
    const cy = Math.floor(row / chunkSize);
    return { cx, cy, i: (row - cy * chunkSize) * chunkSize + (col - cx * chunkSize) };
  }

  function refresh(): void {
    index.clear();
    for (const { id, value } of entities.view<EntityBox>(ENTITY_BOX)) {
      if (isBox(value)) index.insert(id, value);
    }
    indexedRevision = entities.revision;
  }

  function ensureIndex(): void {
    if (indexedRevision !== entities.revision) refresh();
  }

  function setTileAt(col: number, row: number, value: number): void {
    if (!Number.isFinite(value)) throw new TypeError('el tile debe ser un número finito');
    if (value === 0) {
      const { cx, cy, i } = localOf(col, row);
      const key = keyOf(cx, cy);
      const chunk = chunks.get(key);
      if (chunk === undefined) return;
      chunk[i] = 0;
      if (chunk.every((tile) => tile === 0)) chunks.delete(key);
      return;
    }
    const { cx, cy, i } = localOf(col, row);
    const key = keyOf(cx, cy);
    let chunk = chunks.get(key);
    if (chunk === undefined) {
      chunk = new Array<number>(cells).fill(0);
      chunks.set(key, chunk);
    }
    chunk[i] = value;
  }

  function chunkCoordsOf(): { readonly cx: number; readonly cy: number }[] {
    return [...chunks.keys()]
      .map((key) => {
        const [cx, cy] = key.split(',');
        return { cx: Number(cx), cy: Number(cy) };
      })
      .sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  }

  return {
    chunkSize,
    entities,
    getTile(col: number, row: number): number {
      const { cx, cy, i } = localOf(col, row);
      return chunks.get(keyOf(cx, cy))?.[i] ?? 0;
    },
    setTile(col: number, row: number, value: number): void {
      setTileAt(col, row, value);
    },
    fillTiles(rect: TileRect, value: number): void {
      checkInteger(rect.cols, 'cols');
      checkInteger(rect.rows, 'rows');
      if (rect.cols < 0 || rect.rows < 0) throw new RangeError('cols/rows no pueden ser negativos');
      for (let row = rect.row; row < rect.row + rect.rows; row++) {
        for (let col = rect.col; col < rect.col + rect.cols; col++) {
          setTileAt(col, row, value);
        }
      }
    },
    tileCount(): number {
      let total = 0;
      for (const chunk of chunks.values()) {
        for (const tile of chunk) if (tile !== 0) total += 1;
      }
      return total;
    },
    chunkCoords(): readonly { readonly cx: number; readonly cy: number }[] {
      return chunkCoordsOf();
    },
    visible(rect: SpatialRect): readonly EntityId[] {
      ensureIndex();
      return index.query(rect);
    },
    refreshIndex(): void {
      refresh();
    },
    snapshot(): WorldSnapshot {
      return {
        chunkSize,
        chunks: chunkCoordsOf().map(({ cx, cy }) => {
          const chunk = chunks.get(keyOf(cx, cy)) ?? [];
          return { cx, cy, tiles: chunk.slice() };
        }),
        entities: entities.snapshot(),
      };
    },
    restore(snapshot: WorldSnapshot): void {
      if (snapshot.chunkSize !== chunkSize) {
        throw new RangeError(
          `restore: chunkSize ${snapshot.chunkSize} incompatible con ${chunkSize}`,
        );
      }
      const restored = new Map<string, number[]>();
      const seen = new Set<string>();
      for (const chunk of snapshot.chunks) {
        checkInteger(chunk.cx, 'chunk.cx');
        checkInteger(chunk.cy, 'chunk.cy');
        const key = keyOf(chunk.cx, chunk.cy);
        if (seen.has(key)) throw new RangeError(`restore: chunk duplicado ${key}`);
        seen.add(key);
        if (chunk.tiles.length !== cells) {
          throw new RangeError(`restore: chunk ${key} con ${chunk.tiles.length} celdas`);
        }
        const tiles = chunk.tiles.slice();
        for (const tile of tiles) {
          if (!Number.isFinite(tile)) throw new TypeError(`restore: tile no finito en ${key}`);
        }
        restored.set(key, tiles);
      }
      chunks.clear();
      for (const [key, tiles] of restored) chunks.set(key, tiles);
      entities.restore(snapshot.entities);
      refresh();
    },
    clear(): void {
      chunks.clear();
      entities.clear();
      refresh();
    },
  };
}

export function worldPlugin(options: WorldOptions = {}): EnginePlugin {
  let world: World | undefined;
  return {
    id: WORLD_SERVICE,
    install(api: PluginAPI): void {
      world = createWorld(options);
      api.services.provide(WORLD_SERVICE, world);
    },
    dispose(): void {
      world = undefined;
    },
  };
}
