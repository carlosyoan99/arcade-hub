/**
 * Run config versionada: selecciona el conjunto de reglas de una partida sin
 * crear ids de juego nuevos. Es datos puros: no lee reloj, ni azar, ni store.
 *
 * El host decide la run (metaprogresión, selección de campaña) y la pasa a
 * `createGameSimulation`; dentro de `step()` solo se lee. No entra en el
 * snapshot ni en el hash: es inmutable durante toda la run.
 */

import { createStateOps } from '../core/state.js';
import { DEFAULT_RUN_CONFIG, type RunConfig, type RunParamValue } from '../core/types.js';
import { GAME_MODES, isGameMode, type GameMode } from './contract.js';

/** Versión del formato; cualquier cambio incompatible la incrementa. */
export const RUN_CONFIG_VERSION = 1;

/** Ruleset arcade: el de los 32 juegos y el golden `2e062b88-168`. */
export const ARCADE_RULESET = 'arcade';

export interface RunConfigInput {
  readonly mode: GameMode;
  readonly ruleset?: string;
  readonly levelId?: string;
  readonly params?: Readonly<Record<string, RunParamValue>>;
}

function assertLabel(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RangeError(`createRunConfig: ${name} debe ser una cadena no vacía`);
  }
}

function checkParamValue(value: unknown, key: string): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError(`createRunConfig: params.${key} debe ser un número finito`);
    }
    return;
  }
  if (typeof value !== 'string' && typeof value !== 'boolean') {
    throw new RangeError(`createRunConfig: params.${key} debe ser number, string o boolean`);
  }
}

/**
 * Crea una run inmutable y validada. Los parámetros se congelan para que un
 * juego no pueda alterar las reglas de la partida en curso.
 */
export function createRunConfig(input: RunConfigInput): RunConfig {
  if (!isGameMode(input.mode)) {
    throw new RangeError(
      `createRunConfig: modo desconocido "${String(input.mode)}" (válidos: ${GAME_MODES.join(', ')})`,
    );
  }
  if (input.ruleset !== undefined) assertLabel(input.ruleset, 'ruleset');
  if (input.levelId !== undefined) assertLabel(input.levelId, 'levelId');

  let params: Readonly<Record<string, RunParamValue>> | undefined;
  if (input.params !== undefined) {
    const entries = Object.entries(input.params);
    const normalized: Record<string, RunParamValue> = {};
    for (const [key, value] of entries.sort((a, b) => a[0].localeCompare(b[0]))) {
      assertLabel(key, 'params (clave)');
      checkParamValue(value, key);
      normalized[key] = value;
    }
    params = Object.freeze(normalized);
  }

  return Object.freeze({
    version: RUN_CONFIG_VERSION,
    mode: input.mode,
    ...(input.ruleset !== undefined ? { ruleset: input.ruleset } : {}),
    ...(input.levelId !== undefined ? { levelId: input.levelId } : {}),
    ...(params !== undefined ? { params } : {}),
  });
}

/** Valida una run ya serializada (replays, slots remotos, red). */
export function isRunConfig(value: unknown): value is RunConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.version !== 'number' ||
    !Number.isInteger(candidate.version) ||
    candidate.version < 1
  ) {
    return false;
  }
  if (typeof candidate.mode !== 'string' || candidate.mode.trim().length === 0) return false;
  if (candidate.ruleset !== undefined && typeof candidate.ruleset !== 'string') return false;
  if (candidate.levelId !== undefined && typeof candidate.levelId !== 'string') return false;
  const params = candidate.params;
  if (params !== undefined) {
    if (typeof params !== 'object' || params === null || Array.isArray(params)) return false;
    for (const [key, entry] of Object.entries(params as Record<string, unknown>)) {
      if (key.trim().length === 0) return false;
      if (typeof entry === 'number') {
        if (!Number.isFinite(entry)) return false;
      } else if (typeof entry !== 'string' && typeof entry !== 'boolean') {
        return false;
      }
    }
  }
  return true;
}

const runConfigOps = createStateOps<RunConfig>();

/**
 * Huella estable del ruleset (`rulesetDigest` de los replays). Misma run →
 * mismo digest; un cambio de reglas declarado en la run lo cambia.
 */
export function runConfigDigest(config: RunConfig = DEFAULT_RUN_CONFIG): string {
  if (!isRunConfig(config)) throw new RangeError('runConfigDigest: run inválida');
  return runConfigOps.hash(config);
}

export { DEFAULT_RUN_CONFIG };
