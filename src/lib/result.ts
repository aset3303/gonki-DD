import { SLOT_COLORS } from '../components/Santa';
import type { Player, Room } from './types';

export function resultText(room: Room, players: Player[]): { title: string; sub: string; winner: Player | null } {
  const winner = players.find((p) => p.id === room.winner_player_id) ?? null;
  switch (room.finish_reason) {
    case 'finish_line':
    case 'time':
      if (winner?.slot) {
        return {
          title: `Победил ${SLOT_COLORS[winner.slot].label} — ${winner.name}!`,
          sub:
            room.finish_reason === 'finish_line'
              ? 'Первым добежал до саней и улетел с оленями!'
              : 'Время вышло — он пробежал дальше всех и улетает на санях!',
          winner,
        };
      }
      return { title: 'Есть победитель!', sub: '', winner };
    case 'draw':
      return { title: 'Ничья!', sub: 'Санты добежали ровно одинаково. Олени в замешательстве.', winner: null };
    case 'stopped':
      return { title: 'Заезд остановлен', sub: 'Ведущий остановил гонку.', winner: null };
    default:
      return { title: '', sub: '', winner: null };
  }
}
