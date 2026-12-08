-- =====================================================================
-- Гонка Санта Клаусов — 4: ведущий без почты и пароля
-- Ведущий входит анонимно (как гость, но отдельной сессией в своём браузере).
-- Владелец комнаты — этот анонимный пользователь; управлять комнатой
-- может только он (проверка host_id = auth.uid() в RPC не меняется).
-- =====================================================================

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

  -- защита от спама: не больше 20 комнат на одного пользователя за час
  if (select count(*) from rooms where host_id = v_uid and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'TOO_MANY_ROOMS';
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
      -- код занят — пробуем другой
    end;
  end loop;
  return v_room;
end;
$$;

revoke all on function public.create_room() from public, anon;
grant execute on function public.create_room() to authenticated;
