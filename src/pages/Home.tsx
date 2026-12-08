import { useState } from 'react';
import { navigate } from '../lib/router';
import { Santa } from '../components/Santa';

export function Home() {
  const [code, setCode] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return (
    <main className="page page--center">
      <div className="hero">
        <div className="hero__santas">
          <Santa slot="blue" running size={90} />
          <Santa slot="red" running size={90} />
        </div>
        <h1 className="logo">Гонка Санта&nbsp;Клаусов</h1>
        <p className="lead">
          Двое гостей трясут телефоны — их Санты бегут к саням. Кто первым добежал, тот и улетел с оленями!
        </p>
        <div className="home-actions">
          <button className="btn btn--gold btn--xl" onClick={() => navigate('/host')}>
            Я ведущий — создать комнату
          </button>
          <form
            className="code-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (clean.length === 6) navigate(`/join/${clean}`);
            }}
          >
            <input
              className="input input--code"
              placeholder="КОД"
              value={clean}
              onChange={(e) => setCode(e.target.value)}
              inputMode="text"
              autoCapitalize="characters"
              aria-label="Код комнаты"
            />
            <button className="btn" disabled={clean.length !== 6}>
              Войти гостем
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
