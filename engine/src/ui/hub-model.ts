/** Modelo puro del HUB: filtrado, formato de tarjeta y rutas. Sin DOM ni reloj. */

import type { ActionName } from '../core/types.js';
import type { Campaign } from '../game/campaign.js';
import type { GameDefinition, GameMode } from '../game/contract.js';
import type { BindingMap } from '../input/bindings.js';
import type { StorageSchema } from '../store/storage.js';

// La vista y las miniaturas comparten el mundo lógico declarado por cada juego.
export { GAME_VIEWPORTS, viewportFor, type Viewport } from '../games/index.js';

export interface GameCardModel {
  readonly id: string;
  readonly title: string;
  readonly modes: readonly GameMode[];
  readonly players: readonly number[];
  /** Etiqueta corta para la vitrina: «1–2 jug · solo / local». */
  readonly label: string;
}

export type HubRoute =
  | { readonly view: 'game'; readonly id: string; readonly seed: number }
  | { readonly view: 'hub' };

/** Semilla histórica, usada solo para miniaturas y enlaces sin semilla explícita. */
export const DEFAULT_SEED = 12345;

/**
 * Semilla nueva por sesión. Usa el generador criptográfico del navegador (nunca
 * `Math.random`) para que dos partidas distintas tengan hashes distintos; la
 * URL con `?seed=<n>` sigue reproduciendo una sesión concreta.
 */
export function freshSeed(
  source: Pick<Crypto, 'getRandomValues'> = globalThis.crypto,
): number {
  const values = new Uint32Array(1);
  source.getRandomValues(values);
  return (values[0] ?? 0) % 2_147_483_647;
}

/** ¿La ruta trae una semilla explícita? Si no, la sesión estrena una. */
export function hasSeedInRoute(hash: string): boolean {
  const query = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  return new URLSearchParams(query).has('seed');
}

/** Temas del HUB, con el mismo juego de tokens en los tres. */
export const THEMES = ['dark', 'light', 'retro'] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_STORAGE_KEY = 'arcadehub_theme';

const MODE_LABELS: Readonly<Record<GameMode, string>> = {
  solo: 'solo',
  local: 'local',
  vsAI: 'vs IA',
  online: 'online',
  demo: 'demo',
  campaign: 'campaña',
  season: 'temporada',
  roadtrip: 'road trip',
};

export interface CampaignLevelModel {
  readonly id: string;
  readonly title: string;
  readonly completed: boolean;
  readonly unlocked: boolean;
  readonly active: boolean;
}

export interface CampaignMissionModel {
  readonly id: string;
  readonly title: string;
  readonly progress: number;
  readonly target: number;
  readonly completed: boolean;
}

export interface CampaignPanelModel {
  readonly gameId: string;
  readonly completed: number;
  readonly total: number;
  readonly nextId: string | null;
  readonly nextTitle: string | null;
  readonly credits: number;
  readonly levels: readonly CampaignLevelModel[];
  readonly missions: readonly CampaignMissionModel[];
}

/**
 * Vista pura de una campaña para el HUB: progreso de niveles, misiones y
 * monedero. No toca DOM ni storage; el HUB decide cómo pintarlo.
 */
export function campaignPanel(campaign: Campaign): CampaignPanelModel {
  const progress = campaign.progress();
  const active = campaign.active();
  const completed = new Set(progress.completed);
  const unlocked = new Set(progress.unlocked);
  const order = campaign.graph.order();
  return {
    gameId: campaign.gameId,
    completed: progress.done,
    total: progress.total,
    nextId: progress.next,
    nextTitle:
      progress.next === null
        ? null
        : (campaign.graph.get(progress.next)?.title ?? progress.next),
    credits: campaign.economy.state().balance,
    levels: order.map((id) => ({
      id,
      title: campaign.graph.get(id)?.title ?? id,
      completed: completed.has(id),
      unlocked: unlocked.has(id),
      active: active === id,
    })),
    missions: campaign.board.state().map((mission) => ({
      id: mission.id,
      title:
        campaign.board.missions.find((entry) => entry.id === mission.id)?.title ?? mission.id,
      progress: mission.progress,
      target: mission.target,
      completed: mission.completed,
    })),
  };
}

/** `[1]` → «1 jug»; `[1, 2]` → «1–2 jug». */
export function formatPlayers(players: readonly number[]): string {
  if (players.length === 0) return '— jug';
  const min = Math.min(...players);
  const max = Math.max(...players);
  return min === max ? `${min} jug` : `${min}–${max} jug`;
}

/** Filtra por texto (todas las palabras) y, opcionalmente, por modo; ordena por título. */
export function filterGames<S extends object>(
  games: readonly GameDefinition<S>[],
  query: string,
  mode?: GameMode,
): readonly GameDefinition<S>[] {
  const tokens = query.trim().toLocaleLowerCase('es').split(/\s+/).filter(Boolean);
  return games
    .filter((game) => {
      if (mode !== undefined && !game.meta.modes.includes(mode)) return false;
      if (tokens.length === 0) return true;
      const haystack = [
        game.id,
        game.meta.title,
        ...game.meta.modes,
        formatPlayers(game.meta.players),
      ]
        .join(' ')
        .toLocaleLowerCase('es');
      return tokens.every((token) => haystack.includes(token));
    })
    .slice()
    .sort(
      (a, b) =>
        a.meta.title.localeCompare(b.meta.title, 'es', { sensitivity: 'base', numeric: true }) ||
        a.id.localeCompare(b.id, 'es'),
    );
}

/** Datos que necesita una tarjeta de la vitrina; nunca toca el DOM. */
export function gameCard<S extends object>(game: GameDefinition<S>): GameCardModel {
  const modes = game.meta.modes;
  const players = game.meta.players;
  return {
    id: game.id,
    title: game.meta.title,
    modes,
    players,
    label: `${formatPlayers(players)} · ${modes.map((mode) => MODE_LABELS[mode] ?? mode).join(' / ')}`,
  };
}

/** `#game/<id>?seed=<n>` → vista de juego; cualquier otra cosa → vitrina. */
export function parseRoute(hash: string): HubRoute {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const [path, query, ...extra] = raw.trim().replace(/^\/+|\/+$/g, '').split('?');
  if (extra.length > 0) return { view: 'hub' };
  const match = /^game\/(.+)$/i.exec(path ?? '');
  if (!match?.[1]) return { view: 'hub' };

  let id: string;
  try {
    id = decodeURIComponent(match[1]).trim().toLowerCase();
  } catch {
    return { view: 'hub' };
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return { view: 'hub' };

  let seed = DEFAULT_SEED;
  const param = new URLSearchParams(query ?? '').get('seed');
  if (param !== null && /^\d+$/.test(param)) {
    const parsed = Number(param);
    // Semillas no enteras seguras no son reproducibles: se ignoran.
    if (Number.isSafeInteger(parsed)) seed = parsed;
  }
  return { view: 'game', id, seed };
}

/** Enlace profundo canónico. Sin semilla se omite el parámetro (compatibilidad). */
export function routeFor(id: string, seed?: number): string {
  const path = `#game/${encodeURIComponent(id)}`;
  return seed === undefined || seed === DEFAULT_SEED ? path : `${path}?seed=${seed}`;
}

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/** Esquema versionado de `store/`; la UI solo lo aplica, no persiste a mano. */
export const THEME_SCHEMA: StorageSchema<Theme> = {
  key: THEME_STORAGE_KEY,
  version: 1,
  validate: isTheme,
  migrate: (value) => (value === 'light' || value === 'dark' ? value : null),
};

export function nextTheme(current: Theme): Theme {
  return THEMES[(THEMES.indexOf(current) + 1) % THEMES.length] ?? 'dark';
}

/**
 * URL del relay online: `?relay=host:puerto` (o `ws(s)://…`) gana; por defecto
 * se usa el puerto v1 local. No toca el DOM para que sea comprobable aislada.
 */
export function onlineRelayUrl(search: string, hostname = '127.0.0.1'): string {
  const query = search.includes('?') ? search.slice(search.indexOf('?') + 1) : search;
  const relay = new URLSearchParams(query).get('relay');
  const raw = relay !== null && relay.length > 0 ? relay : `ws://${hostname}:8787`;
  return /^wss?:\/\//.test(raw) ? raw : `ws://${raw}`;
}

/** Fila legible del roster online (jugadores y espectadores). */
export interface RosterMember {
  readonly name: string;
}

export function formatRoster(
  players: readonly RosterMember[],
  spectators: readonly RosterMember[],
): string {
  const names = (members: readonly RosterMember[]): string =>
    members.length === 0 ? '—' : members.map((member) => member.name).join(', ');
  return `Jugadores: ${names(players)} · Espectadores: ${names(spectators)}`;
}

/**
 * Enlaces de teclado por juego. Cada entrada es una lista ordenada de
 * candidatos: se elige la primera acción registrada por el juego, de modo que
 * nunca se envía una acción que `ActionState` rechazaría.
 */
type Candidates = Readonly<Record<string, readonly ActionName[]>>;

const GAME_BINDINGS: Readonly<Record<string, Candidates>> = {
  tetris: { Space: ['hardDrop'], KeyZ: ['rotateCCW', 'rotate'], KeyC: ['hold'], KeyX: ['rotate'] },
  columns: { Space: ['hardDrop'], KeyZ: ['rotateCCW', 'rotate'], KeyC: ['hold'], KeyX: ['rotate'] },
  'puyo-puyo': {
    Space: ['hardDrop'],
    KeyZ: ['rotateCCW', 'rotate'],
    KeyC: ['hold'],
    KeyX: ['rotate'],
  },
  snake: { Space: ['pause'] },
  'out-run': {
    Space: ['turbo', 'accel'],
    ArrowUp: ['accel'],
    KeyW: ['accel'],
    ArrowDown: ['brake'],
    KeyS: ['brake'],
  },
  'pole-position': {
    Space: ['turbo', 'accel'],
    ArrowUp: ['accel'],
    KeyW: ['accel'],
    ArrowDown: ['brake'],
    KeyS: ['brake'],
  },
  gta2d: { Space: ['handbrake'], KeyE: ['enter'] },
  'cell-swarm': {
    Space: ['split'],
    KeyE: ['eject'],
    KeyQ: ['boost'],
    // Alias históricos: conservan la compatibilidad con la vitrina anterior.
    KeyZ: ['eject'],
    KeyX: ['boost'],
    ShiftLeft: ['boost'],
  },
  'double-dragon': { Space: ['punch'], KeyZ: ['punch'], KeyX: ['kick'], KeyC: ['combo'] },
  defender: { Space: ['fire'], KeyB: ['bomb'], KeyH: ['hyperspace'], KeyN: ['nuclear'] },
  'moon-patrol': { Space: ['fire'], ArrowUp: ['jump'], KeyW: ['fireUp'] },
  'neon-nexus': {
    Space: ['fire'],
    Digit1: ['card1'],
    Digit2: ['card2'],
    Digit3: ['card3'],
    // Mejoras entre oleadas, tienda permanente y cierre del overlay.
    Digit4: ['upgradeAtk'],
    Digit5: ['upgradeHp'],
    Digit6: ['upgradeSpd'],
    KeyB: ['shop'],
    Digit7: ['buyMaxHp'],
    Digit8: ['buyAtkBonus'],
    Digit9: ['buyStartShield'],
    Digit0: ['buyRegenBonus'],
    KeyC: ['closeShop'],
  },
  // Missile Command se apunta con el puntero del host; el teclado es auxiliar.
  'missile-command': {
    Space: ['fire'],
    ArrowLeft: ['aimLeft'],
    KeyA: ['aimLeft'],
    ArrowRight: ['aimRight'],
    KeyD: ['aimRight'],
    ArrowUp: ['aimUp'],
    KeyW: ['aimUp'],
    ArrowDown: ['aimDown'],
    KeyS: ['aimDown'],
  },
  qbert: {
    KeyQ: ['upLeft'],
    KeyE: ['upRight'],
    KeyA: ['downLeft'],
    KeyD: ['downRight'],
    ArrowUp: ['upLeft'],
    ArrowLeft: ['downRight'],
    ArrowRight: ['upRight'],
    ArrowDown: ['downLeft'],
    KeyW: ['upRight'],
    KeyS: ['downRight'],
  },
};

const GENERIC_BINDINGS: Candidates = {
  KeyP: ['pause'],
  KeyR: ['restart'],
  Space: [
    'primary', 'serve', 'flap', 'fire', 'launch', 'pump', 'pepper', 'throw', 'split', 'boost',
    'jump', 'rotate', 'hardDrop', 'bomb', 'confirm', 'eject', 'accel',
  ],
  Enter: ['confirm', 'primary', 'fire', 'serve', 'flap', 'launch'],
  ArrowUp: ['up', 'p1Up', 'thrust', 'accel', 'flap', 'jump', 'aimUp'],
  KeyW: ['up', 'p1Up', 'thrust', 'accel', 'flap', 'jump', 'aimUp'],
  ArrowDown: ['down', 'p1Down', 'brake', 'duck', 'softDrop', 'aimDown'],
  KeyS: ['down', 'p1Down', 'brake', 'duck', 'softDrop', 'aimDown'],
  ArrowLeft: ['left', 'aimLeft'],
  KeyA: ['left', 'aimLeft'],
  ArrowRight: ['right', 'aimRight'],
  KeyD: ['right', 'aimRight'],
  KeyZ: ['rotate'],
  KeyC: ['hold'],
  KeyI: ['p2Up'],
  KeyK: ['p2Down'],
};

function resolveCandidates(candidates: Candidates, registered: readonly ActionName[]): BindingMap {
  const bindings: Record<string, ActionName> = {};
  for (const [code, options] of Object.entries(candidates)) {
    const action = options.find((name) => registered.includes(name));
    if (action !== undefined) bindings[code] = action;
  }
  return bindings;
}

/** Mapa de teclado específico para las acciones que el juego realmente registra. */
export function bindingsFor(game: GameDefinition<object>): BindingMap {
  const registered = game.actions;
  const specific = GAME_BINDINGS[game.id] ?? {};
  const generic: Candidates = { ...GENERIC_BINDINGS, ...specific };
  // `Escape` queda reservado para salir de pantalla completa: nunca se enlaza.
  return resolveCandidates(generic, registered);
}

export interface TouchAction {
  readonly action: ActionName;
  readonly label: string;
}

/**
 * Botones en pantalla cuando un tap simple no basta para llegar a todas las
 * acciones. La lista se filtra siempre por `game.actions`: nunca se ofrece una
 * acción que el juego no haya registrado.
 */
export function touchActionsFor(game: GameDefinition<object>): readonly TouchAction[] {
  const extra: Readonly<Record<string, readonly TouchAction[]>> = {
    'cell-swarm': [
      { action: 'split', label: 'Dividir' },
      { action: 'eject', label: 'Expulsar' },
      { action: 'boost', label: 'Impulso' },
    ],
    qbert: [
      { action: 'upLeft', label: '↖' },
      { action: 'upRight', label: '↗' },
      { action: 'downLeft', label: '↙' },
      { action: 'downRight', label: '↘' },
    ],
    // Juegos sin acción canónica de tap: D-pad completo (y turbo en los
    // pseudóromos) para que un dispositivo táctil puro pueda jugarlos.
    frogger: [
      { action: 'up', label: '↑' },
      { action: 'left', label: '←' },
      { action: 'down', label: '↓' },
      { action: 'right', label: '→' },
    ],
    'pac-man': [
      { action: 'up', label: '↑' },
      { action: 'left', label: '←' },
      { action: 'down', label: '↓' },
      { action: 'right', label: '→' },
    ],
    'out-run': [
      { action: 'left', label: '←' },
      { action: 'right', label: '→' },
      { action: 'accel', label: 'Acelerar' },
      { action: 'brake', label: 'Frenar' },
      { action: 'turbo', label: 'Turbo' },
    ],
    'pole-position': [
      { action: 'left', label: '←' },
      { action: 'right', label: '→' },
      { action: 'accel', label: 'Acelerar' },
      { action: 'brake', label: 'Frenar' },
      { action: 'turbo', label: 'Turbo' },
    ],
    gta2d: [
      { action: 'up', label: '↑' },
      { action: 'left', label: '←' },
      { action: 'down', label: '↓' },
      { action: 'right', label: '→' },
      { action: 'enter', label: 'Entrar / bajar' },
      { action: 'handbrake', label: 'Freno de mano' },
    ],
    // Acciones secundarias: el tap del canvas cubre la primaria (`fire`,
    // `punch`, `jump`) y esta barra cubre el resto del repertorio.
    defender: [
      { action: 'fire', label: 'Disparar' },
      { action: 'bomb', label: 'Bomba' },
      { action: 'hyperspace', label: 'Hiperespacio' },
      { action: 'nuclear', label: 'Nuclear' },
    ],
    'double-dragon': [
      { action: 'punch', label: 'Puñetazo' },
      { action: 'kick', label: 'Patada' },
      { action: 'combo', label: 'Combinación' },
    ],
    'moon-patrol': [
      { action: 'jump', label: 'Saltar' },
      { action: 'fireUp', label: 'Disparo ↑' },
    ],
    'missile-command': [
      { action: 'aimLeft', label: '← Mirilla' },
      { action: 'aimRight', label: 'Mirilla →' },
      { action: 'aimUp', label: '↑ Mirilla' },
      { action: 'aimDown', label: 'Mirilla ↓' },
      { action: 'fire', label: 'Disparar' },
    ],
    'neon-nexus': [
      { action: 'card1', label: 'Carta 1' },
      { action: 'card2', label: 'Carta 2' },
      { action: 'card3', label: 'Carta 3' },
      { action: 'upgradeAtk', label: 'Mejorar ataque' },
      { action: 'upgradeHp', label: 'Mejorar vida' },
      { action: 'upgradeSpd', label: 'Mejorar velocidad' },
      { action: 'shop', label: 'Tienda' },
      { action: 'buyMaxHp', label: 'Comprar vida' },
      { action: 'buyAtkBonus', label: 'Comprar ataque' },
      { action: 'buyStartShield', label: 'Comprar escudo' },
      { action: 'buyRegenBonus', label: 'Comprar regen' },
      { action: 'closeShop', label: 'Cerrar tienda' },
    ],
  };
  return (extra[game.id] ?? []).filter((entry) => game.actions.includes(entry.action));
}

/**
 * Acción que dispara un tap sobre el canvas. Devuelve `undefined` cuando no
 * hay una acción canónica: los juegos con varias acciones táctiles usan los
 * botones en pantalla en lugar de asignar arbitrariamente la primera acción.
 */
export function tapActionFor(game: GameDefinition<object>): ActionName | undefined {
  const preferred: readonly ActionName[] = [
    'primary', 'serve', 'flap', 'fire', 'launch', 'pump', 'pepper', 'throw', 'split', 'boost',
    'jump', 'rotate', 'hardDrop', 'confirm', 'bomb', 'punch',
  ];
  return preferred.find((name) => game.actions.includes(name));
}

/** Botones de gamepad que el host debe resolver antes que los defaults. */
export function gamepadButtonsFor(game: GameDefinition<object>): Readonly<Record<number, readonly ActionName[]>> {
  const extra: Readonly<Record<string, Readonly<Record<number, readonly ActionName[]>>>> = {
    // El botón 0 ya produce `split`; el 1, `eject`. El `boost` necesita ayuda.
    'cell-swarm': { 2: ['boost'], 3: ['boost'], 7: ['boost'] },
    qbert: { 4: ['upLeft'], 5: ['upRight'], 6: ['downLeft'], 7: ['downRight'] },
  };
  return extra[game.id] ?? {};
}
