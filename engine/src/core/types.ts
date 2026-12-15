/** Tipos base compartidos por todo el motor. Sin DOM, sin reloj real. */

export type Tick = number;
export type ActionName = string;
export type TimerId = number;

/** Valor admitido en los parámetros de una run: datos planos, sin funciones. */
export type RunParamValue = number | string | boolean;

/**
 * Configuración inmutable de una run: selecciona un conjunto de reglas sin
 * entrar en el estado ni en el hash. La produce el host (desde la
 * metaprogresión) y el juego solo la lee; nunca se escribe en `step()`.
 */
export interface RunConfig {
  readonly version: number;
  /** Modo de juego (`solo`, `campaign`, ...). */
  readonly mode: string;
  /** Identificador del ruleset cuando un mismo modo admite variantes. */
  readonly ruleset?: string;
  /** Nivel o etapa inicial de la run (campañas y temporadas). */
  readonly levelId?: string;
  readonly params?: Readonly<Record<string, RunParamValue>>;
}

/** Run por defecto de los 32 juegos arcade, para no romper el golden. */
export const DEFAULT_RUN_CONFIG: RunConfig = Object.freeze({ version: 1, mode: 'solo' });

export interface GameEvent {
  readonly type: string;
  readonly payload: unknown;
  readonly tick: Tick;
}
