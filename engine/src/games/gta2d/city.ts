/**
 * Ciudad procedural de GTA 2D, portada del prototipo `gta2d` (JS + Canvas) a
 * datos puros y deterministas para el motor.
 *
 * - La generación depende solo de la semilla: dos ejecuciones idénticas dan el
 *   mismo mapa, la misma red de carreteras y el mismo spawn.
 * - No hay `Math.random` ni reloj: hash 2D y ruido de valor implementados aquí.
 * - El mapa es derivado (no vive en el estado de la simulación); se cachea por
 *   semilla, de modo que el hash no recorre 65 536 tiles en cada tick.
 */

export const TILE = 32;
export const WORLD_SIZE = 256;

export const T = {
  ROAD: 0,
  SIDEWALK: 1,
  BUILDING: 2,
  PARK: 3,
  GRASS: 4,
  FOREST: 5,
  TREE: 6,
  DESERT: 7,
  SAND: 8,
  DIRT: 9,
  ROCK: 10,
  WATER: 11,
  BRIDGE: 12,
} as const;

export type TileKind = (typeof T)[keyof typeof T];

export interface Surface {
  readonly grip: number;
  readonly drag: number;
  readonly speed: number;
}

export type SurfaceName = 'road' | 'sidewalk' | 'grass' | 'forest' | 'sand' | 'dirt';

export const SURFACES: Readonly<Record<SurfaceName, Surface>> = {
  road: { grip: 1, drag: 0, speed: 1 },
  sidewalk: { grip: 0.85, drag: 0.15, speed: 0.85 },
  grass: { grip: 0.6, drag: 0.7, speed: 0.7 },
  forest: { grip: 0.55, drag: 1, speed: 0.6 },
  sand: { grip: 0.45, drag: 1.3, speed: 0.55 },
  dirt: { grip: 0.7, drag: 0.25, speed: 0.9 },
};

export interface TileInfo {
  readonly color: string;
  readonly solid: boolean;
  readonly surface: SurfaceName;
}

const info = (color: string, solid: boolean, surface: SurfaceName): TileInfo => ({
  color,
  solid,
  surface,
});

export const TILE_INFO: readonly TileInfo[] = [
  info('#2b2d33', false, 'road'), // ROAD
  info('#8b8d94', false, 'sidewalk'), // SIDEWALK
  info('#3a3f5c', true, 'sidewalk'), // BUILDING
  info('#2f6b4a', false, 'grass'), // PARK
  info('#4b8a45', false, 'grass'), // GRASS
  info('#2f6b3a', false, 'forest'), // FOREST
  info('#2f6b3a', true, 'forest'), // TREE
  info('#d2a86a', false, 'sand'), // DESERT
  info('#e6d3a0', false, 'sand'), // SAND
  info('#8a6a4a', false, 'dirt'), // DIRT
  info('#6b6f78', true, 'dirt'), // ROCK
  info('#1d5f8a', true, 'sand'), // WATER
  info('#4a4c52', false, 'road'), // BRIDGE
];

const BUILDING_SHADES = ['#3a3f5c', '#434a6b', '#4c5478', '#343950', '#3f4664', '#495270'] as const;

/** Color de pintado de un tile; las variantes de edificio rotan la paleta. */
export function tileColor(tile: number, variant: number): string {
  if (tile === T.BUILDING) return BUILDING_SHADES[variant % BUILDING_SHADES.length] ?? '#3a3f5c';
  return TILE_INFO[tile]?.color ?? '#000000';
}

// ───────── Ruido determinista ─────────

function hash2(x: number, y: number, seed: number): number {
  let h =
    (Math.imul(x | 0, 374761393) +
      Math.imul(y | 0, 668265263) +
      Math.imul(seed | 0, 1274126177)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, seed: number, octaves = 4): number {
  let amplitude = 0.5;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * valueNoise(x * frequency, y * frequency, seed + i * 101);
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / norm;
}

// ───────── Distritos ─────────

export type CityStyle = 'grid' | 'lots' | 'town';

export interface CityConfig {
  readonly id: string;
  readonly name: string;
  readonly style: CityStyle;
  readonly x0: number;
  readonly y0: number;
  readonly cols: number;
  readonly rows: number;
  readonly block: number;
  readonly road: number;
  readonly moisture: number;
  readonly palette: number;
  readonly trafficDensity: number;
}

/** Tres distritos inspirados en el prototipo: centro denso, pueblo y desierto. */
export const CITIES: readonly CityConfig[] = [
  {
    id: 'costa',
    name: 'Costa Neón',
    style: 'grid',
    x0: 22,
    y0: 84,
    cols: 7,
    rows: 6,
    block: 12,
    road: 2,
    moisture: 0.5,
    palette: 0,
    trafficDensity: 1,
  },
  {
    id: 'pinar',
    name: 'Pinar Alto',
    style: 'town',
    x0: 150,
    y0: 18,
    cols: 5,
    rows: 4,
    block: 10,
    road: 2,
    moisture: 0.9,
    palette: 1,
    trafficDensity: 0.5,
  },
  {
    id: 'cobre',
    name: 'San Cobre',
    style: 'lots',
    x0: 148,
    y0: 150,
    cols: 4,
    rows: 4,
    block: 18,
    road: 4,
    moisture: 0.08,
    palette: 2,
    trafficDensity: 0.6,
  },
];

export interface CityInfo extends CityConfig {
  readonly x1: number;
  readonly y1: number;
}

export interface CityLines {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly rowY: (k: number) => number;
  readonly colX: (k: number) => number;
}

export function cityLines(city: CityConfig): CityLines {
  const half = city.road / 2;
  return {
    left: city.x0 + half,
    right: city.x0 + city.cols * city.block + half,
    top: city.y0 + half,
    bottom: city.y0 + city.rows * city.block + half,
    rowY: (k: number) => city.y0 + k * city.block + half,
    colX: (k: number) => city.x0 + k * city.block + half,
  };
}

export function footprint(city: CityConfig): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } {
  return {
    x0: city.x0,
    y0: city.y0,
    x1: city.x0 + city.cols * city.block + city.road,
    y1: city.y0 + city.rows * city.block + city.road,
  };
}

const inRect = (
  rect: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number },
  x: number,
  y: number,
): boolean => x >= rect.x0 && x < rect.x1 && y >= rect.y0 && y < rect.y1;

// ───────── Red de carreteras ─────────

export interface RoadNode {
  readonly id: number;
  readonly tx: number;
  readonly ty: number;
  readonly x: number;
  readonly y: number;
  readonly out: number[];
}

export type RoadKind = 'city' | 'highway' | 'dirt';

export interface RoadEdge {
  readonly id: number;
  readonly a: number;
  readonly b: number;
  readonly dx: number;
  readonly dy: number;
  readonly len: number;
  readonly w: number;
  readonly kind: RoadKind;
  readonly density: number;
  readonly sx: number;
  readonly sy: number;
  readonly ex: number;
  readonly ey: number;
}

export interface LaneHit {
  readonly edge: RoadEdge;
  readonly t: number;
  readonly dist: number;
}

export interface RoadNet {
  readonly nodes: readonly RoadNode[];
  readonly edges: readonly RoadEdge[];
  /** Carril más cercano; con heading solo considera carriles en ese sentido. */
  nearestLane(x: number, y: number, hx?: number, hy?: number): LaneHit | null;
}

interface RawSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  w: number;
  kind: RoadKind;
  density: number;
}

interface MergedSegment extends RawSegment {
  readonly horiz: boolean;
}

const sgn = (value: number): number => (value > 0 ? 1 : value < 0 ? -1 : 0);

function mergeSegments(segments: readonly RawSegment[]): MergedSegment[] {
  const groups = new Map<string, RawSegment[]>();
  for (const segment of segments) {
    if (segment.x1 === segment.x2 && segment.y1 === segment.y2) continue;
    const horiz = segment.y1 === segment.y2;
    const key = `${horiz ? 'h' : 'v'}:${horiz ? segment.y1 : segment.x1}`;
    const group = groups.get(key) ?? [];
    group.push(segment);
    groups.set(key, group);
  }
  const out: MergedSegment[] = [];
  for (const group of groups.values()) {
    const start = (s: RawSegment): number => (s.y1 === s.y2 ? s.x1 : s.y1);
    const end = (s: RawSegment): number => (s.y1 === s.y2 ? s.x2 : s.y2);
    group.sort((a, b) => start(a) - start(b));
    let current: MergedSegment | null = null;
    for (const segment of group) {
      if (current !== null && start(segment) < end(current)) {
        current.x2 = Math.max(current.x2, segment.x2);
        current.y2 = Math.max(current.y2, segment.y2);
        current.w = Math.max(current.w, segment.w);
        current.density = Math.max(current.density, segment.density);
      } else {
        current = { ...segment, horiz: segment.y1 === segment.y2 };
        out.push(current);
      }
    }
  }
  return out;
}

/** Construye el grafo dirigido (un carril por sentido, circulación por la derecha). */
export function buildRoadNet(input: readonly RawSegment[]): RoadNet {
  const normalized: RawSegment[] = input.map((segment) => ({
    x1: Math.min(segment.x1, segment.x2),
    x2: Math.max(segment.x1, segment.x2),
    y1: Math.min(segment.y1, segment.y2),
    y2: Math.max(segment.y1, segment.y2),
    w: segment.w,
    kind: segment.kind,
    density: segment.density,
  }));
  const segments = mergeSegments(normalized);
  const horizontal = segments.filter((segment) => segment.horiz);
  const vertical = segments.filter((segment) => !segment.horiz);

  const points = new Map<MergedSegment, Set<number>>();
  for (const segment of segments) {
    points.set(segment, new Set([segment.horiz ? segment.x1 : segment.y1, segment.horiz ? segment.x2 : segment.y2]));
  }
  for (const h of horizontal) {
    for (const v of vertical) {
      if (v.x1 >= h.x1 && v.x1 <= h.x2 && h.y1 >= v.y1 && h.y1 <= v.y2) {
        points.get(h)?.add(v.x1);
        points.get(v)?.add(h.y1);
      }
    }
  }

  const nodes: RoadNode[] = [];
  const edges: RoadEdge[] = [];
  const nodeMap = new Map<string, RoadNode>();
  const node = (tx: number, ty: number): RoadNode => {
    const key = `${tx},${ty}`;
    const existing = nodeMap.get(key);
    if (existing !== undefined) return existing;
    const created: RoadNode = { id: nodes.length, tx, ty, x: tx * TILE, y: ty * TILE, out: [] };
    nodeMap.set(key, created);
    nodes.push(created);
    return created;
  };

  const link = (a: RoadNode, b: RoadNode, segment: MergedSegment): void => {
    const dx = sgn(b.x - a.x);
    const dy = sgn(b.y - a.y);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const off = (segment.w * TILE) / 4;
    const rx = -dy;
    const ry = dx;
    const edge: RoadEdge = {
      id: edges.length,
      a: a.id,
      b: b.id,
      dx,
      dy,
      len,
      w: segment.w,
      kind: segment.kind,
      density: segment.density,
      sx: a.x + rx * off,
      sy: a.y + ry * off,
      ex: b.x + rx * off,
      ey: b.y + ry * off,
    };
    edges.push(edge);
    a.out.push(edge.id);
  };

  for (const segment of segments) {
    const list = [...(points.get(segment) ?? [])].sort((p, q) => p - q);
    for (let i = 0; i < list.length - 1; i++) {
      const start = list[i];
      const end = list[i + 1];
      if (start === undefined || end === undefined) continue;
      const a = segment.horiz ? node(start, segment.y1) : node(segment.x1, start);
      const b = segment.horiz ? node(end, segment.y1) : node(segment.x1, end);
      link(a, b, segment);
      link(b, a, segment);
    }
  }

  function nearestLane(x: number, y: number, hx = 0, hy = 0): LaneHit | null {
    let best: RoadEdge | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    let bestT = 0;
    const useHeading = hx !== 0 || hy !== 0;
    for (const edge of edges) {
      if (useHeading && edge.dx * hx + edge.dy * hy < 0.3) continue;
      const t = Math.max(0, Math.min(edge.len, (x - edge.sx) * edge.dx + (y - edge.sy) * edge.dy));
      const px = edge.sx + edge.dx * t - x;
      const py = edge.sy + edge.dy * t - y;
      const d = px * px + py * py;
      if (d < bestDistance) {
        bestDistance = d;
        best = edge;
        bestT = t;
      }
    }
    return best === null ? null : { edge: best, t: bestT, dist: Math.sqrt(bestDistance) };
  }

  return { nodes, edges, nearestLane };
}

// ───────── Generación del mapa ─────────

export interface CityMap {
  readonly seed: number;
  readonly size: number;
  readonly tiles: Uint8Array;
  readonly variants: Uint8Array;
  readonly cities: readonly CityInfo[];
  readonly net: RoadNet;
  readonly spawn: { readonly x: number; readonly y: number };
  get(tx: number, ty: number): number;
  variant(tx: number, ty: number): number;
  isSolid(tx: number, ty: number): boolean;
  surfaceAt(px: number, py: number): Surface;
}

const MARGIN = 18;
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const smooth = (t: number): number => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function influence(
  x: number,
  y: number,
  cities: readonly CityInfo[],
): { readonly ci: number; readonly city: CityInfo | null } {
  let best = 0;
  let bestCity: CityInfo | null = null;
  for (const city of cities) {
    const dx = Math.max(city.x0 - x, 0, x - (city.x1 - 1));
    const dy = Math.max(city.y0 - y, 0, y - (city.y1 - 1));
    const ci = smooth(clamp01(1 - Math.hypot(dx, dy) / MARGIN));
    if (ci > best) {
      best = ci;
      bestCity = city;
    }
  }
  return { ci: best, city: bestCity };
}

function terrainTile(
  x: number,
  y: number,
  size: number,
  seed: number,
  cities: readonly CityInfo[],
): number {
  const { ci, city } = influence(x, y, cities);
  const edge = Math.min(x, y, size - 1 - x, size - 1 - y) / (size * 0.15);
  const mask = smooth(clamp01(edge));
  let height = (fbm(x * 0.016, y * 0.016, seed, 4) - 0.5) * 1.7 + 0.5;
  height = lerp(-0.1, height, mask);
  let moisture = (fbm(x * 0.011 + 100, y * 0.011 + 100, seed + 9, 3) - 0.5) * 1.8 + 0.5;
  if (city !== null) {
    height = lerp(height, 0.5, ci);
    moisture = lerp(moisture, city.moisture, ci);
  }
  const r = hash2(x, y, seed + 3);

  if (height < 0.3) return T.WATER;
  if (height < 0.36) return T.SAND;
  if (height > 0.78) return r < 0.8 ? T.ROCK : T.DIRT;
  if (height > 0.71) return r < 0.35 ? T.ROCK : T.DIRT;
  if (moisture < 0.36) return r < 0.012 ? T.ROCK : T.DESERT;
  if (moisture > 0.6) return r < 0.2 ? T.TREE : T.FOREST;
  if (moisture > 0.52) return r < 0.05 ? T.TREE : T.GRASS;
  return r < 0.01 ? T.TREE : T.GRASS;
}

function interior(
  city: CityInfo,
  ix: number,
  iy: number,
  bx: number,
  by: number,
  seed: number,
): readonly [number, number] {
  const inner = city.block - city.road;
  if (ix === 0 || iy === 0 || ix === inner - 1 || iy === inner - 1) return [T.SIDEWALK, 0];
  const jx = ix - 1;
  const jy = iy - 1;
  const span = inner - 2;
  const palette = city.palette * 4;

  if (city.style === 'grid') {
    const r = hash2(bx, by, seed + 11);
    if (r < 0.12) return [T.PARK, 0];
    if (r < 0.22) {
      return jx >= 2 && jx <= span - 3 && jy >= 2 && jy <= span - 3
        ? [T.PARK, 0]
        : [T.SIDEWALK, 0];
    }
    const mid = span >> 1;
    if (r < 0.55 && jx === mid) return [T.SIDEWALK, 0];
    if (r < 0.4 && jy === mid) return [T.SIDEWALK, 0];
    const sub = (jx > mid ? 1 : 0) + (jy > mid ? 2 : 0);
    return [T.BUILDING, palette + Math.floor(hash2(bx * 4 + sub, by, seed + 5) * 4)];
  }
  if (city.style === 'lots') {
    const lot = 6;
    const lx = Math.floor(jx / lot);
    const ly = Math.floor(jy / lot);
    const lh = hash2(bx * 2 + lx, by * 2 + ly, seed + 21);
    if (lh < 0.72 && jx % lot < 5 && jy % lot < 5) {
      return [T.BUILDING, palette + Math.floor((lh / 0.72) * 4)];
    }
    return [T.DIRT, 0];
  }
  const lot = 3;
  const lx = Math.floor(jx / lot);
  const ly = Math.floor(jy / lot);
  const lh = hash2(bx * 2 + lx, by * 2 + ly, seed + 31);
  if (lh < 0.78 && jx % lot < 2 && jy % lot < 2) {
    return [T.BUILDING, palette + Math.floor((lh / 0.78) * 4)];
  }
  return [hash2(jx + bx * 9, jy + by * 9, seed + 41) < 0.15 ? T.TREE : T.GRASS, 0];
}

function buildCity(map: Uint8Array, variants: Uint8Array, size: number, city: CityInfo, seed: number): void {
  const width = city.cols * city.block + city.road;
  const height = city.rows * city.block + city.road;
  const set = (tx: number, ty: number, tile: number, variant = 0): void => {
    if (tx < 0 || ty < 0 || tx >= size || ty >= size) return;
    const index = ty * size + tx;
    map[index] = tile;
    variants[index] = variant;
  };
  for (let ry = 0; ry < height; ry++) {
    for (let rx = 0; rx < width; rx++) {
      const roadX = rx >= city.cols * city.block || rx % city.block < city.road;
      const roadY = ry >= city.rows * city.block || ry % city.block < city.road;
      if (roadX || roadY) {
        set(city.x0 + rx, city.y0 + ry, T.ROAD);
        continue;
      }
      const bx = Math.floor(rx / city.block);
      const by = Math.floor(ry / city.block);
      const [tile, variant] = interior(
        city,
        (rx % city.block) - city.road,
        (ry % city.block) - city.road,
        bx,
        by,
        seed,
      );
      set(city.x0 + rx, city.y0 + ry, tile, variant);
    }
  }
}

function citySegments(city: CityInfo): RawSegment[] {
  const lines = cityLines(city);
  const segments: RawSegment[] = [];
  for (let k = 0; k <= city.rows; k++) {
    const y = lines.rowY(k);
    segments.push({
      x1: lines.left,
      y1: y,
      x2: lines.right,
      y2: y,
      w: city.road,
      kind: 'city',
      density: city.trafficDensity,
    });
  }
  for (let k = 0; k <= city.cols; k++) {
    const x = lines.colX(k);
    segments.push({
      x1: x,
      y1: lines.top,
      x2: x,
      y2: lines.bottom,
      w: city.road,
      kind: 'city',
      density: city.trafficDensity,
    });
  }
  return segments;
}

function interCitySegments(cities: readonly CityInfo[]): RawSegment[] {
  const [costa, pinar, cobre] = cities;
  if (costa === undefined || pinar === undefined || cobre === undefined) return [];
  const costaLines = cityLines(costa);
  const pinarLines = cityLines(pinar);
  const cobreLines = cityLines(cobre);
  const highway = (x1: number, y1: number, x2: number, y2: number): RawSegment => ({
    x1,
    y1,
    x2,
    y2,
    w: 4,
    kind: 'highway',
    density: 0.35,
  });
  const dirt = (x1: number, y1: number, x2: number, y2: number): RawSegment => ({
    x1,
    y1,
    x2,
    y2,
    w: 2,
    kind: 'dirt',
    density: 0.15,
  });
  const y1 = costaLines.rowY(3);
  const y2 = cobreLines.rowY(2);
  const y3 = pinarLines.rowY(2);
  const east = 232;
  return [
    highway(costaLines.right, y1, pinarLines.colX(3), y1),
    highway(pinarLines.colX(3), y1, pinarLines.colX(3), pinarLines.bottom),
    highway(costaLines.colX(4), costaLines.bottom, costaLines.colX(4), y2),
    highway(costaLines.colX(4), y2, cobreLines.left, y2),
    highway(pinarLines.right, y3, east, y3),
    highway(east, y3, east, y2),
    highway(east, y2, cobreLines.right, y2),
    dirt(costaLines.colX(3), costaLines.top, costaLines.colX(3), y3),
    dirt(costaLines.colX(3), y3, pinarLines.left, y3),
  ];
}

function carve(
  map: Uint8Array,
  size: number,
  segment: RawSegment,
  cities: readonly CityInfo[],
): void {
  const half = segment.w / 2;
  const xa = Math.min(segment.x1, segment.x2);
  const xb = Math.max(segment.x1, segment.x2);
  const ya = Math.min(segment.y1, segment.y2);
  const yb = Math.max(segment.y1, segment.y2);
  for (let ty = ya - half; ty < yb + half; ty++) {
    for (let tx = xa - half; tx < xb + half; tx++) {
      if (tx < 0 || ty < 0 || tx >= size || ty >= size) continue;
      if (cities.some((city) => inRect(city, tx, ty))) continue;
      const index = ty * size + tx;
      const current = map[index] ?? 0;
      if (current === T.ROAD || current === T.BRIDGE) continue;
      map[index] = current === T.WATER ? T.BRIDGE : segment.kind === 'dirt' ? T.DIRT : T.ROAD;
    }
  }
}

function generate(seed: number): CityMap {
  const size = WORLD_SIZE;
  const tiles = new Uint8Array(size * size);
  const variants = new Uint8Array(size * size);
  const cities: CityInfo[] = CITIES.map((city) => ({ ...city, ...footprint(city) }));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (cities.some((city) => inRect(city, x, y))) continue;
      tiles[y * size + x] = terrainTile(x, y, size, seed, cities);
    }
  }
  for (const city of cities) buildCity(tiles, variants, size, city, seed);

  const links = interCitySegments(cities);
  for (const segment of links) carve(tiles, size, segment, cities);

  const net = buildRoadNet([...cities.flatMap(citySegments), ...links]);
  const first = cities[0];
  if (first === undefined) throw new Error('generate: no hay distritos declarados');
  const lines = cityLines(first);
  const spawn = { x: lines.colX(3) * TILE, y: lines.rowY(3) * TILE };

  const get = (tx: number, ty: number): number => {
    if (tx < 0 || ty < 0 || tx >= size || ty >= size) return T.WATER;
    return tiles[ty * size + tx] ?? T.WATER;
  };
  const isSolid = (tx: number, ty: number): boolean => TILE_INFO[get(tx, ty)]?.solid ?? true;
  const surfaceAt = (px: number, py: number): Surface => {
    const tile = get(Math.floor(px / TILE), Math.floor(py / TILE));
    return SURFACES[TILE_INFO[tile]?.surface ?? 'sand'];
  };

  return {
    seed,
    size,
    tiles,
    variants,
    cities,
    net,
    spawn,
    get,
    variant(tx: number, ty: number): number {
      if (tx < 0 || ty < 0 || tx >= size || ty >= size) return 0;
      return variants[ty * size + tx] ?? 0;
    },
    isSolid,
    surfaceAt,
  };
}

const CACHE_LIMIT = 4;
const cache = new Map<number, CityMap>();

/** Mapa de una semilla; se reutiliza para no regenerar 65 536 tiles por tick. */
export function getCityMap(seed: number): CityMap {
  const cached = cache.get(seed);
  if (cached !== undefined) return cached;
  const map = generate(seed);
  cache.set(seed, map);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return map;
}

/** Empuja un círculo fuera de los tiles sólidos; devuelve true si hubo contacto. */
export function resolveCircleTiles(
  entity: { x: number; y: number },
  radius: number,
  map: CityMap,
): boolean {
  let hit = false;
  for (let pass = 0; pass < 2; pass++) {
    const x0 = Math.floor((entity.x - radius) / TILE);
    const x1 = Math.floor((entity.x + radius) / TILE);
    const y0 = Math.floor((entity.y - radius) / TILE);
    const y1 = Math.floor((entity.y + radius) / TILE);

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (!map.isSolid(tx, ty)) continue;
        const rx = tx * TILE;
        const ry = ty * TILE;
        const cx = Math.max(rx, Math.min(entity.x, rx + TILE));
        const cy = Math.max(ry, Math.min(entity.y, ry + TILE));
        const dx = entity.x - cx;
        const dy = entity.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= radius * radius) continue;

        hit = true;
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = radius - d;
          entity.x += (dx / d) * push;
          entity.y += (dy / d) * push;
        } else {
          const left = entity.x - rx;
          const right = rx + TILE - entity.x;
          const top = entity.y - ry;
          const bottom = ry + TILE - entity.y;
          const minimum = Math.min(left, right, top, bottom);
          if (minimum === left) entity.x = rx - radius;
          else if (minimum === right) entity.x = rx + TILE + radius;
          else if (minimum === top) entity.y = ry - radius;
          else entity.y = ry + TILE + radius;
        }
      }
    }
  }
  return hit;
}
