import type { AudioSourceKind, PerformanceDTO } from "./asfm";
import { reactive } from "vue";
import { loadLyrics, pickLyricsSyncSource } from "./lyrics";
import { settings, type SourcePreference } from "./settings-store";

const STUDIO_ORDER: readonly AudioSourceKind[] = ["netease_studio", "netease", "bilibili"];
const LIVE_ORDER: readonly AudioSourceKind[] = ["netease", "bilibili", "netease_studio"];

export const LYRICS_DECISION_TIMEOUT_MS = 2500;

type Decision = AudioSourceKind | "none" | "pending";

export const sourceDecisions = reactive<Record<string, Decision>>({});
/** Decisions kept, the oldest let go first (they are made for the current and the next song only, and sent to the
 *  panel with the player's state). */
const DECISIONS_KEPT = 100;

function forgetOldDecisions(): void {
  const ids = Object.keys(sourceDecisions);
  for (const id of ids.slice(0, ids.length - DECISIONS_KEPT)) if (sourceDecisions[id] !== "pending") delete sourceDecisions[id];
}

export function baseSourceOrder(pref: SourcePreference): readonly AudioSourceKind[] {
  return pref === "live" ? LIVE_ORDER : STUDIO_ORDER;
}

export function preferredSourceOrder(perfId: string): readonly AudioSourceKind[] {
  const pref = settings.sourcePreference;
  const base = baseSourceOrder(pref);
  if (pref !== "lyrics") return base;
  const decision = sourceDecisions[perfId];
  if (!decision || decision === "none" || decision === "pending") return base;
  return [decision, ...base.filter((kind) => kind !== decision)];
}

export function isSourceDecisionPending(perfId: string): boolean {
  return settings.sourcePreference === "lyrics" && sourceDecisions[perfId] === "pending";
}

export function lyricsSourceDecision(perfId: string): Decision | undefined {
  return sourceDecisions[perfId];
}

/** Picks between the studio and the live version on NetEase by their timed lyrics; the sources after those (AS CDN,
 *  Bilibili) keep their place. */
export function ensureLyricsSourceDecision(
  perf: PerformanceDTO,
  sources: readonly AudioSourceKind[],
  signal?: AbortSignal,
): void {
  if (settings.sourcePreference !== "lyrics") return;
  const available = sources.filter((kind) => kind === "netease_studio" || kind === "netease");
  if (sourceDecisions[perf.id] !== undefined) return;
  forgetOldDecisions();
  if (!perf.hasLyrics || available.length <= 1) {
    sourceDecisions[perf.id] = "none";
    return;
  }
  sourceDecisions[perf.id] = "pending";

  // The timeout commits the default order even if a later response has timed lyrics.
  let settled = false;
  const finish = (decision: AudioSourceKind | "none") => {
    if (settled) return;
    settled = true;
    sourceDecisions[perf.id] = decision;
  };
  const timer = setTimeout(() => finish("none"), LYRICS_DECISION_TIMEOUT_MS);

  const cancel = () => {
    clearTimeout(timer);
    if (!settled) delete sourceDecisions[perf.id];
    settled = true;
  };
  signal?.addEventListener("abort", cancel, { once: true });

  void Promise.all(
    available.map(async (source) => ({ source, lyrics: await loadLyrics(perf.id, source, signal).catch(() => null) })),
  ).then((results) => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    finish(pickLyricsSyncSource(results, STUDIO_ORDER) ?? "none");
  });
}
