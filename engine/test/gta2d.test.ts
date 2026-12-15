import { describe, expect, it } from 'vitest';
import { createGameSimulation, gameSimulationOptions } from '../src/game/adapter.js';
import { runHeadless } from '../src/tools/headless.js';
import { viewportFor } from '../src/games/index.js';
import { getCityMap, TILE, WORLD_SIZE } from '../src/games/gta2d/city.js';
import { GTA2D, CAR_TYPES, gta2dGame, gta2dTargetDistance } from '../src/games/gta2d/game.js';
import type { InputFrame } from '../src/input/virtual.js';

describe('GTA 2D — ciudad procedural', () => {
  it('genera la misma ciudad para la misma semilla y respeta el mundo', () => {
    const a = getCityMap(12345);
    const b = getCityMap(12345);
    expect(a).toBe(b);
    expect(a.size).toBe(WORLD_SIZE);
    expect(a.tiles).toHaveLength(WORLD_SIZE * WORLD_SIZE);
    expect(a.cities.map((city) => city.id)).toEqual(['costa', 'pinar', 'cobre']);
    expect(a.net.nodes.length).toBeGreaterThan(20);
    expect(a.net.edges.length).toBeGreaterThan(a.net.nodes.length);

    const spawnTile = { tx: Math.floor(a.spawn.x / TILE), ty: Math.floor(a.spawn.y / TILE) };
    expect(spawnTile.tx).toBeGreaterThan(0);
    expect(spawnTile.ty).toBeGreaterThan(0);
    expect(a.isSolid(spawnTile.tx, spawnTile.ty)).toBe(false);

    // El agua y los edificios son sólidos; la calzada no.
    expect(a.isSolid(-1, 0)).toBe(true);
    const city = a.cities[0]!;
    const roadX = city.x0 + 1;
    const roadY = city.y0 + 1;
    expect(a.get(roadX, roadY)).toBe(0);
    expect(a.isSolid(roadX, roadY)).toBe(false);
    expect(a.surfaceAt(a.spawn.x, a.spawn.y).grip).toBeGreaterThan(0);
  });

  it('la red de carreteras ofrece carriles y distancias finitas', () => {
    const map = getCityMap(999);
    const hit = map.net.nearestLane(map.spawn.x, map.spawn.y);
    expect(hit).not.toBeNull();
    expect(Number.isFinite(hit!.dist)).toBe(true);
    expect(hit!.edge.len).toBeGreaterThan(0);
  });
});

describe('GTA 2D — juego completo', () => {
  const inputsAt = (tick: number): InputFrame =>
    tick % 37 === 1 ? ['enter'] : tick % 4 === 0 ? ['up'] : tick % 11 === 0 ? ['left'] : [];

  it('los coches y acciones declaradas cubren la ciudad', () => {
    expect(gta2dGame.meta.modes).toContain('solo');
    expect(gta2dGame.actions).toEqual(
      expect.arrayContaining(['up', 'down', 'left', 'right', 'enter', 'handbrake']),
    );
    expect(Object.keys(CAR_TYPES)).toEqual(['sedan', 'coupe', 'van', 'truck']);
    expect(viewportFor('gta2d')).toEqual({ width: GTA2D.width, height: GTA2D.height });
  });

  it('es determinista con la misma semilla e inputs', () => {
    const options = gameSimulationOptions(gta2dGame, { seed: 4242 });
    const a = runHeadless({ ...options, ticks: 240, inputsAt });
    const b = runHeadless({ ...options, ticks: 240, inputsAt });
    expect(a.hash).toBe(b.hash);
  });

  it('snapshot/restore reproduce el estado y el hash', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 555 });
    for (let i = 0; i < 60; i++) sim.tick(inputsAt(i + 1));
    const snapshot = sim.snapshot();
    const hash = sim.hash();
    for (let i = 0; i < 30; i++) sim.tick(['up']);
    sim.restore(snapshot);
    expect(sim.hash()).toBe(hash);
    expect(sim.state.cars.length).toBeGreaterThan(0);
    expect(sim.state.peds.length).toBeGreaterThan(0);
  });

  it('entra en un coche, acelera y sale', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 777 });
    const car = sim.state.cars[0]!;
    sim.state.player.x = car.x + 10;
    sim.state.player.y = car.y;
    sim.tick(['enter']);
    expect(sim.state.player.inCar).toBe(0);
    expect(car.driver).toBe('player');

    for (let i = 0; i < 90; i++) sim.tick(['up']);
    const speed = Math.hypot(car.vx, car.vy);
    expect(speed).toBeGreaterThan(40);
    expect(sim.state.score).toBeGreaterThanOrEqual(0);
    expect(sim.state.distance).toBeGreaterThan(0);

    sim.tick(['enter']);
    expect(sim.state.player.inCar).toBe(-1);
    expect(car.driver).toBe('parked');
  });

  it('las entregas suman puntos, tiempo y suben la dificultad declarada', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 888 });
    const initialTime = sim.state.time;
    const levels: number[] = [];

    for (let delivery = 0; delivery < 4; delivery++) {
      sim.state.target = { x: sim.state.player.x, y: sim.state.player.y };
      sim.tick([]);
      levels.push(sim.ctx.progression.state.level);
    }

    expect(sim.state.checkpoints).toBe(4);
    expect(sim.state.score).toBe(4 * GTA2D.checkpointPoints);
    expect(sim.state.time).toBeGreaterThan(initialTime);
    expect(levels[levels.length - 1]).toBeGreaterThan(0);
    expect(sim.ctx.progression.state.speed).toBeGreaterThan(1);
    expect(sim.ctx.progression.state.hazard).toBeGreaterThan(0);
    expect(gta2dTargetDistance(sim.state)).toBeGreaterThan(0);
  });

  it('puebla con peatones transitables dentro del radio de streaming', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 9090 });
    for (let i = 0; i < 120; i++) sim.tick([]);
    const map = getCityMap(9090);
    expect(sim.state.peds.length).toBeGreaterThan(0);
    expect(sim.state.peds.length).toBeLessThanOrEqual(GTA2D.population.pedMax);
    for (const ped of sim.state.peds) {
      const distance = Math.hypot(ped.x - sim.state.player.x, ped.y - sim.state.player.y);
      expect(distance).toBeLessThanOrEqual(GTA2D.population.pedDespawn);
      expect(map.isSolid(Math.floor(ped.x / TILE), Math.floor(ped.y / TILE))).toBe(false);
    }
    expect(sim.state.cars.filter((car) => car.driver === 'traffic').length).toBeLessThanOrEqual(
      GTA2D.traffic.max,
    );
  });

  it('el streaming retira y repuebla al mover al jugador', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 9191 });
    for (let i = 0; i < 120; i++) sim.tick([]);
    const previous = sim.state.peds.map((ped) => ({ x: ped.x, y: ped.y }));
    expect(previous.length).toBeGreaterThan(0);

    const map = getCityMap(9191);
    const city = map.cities[2]!;
    sim.state.player.x = ((city.x0 + city.x1) / 2) * TILE;
    sim.state.player.y = ((city.y0 + city.y1) / 2) * TILE;
    sim.state.camera.x = sim.state.player.x;
    sim.state.camera.y = sim.state.player.y;

    sim.tick([]);
    // Los viejos quedaban a más del radio de retirada y se han eliminado.
    for (const ped of sim.state.peds) {
      expect(previous.some((old) => old.x === ped.x && old.y === ped.y)).toBe(false);
    }

    for (let i = 0; i < 60; i++) sim.tick([]);
    expect(sim.state.peds.length).toBeGreaterThan(0);
    for (const ped of sim.state.peds) {
      expect(
        Math.hypot(ped.x - sim.state.player.x, ped.y - sim.state.player.y),
      ).toBeLessThanOrEqual(GTA2D.population.pedDespawn);
    }
  });

  it('los peatones huyen de un coche en marcha y emiten juice', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 9292 });
    for (let i = 0; i < 120; i++) sim.tick([]);
    const car = sim.state.cars[0]!;
    sim.state.player.x = car.x + 10;
    sim.state.player.y = car.y;
    sim.tick(['enter']);
    for (let i = 0; i < 90; i++) sim.tick(['up']);
    expect(Math.hypot(car.vx, car.vy)).toBeGreaterThan(45);

    const ped = sim.state.peds[0]!;
    expect(ped).toBeDefined();
    ped.x = car.x + Math.cos(car.angle) * 70;
    ped.y = car.y + Math.sin(car.angle) * 70;
    ped.alert = 0;
    sim.events.drain();
    sim.tick(['up']);
    const events = sim.events.drain().map((event) => event.type);
    expect(ped.mode).toBe('flee');
    expect(ped.fleeT).toBeGreaterThan(0);
    expect(events).toContain('pedFlee');
  });

  it('atropellar tiene consecuencias: caída, tiempo, puntos y búsqueda', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 9393 });
    for (let i = 0; i < 120; i++) sim.tick([]);
    const car = sim.state.cars[0]!;
    sim.state.player.x = car.x + 10;
    sim.state.player.y = car.y;
    sim.tick(['enter']);
    for (let i = 0; i < 130; i++) sim.tick(['up']);
    expect(Math.hypot(car.vx, car.vy)).toBeGreaterThan(GTA2D.crime.hitSpeed);

    const ped = sim.state.peds[0]!;
    ped.x = car.x + Math.cos(car.angle) * 12;
    ped.y = car.y + Math.sin(car.angle) * 12;
    ped.mode = 'walk';
    ped.downT = 0;
    ped.alert = 0;
    sim.state.score = 100;
    sim.state.time = 60;
    sim.state.wanted = 0;
    sim.state.wantedTimer = 0;
    sim.events.drain();

    sim.tick(['up']);
    const events = sim.events.drain().map((event) => event.type);
    expect(events).toContain('pedHit');
    expect(events).toContain('crime');
    expect(ped.mode).toBe('down');
    expect(ped.downT).toBeGreaterThan(0);
    expect(sim.state.wanted).toBe(1);
    expect(sim.state.wantedTimer).toBe(GTA2D.crime.heatTime);
    expect(sim.state.score).toBe(100 - GTA2D.crime.scorePenalty);
    expect(sim.state.time).toBeLessThan(60);

    // La búsqueda decae y el peatón se levanta y huye.
    sim.state.wantedTimer = 0.01;
    sim.tick([]);
    expect(sim.state.wanted).toBe(0);
    for (let i = 0; i < 150; i++) sim.tick([]);
    expect(ped.downT).toBe(0);
    expect(ped.mode).not.toBe('down');
  });

  it('las patrullas persiguen y atrapan mientras hay búsqueda', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 9393 });
    // Bajar la búsqueda emite el evento de logro.
    sim.state.wanted = 1;
    sim.state.wantedTimer = 0.001;
    sim.tick([]);
    expect(sim.state.wanted).toBe(0);
    expect(sim.events.drain().map((event) => event.type)).toContain('heatCleared');

    sim.state.wanted = 1;
    sim.state.wantedTimer = 20;
    let police = sim.state.cars.find((car) => car.driver === 'police');
    for (let i = 0; i < 200 && police === undefined; i++) {
      sim.tick([]);
      police = sim.state.cars.find((car) => car.driver === 'police');
    }
    expect(police).toBeDefined();
    expect(sim.events.drain().map((event) => event.type)).toContain('police');
    expect(sim.state.over).toBe(false);

    police!.x = sim.state.player.x + 5;
    police!.y = sim.state.player.y;
    police!.vx = 0;
    police!.vy = 0;
    sim.tick([]);
    expect(sim.state.over).toBe(true);
    expect(sim.state.busted).toBe(true);
    expect(sim.state.time).toBe(0);
    const events = sim.events.drain().map((event) => event.type);
    expect(events).toContain('busted');
    expect(events).toContain('gameOver');
  });

  it('emite juice del motor y del encargo', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 2026 });
    const car = sim.state.cars[0]!;
    sim.state.player.x = car.x;
    sim.state.player.y = car.y;
    sim.tick(['enter']);
    const events: string[] = [];
    for (let i = 0; i < 40; i++) {
      sim.tick(['up']);
      events.push(...sim.events.drain().map((event) => event.type));
    }
    expect(events).toContain('engineSound');

    sim.state.target = { x: sim.state.player.x, y: sim.state.player.y };
    sim.tick([]);
    const pickup = sim.events.drain().map((event) => event.type);
    expect(pickup).toContain('checkpoint');
    expect(pickup).toContain('pickup');
  });

  it('observe() devuelve floats finitos y acotados', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 3030 });
    for (let i = 0; i < 12; i++) sim.tick([]);
    const observation = gta2dGame.observe?.(sim.state, 0) as Float32Array;
    expect(observation).toBeInstanceOf(Float32Array);
    expect(observation.length).toBe(11);
    expect([...observation].every((value) => Number.isFinite(value) && value >= -1.01 && value <= 1.01)).toBe(
      true,
    );
  });

  it('termina la partida al agotarse el tiempo con gameOver', () => {
    const sim = createGameSimulation(gta2dGame, { seed: 4040 });
    sim.state.time = 0.005;
    sim.tick([]);
    const events = sim.events.drain().map((event) => event.type);
    expect(sim.state.over).toBe(true);
    expect(events).toContain('gameOver');
  });
});
