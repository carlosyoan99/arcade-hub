/**
 * Capa de sala: registro de salas por código, relay y detección de desync.
 * No conoce WebSocket: un cliente es cualquier { id, name, role, send(message) }.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  HASH_INTERVAL,
  MAX_PLAYERS_PER_ROOM,
  MAX_SPECTATORS_PER_ROOM,
  desyncMessage,
  errorMessage,
  joined,
  peerJoined,
  peerLeft,
  relayedHash,
  relayedInput,
} from './protocol.js';

export class Room {
  constructor(code, seed, options = {}) {
    this.code = code;
    this.seed = seed >>> 0;
    this.now = options.now ?? Date.now;
    this.lastActivity = this.now();
    /** @type {Map<string, {id:string,name:string,role:string,send:(m:object)=>void}>} */
    this.members = new Map();
    this.hostId = null;
    /**
     * Tick autoritativo de la sala (máximo relayado). Es la base que se envía
     * en `peer-joined` para que nadie derive el ingreso de su reloj local.
     */
    this.currentTick = 0;
    /** @type {Map<number, Map<string, string>>} */
    this.hashes = new Map();
    /** @type {Set<number>} */
    this.reported = new Set();
  }

  get players() {
    return [...this.members.values()].filter((client) => client.role === 'player');
  }

  get spectators() {
    return [...this.members.values()].filter((client) => client.role === 'spectator');
  }

  get empty() {
    return this.members.size === 0;
  }

  touch() {
    this.lastActivity = this.now();
  }

  broadcast(message, exceptId) {
    for (const [id, client] of this.members) {
      if (id !== exceptId) client.send(message);
    }
  }

  snapshotFor(id) {
    return joined({
      code: this.code,
      id,
      hostId: this.hostId,
      seed: this.seed,
      players: this.players,
      spectators: this.spectators,
    });
  }

  broadcastSnapshot() {
    for (const [id, client] of this.members) client.send(this.snapshotFor(id));
  }

  join(client, role) {
    if (this.members.has(client.id)) return { ok: false, error: 'already-in-room' };
    if (role === 'player' && this.players.length >= MAX_PLAYERS_PER_ROOM) {
      return { ok: false, error: 'room-full' };
    }
    if (role === 'spectator' && this.spectators.length >= MAX_SPECTATORS_PER_ROOM) {
      return { ok: false, error: 'spectators-full' };
    }
    this.touch();
    client.role = role;
    this.members.set(client.id, client);
    if (this.hostId === null && role === 'player') this.hostId = client.id;
    this.broadcast(peerJoined(client, this.currentTick), client.id);
    if (this.hostId === null) {
      // R1: todavía no hay host; no se puede emitir un `joined` válido.
      client.send(errorMessage('waiting-for-host', 'esperando a que se una un jugador'));
    } else {
      this.broadcastSnapshot();
    }
    return { ok: true, room: this };
  }

  leave(id) {
    if (!this.members.delete(id)) return false;
    this.touch();
    for (const byPlayer of this.hashes.values()) byPlayer.delete(id);
    if (this.hostId === id) {
      // R1: promover al siguiente jugador; si no queda ninguno, avisar y dejar
      // que RoomRegistry cierre la sala. Nunca se emite `hostId: null`.
      this.hostId = this.players[0]?.id ?? null;
    }
    this.broadcast(peerLeft(id));
    if (this.hostId === null && !this.empty) {
      this.broadcast(errorMessage('room-closed', 'no quedan jugadores en la sala'));
    } else if (!this.empty) {
      this.broadcastSnapshot();
    }
    return true;
  }

  /** Relaya input/hash a los demás miembros (jugadores y espectadores). */
  relay(client, message) {
    if (!this.members.has(client.id)) return { ok: false, error: 'not-in-room' };
    this.touch();
    if (client.role === 'spectator') {
      client.send(errorMessage('spectator-read-only', 'un espectador no envía inputs ni hashes'));
      return { ok: false, error: 'spectator-read-only' };
    }
    if (message.t === 'input' || message.t === 'hash') {
      this.currentTick = Math.max(this.currentTick, message.tick);
    }
    if (message.t === 'input') {
      this.broadcast(relayedInput(client.id, message.tick, message.actions), client.id);
      return { ok: true };
    }
    if (message.t === 'hash') {
      this.broadcast(relayedHash(client.id, message.tick, message.value), client.id);
      return { ok: true, desync: this.recordHash(client.id, message.tick, message.value) };
    }
    return { ok: false, error: 'not-relayable' };
  }

  recordHash(fromId, tick, value) {
    let byPlayer = this.hashes.get(tick);
    if (byPlayer === undefined) {
      byPlayer = new Map();
      this.hashes.set(tick, byPlayer);
    }
    byPlayer.set(fromId, value);
    for (const oldTick of this.hashes.keys()) {
      if (oldTick < tick - 2 * HASH_INTERVAL) this.hashes.delete(oldTick);
    }
    for (const oldTick of this.reported) {
      if (oldTick < tick - 2 * HASH_INTERVAL) this.reported.delete(oldTick);
    }
    return this.checkDesync(tick);
  }

  /** Compara hashes cada HASH_INTERVAL ticks; informa si dos jugadores difieren. */
  checkDesync(tick) {
    if (tick <= 0 || tick % HASH_INTERVAL !== 0 || this.reported.has(tick)) return undefined;
    const byPlayer = this.hashes.get(tick);
    if (byPlayer === undefined) return undefined;
    const entries = [...byPlayer.entries()]
      .filter(([id]) => this.members.get(id)?.role === 'player')
      .sort(([a], [b]) => a.localeCompare(b));
    if (new Set(entries.map(([, value]) => value)).size < 2) return undefined;
    const hashes = entries.map(([from, value]) => ({ from, value }));
    this.reported.add(tick);
    this.broadcast(desyncMessage(tick, hashes));
    return { tick, hashes };
  }
}

export class RoomRegistry {
  constructor(options = {}) {
    this.rooms = new Map();
    this.seedFactory = options.seedFactory ?? (() => randomBytes(4).readUInt32BE(0));
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? 5 * 60 * 1000;
  }

  get size() {
    return this.rooms.size;
  }

  get(code) {
    return this.rooms.get(code);
  }

  join(code, client, role) {
    let room = this.rooms.get(code);
    if (room === undefined) {
      room = new Room(code, this.seedFactory(), { now: this.now });
      this.rooms.set(code, room);
    }
    const result = room.join(client, role);
    if (!result.ok && room.empty) this.rooms.delete(code);
    return result;
  }

  leave(client) {
    const room = client?.room;
    if (room === undefined) return false;
    client.room = undefined;
    const left = room.leave(client.id);
    // R1: sin jugadores no puede existir un host válido: se cierra la sala y se
    // desvincula a los espectadores para que puedan hacer join de otra.
    if (room.empty || room.players.length === 0) {
      for (const member of room.members.values()) member.room = undefined;
      this.rooms.delete(room.code);
    }
    return left;
  }

  /** R6: cierra salas sin actividad durante ttlMs. Devuelve cuántas se cerraron. */
  prune(now = this.now()) {
    let removed = 0;
    for (const [code, room] of this.rooms) {
      if (now - room.lastActivity < this.ttlMs) continue;
      const error = errorMessage('room-timeout', 'sala cerrada por inactividad');
      for (const member of room.members.values()) {
        member.room = undefined;
        member.send(error);
      }
      room.members.clear();
      this.rooms.delete(code);
      removed += 1;
    }
    return removed;
  }

  relay(client, message) {
    if (client?.room === undefined) return { ok: false, error: 'not-in-room' };
    return client.room.relay(client, message);
  }

  closeAll() {
    for (const room of this.rooms.values()) {
      for (const member of room.members.values()) member.room = undefined;
      room.members.clear();
    }
    this.rooms.clear();
  }
}

export function generateCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[randomInt(alphabet.length)];
  return code;
}
