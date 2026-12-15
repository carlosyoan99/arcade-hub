/**
 * Grafo de niveles de una campaña: datos puros con prerrequisitos.
 *
 * El orden topológico es determinista (orden declarado y, en empate, id) para
 * que dos hosts recorran la misma campaña sin depender del orden de un `Map`.
 * `createLevelGraph` rechaza duplicados, dependencias desconocidas y ciclos.
 */

import type { RunParamValue } from '../core/types.js';

export interface LevelNode {
  readonly id: string;
  /** Niveles que deben completarse antes. */
  readonly requires?: readonly string[];
  /** Desempate estable dentro del grafo; menor va antes. */
  readonly order?: number;
  readonly title?: string;
  /** Datos del nivel (enemigos, tamaño, semilla, ...). */
  readonly data?: Readonly<Record<string, RunParamValue>>;
}

export interface LevelGraphConfig {
  readonly levels: readonly LevelNode[];
  /** Nivel por el que empieza la campaña (informativo, debe existir). */
  readonly entry?: string;
}

export interface LevelProgress {
  readonly completed: readonly string[];
  readonly unlocked: readonly string[];
  readonly next: string | null;
  readonly done: number;
  readonly total: number;
}

export interface LevelGraph {
  readonly levels: readonly LevelNode[];
  readonly entry: string | null;
  ids(): readonly string[];
  get(id: string): LevelNode | undefined;
  requires(id: string): readonly string[];
  /** Orden topológico determinista. */
  order(): readonly string[];
  isUnlocked(id: string, completed: readonly string[]): boolean;
  available(completed: readonly string[]): readonly string[];
  next(completed: readonly string[]): string | null;
  progress(completed: readonly string[]): LevelProgress;
  isComplete(completed: readonly string[], goalId?: string): boolean;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Problemas del grafo; lista vacía = válido. Nunca lanza. */
export function validateLevelGraph(config: LevelGraphConfig): readonly string[] {
  const problems: string[] = [];
  const byId = new Map<string, LevelNode>();
  for (const level of config.levels) {
    if (!isNonEmptyString(level.id)) {
      problems.push('nivel sin id válido');
      continue;
    }
    if (byId.has(level.id)) problems.push(`id de nivel duplicado: ${level.id}`);
    byId.set(level.id, level);
    if (level.order !== undefined && (!Number.isInteger(level.order) || level.order < 0)) {
      problems.push(`orden inválido en ${level.id}: ${String(level.order)}`);
    }
  }
  if (config.entry !== undefined && !byId.has(config.entry)) {
    problems.push(`entry desconocido: ${config.entry}`);
  }
  for (const level of byId.values()) {
    for (const requirement of level.requires ?? []) {
      if (!byId.has(requirement)) {
        problems.push(`${level.id} requiere "${requirement}", que no existe`);
      }
    }
  }
  if (problems.length === 0 && hasCycle(byId)) {
    problems.push('el grafo de niveles tiene un ciclo');
  }
  return problems;
}

function hasCycle(byId: ReadonlyMap<string, LevelNode>): boolean {
  const state = new Map<string, 'visiting' | 'done'>();
  const ids = [...byId.keys()].sort((a, b) => a.localeCompare(b));

  function visit(id: string): boolean {
    const current = state.get(id);
    if (current === 'done') return false;
    if (current === 'visiting') return true;
    state.set(id, 'visiting');
    for (const requirement of byId.get(id)?.requires ?? []) {
      if (visit(requirement)) return true;
    }
    state.set(id, 'done');
    return false;
  }

  for (const id of ids) {
    if (visit(id)) return true;
  }
  return false;
}

function compareNodes(a: LevelNode, b: LevelNode): number {
  const orderA = a.order ?? Number.POSITIVE_INFINITY;
  const orderB = b.order ?? Number.POSITIVE_INFINITY;
  if (orderA !== orderB) return orderA < orderB ? -1 : 1;
  return a.id.localeCompare(b.id);
}

export function createLevelGraph(config: LevelGraphConfig): LevelGraph {
  const problems = validateLevelGraph(config);
  if (problems.length > 0) {
    throw new RangeError(`createLevelGraph: ${problems.join('; ')}`);
  }
  const byId = new Map<string, LevelNode>();
  for (const level of config.levels) byId.set(level.id, level);

  const sorted = [...byId.values()].sort(compareNodes);
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const level of sorted) {
    const requires = [...new Set(level.requires ?? [])];
    indegree.set(level.id, requires.length);
    for (const requirement of requires) {
      const list = dependents.get(requirement) ?? [];
      list.push(level.id);
      dependents.set(requirement, list);
    }
  }
  const ordered: string[] = [];
  const ready = sorted.filter((level) => (indegree.get(level.id) ?? 0) === 0);
  while (ready.length > 0) {
    ready.sort(compareNodes);
    const next = ready.shift();
    if (next === undefined) break;
    ordered.push(next.id);
    for (const dependent of dependents.get(next.id) ?? []) {
      const remaining = (indegree.get(dependent) ?? 0) - 1;
      indegree.set(dependent, remaining);
      const node = byId.get(dependent);
      if (remaining === 0 && node !== undefined) ready.push(node);
    }
  }

  const know = (completed: readonly string[]): Set<string> =>
    new Set(completed.filter((id) => byId.has(id)));

  function isUnlocked(id: string, completed: readonly string[]): boolean {
    const level = byId.get(id);
    if (level === undefined) return false;
    const done = know(completed);
    return (level.requires ?? []).every((requirement) => done.has(requirement));
  }

  function available(completed: readonly string[]): readonly string[] {
    const done = know(completed);
    return ordered.filter((id) => !done.has(id) && isUnlocked(id, completed));
  }

  return {
    levels: sorted,
    entry: config.entry ?? ordered[0] ?? null,
    ids(): readonly string[] {
      return sorted.map((level) => level.id);
    },
    get(id: string): LevelNode | undefined {
      return byId.get(id);
    },
    requires(id: string): readonly string[] {
      return byId.get(id)?.requires ?? [];
    },
    order(): readonly string[] {
      return [...ordered];
    },
    isUnlocked,
    available,
    next(completed: readonly string[]): string | null {
      return available(completed)[0] ?? null;
    },
    progress(completed: readonly string[]): LevelProgress {
      const done = know(completed);
      const completedIds = ordered.filter((id) => done.has(id));
      return {
        completed: completedIds,
        unlocked: available(completed),
        next: available(completed)[0] ?? null,
        done: completedIds.length,
        total: ordered.length,
      };
    },
    isComplete(completed: readonly string[], goalId?: string): boolean {
      if (goalId !== undefined) return know(completed).has(goalId);
      return ordered.every((id) => know(completed).has(id));
    },
  };
}
