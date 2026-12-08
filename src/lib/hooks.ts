import { useCallback, useEffect, useRef, useState } from 'react';
import type { Backend, ConnStatus, Player, Room } from './types';

/**
 * Состояние комнаты: первичная загрузка из базы + обновления через Realtime.
 * При переподключении, возврате во вкладку и появлении сети — заново читаем базу.
 */
export function useRoomState(backend: Backend, roomId: string | null) {
  const [room, setRoom] = useState<Room | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [conn, setConn] = useState<ConnStatus>('connecting');
  const [online, setOnline] = useState(navigator.onLine);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const reqId = useRef(0);

  const refresh = useCallback(async () => {
    if (!roomId) return;
    const my = ++reqId.current;
    try {
      const s = await backend.fetchState(roomId);
      if (my !== reqId.current) return;
      setRoom(s.room);
      setPlayers(s.players);
      setLoaded(true);
    } catch {
      setConn('offline');
    }
  }, [backend, roomId]);

  useEffect(() => {
    if (!roomId) return;
    setLoaded(false);
    refresh();
    const unsub = backend.subscribe(roomId, {
      onRoom: (r) => setRoom(r),
      onPlayer: (p) =>
        setPlayers((prev) => {
          const i = prev.findIndex((x) => x.id === p.id);
          const next = i >= 0 ? prev.map((x) => (x.id === p.id ? p : x)) : [...prev, p];
          return next.sort((a, b) => a.queue_pos - b.queue_pos);
        }),
      onPlayerDeleted: (id) => {
        setPlayers((prev) => prev.filter((x) => x.id !== id));
        setDeletedIds((d) => [...d, id]);
      },
      onStatus: (s) => {
        setConn(s === 'connected' ? 'online' : 'offline');
        if (s === 'connected') refresh();
      },
    });
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    const onOnline = () => {
      setOnline(true);
      refresh();
    };
    const onOffline = () => setOnline(false);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [backend, roomId, refresh]);

  return { room, players, loaded, conn: online ? conn : ('offline' as ConnStatus), refresh, deletedIds };
}

/** Часы, сверенные с сервером: все экраны считают время от одних started_at/ends_at. */
export function useServerClock(backend: Backend) {
  const offset = useRef(0);
  useEffect(() => {
    let stop = false;
    const sync = async () => {
      try {
        const best: number[] = [];
        for (let i = 0; i < 3; i++) {
          const t0 = Date.now();
          const s = await backend.serverNow();
          const t1 = Date.now();
          best.push(s - t1);
          void t0;
        }
        if (!stop) offset.current = best.sort((a, b) => a - b)[1];
      } catch {
        /* попробуем позже */
      }
    };
    sync();
    const id = setInterval(sync, 30000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [backend]);
  return useCallback(() => Date.now() + offset.current, []);
}

/** Перерисовка с заданной частотой, пока active. */
export function useTicker(active: boolean, ms = 100) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}

/**
 * Когда 20 секунд истекли — просим сервер подвести итог (идемпотентно).
 * Повторяем раз в 1.5 с, пока комната не выйдет из этапа racing.
 */
export function useAutoFinish(backend: Backend, room: Room | null, now: () => number) {
  useEffect(() => {
    if (!room || room.phase !== 'racing' || !room.ends_at) return;
    const endsAt = Date.parse(room.ends_at);
    let iv: ReturnType<typeof setInterval> | undefined;
    const fire = () => backend.finishRace(room.id).catch(() => undefined);
    const t = setTimeout(
      () => {
        fire();
        iv = setInterval(fire, 1500);
      },
      Math.max(0, endsAt - now() + 250),
    );
    return () => {
      clearTimeout(t);
      if (iv) clearInterval(iv);
    };
  }, [backend, room, now]);
}
