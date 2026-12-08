-- =====================================================================
-- Гонка Санта Клаусов — 2/3: RPC-функции игры
-- Все ошибки возвращаются кодами (ROOM_NOT_FOUND и т.п.),
-- клиент переводит их в понятные русские сообщения.
-- =====================================================================

-- Параметры игры
--   отсчёт перед стартом: 3.5 c
--   длительность заезда:  20 c
--   макс. скорость:       12 % дистанции в секунду (быстрее телефон не разгонит)

-- ---------------------------------------------------------------------
-- Время сервера (для синхронизации таймеров на всех экранах)
-- ---------------------------------------------------------------------
create or replace function public.server_now()
returns timestamptz
language sql stable
as $$ select now(); $$;

-- ---------------------------------------------------------------------
-- Внутренние помощники (недоступны клиентам)
-- ---------------------------------------------------------------------
create or replace function public._fill_slots(p_room_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_slot text;
  v_pid  uuid;
begin
  foreach v_slot in array array['blue', 'red'] loop
    if not exists (select 1 from players where room_id = p_room_id and slot = v_slot) then
      select id into v_pid
        from players
       where room_id = p_room_id and slot is null
       order by queue_pos
       limit 1;
      exit when v_pid is null;
      update players set slot = v_slot, distance = 0 where id = v_pid;
    end if;
  end loop;
end;
$$;

create or replace function public._host_room(p_room_id uuid)
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  v_room rooms;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  select * into v_room from rooms where id = p_room_id for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  if v_room.host_id <> auth.uid() then
    raise exception 'NOT_HOST';
  end if;
  return v_room;
end;
$$;

create or replace function public._finish(p_room_id uuid, p_reason text, p_winner uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update rooms
     set phase = 'finished',
         finish_reason = p_reason,
         winner_player_id = p_winner,
         finished_at = now()
   where id = p_room_id and phase = 'racing';
  if found and p_winner is not null then
    update players set wins = wins + 1 where id = p_winner;
  end if;
end;
$$;

-- Время вышло: побеждает тот, кто пробежал дальше
create or replace function public._finish_by_time(p_room_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_blue players;
  v_red  players;
begin
  select * into v_blue from players where room_id = p_room_id and slot = 'blue';
  select * into v_red  from players where room_id = p_room_id and slot = 'red';
  if v_blue.id is null or v_red.id is null then
    perform _finish(p_room_id, 'stopped', null);
  elsif abs(v_blue.distance - v_red.distance) < 0.05 then
    perform _finish(p_room_id, 'draw', null);
  elsif v_blue.distance > v_red.distance then
    perform _finish(p_room_id, 'time', v_blue.id);
  else
    perform _finish(p_room_id, 'time', v_red.id);
  end if;
end;
$$;

revoke all on function public._fill_slots(uuid)              from public, anon, authenticated;
revoke all on function public._host_room(uuid)               from public, anon, authenticated;
revoke all on function public._finish(uuid, text, uuid)      from public, anon, authenticated;
revoke all on function public._finish_by_time(uuid)          from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Ведущий: создать комнату (только НЕ анонимный пользователь)
-- ---------------------------------------------------------------------
create or replace function public.create_room()
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code     text;
  v_room     rooms;
  i          int;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'HOST_ONLY';
  end if;

  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    begin
      insert into rooms (code, host_id) values (v_code, v_uid) returning * into v_room;
      exit;
    exception when unique_violation then
      -- такой код уже занят — пробуем другой
    end;
  end loop;
  return v_room;
end;
$$;

-- ---------------------------------------------------------------------
-- Гость: узнать, что за комната по коду (до вступления)
-- ---------------------------------------------------------------------
create or replace function public.peek_room(p_code text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_room   rooms;
  v_player_id uuid;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  select * into v_room from rooms where code = upper(trim(p_code));
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select id into v_player_id from players where room_id = v_room.id and user_id = auth.uid();
  return jsonb_build_object(
    'status',    case when v_room.phase = 'closed' then 'closed' else 'open' end,
    'room_id',   v_room.id,
    'phase',     v_room.phase,
    'is_host',   v_room.host_id = auth.uid(),
    'player_id', v_player_id
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Гость: вступить в комнату (повторный вызов не создаёт дубликат)
-- ---------------------------------------------------------------------
create or replace function public.join_room(p_code text, p_name text default null)
returns public.players
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_room   rooms;
  v_player players;
  v_name   text;
  v_num    int;
  v_pos    int;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  -- блокируем комнату: одновременные входы обрабатываются по очереди
  select * into v_room from rooms where code = upper(trim(p_code)) for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  if v_room.phase = 'closed' then
    raise exception 'ROOM_CLOSED';
  end if;
  if v_room.host_id = v_uid then
    raise exception 'HOST_CANNOT_JOIN';
  end if;

  v_name := nullif(left(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), 24), '');

  select * into v_player from players where room_id = v_room.id and user_id = v_uid;
  if found then
    if v_name is not null and v_name <> v_player.name then
      update players set name = v_name where id = v_player.id returning * into v_player;
    end if;
    return v_player;
  end if;

  if (select count(*) from players where room_id = v_room.id) >= 100 then
    raise exception 'ROOM_FULL';
  end if;

  update rooms
     set guest_counter = guest_counter + 1,
         queue_counter = queue_counter + 1
   where id = v_room.id
  returning guest_counter, queue_counter into v_num, v_pos;

  insert into players (room_id, user_id, name, slot, queue_pos)
  values (v_room.id, v_uid, coalesce(v_name, 'Гость ' || v_num), null, v_pos)
  on conflict (room_id, user_id) do nothing
  returning * into v_player;

  -- во время заезда новичок встаёт в очередь, иначе занимает свободный цвет
  if v_room.phase <> 'racing' then
    perform _fill_slots(v_room.id);
  end if;

  select * into v_player from players where room_id = v_room.id and user_id = v_uid;
  return v_player;
end;
$$;

-- ---------------------------------------------------------------------
-- Ведущий: старт заезда (и реванш)
-- ---------------------------------------------------------------------
create or replace function public.start_race(p_room_id uuid)
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  v_room rooms;
begin
  v_room := _host_room(p_room_id);
  if v_room.phase not in ('lobby', 'finished') then
    raise exception 'BAD_PHASE';
  end if;

  perform _fill_slots(p_room_id);
  if (select count(*) from players where room_id = p_room_id and slot is not null) < 2 then
    raise exception 'NEED_TWO_PLAYERS';
  end if;

  update players
     set distance = 0, last_seq = 0, last_shake_at = null
   where room_id = p_room_id;

  update rooms
     set phase = 'racing',
         race_no = race_no + 1,
         started_at = now() + interval '3.5 seconds',
         ends_at    = now() + interval '23.5 seconds',
         finished_at = null,
         winner_player_id = null,
         finish_reason = null
   where id = p_room_id
  returning * into v_room;
  return v_room;
end;
$$;

-- ---------------------------------------------------------------------
-- Ведущий: остановить заезд досрочно (без победителя)
-- ---------------------------------------------------------------------
create or replace function public.stop_race(p_room_id uuid)
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  v_room rooms;
begin
  v_room := _host_room(p_room_id);
  if v_room.phase = 'racing' then
    perform _finish(p_room_id, 'stopped', null);
  end if;
  select * into v_room from rooms where id = p_room_id;
  return v_room;
end;
$$;

-- ---------------------------------------------------------------------
-- Ведущий: следующая пара (гонщики уходят в конец очереди)
-- ---------------------------------------------------------------------
create or replace function public.next_pair(p_room_id uuid)
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  v_room rooms;
  v_q    int;
begin
  v_room := _host_room(p_room_id);
  if v_room.phase not in ('lobby', 'finished') then
    raise exception 'BAD_PHASE';
  end if;

  v_q := v_room.queue_counter;
  update players set slot = null, distance = 0, queue_pos = v_q + 1
   where room_id = p_room_id and slot = 'blue';
  update players set slot = null, distance = 0, queue_pos = v_q + 2
   where room_id = p_room_id and slot = 'red';

  update rooms
     set queue_counter = v_q + 2,
         phase = 'lobby',
         winner_player_id = null,
         finish_reason = null,
         started_at = null,
         ends_at = null,
         finished_at = null
   where id = p_room_id;

  perform _fill_slots(p_room_id);
  select * into v_room from rooms where id = p_room_id;
  return v_room;
end;
$$;

-- ---------------------------------------------------------------------
-- Ведущий: убрать гостя (например, у него сел телефон)
-- ---------------------------------------------------------------------
create or replace function public.remove_player(p_player_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_player players;
  v_room   rooms;
begin
  select * into v_player from players where id = p_player_id;
  if not found then
    return;
  end if;
  v_room := _host_room(v_player.room_id);
  if v_room.phase = 'racing' and v_player.slot is not null then
    raise exception 'RACE_IN_PROGRESS';
  end if;
  delete from players where id = p_player_id;
  if v_room.phase <> 'racing' then
    perform _fill_slots(v_room.id);
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Ведущий: закрыть комнату
-- ---------------------------------------------------------------------
create or replace function public.close_room(p_room_id uuid)
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  v_room rooms;
begin
  v_room := _host_room(p_room_id);
  update rooms set phase = 'closed', finished_at = coalesce(finished_at, now())
   where id = p_room_id
  returning * into v_room;
  return v_room;
end;
$$;

-- ---------------------------------------------------------------------
-- Любой участник или ведущий: завершить заезд, если 20 секунд прошли.
-- Идемпотентно — можно звать с нескольких экранов одновременно.
-- ---------------------------------------------------------------------
create or replace function public.finish_race(p_room_id uuid)
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  v_room rooms;
begin
  if not (public.is_room_member(p_room_id) or public.is_room_host(p_room_id)) then
    raise exception 'NOT_A_MEMBER';
  end if;
  select * into v_room from rooms where id = p_room_id for update;
  if v_room.phase = 'racing' and now() >= v_room.ends_at then
    perform _finish_by_time(p_room_id);
    select * into v_room from rooms where id = p_room_id;
  end if;
  return v_room;
end;
$$;

-- ---------------------------------------------------------------------
-- Гонщик: засчитать тряску.
--   p_seq    — порядковый номер отправки; повтор с тем же номером
--              не засчитывается второй раз (идемпотентность)
--   p_amount — сколько процентов дистанции «натряс» телефон
-- Сервер ограничивает скорость: суммарно не больше 12 %/с с момента старта.
-- Комната блокируется FOR UPDATE, поэтому победитель может быть только один.
-- ---------------------------------------------------------------------
create or replace function public.submit_shake(
  p_room_id uuid,
  p_race_no integer,
  p_seq     integer,
  p_amount  double precision
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_room    rooms;
  v_p       players;
  v_elapsed double precision;
  v_cap     double precision;
  v_add     double precision;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select * into v_room from rooms where id = p_room_id for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  select * into v_p from players
   where room_id = p_room_id and user_id = auth.uid()
   for update;
  if not found then
    raise exception 'NOT_A_MEMBER';
  end if;

  if v_p.slot is null then
    return jsonb_build_object('accepted', false, 'reason', 'spectator');
  end if;
  if v_room.phase <> 'racing' or v_room.race_no <> p_race_no then
    return jsonb_build_object('accepted', false, 'reason', 'not_racing', 'distance', v_p.distance);
  end if;
  if now() < v_room.started_at then
    return jsonb_build_object('accepted', false, 'reason', 'countdown', 'distance', v_p.distance);
  end if;
  if now() >= v_room.ends_at then
    perform _finish_by_time(p_room_id);
    return jsonb_build_object('accepted', false, 'reason', 'time_up', 'distance', v_p.distance);
  end if;
  if p_seq is null or p_seq <= v_p.last_seq then
    -- уже засчитано раньше (повторная отправка)
    return jsonb_build_object('accepted', true, 'duplicate', true,
                              'distance', v_p.distance, 'seq', v_p.last_seq);
  end if;

  v_elapsed := extract(epoch from (now() - v_room.started_at));
  v_cap     := least(100, 12 * v_elapsed + 3);
  v_add     := least(greatest(coalesce(p_amount, 0), 0), 15, greatest(v_cap - v_p.distance, 0));

  update players
     set distance = case when distance + v_add >= 99.999 then 100 else distance + v_add end,
         last_seq = p_seq,
         last_shake_at = now()
   where id = v_p.id
  returning * into v_p;

  if v_p.distance >= 100 then
    perform _finish(p_room_id, 'finish_line', v_p.id);
  end if;

  return jsonb_build_object('accepted', true, 'distance', v_p.distance, 'seq', v_p.last_seq,
                            'added', v_add, 'won', v_p.distance >= 100);
end;
$$;

-- ---------------------------------------------------------------------
-- Права на вызов: только вошедшие пользователи (включая анонимных гостей)
-- ---------------------------------------------------------------------
revoke all on function public.server_now()                                   from public, anon;
revoke all on function public.create_room()                                  from public, anon;
revoke all on function public.peek_room(text)                                from public, anon;
revoke all on function public.join_room(text, text)                          from public, anon;
revoke all on function public.start_race(uuid)                               from public, anon;
revoke all on function public.stop_race(uuid)                                from public, anon;
revoke all on function public.next_pair(uuid)                                from public, anon;
revoke all on function public.remove_player(uuid)                            from public, anon;
revoke all on function public.close_room(uuid)                               from public, anon;
revoke all on function public.finish_race(uuid)                              from public, anon;
revoke all on function public.submit_shake(uuid, integer, integer, double precision) from public, anon;

grant execute on function public.server_now()                                to authenticated;
grant execute on function public.create_room()                               to authenticated;
grant execute on function public.peek_room(text)                             to authenticated;
grant execute on function public.join_room(text, text)                       to authenticated;
grant execute on function public.start_race(uuid)                            to authenticated;
grant execute on function public.stop_race(uuid)                             to authenticated;
grant execute on function public.next_pair(uuid)                             to authenticated;
grant execute on function public.remove_player(uuid)                         to authenticated;
grant execute on function public.close_room(uuid)                            to authenticated;
grant execute on function public.finish_race(uuid)                           to authenticated;
grant execute on function public.submit_shake(uuid, integer, integer, double precision) to authenticated;
