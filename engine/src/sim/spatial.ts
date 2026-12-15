/** Índice espacial determinista para culling y colisiones en mundos grandes. */
import type { EnginePlugin, PluginAPI } from '../core/plugins.js';

export const SPATIAL_SERVICE = 'spatial';

/**
 * Rectángulo en coordenadas de mundo; compatible con `AABB` de `collision.ts`.
 * Se llama `SpatialRect` para no colisionar con `render/canvas2d.Rect` al
 * reexportar ambas capas desde `src/index.ts`.
 */
export interface SpatialRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type Box = SpatialRect;

export interface SpatialEntry {
  readonly id: number;
  readonly box: Box;
}

export interface SpatialHash {
  readonly cellSize: number;
  /** Inserta (o actualiza) la caja de un id. */
  insert(id: number, box: Box): void;
  remove(id: number): void;
  /** Ids que solapan el rect, ordenados de menor a mayor (sin falsos positivos). */
  query(rect: SpatialRect): readonly number[];
  queryCircle(x: number, y: number, r: number): readonly number[];
  rebuild(entities: readonly SpatialEntry[]): void;
  /** Datos derivados, serializables; no incluidos en el hash de simulación. */
  snapshot(): readonly SpatialEntry[];
  restore(entries: readonly SpatialEntry[]): void;
  size(): number;
  clear(): void;
}

function finite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new TypeError(`${name} debe ser finito`);
}

function checkBox(box: Box): void {
  finite(box.x, 'box.x');
  finite(box.y, 'box.y');
  finite(box.w, 'box.w');
  finite(box.h, 'box.h');
}

/** Normaliza cajas con ancho/alto negativo a intervalos [mínimo, máximo]. */
function bounds(box: Box): readonly [number, number, number, number] {
  return [
    Math.min(box.x, box.x + box.w),
    Math.min(box.y, box.y + box.h),
    Math.max(box.x, box.x + box.w),
    Math.max(box.y, box.y + box.h),
  ];
}

function overlaps(a: Box, b: Box): boolean {
  const [ax0, ay0, ax1, ay1] = bounds(a);
  const [bx0, by0, bx1, by1] = bounds(b);
  return ax0 < bx1 && ax1 > bx0 && ay0 < by1 && ay1 > by0;
}

function cellRange(box: Box, cellSize: number): readonly [number, number, number, number] {
  const [x0, y0, x1, y1] = bounds(box);
  return [
    Math.floor(x0 / cellSize),
    Math.floor(y0 / cellSize),
    Math.floor(x1 / cellSize),
    Math.floor(y1 / cellSize),
  ];
}

export function createSpatialHash(cellSize: number): SpatialHash {
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError('cellSize debe ser un número finito positivo');
  }
  const buckets = new Map<string, Set<number>>();
  const boxes = new Map<number, Box>();
  const cellsOf = new Map<number, string[]>();

  function forget(id: number): void {
    const keys = cellsOf.get(id);
    if (keys !== undefined) {
      for (const key of keys) {
        const bucket = buckets.get(key);
        if (bucket === undefined) continue;
        bucket.delete(id);
        if (bucket.size === 0) buckets.delete(key);
      }
      cellsOf.delete(id);
    }
    boxes.delete(id);
  }

  function insert(id: number, box: Box): void {
    if (!Number.isInteger(id)) throw new TypeError('id debe ser entero');
    checkBox(box);
    forget(id);
    const copy: Box = { x: box.x, y: box.y, w: box.w, h: box.h };
    boxes.set(id, copy);
    const [cx0, cy0, cx1, cy1] = cellRange(copy, cellSize);
    const keys: string[] = [];
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = `${cx},${cy}`;
        let bucket = buckets.get(key);
        if (bucket === undefined) {
          bucket = new Set<number>();
          buckets.set(key, bucket);
        }
        bucket.add(id);
        keys.push(key);
      }
    }
    cellsOf.set(id, keys);
  }

  function query(rect: SpatialRect): readonly number[] {
    checkBox(rect);
    const [cx0, cy0, cx1, cy1] = cellRange(rect, cellSize);
    const found = new Set<number>();
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const bucket = buckets.get(`${cx},${cy}`);
        if (bucket === undefined) continue;
        for (const id of bucket) found.add(id);
      }
    }
    const result: number[] = [];
    for (const id of found) {
      const box = boxes.get(id);
      if (box !== undefined && overlaps(box, rect)) result.push(id);
    }
    return result.sort((a, b) => a - b);
  }

  return {
    cellSize,
    insert,
    remove(id: number): void {
      forget(id);
    },
    query,
    queryCircle(x: number, y: number, r: number): readonly number[] {
      finite(x, 'x');
      finite(y, 'y');
      finite(r, 'r');
      if (r < 0) throw new RangeError('r debe ser no negativo');
      const area = query({ x: x - r, y: y - r, w: r * 2, h: r * 2 });
      const exact: number[] = [];
      for (const id of area) {
        const box = boxes.get(id);
        if (box === undefined) continue;
        const [x0, y0, x1, y1] = bounds(box);
        const nearestX = Math.max(x0, Math.min(x, x1));
        const nearestY = Math.max(y0, Math.min(y, y1));
        const dx = x - nearestX;
        const dy = y - nearestY;
        if (dx * dx + dy * dy <= r * r) exact.push(id);
      }
      return exact;
    },
    rebuild(entities: readonly SpatialEntry[]): void {
      const previous = [...boxes.entries()].sort((a, b) => a[0] - b[0]);
      for (const [id] of previous) forget(id);
      for (const entry of entities) insert(entry.id, entry.box);
    },
    snapshot(): readonly SpatialEntry[] {
      return [...boxes.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([id, box]) => ({ id, box: { x: box.x, y: box.y, w: box.w, h: box.h } }));
    },
    restore(entries: readonly SpatialEntry[]): void {
      this.rebuild(entries);
    },
    size(): number {
      return boxes.size;
    },
    clear(): void {
      for (const id of [...boxes.keys()]) forget(id);
    },
  };
}

export function spatialHashPlugin(cellSize: number): EnginePlugin {
  let service: SpatialHash | undefined;
  return {
    id: SPATIAL_SERVICE,
    install(api: PluginAPI): void {
      service = createSpatialHash(cellSize);
      api.services.provide(SPATIAL_SERVICE, service);
    },
    dispose(): void {
      service = undefined;
    },
  };
}
