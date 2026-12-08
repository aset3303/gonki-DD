import type { Slot } from '../lib/types';

export const SLOT_COLORS: Record<Slot, { main: string; dark: string; label: string; labelGen: string }> = {
  blue: { main: '#2f7bff', dark: '#1745a8', label: 'Синий Санта', labelGen: 'Синего Санты' },
  red: { main: '#e8323c', dark: '#9c1520', label: 'Красный Санта', labelGen: 'Красного Санты' },
};

interface Props {
  slot: Slot;
  running?: boolean;
  size?: number;
  seated?: boolean; // без ног — сидит в санях
}

export function Santa({ slot, running = false, size = 110, seated = false }: Props) {
  const c = SLOT_COLORS[slot];
  return (
    <svg
      className={`santa ${running ? 'santa--run' : ''}`}
      width={size}
      height={size * 1.15}
      viewBox="0 0 100 115"
      aria-label={c.label}
    >
      {!seated && (
        <g className="santa__legs">
          <g className="santa__leg santa__leg--l">
            <rect x="36" y="80" width="11" height="22" rx="4" fill={c.dark} />
            <rect x="31" y="98" width="18" height="9" rx="4" fill="#1d1d1d" />
          </g>
          <g className="santa__leg santa__leg--r">
            <rect x="53" y="80" width="11" height="22" rx="4" fill={c.dark} />
            <rect x="51" y="98" width="18" height="9" rx="4" fill="#1d1d1d" />
          </g>
        </g>
      )}
      <g className="santa__upper">
        {/* руки */}
        <rect className="santa__arm santa__arm--l" x="16" y="52" width="12" height="26" rx="6" fill={c.main} />
        <rect className="santa__arm santa__arm--r" x="72" y="52" width="12" height="26" rx="6" fill={c.main} />
        <circle cx="22" cy="79" r="6" fill="#f4f4f4" />
        <circle cx="78" cy="79" r="6" fill="#f4f4f4" />
        {/* тело */}
        <ellipse cx="50" cy="66" rx="26" ry="22" fill={c.main} />
        <rect x="45" y="46" width="10" height="40" fill="#fff" opacity="0.9" />
        <rect x="24" y="70" width="52" height="7" fill="#222" />
        <rect x="44" y="68" width="12" height="11" rx="2" fill="#f5c542" />
        <rect x="47.5" y="71" width="5" height="5" fill="#222" />
        {/* голова */}
        <circle cx="50" cy="34" r="15" fill="#ffd3b0" />
        <circle cx="44.5" cy="32" r="2" fill="#222" />
        <circle cx="55.5" cy="32" r="2" fill="#222" />
        <circle cx="50" cy="37" r="3" fill="#f59a8b" />
        {/* борода */}
        <path
          d="M33 36 Q34 58 50 60 Q66 58 67 36 Q62 44 57 42 Q50 46 43 42 Q38 44 33 36 Z"
          fill="#fff"
          stroke="#e6e9ef"
          strokeWidth="1"
        />
        <path d="M43 41 Q50 38 57 41 Q50 44 43 41 Z" fill="#f4f4f4" />
        {/* шапка */}
        <path d="M34 24 Q48 -2 74 10 Q62 12 66 24 Z" fill={c.main} />
        <circle cx="76" cy="11" r="6" fill="#fff" />
        <rect x="31" y="20" width="38" height="9" rx="4.5" fill="#fff" />
      </g>
    </svg>
  );
}

export function Sleigh({ rider, flying = false }: { rider: Slot | null; flying?: boolean }) {
  return (
    <div className={`sleigh ${flying ? 'sleigh--fly' : ''}`}>
      <div className="sleigh__deer" aria-hidden>
        <span>🦌</span>
        <span>🦌</span>
      </div>
      <div className="sleigh__body">
        {rider && (
          <div className="sleigh__rider">
            <Santa slot={rider} size={70} seated />
          </div>
        )}
        <svg viewBox="0 0 160 80" width="150" height="75" aria-hidden>
          <path d="M20 10 L130 10 Q150 10 148 34 L140 50 L30 50 Q14 50 14 32 Z" fill="#b3202a" stroke="#f5c542" strokeWidth="4" />
          <path d="M30 22 L128 22" stroke="#f5c542" strokeWidth="3" strokeDasharray="6 6" />
          <path d="M6 66 L150 66 Q160 66 158 54" fill="none" stroke="#f5c542" strokeWidth="5" strokeLinecap="round" />
          <path d="M40 50 L40 66 M120 50 L120 66" stroke="#f5c542" strokeWidth="4" />
        </svg>
      </div>
      {flying && <div className="sleigh__trail" aria-hidden />}
    </div>
  );
}
