import assert from 'node:assert/strict';
import test from 'node:test';
import WebSocket from 'ws';
import { DEFAULT_MAX_PAYLOAD, createRealtimeServer } from '../src/transport.js';

function waitFor(ws, predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('timeout esperando mensaje'));
    }, timeoutMs);
    const onMessage = (raw) => {
      const message = JSON.parse(String(raw));
      if (predicate(message)) {
        cleanup();
        resolve(message);
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
    };
    ws.on('message', onMessage);
  });
}

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function send(ws, message) {
  ws.send(JSON.stringify(message));
}

function close(ws) {
  return new Promise((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once('close', resolve);
    ws.close();
  });
}

test('relay real en puerto efímero: sala con 2 jugadores y 1 espectador', async (t) => {
  const server = createRealtimeServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve, reject) => {
    server.wss.once('listening', resolve);
    server.wss.once('error', reject);
  });
  t.after(async () => {
    await server.close();
  });

  const url = `ws://127.0.0.1:${server.wss.address().port}`;
  const a = await open(url);
  const b = await open(url);
  const spectator = await open(url);
  t.after(() => close(a));
  t.after(() => close(b));
  t.after(() => close(spectator));

  const welcomeA = waitFor(a, (m) => m.t === 'welcome');
  const welcomeB = waitFor(b, (m) => m.t === 'welcome');
  const welcomeS = waitFor(spectator, (m) => m.t === 'welcome');
  send(a, { v: 1, t: 'hello', name: 'A' });
  send(b, { v: 1, t: 'hello', name: 'B' });
  send(spectator, { v: 1, t: 'hello', name: 'S' });
  const [wa, wb, ws] = await Promise.all([welcomeA, welcomeB, welcomeS]);
  assert.equal(wa.v, 1);
  assert.notEqual(wa.id, wb.id);
  assert.notEqual(wb.id, ws.id);

  const roster = (m) => m.t === 'joined' && m.players.length === 2 && m.spectators.length === 1;
  const joinedA = waitFor(a, roster);
  const joinedB = waitFor(b, roster);
  const joinedS = waitFor(spectator, roster);
  send(a, { v: 1, t: 'join', code: 'abcd' });
  send(b, { v: 1, t: 'join', code: 'ABCD' });
  send(spectator, { v: 1, t: 'join', code: 'ABCD', role: 'spectator' });
  const [ja, jb, js] = await Promise.all([joinedA, joinedB, joinedS]);
  assert.equal(ja.code, 'ABCD');
  assert.equal(ja.seed, jb.seed);
  assert.equal(jb.seed, js.seed);
  assert.equal(ja.hostId, wa.id);
  assert.deepEqual(
    ja.players.map((p) => p.id),
    [wa.id, wb.id],
  );
  assert.deepEqual(
    js.spectators.map((p) => p.id),
    [ws.id],
  );

  const inputToB = waitFor(b, (m) => m.t === 'input');
  const inputToS = waitFor(spectator, (m) => m.t === 'input');
  send(a, { v: 1, t: 'input', tick: 2, actions: ['p1Up'] });
  assert.deepEqual(await inputToB, { v: 1, t: 'input', from: wa.id, tick: 2, actions: ['p1Up'] });
  assert.deepEqual(await inputToS, { v: 1, t: 'input', from: wa.id, tick: 2, actions: ['p1Up'] });

  const specError = waitFor(spectator, (m) => m.t === 'error');
  send(spectator, { v: 1, t: 'input', tick: 3, actions: ['up'] });
  assert.equal((await specError).code, 'spectator-read-only');

  const versionError = waitFor(a, (m) => m.t === 'error');
  send(a, { v: 2, t: 'input', tick: 3, actions: [] });
  assert.equal((await versionError).code, 'bad-version');
});

async function startServer(t, options = {}) {
  const server = createRealtimeServer({ host: '127.0.0.1', port: 0, ...options });
  await new Promise((resolve, reject) => {
    server.wss.once('listening', resolve);
    server.wss.once('error', reject);
  });
  t.after(async () => server.close());
  return { server, url: `ws://127.0.0.1:${server.wss.address().port}` };
}

async function newClient(t, url) {
  const ws = await open(url);
  t.after(() => close(ws));
  return ws;
}

async function handshake(ws, name, code, role) {
  const welcome = waitFor(ws, (m) => m.t === 'welcome');
  send(ws, { v: 1, t: 'hello', name });
  const info = await welcome;
  const joined = waitFor(ws, (m) => m.t === 'joined');
  send(ws, { v: 1, t: 'join', code, ...(role !== undefined ? { role } : {}) });
  await joined;
  return info;
}

test('socket rechaza mensajes malformados sin relaying ni cierre (R3)', async (t) => {
  const { url } = await startServer(t);
  const a = await newClient(t, url);
  const b = await newClient(t, url);
  await handshake(a, 'A', 'BAD1');
  await handshake(b, 'B', 'BAD1');

  const relayed = [];
  b.on('message', (raw) => relayed.push(JSON.parse(String(raw))));

  const cases = [
    ['{', 'bad-json'],
    [JSON.stringify({ v: 1, t: 'input', tick: 1 }), 'bad-actions'],
    [JSON.stringify({ v: 1, t: 'input', tick: 1, actions: ['up', 'up'] }), 'bad-actions'],
    [JSON.stringify({ v: 1, t: 'input', tick: -1, actions: ['up'] }), 'bad-tick'],
    [JSON.stringify({ v: 1, t: 'hash', tick: 1, value: 'mal hash!' }), 'bad-hash'],
    [JSON.stringify({ v: 1, t: 'hello', name: 'x'.repeat(25) }), 'bad-name'],
  ];
  for (const [raw, code] of cases) {
    const error = waitFor(a, (m) => m.t === 'error' && m.code === code);
    a.send(raw);
    assert.equal((await error).code, code);
  }

  const binary = waitFor(a, (m) => m.t === 'error' && m.code === 'binary-not-allowed');
  a.send(Buffer.from('{"v":1,"t":"left"}'));
  assert.equal((await binary).code, 'binary-not-allowed');

  assert.equal(relayed.filter((m) => m.t === 'input' || m.t === 'hash').length, 0);
  assert.equal(a.readyState, WebSocket.OPEN);
});

test('tick fuera de ventana y acciones vacías se rechazan (R3)', async (t) => {
  const { url } = await startServer(t);
  const a = await newClient(t, url);
  const b = await newClient(t, url);
  await handshake(a, 'A', 'TICK1');
  await handshake(b, 'B', 'TICK1');

  const future = waitFor(a, (m) => m.t === 'error' && m.code === 'bad-tick-window');
  send(a, { v: 1, t: 'input', tick: 500, actions: ['up'] });
  assert.equal((await future).code, 'bad-tick-window');

  const ok = waitFor(b, (m) => m.t === 'input');
  send(a, { v: 1, t: 'input', tick: 10, actions: ['up'] });
  assert.equal((await ok).tick, 10);

  // El hash se fecha en el tick corriente, no en el tick destino del input:
  // un hash atrasado se relayea y la sala decide si lo compara (A-03/#6).
  const pastHashRelay = waitFor(b, (m) => m.t === 'hash' && m.tick === 0);
  send(a, { v: 1, t: 'hash', tick: 0, value: '0:aaa' });
  assert.equal((await pastHashRelay).value, '0:aaa');

  const futureHash = waitFor(a, (m) => m.t === 'error' && m.code === 'bad-tick-window');
  send(a, { v: 1, t: 'hash', tick: 500, value: '500:aaa' });
  assert.equal((await futureHash).code, 'bad-tick-window');

  // Un tick sin acciones es válido y debe relayarse tal cual.
  const emptyRelay = waitFor(
    b,
    (m) => m.t === 'input' && m.tick === 11 && m.actions.length === 0,
  );
  send(a, { v: 1, t: 'input', tick: 11, actions: [] });
  assert.deepEqual((await emptyRelay).actions, []);
  assert.equal(b.readyState, WebSocket.OPEN);
});

test('delay 3: input en tick 3 y hash en el tick corriente 0 se relayan sin error', async (t) => {
  const { url } = await startServer(t);
  const a = await newClient(t, url);
  const b = await newClient(t, url);
  const idA = (await handshake(a, 'A', 'DELAY3')).id;
  await handshake(b, 'B', 'DELAY3');

  const errors = [];
  a.on('message', (raw) => {
    const message = JSON.parse(String(raw));
    if (message.t === 'error') errors.push(message.code);
  });
  const relayed = [];
  b.on('message', (raw) => relayed.push(JSON.parse(String(raw))));

  // `submitLocal(0)` con delay 3 publica el input en tick 3; el hash de ese
  // mismo tick de simulación se envía en 0. La ventana del relay no debe
  // descartar ninguno de los dos.
  const gotBoth = waitFor(
    b,
    (m) => m.t === 'hash' && m.tick === 0 && relayed.some((frame) => frame.t === 'input'),
  );
  send(a, { v: 1, t: 'input', tick: 3, actions: ['up'] });
  send(a, { v: 1, t: 'hash', tick: 0, value: '0:aaa' });
  await gotBoth;

  assert.deepEqual(errors, []);
  assert.deepEqual(relayed.find((m) => m.t === 'input'), {
    v: 1,
    t: 'input',
    from: idA,
    tick: 3,
    actions: ['up'],
  });
  assert.deepEqual(relayed.find((m) => m.t === 'hash'), {
    v: 1,
    t: 'hash',
    from: idA,
    tick: 0,
    value: '0:aaa',
  });
});

test('flood por encima del límite avisa una sola vez (R3)', async (t) => {
  // Límite bajo para que el test sea determinista (default: 1000/s, ráfaga 5000).
  const limit = 20;
  const { url } = await startServer(t, {
    messagesPerSecond: limit,
    burstLimit: limit,
  });
  const a = await newClient(t, url);
  const b = await newClient(t, url);
  await handshake(a, 'A', 'FLOOD');
  await handshake(b, 'B', 'FLOOD');

  let limited = 0;
  let relayed = 0;
  a.on('message', (raw) => {
    const message = JSON.parse(String(raw));
    if (message.t === 'error' && message.code === 'rate-limited') limited += 1;
  });
  b.on('message', (raw) => {
    if (JSON.parse(String(raw)).t === 'input') relayed += 1;
  });

  for (let i = 0; i < limit + 20; i += 1) {
    send(a, { v: 1, t: 'input', tick: i, actions: ['up'] });
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(limited, 1);
  assert.ok(relayed <= limit, `relayó ${relayed} mensajes`);
});

test('payload mayor que maxPayload cierra la conexión con 1009 (R3)', async (t) => {
  const { url } = await startServer(t);
  const ws = await newClient(t, url);
  const closed = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout esperando close')), 3000);
    ws.once('close', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  ws.send('x'.repeat(DEFAULT_MAX_PAYLOAD + 1));
  assert.equal(await closed, 1009);
});

test('heartbeat envía ping a los clientes (R6)', async (t) => {
  const { url } = await startServer(t, { heartbeatMs: 20 });
  const ws = await newClient(t, url);
  const ping = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('sin ping del servidor')), 2000);
    ws.once('ping', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  assert.equal(await ping, true);
});
