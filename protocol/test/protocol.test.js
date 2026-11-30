import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HASH_INTERVAL,
  MAX_ACTIONS_PER_INPUT,
  MAX_PLAYERS_PER_ROOM,
  MAX_SPECTATORS_PER_ROOM,
  NET_VERSION,
  ProtocolError,
  desyncMessage,
  encode,
  joined,
  parseClientMessage,
  parseClientText,
  parseServerMessage,
  parseServerText,
  peerJoined,
  welcome,
} from '../index.js';

test('el paquete compartido expone el contrato v1 completo', () => {
  assert.equal(NET_VERSION, 1);
  assert.equal(HASH_INTERVAL, 30);
  assert.equal(MAX_PLAYERS_PER_ROOM, 4);
  assert.equal(MAX_SPECTATORS_PER_ROOM, 8);
  assert.equal(MAX_ACTIONS_PER_INPUT, 16);
  assert.equal(parseClientMessage({ v: 1, t: 'left' }).t, 'left');
  assert.deepEqual(parseServerMessage(welcome('host-1')), welcome('host-1'));
  assert.equal(parseServerText(encode(desyncMessage(30, []))).t, 'desync');
});

test('peer-joined lleva el tick de la sala y lo valida en la frontera', () => {
  const player = { id: 'p3', name: 'C', role: 'player' };
  const message = peerJoined(player, 12);
  assert.deepEqual(message, { v: 1, t: 'peer-joined', player, tick: 12 });
  assert.deepEqual(parseServerMessage(JSON.parse(encode(message))), message);
  assert.throws(
    () => peerJoined(player, -1),
    (error) => error instanceof ProtocolError && error.code === 'bad-tick',
  );
  for (const bad of [
    { ...message, tick: undefined },
    { ...message, tick: 1.5 },
    { ...message, tick: '7' },
  ]) {
    assert.throws(
      () => parseServerMessage(bad),
      (error) => error instanceof ProtocolError && error.code === 'bad-tick',
    );
  }
});

test('la validación compartida rechaza envelopes rotos y versión incorrecta', () => {
  assert.throws(
    () => parseClientMessage({ v: 2, t: 'hello', name: 'Ada' }),
    (error) => error instanceof ProtocolError && error.code === 'bad-version',
  );
  assert.throws(
    () => parseServerMessage({ v: 1, t: 'nope' }),
    (error) => error instanceof ProtocolError && error.code === 'unknown-type',
  );
  assert.throws(
    () => parseClientText('{'),
    (error) => error.code === 'bad-json',
  );
  // Invariante R1: el constructor no debe emitir un snapshot con host nulo.
  assert.throws(
    () =>
      joined({
        code: 'ABCD',
        id: 's1',
        hostId: null,
        seed: 1,
        players: [],
        spectators: [],
      }),
    (error) => error instanceof ProtocolError && error.code === 'bad-id',
  );
});
