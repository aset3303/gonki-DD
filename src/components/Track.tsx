import { useEffect, useRef, useState } from 'react';
import type { Player, Room, Slot } from '../lib/types';
import { SLOT_COLORS, Santa, Sleigh } from './Santa';

interface Props {
  room: Room;
  blue: Player | null;
  red: Player | null;
}

/** Двигается ли Санта прямо сейчас (дистанция росла за последние ~600 мс). */
function useMoving(distance: number) {
  const [moving, setMoving] = useState(false);
  const prev = useRef(distance);
  useEffect(() => {
    if (distance > prev.current + 0.01) {
      setMoving(true);
      const t = setTimeout(() => setMoving(false), 600);
      prev.current = distance;
      return () => clearTimeout(t);
    }
    prev.current = distance;
  }, [distance]);
  return moving;
}

function Lane({ slot, player, room }: { slot: Slot; player: Player | null; room: Room }) {
  const d = player?.distance ?? 0;
  const moving = useMoving(d);
  const c = SLOT_COLORS[slot];
  const won = room.phase === 'finished' && room.winner_player_id != null && room.winner_player_id === player?.id;
  const hidden = won; // победитель пересел в сани
  return (
    <div className={`lane lane--${slot}`}>
      <div className="lane__label" style={{ color: c.main }}>
        <b>{player?.name ?? 'ждём игрока…'}</b>
        <span className="lane__pct">{Math.floor(d)}%</span>
      </div>
      <div className="lane__road">
        <div className="lane__fill" style={{ width: `${d}%`, background: c.main }} />
        <div
          className={`runner ${hidden ? 'runner--gone' : ''}`}
          style={{ ['--p' as string]: String(d / 100) }}
        >
          <Santa slot={slot} running={moving && room.phase === 'racing'} size={96} />
        </div>
      </div>
    </div>
  );
}

export function Track({ room, blue, red }: Props) {
  const winnerSlot: Slot | null =
    room.phase === 'finished' && room.winner_player_id
      ? room.winner_player_id === blue?.id
        ? 'blue'
        : room.winner_player_id === red?.id
          ? 'red'
          : null
      : null;
  return (
    <div className="track">
      <div className="track__lanes">
        <Lane slot="blue" player={blue} room={room} />
        <Lane slot="red" player={red} room={room} />
      </div>
      <div className="track__finish">
        <div className="finish-flag" aria-hidden />
        <Sleigh key={`${room.race_no}-${winnerSlot}`} rider={winnerSlot} flying={!!winnerSlot} />
      </div>
    </div>
  );
}
