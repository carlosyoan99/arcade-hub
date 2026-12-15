import type { GameDefinition } from '../game/contract.js';

import { asteroidsGame } from './asteroids/game.js';
import { bombermanGame } from './bomberman/game.js';
import { breakoutGame } from './breakout/game.js';
import { burgerTimeGame } from './burger-time/game.js';
import { cellSwarmGame } from './cell-swarm/game.js';
import { centipedeGame } from './centipede/game.js';
import { columnsGame } from './columns/game.js';
import { defenderGame } from './defender/game.js';
import { digDugGame } from './dig-dug/game.js';
import { dinoGame } from './dino-runner/game.js';
import { donkeyKongGame } from './donkey-kong/game.js';
import { doubleDragonGame } from './double-dragon/game.js';
import { flappyGame } from './flappy/game.js';
import { froggerGame } from './frogger/game.js';
import { galagaGame } from './galaga/game.js';
import { gradiusGame } from './gradius/game.js';
import { gta2dGame } from './gta2d/game.js';
import { joustGame } from './joust/game.js';
import { missileCommandGame } from './missile-command/game.js';
import { moonPatrolGame } from './moon-patrol/game.js';
import { neonNexusGame } from './neon-nexus/game.js';
import { outRunGame } from './out-run/game.js';
import { pacmanGame } from './pac-man/game.js';
import { paperboyGame } from './paperboy/game.js';
import { polePositionGame } from './pole-position/game.js';
import { pongGame } from './pong/game.js';
import { puyoGame } from './puyo-puyo/game.js';
import { qbertGame } from './qbert/game.js';
import { raidenGame } from './raiden/game.js';
import { snakeGame } from './snake/game.js';
import { spaceInvadersGame } from './space-invaders/game.js';
import { tempestGame } from './tempest/game.js';
import { tetrisGame } from './tetris/game.js';

/** Catálogo completo: los 32 juegos migrados + GTA 2D (nueva fase 2D moderno). */
export const GAMES: readonly GameDefinition<object>[] = [
  asteroidsGame,
  bombermanGame,
  breakoutGame,
  burgerTimeGame,
  cellSwarmGame,
  centipedeGame,
  columnsGame,
  defenderGame,
  digDugGame,
  dinoGame,
  donkeyKongGame,
  doubleDragonGame,
  flappyGame,
  froggerGame,
  galagaGame,
  gradiusGame,
  gta2dGame,
  joustGame,
  missileCommandGame,
  moonPatrolGame,
  neonNexusGame,
  outRunGame,
  pacmanGame,
  paperboyGame,
  polePositionGame,
  pongGame,
  puyoGame,
  qbertGame,
  raidenGame,
  snakeGame,
  spaceInvadersGame,
  tempestGame,
  tetrisGame,
] as unknown as readonly GameDefinition<object>[];

export function findGame(id: string): GameDefinition<object> | undefined {
  return GAMES.find((game) => game.id === id);
}

export const GAME_IDS: readonly string[] = GAMES.map((game) => game.id);

/** Mundo lógico en el que cada juego dibuja realmente (lo que limpia su `render`). */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}
/**
 * Tamaño declarado por cada juego. La vista del HUB y las miniaturas deben
 * usar este mundo en lugar de un lienzo compartido; `step()` no se toca.
 * Verificación: «const» = constante exportada por `game.ts`; «render:Ln» =
 * `clearRect(0, 0, …)` y sus variables en la función `render` de `game.ts`.
 */
export const GAME_VIEWPORTS: Readonly<Record<string, Viewport>> = {
  asteroids: { width: 800, height: 600 }, // const ASTEROIDS.width/height (L9-11)
  bomberman: { width: 572, height: 484 }, // render:L553-555 → 13*44 × 11*44
  breakout: { width: 700, height: 500 }, // const BREAKOUT.width/height (L8-10)
  'burger-time': { width: 400, height: 400 }, // const BURGER.width/height (L8-10)
  'cell-swarm': { width: 960, height: 600 }, // render:L618-619 → W=960, H=600
  centipede: { width: 640, height: 480 }, // const CENTIPEDE.width/height (L9-11)
  columns: { width: 396, height: 480 }, // render:L417-424 → 6*40+16+140 × 12*40
  defender: { width: 600, height: 480 }, // const DEFENDER.viewW/height (L15-16)
  'dig-dug': { width: 320, height: 352 }, // render:L558-560 → 20*16 × 22*16
  'dino-runner': { width: 800, height: 400 }, // const DINO.width/height (L8-10)
  'donkey-kong': { width: 480, height: 540 }, // const DK.width/height (L8-10)
  'double-dragon': { width: 480, height: 320 }, // const DOUBLE_DRAGON.width/height (L13-15)
  flappy: { width: 480, height: 640 }, // const FLAPPY.width/height (L4-6)
  frogger: { width: 468, height: 540 }, // render:L471-473 → 13*36 × 15*36
  galaga: { width: 800, height: 600 }, // const GALAGA.width/height (L9-11)
  gradius: { width: 880, height: 560 }, // const GRADIUS.width/height (L9-11)
  gta2d: { width: 720, height: 480 }, // const GTA2D.width/height (L19-21)
  joust: { width: 480, height: 540 }, // const JOUST.width/height (L8-10)
  'missile-command': { width: 800, height: 600 }, // const MISSILE_COMMAND.width/height (L9-11)
  'moon-patrol': { width: 480, height: 320 }, // const MOON_PATROL.width/height (L13-15)
  'neon-nexus': { width: 680, height: 680 }, // render:L714 → S = NEON_NEXUS.arenaR*2 = 680
  'out-run': { width: 480, height: 360 }, // const OUT_RUN.width/height (L13-15)
  'pac-man': { width: 504, height: 558 }, // render:L664-666 → 28*18 × 31*18
  paperboy: { width: 480, height: 320 }, // const PAPERBOY.width/height (L15-17)
  'pole-position': { width: 480, height: 640 }, // const POLE_POSITION.width/height (L13-15)
  pong: { width: 960, height: 600 }, // const PONG.width/height (L6-8)
  'puyo-puyo': { width: 416, height: 432 }, // render:L442-449 → 6*36+20+180 × 12*36
  qbert: { width: 720, height: 470 }, // render:L547-548 → W=720, H=470
  raiden: { width: 720, height: 640 }, // const RAIDEN.width/height (L9-11)
  snake: { width: 560, height: 448 }, // render:L285-288 → 20*28 × 16*28
  'space-invaders': { width: 800, height: 600 }, // const SPACE_INVADERS.width/height (L9-11)
  tempest: { width: 800, height: 600 }, // render:L285-286 → width=800, height=600
  tetris: { width: 552, height: 560 }, // render:L459-465 → 10*28+120*2+16*2 × 20*28
};

/** Mundo lógico de un juego; falla rápido si el id no está en el catálogo. */
export function viewportFor(id: string): Viewport {
  const viewport = GAME_VIEWPORTS[id];
  if (viewport === undefined) throw new RangeError(`viewportFor: juego desconocido '${id}'`);
  return viewport;
}

export {
  asteroidsGame,
  bombermanGame,
  breakoutGame,
  burgerTimeGame,
  cellSwarmGame,
  centipedeGame,
  columnsGame,
  defenderGame,
  digDugGame,
  dinoGame,
  donkeyKongGame,
  doubleDragonGame,
  flappyGame,
  froggerGame,
  galagaGame,
  gradiusGame,
  gta2dGame,
  joustGame,
  missileCommandGame,
  moonPatrolGame,
  neonNexusGame,
  outRunGame,
  pacmanGame,
  paperboyGame,
  polePositionGame,
  pongGame,
  puyoGame,
  qbertGame,
  raidenGame,
  snakeGame,
  spaceInvadersGame,
  tempestGame,
  tetrisGame,
};

export { PONG, type PongState, type PongBall } from './pong/game.js';
export { FLAPPY, type FlappyState, type FlappyPipe } from './flappy/game.js';
export { TETRIS_CAMPAIGN, createTetrisCampaign } from './tetris/campaign.js';
