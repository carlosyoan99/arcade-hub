import { describe, expect, it } from 'vitest';
import type { InputFrame } from '../src/input/virtual.js';
import type {
  ErrorMessage,
  JoinedMessage,
  PlayerInfo,
  ServerMessage,
} from '../src/net/protocol.js';
import {
  createRoomClient,
  type NetSocket,
  type NetSocketEvent,
  type RoomClient,
} from '../src/net/room-client.js';
import type { DesyncReport } from '../src/net/lockstep.js';

class MockSocket implements NetSocket {
  readonly sent: string[] = [];
  closed = false;
  readyState = 1;
  private readonly listeners = new Map<NetSocketEvent, Set<(event: { data?: unknown }) => void>>();

  send(data: string): void {
    if (this.closed || this.readyState !== 1) throw new Error('socket cerrado');
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  addEventListener(type: NetSocketEvent, listener: (event: { data?: unknown }) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: NetSocketEvent, listener: (event: { data?: unknown }) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: NetSocketEvent, data?: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ data });
  }
  deliver(message: ServerMessage): void {
    this.emit('message', message);
  }
  messages(): Record<string, unknown>[] {
    return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>);
  }
}

/** Socket estilo Node (`on`/`off`) para cubrir la otra rama de registro. */
class NodeLikeSocket implements NetSocket {
  readonly sent: string[] = [];
  closed = false;
  readyState = 1;
  private readonly listeners = new Map<NetSocketEvent, Set<(...args: unknown[]) => void>>();

  send(data: string): void {
    if (this.closed || this.readyState !== 1) throw new Error('socket cerrado');
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  on(event: NetSocketEvent, listener: (...args: unknown[]) => void): void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
  }
  off(event: NetSocketEvent, listener: (...args: unknown[]) => void): void {
    this.listeners.get(event)?.delete(listener);
  }
  emit(event: NetSocketEvent, data?: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) listener(data);
  }
}

interface Peer {
  readonly socket: MockSocket;
  readonly client: RoomClient;
  readonly errors: ErrorMessage[];
  readonly desyncs: DesyncReport[];
  readonly joinedEvents: JoinedMessage[];
}

const P1: PlayerInfo = { id: 'p1', name: 'A', role: 'player' };
const P2: PlayerInfo = { id: 'p2', name: 'B', role: 'player' };
const SPEC: PlayerInfo = { id: 's1', name: 'S', role: 'spectator' };

function makePeer(id: string, role: 'player' | 'spectator' = 'player'): Peer {
  const socket = new MockSocket();
  const errors: ErrorMessage[] = [];
  const desyncs: DesyncReport[] = [];
  const joinedEvents: JoinedMessage[] = [];
  const client = createRoomClient({
    socket,
    name: id,
    code: 'abcd',
    ...(role === 'spectator' ? { role } : {}),
    hashInterval: 10,
    onError: (error) => errors.push(error),
    onDesync: (report) => desyncs.push(report),
    onJoined: (message) => joinedEvents.push(message),
  });
  return { socket, client, errors, desyncs, joinedEvents };
}

function joinedMessage(id: string): JoinedMessage {
  return {
    v: 1,
    t: 'joined',
    code: 'ABCD',
    id,
    hostId: 'p1',
    seed: 12345,
    players: [P1, P2],
    spectators: [SPEC],
  };
}

function connect(peer: Peer, id: string): void {
  peer.client.hello();
  peer.socket.deliver({ v: 1, t: 'welcome', id });
  peer.socket.deliver(joinedMessage(id));
  expect(peer.client.state).toBe('joined');
}

describe('net/room-client — sala con 2 jugadores y espectador', () => {
  it('handshake automático y roster compartido', () => {
    const a = makePeer('p1');
    connect(a, 'p1');
    expect(a.socket.messages()[0]).toEqual({ v: 1, t: 'hello', name: 'p1' });
    expect(a.socket.messages()[1]).toEqual({ v: 1, t: 'join', code: 'ABCD' });
    expect(a.joinedEvents).toHaveLength(1);
    expect(a.joinedEvents[0]?.seed).toBe(12345);
    expect(a.client.id).toBe('p1');
    expect(a.client.joined?.players.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(a.client.joined?.spectators.map((p) => p.id)).toEqual(['s1']);
    expect(a.client.lockstep?.players()).toEqual(['p1', 'p2']);
  });

  it('los dos jugadores aportan inputs y el espectador solo observa la cinta', () => {
    const a = makePeer('p1');
    const b = makePeer('p2');
    const spec = makePeer('s1', 'spectator');
    connect(a, 'p1');
    connect(b, 'p2');
    connect(spec, 's1');

    expect(a.client.submitInput(0, ['p1Up'])).toBe(2);
    expect(b.client.submitInput(0, ['p2Down'])).toBe(2);
    const fromA = a.socket.messages().at(-1);
    const fromB = b.socket.messages().at(-1);
    expect(fromA).toEqual({ v: 1, t: 'input', tick: 2, actions: ['p1Up'] });
    expect(fromB).toEqual({ v: 1, t: 'input', tick: 2, actions: ['p2Down'] });

    const relayedA: ServerMessage = { v: 1, t: 'input', from: 'p1', tick: 2, actions: ['p1Up'] };
    const relayedB: ServerMessage = { v: 1, t: 'input', from: 'p2', tick: 2, actions: ['p2Down'] };
    for (const peer of [b, spec]) peer.socket.deliver(relayedA);
    for (const peer of [a, spec]) peer.socket.deliver(relayedB);

    const tape = (frame: InputFrame | undefined): InputFrame => frame ?? [];
    expect(tape(b.client.lockstep?.advance(2))).toEqual(['p1Up', 'p2Down']);
    expect(tape(a.client.lockstep?.advance(2))).toEqual(['p1Up', 'p2Down']);
    expect(tape(spec.client.lockstep?.advance(2))).toEqual(['p1Up', 'p2Down']);

    const sentBefore = spec.socket.sent.length;
    expect(spec.client.submitInput(0, ['p1Up'])).toBeUndefined();
    expect(spec.socket.sent).toHaveLength(sentBefore);
  });

  it('intercambio de hashes detecta desync en ambos jugadores', () => {
    const a = makePeer('p1');
    const b = makePeer('p2');
    connect(a, 'p1');
    connect(b, 'p2');

    a.client.recordHash(10, '10:1:aaa');
    b.socket.deliver({ v: 1, t: 'hash', from: 'p1', tick: 10, value: '10:1:aaa' });
    b.client.recordHash(10, '10:1:bbb');
    expect(b.desyncs).toHaveLength(1);
    expect(b.desyncs[0]?.hashes).toEqual([
      { from: 'p1', value: '10:1:aaa' },
      { from: 'p2', value: '10:1:bbb' },
    ]);

    a.socket.deliver({ v: 1, t: 'hash', from: 'p2', tick: 10, value: '10:1:bbb' });
    expect(a.desyncs).toHaveLength(1);
    expect(a.desyncs[0]?.tick).toBe(10);
    expect(a.socket.messages().at(-1)).toEqual({ v: 1, t: 'hash', tick: 10, value: '10:1:aaa' });
  });

  it('un mensaje malformado se reporta y no cambia el estado', () => {
    const a = makePeer('p1');
    expect(a.client.handleMessage({ v: 2, t: 'welcome', id: 'p1' })).toBeUndefined();
    expect(a.errors[0]?.code).toBe('bad-version');
    expect(a.client.state).toBe('idle');
    expect(a.client.id).toBeUndefined();

    connect(a, 'p1');
    a.socket.deliver({ v: 1, t: 'peer-left', id: 'p2' });
    expect(a.client.joined?.players.map((p) => p.id)).toEqual(['p1']);
    a.client.leave();
    expect(a.socket.messages().at(-1)).toEqual({ v: 1, t: 'left' });
    expect(a.socket.closed).toBe(true);
    expect(a.client.state).toBe('closed');
  });

  it('cierre remoto: state closed, listeners desacoplados y sin envíos posteriores', () => {
    const a = makePeer('p1');
    connect(a, 'p1');
    const before = a.socket.sent.length;

    a.socket.emit('close');

    expect(a.client.state).toBe('closed');
    expect(a.client.lockstep).toBeUndefined();
    expect(a.client.joined).toBeUndefined();
    expect(a.client.submitInput(0, ['p1Up'])).toBeUndefined();
    expect(a.client.recordHash(10, '10:1:aaa')).toBeUndefined();
    expect(a.socket.sent).toHaveLength(before);
    // El listener de 'message' ya no está: un frame tardío no reactiva el cliente.
    a.socket.deliver({ v: 1, t: 'peer-left', id: 'p2' });
    expect(a.client.handleMessage({ v: 1, t: 'welcome', id: 'p1' })).toBeUndefined();
    expect(a.client.state).toBe('closed');
  });

  it('un callback que lanza no rompe el socket ni el enrutado (R2)', () => {
    const socket = new MockSocket();
    const boom = (): never => {
      throw new Error('UI defectuosa');
    };
    const client = createRoomClient({
      socket,
      name: 'p1',
      code: 'abcd',
      onJoined: boom,
      onPeerJoined: boom,
      onPeerLeft: boom,
      onDesync: boom,
      onError: boom,
    });

    expect(() => {
      client.hello();
      socket.deliver({ v: 1, t: 'welcome', id: 'p1' });
      socket.deliver(joinedMessage('p1'));
      socket.deliver({ v: 1, t: 'peer-joined', player: P2, tick: 0 });
      socket.deliver({ v: 1, t: 'peer-left', id: 'p2' });
      socket.deliver({ v: 1, t: 'desync', tick: 10, hashes: [{ from: 'p1', value: 'a' }] });
    }).not.toThrow();

    expect(client.state).toBe('joined');
    expect(client.submitInput(0, ['p1Up'])).toBe(2);
    expect(socket.messages().some((message) => message.t === 'input')).toBe(true);

    socket.deliver({ v: 1, t: 'error', code: 'room-closed', message: 'cerrada' });
    expect(client.state).toBe('closed');
  });

  it('socket estilo Node: close/error también desacoplan y cierran el cliente', () => {
    const socket = new NodeLikeSocket();
    const client = createRoomClient({ socket, name: 'p1', code: 'abcd' });
    client.hello();
    socket.emit('message', { v: 1, t: 'welcome', id: 'p1' });
    socket.emit('message', joinedMessage('p1'));
    expect(client.state).toBe('joined');

    socket.emit('error', new Error('TCP roto'));
    expect(client.state).toBe('closed');
    socket.emit('message', { v: 1, t: 'peer-left', id: 'p2' });
    expect(client.joined).toBeUndefined();
  });

  it('peer-joined con tick alinea la base y fecha el ingreso con ese tick', () => {
    const peerTicks: number[] = [];
    const socket = new MockSocket();
    const client = createRoomClient({
      socket,
      name: 'p2',
      code: 'abcd',
      hashInterval: 10,
      onPeerJoined: (_player, tick) => peerTicks.push(tick),
    });
    socket.deliver({ v: 1, t: 'welcome', id: 'p2' });
    socket.deliver(joinedMessage('p2'));

    // El tick 12 del ingreso viene del servidor, no del reloj local de p2.
    client.submitInput(0, []);
    socket.deliver({ v: 1, t: 'peer-joined', player: { id: 'p3', name: 'C', role: 'player' }, tick: 12 });
    expect(peerTicks).toEqual([12]);
    expect(() => client.lockstep?.advance(10)).toThrow(RangeError);
    // El nuevo jugador cuenta desde 12 en todos los clientes, no desde
    // `lastAdvanced + 1` de cada uno.
    client.submitInput(11, []);
    expect(socket.messages().at(-1)).toEqual({ v: 1, t: 'input', tick: 13, actions: [] });
  });

  it('delay 3: hashes en el tick corriente se comparan sin ventana estrecha', () => {
    const socket = new MockSocket();
    const desyncs: DesyncReport[] = [];
    const client = createRoomClient({
      socket,
      name: 'p1',
      code: 'abcd',
      delay: 3,
      hashInterval: 10,
      onDesync: (report) => desyncs.push(report),
    });
    socket.deliver({ v: 1, t: 'welcome', id: 'p1' });
    socket.deliver(joinedMessage('p1'));

    expect(client.submitInput(0, ['p1Up'])).toBe(3);
    client.recordHash(30, '30:aaa');
    socket.deliver({ v: 1, t: 'hash', from: 'p2', tick: 30, value: '30:bbb' });
    expect(desyncs).toHaveLength(1);
    expect(desyncs[0]?.tick).toBe(30);
  });

  it('reset limpia la cinta conservando el roster (R5/R6)', () => {
    const a = makePeer('p1');
    connect(a, 'p1');
    const lockstep = a.client.lockstep;
    expect(lockstep?.players()).toEqual(['p1', 'p2']);

    a.client.submitInput(0, ['p1Up']);
    a.socket.deliver({ v: 1, t: 'input', from: 'p2', tick: 2, actions: [] });
    expect(lockstep?.hasFrame(2)).toBe(true);

    a.client.reset();
    expect(lockstep?.hasFrame(2)).toBe(false);
    expect(lockstep?.players()).toEqual(['p1', 'p2']);
    expect(a.client.state).toBe('joined');
  });
});
