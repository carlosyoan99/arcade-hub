import { createLoop } from '../src/core/loop.js';
import type { ActionName } from '../src/core/types.js';
import type { GameDefinition } from '../src/game/contract.js';
import { createDifficultySimulation, type Difficulty } from '../src/ai/difficulty.js';
import { createBindings } from '../src/input/bindings.js';
import { createInputHost, type InputHost } from '../src/input/host.js';
import { audioPlugin } from '../src/audio/manager.js';
import { eventFanoutPlugin } from '../src/render/event-fanout.js';
import { gameFeelPlugin } from '../src/render/game-feel.js';
import { installAchievements } from '../src/index.js';
import { HASH_INTERVAL } from '../src/net/protocol.js';
import { createRoomClient, type NetSocket, type RoomClient } from '../src/net/room-client.js';
import { particlesPlugin, PARTICLES_SERVICE, type ParticleSystem } from '../src/render/particles.js';
import { createCanvasRenderer, type CanvasRenderer } from '../src/render/canvas2d.js';
import { captureThumbnail } from '../src/render/thumbnail.js';
import { findGame, GAMES, viewportFor } from '../src/games/index.js';
import { createStorage } from '../src/store/storage.js';
import {
  bindingsFor,
  DEFAULT_SEED,
  filterGames,
  formatRoster,
  freshSeed,
  gamepadButtonsFor,
  gameCard,
  hasSeedInRoute,
  isTheme,
  nextTheme,
  onlineRelayUrl,
  parseRoute,
  routeFor,
  tapActionFor,
  touchActionsFor,
  THEME_SCHEMA,
  type Theme,
} from '../src/ui/hub-model.js';

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Falta el elemento ${selector}`);
  return found;
}

const shelf = el<HTMLElement>('#shelf');
const grid = el<HTMLUListElement>('#grid');
const count = el<HTMLElement>('#count');
const empty = el<HTMLElement>('#empty');
const search = el<HTMLInputElement>('#search');
const stage = el<HTMLElement>('#stage');
const stageTitle = el<HTMLHeadingElement>('#stage-title');
const back = el<HTMLButtonElement>('#back');
const fullscreenButton = el<HTMLButtonElement>('#fullscreen');
const themeButton = el<HTMLButtonElement>('#theme');
const seedOutput = el<HTMLOutputElement>('#seed');
const copySeedButton = el<HTMLButtonElement>('#copy-seed');
const hashOutput = el<HTMLOutputElement>('#hash');
const actionsOutput = el<HTMLOutputElement>('#actions');
const touchContainer = el<HTMLElement>('#touch-actions');
const hint = el<HTMLElement>('#hint');
const status = el<HTMLElement>('#status');
const results = el<HTMLElement>('#results');
const difficultySelect = el<HTMLSelectElement>('#difficulty');
const canvas = el<HTMLCanvasElement>('#screen');
const onlineToggle = el<HTMLButtonElement>('#online-toggle');
const onlinePanel = el<HTMLElement>('#online-panel');
const roomCodeInput = el<HTMLInputElement>('#room-code');
const playerNameInput = el<HTMLInputElement>('#player-name');
const onlineConnectButton = el<HTMLButtonElement>('#online-connect');
const onlineLeaveButton = el<HTMLButtonElement>('#online-leave');
const onlineState = el<HTMLOutputElement>('#online-state');
const netTickOutput = el<HTMLOutputElement>('#net-tick');
const netHashOutput = el<HTMLOutputElement>('#net-hash');
const desyncOutput = el<HTMLOutputElement>('#desync');
const rosterOutput = el<HTMLElement>('#roster');

const presentationPlugins = [
  eventFanoutPlugin(),
  particlesPlugin(),
  audioPlugin(),
  gameFeelPlugin(),
];

/** Cada juego tiene su propio registro de récords y logros (por modo). */
function pluginsFor(game: GameDefinition<object>) {
  return [
    ...presentationPlugins,
    installAchievements(game.id, game.meta.modes[0] ?? 'solo'),
  ];
}

/**
 * Cada partida se crea en el mundo lógico que su juego declara
 * (`viewportFor`, derivado de sus constantes/render) y `createCanvasRenderer`
 * aplica `computeLetterbox` a ese mundo. No hay lienzo global compartido.
 */
const THEME_LABELS: Readonly<Record<Theme, string>> = {
  dark: 'Oscuro',
  light: 'Claro',
  retro: 'Retro',
};

/** Etiquetas de ayuda derivadas de `game.actions` (más P/R/F comunes). */
const ACTION_LABELS: Readonly<Record<string, string>> = {
  left: '←/A izq.',
  right: '→/D der.',
  up: '↑/W arriba',
  down: '↓/S abajo',
  p1Up: '↑ jug. 1',
  p1Down: '↓ jug. 1',
  p2Up: '↑ jug. 2',
  p2Down: '↓ jug. 2',
  upLeft: '↑← diagonal',
  upRight: '↑→ diagonal',
  downLeft: '↓← diagonal',
  downRight: '↓→ diagonal',
  aimLeft: '← mirilla',
  aimRight: '→ mirilla',
  aimUp: '↑ mirilla',
  aimDown: '↓ mirilla',
  primary: 'Espacio acción',
  serve: 'Espacio sacar',
  fire: 'Espacio disparar',
  flap: 'Espacio aletear',
  jump: 'Espacio saltar',
  launch: 'Espacio lanzar',
  throw: 'Espacio lanzar',
  pepper: 'Espacio drogar',
  pump: 'Espacio bombar',
  rotate: 'Z girar',
  rotateCCW: 'Z girar',
  hardDrop: 'Espacio caer',
  softDrop: '↓ bajar',
  accel: '↑ acelerar',
  brake: '↓ frenar',
  turbo: 'Espacio turbo',
  hold: 'C retener',
  duck: '↓ agachar',
  bomb: 'B bomba',
  hyperspace: 'H hiperespacio',
  nuclear: 'N nuclear',
  punch: 'Z puñetazo',
  kick: 'X patada',
  combo: 'C combinación',
  card1: '1 carta 1',
  card2: '2 carta 2',
  card3: '3 carta 3',
  eject: 'E expulsar',
  split: 'Espacio dividir',
  boost: 'Q impulso',
  upgradeAtk: '4 mejorar ataque',
  upgradeHp: '5 mejorar vida',
  upgradeSpd: '6 mejorar velocidad',
  shop: 'B tienda',
  buyMaxHp: '7 comprar vida máxima',
  buyAtkBonus: '8 comprar ataque',
  buyStartShield: '9 comprar escudo',
  buyRegenBonus: '0 comprar regen',
  closeShop: 'C cerrar tienda',
  confirm: 'Enter confirmar',
};

/**
 * Barra contextual en pantalla: D-pad/acciones primarias y secundarias que un
 * tap sobre el canvas no alcanza. Escribe en `ActionState`, la misma vía que
 * teclado, mando y puntero; no contiene lógica de juego.
 */
function renderTouchActions(game: GameDefinition<object>): void {
  const buttons = touchActionsFor(game).map(({ action, label }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'touch-action';
    button.dataset.action = action;
    button.setAttribute('aria-label', `Acción ${label}`);
    button.textContent = label;

    const set = (down: boolean): void => {
      if (simulation.actions.registered.includes(action)) simulation.actions.setDown(action, down);
    };
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      set(true);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, () => set(false));
    }
    return button;
  });
  touchContainer.replaceChildren(...buttons);
}

function controlsFor(game: GameDefinition<object>): string {
  const parts = game.actions
    .filter((action) => action !== 'pause' && action !== 'restart')
    .map((action) => ACTION_LABELS[action] ?? action.replace(/([A-Z])/g, ' $1').toLowerCase());
  const base = parts.length > 0 ? parts.join(' · ') : 'Teclado, gamepad o táctil';
  return `${base} · P pausa · R reinicio · F pantalla completa`;
}

/** DataURL por juego: se calcula una vez y se reutiliza en cada render de la vitrina. */
const thumbnailCache = new Map<string, string | null>();

function thumbnailDataFor(game: GameDefinition<object>): string | null {
  const cached = thumbnailCache.get(game.id);
  if (cached !== undefined) return cached;
  let source: string | null = null;
  try {
    const data = captureThumbnail(game, {
      seed: DEFAULT_SEED,
      tick: 12,
      width: 320,
      height: 200,
      viewport: viewportFor(game.id),
    });
    if (data.startsWith('data:image/')) source = data;
  } catch {
    // Un juego sin miniatura no rompe la vitrina: se usa el fallback visual.
  }
  thumbnailCache.set(game.id, source);
  return source;
}

function thumbFor(game: GameDefinition<object>): HTMLImageElement | null {
  const source = thumbnailDataFor(game);
  if (source === null) return null;
  const image = document.createElement('img');
  image.className = 'card__thumb';
  image.alt = game.meta.title;
  image.decoding = 'async';
  image.src = source;
  return image;
}

function cardElement(game: GameDefinition<object>, index: number): HTMLLIElement {
  const card = gameCard(game);
  const item = document.createElement('li');
  const link = document.createElement('a');
  link.className = 'card';
  link.href = routeFor(card.id);
  link.setAttribute('aria-label', `${card.title}. ${card.label}`);
  link.style.setProperty('--i', String(index));

  const number = document.createElement('span');
  number.className = 'card__n';
  number.textContent = String(GAMES.indexOf(game) + 1).padStart(2, '0');

  const thumb = thumbFor(game);
  if (thumb !== null) {
    link.append(number, thumb);
  } else {
    const fallback = document.createElement('span');
    fallback.className = 'card__fallback';
    fallback.textContent = `${card.title} · vista previa no disponible`;
    link.append(number, fallback);
  }

  const title = document.createElement('span');
  title.className = 'card__title';
  title.textContent = card.title;

  const meta = document.createElement('span');
  meta.className = 'card__meta';
  meta.textContent = card.label;

  link.append(title, meta);
  item.append(link);
  return item;
}

function renderGrid(query: string): void {
  const games = filterGames(GAMES, query);
  const cards = games.map((game, index) => cardElement(game, index));
  grid.replaceChildren(...cards);
  count.textContent = `${games.length} ${games.length === 1 ? 'título' : 'títulos'}`;
  empty.hidden = games.length > 0;
  results.textContent = `${games.length} ${games.length === 1 ? 'juego encontrado' : 'juegos encontrados'}`;
}

const DIFFICULTY_LABELS: Readonly<Record<Difficulty, string>> = {
  easy: 'Fácil',
  normal: 'Normal',
  hard: 'Difícil',
};

function parseDifficulty(value: string): Difficulty {
  return value === 'easy' || value === 'hard' ? value : 'normal';
}

// Persistencia versionada del tema; el script inline de index.html evita FOUC.
const storage = createStorage();

function initialTheme(): Theme {
  const fromDom = document.documentElement.dataset.theme;
  if (isTheme(fromDom)) return fromDom;
  const saved = storage.load(THEME_SCHEMA);
  if (saved !== null) return saved;
  try {
    return globalThis.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

let theme = initialTheme();

function applyTheme(next: Theme, announce = false): void {
  theme = next;
  document.documentElement.dataset.theme = next;
  themeButton.textContent = `Tema: ${THEME_LABELS[next]}`;
  themeButton.setAttribute('aria-label', `Cambiar tema. Tema actual: ${THEME_LABELS[next]}`);
  storage.save(THEME_SCHEMA, next);
  if (announce) status.textContent = `Tema ${THEME_LABELS[next]} activado`;
}

let current: GameDefinition<object> | undefined;
let difficulty: Difficulty = parseDifficulty(difficultySelect.value);
let activeSeed = freshSeed();
let simulation = createDifficultySimulation(findGame('pong')!, {
  seed: activeSeed,
  difficulty,
  plugins: pluginsFor(findGame('pong')!),
});
let renderer: CanvasRenderer | undefined;
let host: InputHost | undefined;
let paused = false;
let lastTick = 0;
/** Acciones de gestos que el host no conoce (double tap táctil), de un tick. */
let queuedActions: ActionName[] = [];

/** Lee el host una vez por tick. En red se omite el puntero: no es reproducible. */
function collectInputs(includePointer = true): ActionName[] {
  host?.poll(simulation.clock.tick);
  const frame = host?.frame();
  const queued = queuedActions;
  queuedActions = [];
  const actions: ActionName[] = [...(frame?.actions ?? []), ...queued];
  const pressed = actions.join(' ');
  if (actionsOutput.textContent !== pressed) actionsOutput.textContent = pressed;
  if (frame === undefined && queued.length === 0) return [];
  // El host normaliza al canvas; el letterbox convierte a coordenadas del
  // mundo antes de escribir el puntero virtual en la cinta del tick.
  if (includePointer && frame?.pointer !== undefined) {
    const view = renderer;
    const { x, y, active } = frame.pointer;
    if (view !== undefined) {
      const world = view.toWorld(x * view.viewWidth, y * view.viewHeight);
      const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
      simulation.actions.setPointer(
        clamp01(world.x / view.worldWidth),
        clamp01(world.y / view.worldHeight),
        active,
      );
    }
  }
  return actions;
}

const loop = createLoop({
  get simulation() {
    return simulation;
  },
  getInputs: () => collectInputs(),
  render: () => paint(),
});

function drawWithoutRender(
  target: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  target.fillStyle = '#080a12';
  target.fillRect(0, 0, width, height);
  target.fillStyle = '#9aa3bd';
  target.font = '15px ui-monospace, monospace';
  target.textAlign = 'center';
  target.fillText('Este juego corre en modo lógica; render en preparación.', width / 2, height / 2);
  target.textAlign = 'left';
}

function paint(): void {
  if (renderer === undefined) return;
  const steps = simulation.clock.tick - lastTick;
  if (steps > 0 && simulation.services.has(PARTICLES_SERVICE)) {
    simulation.services.get<ParticleSystem>(PARTICLES_SERVICE).update(steps);
    lastTick = simulation.clock.tick;
  }

  renderer.begin();
  if (current?.render) current.render(renderer.ctx, simulation.state, loop.alpha);
  else drawWithoutRender(renderer.ctx, renderer.worldWidth, renderer.worldHeight);
  if (simulation.services.has(PARTICLES_SERVICE)) {
    simulation.services.get<ParticleSystem>(PARTICLES_SERVICE).draw(renderer.ctx);
  }
  renderer.end();
  hashOutput.textContent = simulation.hash();
}

function updateLetterboxData(): void {
  if (renderer === undefined) return;
  const box = renderer.letterbox;
  canvas.dataset.worldWidth = String(renderer.worldWidth);
  canvas.dataset.worldHeight = String(renderer.worldHeight);
  canvas.dataset.viewport = `${renderer.viewWidth}x${renderer.viewHeight}`;
  canvas.dataset.letterbox = JSON.stringify({
    scale: box.scale,
    x: box.css.x,
    y: box.css.y,
    width: box.css.width,
    height: box.css.height,
  });
}

function refreshViewport(): void {
  if (renderer === undefined) return;
  renderer.resize();
  updateLetterboxData();
  paint();
}

function ensureLoop(): void {
  if (loop.isRunning) {
    if (loop.isPaused) loop.resume();
  } else {
    loop.start();
  }
}

// --- Sala online: opción explícita del HUB. El modo local sigue intacto. ---
let onlineClient: RoomClient | undefined;
let onlineSocket: WebSocket | undefined;
let onlineRaf: number | null = null;
let onlineLastTime = 0;
let onlineAccumulator = 0;
let onlineTick = 0;
let desyncCount = 0;

function renderRoster(): void {
  const joined = onlineClient?.joined;
  rosterOutput.textContent = formatRoster(joined?.players ?? [], joined?.spectators ?? []);
}

function disconnectOnline(message = 'Desconectado'): void {
  if (onlineRaf !== null) cancelAnimationFrame(onlineRaf);
  onlineRaf = null;
  onlineClient?.close();
  onlineClient = undefined;
  if (onlineSocket !== undefined && onlineSocket.readyState < WebSocket.CLOSING) onlineSocket.close();
  onlineSocket = undefined;
  onlineTick = 0;
  onlineAccumulator = 0;
  desyncCount = 0;
  netTickOutput.textContent = '0';
  netHashOutput.textContent = '—';
  desyncOutput.textContent = '0';
  onlineState.textContent = message;
  onlineConnectButton.disabled = false;
  onlineLeaveButton.disabled = true;
  rosterOutput.textContent = formatRoster([], []);
  if (loop.isRunning && loop.isPaused) loop.resume();
}

function startOnlineLoop(): void {
  if (onlineRaf !== null || onlineClient === undefined) return;
  onlineLastTime = performance.now();
  const frame = (time: number): void => {
    const client = onlineClient;
    if (client === undefined || client.state !== 'joined') return;
    const delta = time - onlineLastTime;
    onlineLastTime = time;
    // El versus no corre en solitario: arranca cuando hay dos jugadores.
    if ((client.joined?.players.length ?? 0) >= 2 && client.lockstep !== undefined) {
      onlineAccumulator += Math.min(delta, 250);
      const dtMs = simulation.clock.dt * 1000;
      while (onlineAccumulator >= dtMs) {
        onlineAccumulator -= dtMs;
        // `createRoomClient` publica el input en `tick + delay` (delay 3) y
        // alimenta su `createLockstep` con las cintas relayadas.
        const target = client.submitInput(onlineTick, collectInputs(false));
        if (target === undefined) break;
        // El lockstep fecha cada cinta en `currentTick + delay`: se avanza ese
        // tick, no el tick local desde el que se originó el input.
        const tape = client.lockstep.advance(target);
        if (tape === undefined) break; // stall: falta el input del par
        simulation.tick(tape);
        onlineTick += 1;
        const simTick = simulation.clock.tick;
        netTickOutput.textContent = String(simTick);
        if (simTick % HASH_INTERVAL === 0) {
          // `Simulation.hash()` ya cubre `ctx.progression`, acciones, timers
          // y estado: mismo seed + misma cinta ⇒ mismo hash en ambos clientes.
          // El hash va en el tick corriente, no en el tick destino del input.
          const value = simulation.hash();
          client.recordHash(simTick, value);
          netHashOutput.textContent = value;
        }
      }
      paint();
    }
    onlineRaf = requestAnimationFrame(frame);
  };
  onlineRaf = requestAnimationFrame(frame);
}

function connectOnline(): void {
  if (onlineClient !== undefined || current === undefined) return;
  const code = roomCodeInput.value.trim().toUpperCase();
  const name = playerNameInput.value.trim();
  if (!/^[A-Z0-9]{4,8}$/.test(code) || name.length === 0) {
    onlineState.textContent = 'Código o nombre inválido';
    return;
  }
  const socket = new WebSocket(onlineRelayUrl(location.search));
  onlineSocket = socket;
  // Socket inyectado: el cliente de red no depende del WebSocket global.
  const adapter: NetSocket = {
    send: (data) => socket.send(data),
    close: () => socket.close(),
    get readyState() {
      return socket.readyState;
    },
    addEventListener: (type, listener) => socket.addEventListener(type, listener as EventListener),
    removeEventListener: (type, listener) =>
      socket.removeEventListener(type, listener as EventListener),
  };
  onlineState.textContent = 'Conectando…';
  onlineConnectButton.disabled = true;
  onlineLeaveButton.disabled = false;
  desyncCount = 0;
  desyncOutput.textContent = '0';
  onlineClient = createRoomClient({
    socket: adapter,
    name,
    code,
    delay: 3,
    hashInterval: HASH_INTERVAL,
    onJoined: (message) => {
      onlineState.textContent = `Sala ${message.code}`;
      renderRoster();
      startOnlineLoop();
    },
    onPeerJoined: () => renderRoster(),
    onPeerLeft: () => renderRoster(),
    onDesync: (report) => {
      desyncCount += 1;
      desyncOutput.textContent = String(desyncCount);
      status.textContent = `Desync online en tick ${report.tick}`;
    },
    onError: (error) => {
      onlineState.textContent = error.code;
      status.textContent = `Error online: ${error.code}`;
    },
  });
  socket.addEventListener('close', () => {
    if (onlineClient !== undefined) disconnectOnline();
  });
  if (loop.isRunning && !loop.isPaused) loop.pause();
  // `send()` respeta readyState: el handshake debe esperar a `open`.
  if (socket.readyState === WebSocket.OPEN) onlineClient.hello();
  else socket.addEventListener('open', () => onlineClient?.hello(), { once: true });
}

function showHub(message = 'Vitrina de juegos'): void {
  disconnectOnline();
  onlinePanel.hidden = true;
  onlineToggle.setAttribute('aria-expanded', 'false');
  host?.detach();
  host = undefined;
  renderer = undefined;
  current = undefined;
  paused = false;
  queuedActions = [];
  loop.stop();
  touchContainer.replaceChildren();
  actionsOutput.textContent = '';
  if (document.fullscreenElement !== null) void document.exitFullscreen().catch(() => undefined);
  stage.hidden = true;
  shelf.hidden = false;
  // La vitrina se construye al volver a ella, no al abrir un juego: las
  // miniaturas ya están cacheadas por id, así que reentrar es barato.
  renderGrid(search.value);
  document.title = `Arcade Engine · ${GAMES.length} juegos`;
  status.textContent = message;
}

function mount(game: GameDefinition<object>, seed: number): void {
  disconnectOnline();
  host?.detach();
  current = game;
  activeSeed = seed;
  simulation = createDifficultySimulation(game, {
    seed,
    difficulty,
    plugins: pluginsFor(game),
  });
  lastTick = 0;
  paused = false;
  queuedActions = [];

  const viewport = viewportFor(game.id);
  renderer = createCanvasRenderer(canvas, {
    width: viewport.width,
    height: viewport.height,
    background: '#080a12',
  });
  canvas.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
  // El CSS limita la altura del lienzo al viewport; estas variables mantienen
  // la proporción del mundo al calcular el ancho máximo (letterbox sin deformar).
  canvas.style.setProperty('--ratio-w', String(viewport.width));
  canvas.style.setProperty('--ratio-h', String(viewport.height));
  canvas.setAttribute('aria-label', `Pantalla de ${game.meta.title}`);
  seedOutput.textContent = String(seed);
  const initialHash = simulation.hash();
  hashOutput.textContent = initialHash;
  hashOutput.dataset.initialHash = initialHash;
  stageTitle.textContent = game.meta.title;
  hint.textContent = controlsFor(game);
  hint.title = hint.textContent;
  renderTouchActions(game);
  shelf.hidden = true;
  stage.hidden = false;
  document.title = `${game.meta.title} · Arcade Engine`;
  status.textContent = `Juego activo: ${game.meta.title}`;

  // La URL siempre lleva la semilla efectiva: «Copiar enlace» es compartible.
  history.replaceState(null, '', `${location.pathname}${location.search}${routeFor(game.id, seed)}`);
  refreshViewport();

  const tap = tapActionFor(game);
  host = createInputHost({
    actions: simulation.actions,
    bindings: createBindings(bindingsFor(game)),
    // Sin acción canónica de tap (Q*bert) se desactiva el puntero del canvas:
    // las cuatro diagonales se alcanzan con los botones en pantalla.
    ...(tap === undefined ? {} : { pointer: canvas, tapAction: tap }),
    gamepadButtons: gamepadButtonsFor(game),
    onAction: (action, down) => {
      if (!down) return;
      const title = current?.meta.title ?? 'Juego';
      if (action === 'pause') {
        paused = !paused;
        if (paused) loop.pause();
        else loop.resume();
        status.textContent = paused ? `${title} en pausa` : `Juego activo: ${title}`;
      } else if (action === 'restart') {
        // Re-montaje real: misma semilla, tick 0 y hash inicial recalculado.
        const restarted = current;
        const restartedSeed = activeSeed;
        if (restarted !== undefined) {
          mount(restarted, restartedSeed);
          status.textContent = `${title} reiniciado · semilla ${restartedSeed} · hash ${hashOutput.dataset.initialHash}`;
        }
      }
    },
  });
  host.attach();
  ensureLoop();
}

function isFullscreen(): boolean {
  return document.fullscreenElement === stage;
}

async function toggleFullscreen(): Promise<void> {
  if (stage.hidden) return;
  try {
    if (isFullscreen()) await document.exitFullscreen();
    else await stage.requestFullscreen();
  } catch {
    status.textContent = 'Pantalla completa no disponible en este navegador';
  }
}

function syncRoute(): void {
  const route = parseRoute(location.hash);
  if (route.view === 'hub') {
    showHub();
    return;
  }
  const game = findGame(route.id) as GameDefinition<object> | undefined;
  if (!game) {
    showHub(`Juego no encontrado: ${route.id}`);
    history.replaceState(null, '', `${location.pathname}${location.search}`);
    return;
  }
  const seed = hasSeedInRoute(location.hash) ? route.seed : freshSeed();
  if (current?.id === game.id && activeSeed === seed && !stage.hidden) return;
  mount(game, seed);
}

themeButton.addEventListener('click', () => applyTheme(nextTheme(theme), true));
copySeedButton.addEventListener('click', () => {
  const url = location.href;
  const clipboard = globalThis.navigator?.clipboard;
  if (clipboard === undefined) {
    status.textContent = `Enlace de la partida: ${url}`;
    return;
  }
  void clipboard.writeText(url).then(
    () => {
      status.textContent = `Enlace copiado: ${url}`;
    },
    () => {
      status.textContent = `Enlace de la partida: ${url}`;
    },
  );
});
fullscreenButton.addEventListener('click', () => void toggleFullscreen());
onlineToggle.addEventListener('click', () => {
  const open = onlinePanel.hidden;
  onlinePanel.hidden = !open;
  onlineToggle.setAttribute('aria-expanded', String(open));
});
onlineConnectButton.addEventListener('click', connectOnline);
onlineLeaveButton.addEventListener('click', () => disconnectOnline());
// Cell Swarm: doble tap sobre el mundo activa el impulso; el tap simple ya
// divide (host) y las tres zonas en pantalla cubren dividir/expulsar/impulso.
canvas.addEventListener('dblclick', (event) => {
  if (current?.id !== 'cell-swarm' || stage.hidden) return;
  event.preventDefault();
  if (simulation.actions.registered.includes('boost')) queuedActions.push('boost');
});
window.addEventListener('keydown', (event) => {
  if (event.code !== 'KeyF' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (stage.hidden) return;
  const target = event.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return;
  }
  event.preventDefault();
  void toggleFullscreen();
});
document.addEventListener('fullscreenchange', () => {
  refreshViewport();
  const title = current?.meta.title ?? 'Juego';
  if (isFullscreen()) {
    status.textContent = `Pantalla completa activa: ${title}`;
  } else {
    status.textContent = `Pantalla completa desactivada: ${title}`;
    fullscreenButton.focus();
  }
});
window.addEventListener('resize', () => refreshViewport());
search.addEventListener('input', () => renderGrid(search.value));
difficultySelect.addEventListener('change', () => {
  difficulty = parseDifficulty(difficultySelect.value);
  if (current !== undefined && !stage.hidden) mount(current, activeSeed);
});
back.addEventListener('click', () => {
  location.hash = '';
});
window.addEventListener('hashchange', syncRoute);

applyTheme(theme);
syncRoute();
