import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { Backend, HostUser, PeekResult, Player, Room, ShakeResult } from './types';

/**
 * Две независимые сессии в одном браузере:
 *  - host  — ведущий (почта + пароль), ключ хранения santa-host-auth
 *  - guest — гость (анонимный вход),    ключ хранения santa-guest-auth
 * Благодаря этому ведущий может открыть гостевую ссылку на том же ноутбуке,
 * а гость на телефоне после обновления страницы остаётся тем же игроком.
 */
export function createSupabaseBackend(url: string, key: string, role: 'host' | 'guest'): Backend {
  const sb: SupabaseClient = createClient(url, key, {
    auth: {
      storageKey: `santa-${role}-auth`,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: role === 'host',
    },
    realtime: { params: { eventsPerSecond: 30 } },
  });

  async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data as T;
  }

  const toHost = (u: User | null | undefined): HostUser | null => (u ? { id: u.id, email: u.email ?? null } : null);

  async function syncRealtimeAuth() {
    const { data } = await sb.auth.getSession();
    if (data.session) await sb.realtime.setAuth(data.session.access_token);
  }

  return {
    mode: 'supabase',

    async ensureHost() {
      const { data } = await sb.auth.getSession();
      if (data.session) return toHost(data.session.user)!;
      const { data: d2, error } = await sb.auth.signInAnonymously();
      if (error) throw new Error(error.message);
      return toHost(d2.user)!;
    },
    async getHostUser() {
      const { data } = await sb.auth.getSession();
      return toHost(data.session?.user);
    },
    onHostAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_e, session) => cb(toHost(session?.user)));
      return () => data.subscription.unsubscribe();
    },
    async hostSignIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message);
    },
    async hostSignUp(email, password) {
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: `${window.location.origin}/host` },
      });
      if (error) throw new Error(error.message);
      return { needsConfirm: !data.session };
    },
    async hostSignOut() {
      await sb.auth.signOut();
    },
    async createRoom() {
      return rpc<Room>('create_room');
    },
    async listMyRooms() {
      const { data: s } = await sb.auth.getSession();
      if (!s.session) return [];
      const { data, error } = await sb
        .from('rooms')
        .select('*')
        .eq('host_id', s.session.user.id)
        .neq('phase', 'closed')
        .order('created_at', { ascending: false })
        .limit(10);
      if (error) throw new Error(error.message);
      return (data ?? []) as Room[];
    },
    async getHostRoomByCode(code) {
      const { data: s } = await sb.auth.getSession();
      if (!s.session) return null;
      const { data, error } = await sb
        .from('rooms')
        .select('*')
        .eq('code', code.toUpperCase())
        .eq('host_id', s.session.user.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as Room) ?? null;
    },
    async startRace(roomId) {
      await rpc('start_race', { p_room_id: roomId });
    },
    async stopRace(roomId) {
      await rpc('stop_race', { p_room_id: roomId });
    },
    async nextPair(roomId) {
      await rpc('next_pair', { p_room_id: roomId });
    },
    async closeRoom(roomId) {
      await rpc('close_room', { p_room_id: roomId });
    },
    async removePlayer(playerId) {
      await rpc('remove_player', { p_player_id: playerId });
    },

    async ensureGuest() {
      const { data } = await sb.auth.getSession();
      if (data.session) return data.session.user.id;
      const { data: d2, error } = await sb.auth.signInAnonymously();
      if (error) throw new Error(error.message);
      return d2.user!.id;
    },
    async peekRoom(code) {
      return rpc<PeekResult>('peek_room', { p_code: code });
    },
    async joinRoom(code, name) {
      return rpc<Player>('join_room', { p_code: code, p_name: name });
    },
    async submitShake(roomId, raceNo, seq, amount) {
      return rpc<ShakeResult>('submit_shake', {
        p_room_id: roomId,
        p_race_no: raceNo,
        p_seq: seq,
        p_amount: amount,
      });
    },

    async currentUserId() {
      const { data } = await sb.auth.getSession();
      return data.session?.user.id ?? null;
    },
    async fetchState(roomId) {
      const [r, p] = await Promise.all([
        sb.from('rooms').select('*').eq('id', roomId).maybeSingle(),
        sb.from('players').select('*').eq('room_id', roomId).order('queue_pos'),
      ]);
      if (r.error) throw new Error(r.error.message);
      if (p.error) throw new Error(p.error.message);
      return { room: (r.data as Room) ?? null, players: (p.data ?? []) as Player[] };
    },
    async finishRace(roomId) {
      await rpc('finish_race', { p_room_id: roomId });
    },
    async serverNow() {
      const t0 = Date.now();
      const iso = await rpc<string>('server_now');
      const t1 = Date.now();
      // возвращаем «серверное время» в момент t1 с поправкой на половину пинга
      return new Date(iso).getTime() + (t1 - t0) / 2;
    },
    subscribe(roomId, h) {
      let closed = false;
      const channel = sb.channel(`room-${roomId}-${Math.random().toString(36).slice(2)}`);
      channel
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
          (p) => h.onRoom(p.new as Room),
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` },
          (p) => h.onPlayer(p.new as Player),
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` },
          (p) => h.onPlayer(p.new as Player),
        )
        // DELETE нельзя фильтровать по room_id — получаем id и игнорируем чужие
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'players' }, (p) => {
          const id = (p.old as { id?: string }).id;
          if (id) h.onPlayerDeleted(id);
        });

      syncRealtimeAuth().finally(() => {
        if (closed) return;
        channel.subscribe((status) => {
          if (status === 'SUBSCRIBED') h.onStatus('connected');
          else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (!closed) h.onStatus('disconnected');
          }
        });
      });

      return () => {
        closed = true;
        sb.removeChannel(channel);
      };
    },
  };
}
