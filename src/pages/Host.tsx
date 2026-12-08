import { useEffect, useState } from 'react';
import { getBackend } from '../lib/backend';
import { errorText } from '../lib/errors';
import { navigate } from '../lib/router';
import type { HostUser, Room } from '../lib/types';
import { Spinner } from '../components/Common';

const backend = getBackend('host');

const PHASE_RU: Record<Room['phase'], string> = {
  lobby: 'ожидание',
  racing: 'идёт заезд',
  finished: 'заезд окончен',
  closed: 'закрыта',
};

/**
 * Ведущий без почты и пароля: при первом заходе создаётся анонимная сессия,
 * она хранится в этом браузере — комнаты «принадлежат» этому браузеру.
 */
export function useHostUser() {
  const [user, setUser] = useState<HostUser | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    backend
      .ensureHost()
      .then(setUser)
      .catch((e) => setError(errorText(e)));
  }, []);
  return { user, error };
}

export function HostHome() {
  const { user, error } = useHostUser();
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!user) return;
    backend
      .listMyRooms()
      .then(setRooms)
      .catch((e) => setErr(errorText(e)));
  }, [user]);

  if (error)
    return (
      <main className="page page--center">
        <div className="card">
          <p className="error">{error}</p>
          <button className="btn" onClick={() => window.location.reload()}>
            Попробовать снова
          </button>
        </div>
      </main>
    );
  if (!user) return <Spinner />;

  return (
    <main className="page page--center">
      <h1 className="logo logo--sm" onClick={() => navigate('/')}>
        Гонка Санта&nbsp;Клаусов
      </h1>
      <div className="card host-home">
        <p className="muted">Создайте комнату и выведите экран на проектор — гости зайдут по QR-коду.</p>
        <button
          className="btn btn--gold btn--xl"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr('');
            try {
              const r = await backend.createRoom();
              navigate(`/host/${r.code}`);
            } catch (e) {
              setErr(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Создаём…' : 'Создать комнату'}
        </button>
        {err && <p className="error">{err}</p>}
        {rooms && rooms.length > 0 && (
          <div className="room-list">
            <h3>Открытые комнаты</h3>
            {rooms.map((r) => (
              <button key={r.id} className="room-list__item" onClick={() => navigate(`/host/${r.code}`)}>
                <b>{r.code}</b>
                <span>{PHASE_RU[r.phase]}</span>
                <span className="muted">{new Date(r.created_at).toLocaleString('ru-RU')}</span>
              </button>
            ))}
          </div>
        )}
        <p className="muted small">Комнаты привязаны к этому браузеру: управлять ими можно только отсюда.</p>
      </div>
    </main>
  );
}
