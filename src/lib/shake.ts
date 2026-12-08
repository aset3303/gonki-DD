import { useEffect, useRef, useState } from 'react';

/**
 * Измеритель тряски.
 * Берём модуль ускорения без гравитации (или |a+g| − 9.81, если первого нет),
 * всё, что выше порога, превращаем в «проценты дистанции».
 * Активная тряска ≈ 6–9 %/с, т.е. финиш примерно за 12–16 секунд.
 * Сервер дополнительно ограничивает скорость (не больше 12 %/с).
 */
const THRESHOLD = 2.5; // м/с² — дрожание руки не считается
const GAIN = 0.6;
const MAX_POWER = 30;
const TAP_STEP = 0.9; // резервный режим без датчика

export type MotionStatus = 'checking' | 'need_permission' | 'active' | 'unsupported' | 'denied';

export class ShakeMeter {
  pending = 0;
  level = 0; // 0..1 для индикатора
  private lastT = 0;
  sawMotion = false;

  onMotion = (e: DeviceMotionEvent) => {
    const now = performance.now();
    const dt = this.lastT ? Math.min(0.1, Math.max(0.001, (now - this.lastT) / 1000)) : 0.016;
    this.lastT = now;
    let mag: number | null = null;
    const a = e.acceleration;
    if (a && a.x != null && a.y != null && a.z != null) {
      mag = Math.hypot(a.x, a.y, a.z);
    } else {
      const g = e.accelerationIncludingGravity;
      if (g && g.x != null && g.y != null && g.z != null) mag = Math.abs(Math.hypot(g.x, g.y, g.z) - 9.81);
    }
    if (mag == null) return;
    this.sawMotion = true;
    const power = Math.min(MAX_POWER, Math.max(0, mag - THRESHOLD));
    this.pending += power * dt * GAIN;
    this.level = this.level * 0.85 + Math.min(1, power / 18) * 0.15;
  };

  tap() {
    this.pending += TAP_STEP;
    this.level = Math.min(1, this.level + 0.3);
  }

  decay() {
    this.level *= 0.92;
  }

  take(): number {
    const v = this.pending;
    this.pending = 0;
    return v;
  }
}

type PermFn = () => Promise<'granted' | 'denied'>;
const permFn = (): PermFn | null => {
  const D = (typeof window !== 'undefined' ? (window as unknown as { DeviceMotionEvent?: { requestPermission?: PermFn } }).DeviceMotionEvent : undefined);
  return D && typeof D.requestPermission === 'function' ? D.requestPermission.bind(D) : null;
};

export function useShakeMeter() {
  const meter = useRef(new ShakeMeter()).current;
  const [status, setStatus] = useState<MotionStatus>('checking');

  useEffect(() => {
    window.addEventListener('devicemotion', meter.onMotion);
    const t = setTimeout(() => {
      if (meter.sawMotion) setStatus('active');
      else if (permFn()) setStatus('need_permission');
      else setStatus('unsupported');
    }, 1500);
    const iv = setInterval(() => {
      if (meter.sawMotion) setStatus('active');
      meter.decay();
    }, 200);
    return () => {
      window.removeEventListener('devicemotion', meter.onMotion);
      clearTimeout(t);
      clearInterval(iv);
    };
  }, [meter]);

  async function requestPermission() {
    const fn = permFn();
    if (!fn) return;
    try {
      const r = await fn();
      setStatus(r === 'granted' ? 'active' : 'denied');
    } catch {
      setStatus('denied');
    }
  }

  return { meter, status, requestPermission };
}

/** Не даём экрану телефона погаснуть во время игры. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    type WL = { release(): Promise<void> };
    const nav = navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<WL> } };
    let lock: WL | null = null;
    let cancelled = false;
    const acquire = () =>
      nav.wakeLock
        ?.request('screen')
        .then((l) => {
          if (cancelled) l.release();
          else lock = l;
        })
        .catch(() => undefined);
    acquire();
    const onVis = () => document.visibilityState === 'visible' && acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      lock?.release().catch(() => undefined);
    };
  }, [active]);
}
