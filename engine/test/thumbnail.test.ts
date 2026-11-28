import { describe, expect, it } from 'vitest';
import { GAMES, viewportFor } from '../src/games/index.js';
import { flappyGame } from '../src/games/flappy/game.js';
import { pongGame } from '../src/games/pong/game.js';
import { computeLetterbox } from '../src/render/canvas2d.js';
import { captureThumbnail, type CanvasFactory, type CanvasLike } from '../src/render/thumbnail.js';

function factory(log: string[]): CanvasFactory {
  return (width: number, height: number): CanvasLike => {
    let data = '';
    const gradient = { addColorStop: (): void => undefined };
    const ctx = new Proxy(
      {
        fillStyle: '',
        font: '',
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
        measureText: () => ({ width: 10 }),
      } as Record<string, unknown>,
      {
        get(target, property: string) {
          if (property in target) return target[property];
          return (...args: unknown[]): void => {
            log.push(`${property}:${width}x${height}:${args.length}`);
          };
        },
        set(target, property: string, value) {
          target[property] = value;
          return true;
        },
      },
    );
    return {
      width,
      height,
      getContext: () => ctx as unknown as CanvasRenderingContext2D,
      toDataURL: () => {
        data += `|png:${width}x${height}`;
        return data;
      },
    };
  };
}

describe('capturas del HUB', () => {
  it('usa el render real del juego y es determinista', () => {
    const first: string[] = [];
    const second: string[] = [];
    const a = captureThumbnail(pongGame as never, { seed: 77, tick: 5, createCanvas: factory(first) });
    const b = captureThumbnail(pongGame as never, { seed: 77, tick: 5, createCanvas: factory(second) });
    expect(first).toEqual(second);
    expect(a).toBe(b);
    expect(first.some((entry) => entry.startsWith('drawImage:'))).toBe(true);
    expect(first.some((entry) => entry.startsWith('fillRect:'))).toBe(true);
  });

  it('los 32 juegos generan una captura no vacía en su propio viewport', () => {
    for (const game of GAMES) {
      const log: string[] = [];
      const url = captureThumbnail(game as never, {
        seed: 12345,
        tick: 3,
        viewport: viewportFor(game.id),
        createCanvas: factory(log),
      });
      expect(url.length, `${game.id} sin captura`).toBeGreaterThan(0);
    }
  });

  it('el viewport declarado define el lienzo fuente y la miniatura conserva la proporción', () => {
    const sizes: { width: number; height: number }[] = [];
    const draws: number[][] = [];
    const recording: CanvasFactory = (width, height): CanvasLike => {
      sizes.push({ width, height });
      const ctx = new Proxy(
        { fillStyle: '', font: '', measureText: () => ({ width: 10 }) } as Record<string, unknown>,
        {
          get(target, property: string) {
            if (property in target) return target[property];
            return (...args: unknown[]): void => {
              if (property === 'drawImage') draws.push(args.slice(1) as number[]);
            };
          },
          set(target, property: string, value) {
            target[property] = value;
            return true;
          },
        },
      );
      return {
        width,
        height,
        getContext: () => ctx as unknown as CanvasRenderingContext2D,
        toDataURL: () => `|png:${width}x${height}`,
      };
    };
    captureThumbnail(pongGame as never, {
      seed: 1,
      tick: 1,
      width: 240,
      height: 160,
      viewport: viewportFor('pong'),
      createCanvas: recording,
    });
    expect(sizes).toEqual([
      { width: 960, height: 600 },
      { width: 240, height: 160 },
    ]);
    const pongBox = computeLetterbox(240, 160, 960, 600);
    expect(draws).toEqual([[pongBox.css.x, pongBox.css.y, pongBox.css.width, pongBox.css.height]]);
    expect(draws[0]).toEqual([0, 5, 240, 150]); // letterbox vertical, sin estirar

    sizes.length = 0;
    draws.length = 0;
    captureThumbnail(flappyGame as never, {
      seed: 1,
      tick: 1,
      width: 240,
      height: 160,
      viewport: viewportFor('flappy'),
      createCanvas: recording,
    });
    expect(sizes).toEqual([
      { width: 480, height: 640 },
      { width: 240, height: 160 },
    ]);
    const box = computeLetterbox(240, 160, 480, 640);
    expect(draws).toEqual([[box.css.x, box.css.y, box.css.width, box.css.height]]);
    expect(draws[0]).toEqual([60, 0, 120, 160]); // letterbox lateral, sin estirar
  });

  it('sin DOM exige un factory explícito', () => {
    expect(() => captureThumbnail(pongGame as never, { seed: 1 })).toThrow(/createCanvas/);
  });
});
