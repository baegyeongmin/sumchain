import { useEffect, useRef, useState } from 'react';

export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const fmt = (n: number): string => n.toLocaleString('en-US');

export const fmtDur = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
};

/** Animated number that eases from its previous value (or `start`) to `value`. */
export const useCountUp = (value: number, ms: number, start = value): number => {
  const [shown, setShown] = useState(start);
  const cur = useRef(start);
  useEffect(() => {
    const from = cur.current;
    if (from === value) return;
    const dur = reducedMotion() ? 0 : ms;
    const t0 = performance.now();
    let raf = 0;
    const step = () => {
      const k = dur ? Math.min(1, (performance.now() - t0) / dur) : 1;
      cur.current = Math.round(from + (value - from) * (1 - (1 - k) ** 3));
      setShown(cur.current);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
};

export const useNow = (everyMs: number): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
};
