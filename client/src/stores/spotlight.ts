// The launch spotlight: a release's new skins, shown once per device when the panel opens.
//
// It is written nowhere but in the skin list (scripts/asset_catalog.py SKINS): the skins sharing the newest `since`
// are the spotlight, titled with their series (新皮肤 when they come from different ones). Shipping skins with a later `since` makes the next one; older batches
// never show again, and a fresh install sees the newest batch once. Closing it is remembered with the server
// announcements (`skins:<since>` in the same read list), so a test build of the release shows it too.
//
// A batch of one series in SIGNAL_SERIES takes the panel over instead (SignalSpotlight.vue): it waits for the update
// reward and for its pool to run, seems an ordinary dialog until it is touched, then the signal breaks in and the
// panel goes dark into the pool's film.
//
// A batch a limited pool keeps to itself (the economy's `held`) that has not started yet waits for it too: the server
// may be told of the pool before it runs, and its 去共鸣 would find the skins nowhere. Which pool keeps them is known
// from the economy this version asked for (an older version's leaves the pool out), so the online edition waits a little
// for that first, holding the update reward back meanwhile.
import { computed, ref, watch } from "vue";
import { manifest, skinSeries } from "../manifest";
import { isHeld, poolNow, runningBanners } from "../resonance";
import { compareVersions } from "../semver";
import { STANDALONE } from "../edition";
import { APP_VERSION } from "../version";
import { economyVersion } from "./economy";
import { agreed } from "../legal/consent";
import { noticeBoardShown, noticeSeen, readNotice, updateDialogOpen } from "./update";

export interface Spotlight { id: string; title: string; skins: string[]; signal?: true; invite?: true }

/** Series whose new skins take the panel over. */
export const SIGNAL_SERIES = new Set(["Aulos"]);
/** Series whose new skins are an invitation to the show: its key visual over warm paper (SkinSpotlight.vue). */
export const INVITE_SERIES = new Set(["好戏开场"]);

export function spotlightOf(skins: readonly { name: string; series?: string; since?: string }[]): Spotlight | null {
  const newest = skins.reduce<string | undefined>(
    (top, s) => (s.since && (!top || (compareVersions(s.since, top) ?? 0) > 0) ? s.since : top), undefined);
  if (!newest) return null;
  const batch = skins.filter((s) => s.since && compareVersions(s.since, newest) === 0);
  const seriesOf = (s: { name: string; series?: string }) => s.series ?? skinSeries(s.name);
  const series = new Set(batch.map(seriesOf));
  const title = series.size === 1 ? seriesOf(batch[0]!) : "新皮肤";
  return {
    id: `skins:${newest}`, title, skins: batch.map((s) => s.name),
    ...(SIGNAL_SERIES.has(title) ? { signal: true as const } : {}), ...(INVITE_SERIES.has(title) ? { invite: true as const } : {}),
  };
}

export const spotlight = spotlightOf(manifest.skins);
/** Not closed on this device yet. */
export const spotlightUnread = computed(() => !!spotlight && !noticeSeen(spotlight.id));
/** How long it waits for this version's economy before going by what is on hand (offline, say), from when it is asked
 *  for: the terms and the statement agreed to (the save's status first, then the economy: two requests' timeouts). */
const ECONOMY_WAIT_MS = 20_000;
const economyWaited = ref(false);
let economyTimer: ReturnType<typeof setTimeout> | undefined;
watch(() => !STANDALONE && spotlightUnread.value && agreed.value && economyVersion.value !== APP_VERSION && !economyWaited.value,
  (waiting) => {
    clearTimeout(economyTimer);
    economyTimer = waiting ? setTimeout(() => (economyWaited.value = true), ECONOMY_WAIT_MS) : undefined;
  }, { immediate: true });
/** Whether the batch's skins are kept for a limited pool is known. */
export const spotlightKnown = computed(() => STANDALONE || economyVersion.value === APP_VERSION || economyWaited.value);
/** Ticks the pools' clock (the same as the resonance page's) to the half minute while the batch waits for its pool. */
const CLOCK_MS = 30_000;
/** Its skins are kept for a limited pool that has not started. */
export const spotlightWaits = computed(() => {
  if (!spotlight || !spotlightKnown.value) return false;
  const ids = spotlight.skins.map((name) => `char:${name}`);
  const running = runningBanners(poolNow.value);
  return ids.some(isHeld) && !running.some((b) => ids.some((id) => b.items.includes(id)));
});
let clockTimer: ReturnType<typeof setInterval> | undefined;
watch(() => spotlightUnread.value && spotlightWaits.value, (waiting) => {
  clearInterval(clockTimer);
  clockTimer = undefined;
  if (!waiting) return;
  // The clock may have stood still since the page last read it: the pool may be running already.
  poolNow.value = Date.now();
  clockTimer = setInterval(() => (poolNow.value = Date.now()), CLOCK_MS);
}, { immediate: true });
/** The takeover is on screen, from its first frame until the panel comes back on the pool's film. */
export const signalUp = ref(false);
/** It comes before the update reward: an ordinary one. The takeover comes after it. */
export const spotlightAhead = computed(() => spotlightUnread.value && !spotlight?.signal && !spotlightWaits.value);
/** Its turn: after the update dialog and the notice board; the takeover once it is up. */
export const spotlightShown = computed(() => spotlightUnread.value && !updateDialogOpen.value && !noticeBoardShown.value
  && (spotlight?.signal ? signalUp.value : spotlightKnown.value && !spotlightWaits.value));
export const readSpotlight = () => { if (spotlight) readNotice(spotlight.id); };
