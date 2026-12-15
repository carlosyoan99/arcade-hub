import { createStateOps } from '../core/state.js';
import { createReplay, type InputFrame, type PointerFrame, type Replay } from '../input/virtual.js';

export function recordReplay(
  seed: number,
  tickRate: number,
  frames: readonly InputFrame[],
): Replay {
  return createReplay(seed, tickRate, frames);
}

/** Cinta de inputs indexada por tick (1-based). */
export function inputsFromReplay(replay: Replay): (tick: number) => InputFrame {
  return (tick: number): InputFrame => replay.frames[tick - 1] ?? [];
}

/** Formato y versión del replay exportable. Cualquier cambio incompatible sube la versión. */
export const REPLAY_FORMAT = 'arcade-replay';
export const REPLAY_VERSION = 1;

/**
 * Replay versionado y reproducible: identifica el juego, la run (huella del
 * ruleset), la cinta de inputs y opcionalmente el puntero por tick.
 *
 * `rulesetDigest` se obtiene con `runConfigDigest(runConfig)`; así un cambio de
 * reglas invalida el replay en lugar de reproducirlo mal.
 */
export interface ReplayDocument {
  readonly format: typeof REPLAY_FORMAT;
  readonly version: number;
  readonly gameId: string;
  readonly seed: number;
  readonly tickRate: number;
  readonly rulesetDigest: string | null;
  readonly frames: readonly InputFrame[];
  /** Un elemento por frame; `null` = sin puntero en ese tick (JSON-safe). */
  readonly pointers: readonly (PointerFrame | null)[];
  readonly checksum: string;
}

export interface ReplayDocumentOptions {
  readonly gameId: string;
  readonly seed: number;
  readonly tickRate?: number;
  readonly rulesetDigest?: string | null;
  readonly frames?: readonly InputFrame[];
  readonly pointers?: readonly (PointerFrame | null | undefined)[];
}

export type ReplayVerification =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

const replayOps = createStateOps<Record<string, unknown>>();

function normalizeFrame(frame: readonly string[]): InputFrame {
  const seen = new Set<string>();
  for (const action of frame) {
    if (typeof action !== 'string' || action.length === 0) {
      throw new TypeError('cada acción del replay debe ser una cadena no vacía');
    }
    seen.add(action);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

function normalizePointer(pointer: PointerFrame | null | undefined): PointerFrame | null {
  if (pointer === null || pointer === undefined) return null;
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) {
    throw new TypeError('el puntero del replay necesita coordenadas finitas');
  }
  return { x: pointer.x, y: pointer.y, active: pointer.active ?? true };
}

function canonical(doc: {
  gameId: string;
  seed: number;
  tickRate: number;
  rulesetDigest: string | null;
  frames: readonly InputFrame[];
  pointers: readonly (PointerFrame | null)[];
}): Record<string, unknown> {
  return {
    format: REPLAY_FORMAT,
    version: REPLAY_VERSION,
    gameId: doc.gameId,
    seed: doc.seed,
    tickRate: doc.tickRate,
    rulesetDigest: doc.rulesetDigest,
    frames: doc.frames.map((frame) => [...frame]),
    pointers: doc.pointers.map((pointer) =>
      pointer === null ? null : { x: pointer.x, y: pointer.y, active: pointer.active ?? true },
    ),
  };
}

/** Checksum FNV estable sobre el contenido canónico (sin el propio checksum). */
export function replayChecksum(
  doc: Omit<ReplayDocument, 'checksum' | 'format' | 'version'> & {
    readonly format?: string;
    readonly version?: number;
  },
): string {
  return replayOps.hash(canonical(doc));
}

function assertSeed(seed: number): void {
  if (!Number.isSafeInteger(seed)) throw new RangeError('createReplayDocument: seed debe ser entero seguro');
}

function assertTickRate(tickRate: number): void {
  if (!Number.isFinite(tickRate) || tickRate <= 0) {
    throw new RangeError('createReplayDocument: tickRate debe ser finito y positivo');
  }
}

function normalizePointers(
  pointers: readonly (PointerFrame | null | undefined)[] | undefined,
  length: number,
): (PointerFrame | null)[] {
  const result: (PointerFrame | null)[] = [];
  for (let i = 0; i < length; i++) result.push(normalizePointer(pointers?.[i]));
  return result;
}

/** Crea un replay vacío o con la cinta dada, ya normalizado y con checksum. */
export function createReplayDocument(options: ReplayDocumentOptions): ReplayDocument {
  if (typeof options.gameId !== 'string' || options.gameId.trim().length === 0) {
    throw new RangeError('createReplayDocument: gameId es obligatorio');
  }
  assertSeed(options.seed);
  const tickRate = options.tickRate ?? 60;
  assertTickRate(tickRate);
  if (options.rulesetDigest !== undefined && options.rulesetDigest !== null) {
    if (typeof options.rulesetDigest !== 'string' || options.rulesetDigest.length === 0) {
      throw new RangeError('createReplayDocument: rulesetDigest inválido');
    }
  }
  const frames = (options.frames ?? []).map(normalizeFrame);
  const pointers = normalizePointers(options.pointers, frames.length);
  const body = {
    gameId: options.gameId,
    seed: options.seed,
    tickRate,
    rulesetDigest: options.rulesetDigest ?? null,
    frames,
    pointers,
  };
  return Object.freeze({
    format: REPLAY_FORMAT,
    version: REPLAY_VERSION,
    ...body,
    checksum: replayChecksum(body),
  });
}

/**
 * Añade un frame sin mutar el replay. El puntero se guarda por tick; `null`
 * (u omitido) significa que ese tick no usó puntero.
 */
export function appendFrame(
  doc: ReplayDocument,
  frame: InputFrame,
  pointer?: PointerFrame | null,
): ReplayDocument {
  if (doc.format !== REPLAY_FORMAT || doc.version !== REPLAY_VERSION) {
    throw new RangeError('appendFrame: replay con formato o versión no soportados');
  }
  const frames = [...doc.frames, normalizeFrame(frame)];
  const pointers = [...doc.pointers, normalizePointer(pointer)];
  const body = {
    gameId: doc.gameId,
    seed: doc.seed,
    tickRate: doc.tickRate,
    rulesetDigest: doc.rulesetDigest,
    frames,
    pointers,
  };
  return Object.freeze({
    format: REPLAY_FORMAT,
    version: REPLAY_VERSION,
    ...body,
    checksum: replayChecksum(body),
  });
}

/** Verifica formato, tipos y checksum sin lanzar. */
export function verifyReplay(value: unknown): ReplayVerification {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, reason: 'el replay debe ser un objeto' };
    }
    const doc = value as Partial<ReplayDocument>;
    if (doc.format !== REPLAY_FORMAT) return { ok: false, reason: 'formato desconocido' };
    if (doc.version !== REPLAY_VERSION) {
      return { ok: false, reason: `versión de replay no soportada: ${String(doc.version)}` };
    }
    if (typeof doc.gameId !== 'string' || doc.gameId.trim().length === 0) {
      return { ok: false, reason: 'gameId inválido' };
    }
    if (typeof doc.seed !== 'number' || !Number.isSafeInteger(doc.seed)) {
      return { ok: false, reason: 'seed inválida' };
    }
    if (typeof doc.tickRate !== 'number' || !Number.isFinite(doc.tickRate) || doc.tickRate <= 0) {
      return { ok: false, reason: 'tickRate inválido' };
    }
    if (doc.rulesetDigest !== null && typeof doc.rulesetDigest !== 'string') {
      return { ok: false, reason: 'rulesetDigest inválido' };
    }
    if (!Array.isArray(doc.frames)) return { ok: false, reason: 'frames no es una lista' };
    for (const frame of doc.frames as unknown[]) {
      if (!Array.isArray(frame) || frame.some((action) => typeof action !== 'string')) {
        return { ok: false, reason: 'frame con acciones no válidas' };
      }
    }
    if (!Array.isArray(doc.pointers) || doc.pointers.length !== doc.frames.length) {
      return { ok: false, reason: 'pointers debe tener un elemento por frame' };
    }
    for (const pointer of doc.pointers as unknown[]) {
      if (pointer === null) continue;
      if (typeof pointer !== 'object' || pointer === undefined) {
        return { ok: false, reason: 'puntero inválido' };
      }
      const candidate = pointer as PointerFrame;
      if (!Number.isFinite(candidate.x) || !Number.isFinite(candidate.y)) {
        return { ok: false, reason: 'puntero con coordenadas no finitas' };
      }
    }
    if (typeof doc.checksum !== 'string') return { ok: false, reason: 'falta el checksum' };
    const expected = replayChecksum({
      gameId: doc.gameId,
      seed: doc.seed,
      tickRate: doc.tickRate,
      rulesetDigest: doc.rulesetDigest ?? null,
      frames: doc.frames as readonly InputFrame[],
      pointers: doc.pointers as readonly (PointerFrame | null)[],
    });
    if (doc.checksum !== expected) return { ok: false, reason: 'checksum no coincide' };
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'replay inválido' };
  }
}

/**
 * Inputs del tick 1-based. Fuera de rango devuelve la cinta vacía: sirve para
 * rebobinar con `restoreTo` sin comprobar límites en cada tick.
 */
export function seekReplay(doc: ReplayDocument, tick: number): InputFrame {
  if (!Number.isInteger(tick) || tick < 1) throw new RangeError('seekReplay: tick 1-based');
  return doc.frames[tick - 1] ?? [];
}

/** Puntero del tick 1-based, o `null`. */
export function pointerAt(doc: ReplayDocument, tick: number): PointerFrame | null {
  if (!Number.isInteger(tick) || tick < 1) throw new RangeError('pointerAt: tick 1-based');
  return doc.pointers[tick - 1] ?? null;
}
