const MESSAGES: Record<string, string> = {
  ROOM_NOT_FOUND: 'Комната не найдена. Проверьте ссылку или код комнаты.',
  ROOM_CLOSED: 'Эта комната уже закрыта ведущим.',
  ROOM_FULL: 'В комнате уже слишком много гостей.',
  HOST_CANNOT_JOIN: 'Это ваша комната — вы в ней ведущий. Откройте ссылку на телефоне гостя.',
  HOST_ONLY:
    'База ещё требует вход ведущего: выполните миграцию supabase/migrations/20261208000004_host_without_login.sql.',
  TOO_MANY_ROOMS: 'Слишком много комнат за час. Используйте уже созданную комнату.',
  NOT_HOST: 'Только ведущий может это сделать.',
  NOT_A_MEMBER: 'Вы не участник этой комнаты.',
  NOT_AUTHENTICATED: 'Нет входа в систему. Обновите страницу.',
  NEED_TWO_PLAYERS: 'Для старта нужны два игрока: Синий и Красный Санта.',
  BAD_PHASE: 'Сейчас это действие недоступно.',
  RACE_IN_PROGRESS: 'Нельзя убрать гонщика во время заезда. Сначала остановите заезд.',
};

export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
  for (const code of Object.keys(MESSAGES)) {
    if (raw.includes(code)) return MESSAGES[code];
  }
  if (/anonymous sign-ins are disabled/i.test(raw)) {
    return 'В Supabase не включён анонимный вход: Authentication → Sign In / Providers → «Allow anonymous sign-ins».';
  }
  if (/invalid login credentials/i.test(raw)) return 'Неверная почта или пароль.';
  if (/email not confirmed/i.test(raw)) return 'Почта не подтверждена. Откройте письмо от Supabase и нажмите ссылку.';
  if (/user already registered/i.test(raw)) return 'Такой аккаунт уже есть — нажмите «Войти».';
  if (/password should be at least/i.test(raw)) return 'Пароль слишком короткий (минимум 6 символов).';
  if (/failed to fetch|network|load failed/i.test(raw)) return 'Нет связи с сервером. Проверьте интернет.';
  if (/could not find the function|schema cache/i.test(raw)) {
    return 'В базе нет нужных функций — примените SQL-миграции из папки supabase/migrations.';
  }
  return raw || 'Неизвестная ошибка';
}
