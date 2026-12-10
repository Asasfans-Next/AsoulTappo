// How much of the server holds each photocard (GET /api/photocards/holders), for the album and the card looked at.
// Read when either opens and kept FRESH_MS; a server without the count, or no answer, shows no shares at all.
import { shallowRef } from "vue";
import { STANDALONE } from "../edition";
import type { PhotoHolders } from "../net/api";
import { toHttpBase } from "../net/protocol";
import type { PhotoItem } from "../photocards";
import { loadPhotoHolders } from "./player";
import { settings } from "./settings";

/** The server counts again at most every 300 seconds. */
export const FRESH_MS = 5 * 60_000;

/** The latest count; null before it, without one, and after a request that failed. */
export const photoHolders = shallowRef<PhotoHolders | null>(null);

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isCounts = (v: unknown): v is Record<string, number> =>
  !!v && typeof v === "object" && Object.values(v).every(isCount);

/** [v] when it is a count of holders as the server sends one, else null. */
export function readHolders(v: unknown): PhotoHolders | null {
  if (!v || typeof v !== "object") return null;
  const { at, series } = v as Partial<PhotoHolders>;
  if (!isCount(at) || !series || typeof series !== "object") return null;
  const ok = Object.values(series).every((s) =>
    !!s && typeof s === "object" && isCount(s.collectors) && isCounts(s.cards) && (s.signed === undefined || isCounts(s.signed)));
  return ok ? (v as PhotoHolders) : null;
}

let asked: { server: string; at: number; pending: Promise<void> } | null = null;

/** Asks for the count unless one for this server was asked for within FRESH_MS. */
export function refreshPhotoHolders(now = Date.now()): Promise<void> {
  if (STANDALONE) return Promise.resolve();
  const server = toHttpBase(settings.serverUrl);
  if (asked && asked.server === server && now - asked.at < FRESH_MS) return asked.pending;
  if (asked?.server !== server) photoHolders.value = null;
  const mine: { server: string; at: number; pending: Promise<void> } = {
    server, at: now,
    pending: loadPhotoHolders().then((h) => {
      if (asked === mine) photoHolders.value = readHolders(h);
    }),
  };
  asked = mine;
  return mine.pending;
}

/** Tests: forgets the count and when it was asked for. */
export function resetPhotoHolders(): void {
  asked = null;
  photoHolders.value = null;
}

/**
 * The part of the series' collectors that hold [item], its signed version for a signed card; null when the count does
 * not cover its series. A card the count leaves out is held by none.
 */
export function holderShare(holders: PhotoHolders | null, item: PhotoItem): number | null {
  const s = holders?.series[item.series];
  if (!s) return null;
  const n = (item.kind === "sign" ? s.signed?.[item.card] : s.cards[item.card]) ?? 0;
  return s.collectors > 0 ? Math.min(1, n / s.collectors) : 0;
}

/** A share as a percent: "none" when nobody holds it, "few" above 0 and under 1%, else rounded. */
export function sharePercent(share: number): { kind: "none" | "few" | "some"; percent: number } {
  const percent = share * 100;
  if (share <= 0) return { kind: "none", percent: 0 };
  if (percent < 1) return { kind: "few", percent };
  return { kind: "some", percent: Math.round(percent) };
}

/** The line under 已拥有 in the card looked at; the share is of the series' collectors. */
export function shareLine(share: number): string {
  const p = sharePercent(share);
  return p.kind === "none" ? "收藏这一期的人里还没人拥有"
    : p.kind === "few" ? "收藏这一期的人里不到 1% 拥有" : `收藏这一期的人里 ${p.percent}% 拥有`;
}

/** The figure under a card in the album. */
export function shareFigure(share: number): string {
  const p = sharePercent(share);
  return p.kind === "none" ? "0%" : p.kind === "few" ? "<1%" : `${p.percent}%`;
}
