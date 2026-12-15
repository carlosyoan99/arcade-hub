import { describe, expect, it } from 'vitest';
import { createRunConfig, runConfigDigest } from '../src/game/run-config.js';
import {
  appendFrame,
  createReplayDocument,
  pointerAt,
  seekReplay,
  verifyReplay,
} from '../src/tools/replay.js';

describe('replay versionado', () => {
  const base = () =>
    createReplayDocument({
      gameId: 'tetris',
      seed: 12345,
      frames: [['left', 'rotate'], [], ['rotate']],
      pointers: [{ x: 0.5, y: 0.25, active: true }],
    });

  it('normaliza frames, pointers y calcula checksum estable', () => {
    const replay = base();
    expect(replay.format).toBe('arcade-replay');
    expect(replay.version).toBe(1);
    expect(replay.frames[0]).toEqual(['left', 'rotate']);
    expect(replay.pointers[0]).toEqual({ x: 0.5, y: 0.25, active: true });
    expect(replay.pointers[1]).toBeNull();
    expect(replay.pointers).toHaveLength(replay.frames.length);
    expect(replay.checksum).toMatch(/^[0-9a-f]{8}-[0-9a-f]+$/);
    expect(createReplayDocument({ gameId: 'tetris', seed: 12345, frames: replay.frames }).checksum).not.toBe(
      replay.checksum,
    );
  });

  it('verifyReplay acepta la ida y vuelta por JSON y detecta manipulación', () => {
    const replay = base();
    expect(verifyReplay(replay)).toEqual({ ok: true });
    const parsed: unknown = JSON.parse(JSON.stringify(replay));
    expect(verifyReplay(parsed)).toEqual({ ok: true });

    const tampered = { ...replay, frames: [...replay.frames, ['hardDrop']] };
    expect(verifyReplay(tampered)).toEqual({ ok: false, reason: 'pointers debe tener un elemento por frame' });

    const badChecksum = { ...replay, checksum: 'deadbeef-1' };
    expect(verifyReplay(badChecksum)).toEqual({ ok: false, reason: 'checksum no coincide' });

    expect(verifyReplay({ ...replay, version: 99 })).toEqual({
      ok: false,
      reason: 'versión de replay no soportada: 99',
    });
    expect(verifyReplay(null)).toEqual({ ok: false, reason: 'el replay debe ser un objeto' });
  });

  it('appendFrame no muta y actualiza el checksum', () => {
    const replay = base();
    const extended = appendFrame(replay, ['hardDrop'], { x: 1, y: 2 });
    expect(replay.frames).toHaveLength(3);
    expect(extended.frames).toHaveLength(4);
    expect(extended.frames[3]).toEqual(['hardDrop']);
    expect(extended.pointers[3]).toEqual({ x: 1, y: 2, active: true });
    expect(extended.checksum).not.toBe(replay.checksum);
    expect(verifyReplay(extended)).toEqual({ ok: true });
  });

  it('seek es 1-based y fuera de rango devuelve cinta vacía', () => {
    const replay = base();
    expect(seekReplay(replay, 1)).toEqual(['left', 'rotate']);
    expect(seekReplay(replay, 2)).toEqual([]);
    expect(seekReplay(replay, 4)).toEqual([]);
    expect(pointerAt(replay, 1)).toEqual({ x: 0.5, y: 0.25, active: true });
    expect(pointerAt(replay, 2)).toBeNull();
    expect(() => seekReplay(replay, 0)).toThrow(RangeError);
  });

  it('registra la huella del ruleset de la run', () => {
    const arcade = runConfigDigest(createRunConfig({ mode: 'solo', ruleset: 'arcade' }));
    const campaign = runConfigDigest(
      createRunConfig({ mode: 'campaign', ruleset: 'tetris-campaign-v1', levelId: 'salon-03' }),
    );
    expect(arcade).not.toBe(campaign);
    const replay = createReplayDocument({
      gameId: 'tetris',
      seed: 1,
      rulesetDigest: campaign,
      frames: [['left']],
    });
    expect(replay.rulesetDigest).toBe(campaign);
    expect(verifyReplay(replay)).toEqual({ ok: true });
  });

  it('rechaza entradas inválidas', () => {
    expect(() => createReplayDocument({ gameId: '', seed: 1 })).toThrow(RangeError);
    expect(() => createReplayDocument({ gameId: 'pong', seed: 1.5 })).toThrow(RangeError);
    expect(() => createReplayDocument({ gameId: 'pong', seed: 1, tickRate: 0 })).toThrow(RangeError);
    expect(() =>
      createReplayDocument({ gameId: 'pong', seed: 1, frames: [['']] }),
    ).toThrow(TypeError);
  });
});
