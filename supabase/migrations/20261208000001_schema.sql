-- =====================================================================
-- Гонка Санта Клаусов — 1/3: таблицы и права доступа (RLS)
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Комнаты
-- ---------------------------------------------------------------------
create table if not exists public.rooms (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  host_id          uuid not null references auth.users (id) on delete cascade,
  -- lobby    — ждём игроков / между заездами
  -- racing   — идёт заезд (включая отсчёт 3-2-1 до started_at)
  -- finished — заезд закончен, показан результат
  -- closed   — ведущий закрыл комнату
  phase            text not null default 'lobby'
                   check (phase in ('lobby', 'racing', 'finished', 'closed')),
  race_no          integer not null default 0,
  started_at       timestamptz,          -- момент «СТАРТ!» (после отсчёта)
  ends_at          timestamptz,          -- started_at + 20 секунд
  finished_at      timestamptz,
  winner_player_id uuid,
  finish_reason    text check (finish_reason in ('finish_line', 'time', 'draw', 'stopped')),
  guest_counter    integer not null default 0,   -- для имён «Гость N»
  queue_counter    integer not null default 0,   -- порядок очереди
  created_at       timestamptz not null default now()
);

create index if not exists rooms_host_idx on public.rooms (host_id, created_at desc);

-- ---------------------------------------------------------------------
-- Участники (гости). Один пользователь = одна запись в комнате.
-- ---------------------------------------------------------------------
create table if not exists public.players (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references public.rooms (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 24),
  slot          text check (slot in ('blue', 'red')),   -- null = болельщик в очереди
  queue_pos     integer not null,
  distance      double precision not null default 0 check (distance >= 0 and distance <= 100),
  last_seq      integer not null default 0,              -- защита от повторной отправки
  last_shake_at timestamptz,
  wins          integer not null default 0,
  joined_at     timestamptz not null default now(),
  constraint players_room_user_uniq unique (room_id, user_id)
);

-- В одной комнате может быть только один синий и один красный Санта
create unique index if not exists players_slot_uniq
  on public.players (room_id, slot) where slot is not null;
create index if not exists players_room_idx on public.players (room_id, queue_pos);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'rooms_winner_fk') then
    alter table public.rooms
      add constraint rooms_winner_fk foreign key (winner_player_id)
      references public.players (id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.rooms   enable row level security;
alter table public.players enable row level security;

-- security definer, чтобы политики не вызывали друг друга рекурсивно
create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.players
    where room_id = p_room_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_room_host(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.rooms
    where id = p_room_id and host_id = auth.uid()
  );
$$;

revoke all on function public.is_room_member(uuid) from public, anon;
revoke all on function public.is_room_host(uuid)   from public, anon;
grant execute on function public.is_room_member(uuid) to authenticated;
grant execute on function public.is_room_host(uuid)   to authenticated;

drop policy if exists rooms_select on public.rooms;
create policy rooms_select on public.rooms
  for select to authenticated
  using (host_id = auth.uid() or public.is_room_member(id));

drop policy if exists players_select on public.players;
create policy players_select on public.players
  for select to authenticated
  using (public.is_room_member(room_id) or public.is_room_host(room_id));

-- Прямые изменения запрещены: всё меняется только через RPC-функции
-- (они проверяют роль, этап игры и защищают от двойного учёта).
revoke insert, update, delete, truncate on public.rooms   from anon, authenticated;
revoke insert, update, delete, truncate on public.players from anon, authenticated;
revoke all on public.rooms   from anon;
revoke all on public.players from anon;
grant select on public.rooms   to authenticated;
grant select on public.players to authenticated;
