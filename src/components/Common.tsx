import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { IS_DEMO } from '../lib/backend';
import type { ConnStatus } from '../lib/types';

export function Snow({ count = 40 }: { count?: number }) {
  const flakes = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        left: Math.random() * 100,
        delay: -Math.random() * 12,
        dur: 8 + Math.random() * 10,
        size: 3 + Math.random() * 6,
        key: i,
      })),
    [count],
  );
  return (
    <div className="snow" aria-hidden>
      {flakes.map((f) => (
        <i
          key={f.key}
          style={{
            left: `${f.left}%`,
            width: f.size,
            height: f.size,
            animationDelay: `${f.delay}s`,
            animationDuration: `${f.dur}s`,
          }}
        />
      ))}
    </div>
  );
}

export function DemoBanner() {
  if (!IS_DEMO) return null;
  return (
    <div className="demo-banner">
      ДЕМО-РЕЖИМ без Supabase: данные живут только в этом браузере. Каждая вкладка /join — отдельный гость.
    </div>
  );
}

export function ConnBanner({ conn }: { conn: ConnStatus }) {
  if (conn !== 'offline') return null;
  return <div className="conn-banner">Связь потеряна — переподключаемся…</div>;
}

export function QrImage({ text, size }: { text: string; size: number }) {
  const [src, setSrc] = useState<string>('');
  useEffect(() => {
    QRCode.toDataURL(text, {
      width: size * 2,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0b1d3a', light: '#ffffff' },
    })
      .then(setSrc)
      .catch(() => setSrc(''));
  }, [text, size]);
  return src ? (
    <img className="qr" src={src} width={size} height={size} alt={`QR-код: ${text}`} />
  ) : (
    <div className="qr qr--empty" style={{ width: size, height: size }} />
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function Spinner({ text = 'Загрузка…' }: { text?: string }) {
  return (
    <div className="center-msg">
      <div className="spinner" />
      <p>{text}</p>
    </div>
  );
}
