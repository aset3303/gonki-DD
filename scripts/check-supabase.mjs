// Проверка базы Supabase: права доступа (RLS) и игровая логика.
// Запуск:  node scripts/check-supabase.mjs
// Ведущий и гости входят анонимно, скрипт сам создаёт комнату и проходит полный цикл.
// Каждый запуск создаёт несколько анонимных пользователей-гостей (их видно в Authentication → Users).
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^\s*[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
const URL_ = env.VITE_SUPABASE_URL;
const KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;
const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};
const client = () => createClient(URL_, KEY, { auth: { storage: mem(), persistSession: true, autoRefreshToken: false } });

let pass = 0;
let fail = 0;
function check(name, ok, extra = '') {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ' — ' + extra : ''}`);
}
const errOf = (r) => r.error?.message ?? '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function anonGuest() {
  const c = client();
  const { data, error } = await c.auth.signInAnonymously();
  if (error) throw new Error('Анонимный вход: ' + error.message);
  return { c, uid: data.user.id };
}

console.log(`Проект: ${URL_}\n`);

// --- без входа ---
const nobody = client();
check('Без входа: чтение rooms запрещено', !!(await nobody.from('rooms').select('id')).error);
check('Без входа: вызов join_room запрещён', !!(await nobody.rpc('join_room', { p_code: 'AAAAAA' })).error);

// --- гости ---
const g1 = await anonGuest();
const g2 = await anonGuest();
const g3 = await anonGuest();
check('Анонимный вход гостя работает', !!g1.uid && !!g2.uid);

let r = await g1.c.rpc('peek_room', { p_code: 'ZZZZZZ' });
check('Неверный код → not_found', r.data?.status === 'not_found', errOf(r));
r = await g1.c.rpc('join_room', { p_code: 'ZZZZZZ', p_name: 'X' });
check('Вход в несуществующую комнату → ROOM_NOT_FOUND', errOf(r).includes('ROOM_NOT_FOUND'), errOf(r));
r = await g1.c.from('rooms').insert({ code: 'HACKED', host_id: g1.uid });
check('Прямая вставка в rooms запрещена', !!r.error, errOf(r));
r = await g1.c.from('players').update({ distance: 100 }).neq('id', '00000000-0000-0000-0000-000000000000').select();
check('Прямое изменение players запрещено', !!r.error || (r.data ?? []).length === 0, errOf(r));
r = await g1.c.rpc('start_race', { p_room_id: '00000000-0000-0000-0000-000000000000' });
check('start_race на чужую/несуществующую комнату отклонён', !!r.error, errOf(r));
r = await g1.c.rpc('server_now');
check('server_now работает', !!r.data && !r.error, errOf(r));

// --- полный цикл с ведущим (ведущий тоже входит анонимно) ---
{
  const { c: host } = await anonGuest();
  r = await host.rpc('create_room');
  check('Ведущий (анонимно) создаёт комнату', !!r.data?.code, errOf(r));
  if (!r.data) {
    console.log('\nℹ️  Выполните в SQL Editor миграцию supabase/migrations/20261208000004_host_without_login.sql и запустите проверку снова.');
  } else {
    const room = r.data;
    const code = room.code;

    r = await g1.c.rpc('join_room', { p_code: code, p_name: 'Тест Синий' });
    const p1 = r.data;
    check('Гость 1 вошёл → blue', p1?.slot === 'blue', errOf(r));
    r = await g2.c.rpc('join_room', { p_code: code, p_name: null });
    const p2 = r.data;
    check('Гость 2 без имени → «Гость N», red', p2?.slot === 'red' && /^Гость \d+$/.test(p2?.name ?? ''), JSON.stringify(p2?.name));
    r = await g1.c.rpc('join_room', { p_code: code, p_name: null });
    check('Повторный вход гостя 1 → та же запись', r.data?.id === p1.id, errOf(r));
    r = await host.from('players').select('id').eq('room_id', room.id);
    check('В комнате ровно 2 игрока (нет дубликата)', r.data?.length === 2, `${r.data?.length}`);

    r = await g3.c.from('rooms').select('id').eq('id', room.id);
    check('Посторонний гость не видит комнату', (r.data ?? []).length === 0, errOf(r));
    r = await g3.c.from('players').select('id').eq('room_id', room.id);
    check('Посторонний гость не видит игроков', (r.data ?? []).length === 0, errOf(r));
    r = await g1.c.from('players').select('id').eq('room_id', room.id);
    check('Участник видит игроков своей комнаты', r.data?.length === 2, errOf(r));

    r = await g1.c.rpc('start_race', { p_room_id: room.id });
    check('Гость не может запустить заезд → NOT_HOST', errOf(r).includes('NOT_HOST'), errOf(r));
    r = await host.rpc('join_room', { p_code: code, p_name: 'host' });
    check('Ведущий не может войти гостем → HOST_CANNOT_JOIN', errOf(r).includes('HOST_CANNOT_JOIN'), errOf(r));

    r = await host.rpc('start_race', { p_room_id: room.id });
    check('Ведущий запускает заезд', r.data?.phase === 'racing', errOf(r));
    const raceNo = r.data.race_no;

    r = await g1.c.rpc('submit_shake', { p_room_id: room.id, p_race_no: raceNo, p_seq: 1, p_amount: 5 });
    check('Тряска до старта (отсчёт) не засчитана', r.data?.reason === 'countdown', JSON.stringify(r.data ?? r.error));

    r = await g3.c.rpc('join_room', { p_code: code, p_name: 'Опоздавший' });
    check('Вход во время заезда → болельщик (slot = null)', r.data && r.data.slot === null, errOf(r));
    r = await g3.c.rpc('submit_shake', { p_room_id: room.id, p_race_no: raceNo, p_seq: 1, p_amount: 5 });
    check('Болельщик не может трясти', r.data?.reason === 'spectator', JSON.stringify(r.data ?? r.error));

    await sleep(4200); // старт через 3.5 c
    r = await g1.c.rpc('submit_shake', { p_room_id: room.id, p_race_no: raceNo, p_seq: 1, p_amount: 4 });
    check('Тряска после старта засчитана', r.data?.accepted && Math.abs(r.data.distance - 4) < 0.01, JSON.stringify(r.data ?? r.error));
    r = await g1.c.rpc('submit_shake', { p_room_id: room.id, p_race_no: raceNo, p_seq: 1, p_amount: 4 });
    check('Повтор с тем же seq не засчитан дважды', r.data?.duplicate && Math.abs(r.data.distance - 4) < 0.01, JSON.stringify(r.data));
    r = await g1.c.rpc('submit_shake', { p_room_id: room.id, p_race_no: raceNo, p_seq: 2, p_amount: 15 });
    check('Скорость ограничена сервером (12 %/с + 3)', r.data?.distance < 15, `дистанция ${r.data?.distance?.toFixed(2)}`);

    // одновременные отправки обоих гонщиков — победитель только один
    for (let i = 0; i < 12; i++) {
      await sleep(900);
      await Promise.all([
        g1.c.rpc('submit_shake', { p_room_id: room.id, p_race_no: raceNo, p_seq: 3 + i, p_amount: 15 }),
        g2.c.rpc('submit_shake', { p_room_id: room.id, p_race_no: raceNo, p_seq: 1 + i, p_amount: 15 }),
      ]);
      const st = await host.from('rooms').select('phase').eq('id', room.id).single();
      if (st.data?.phase === 'finished') break;
    }
    r = await host.from('rooms').select('*').eq('id', room.id).single();
    check('Заезд завершён на финише', r.data?.phase === 'finished' && r.data?.finish_reason === 'finish_line', `${r.data?.phase}/${r.data?.finish_reason}`);
    const ps = (await host.from('players').select('*').eq('room_id', room.id)).data ?? [];
    check('Ровно один победитель, wins учтён 1 раз', ps.reduce((s, p) => s + p.wins, 0) === 1 && !!r.data?.winner_player_id);

    r = await g1.c.rpc('submit_shake', { p_room_id: room.id, p_race_no: raceNo, p_seq: 99, p_amount: 5 });
    check('После финиша тряска не принимается', r.data?.reason === 'not_racing', JSON.stringify(r.data));

    r = await host.rpc('next_pair', { p_room_id: room.id });
    const after = (await host.from('players').select('name,slot').eq('room_id', room.id)).data ?? [];
    check('«Следующая пара»: опоздавший стал гонщиком', after.some((p) => p.name === 'Опоздавший' && p.slot), JSON.stringify(after));

    r = await host.rpc('close_room', { p_room_id: room.id });
    check('Ведущий закрывает комнату', r.data?.phase === 'closed', errOf(r));
    r = await g2.c.rpc('peek_room', { p_code: code });
    check('Гость видит «комната закрыта»', r.data?.status === 'closed', JSON.stringify(r.data));
  }
}

console.log(`\nИтог: ${pass} ✅, ${fail} ❌`);
process.exit(fail ? 1 : 0);
