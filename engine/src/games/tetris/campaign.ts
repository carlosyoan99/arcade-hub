/**
 * Campaña piloto de Tetris: contenido declarativo sobre `game/campaign.ts`.
 *
 * No hay mecánicas nuevas: los niveles solo cambian parámetros de la run y las
 * misiones se alimentan con los eventos que Tetris ya emite (`lineClear`,
 * `tetris`). La economía desbloquea cosméticos y el modo maratón.
 */

import { createCampaign, type Campaign, type CampaignConfig } from '../../game/campaign.js';

export const TETRIS_CAMPAIGN: CampaignConfig = {
  gameId: 'tetris',
  mode: 'campaign',
  levelReward: 60,
  graph: {
    entry: 'taller',
    levels: [
      {
        id: 'taller',
        title: 'Taller de barrio',
        order: 0,
        data: { startLevel: 1, gravity: 1, linesGoal: 8 },
      },
      {
        id: 'fabrica',
        title: 'Fábrica de bloques',
        requires: ['taller'],
        order: 1,
        data: { startLevel: 3, gravity: 1.15, linesGoal: 10 },
      },
      {
        id: 'reactor',
        title: 'Reactor vertical',
        requires: ['fabrica'],
        order: 2,
        data: { startLevel: 5, gravity: 1.3, linesGoal: 12 },
      },
    ],
  },
  missions: [
    {
      id: 'clears-10',
      title: 'Aprender a limpiar',
      goal: { event: 'lineClear', amount: 'cleared', target: 10 },
      reward: 120,
    },
    {
      id: 'score-5000',
      title: 'Cinco mil puntos',
      goal: { event: 'lineClear', amount: 'points', target: 5000 },
      reward: 180,
    },
    {
      id: 'tetris-1',
      title: 'Un tetris de verdad',
      goal: { event: 'tetris', target: 1 },
      reward: 250,
      unlocks: ['skin.neon'],
    },
  ],
  economy: {
    startingBalance: 0,
    items: [
      { id: 'skin.neon', cost: 0 },
      { id: 'theme.dawn', cost: 150, requires: ['skin.neon'] },
      { id: 'mode.marathon', cost: 300, requires: ['theme.dawn'] },
    ],
  },
};

/** Campaña nueva: el estado (progreso, misiones y monedero) no se comparte. */
export function createTetrisCampaign(): Campaign {
  return createCampaign(TETRIS_CAMPAIGN);
}

/**
 * Líneas que hay que limpiar para cerrar un nivel de la campaña. Es una regla
 * de contenido: el HUB la lee de `data` y no la duplica dentro del juego.
 */
export function tetrisLevelLinesGoal(levelId: string): number {
  const level = TETRIS_CAMPAIGN.graph.levels.find((entry) => entry.id === levelId);
  const value = level?.data?.linesGoal;
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 8;
}
