export type Phase = 'lobby' | 'racing' | 'finished' | 'closed';
export type Slot = 'blue' | 'red';
export type FinishReason = 'finish_line' | 'time' | 'draw' | 'stopped';

export interface Room {
  id: string;
  code: string;
  host_id: string;
  phase: Phase;
  race_no: number;
  started_at: string | null;
  ends_at: string | null;
  finished_at: string | null;
  winner_player_id: string | null;
  finish_reason: FinishReason | null;
  created_at: string;
}

export interface Player {
  id: string;
  room_id: string;
  user_id: string;
  name: string;
  slot: Slot | null;
  queue_pos: number;
  distance: number;
  last_seq: number;
  wins: number;
  joined_at: string;
}

export interface PeekResult {
  status: 'not_found' | 'closed' | 'open';
  room_id?: string;
  phase?: Phase;
  is_host?: boolean;
  player_id?: string | null;
}

export interface ShakeResult {
  accepted: boolean;
  duplicate?: boolean;
  reason?: 'spectator' | 'not_racing' | 'countdown' | 'time_up';
  distance?: number;
  seq?: number;
  won?: boolean;
}

export interface HostUser {
  id: string;
  email: string | null;
}

export type ConnStatus = 'connecting' | 'online' | 'offline';

export interface RoomHandlers {
  onRoom(room: Room): void;
  onPlayer(player: Player): void;
  onPlayerDeleted(id: string): void;
  onStatus(status: 'connected' | 'disconnected'): void;
}

export interface Backend {
  mode: 'supabase' | 'demo';
  // Ведущий
  /** Сессия ведущего без почты: создаёт анонимного пользователя при первом заходе. */
  ensureHost(): Promise<HostUser>;
  getHostUser(): Promise<HostUser | null>;
  onHostAuthChange(cb: (u: HostUser | null) => void): () => void;
  hostSignIn(email: string, password: string): Promise<void>;
  hostSignUp(email: string, password: string): Promise<{ needsConfirm: boolean }>;
  hostSignOut(): Promise<void>;
  createRoom(): Promise<Room>;
  listMyRooms(): Promise<Room[]>;
  getHostRoomByCode(code: string): Promise<Room | null>;
  startRace(roomId: string): Promise<void>;
  stopRace(roomId: string): Promise<void>;
  nextPair(roomId: string): Promise<void>;
  closeRoom(roomId: string): Promise<void>;
  removePlayer(playerId: string): Promise<void>;
  // Гость
  ensureGuest(): Promise<string>;
  peekRoom(code: string): Promise<PeekResult>;
  joinRoom(code: string, name: string | null): Promise<Player>;
  submitShake(roomId: string, raceNo: number, seq: number, amount: number): Promise<ShakeResult>;
  // Общее
  currentUserId(): Promise<string | null>;
  fetchState(roomId: string): Promise<{ room: Room | null; players: Player[] }>;
  finishRace(roomId: string): Promise<void>;
  serverNow(): Promise<number>;
  subscribe(roomId: string, h: RoomHandlers): () => void;
}

export const RACE_SECONDS = 20;
