// All sounds are synthesized with Web Audio — no audio files.
import { lsGet, lsSet } from './platform';

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let muted = lsGet('sc:muted') === '1';

export const isMuted = (): boolean => muted;
export const setMuted = (m: boolean): void => {
  muted = m;
  lsSet('sc:muted', m ? '1' : '0');
};

/** Call from a user gesture (pointerdown / click). */
export const unlockAudio = (): void => {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      out = ctx.createGain();
      out.gain.value = 0.7;
      out.connect(ctx.destination);
    }
    resume();
  } catch {
    ctx = null;
  }
};

// iOS can leave the context 'suspended' or 'interrupted' (calls, app switch): retry whenever we can.
const resume = (): void => {
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => undefined);
};
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && resume());
  document.addEventListener('pointerdown', resume, true);
}

const tone = (freq: number, at: number, dur: number, type: OscillatorType, vol: number, freqTo = 0): void => {
  if (muted || !ctx || !out) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (freqTo) o.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.03);
};

// Major pentatonic from C4: any sequence of these sounds pleasant.
const PENTA = [0, 2, 4, 7, 9];
const note = (n: number): number => 261.63 * 2 ** ((12 * Math.floor(n / 5) + PENTA[n % 5]!) / 12);

export const tick = (sum: number, target: number): void =>
  tone(note(2 + Math.round((Math.min(sum, target * 1.5) / target) * 8)), 0, 0.09, 'triangle', 0.12);

export const ding = (): void => {
  tone(1046.5, 0.02, 0.35, 'sine', 0.1);
  tone(1568, 0.02, 0.4, 'sine', 0.05);
};

export const buzz = (): void => tone(150, 0, 0.2, 'sawtooth', 0.06, 80);

export const clear = (len: number): void => {
  for (let i = 0; i < Math.min(len, 12); i++) tone(note(5 + i), i * 0.055, 0.28, 'triangle', 0.11);
};

export const riser = (combo: number): void =>
  tone(220, 0, 0.4, 'sine', 0.07, 220 * 2 ** (0.6 + Math.min(combo, 10) / 5));

export const countdown = (sec: number): void => tone(sec <= 3 ? 1320 : 990, 0, 0.06, 'square', 0.04);

export const fanfare = (): void => {
  [0, 2, 4, 5].forEach((n, i) => tone(note(10 + n), i * 0.12, 0.5, 'triangle', 0.12));
  [10, 12, 14].forEach((n) => tone(note(n), 0.5, 0.9, 'sine', 0.06));
};

export const haptic = (pattern: number | number[]): void => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // unsupported
  }
};
