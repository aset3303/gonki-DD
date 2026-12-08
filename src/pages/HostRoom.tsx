import { useEffect, useState } from 'react';
import { getBackend } from '../lib/backend';
import { errorText } from '../lib/errors';
import { useAutoFinish, useRoomState, useServerClock, useTicker } from '../lib/hooks';
import { resultText } from '../lib/result';
import { joinUrl, navigate } from '../lib/router';
import { RACE_SECONDS, type Player, type Room } from '../lib/types';
import { ConnBanner, QrImage, Spinner, copyText } from '../components/Common';
import { SLOT_COLORS, Santa } from '../components/Santa';
import { Track } from '../components/Track';
import { useHostUser } from './Host';

const backend = getBackend('host');

export function HostRoom({ code }: { code: string }) {
  const { user, error } = useHostUser();
  const [room0, setRoom0] = useState<Room | null | undefined>(undefined);
  const [loadErr, setLoadErr] = useState('');

  useEffect(() => {
    if (error) setLoadErr(error);
    if (!user) return;
    backend
      .getHostRoomByCode(code)
      .then(setRoom0)
      .catch((e) => setLoadErr(errorText(e)));
  }, [user, error, code]);

  if (loadErr) return <ErrorScreen text={loadErr} />;
  if (room0 === undefined) return <Spinner text="Открываем комнату…" />;
  if (room0 === null)
    return (
      <ErrorScreen
        text={`Комната ${code} не найдена среди комнат этого браузера. Управлять комнатой можно только из браузера, где она создана.`}
      />
    );
  return <HostRoomLive roomId={room0.id} />;
}

function ErrorScreen({ text }: { text: string }) {
  return (
    <main className="page page--center">
      <div className="card">
        <p className="error">{text}</p>
        <button className="btn" onClick={() => navigate('/host')}>
          К моим комнатам
        </button>
      </div>
    </main>
  );
}

function HostRoomLive({ roomId }: { roomId: string }) {
  const { room, players, conn } = useRoomState(backend, roomId);
  const now = useServerClock(backend);
  const racing = room?.phase === 'racing';
  useTicker(racing, 100);
  useAutoFinish(backend, room, now);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);

  if (!room) return <Spinner text="Загружаем комнату…" />;

  const url = joinUrl(room.code);
  const blue = players.find((p) => p.slot === 'blue') ?? null;
  const red = players.find((p) => p.slot === 'red') ?? null;
  const queue = players.filter((p) => !p.slot);
  const isLocalhost = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  // таймер
  const t = now();
  const startAt = room.started_at ? Date.parse(room.started_at) : 0;
  const endAt = room.ends_at ? Date.parse(room.ends_at) : 0;
  const countdown = racing && t < startAt ? Math.ceil((startAt - t) / 1000) : 0;
  const left = racing ? Math.max(0, Math.min(RACE_SECONDS, (endAt - t) / 1000)) : 0;
  const showGo = racing && t >= startAt && t < startAt + 900;

  const res = room.phase === 'finished' ? resultText(room, players) : null;

  if (room.phase === 'closed') {
    return (
      <main className="page page--center">
        <div className="card">
          <h2>Комната {room.code} закрыта</h2>
          <p>Спасибо за игру! Гости видят сообщение о закрытии.</p>
          <button className="btn btn--gold" onClick={() => navigate('/host')}>
            Создать новую комнату
          </button>
        </div>
      </main>
    );
  }

  const joinPanel = (
    <section className={`join-panel ${room.phase === 'lobby' ? 'join-panel--big' : 'join-panel--small'}`}>
      <QrImage text={url} size={room.phase === 'lobby' ? 340 : 150} />
      <div className="join-panel__info">
        <div className="muted">Код комнаты</div>
        <div className="room-code">{room.code}</div>
        {room.phase === 'lobby' ? (
          <>
            <p className="join-panel__url">{url.replace(/^https?:\/\//, '')}</p>
            <button
              className="btn btn--ghost"
              onClick={async () => {
                const ok = await copyText(url);
                setCopied(ok);
                setTimeout(() => setCopied(false), 1800);
              }}
            >
              {copied ? 'Скопировано ✓' : 'Скопировать ссылку'}
            </button>
            {isLocalhost && (
              <p className="warn">
                Сайт открыт как localhost — телефон по такому QR не откроет. Откройте игру по публичной HTTPS-ссылке
                (например, Vercel).
              </p>
            )}
          </>
        ) : (
          <div className="muted small">Сканируйте, чтобы встать в очередь</div>
        )}
      </div>
    </section>
  );

  return (
    <main className="host">
      <ConnBanner conn={conn} />
      <header className="host__top">
        <h1 className="logo logo--sm">Гонка Санта&nbsp;Клаусов</h1>
        <div className="host__meta">
          {room.race_no > 0 && <span className="pill">Заезд №{room.race_no}</span>}
          <span className={`pill pill--${conn}`}>{conn === 'online' ? '● в сети' : conn === 'offline' ? '● нет связи' : '● подключение'}</span>
        </div>
      </header>

      {room.phase === 'lobby' ? (
        <div className="lobby">
          {joinPanel}
          <section className="lobby__side">
            <h2 className="step-title">Сканируйте QR и трясите телефон!</h2>
            <ol className="rules">
              <li>Первые двое — Синий и Красный Санта.</li>
              <li>После «СТАРТ!» трясите телефон: чем сильнее, тем быстрее бежит Санта.</li>
              <li>Кто первым добежит до саней — улетает с оленями. На всё {RACE_SECONDS} секунд.</li>
            </ol>
            <div className="racers">
              <RacerCard slot="blue" player={blue} />
              <div className="vs">VS</div>
              <RacerCard slot="red" player={red} />
            </div>
            <Queue players={queue} canRemove onRemove={(p) => act(() => backend.removePlayer(p.id))} />
            <div className="controls">
              <button
                className="btn btn--gold btn--xl"
                disabled={busy || !blue || !red}
                onClick={() => act(() => backend.startRace(room.id))}
              >
                {blue && red ? 'Старт заезда!' : 'Ждём двух игроков…'}
              </button>
            </div>
            {err && <p className="error">{err}</p>}
          </section>
        </div>
      ) : (
        <div className="arena">
          <div className="arena__head">
            <div className={`timer ${left <= 5 && racing && !countdown ? 'timer--hot' : ''}`}>
              {racing ? (countdown ? `0:${String(RACE_SECONDS).padStart(2, '0')}` : `0:${String(Math.ceil(left)).padStart(2, '0')}`) : '0:00'}
            </div>
            {joinPanel}
          </div>

          <Track room={room} blue={blue} red={red} />

          {countdown > 0 && <div className="countdown">{countdown}</div>}
          {showGo && <div className="countdown countdown--go">ТРЯСИ!</div>}

          {res && (
            <div className="result">
              <div className="result__title">{res.title}</div>
              {res.sub && <div className="result__sub">{res.sub}</div>}
            </div>
          )}

          <div className="arena__bottom">
            <Scoreboard players={players} />
            <div className="controls">
              {racing && (
                <button className="btn btn--ghost" disabled={busy} onClick={() => act(() => backend.stopRace(room.id))}>
                  Остановить заезд
                </button>
              )}
              {room.phase === 'finished' && (
                <>
                  <button
                    className="btn btn--gold btn--xl"
                    disabled={busy || !blue || !red}
                    onClick={() => act(() => backend.startRace(room.id))}
                  >
                    Реванш
                  </button>
                  <button className="btn" disabled={busy} onClick={() => act(() => backend.nextPair(room.id))}>
                    {queue.length > 0 ? `Следующая пара (в очереди ${queue.length})` : 'В лобби'}
                  </button>
                </>
              )}
            </div>
            {err && <p className="error">{err}</p>}
            {queue.length > 0 && room.phase === 'finished' && (
              <Queue players={queue} canRemove onRemove={(p) => act(() => backend.removePlayer(p.id))} />
            )}
          </div>
        </div>
      )}

      <footer className="host__footer">
        <button className="link" onClick={() => navigate('/host')}>
          ← мои комнаты
        </button>
        {room.phase !== 'racing' && (blue || red) && (
          <span className="muted small">
            Убрать гонщика:{' '}
            {[blue, red].filter(Boolean).map((p) => (
              <button key={p!.id} className="link" disabled={busy} onClick={() => act(() => backend.removePlayer(p!.id))}>
                {p!.name} ×
              </button>
            ))}
          </span>
        )}
        <button
          className="link link--danger"
          onClick={() => {
            if (window.confirm('Закрыть комнату? Гости увидят, что игра окончена.')) act(() => backend.closeRoom(room.id));
          }}
        >
          Закрыть комнату
        </button>
      </footer>
    </main>
  );
}

function RacerCard({ slot, player }: { slot: 'blue' | 'red'; player: Player | null }) {
  const c = SLOT_COLORS[slot];
  return (
    <div className={`racer-card ${player ? '' : 'racer-card--empty'}`} style={{ borderColor: c.main }}>
      <Santa slot={slot} size={80} running={!!player} />
      <div>
        <div className="racer-card__role" style={{ color: c.main }}>
          {c.label}
        </div>
        <div className="racer-card__name">{player ? player.name : 'свободно'}</div>
      </div>
    </div>
  );
}

function Queue({ players, canRemove, onRemove }: { players: Player[]; canRemove?: boolean; onRemove?: (p: Player) => void }) {
  if (players.length === 0) return null;
  return (
    <div className="queue">
      <div className="muted">Болельщики в очереди ({players.length}):</div>
      <div className="queue__list">
        {players.map((p, i) => (
          <span key={p.id} className="chip">
            {i + 1}. {p.name}
            {canRemove && (
              <button className="chip__x" title="Убрать" onClick={() => onRemove?.(p)}>
                ×
              </button>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}

function Scoreboard({ players }: { players: Player[] }) {
  const top = players.filter((p) => p.wins > 0).sort((a, b) => b.wins - a.wins);
  if (top.length === 0) return null;
  return (
    <div className="scoreboard">
      <span className="muted">Побед:</span>
      {top.map((p) => (
        <span key={p.id} className="chip">
          🏆 {p.name} — {p.wins}
        </span>
      ))}
    </div>
  );
}
