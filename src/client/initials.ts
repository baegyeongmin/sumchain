/** Deterministic initial + hue for players without a reachable Snoovatar. */
export const avatarFallback = (username: string): { letter: string; hue: number } => {
  let h = 0;
  for (const ch of username) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return { letter: (/[a-z0-9]/i.exec(username)?.[0] ?? '?').toUpperCase(), hue: h % 360 };
};
