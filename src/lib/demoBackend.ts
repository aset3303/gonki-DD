import type { Backend, HostUser, Player, Room, RoomHandlers, ShakeResult, Slot } from './types';

/**
 * ДЕМО-РЕЖИМ (без Supabase).
 * Повторяет логику SQL-функций из supabase/migrations, но хранит данные
 * в localStorage одного браузера, а «реалтайм» делает через BroadcastChannel.
 * Каждая вкладка /join/… — отдельный гость (id хранится в sessionStorage,
 * поэтому обновление страницы восстанавливает того же гостя).
 * Подходит только для проверки на одном компьютере.
 */

const DB_KEY = 'santa-demo-db';
const HOST_KEY = 'santa-demo-host';
const GUEST_KEY = 'santa-demo-guest';
const COUNTDOWN_MS = 3500;
const RACE_MS = 20000;
const MAX_RATE = 12; // % в секунду

interface DemoRoom extends Room {
  guest_counter: number;
  queue_counter: number;
}
interface Db {
  rooms: DemoRoom[];
  players: Player[];
}

type Msg =
  | { t: 'room'; room: Room }
  | { t: 'player'; player: Player }
  | { t: 'player_deleted'; id: string };

const uuid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });

const iso = (ms: number) => new Date(ms).toISOString();
const wait = () => new Promise((r) => setTimeout(r, 40));

function load(): Db {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) return JSON.parse(raw) as Db;
  } catch {
    /* ignore */
  }
  return { rooms: [], players: [] };
}
function save(db: Db) {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

const publicRoom = (r: DemoRoom): Room => {
  const { guest_counter: _g, queue_counter: _q, ...rest } = r;
  void _g;
  void _q;
  return rest;
};

const bc: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('santa-demo') : null;
const local = new Set<(m: Msg) => void>();
bc?.addEventListener('message', (e) => local.forEach((f) => f(e.data as Msg)));
function emit(m: Msg) {
  bc?.postMessage(m);
  local.forEach((f) => f(m));
}

export function createDemoBackend(role: 'host' | 'guest'): Backend {
  const hostListeners = new Set<(u: HostUser | null) => void>();

  const getHost = (): HostUser | null => {
    try {
      const raw = localStorage.getItem(HOST_KEY);
      return raw ? (JSON.parse(raw) as HostUser) : null;
    } catch {
      return null;
    }
  };
  const me = (): string | null => (role === 'host' ? getHost()?.id ?? null : sessionStorage.getItem(GUEST_KEY));

  function mustMe(): string {
    const id = me();
    if (!id) throw new Error('NOT_AUTHENTICATED');
    return id;
  }

  function hostRoom(db: Db, roomId: string): DemoRoom {
    const uid = mustMe();
    const r = db.rooms.find((x) => x.id === roomId);
    if (!r) throw new Error('ROOM_NOT_FOUND');
    if (r.host_id !== uid) throw new Error('NOT_HOST');
    return r;
  }

  const roomPlayers = (db: Db, roomId: string) =>
    db.players.filter((p) => p.room_id === roomId).sort((a, b) => a.queue_pos - b.queue_pos);

  function fillSlots(db: Db, roomId: string, changed: Set<Player>) {
    for (const slot of ['blue', 'red'] as Slot[]) {
      const ps = roomPlayers(db, roomId);
      if (!ps.some((p) => p.slot === slot)) {
        const next = ps.find((p) => p.slot === null);
        if (!next) break;
        next.slot = slot;
        next.distance = 0;
        changed.add(next);
      }
    }
  }

  function finish(_db: Db, room: DemoRoom, reason: Room['finish_reason'], winner: Player | null, changed: Set<Player>) {
    if (room.phase !== 'racing') return;
    room.phase = 'finished';
    room.finish_reason = reason;
    room.winner_player_id = winner?.id ?? null;
    room.finished_at = iso(Date.now());
    if (winner) {
      winner.wins += 1;
      changed.add(winner);
    }
  }

  function finishByTime(db: Db, room: DemoRoom, changed: Set<Player>) {
    const ps = roomPlayers(db, room.id);
    const b = ps.find((p) => p.slot === 'blue');
    const r = ps.find((p) => p.slot === 'red');
    if (!b || !r) finish(db, room, 'stopped', null, changed);
    else if (Math.abs(b.distance - r.distance) < 0.05) finish(db, room, 'draw', null, changed);
    else finish(db, room, 'time', b.distance > r.distance ? b : r, changed);
  }

  function commit(db: Db, room: DemoRoom | null, changed: Iterable<Player>) {
    save(db);
    for (const p of changed) emit({ t: 'player', player: { ...p } });
    if (room) emit({ t: 'room', room: publicRoom(room) });
  }

  return {
    mode: 'demo',

    async ensureHost() {
      let u = getHost();
      if (!u) {
        u = { id: uuid(), email: null };
        localStorage.setItem(HOST_KEY, JSON.stringify(u));
      }
      return u;
    },
    async getHostUser() {
      return getHost();
    },
    onHostAuthChange(cb) {
      hostListeners.add(cb);
      return () => hostListeners.delete(cb);
    },
    async hostSignIn(email) {
      await wait();
      const u: HostUser = getHost() ?? { id: uuid(), email };
      u.email = email;
      localStorage.setItem(HOST_KEY, JSON.stringify(u));
      hostListeners.forEach((f) => f(u));
    },
    async hostSignUp(email, password) {
      await this.hostSignIn(email, password);
      return { needsConfirm: false };
    },
    async hostSignOut() {
      localStorage.removeItem(HOST_KEY);
      hostListeners.forEach((f) => f(null));
    },
    async createRoom() {
      await wait();
      const uid = mustMe();
      const db = load();
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code = '';
      do {
        code = Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
      } while (db.rooms.some((r) => r.code === code));
      const room: DemoRoom = {
        id: uuid(),
        code,
        host_id: uid,
        phase: 'lobby',
        race_no: 0,
        started_at: null,
        ends_at: null,
        finished_at: null,
        winner_player_id: null,
        finish_reason: null,
        created_at: iso(Date.now()),
        guest_counter: 0,
        queue_counter: 0,
      };
      db.rooms.push(room);
      save(db);
      return publicRoom(room);
    },
    async listMyRooms() {
      const uid = me();
      return load()
        .rooms.filter((r) => r.host_id === uid && r.phase !== 'closed')
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 10)
        .map(publicRoom);
    },
    async getHostRoomByCode(code) {
      const uid = me();
      const r = load().rooms.find((x) => x.code === code.toUpperCase() && x.host_id === uid);
      return r ? publicRoom(r) : null;
    },
    async startRace(roomId) {
      await wait();
      const db = load();
      const room = hostRoom(db, roomId);
      if (room.phase !== 'lobby' && room.phase !== 'finished') throw new Error('BAD_PHASE');
      const changed = new Set<Player>();
      fillSlots(db, roomId, changed);
      const ps = roomPlayers(db, roomId);
      if (ps.filter((p) => p.slot).length < 2) {
        commit(db, room, changed);
        throw new Error('NEED_TWO_PLAYERS');
      }
      ps.forEach((p) => {
        p.distance = 0;
        p.last_seq = 0;
        changed.add(p);
      });
      const now = Date.now();
      room.phase = 'racing';
      room.race_no += 1;
      room.started_at = iso(now + COUNTDOWN_MS);
      room.ends_at = iso(now + COUNTDOWN_MS + RACE_MS);
      room.finished_at = null;
      room.winner_player_id = null;
      room.finish_reason = null;
      commit(db, room, changed);
    },
    async stopRace(roomId) {
      const db = load();
      const room = hostRoom(db, roomId);
      const changed = new Set<Player>();
      finish(db, room, 'stopped', null, changed);
      commit(db, room, changed);
    },
    async nextPair(roomId) {
      await wait();
      const db = load();
      const room = hostRoom(db, roomId);
      if (room.phase !== 'lobby' && room.phase !== 'finished') throw new Error('BAD_PHASE');
      const changed = new Set<Player>();
      const q = room.queue_counter;
      for (const p of roomPlayers(db, roomId)) {
        if (p.slot === 'blue' || p.slot === 'red') {
          p.queue_pos = q + (p.slot === 'blue' ? 1 : 2);
          p.slot = null;
          p.distance = 0;
          changed.add(p);
        }
      }
      room.queue_counter = q + 2;
      room.phase = 'lobby';
      room.winner_player_id = null;
      room.finish_reason = null;
      room.started_at = null;
      room.ends_at = null;
      room.finished_at = null;
      fillSlots(db, roomId, changed);
      commit(db, room, changed);
    },
    async closeRoom(roomId) {
      const db = load();
      const room = hostRoom(db, roomId);
      room.phase = 'closed';
      room.finished_at = room.finished_at ?? iso(Date.now());
      commit(db, room, []);
    },
    async removePlayer(playerId) {
      const db = load();
      const p = db.players.find((x) => x.id === playerId);
      if (!p) return;
      const room = hostRoom(db, p.room_id);
      if (room.phase === 'racing' && p.slot) throw new Error('RACE_IN_PROGRESS');
      db.players = db.players.filter((x) => x.id !== playerId);
      const changed = new Set<Player>();
      if (room.phase !== 'racing') fillSlots(db, room.id, changed);
      save(db);
      emit({ t: 'player_deleted', id: playerId });
      changed.forEach((c) => emit({ t: 'player', player: { ...c } }));
    },

    async ensureGuest() {
      let id = sessionStorage.getItem(GUEST_KEY);
      if (!id) {
        id = uuid();
        sessionStorage.setItem(GUEST_KEY, id);
      }
      return id;
    },
    async peekRoom(code) {
      await wait();
      const uid = mustMe();
      const db = load();
      const r = db.rooms.find((x) => x.code === code.trim().toUpperCase());
      if (!r) return { status: 'not_found' };
      const p = db.players.find((x) => x.room_id === r.id && x.user_id === uid);
      return {
        status: r.phase === 'closed' ? 'closed' : 'open',
        room_id: r.id,
        phase: r.phase,
        is_host: r.host_id === uid,
        player_id: p?.id ?? null,
      };
    },
    async joinRoom(code, name) {
      await wait();
      const uid = mustMe();
      const db = load();
      const room = db.rooms.find((x) => x.code === code.trim().toUpperCase());
      if (!room) throw new Error('ROOM_NOT_FOUND');
      if (room.phase === 'closed') throw new Error('ROOM_CLOSED');
      if (room.host_id === uid) throw new Error('HOST_CANNOT_JOIN');
      const clean = (name ?? '').trim().replace(/\s+/g, ' ').slice(0, 24) || null;
      const existing = db.players.find((x) => x.room_id === room.id && x.user_id === uid);
      if (existing) {
        if (clean && clean !== existing.name) {
          existing.name = clean;
          commit(db, null, [existing]);
        }
        return { ...existing };
      }
      room.guest_counter += 1;
      room.queue_counter += 1;
      const p: Player = {
        id: uuid(),
        room_id: room.id,
        user_id: uid,
        name: clean ?? `Гость ${room.guest_counter}`,
        slot: null,
        queue_pos: room.queue_counter,
        distance: 0,
        last_seq: 0,
        wins: 0,
        joined_at: iso(Date.now()),
      };
      db.players.push(p);
      const changed = new Set<Player>([p]);
      if (room.phase !== 'racing') fillSlots(db, room.id, changed);
      commit(db, null, changed);
      return { ...p };
    },
    async submitShake(roomId, raceNo, seq, amount): Promise<ShakeResult> {
      const uid = mustMe();
      const db = load();
      const room = db.rooms.find((x) => x.id === roomId);
      if (!room) throw new Error('ROOM_NOT_FOUND');
      const p = db.players.find((x) => x.room_id === roomId && x.user_id === uid);
      if (!p) throw new Error('NOT_A_MEMBER');
      if (!p.slot) return { accepted: false, reason: 'spectator' };
      if (room.phase !== 'racing' || room.race_no !== raceNo)
        return { accepted: false, reason: 'not_racing', distance: p.distance };
      const now = Date.now();
      const start = Date.parse(room.started_at!);
      if (now < start) return { accepted: false, reason: 'countdown', distance: p.distance };
      if (now >= Date.parse(room.ends_at!)) {
        const changed = new Set<Player>();
        finishByTime(db, room, changed);
        commit(db, room, changed);
        return { accepted: false, reason: 'time_up', distance: p.distance };
      }
      if (seq <= p.last_seq) return { accepted: true, duplicate: true, distance: p.distance, seq: p.last_seq };
      const cap = Math.min(100, MAX_RATE * ((now - start) / 1000) + 3);
      const add = Math.min(Math.max(amount || 0, 0), 15, Math.max(cap - p.distance, 0));
      p.distance = p.distance + add >= 99.999 ? 100 : p.distance + add;
      p.last_seq = seq;
      const changed = new Set<Player>([p]);
      let roomChanged: DemoRoom | null = null;
      if (p.distance >= 100) {
        finish(db, room, 'finish_line', p, changed);
        roomChanged = room;
      }
      commit(db, roomChanged, changed);
      return { accepted: true, distance: p.distance, seq, won: p.distance >= 100 };
    },

    async currentUserId() {
      return me();
    },
    async fetchState(roomId) {
      await wait();
      const uid = me();
      const db = load();
      const room = db.rooms.find((x) => x.id === roomId);
      if (!room) return { room: null, players: [] };
      // как RLS: видят только ведущий и участники
      const allowed = room.host_id === uid || db.players.some((p) => p.room_id === roomId && p.user_id === uid);
      if (!allowed) return { room: null, players: [] };
      return { room: publicRoom(room), players: roomPlayers(db, roomId).map((p) => ({ ...p })) };
    },
    async finishRace(roomId) {
      const db = load();
      const room = db.rooms.find((x) => x.id === roomId);
      if (!room) return;
      if (room.phase === 'racing' && Date.now() >= Date.parse(room.ends_at!)) {
        const changed = new Set<Player>();
        finishByTime(db, room, changed);
        commit(db, room, changed);
      }
    },
    async serverNow() {
      return Date.now();
    },
    subscribe(roomId, h: RoomHandlers) {
      const f = (m: Msg) => {
        if (m.t === 'room' && m.room.id === roomId) h.onRoom(m.room);
        else if (m.t === 'player' && m.player.room_id === roomId) h.onPlayer(m.player);
        else if (m.t === 'player_deleted') h.onPlayerDeleted(m.id);
      };
      local.add(f);
      setTimeout(() => h.onStatus('connected'), 0);
      return () => {
        local.delete(f);
      };
    },
  };
}
