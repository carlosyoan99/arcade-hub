/**
 * GTA 2D — Costa Neón: adaptación del prototipo `gta2d` (JS + Canvas) al motor.
 *
 * Conserva del original la ciudad procedural de tres distritos, la conducción
 * arcade con derrape y superficies, el tráfico por carriles y la cámara dinámica.
 * Añade peatones con huida y streaming de población (peatones y tráfico) por
 * distancia al jugador. Se integra con el motor: acciones nombradas, azar
 * `ctx.rng`, timers `ctx.schedule`, colisiones, progresión declarativa, eventos
 * de juice y hash determinista.
 *
 * Los atropellos tienen consecuencias: el peatón cae, la entrega pierde tiempo
 * y puntos, y sube el nivel de búsqueda (estrellas) que decae con el tiempo.
 * Fuera de esta vertical quedan a propósito las armas y la persecución policial.
 */

import type { StepContext } from '../../core/simulation.js';
import { clamp } from '../../core/math.js';
import type { RNG } from '../../core/rng.js';
import { defineGame } from '../../game/contract.js';
import { handleLifecycle } from '../../game/lifecycle.js';
import { singlePlayerRules } from '../../game/rules.js';
import {
  cityLines,
  getCityMap,
  resolveCircleTiles,
  TILE,
  tileColor,
  type CityMap,
} from './city.js';

import { ARCADE_PALETTE } from '../../core/palette.js';
export const GTA2D = {
  width: 720,
  height: 480,
  initialTime: 90,
  maxTime: 120,
  checkpointRadius: 52,
  checkpointPoints: 100,
  checkpointBonusTime: 12,
  enterRange: 40,
  player: { radius: 6, maxSpeed: 150, accel: 1200, friction: 1000 },
  vehicle: {
    maxSpeed: 330,
    reverseMax: 110,
    engine: 520,
    reverseAccel: 300,
    brake: 900,
    drag: 0.4,
    rolling: 90,
    steerRate: 2.9,
    steerFalloff: 450,
    steerMinSpeed: 25,
    steerResponse: 7,
    grip: 9,
    gripHandbrake: 1.4,
    slideThreshold: 95,
    slideGripFactor: 0.45,
    handbrakeTurnBoost: 1.35,
    handbrakeDrag: 0.5,
    skidThreshold: 70,
    bounce: 0.25,
    wallFriction: 0.9,
  },
  traffic: {
    max: 10,
    cruise: 150,
    highway: 230,
    lookahead: 45,
    arrive: 26,
    stopBase: 40,
    stopSpeedK: 0.6,
    stuckReverse: 6,
    reverseTime: 1.2,
  },
  /**
   * Streaming de población: la ciudad solo simula/dibuja lo cercano al jugador.
   * Los radios de aparición quedan fuera de la vista y el de retirada da margen
   * para no parpadear al girar o frenar. Todo se decide con `ctx.rng`.
   */
  population: {
    pedMax: 24,
    pedPerPulse: 3,
    pedSpawnMin: 120,
    pedSpawnMax: 800,
    pedDespawn: 1350,
    pedSpawnInterval: 18,
    pedSpawnTries: 24,
    pedRadius: 5,
    pedWalk: 52,
    pedRun: 125,
    pedFleeRange: 90,
    pedFleeTime: 1.1,
    pedAlert: 2,
    trafficSeed: 4,
    trafficSpawnMin: 420,
    trafficSpawnMax: 950,
    trafficDespawn: 1700,
    trafficSpawnInterval: 45,
    trafficPerPulse: 2,
    trafficSpawnTries: 24,
  },
  /** Consecuencias de atropellar peatones (delito, no gore). */
  crime: {
    hitSpeed: 70,
    timePenalty: 3,
    scorePenalty: 25,
    heatTime: 20,
    maxWanted: 3,
    downTime: 2.2,
    /** Patrullas: una por estrella, aparecen fuera de la vista y persiguen. */
    policeSpawnInterval: 45,
    policeSpawnTries: 24,
    policeCatchRadius: 30,
  },
  pedColors: [ARCADE_PALETTE.points, '#e9c46a', '#90be6d', '#b5838d', '#8ecae6', '#ffb4a2'],
  camera: { onFoot: 1.55, fast: 0.95, smoothing: 8, zoomSmoothing: 2.5, lookAhead: 0.3 },
  colors: [ARCADE_PALETTE.points, ARCADE_PALETTE.sky, '#ef5350', '#ab47bc', '#66bb6a', '#eceff1', '#90a4ae', ARCADE_PALETTE.points],
} as const;

export type CarType = 'sedan' | 'coupe' | 'van' | 'truck';
export type CarDriver = 'parked' | 'traffic' | 'player' | 'police';

export interface CarSpec {
  readonly length: number;
  readonly width: number;
  readonly power: number;
  readonly top: number;
  readonly mass: number;
  readonly weight: number;
}

export const CAR_TYPES: Readonly<Record<CarType, CarSpec>> = {
  sedan: { length: 34, width: 18, power: 1, top: 1, mass: 1, weight: 45 },
  coupe: { length: 32, width: 17, power: 1.15, top: 1.1, mass: 0.9, weight: 20 },
  van: { length: 42, width: 20, power: 0.8, top: 0.85, mass: 1.7, weight: 20 },
  truck: { length: 56, width: 22, power: 0.65, top: 0.75, mass: 3.2, weight: 15 },
};

const CAR_TYPE_KEYS = Object.keys(CAR_TYPES) as CarType[];
const CAR_TYPE_WEIGHT = CAR_TYPE_KEYS.reduce((sum, key) => sum + CAR_TYPES[key].weight, 0);

export interface GtaCar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  steer: number;
  braking: boolean;
  sliding: boolean;
  type: CarType;
  color: string;
  length: number;
  width: number;
  mass: number;
  hitR: number;
  hitOff: number;
  driver: CarDriver;
  /** Arista actual del carril (solo tráfico). */
  edge: number;
  /** Siguiente arista elegida al acercarse al cruce, o -1. */
  nextEdge: number;
  aggr: number;
  stuck: number;
  reverseT: number;
}

export interface GtaPlayer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  radius: number;
  /** Índice en `cars`, o -1 a pie. */
  inCar: number;
  /** Índice de coche al alcance para entrar, o -1. */
  nearCar: number;
}

export interface GtaCamera {
  x: number;
  y: number;
  zoom: number;
  targetZoom: number;
}

export type PedMode = 'walk' | 'flee' | 'down';

export interface GtaPed {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  mode: PedMode;
  /** Segundos que quedan huyendo de un coche. */
  fleeT: number;
  /** Segundos hasta el próximo cambio de rumbo. */
  wanderT: number;
  /** Enfriamiento del aviso de juice, para no emitir por tick. */
  alert: number;
  /** Segundos que queda en el suelo tras un atropello. */
  downT: number;
  color: string;
}

export interface GtaState {
  seed: number;
  paused: boolean;
  over: boolean;
  generation: number;
  winner: number | null;
  ticks: number;
  time: number;
  score: number;
  checkpoints: number;
  distance: number;
  player: GtaPlayer;
  cars: GtaCar[];
  peds: GtaPed[];
  /** Estrellas de búsqueda (0..3) por atropellos recientes. */
  wanted: number;
  /** Segundos hasta que baja una estrella. */
  wantedTimer: number;
  /** La última persecución terminó con captura. */
  busted: boolean;
  target: { x: number; y: number };
  camera: GtaCamera;
}

interface CarControls {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

const IDLE: CarControls = { throttle: 0, brake: 0, steer: 0, handbrake: false };

function wrapAngle(angle: number): number {
  let result = angle;
  while (result > Math.PI) result -= Math.PI * 2;
  while (result < -Math.PI) result += Math.PI * 2;
  return result;
}

function carSpeed(car: GtaCar): number {
  return Math.hypot(car.vx, car.vy);
}

function makeCar(
  x: number,
  y: number,
  angle: number,
  type: CarType,
  color: string,
  driver: CarDriver,
): GtaCar {
  const spec = CAR_TYPES[type];
  const hitR = spec.width / 2 + 0.5;
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    angle,
    steer: 0,
    braking: false,
    sliding: false,
    type,
    color,
    length: spec.length,
    width: spec.width,
    mass: spec.mass,
    hitR,
    hitOff: spec.length / 2 - hitR,
    driver,
    edge: -1,
    nextEdge: -1,
    aggr: 1,
    stuck: 0,
    reverseT: 0,
  };
}

function pickCarType(rng: RNG): CarType {
  let r = rng.next() * CAR_TYPE_WEIGHT;
  for (const key of CAR_TYPE_KEYS) {
    r -= CAR_TYPES[key].weight;
    if (r < 0) return key;
  }
  return 'sedan';
}

function pickColor(rng: RNG): string {
  return GTA2D.colors[rng.int(GTA2D.colors.length)] ?? ARCADE_PALETTE.points;
}

/**
 * Física del coche portada del prototipo: la velocidad vive en coordenadas de
 * mundo y se descompone en longitudinal/lateral; el derrape nace de que el
 * ángulo gira más rápido de lo que se corrige la componente lateral.
 */
function updateCar(car: GtaCar, controls: CarControls, map: CityMap, dt: number): void {
  const V = GTA2D.vehicle;
  const spec = CAR_TYPES[car.type];
  const surface = map.surfaceAt(car.x, car.y);

  car.steer += (controls.steer - car.steer) * Math.min(1, V.steerResponse * dt);

  let fx = Math.cos(car.angle);
  let fy = Math.sin(car.angle);
  const forward0 = car.vx * fx + car.vy * fy;
  const speed = Math.abs(forward0);
  let turn =
    ((car.steer * V.steerRate * Math.min(1, speed / V.steerMinSpeed)) /
      (1 + speed / V.steerFalloff)) *
    (controls.handbrake ? V.handbrakeTurnBoost : 1);
  car.angle += turn * Math.sign(forward0) * dt;

  fx = Math.cos(car.angle);
  fy = Math.sin(car.angle);
  const rx = -fy;
  const ry = fx;
  let forward = car.vx * fx + car.vy * fy;
  let lateral = car.vx * rx + car.vy * ry;

  const maxSpeed = V.maxSpeed * spec.top * surface.speed;
  const engine = V.engine * spec.power;
  car.braking = false;
  if (controls.throttle > 0) {
    if (forward < -5) {
      forward += V.brake * dt;
      car.braking = true;
    } else {
      forward += engine * controls.throttle * dt;
    }
  }
  if (controls.brake > 0) {
    if (forward > 5) {
      forward -= V.brake * dt;
      car.braking = true;
    } else if (forward > -V.reverseMax) {
      forward -= V.reverseAccel * dt;
    }
  }
  forward -= forward * (V.drag + surface.drag) * dt;
  if (controls.throttle === 0 && controls.brake === 0) {
    forward -= Math.sign(forward) * Math.min(Math.abs(forward), V.rolling * dt);
  }
  if (controls.handbrake) forward -= forward * V.handbrakeDrag * dt;
  if (forward > maxSpeed) forward -= (forward - maxSpeed) * Math.min(1, 3 * dt);
  forward = clamp(forward, -V.reverseMax, V.maxSpeed * spec.top);

  let grip = (controls.handbrake ? V.gripHandbrake : V.grip) * surface.grip;
  if (Math.abs(lateral) > V.slideThreshold) grip *= V.slideGripFactor;
  lateral *= Math.exp(-grip * dt);
  car.sliding = Math.abs(lateral) > V.skidThreshold;

  car.vx = fx * forward + rx * lateral;
  car.vy = fy * forward + ry * lateral;
  car.x += car.vx * dt;
  car.y += car.vy * dt;

  const cos = Math.cos(car.angle);
  const sin = Math.sin(car.angle);
  for (const offset of [car.hitOff, -car.hitOff]) {
    const point = { x: car.x + cos * offset, y: car.y + sin * offset };
    const ox = point.x;
    const oy = point.y;
    if (!resolveCircleTiles(point, car.hitR, map)) continue;
    const dx = point.x - ox;
    const dy = point.y - oy;
    car.x += dx;
    car.y += dy;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) continue;
    const nx = dx / d;
    const ny = dy / d;
    const vn = car.vx * nx + car.vy * ny;
    if (vn < 0) {
      car.vx -= (1 + V.bounce) * vn * nx;
      car.vy -= (1 + V.bounce) * vn * ny;
      car.vx *= V.wallFriction;
      car.vy *= V.wallFriction;
    }
  }
}

/** Siguiente arista en un cruce: prefiere seguir recto y evita dar la vuelta. */
function chooseNext(map: CityMap, edgeId: number, rng: RNG): number {
  const edge = map.net.edges[edgeId];
  if (edge === undefined) return -1;
  const node = map.net.nodes[edge.b];
  if (node === undefined) return -1;
  const outs = node.out;
  if (outs.length === 0) return -1;
  let total = 0;
  const weights = outs.map((id) => {
    const candidate = map.net.edges[id];
    if (candidate === undefined) return 0;
    if (candidate.b === edge.a && outs.length > 1) return 0;
    const weight = candidate.dx * edge.dx + candidate.dy * edge.dy > 0.5 ? 3 : 1;
    total += weight;
    return weight;
  });
  if (total === 0) return outs[0] ?? -1;
  let r = rng.next() * total;
  for (let i = 0; i < outs.length; i++) {
    r -= weights[i] ?? 0;
    if (r < 0) return outs[i] ?? -1;
  }
  return outs[outs.length - 1] ?? -1;
}

/** Conducción del tráfico: seguimiento de carril, anticipación y frenado. */
function trafficControls(
  car: GtaCar,
  state: GtaState,
  map: CityMap,
  rng: RNG,
  dt: number,
): CarControls {
  const T = GTA2D.traffic;
  let edge = map.net.edges[car.edge];
  if (edge === undefined) {
    const hit = map.net.nearestLane(car.x, car.y, Math.cos(car.angle), Math.sin(car.angle));
    if (hit === null) return IDLE;
    car.edge = hit.edge.id;
    car.nextEdge = -1;
    edge = hit.edge;
  }
  const speed = carSpeed(car);
  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);

  let t = (car.x - edge.sx) * edge.dx + (car.y - edge.sy) * edge.dy;
  const lateral = -(car.x - edge.sx) * edge.dy + (car.y - edge.sy) * edge.dx;
  if (Math.abs(lateral) > 140 || t < -140 || t > edge.len + 140) {
    const hit = map.net.nearestLane(car.x, car.y, fx, fy);
    if (hit !== null) {
      car.edge = hit.edge.id;
      car.nextEdge = -1;
      edge = hit.edge;
      t = hit.t;
    }
  }
  let remaining = edge.len - t;
  if (car.nextEdge < 0 && remaining < T.lookahead + 60) {
    car.nextEdge = chooseNext(map, edge.id, rng);
  }
  let next = map.net.edges[car.nextEdge];
  if (next !== undefined && remaining < T.arrive) {
    car.edge = next.id;
    car.nextEdge = -1;
    edge = next;
    next = undefined;
    t = (car.x - edge.sx) * edge.dx + (car.y - edge.sy) * edge.dy;
    remaining = edge.len - t;
  }

  const look = T.lookahead + speed * 0.2;
  let targetX: number;
  let targetY: number;
  if (remaining >= look || next === undefined) {
    const s = Math.min(edge.len, Math.max(t, 0) + look);
    targetX = edge.sx + edge.dx * s;
    targetY = edge.sy + edge.dy * s;
  } else {
    const s = look - remaining;
    targetX = next.sx + next.dx * s;
    targetY = next.sy + next.dy * s;
  }
  const error = wrapAngle(Math.atan2(targetY - car.y, targetX - car.x) - car.angle);

  let target = (edge.kind === 'highway' ? T.highway : T.cruise) * car.aggr;
  if (next !== undefined && remaining < 110 && next.dx * edge.dx + next.dy * edge.dy < 0.5) {
    target = Math.min(target, 75);
  }
  target *= 1 - Math.min(0.5, Math.abs(error) * 0.5);

  const stopDistance = T.stopBase + speed * T.stopSpeedK;
  for (const other of state.cars) {
    if (other === car) continue;
    const dx = other.x - car.x;
    const dy = other.y - car.y;
    const along = dx * fx + dy * fy;
    if (along <= 0 || along > stopDistance + (car.length + other.length) / 2) continue;
    const side = -dx * fy + dy * fx;
    if (Math.abs(side) > (car.width + other.width) / 2 + 4) continue;
    const gap = along - (car.length + other.length) / 2;
    target = Math.min(target, Math.max(0, gap - 6) * 2.5);
  }

  car.stuck = speed < 6 ? car.stuck + dt : 0;
  if (car.stuck > T.stuckReverse && car.reverseT <= 0) {
    car.reverseT = T.reverseTime;
    car.stuck = T.stuckReverse - 3;
  }

  const controls: CarControls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  if (car.reverseT > 0) {
    car.reverseT -= dt;
    controls.brake = 1;
    controls.steer = -clamp(error * 2.4, -1, 1);
    return controls;
  }
  controls.steer = clamp(error * 2.4, -1, 1);
  const difference = target - speed;
  controls.throttle = difference > 2 ? Math.min(0.7, difference / 70) : 0;
  controls.brake = difference < -14 && speed > 8 ? 1 : 0;
  return controls;
}

function collideCars(a: GtaCar, b: GtaCar): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDistance = a.width / 2 + b.width / 2 + 2;
  const d2 = dx * dx + dy * dy;
  if (d2 >= minDistance * minDistance || d2 < 1e-9) return 0;
  const d = Math.sqrt(d2);
  const nx = dx / d;
  const ny = dy / d;
  const overlap = minDistance - d;
  const inverseA = 1 / a.mass;
  const inverseB = 1 / b.mass;
  const sum = inverseA + inverseB;
  a.x -= nx * overlap * (inverseA / sum);
  a.y -= ny * overlap * (inverseA / sum);
  b.x += nx * overlap * (inverseB / sum);
  b.y += ny * overlap * (inverseB / sum);

  const relative = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (relative >= 0) return 0;
  const impulse = (-(1 + 0.3) * relative) / sum;
  a.vx -= nx * impulse * inverseA;
  a.vy -= ny * impulse * inverseA;
  b.vx += nx * impulse * inverseB;
  b.vy += ny * impulse * inverseB;
  return -relative;
}

/** Checkpoint sobre un nodo de la red, a una distancia jugable del actual. */
function pickTarget(map: CityMap, fromX: number, fromY: number, rng: RNG): { x: number; y: number } {
  const nodes = map.net.nodes;
  if (nodes.length === 0) return { x: fromX, y: fromY };
  let fallback: { x: number; y: number } = { x: fromX, y: fromY };
  let fallbackDistance = -1;
  for (let attempt = 0; attempt < 48; attempt++) {
    const node = nodes[rng.int(nodes.length)];
    if (node === undefined) continue;
    const distance = Math.hypot(node.x - fromX, node.y - fromY);
    if (distance > fallbackDistance) {
      fallbackDistance = distance;
      fallback = { x: node.x, y: node.y };
    }
    if (distance >= 320 && distance <= 1200) return { x: node.x, y: node.y };
  }
  return fallback;
}

function spawnParked(state: GtaState, map: CityMap): void {
  const city = map.cities[0];
  if (city === undefined) return;
  const lines = cityLines(city);
  const parked = [
    makeCar(
      (lines.colX(3) + 6) * TILE,
      (lines.rowY(3) + 1.5) * TILE,
      0,
      'sedan',
      ARCADE_PALETTE.points,
      'parked',
    ),
    makeCar(
      (lines.colX(3) + 1.5) * TILE,
      (lines.rowY(3) + 7) * TILE,
      Math.PI / 2,
      'coupe',
      ARCADE_PALETTE.sky,
      'parked',
    ),
  ];
  state.cars.push(...parked);
}

function trafficCount(state: GtaState): number {
  let count = 0;
  for (const car of state.cars) if (car.driver === 'traffic') count += 1;
  return count;
}

/** Intenta colocar un coche de tráfico en un carril dentro de la corona dada. */
function spawnTrafficCar(
  state: GtaState,
  map: CityMap,
  ctx: StepContext,
  minDist: number,
  maxDist: number,
): boolean {
  const P = GTA2D.population;
  for (let attempt = 0; attempt < P.trafficSpawnTries; attempt++) {
    const edge = map.net.edges[ctx.rng.int(map.net.edges.length)];
    if (edge === undefined || edge.len < 120) continue;
    const t = ctx.rng.range(30, edge.len - 30);
    const x = edge.sx + edge.dx * t;
    const y = edge.sy + edge.dy * t;
    const distance = Math.hypot(x - state.player.x, y - state.player.y);
    if (distance < minDist || distance > maxDist) continue;
    if (map.isSolid(Math.floor(x / TILE), Math.floor(y / TILE))) continue;
    const car = makeCar(
      x,
      y,
      Math.atan2(edge.dy, edge.dx),
      pickCarType(ctx.rng),
      pickColor(ctx.rng),
      'traffic',
    );
    car.edge = edge.id;
    car.aggr = ctx.rng.range(0.85, 1.15);
    const initial = 90 * car.aggr;
    car.vx = edge.dx * initial;
    car.vy = edge.dy * initial;
    state.cars.push(car);
    return true;
  }
  return false;
}

function policeCount(state: GtaState): number {
  let count = 0;
  for (const car of state.cars) if (car.driver === 'police') count += 1;
  return count;
}

/** Persecución simple: apunta al jugador y acelera; las paredes las resuelve `updateCar`. */
function policeControls(car: GtaCar, state: GtaState): CarControls {
  const error = wrapAngle(
    Math.atan2(state.player.y - car.y, state.player.x - car.x) - car.angle,
  );
  return { throttle: 1, brake: 0, steer: clamp(error * 2.2, -1, 1), handbrake: false };
}

/** Una patrulla por estrella; al limpiar la búsqueda se retiran todas. */
function updatePolicePresence(state: GtaState, map: CityMap, ctx: StepContext): void {
  const C = GTA2D.crime;
  const count = policeCount(state);
  if (state.wanted === 0) {
    if (count > 0) {
      state.cars = state.cars.filter((car) => car.driver !== 'police');
      state.player.nearCar = -1;
    }
    return;
  }
  if (count >= state.wanted) return;
  if (state.ticks % C.policeSpawnInterval !== 0) return;
  const view =
    Math.hypot(GTA2D.width, GTA2D.height) / (2 * Math.max(0.8, state.camera.zoom));
  spawnPoliceCar(state, map, ctx, Math.max(280, view * 1.1), 900);
}

/** Coloca una patrulla en la red de carreteras, fuera de la vista del jugador. */
function spawnPoliceCar(
  state: GtaState,
  map: CityMap,
  ctx: StepContext,
  minDist: number,
  maxDist: number,
): boolean {
  const C = GTA2D.crime;
  for (let attempt = 0; attempt < C.policeSpawnTries; attempt++) {
    const edge = map.net.edges[ctx.rng.int(map.net.edges.length)];
    if (edge === undefined || edge.len < 120) continue;
    const t = ctx.rng.range(30, edge.len - 30);
    const x = edge.sx + edge.dx * t;
    const y = edge.sy + edge.dy * t;
    const distance = Math.hypot(x - state.player.x, y - state.player.y);
    if (distance < minDist || distance > maxDist) continue;
    if (map.isSolid(Math.floor(x / TILE), Math.floor(y / TILE))) continue;
    const car = makeCar(
      x,
      y,
      Math.atan2(edge.dy, edge.dx),
      'coupe',
      '#eef2ff',
      'police',
    );
    car.aggr = 1.2;
    car.vx = edge.dx * 160;
    car.vy = edge.dy * 160;
    state.cars.push(car);
    ctx.emit('police', { x, y, wanted: state.wanted });
    return true;
  }
  return false;
}

/** Coloca un peatón sobre un tile transitable de la corona de streaming. */
function spawnPed(state: GtaState, map: CityMap, ctx: StepContext): boolean {
      const P = GTA2D.population;
    // La vista cambia con el zoom: en coche hay que spawnear más lejos para
    // que la población no aparezca de golpe en el centro de la pantalla.
    const view =
      Math.hypot(GTA2D.width, GTA2D.height) / (2 * Math.max(0.8, state.camera.zoom));
    const maxDistance = Math.min(P.pedSpawnMax, Math.max(P.pedSpawnMin + 200, view * 2.4));
    const angle = ctx.rng.next() * Math.PI * 2;
    const distance = ctx.rng.range(P.pedSpawnMin, maxDistance);
  const x = state.player.x + Math.cos(angle) * distance;
  const y = state.player.y + Math.sin(angle) * distance;
  if (map.isSolid(Math.floor(x / TILE), Math.floor(y / TILE))) return false;
  for (const car of state.cars) {
    if (Math.hypot(car.x - x, car.y - y) < car.length / 2 + P.pedRadius + 6) return false;
  }
  state.peds.push({
    x,
    y,
    vx: 0,
    vy: 0,
    angle: ctx.rng.next() * Math.PI * 2,
    mode: 'walk',
    fleeT: 0,
    wanderT: ctx.rng.range(1.2, 4.2),
    alert: 0,
    downT: 0,
    color: GTA2D.pedColors[ctx.rng.int(GTA2D.pedColors.length)] ?? ARCADE_PALETTE.points,
  });
  return true;
}

function updatePed(ped: GtaPed, state: GtaState, map: CityMap, ctx: StepContext, dt: number): void {
  const P = GTA2D.population;
  const C = GTA2D.crime;
  if (ped.mode === 'down') {
    ped.downT -= dt;
    ped.vx = 0;
    ped.vy = 0;
    if (ped.downT <= 0) {
      ped.downT = 0;
      ped.mode = 'flee';
      ped.fleeT = P.pedFleeTime;
      ped.alert = P.pedAlert;
      ped.angle = ctx.rng.next() * Math.PI * 2;
    }
    return;
  }
  let threat: GtaCar | null = null;
  let threatDistance: number = P.pedFleeRange;
  for (const car of state.cars) {
    if (car.driver === 'parked') continue;
    const distance = Math.hypot(car.x - ped.x, car.y - ped.y);
    if (distance < threatDistance && carSpeed(car) > 45) {
      threat = car;
      threatDistance = distance;
    }
  }
  if (threat !== null) {
    ped.mode = 'flee';
    ped.fleeT = P.pedFleeTime;
    ped.angle = Math.atan2(ped.y - threat.y, ped.x - threat.x);
    if (ped.alert <= 0) {
      ped.alert = P.pedAlert;
      ctx.emit('pedFlee', { x: ped.x, y: ped.y });
    }
  }
  ped.alert = Math.max(0, ped.alert - dt);
  if (ped.fleeT > 0) {
    ped.fleeT -= dt;
    if (ped.fleeT <= 0) ped.mode = 'walk';
  }

  ped.wanderT -= dt;
  if (ped.mode === 'walk' && ped.wanderT <= 0) {
    ped.angle += ctx.rng.range(-1.6, 1.6);
    ped.wanderT = ctx.rng.range(1.8, 4.5);
  }

  // Gira al encontrar una pared en la dirección de avance.
  const probe = P.pedRadius + 7;
  const aheadX = ped.x + Math.cos(ped.angle) * probe;
  const aheadY = ped.y + Math.sin(ped.angle) * probe;
  if (map.isSolid(Math.floor(aheadX / TILE), Math.floor(aheadY / TILE))) {
    ped.angle += 1.4 + ctx.rng.next() * 1.2;
    if (ped.mode === 'walk') ped.wanderT = Math.max(ped.wanderT, 0.8);
  }

  const speed = ped.mode === 'flee' ? P.pedRun : P.pedWalk;
  ped.vx = Math.cos(ped.angle) * speed;
  ped.vy = Math.sin(ped.angle) * speed;
  ped.x += ped.vx * dt;
  ped.y += ped.vy * dt;
  resolveCircleTiles(ped, P.pedRadius, map);

  // Si un coche lo alcanza: a poca velocidad lo aparta; por encima del umbral
  // de delito cae, la entrega pierde tiempo/puntos y sube la búsqueda.
  let struck: GtaCar | null = null;
  for (const car of state.cars) {
    const dx = ped.x - car.x;
    const dy = ped.y - car.y;
    const minDistance = car.width / 2 + P.pedRadius + 1;
    const d2 = dx * dx + dy * dy;
    if (d2 >= minDistance * minDistance) continue;
    if (struck === null && carSpeed(car) >= C.hitSpeed) struck = car;
    const distance = Math.sqrt(d2) || 0.001;
    ped.x = car.x + (dx / distance) * minDistance;
    ped.y = car.y + (dy / distance) * minDistance;
    ped.mode = 'flee';
    ped.fleeT = Math.max(ped.fleeT, P.pedFleeTime * 0.8);
    if (struck === null && ped.alert <= 0) {
      ped.alert = P.pedAlert;
      ctx.emit('pedDodge', { x: ped.x, y: ped.y });
    }
  }
  if (struck !== null) {
    ped.mode = 'down';
    ped.downT = C.downTime;
    ped.vx = 0;
    ped.vy = 0;
    ped.alert = P.pedAlert;
    state.wanted = Math.min(C.maxWanted, state.wanted + 1);
    state.wantedTimer = C.heatTime;
    state.time = Math.max(0, state.time - C.timePenalty);
    state.score = Math.max(0, state.score - C.scorePenalty);
    ctx.emit('pedHit', { x: ped.x, y: ped.y, speed: carSpeed(struck), wanted: state.wanted });
    ctx.emit('crime', { x: ped.x, y: ped.y, wanted: state.wanted });
  }
}

/**
 * Streaming de población: retira lo que queda lejos y repuebla la corona
 * cercana. Se ejecuta al principio del tick y solo con `ctx.rng`, así que el
 * resultado depende de la semilla y de la posición del jugador, no del render.
 */
function streamPopulation(state: GtaState, map: CityMap, ctx: StepContext): void {
  const P = GTA2D.population;
  for (let i = state.peds.length - 1; i >= 0; i--) {
    const ped = state.peds[i];
    if (ped === undefined) continue;
    if (Math.hypot(ped.x - state.player.x, ped.y - state.player.y) > P.pedDespawn) {
      state.peds.splice(i, 1);
    }
  }

  for (let i = state.cars.length - 1; i >= 0; i--) {
    const car = state.cars[i];
    if (car === undefined || car.driver !== 'traffic') continue;
    if (Math.hypot(car.x - state.player.x, car.y - state.player.y) <= P.trafficDespawn) continue;
    state.cars.splice(i, 1);
    // Los índices de coche se desplazan: el jugador y el alcance se reajustan.
    if (state.player.inCar > i) state.player.inCar -= 1;
    state.player.nearCar = -1;
  }

  if (state.ticks % P.pedSpawnInterval === 0) {
    const budget = Math.min(P.pedPerPulse, P.pedMax - state.peds.length);
    for (let i = 0; i < budget; i++) spawnPed(state, map, ctx);
  }
  if (state.ticks % P.trafficSpawnInterval === 0) {
    const budget = Math.min(P.trafficPerPulse, GTA2D.traffic.max - trafficCount(state));
    const view =
      Math.hypot(GTA2D.width, GTA2D.height) / (2 * Math.max(0.8, state.camera.zoom));
    const minDistance = Math.max(180, view * 0.5);
    for (let i = 0; i < budget; i++) {
      spawnTrafficCar(state, map, ctx, minDistance, P.trafficSpawnMax);
    }
  }
}

/** Población inicial: unos coches y peatones ya colocados al arrancar. */
function seedPopulation(state: GtaState, map: CityMap, ctx: StepContext): void {
  for (let i = 0; i < GTA2D.population.trafficSeed; i++) {
    spawnTrafficCar(state, map, ctx, 240, 1600);
  }
  for (let i = 0; i < 6; i++) spawnPed(state, map, ctx);
}

function createState(seed: number, ctx: StepContext): GtaState {
  const map = getCityMap(seed);
  const state: GtaState = {
    seed,
    paused: false,
    over: false,
    generation: 1,
    winner: null,
    ticks: 0,
    time: GTA2D.initialTime,
    score: 0,
    checkpoints: 0,
    distance: 0,
    player: {
      x: map.spawn.x,
      y: map.spawn.y,
      vx: 0,
      vy: 0,
      angle: 0,
      radius: GTA2D.player.radius,
      inCar: -1,
      nearCar: -1,
    },
    cars: [],
    peds: [],
    wanted: 0,
    wantedTimer: 0,
    busted: false,
    target: { x: map.spawn.x, y: map.spawn.y },
    camera: {
      x: map.spawn.x,
      y: map.spawn.y,
      zoom: GTA2D.camera.onFoot,
      targetZoom: GTA2D.camera.onFoot,
    },
  };
  spawnParked(state, map);
  seedPopulation(state, map, ctx);
  state.target = pickTarget(map, state.player.x, state.player.y, ctx.rng);
  return state;
}

function resetState(state: GtaState, ctx: StepContext): void {
  const next = createState(state.seed, ctx);
  state.paused = false;
  state.over = false;
  state.winner = null;
  state.generation += 1;
  state.ticks = 0;
  state.time = next.time;
  state.score = 0;
  state.checkpoints = 0;
  state.distance = 0;
  state.player = next.player;
  state.cars = next.cars;
  state.peds = next.peds;
  state.wanted = next.wanted;
  state.wantedTimer = next.wantedTimer;
  state.busted = next.busted;
  state.target = next.target;
  state.camera = next.camera;
  ctx.emit('restart', { generation: state.generation });
}

function nearestCar(state: GtaState, x: number, y: number, maxDistance: number): number {
  let best = -1;
  let bestDistance = maxDistance;
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (car === undefined || car.driver === 'police') continue;
    const distance = Math.hypot(car.x - x, car.y - y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

function exitCar(state: GtaState, map: CityMap, car: GtaCar): void {
  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  const rx = -fy;
  const ry = fx;
  const side = car.width / 2 + state.player.radius + 4;
  const back = car.length / 2 + state.player.radius + 4;
  const candidates = [
    { x: car.x - rx * side, y: car.y - ry * side },
    { x: car.x + rx * side, y: car.y + ry * side },
    { x: car.x - fx * back, y: car.y - fy * back },
  ];
  let position = { x: car.x, y: car.y };
  for (const candidate of candidates) {
    if (!resolveCircleTiles(candidate, state.player.radius, map)) {
      position = candidate;
      break;
    }
  }
  state.player.x = position.x;
  state.player.y = position.y;
  state.player.vx = 0;
  state.player.vy = 0;
  state.player.inCar = -1;
  car.driver = 'parked';
  car.vx = 0;
  car.vy = 0;
}

export const gta2dGame = defineGame<GtaState>({
  id: 'gta2d',
  meta: {
    title: 'GTA 2D: Costa Neón',
    players: [1],
    modes: ['solo', 'vsAI', 'demo'],
  },
  actions: ['up', 'down', 'left', 'right', 'enter', 'handbrake', 'pause', 'restart'],
  progression: {
    id: 'gta2d',
    levels: [
      { speed: 1, spawnInterval: 120, hazard: 0, label: 'Costa Neón' },
      { speed: 1.1, spawnInterval: 100, hazard: 0.15, label: 'Pinar Alto' },
      { speed: 1.22, spawnInterval: 85, hazard: 0.3, label: 'San Cobre' },
    ],
    pointsPerLevel: 2,
    dda: { enabled: true, window: 500, maxAdjust: 0.08 },
    patterns: ['grid', 'town', 'lots'],
    avoidRepeat: 1,
  },

  init(seed, ctx) {
    return createState(seed, ctx);
  },

  step(state, ctx) {
    if (handleLifecycle(state, ctx, state.checkpoints, () => resetState(state, ctx))) return;

    const dt = ctx.clock.dt;
    const map = getCityMap(state.seed);
    state.ticks += 1;

    // Streaming antes de leer índices de coche: retira población lejana y
    // repuebla la corona cercana sin depender del render.
    streamPopulation(state, map, ctx);

    // La búsqueda baja una estrella cada `heatTime` segundos sin delinquir.
    if (state.wanted > 0) {
      state.wantedTimer -= dt;
      if (state.wantedTimer <= 0) {
        state.wanted = Math.max(0, state.wanted - 1);
        state.wantedTimer = state.wanted > 0 ? GTA2D.crime.heatTime : 0;
        if (state.wanted === 0) ctx.emit('heatCleared', {});
      }
    }

    updatePolicePresence(state, map, ctx);

    state.time -= dt;
    if (state.time <= 0) {
      state.time = 0;
      state.over = true;
      state.winner = null;
      state.player.nearCar = -1;
      ctx.emit('gameOver', { score: state.score, checkpoints: state.checkpoints });
      return;
    }

    const player = state.player;
    const driving = player.inCar >= 0 ? state.cars[player.inCar] : undefined;
    // A pie el alcance se mide antes de consumir `enter`, para poder subir en
    // el mismo tick en que el jugador llega al coche.
    if (player.inCar < 0) {
      player.nearCar = nearestCar(state, player.x, player.y, GTA2D.enterRange);
    }

    if (ctx.actions.consume('enter')) {
      if (driving !== undefined) {
        exitCar(state, map, driving);
        ctx.emit('carExit', { x: driving.x, y: driving.y });
      } else if (player.nearCar >= 0) {
        const car = state.cars[player.nearCar];
        if (car !== undefined) {
          player.inCar = player.nearCar;
          player.nearCar = -1;
          car.driver = 'player';
          car.reverseT = 0;
          car.stuck = 0;
          player.x = car.x;
          player.y = car.y;
          player.vx = 0;
          player.vy = 0;
          ctx.emit('carEnter', { x: car.x, y: car.y, type: car.type });
        }
      }
    }

    const active = player.inCar >= 0 ? state.cars[player.inCar] : undefined;

    if (active !== undefined) {
      updateCar(
        active,
        {
          throttle: ctx.actions.isDown('up') ? 1 : 0,
          brake: ctx.actions.isDown('down') ? 1 : 0,
          steer: ctx.actions.axis('left', 'right'),
          handbrake: ctx.actions.isDown('handbrake'),
        },
        map,
        dt,
      );
      player.x = active.x;
      player.y = active.y;
      player.angle = active.angle;
      player.vx = 0;
      player.vy = 0;
      player.nearCar = -1;
      state.distance += carSpeed(active) * dt;
      if (state.ticks % 8 === 0) {
        ctx.emit('engineSound', {
          speed: clamp(carSpeed(active) / GTA2D.vehicle.maxSpeed, 0, 1),
          sliding: active.sliding,
        });
      }
      if (active.sliding && state.ticks % 12 === 0) {
        ctx.emit('skid', { x: active.x, y: active.y });
      }
    } else {
      const ax = ctx.actions.axis('left', 'right');
      const ay = ctx.actions.axis('up', 'down');
      const length = Math.hypot(ax, ay);
      if (length > 0) {
        player.vx += (ax / length) * GTA2D.player.accel * dt;
        player.vy += (ay / length) * GTA2D.player.accel * dt;
      } else {
        const speed = Math.hypot(player.vx, player.vy);
        if (speed > 0) {
          const drop = Math.min(speed, GTA2D.player.friction * dt);
          player.vx -= (player.vx / speed) * drop;
          player.vy -= (player.vy / speed) * drop;
        }
      }
      const speed = Math.hypot(player.vx, player.vy);
      if (speed > GTA2D.player.maxSpeed) {
        player.vx = (player.vx / speed) * GTA2D.player.maxSpeed;
        player.vy = (player.vy / speed) * GTA2D.player.maxSpeed;
      }
      player.x += player.vx * dt;
      player.y += player.vy * dt;
      resolveCircleTiles(player, player.radius, map);
      if (speed > 4) player.angle = Math.atan2(player.vy, player.vx);
      player.nearCar = nearestCar(state, player.x, player.y, GTA2D.enterRange);
    }

    // Tráfico: cada coche mantiene su carril con azar del motor y progresión.
    const speedScale = ctx.progression.state.speed;
    for (const car of state.cars) {
      if (car.driver !== 'traffic') continue;
      const controls = trafficControls(car, state, map, ctx.rng, dt);
      controls.throttle = Math.min(1, controls.throttle * speedScale);
      updateCar(car, controls, map, dt);
    }

    // Patrullas: persiguen al jugador mientras haya estrellas de búsqueda.
    for (const car of state.cars) {
      if (car.driver !== 'police') continue;
      updateCar(car, policeControls(car, state), map, dt);
    }

    // Colisiones coche↔coche (círculos); el juice solo se emite si hay jugador.
    for (let i = 0; i < state.cars.length; i++) {
      const a = state.cars[i];
      if (a === undefined) continue;
      for (let j = i + 1; j < state.cars.length; j++) {
        const b = state.cars[j];
        if (b === undefined) continue;
        const impact = collideCars(a, b);
        if (impact > 80 && (a === active || b === active)) {
          const x = (a.x + b.x) / 2;
          const y = (a.y + b.y) / 2;
          ctx.emit('crash', { x, y, speed: impact });
          ctx.emit('hit', { x, y, strength: clamp(impact / 200, 0, 1) });
          ctx.emit('explode', { x, y, small: impact < 160 });
        }
      }
    }

    // Peatones: pasean, evitan paredes y huyen de los coches en marcha.
    for (const ped of state.peds) updatePed(ped, state, map, ctx, dt);

    // Si una patrulla alcanza al jugador, la huida termina (busted).
    const caught = state.cars.find(
      (car) =>
        car.driver === 'police' &&
        Math.hypot(car.x - player.x, car.y - player.y) <= GTA2D.crime.policeCatchRadius,
    );
    if (caught !== undefined) {
      state.over = true;
      state.busted = true;
      state.time = 0;
      state.winner = null;
      state.player.nearCar = -1;
      ctx.emit('busted', { x: caught.x, y: caught.y, wanted: state.wanted });
      ctx.emit('gameOver', {
        score: state.score,
        checkpoints: state.checkpoints,
        busted: true,
      });
      return;
    }

    // Checkpoint: entrega, puntos, tiempo y siguiente destino.
    const radius = GTA2D.checkpointRadius * (1 - ctx.progression.state.hazard * 0.25);
    if (Math.hypot(player.x - state.target.x, player.y - state.target.y) <= radius) {
      const previousLevel = ctx.progression.state.level;
      state.checkpoints += 1;
      state.score += GTA2D.checkpointPoints;
      state.time = Math.min(GTA2D.maxTime, state.time + GTA2D.checkpointBonusTime);
      ctx.progression.update(state.checkpoints);
      ctx.progression.observe(0.5);
      ctx.emit('checkpoint', { checkpoints: state.checkpoints, score: state.score });
      ctx.emit('pickup', { x: state.target.x, y: state.target.y });
      if (ctx.progression.state.level > previousLevel) {
        ctx.emit('levelUp', { level: ctx.progression.state.level + 1 });
      }
      state.target = pickTarget(map, player.x, player.y, ctx.rng);
    }

    // Cámara dinámica: se aleja y se adelanta con la velocidad.
    const tracked = active !== undefined ? active : player;
    const lookAhead = GTA2D.camera.lookAhead;
    const targetX = tracked.x + ('vx' in tracked ? tracked.vx * lookAhead : 0);
    const targetY = tracked.y + ('vy' in tracked ? tracked.vy * lookAhead : 0);
    const speedRatio =
      active === undefined
        ? 0
        : clamp(carSpeed(active) / GTA2D.vehicle.maxSpeed, 0, 1);
    const targetZoom =
      GTA2D.camera.onFoot + (GTA2D.camera.fast - GTA2D.camera.onFoot) * speedRatio;
    const moveFactor = 1 - Math.exp(-GTA2D.camera.smoothing * dt);
    const zoomFactor = 1 - Math.exp(-GTA2D.camera.zoomSmoothing * dt);
    state.camera.x += (targetX - state.camera.x) * moveFactor;
    state.camera.y += (targetY - state.camera.y) * moveFactor;
    state.camera.zoom += (targetZoom - state.camera.zoom) * zoomFactor;
    state.camera.targetZoom = targetZoom;
  },

  render(renderer, state, _alpha) {
    const ctx = renderer as CanvasRenderingContext2D | null;
    if (ctx === null || typeof ctx.clearRect !== 'function') return;
    const W = GTA2D.width;
    const H = GTA2D.height;
    const map = getCityMap(state.seed);
    const camera = state.camera;
    const zoom = camera.zoom > 0 ? camera.zoom : 1;

    ctx.save();
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0b0c10';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-camera.x, -camera.y);

    const halfW = W / (2 * zoom);
    const halfH = H / (2 * zoom);
    const tx0 = Math.max(0, Math.floor((camera.x - halfW) / TILE));
    const tx1 = Math.min(map.size - 1, Math.floor((camera.x + halfW) / TILE));
    const ty0 = Math.max(0, Math.floor((camera.y - halfH) / TILE));
    const ty1 = Math.min(map.size - 1, Math.floor((camera.y + halfH) / TILE));

    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const tile = map.get(tx, ty);
        ctx.fillStyle = tileColor(tile, map.variant(tx, ty));
        ctx.fillRect(tx * TILE, ty * TILE, TILE + 0.5, TILE + 0.5);
        if (tile === 2) {
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.fillRect(tx * TILE + 3, ty * TILE + 3, TILE - 6, TILE - 6);
        } else if (tile === 11) {
          ctx.fillStyle = 'rgba(125,249,255,0.12)';
          ctx.fillRect(tx * TILE, ty * TILE, TILE, 2);
        }
      }
    }

    // Destino: aro pulsante; el radio visible es el real de captura.
    const pulse = 1 + Math.sin(state.ticks * 0.12) * 0.08;
    ctx.strokeStyle = ARCADE_PALETTE.cyan;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(state.target.x, state.target.y, GTA2D.checkpointRadius * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(125,249,255,0.18)';
    ctx.fill();

    // Flecha de borde cuando el destino queda fuera de la vista.
    const offX = state.target.x - camera.x;
    const offY = state.target.y - camera.y;
    if (Math.abs(offX) > halfW || Math.abs(offY) > halfH) {
      const edge = Math.min(
        halfW / Math.max(Math.abs(offX), 1e-6),
        halfH / Math.max(Math.abs(offY), 1e-6),
      );
      ctx.save();
      ctx.translate(camera.x + offX * edge * 0.82, camera.y + offY * edge * 0.82);
      ctx.rotate(Math.atan2(offY, offX));
      ctx.shadowColor = ARCADE_PALETTE.cyan;
      ctx.shadowBlur = 8;
      ctx.fillStyle = ARCADE_PALETTE.cyan;
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-8, -8);
      ctx.lineTo(-8, 8);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.restore();
    }

    for (const ped of state.peds) {
      if (ped.mode === 'down') {
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.beginPath();
        ctx.ellipse(ped.x + 1.5, ped.y + 1.5, 8, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ped.color;
        ctx.beginPath();
        ctx.ellipse(ped.x, ped.y, 8, 3.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(8,10,18,0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
        continue;
      }
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.arc(ped.x + 1.5, ped.y + 1.5, GTA2D.population.pedRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ped.color;
      ctx.beginPath();
      ctx.arc(ped.x, ped.y, GTA2D.population.pedRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(8,10,18,0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#f6e0c8';
      ctx.beginPath();
      ctx.arc(ped.x + Math.cos(ped.angle) * 2, ped.y + Math.sin(ped.angle) * 2, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const car of state.cars) {
      ctx.save();
      ctx.translate(car.x, car.y);
      ctx.rotate(car.angle);
      const L = car.length;
      const WIDTH = car.width;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(-L / 2 + 2, -WIDTH / 2 + 2, L, WIDTH);
      ctx.fillStyle = car.color;
      ctx.fillRect(-L / 2, -WIDTH / 2, L, WIDTH);
      if (car.driver === 'police') {
        ctx.fillStyle = ARCADE_PALETTE.sky;
        ctx.fillRect(-L * 0.18, -WIDTH / 2, L * 0.36, 3);
        ctx.fillStyle = state.ticks % 24 < 12 ? ARCADE_PALETTE.rose : ARCADE_PALETTE.sky;
        ctx.fillRect(-3, -WIDTH / 2 + 1, 6, 3);
      }
      ctx.fillStyle = '#1b2a3a';
      ctx.fillRect(L * 0.08, -WIDTH / 2 + 2, L * 0.2, WIDTH - 4);
      ctx.fillRect(-L * 0.36, -WIDTH / 2 + 2, L * 0.12, WIDTH - 4);
      ctx.fillStyle = '#fff3b0';
      ctx.fillRect(L / 2 - 3, -WIDTH / 2 + 1, 3, 4);
      ctx.fillRect(L / 2 - 3, WIDTH / 2 - 5, 3, 4);
      ctx.fillStyle = car.braking ? '#ff3030' : '#7a1f1f';
      ctx.fillRect(-L / 2, -WIDTH / 2 + 1, 2, 4);
      ctx.fillRect(-L / 2, WIDTH / 2 - 5, 2, 4);
      ctx.restore();
    }

    if (state.player.inCar < 0) {
      ctx.save();
      ctx.translate(state.player.x, state.player.y);
      ctx.rotate(state.player.angle);
      ctx.fillStyle = '#ff4fa3';
      ctx.beginPath();
      ctx.arc(0, 0, state.player.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillRect(state.player.radius - 2, -2, 8, 4);
      ctx.restore();
    }

    ctx.restore();

    const active = state.player.inCar >= 0 ? state.cars[state.player.inCar] : undefined;
    const zone = map.cities.find(
      (city) =>
        camera.x >= city.x0 * TILE &&
        camera.x < city.x1 * TILE &&
        camera.y >= city.y0 * TILE &&
        camera.y < city.y1 * TILE,
    );
    ctx.fillStyle = 'rgba(4, 6, 20, 0.72)';
    ctx.fillRect(0, 0, W, 34);
    ctx.font = '14px "Press Start 2P", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = ARCADE_PALETTE.cyan;
    ctx.fillText(`PTS ${state.score}`, 10, 22);
    if (state.wanted > 0) {
      ctx.fillStyle = ARCADE_PALETTE.rose;
      ctx.fillText('★'.repeat(state.wanted), 112, 22);
      ctx.fillStyle = ARCADE_PALETTE.ink;
      ctx.fillText(`POLICÍA ${policeCount(state)}`, 156, 22);
    }
    if (state.busted) {
      ctx.fillStyle = ARCADE_PALETTE.rose;
      ctx.font = 'bold 24px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('CAPTURADO', W / 2, H / 2);
      ctx.textAlign = 'left';
      ctx.font = '14px "Press Start 2P", monospace';
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = ARCADE_PALETTE.points;
    ctx.fillText(`${zone?.name ?? 'Campo'} · ${state.checkpoints} entregas`, W / 2, 22);
    ctx.textAlign = 'right';
    ctx.fillStyle = state.time < 15 ? ARCADE_PALETTE.rose : ARCADE_PALETTE.cyan;
    ctx.fillText(`T ${state.time.toFixed(1)}`, W - 10, 22);

    ctx.textAlign = 'center';
    ctx.font = '14px "Press Start 2P", monospace';
    if (active !== undefined) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText(`${Math.round(carSpeed(active) * 0.47)} km/h`, W / 2, H - 48);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillText('E: bajar  ·  Espacio: freno de mano', W / 2, H - 26);
    } else if (state.player.nearCar >= 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText('E: entrar al coche', W / 2, H - 26);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillText('Busca el aro cian', W / 2, H - 26);
    }
    ctx.textAlign = 'start';
    ctx.restore();
  },

  observe(state) {
    const player = state.player;
    const car = player.inCar >= 0 ? state.cars[player.inCar] : undefined;
    const speed = car === undefined ? 0 : carSpeed(car) / GTA2D.vehicle.maxSpeed;
    const dx = state.target.x - player.x;
    const dy = state.target.y - player.y;
    const distance = Math.hypot(dx, dy);
    const nearest = nearestCar(state, player.x, player.y, 600);
    return new Float32Array([
      clamp(speed, 0, 1),
      Math.sin(player.angle),
      Math.cos(player.angle),
      clamp(distance / 1500, 0, 1),
      clamp(state.time / GTA2D.maxTime, 0, 1),
      player.inCar >= 0 ? 1 : 0,
      clamp(state.checkpoints / 10, 0, 1),
      clamp(nearest < 0 ? 1 : 1 - Math.hypot(state.cars[nearest]!.x - player.x, state.cars[nearest]!.y - player.y) / 600, 0, 1),
      clamp(dx / 800, -1, 1),
      clamp(dy / 800, -1, 1),
      state.over ? 1 : 0,
    ]);
  },

  rules: singlePlayerRules<GtaState>((state) => state.score + Math.floor(state.distance / 40)),
});

/** Semilla de la ciudad de un estado; útil para pruebas de generación. */
export function gta2dTargetDistance(state: GtaState): number {
  return Math.hypot(state.target.x - state.player.x, state.target.y - state.player.y);
}
