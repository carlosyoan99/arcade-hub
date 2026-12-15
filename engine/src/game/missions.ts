/**
 * Misiones declarativas alimentadas por eventos del juego.
 *
 * Una misión es un contador con objetivo sobre un tipo de evento, con filtro
 * opcional por payload. No hay lógica por juego: el host emite eventos, el
 * tablero suma, y al completarse devuelve sus recompensas para que el host las
 * entregue a `game/economy.ts`. Todo es datos: sin reloj, azar ni store.
 */

export type MissionValue = number | string | boolean;

export interface MissionGoal {
  /** Tipo de evento que alimenta la misión (`lines.cleared`, ...). */
  readonly event: string;
  /** Objetivo, entero positivo. */
  readonly target: number;
  /**
   * Campo numérico del payload que suma progreso. Sin él, cada evento cuenta 1.
   */
  readonly amount?: string;
  /** Igualdad estricta por campo en el payload (filtro plano). */
  readonly filter?: Readonly<Record<string, MissionValue>>;
}

export interface MissionDefinition {
  readonly id: string;
  readonly title?: string;
  readonly goal: MissionGoal;
  /** Créditos que el host entrega al completar. */
  readonly reward?: number;
  /** Ids de desbloqueo que el host entrega al completar. */
  readonly unlocks?: readonly string[];
}

export interface MissionProgress {
  readonly id: string;
  readonly progress: number;
  readonly target: number;
  readonly completed: boolean;
}

export interface MissionCompleted {
  readonly id: string;
  readonly title?: string;
  readonly reward: number;
  readonly unlocks: readonly string[];
}

/** Estructuralmente compatible con `GameEvent` de `core/types.ts`. */
export interface MissionEvent {
  readonly type: string;
  readonly payload?: unknown;
}

export interface MissionBoard {
  readonly missions: readonly MissionDefinition[];
  state(): readonly MissionProgress[];
  progress(id: string): MissionProgress | null;
  /** Actualiza y devuelve solo las misiones completadas en este evento. */
  apply(event: MissionEvent): readonly MissionCompleted[];
  completed(): readonly string[];
  reset(id?: string): void;
  snapshot(): readonly MissionProgress[];
  restore(snapshot: readonly MissionProgress[]): void;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateDefinitions(definitions: readonly MissionDefinition[]): void {
  const seen = new Set<string>();
  for (const mission of definitions) {
    if (!isNonEmptyString(mission.id)) throw new RangeError('misión sin id válido');
    if (seen.has(mission.id)) throw new RangeError(`id de misión duplicado: ${mission.id}`);
    seen.add(mission.id);
    if (!isNonEmptyString(mission.goal.event)) {
      throw new RangeError(`misión ${mission.id}: evento vacío`);
    }
    if (!Number.isInteger(mission.goal.target) || mission.goal.target < 1) {
      throw new RangeError(`misión ${mission.id}: target debe ser un entero >= 1`);
    }
    if (mission.goal.amount !== undefined && !isNonEmptyString(mission.goal.amount)) {
      throw new RangeError(`misión ${mission.id}: amount inválido`);
    }
    if (mission.reward !== undefined && (!Number.isFinite(mission.reward) || mission.reward < 0)) {
      throw new RangeError(`misión ${mission.id}: reward inválido`);
    }
    for (const unlock of mission.unlocks ?? []) {
      if (!isNonEmptyString(unlock)) {
        throw new RangeError(`misión ${mission.id}: unlock inválido`);
      }
    }
  }
}

function matchesFilter(payload: unknown, filter: Readonly<Record<string, MissionValue>>): boolean {
  if (!isRecord(payload)) return false;
  return Object.entries(filter).every(([key, value]) => payload[key] === value);
}

export function createMissionBoard(definitions: readonly MissionDefinition[]): MissionBoard {
  validateDefinitions(definitions);
  const progress = new Map<string, number>();
  for (const mission of definitions) progress.set(mission.id, 0);

  function view(mission: MissionDefinition): MissionProgress {
    const current = progress.get(mission.id) ?? 0;
    return {
      id: mission.id,
      progress: current,
      target: mission.goal.target,
      completed: current >= mission.goal.target,
    };
  }

  function state(): readonly MissionProgress[] {
    return definitions.map(view);
  }

  return {
    missions: definitions,
    state,
    progress(id: string): MissionProgress | null {
      const mission = definitions.find((entry) => entry.id === id);
      return mission === undefined ? null : view(mission);
    },
    apply(event: MissionEvent): readonly MissionCompleted[] {
      if (!isNonEmptyString(event.type)) return [];
      const completions: MissionCompleted[] = [];
      for (const mission of definitions) {
        if (mission.goal.event !== event.type) continue;
        const filter = mission.goal.filter;
        if (filter !== undefined && !matchesFilter(event.payload, filter)) continue;
        const amountField = mission.goal.amount;
        let amount = 1;
        if (amountField !== undefined) {
          if (!isRecord(event.payload)) continue;
          const raw = event.payload[amountField];
          if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) continue;
          amount = raw;
        }
        const before = progress.get(mission.id) ?? 0;
        if (before >= mission.goal.target) continue;
        const after = Math.min(mission.goal.target, before + amount);
        progress.set(mission.id, after);
        if (after >= mission.goal.target) {
          completions.push({
            id: mission.id,
            ...(mission.title !== undefined ? { title: mission.title } : {}),
            reward: mission.reward ?? 0,
            unlocks: mission.unlocks ?? [],
          });
        }
      }
      return completions;
    },
    completed(): readonly string[] {
      return definitions
        .filter((mission) => (progress.get(mission.id) ?? 0) >= mission.goal.target)
        .map((mission) => mission.id);
    },
    reset(id?: string): void {
      if (id === undefined) {
        for (const mission of definitions) progress.set(mission.id, 0);
        return;
      }
      if (progress.has(id)) progress.set(id, 0);
    },
    snapshot(): readonly MissionProgress[] {
      return state();
    },
    restore(snapshot: readonly MissionProgress[]): void {
      const restored = new Map<string, number>();
      for (const entry of snapshot) {
        const mission = definitions.find((candidate) => candidate.id === entry.id);
        if (mission === undefined) throw new RangeError(`restore: misión desconocida ${entry.id}`);
        if (
          !Number.isFinite(entry.progress) ||
          entry.progress < 0 ||
          entry.progress > mission.goal.target
        ) {
          throw new RangeError(`restore: progreso inválido en ${entry.id}`);
        }
        if (entry.target !== mission.goal.target) {
          throw new RangeError(`restore: target de ${entry.id} no coincide`);
        }
        restored.set(entry.id, entry.progress);
      }
      for (const mission of definitions) progress.set(mission.id, restored.get(mission.id) ?? 0);
    },
  };
}
