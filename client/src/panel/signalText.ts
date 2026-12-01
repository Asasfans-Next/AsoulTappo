// Lettering garbled as by a broken signal (SignalSpotlight.vue): a line turns into another a few characters at a time,
// the rest of it noise.

/** What stands in for a character not come through yet. */
export const NOISE = "▓▒░█▚▞◢◣◤◥〓※#%&@¥≋∷";

/** `to` with its first `shown` characters come through and the rest noise, as long as the longer of `from` and `to`
 *  until it has all come through. */
export function garble(from: string, to: string, shown: number, rnd: () => number = Math.random): string {
  const a = [...from], b = [...to];
  if (shown >= b.length) return to;
  const len = Math.max(b.length, Math.round(a.length + (b.length - a.length) * (shown / b.length)));
  let out = "";
  for (let i = 0; i < len; i++) out += i < shown ? b[i] : NOISE[Math.floor(rnd() * NOISE.length)];
  return out;
}

/** The frames of `from` turning into `to` over `steps` frames: the first all noise, the last `to`. */
export function garbleFrames(from: string, to: string, steps: number, rnd: () => number = Math.random): string[] {
  const n = [...to].length;
  return Array.from({ length: steps }, (_, i) => garble(from, to, i === steps - 1 ? n : Math.floor((n * i) / steps), rnd));
}
