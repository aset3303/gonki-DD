import { createDemoBackend } from './demoBackend';
import { createSupabaseBackend } from './supabaseBackend';
import type { Backend } from './types';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
// Подходит любое из двух имён: новый publishable-ключ или старый anon-ключ
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY)?.trim();

/** Без переменных окружения игра работает в локальном демо-режиме. */
export const IS_DEMO = !url || !key;

const cache: Partial<Record<'host' | 'guest', Backend>> = {};

export function getBackend(role: 'host' | 'guest'): Backend {
  if (!cache[role]) {
    cache[role] = IS_DEMO ? createDemoBackend(role) : createSupabaseBackend(url!, key!, role);
  }
  return cache[role]!;
}
