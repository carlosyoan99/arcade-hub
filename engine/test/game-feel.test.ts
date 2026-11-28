import { describe, expect, it, vi } from 'vitest';
import { createClock } from '../src/core/clock.js';
import { createEvents } from '../src/core/events.js';
import { createPluginRegistry, createServiceRegistry, type EnginePlugin } from '../src/core/plugins.js';
import { createRNG } from '../src/core/rng.js';
import { createScheduler } from '../src/core/scheduler.js';
import { createSimulation } from '../src/core/simulation.js';
import { createActionState } from '../src/input/actions.js';
import { gameSimulationOptions } from '../src/game/adapter.js';
import { demoGame } from '../src/game/example.js';
import type { GameEvent } from '../src/core/types.js';
import { DEFAULT_AUDIO_MAPPING, createAudioManager } from '../src/audio/manager.js';
import { createSynth } from '../src/audio/synth.js';
import { eventFanoutPlugin } from '../src/render/event-fanout.js';
import {
  GAME_FEEL_PLUGIN_ID,
  GAME_FEEL_SERVICE,
  createGameFeel,
  gameFeelPlugin,
  type GameFeelPlugin,
  type GameFeelState,
} from '../src/render/game-feel.js';

function event(type: string, tick = 0, payload: unknown = null): GameEvent {
  return { type, payload, tick };
}

function stubContext() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    fillRect: vi.fn(),
    globalAlpha: 1,
    fillStyle: '#000',
  };
}

function asContext(stub: ReturnType<typeof stubContext>): CanvasRenderingContext2D {
  return stub as unknown as CanvasRenderingContext2D;
}

describe('game feel: trauma y shake', () => {
  it('el trauma decae y el shake crece con trauma² sin azar', () => {
    const feel = createGameFeel({ reducedMotion: false });
    expect(feel.feed([event('hit', 0, { x: 1, y: 2 })])).toBe(1);
    const initial = feel.trauma;
    expect(initial).toBeCloseTo(0.35, 10);
    expect(feel.shake.magnitude).toBeCloseTo(initial ** 2, 10);

    feel.frame(0, { ticks: 0 });
    expect(feel.trauma).toBeCloseTo(initial, 10);
    expect(feel.shake.x).toBe(0);
    expect(feel.shake.y).toBe(0);

    feel.frame(0.1, { ticks: 0 });
    expect(feel.trauma).toBeCloseTo(initial - 1.2 * 0.1, 10);
    const mid = feel.frame(1 / 60, { ticks: 0 });
    expect(feel.shake.magnitude).toBeCloseTo(feel.trauma ** 2, 10);
    expect(mid.trauma).toBe(feel.trauma);

    feel.frame(1, { ticks: 0 });
    expect(feel.trauma).toBe(0);
    expect(feel.shake.magnitude).toBe(0);
  });

  it('acumula trauma hasta 1 y el shake es suave (sin saltos aleatorios)', () => {
    const feel = createGameFeel({ reducedMotion: false });
    feel.feed(Array.from({ length: 10 }, (_, i) => event('hit', i)));
    expect(feel.trauma).toBe(1);
    const first = feel.frame(1 / 60, { ticks: 0 });
    const shakeA = feel.shake;
    const second = feel.frame(1 / 60, { ticks: 0 });
    const shakeB = feel.shake;
    expect(first.phase).toBeCloseTo(0.5, 10);
    expect(second.phase).toBeCloseTo(1, 10);
    expect(shakeB.x).not.toBe(shakeA.x);
    expect(Math.abs(shakeB.x)).toBeLessThanOrEqual(12);
  });
});

describe('game feel: hit-stop en ticks', () => {
  it('cuenta ticks de simulación sin pausar step() ni tocar el hash', () => {
    const inputsAt = (tick: number) => (tick % 7 === 0 ? ['primary' as const] : []);
    const options = (plugins: readonly EnginePlugin[]) =>
      gameSimulationOptions(demoGame, { seed: 12345, plugins });

    const base = createSimulation(options([eventFanoutPlugin()]));
    const withFeel = createSimulation(
      options([eventFanoutPlugin(), gameFeelPlugin({ reducedMotion: false })]),
    );
    for (let tick = 1; tick <= 120; tick++) {
      base.tick(inputsAt(tick));
      withFeel.tick(inputsAt(tick));
    }

    expect(withFeel.clock.tick).toBe(base.clock.tick);
    expect(withFeel.hash()).toBe(base.hash());
    const feel = withFeel.services.get<GameFeelPlugin['feel']>(GAME_FEEL_SERVICE);
    expect(feel.trauma).toBeGreaterThan(0);
    expect(feel.frozen).toBe(true);
    expect(feel.hitStopTicks).toBeLessThanOrEqual(12);
  });

  it('el contador baja un tick por frame y termina en reposo', () => {
    const feel = createGameFeel({ reducedMotion: false });
    feel.feed([event('explode', 0, { x: 1, y: 2 })]);
    expect(feel.hitStopTicks).toBe(5);
    expect(feel.frozen).toBe(true);
    feel.frame(1 / 60, { ticks: 1, tick: 1 });
    expect(feel.hitStopTicks).toBe(4);
    feel.frame(1 / 60, { tick: 2 });
    expect(feel.hitStopTicks).toBe(3);
    for (let i = 0; i < 3; i++) feel.frame(1 / 60, { ticks: 1 });
    expect(feel.hitStopTicks).toBe(0);
    expect(feel.frozen).toBe(false);
  });
});

describe('game feel: accesibilidad y render', () => {
  it('reduced motion atenúa shake, flash, squash y elimina el hit-stop', () => {
    const events = [event('hit', 0), event('explode', 1), event('boss', 2)];
    const normal = createGameFeel({ reducedMotion: false });
    const reduced = createGameFeel({ reducedMotion: true });
    normal.feed(events);
    reduced.feed(events);

    expect(reduced.shake.magnitude).toBeLessThan(normal.shake.magnitude);
    expect(reduced.flash).toBeLessThan(normal.flash);
    expect(reduced.squash.amount).toBeLessThan(normal.squash.amount);
    expect(normal.hitStopTicks).toBeGreaterThan(0);
    expect(reduced.hitStopTicks).toBe(0);
    expect(reduced.reducedMotion).toBe(true);
  });

  it('apply transforma el canvas y drawOverlay pinta el flash en coordenadas lógicas', () => {
    const feel = createGameFeel({ reducedMotion: false });
    feel.feed([event('boss', 0, { x: 40, y: 30 })]);
    feel.frame(1 / 60, { ticks: 0, width: 320, height: 180 });
    const stub = stubContext();
    const ctx = asContext(stub);

    feel.apply(ctx);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(stub.translate).toHaveBeenCalledWith(40, 30);
    expect(stub.translate).toHaveBeenCalledWith(-40, -30);
    const scale = stub.scale.mock.calls[0];
    expect(scale?.[0]).toBeGreaterThan(1);
    expect(scale?.[1]).toBeLessThan(1);
    ctx.restore(); // el llamador cierra el save() de apply()

    feel.drawOverlay(ctx);
    expect(stub.fillRect).toHaveBeenCalledWith(0, 0, 320, 180);
    expect(stub.globalAlpha).toBeGreaterThan(0);
    expect(stub.restore).toHaveBeenCalledTimes(2);

    feel.clear();
    expect(feel.snapshot().trauma).toBe(0);
    expect(feel.shake.magnitude).toBe(0);
  });
});

describe('game feel: plugin y determinismo', () => {
  it('el plugin provee el servicio, consume el fanout y soporta snapshot/restore', () => {
    const clock = createClock(1 / 60);
    const services = createServiceRegistry();
    const events = createEvents(() => clock.tick);
    const registry = createPluginRegistry(
      [eventFanoutPlugin(), gameFeelPlugin({ reducedMotion: false })],
      {
        clock,
        rng: createRNG(7),
        events,
        scheduler: createScheduler(clock),
        actions: createActionState(),
      },
      services,
    );
    expect(services.has(GAME_FEEL_SERVICE)).toBe(true);
    const plugin = registry.plugins.find(
      (item) => item.id === GAME_FEEL_PLUGIN_ID,
    ) as GameFeelPlugin | undefined;
    const feel = services.get<GameFeelPlugin['feel']>(GAME_FEEL_SERVICE);
    expect(plugin?.feel).toBe(feel);

    events.emit('explode', { x: 1, y: 2 });
    expect(() => registry.postStep()).not.toThrow();
    expect(events.peek()).toEqual([]);
    expect(feel.trauma).toBeGreaterThan(0);

    const snapshot = (plugin as GameFeelPlugin).snapshot();
    (plugin as GameFeelPlugin).restore(snapshot);
    expect((plugin as GameFeelPlugin).snapshot()).toEqual(snapshot);
    registry.dispose();
  });

  it('la misma secuencia de eventos y frames produce el mismo estado', () => {
    const sequence: readonly GameEvent[] = [
      event('hit', 0, { x: 10, y: 20 }),
      event('card', 1),
      event('turbo', 3, { x: 4, y: 5 }),
      event('boss', 6),
      event('dig', 9, { x: 1, y: 1 }),
      event('gameOver', 12),
    ];

    function run(): GameFeelState[] {
      const feel = createGameFeel({ reducedMotion: false, maxOffset: 12 });
      const states: GameFeelState[] = [];
      for (let tick = 0; tick < 20; tick++) {
        feel.feed(sequence.filter((item) => item.tick === tick));
        states.push(feel.frame(1 / 60, { tick, width: 320, height: 180 }));
      }
      return states;
    }

    expect(run()).toEqual(run());
  });

  it('snapshot/restore continúa el juicio idéntico', () => {
    const batch: readonly GameEvent[] = [
      event('hit', 0, { x: 2, y: 3 }),
      event('explode', 1),
      event('turbo', 2),
      event('boss', 3),
      event('card', 4),
      event('gameOver', 5),
    ];
    const reference = createGameFeel({ reducedMotion: false });
    const restored = createGameFeel({ reducedMotion: false });
    for (let tick = 0; tick < 12; tick++) {
      // En tick 7 el servicio restaurado arranca desde el estado del otro.
      if (tick === 7) restored.restore(reference.snapshot());
      for (const feel of [reference, restored]) {
        feel.feed([batch[tick] ?? event('dig', tick)]);
        feel.frame(1 / 60, { tick, width: 200, height: 100 });
      }
    }
    expect(restored.snapshot()).toEqual(reference.snapshot());
  });
});

describe('audio: eventos nuevos de juice', () => {
  it('DEFAULT_AUDIO_MAPPING mapea los eventos nuevos a presets existentes', () => {
    expect(DEFAULT_AUDIO_MAPPING.dig).toBe('click');
    expect(DEFAULT_AUDIO_MAPPING.card).toBe('coin');
    expect(DEFAULT_AUDIO_MAPPING.boss).toBe('explode');
    expect(DEFAULT_AUDIO_MAPPING.turbo).toBe('blip');
    expect(DEFAULT_AUDIO_MAPPING.crash).toBe('explode');
    expect(DEFAULT_AUDIO_MAPPING.win).toBe('win');
    expect(DEFAULT_AUDIO_MAPPING.deliver).toBe('coin');
  });

  it('el manager toca un sonido por cada evento nuevo', () => {
    const synth = createSynth({ context: null });
    const play = vi.spyOn(synth, 'play');
    const manager = createAudioManager({ synth });
    manager.consume(
      ['dig', 'card', 'boss', 'turbo', 'crash', 'win', 'deliver'].map((type, tick) =>
        event(type, tick),
      ),
    );
    expect(play.mock.calls.map((call) => call[0])).toEqual([
      'click',
      'coin',
      'explode',
      'blip',
      'explode',
      'win',
      'coin',
    ]);
    manager.close();
  });
});
