// Posters put together piece by piece (海报拼图): which ones this build and the server have, the pieces a save holds,
// and what the next pull promises. The server decides every pull (server/app/posters.py); what is worked out here only
// shows it.
import { manifest, type ManifestPoster } from "./manifest";
import type { PosterConfig } from "./stores/economy";

/** The posters of this build, in the manifest's order. */
export const posterList: readonly ManifestPoster[] = (manifest.posters ?? []).filter(
  (p) => p.cols > 0 && p.rows > 0 && p.width > 0 && p.height > 0,
);
export const getPoster = (id: string): ManifestPoster | undefined => posterList.find((p) => p.id === id);
export const posterItem = (id: string) => `poster:${id}`;
/** How many pieces it is cut into. */
export const pieceCount = (p: Pick<ManifestPoster, "cols" | "rows">) => p.cols * p.rows;

/** The posters [list] offers that this build has and that are open at [now], in the server's order. */
export function openPosters(list: readonly PosterConfig[] | undefined, now: number, posters = posterList): PosterConfig[] {
  if (!Array.isArray(list)) return [];
  return list.filter((c) => {
    const start = Date.parse(c.start);
    return posters.some((p) => p.id === c.id) && Number.isFinite(start) && start <= now;
  });
}

/** The pieces held, as the server writes them: bit i of byte i >> 3, low bit first, in base64. Missing bits are 0. */
export function decodeBits(b64: string, n: number): Uint8Array {
  const out = new Uint8Array(n);
  let bytes: string;
  try {
    bytes = atob(b64 ?? "");
  } catch {
    return out;
  }
  for (let i = 0; i < n; i++) {
    const byte = i >> 3;
    if (byte >= bytes.length) break;
    out[i] = (bytes.charCodeAt(byte) >> (i & 7)) & 1;
  }
  return out;
}
/** The same the other way, for tests and local states. */
export function encodeBits(held: ArrayLike<number | boolean>): string {
  const bytes = new Uint8Array(Math.ceil(held.length / 8));
  for (let i = 0; i < held.length; i++) if (held[i]) bytes[i >> 3]! |= 1 << (i & 7);
  return btoa(String.fromCharCode(...bytes));
}

/** The pieces that come one a pull. */
export const sureCount = (n: number, sure: number) => Math.min(n, Math.ceil(n * sure));

export interface PosterOdds {
  /** The chance the next pull gives a new piece, 0 to 1. */
  chance: number;
  /** Within how many pulls a new piece comes for certain, counting the next; 0 once it is whole. */
  sureIn: number;
  /** Every pull gives a new piece for now. */
  sure: boolean;
}
/** What the next pull promises with [have] of [n] pieces held and [dry] repeats in a row, by the rules of [cfg]. */
export function posterOdds(n: number, have: number, dry: number, cfg: Pick<PosterConfig, "sure" | "pity">): PosterOdds {
  if (have >= n) return { chance: 0, sureIn: 0, sure: false };
  const first = sureCount(n, cfg.sure);
  // At the end of the sure part the chance (N − have) / (N − sureCount) is 1 as well.
  if (have <= first || dry >= cfg.pity) return { chance: 1, sureIn: 1, sure: have < first };
  return { chance: (n - have) / (n - first), sureIn: Math.max(1, cfg.pity + 1 - dry), sure: false };
}

/** The most pulls the poster can take yet to be whole, at most [cap]: the server asks for the shards of that many. */
export function pullsLeft(n: number, have: number, dry: number, cfg: Pick<PosterConfig, "sure" | "pity">, cap = 10): number {
  const first = sureCount(n, cfg.sure);
  let pulls = 0;
  for (let h = have, d = dry; h < n && pulls < cap; h++, d = 0) pulls += h <= first ? 1 : Math.max(1, cfg.pity + 1 - d);
  return Math.min(cap, pulls);
}

/** The chance as the page writes it: whole percents, a decimal below 10. */
export function chanceText(chance: number): string {
  const p = chance * 100;
  if (p >= 99.95) return "100%";
  return `${p >= 10 ? Math.round(p) : +p.toFixed(1)}%`;
}
