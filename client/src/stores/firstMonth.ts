// The first month's confetti and gift in the panel (src/firstMonth.ts, panel/FirstMonthGift.vue). Each time the panel
// comes up and its opening queue (stores/guide.ts) is done: confetti across it on the first time of a China-time day,
// and the gift's dialog while the gift is not claimed and was not put away since the app started.
import { reactive, watch } from "vue";
import { STANDALONE } from "../edition";
import { CODE, chinaDay, claimRefusal, firstMonthShow } from "../firstMonth";
import { panelQueue } from "./guide";
import { noPark, parkTry } from "./park";
import { activeAccount, status } from "./player";
import { settings } from "./settings";
import { reducedMotion } from "./theme";

/** With confetti the dialog comes up this long after the bang. */
const AFTER_BANG_MS = 600;

export const firstMonth = reactive({
  open: false,
  /** claim: the gift's key; login: a guest save signs in first. */
  phase: "claim" as "claim" | "login",
  busy: false,
  /** Why the last claim did not go through. */
  note: "",
  /** Increments for each burst of confetti. */
  burst: 0,
});

/** Closed without claiming: not offered again until the app starts again, unless the save signs in for it. */
let putAway = false;
let openTimer: ReturnType<typeof setTimeout> | undefined;

function setOpen(up: boolean): void {
  firstMonth.open = up;
  panelQueue.firstMonth = up;
}

export function closeFirstMonth(): void {
  clearTimeout(openTimer);
  putAway = true;
  setOpen(false);
}

/**
 * Starts the watch: [active] is true while the panel can be seen, [ready] once its opening queue is done. Returns its
 * stop.
 */
export function startFirstMonth(active: () => boolean, ready: () => boolean): () => void {
  if (STANDALONE) return () => {};
  let checked = false;
  const stopShow = watch([active, ready, () => !!status.value], ([isActive, isReady, hasStatus]) => {
    if (!isActive) {
      checked = false;
      return;
    }
    if (checked || !isReady || !hasStatus || firstMonth.open) return;
    checked = true;
    const now = Date.now();
    const show = firstMonthShow(now, settings.firstMonthDays, settings.firstMonthClaimed || putAway, !noPark.value);
    if (!show) return;
    let wait = 0;
    if (show.confetti) {
      settings.firstMonthDays = [...settings.firstMonthDays, chinaDay(now)];
      if (!reducedMotion.value) {
        firstMonth.burst++;
        wait = AFTER_BANG_MS;
      }
    }
    if (!show.offer) return;
    firstMonth.phase = "claim";
    firstMonth.note = "";
    // Held in the queue from now, so nothing else comes up in the wait.
    panelQueue.firstMonth = true;
    if (wait) openTimer = setTimeout(() => setOpen(true), wait);
    else setOpen(true);
  }, { immediate: true });
  // Signed in from the settings page after the dialog asked for it: it comes back with its key.
  const stopLogin = watch(() => activeAccount()?.token, (token) => {
    if (!token || firstMonth.phase !== "login" || settings.firstMonthClaimed) return;
    firstMonth.phase = "claim";
    firstMonth.note = "";
    putAway = false;
    setOpen(true);
  });
  return () => {
    stopShow();
    stopLogin();
    clearTimeout(openTimer);
    setOpen(false);
  };
}

/** A guest save goes to the settings page to sign in; the dialog steps aside meanwhile. */
export function signInForFirstMonth(): void {
  clearTimeout(openTimer);
  setOpen(false);
}

/** Claims the gift: the coins paid, 0 when it did not go through. */
export async function claimFirstMonth(): Promise<number> {
  if (firstMonth.busy) return 0;
  firstMonth.busy = true;
  firstMonth.note = "";
  const r = await parkTry<{ redeemed: { shards: number; coins: number } }>("POST", "/api/redeem", { code: CODE });
  firstMonth.busy = false;
  if (r.ok) {
    settings.firstMonthClaimed = true;
    setOpen(false);
    return r.data.redeemed.coins;
  }
  switch (claimRefusal(r.error.code)) {
    case "claimed":
      settings.firstMonthClaimed = true;
      setOpen(false);
      break;
    case "login":
      firstMonth.phase = "login";
      break;
    case "gone":
      closeFirstMonth();
      break;
    default:
      firstMonth.note = r.error.status === 0 ? "没连上服务器" : (r.error.message || "领取失败");
  }
  return 0;
}
