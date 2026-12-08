-- =====================================================================
-- Гонка Санта Клаусов — 3/3: Supabase Realtime
-- Изменения rooms и players рассылаются подписчикам с учётом RLS:
-- каждый видит только свою комнату.
-- =====================================================================

alter table public.rooms   replica identity full;
alter table public.players replica identity full;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'players'
  ) then
    alter publication supabase_realtime add table public.players;
  end if;
end $$;
