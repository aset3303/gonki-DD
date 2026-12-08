import { DemoBanner, Snow } from './components/Common';
import { usePath } from './lib/router';
import { Home } from './pages/Home';
import { HostHome } from './pages/Host';
import { HostRoom } from './pages/HostRoom';
import { Join } from './pages/Join';

export function App() {
  const path = usePath();
  let page;
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/join\/([A-Za-z0-9]{1,12})\/?$/))) page = <Join key={m[1]} code={m[1].toUpperCase()} />;
  else if ((m = path.match(/^\/host\/([A-Za-z0-9]{1,12})\/?$/))) page = <HostRoom key={m[1]} code={m[1].toUpperCase()} />;
  else if (/^\/host\/?$/.test(path)) page = <HostHome />;
  else if (path === '/' || path === '') page = <Home />;
  else if (path.startsWith('/join'))
    page = (
      <main className="page page--center">
        <div className="card">
          <h2>Неверная ссылка</h2>
          <p>В ссылке нет кода комнаты. Отсканируйте QR-код ещё раз.</p>
          <a className="btn" href="/">
            На главную
          </a>
        </div>
      </main>
    );
  else
    page = (
      <main className="page page--center">
        <div className="card">
          <h2>Страница не найдена</h2>
          <a className="btn" href="/">
            На главную
          </a>
        </div>
      </main>
    );
  return (
    <>
      <Snow />
      <DemoBanner />
      {page}
    </>
  );
}
