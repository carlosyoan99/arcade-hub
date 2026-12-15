/**
 * Campaña: une el grafo de niveles, el tablero de misiones y la economía de
 * metaprogresión en un solo estado serializable.
 *
 * Es lógica de host, no de juego: no lee reloj, azar, DOM ni store. El host
 * arranca un nivel con `start()`, pasa su `runConfig` a la simulación, alimenta
 * `record()` con los eventos que ya emite el juego y cierra con `complete()`.
 * Así una campaña nueva es contenido declarativo, sin duplicar mecánicas.
 */

import type { RunConfig } from '../core/types.js';
import {
  createEconomy,
  isEconomyState,
  type Economy,
  type EconomyConfig,
  type EconomyState,
} from './economy.js';
import {
  createLevelGraph,
  type LevelGraph,
  type LevelGraphConfig,
  type LevelNode,
  type LevelProgress,
} from './level-graph.js';
import {
  createMissionBoard,
  type MissionBoard,
  type MissionCompleted,
  type MissionDefinition,
  type MissionEvent,
  type MissionProgress,
} from './missions.js';
import { ARCADE_RULESET, createRunConfig } from './run-config.js';
import type { GameMode } from './contract.js';

export interface CampaignConfig {
  readonly gameId: string;
  /** Modo con el que se juega cada nivel; por defecto `campaign`. */
  readonly mode?: GameMode;
  readonly graph: LevelGraphConfig;
  readonly missions: readonly MissionDefinition[];
  readonly economy?: EconomyConfig;
  /** Créditos que paga cada nivel completado. */
  readonly levelReward?: number;
}

export interface CampaignSnapshot {
  readonly gameId: string;
  readonly completed: readonly string[];
  readonly active: string | null;
  readonly missions: readonly MissionProgress[];
  readonly economy: EconomyState;
}

export interface CampaignCompletion {
  readonly level: string;
  readonly next: string | null;
  readonly unlocked: readonly string[];
  readonly credits: number;
}

export interface Campaign {
  readonly gameId: string;
  readonly graph: LevelGraph;
  readonly board: MissionBoard;
  readonly economy: Economy;
  state(): CampaignSnapshot;
  progress(): LevelProgress;
  active(): string | null;
  /** Run config del nivel (por defecto el activo o la entrada). */
  runConfig(levelId?: string): RunConfig;
  /** Marca el nivel como activo y devuelve su run config. */
  start(levelId?: string): RunConfig;
  /** Alimenta misiones; entrega créditos y desbloqueos al completarse. */
  record(event: MissionEvent): readonly MissionCompleted[];
  /** Completa un nivel jugable, desbloquea el siguiente y paga créditos. */
  complete(levelId?: string): CampaignCompletion;
  snapshot(): CampaignSnapshot;
  restore(snapshot: CampaignSnapshot): void;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Valida un snapshot ya serializado antes de tocar el estado de la campaña. */
export function isCampaignSnapshot(value: unknown): value is CampaignSnapshot {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.gameId)) return false;
  if (!Array.isArray(value.completed) || value.completed.some((id) => !isNonEmptyString(id))) {
    return false;
  }
  if (new Set(value.completed).size !== value.completed.length) return false;
  if (value.active !== null && !isNonEmptyString(value.active)) return false;
  if (!Array.isArray(value.missions)) return false;
  if (!isEconomyState(value.economy)) return false;
  return true;
}

export function createCampaign(config: CampaignConfig): Campaign {
  if (!isNonEmptyString(config.gameId)) {
    throw new RangeError('createCampaign: gameId inválido');
  }
  const graph = createLevelGraph(config.graph);
  const board = createMissionBoard(config.missions);
  const economy = createEconomy(config.economy ?? {});
  const mode: GameMode = config.mode ?? 'campaign';
  const levelReward = config.levelReward ?? 0;
  if (!Number.isFinite(levelReward) || levelReward < 0) {
    throw new RangeError('createCampaign: levelReward inválido');
  }

  const completed = new Set<string>();
  let active: string | null = graph.entry;

  function orderedCompleted(): readonly string[] {
    return graph.order().filter((id) => completed.has(id));
  }

  function progress(): LevelProgress {
    return graph.progress(orderedCompleted());
  }

  function levelFor(levelId?: string): LevelNode {
    const id = levelId ?? active ?? graph.entry;
    if (id === null || id === undefined) {
      throw new RangeError('createCampaign: la campaña no declara niveles');
    }
    const level = graph.get(id);
    if (level === undefined) throw new RangeError(`createCampaign: nivel desconocido ${id}`);
    if (!graph.isUnlocked(id, orderedCompleted())) {
      throw new RangeError(`createCampaign: nivel bloqueado ${id}`);
    }
    return level;
  }

  function runConfig(levelId?: string): RunConfig {
    const level = levelFor(levelId);
    return createRunConfig({
      mode,
      ruleset: ARCADE_RULESET,
      levelId: level.id,
      ...(level.data !== undefined ? { params: level.data } : {}),
    });
  }

  function snapshot(): CampaignSnapshot {
    return {
      gameId: config.gameId,
      completed: orderedCompleted(),
      active,
      missions: board.snapshot(),
      economy: economy.snapshot(),
    };
  }

  return {
    gameId: config.gameId,
    graph,
    board,
    economy,
    state: snapshot,
    progress,
    active(): string | null {
      return active;
    },
    runConfig,
    start(levelId?: string): RunConfig {
      const level = levelFor(levelId);
      active = level.id;
      return runConfig(level.id);
    },
    record(event: MissionEvent): readonly MissionCompleted[] {
      const done = board.apply(event);
      for (const mission of done) {
        if (mission.reward > 0) economy.earn(mission.reward);
        for (const unlock of mission.unlocks) economy.unlock(unlock);
      }
      return done;
    },
    complete(levelId?: string): CampaignCompletion {
      const level = levelFor(levelId);
      if (completed.has(level.id)) {
        return {
          level: level.id,
          next: progress().next,
          unlocked: [],
          credits: 0,
        };
      }
      completed.add(level.id);
      if (levelReward > 0) economy.earn(levelReward);
      const after = progress();
      active = after.next;
      return {
        level: level.id,
        next: after.next,
        unlocked: after.unlocked,
        credits: levelReward,
      };
    },
    snapshot,
    restore(value: CampaignSnapshot): void {
      if (!isCampaignSnapshot(value)) throw new RangeError('restore: snapshot de campaña inválido');
      if (value.gameId !== config.gameId) {
        throw new RangeError(
          `restore: campaña distinta (${value.gameId} ≠ ${config.gameId})`,
        );
      }
      const restored = new Set<string>();
      for (const id of value.completed) {
        if (graph.get(id) === undefined) throw new RangeError(`restore: nivel desconocido ${id}`);
        if (!graph.isUnlocked(id, [...restored])) {
          throw new RangeError(`restore: nivel bloqueado en el orden guardado ${id}`);
        }
        restored.add(id);
      }
      if (value.active !== null) {
        if (graph.get(value.active) === undefined) {
          throw new RangeError(`restore: nivel activo desconocido ${value.active}`);
        }
        if (!graph.isUnlocked(value.active, [...restored])) {
          throw new RangeError(`restore: nivel activo bloqueado ${value.active}`);
        }
      }
      board.restore(value.missions);
      economy.restore(value.economy);
      completed.clear();
      for (const id of restored) completed.add(id);
      active = value.active;
    },
  };
}

