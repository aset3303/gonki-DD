import { useCallback, useEffect, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { errorText } from '../lib/errors';
import { useAutoFinish, useRoomState, useServerClock, useTicker } from '../lib/hooks';
import { resultText } from '../lib/result';
import { navigate } from '../lib/router';
import { useShakeMeter, useWakeLock, type ShakeMeter } from '../lib/shake';
import { RACE_SECONDS, type Player, type Room } from '../lib/types';
import { ConnBanner, Spinner } from '../components/Common';
import { SLOT_COLORS, Santa } from '../components/Santa';

const backend = getBackend('guest');
const NAME_KEY = 'santa-guest-name';

type Boot =
  | { s: 'loading' }
  | { s: 'error'; title: string; text: string }
  | { s: 'name'; roomId: string }
  | { s: 'in'; roomId: string; uid: string };

export function Join({ code }: { code: string }) {
  const [boot, setBoot] = useState<Boot>({ s: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const uid = await backend.ensureGuest();
        const peek = await backend.peekRoom(code);
        if (cancel) return;
        if (peek.status === 'not_found')
          return setBoot({ s: 'error', title: 'Комната не найдена', text: `Проверьте ссылку или код «${code}».` });
        if (peek.status === 'closed')
          return setBoot({ s: 'error', title: 'Комната закрыта', text: 'Ведущий уже завершил эту игру. Спасибо!' });
        if (peek.is_host)
          return setBoot({
            s: 'error',
            title: 'Вы ведущий этой комнаты',
            text: 'Откройте ссылку на телефоне гостя, а здесь управляйте игрой.',
          });
        if (peek.player_id) {
          // уже участвуем — восстанавливаем без дубликата
          await backend.joinRoom(code, null);
          if (!cancel) setBoot({ s: 'in', roomId: peek.room_id!, uid });
        } else setBoot({ s: 'name', roomId: peek.room_id! });
      } catch (e) {
        if (!cancel) setBoot({ s: 'error', title: 'Не удалось подключиться', text: errorText(e) });
      }
    })();
    return () => {
      cancel = true;
    };
  }, [code, attempt]);

  const retry = () => {
    setBoot({ s: 'loading' });
    setAttempt((a) => a + 1);
  };

  if (boot.s === 'loading') return <Spinner text="Подключаемся к комнате…" />;
  if (boot.s === 'error')
    return (
      <main className="guest guest--center">
        <div className="card">
          <h2>{boot.title}</h2>
          <p>{boot.text}</p>
          <div className="row">
            <button className="btn" onClick={retry}>
              Попробовать снова
            </button>
            <button className="btn btn--ghost" onClick={() => navigate('/')}>
              На главную
            </button>
          </div>
        </div>
      </main>
    );
  if (boot.s === 'name')
    return (
      <NameForm
        code={code}
        onJoined={async () => {
          const uid = await backend.ensureGuest();
          setBoot({ s: 'in', roomId: boot.roomId, uid });
        }}
      />
    );
  return <GuestLive code={code} roomId={boot.roomId} uid={boot.uid} onRejoin={retry} />;
}

function NameForm({ code, onJoined }: { code: string; onJoined: () => void }) {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <main className="guest guest--center">
      <form
        className="card name-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr('');
          try {
            const n = name.trim();
            if (n) localStorage.setItem(NAME_KEY, n);
            await backend.joinRoom(code, n || null);
            onJoined();
          } catch (e2) {
            setErr(errorText(e2));
            setBusy(false);
          }
        }}
      >
        <div className="hero__santas">
          <Santa slot="blue" size={64} />
          <Santa slot="red" size={64} />
        </div>
        <h2>Гонка Санта Клаусов</h2>
        <label className="field">
          <span>Как тебя зовут?</span>
          <input
            className="input input--big"
            maxLength={24}
            placeholder="Можно оставить пустым"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </label>
        {err && <p className="error">{err}</p>}
        <button className="btn btn--gold btn--xl" disabled={busy}>
          {busy ? 'Входим…' : 'Войти в гонку'}
        </button>
        <p className="muted small">Без имени будешь «Гость N». Код комнаты: {code}</p>
      </form>
    </main>
  );
}

function GuestLive({ code, roomId, uid, onRejoin }: { code: string; roomId: string; uid: string; onRejoin: () => void }) {
  const { room, players, loaded, conn } = useRoomState(backend, roomId);
  const now = useServerClock(backend);
  const me = players.find((p) => p.user_id === uid) ?? null;
  const racing = room?.phase === 'racing';
  useTicker(racing, 100);
  useAutoFinish(backend, room, now);
  useWakeLock(room?.phase === 'lobby' || racing);

  if (!loaded) return <Spinner text="Загружаем игру…" />;

  if (!room || !me) {
    // RLS больше не показывает комнату или нас в ней — значит, ведущий нас убрал
    return (
      <main className="guest guest--center">
        <div className="card">
          <h2>Вы больше не в комнате</h2>
          <p>Ведущий убрал вас из списка (или комната удалена).</p>
          <button className="btn btn--gold" onClick={onRejoin}>
            Войти снова
          </button>
        </div>
      </main>
    );
  }

  if (room.phase === 'closed') {
    return (
      <main className="guest guest--center">
        <div className="card">
          <h2>Игра окончена 🎄</h2>
          <p>Ведущий закрыл комнату {code}. С Новым годом!</p>
          {me.wins > 0 && <p className="big-emoji">🏆 × {me.wins}</p>}
        </div>
      </main>
    );
  }

  const color = me.slot ? SLOT_COLORS[me.slot] : null;
  return (
    <main className="guest" style={color ? { ['--me' as string]: color.main } : undefined}>
      <ConnBanner conn={conn} />
      <header className="guest__top">
        <span className="guest__name">{me.name}</span>
        {color ? (
          <span className="badge" style={{ background: color.main }}>
            {color.label}
          </span>
        ) : (
          <span className="badge badge--muted">Болельщик</span>
        )}
      </header>
      {me.slot ? (
        <RacerView room={room} me={me} players={players} now={now} />
      ) : (
        <SpectatorView room={room} me={me} players={players} now={now} />
      )}
    </main>
  );
}

function useCountdown(room: Room, now: () => number) {
  const t = now();
  const startAt = room.started_at ? Date.parse(room.started_at) : 0;
  const endAt = room.ends_at ? Date.parse(room.ends_at) : 0;
  const racing = room.phase === 'racing';
  return {
    countdown: racing && t < startAt ? Math.ceil((startAt - t) / 1000) : 0,
    live: racing && t >= startAt && t < endAt,
    left: racing ? Math.max(0, Math.min(RACE_SECONDS, (endAt - t) / 1000)) : 0,
    startAt,
    endAt,
  };
}

type Ack = { kind: 'ok' | 'pending' | 'retry' | 'idle'; added?: number; at: number };

/** Отправка натрясённого на сервер: по одной порции за раз, с номером seq. */
function useShakeSender(room: Room, me: Player, meter: ShakeMeter, now: () => number) {
  const seq = useRef(me.last_seq);
  const raceNo = useRef(room.race_no);
  const inflight = useRef<{ seq: number; amount: number } | null>(null);
  const busy = useRef(false);
  const [ack, setAck] = useState<Ack>({ kind: 'idle', at: 0 });
  // дистанция из ответа сервера (может опередить событие Realtime)
  const [acked, setAcked] = useState<{ race: number; d: number }>({ race: room.race_no, d: 0 });
  const serverDist = room.phase === 'racing' && acked.race === room.race_no ? Math.max(me.distance, acked.d) : me.distance;

  // Новый заезд — начинаем нумерацию заново (сервер сбросил last_seq в 0)
  if (raceNo.current !== room.race_no) {
    raceNo.current = room.race_no;
    seq.current = me.last_seq;
    inflight.current = null;
  }
  if (me.last_seq > seq.current) seq.current = me.last_seq;

  const tick = useCallback(async () => {
    if (room.phase !== 'racing' || busy.current) return;
    const t = now();
    const startAt = Date.parse(room.started_at!);
    const endAt = Date.parse(room.ends_at!);
    if (t < startAt) {
      meter.take(); // тряска до «СТАРТ!» не считается
      return;
    }
    if (t > endAt + 500) return;
    let batch = inflight.current;
    if (!batch) {
      if (meter.pending < 0.05) return;
      batch = { seq: seq.current + 1, amount: Math.round(meter.take() * 1000) / 1000 };
      seq.current = batch.seq;
      inflight.current = batch;
    }
    busy.current = true;
    setAck((a) => (a.kind === 'retry' ? a : { kind: 'pending', at: Date.now() }));
    try {
      const r = await backend.submitShake(room.id, room.race_no, batch.seq, batch.amount);
      inflight.current = null;
      if (r.distance != null) setAcked({ race: room.race_no, d: r.distance });
      setAck({ kind: r.accepted ? 'ok' : 'idle', added: batch.amount, at: Date.now() });
    } catch {
      // нет сети — повторим ту же порцию с тем же seq (сервер не засчитает дважды)
      setAck({ kind: 'retry', at: Date.now() });
    } finally {
      busy.current = false;
    }
  }, [room, meter, now]);

  useEffect(() => {
    if (room.phase !== 'racing') return;
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [room.phase, tick]);

  return { ack, serverDist };
}

function MotionHelp({ status, onAsk }: { status: string; onAsk: () => void }) {
  if (status === 'need_permission')
    return (
      <button className="btn btn--gold btn--xl" onClick={onAsk}>
        Разрешить датчик движения
      </button>
    );
  if (status === 'denied')
    return <p className="warn">Доступ к датчику движения запрещён. Обновите страницу и нажмите «Разрешить».</p>;
  if (status === 'unsupported')
    return (
      <p className="warn small">
        Датчик движения недоступен (нужен телефон и HTTPS-ссылка). Включён запасной режим: быстро жмите на большую кнопку.
      </p>
    );
  return null;
}

function RacerView({ room, me, players, now }: { room: Room; me: Player; players: Player[]; now: () => number }) {
  const { meter, status, requestPermission } = useShakeMeter();
  const { countdown, live, left } = useCountdown(room, now);
  const { ack, serverDist } = useShakeSender(room, me, meter, now);
  const color = SLOT_COLORS[me.slot!];
  const rival = players.find((p) => p.slot && p.slot !== me.slot) ?? null;
  const vibrated = useRef(0);
  useTicker(room.phase === 'lobby', 150); // индикатор тряски в лобби

  useEffect(() => {
    if (live && vibrated.current !== room.race_no) {
      vibrated.current = room.race_no;
      navigator.vibrate?.(250);
    }
  }, [live, room.race_no]);

  // Запасной режим: датчик не прислал ни одного события (ноутбук, HTTP, отказ в доступе)
  const tapMode = status !== 'checking' && status !== 'active' && !meter.sawMotion;

  if (room.phase === 'lobby') {
    return (
      <section className="guest__body">
        <div className="role-card" style={{ background: color.main }}>
          <Santa slot={me.slot!} size={120} running />
          <div className="role-card__title">Ты — {color.label}!</div>
        </div>
        <p className="guest__lead">Жди старта. После «ТРЯСИ!» тряси телефон изо всех сил — Санта побежит к саням.</p>
        {rival ? (
          <p className="muted">
            Соперник: <b style={{ color: SLOT_COLORS[rival.slot!].main }}>{rival.name}</b>
          </p>
        ) : (
          <p className="muted">Ждём второго игрока…</p>
        )}
        <MotionHelp status={status} onAsk={requestPermission} />
        {status === 'active' && (
          <div className="practice">
            <div className="muted small">Проверка: потряси — шкала заполнится</div>
            <ShakeBar level={meter.level} />
          </div>
        )}
        <p className="muted small">Держи телефон крепко двумя руками 🙂</p>
      </section>
    );
  }

  if (room.phase === 'racing') {
    if (countdown > 0)
      return (
        <section className="guest__body">
          <div className="big-count" style={{ color: color.main }}>
            {countdown}
          </div>
          <p className="guest__lead">Приготовься трясти!</p>
          <MotionHelp status={status} onAsk={requestPermission} />
        </section>
      );
    return (
      <section className="guest__body guest__body--race">
        <div className="race-timer">{live ? `0:${String(Math.ceil(left)).padStart(2, '0')}` : '0:00'}</div>
        {tapMode ? (
          <button
            className="tap-btn"
            style={{ background: color.main }}
            onPointerDown={(e) => {
              e.preventDefault();
              meter.tap();
            }}
          >
            ЖМИ!
          </button>
        ) : (
          <div className={`shake-call ${meter.level > 0.3 ? 'shake-call--on' : ''}`} style={{ color: color.main }}>
            ТРЯСИ!
          </div>
        )}
        <ShakeBar level={meter.level} />
        <div className="my-progress">
          <div className="my-progress__bar" style={{ width: `${serverDist}%`, background: color.main }} />
          <span>{Math.floor(serverDist)}% до саней</span>
        </div>
        <AckLine ack={ack} />
      </section>
    );
  }

  // finished
  const res = resultText(room, players);
  const iWon = room.winner_player_id === me.id;
  return (
    <section className="guest__body">
      {iWon ? (
        <>
          <div className="big-emoji">🛷🦌✨</div>
          <h2 className="win">Ты победил!</h2>
          <p className="guest__lead">Ты сел в сани и улетел с оленями!</p>
        </>
      ) : room.finish_reason === 'draw' ? (
        <>
          <div className="big-emoji">🤝</div>
          <h2>Ничья!</h2>
        </>
      ) : room.finish_reason === 'stopped' ? (
        <>
          <div className="big-emoji">⏸️</div>
          <h2>Заезд остановлен</h2>
        </>
      ) : (
        <>
          <div className="big-emoji">❄️</div>
          <h2>Почти получилось!</h2>
          <p className="guest__lead">{res.title}</p>
        </>
      )}
      <p className="muted">Твой результат: {Math.floor(me.distance)}%. Побед: {me.wins}</p>
      <p className="muted small">Ждём, что решит ведущий: реванш или следующая пара.</p>
    </section>
  );
}

function SpectatorView({ room, me, players, now }: { room: Room; me: Player; players: Player[]; now: () => number }) {
  const { countdown, live } = useCountdown(room, now);
  const queue = players.filter((p) => !p.slot);
  const pos = queue.findIndex((p) => p.id === me.id) + 1;
  const blue = players.find((p) => p.slot === 'blue');
  const red = players.find((p) => p.slot === 'red');
  const res = room.phase === 'finished' ? resultText(room, players) : null;
  return (
    <section className="guest__body">
      <div className="big-emoji">📣</div>
      <h2>Ты болельщик</h2>
      <p className="guest__lead">
        Место в очереди: <b>{pos}</b>. {pos <= 2 ? 'Ты бежишь в следующем заезде!' : 'Ждём своей очереди.'}
      </p>
      {room.phase === 'racing' && (
        <p className="muted">{countdown ? `Старт через ${countdown}…` : live ? 'Идёт заезд — смотри на большой экран!' : 'Финиш!'}</p>
      )}
      {res && <p className="guest__lead">{res.title}</p>}
      {(blue || red) && (
        <div className="mini-race">
          {[blue, red].map(
            (p) =>
              p && (
                <div key={p.id} className="mini-race__row">
                  <span style={{ color: SLOT_COLORS[p.slot!].main }}>{p.name}</span>
                  <div className="mini-race__bar">
                    <div style={{ width: `${p.distance}%`, background: SLOT_COLORS[p.slot!].main }} />
                  </div>
                </div>
              ),
          )}
        </div>
      )}
    </section>
  );
}

function ShakeBar({ level }: { level: number }) {
  return (
    <div className="shake-bar">
      <div className="shake-bar__fill" style={{ width: `${Math.min(100, level * 100)}%` }} />
    </div>
  );
}

function AckLine({ ack }: { ack: Ack }) {
  const fresh = Date.now() - ack.at < 1200;
  if (ack.kind === 'retry') return <div className="ack ack--warn">Нет связи — повторяем отправку…</div>;
  if (ack.kind === 'ok' && fresh) return <div className="ack ack--ok">✓ засчитано +{ack.added?.toFixed(1)}%</div>;
  if (ack.kind === 'pending') return <div className="ack">отправка…</div>;
  return <div className="ack ack--idle">тряси, чтобы бежать</div>;
}
