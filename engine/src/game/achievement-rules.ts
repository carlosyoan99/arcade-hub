/**
 * Logros declarados por juego (punto 3 abierto de `docs/informe-caracteristicas-juegos.md` §7).
 *
 * Solo datos: `progressTrackingPlugin` ya contiene toda la lógica de observación,
 * contadores, persistencia y exclusión de la IA. Aquí únicamente se describe qué
 * evento del motor (y, si aplica, qué umbral) satisface cada logro. Los ids y los
 * umbrales heredados vienen de `docs/auditoria/*.md`; cuando el evento original no
 * existe o no es expresable con `AchievementRule` se usa un evento real como
 * aproximación y se marca `por verificar` en el informe.
 *
 * Esta capa no importa de `store/`, `render/` ni `games/`: el grafo de imports del
 * motor (`engine/test/import-graph.test.ts`) prohíbe que `game/` arrastre esas
 * capas. El instalador concret vive en `src/index.ts`, que sí puede importar el
 * plugin de `store/`.
 */

import type { AchievementRule } from './progress-tracking.js';

/** Reglas por id de juego. Un juego sin declaración explícita no desbloquea nada. */
export const ACHIEVEMENT_RULES: Readonly<Record<string, readonly AchievementRule[]>> = {
  asteroids: [
    {
      id: 'asteroids_first_score',
      title: 'Primer impacto',
      event: 'score',
      field: 'score',
      min: 100,
    },
  ],
  bomberman: [
    { id: 'bomberman_first_kill', title: 'Primera baja', event: 'enemyHit' },
    {
      id: 'bomberman_brick_blast',
      title: 'Demoledor',
      description: 'Aproximación del logro legacy de recogida de poderes.',
      event: 'brick',
      count: 10,
    },
  ],
  breakout: [
    { id: 'breakout_board_clear', title: 'Tablero limpio', event: 'boardClear' },
    { id: 'breakout_perfect_board', title: 'Tablero impecable', event: 'perfectBoard' },
    { id: 'breakout_perfect_five', title: 'Cinco impecables', event: 'perfectBoard', count: 5 },
  ],
  'burger-time': [
    { id: 'bt_first_cook', title: 'Primer burger', event: 'burger' },
    {
      id: 'bt_high_scorer',
      title: 'Cocinero de élite',
      event: 'burger',
      field: 'score',
      min: 5000,
    },
  ],
  'cell-swarm': [
    { id: 'cellswarm_first_kill', title: 'Primera presa', event: 'splitKill' },
    { id: 'cellswarm_splitter', title: 'Divisionista', event: 'split', count: 5 },
  ],
  centipede: [
    {
      id: 'centipede_first_score',
      title: 'Primer mil',
      event: 'score',
      field: 'score',
      min: 1000,
    },
  ],
  columns: [
    { id: 'columns_power_gem', title: 'Gema especial', event: 'powerGem' },
    {
      id: 'columns_color_collector',
      title: 'Coleccionista de colores',
      description: 'Aproximación al `checkColorCollector` legacy (sin evento de color).',
      event: 'clear',
      count: 10,
    },
  ],
  defender: [
    { id: 'defender_first_kill', title: 'Primera baja', event: 'explode' },
    { id: 'defender_three_bombs', title: 'Tres bombas', event: 'smartBomb', count: 3 },
    { id: 'defender_hyperspace', title: 'Hiperspacio', event: 'hyperspace' },
  ],
  'dig-dug': [
    {
      id: 'digdug_thousand',
      title: 'Mil puntos',
      event: 'gameOver',
      field: 'score',
      min: 1000,
    },
    { id: 'digdug_rock', title: 'Roca caída', event: 'rockFall' },
    { id: 'digdug_deep', title: 'Nivel 3', event: 'levelUp', count: 3 },
  ],
  'dino-runner': [
    { id: 'dino_first_milestone', title: 'Primer hito', event: 'milestone' },
  ],
  'donkey-kong': [
    { id: 'dk_hammer', title: 'Martillo', event: 'hammer' },
    { id: 'dk_first_floor', title: 'Primer piso', event: 'levelUp' },
    {
      id: 'dk_five_thousand',
      title: 'Cinco mil',
      event: 'gameOver',
      field: 'score',
      min: 5000,
    },
  ],
  'double-dragon': [
    { id: 'dd_first_hit', title: 'Primera pelea', event: 'hit' },
    {
      id: 'dd_two_thousand',
      title: 'Dos mil puntos',
      event: 'gameOver',
      field: 'score',
      min: 2000,
    },
    {
      id: 'dd_final_boss',
      title: 'Jefe final',
      event: 'boss',
      field: 'act',
      min: 3,
    },
  ],
  flappy: [
    { id: 'flappy_first_point', title: 'Primer punto', event: 'score', field: 'score', min: 1 },
  ],
  frogger: [
    {
      id: 'frogger_thousand',
      title: 'Mil puntos',
      event: 'gameOver',
      field: 'score',
      min: 1000,
    },
    { id: 'frogger_hero', title: 'Héroe', event: 'home', count: 5 },
    { id: 'frogger_collector', title: 'Coleccionista', event: 'bonus', count: 3 },
  ],
  galaga: [
    { id: 'galaga_formation_shift', title: 'Formación rota', event: 'formationShift' },
  ],
  gradius: [
    {
      id: 'gradius_high_score',
      title: 'Puntaje alto',
      event: 'score',
      field: 'score',
      min: 5000,
    },
  ],
  gta2d: [
    { id: 'gta2d_first_delivery', title: 'Primer encargo', event: 'checkpoint' },
    { id: 'gta2d_courier', title: 'Mensajero de la costa', event: 'checkpoint', count: 10 },
    { id: 'gta2d_first_crime', title: 'Primera infracción', event: 'crime' },
    { id: 'gta2d_first_bust', title: 'Capturado', event: 'busted' },
    { id: 'gta2d_escape', title: 'Perdido de vista', event: 'heatCleared' },
  ],
  joust: [
    { id: 'joust_wave_ten', title: 'Oleada 10', event: 'levelUp', count: 10 },
    { id: 'joust_master_joust', title: 'Maestro del duelo', event: 'joust', count: 5 },
  ],
  'missile-command': [
    {
      id: 'missile_first_500',
      title: 'Primeros 500',
      event: 'score',
      field: 'score',
      min: 500,
    },
  ],
  'moon-patrol': [
    {
      id: 'moon_triple_kill',
      title: 'Triple baja',
      description: 'Aproximación: tres eventos `explode` (sin contador de bajas dedicado).',
      event: 'explode',
      count: 3,
    },
    { id: 'moon_next_level', title: 'Sector 2', event: 'levelUp' },
  ],
  'neon-nexus': [
    { id: 'neon_first_blood', title: 'Primera sangre', event: 'hit' },
    { id: 'neon_wave_five', title: 'Oleada 5', event: 'boss', field: 'wave', min: 5 },
    { id: 'neon_shopper', title: 'Comprador', event: 'shopBuy' },
  ],
  'out-run': [
    { id: 'ou_first_race', title: 'Primera carrera', event: 'win' },
    {
      id: 'ou_high_scorer',
      title: 'Puntaje alto',
      event: 'gameOver',
      field: 'score',
      min: 10000,
    },
    { id: 'ou_stage_clear', title: 'Etapa 5', event: 'stage', field: 'stage', min: 5 },
  ],
  'pac-man': [
    {
      id: 'pacman_twothousand',
      title: 'Dos mil',
      event: 'gameOver',
      field: 'score',
      min: 2000,
    },
    { id: 'pacman_fruit', title: 'Fruta', event: 'fruit' },
    { id: 'pacman_ghostbusters', title: 'Cazafantasmas', event: 'ghostEat', count: 4 },
  ],
  paperboy: [
    { id: 'paperboy_first_delivery', title: 'Primera entrega', event: 'deliver' },
    {
      id: 'paperboy_500_points',
      title: 'Quinientos puntos',
      event: 'gameOver',
      field: 'score',
      min: 500,
    },
    {
      id: 'paperboy_twenty_deliveries',
      title: 'Veinte entregas',
      description: 'Aproximación: 20 eventos `deliver` (la perfección no es observable).',
      event: 'deliver',
      count: 20,
    },
  ],
  'pole-position': [
    { id: 'pole_position', title: 'Clasificado', event: 'qualified' },
    { id: 'clean_lap', title: 'Vuelta limpia', event: 'cleanLap' },
    { id: 'champion', title: 'Campeón', event: 'win' },
  ],
  pong: [
    { id: 'pong_first_point', title: 'Primer punto', event: 'score' },
  ],
  'puyo-puyo': [
    { id: 'puyo_first_chain', title: 'Primera cadena', event: 'chain' },
  ],
  qbert: [
    {
      id: 'qbert_coily_catcher',
      title: 'Cazador de Coily',
      description: 'Aproximación: `enemyHit` no distingue tipo de enemigo.',
      event: 'enemyHit',
    },
    { id: 'qbert_speed_cuber', title: 'Cubista veloz', event: 'turbo' },
    {
      id: 'qbert_perfect_level',
      title: 'Nivel perfecto',
      description: 'Aproximación: no hay evento de "nivel sin muertes".',
      event: 'levelUp',
    },
  ],
  raiden: [
    {
      id: 'raiden_high_score',
      title: 'Puntaje alto',
      event: 'score',
      field: 'score',
      min: 10000,
    },
  ],
  snake: [
    { id: 'snake_first_meal', title: 'Primer bocado', event: 'eat' },
  ],
  'space-invaders': [
    {
      id: 'space_invaders_first_500',
      title: 'Primeros 500',
      event: 'score',
      field: 'score',
      min: 500,
    },
  ],
  tempest: [
    { id: 'tempest_wave_ten', title: 'Oleada 10', event: 'levelUp', count: 10 },
    {
      id: 'tempest_ten_jumps',
      title: 'Diez saltos',
      description: 'Aproximación: `hit` no distingue saltos de otros impactos.',
      event: 'hit',
      count: 10,
    },
  ],
  tetris: [
    { id: 'tetris_first_tetris', title: 'Primer Tetris', event: 'tetris' },
    {
      id: 'tetris_high_scorer',
      title: 'Puntaje alto',
      event: 'gameOver',
      field: 'score',
      min: 10000,
    },
  ],
};

/** Reglas de un juego, vacías si el id no está declarado (sin default global). */
export function achievementRulesFor(gameId: string): readonly AchievementRule[] {
  return ACHIEVEMENT_RULES[gameId] ?? [];
}
