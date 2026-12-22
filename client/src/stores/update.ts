// Update check and dual-track scheduler: full shell installer updates + incremental frontend OTA bundles.
// Release metadata comes from the room server (which mirrors GitHub releases so players without GitHub
// access still hear about updates). Non-forced updates stay quiet in the background and pre-download while
// idle instead of interrupting play with a modal dialog.
import { computed, effectScope, ref, watch } from "vue";
import type { Update } from "@tauri-apps/plugin-updater";
import {
  applyShellUpdate, getShellUpdateInfo, isPanelWindow, isTauri, openAboutLink, prepareOtaUpdate,
  prepareShellUpdate, revokeOtaVersions, writeLog,
} from "../composables/tauri";
import { agreed } from "../legal/consent";
import { Api, setShellVersionForApi, type Announcement, type ReleaseInfo } from "../net/api";
import { toHttpBase } from "../net/protocol";
import type { OtaReleaseOffer, ShellUpdateInfo, UpdateProgressEvent } from "../otaContract";
import { compareVersions, isNewer } from "../semver";
import { dayKey } from "./counter";
import { ddzInGame } from "./ddz";
import { linkPlaying } from "./parkLink";
import { clientOutdated } from "./outdated";
import { duelBusy } from "./room";
import { settings } from "./settings";
import { trustedOrigin } from "../net/trust";
import { APP_VERSION } from "../version";
import { STANDALONE } from "../edition";

/** Every installer, mirrored on the main site. Also listed in ABOUT_LINKS (src-tauri/src/lib.rs). */
export const DOWNLOAD_PAGE = "https://len5010.top/dynamics/download?app=tappo";
const GITHUB_TIMEOUT_MS = 15000;
const IDLE_POLL_MS = 15000;
const STAGED_EVENT = "update:staged";
const LINK_PLAYING_EVENT = "update:link-playing";

/** Runtime shell + OTA state from the Rust shell; null outside Tauri (effective shell version falls back to APP_VERSION). */
export const shellInfo = ref<ShellUpdateInfo | null>(null);
/** Whether the current `updateOffer` installs a full shell package or switches to an incremental frontend OTA bundle. */
export const updateKind = ref<"shell" | "ota">("shell");
/** Whether the offered update is already downloaded, verified, and staged on disk, ready to apply/relaunch. */
export const updateReady = ref(false);
/** Whether the currently running OTA bundle was remotely revoked and needs a restart to roll back. */
export const otaRevoked = ref(false);
/** Whether the currently selected OTA bundle is marked urgent. */
export const updateUrgent = ref(false);

export const updateOffer = ref<ReleaseInfo | null>(null);
export const updateDialogOpen = ref(false);
export const updateBusy = ref(false);
export const updateFailed = ref(false);
/** Download percent when the server reports a length. Null leaves the label indeterminate. */
export const updatePercent = ref<number | null>(null);
/** The check started from the settings page: running, nothing newer, or no answer from anywhere. */
export const checkState = ref<"idle" | "checking" | "latest" | "failed">("idle");

/** This version (or native shell) is below the server's minimum: the dialog stays until the update is installed. */
export const updateForced = ref(false);

// ---- announcements, read with the update check and kept on the notice board, one page each. The board opens by
// itself while one is due: not closed yet, or for a daily one, not closed today.
const SEEN_KEY = "asoultappo.notices.seen";
const SEEN_KEPT = 50;
/** Daily announcements: the China day each was last closed on. */
const DAILY_KEY = "asoultappo.notices.daily";
const DAY_ZONE = "Asia/Shanghai";
function loadSeen(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}
function loadDaily(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(DAILY_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}
const announcements = ref<Announcement[]>([]);
const seen = ref<string[]>(loadSeen());
const dailyClosed = ref<Record<string, string>>(loadDaily());
/** The board's pages: every announcement the server lists now, newest first (by date, then by list order). */
export const notices = computed<readonly Announcement[]>(() =>
  announcements.value.map((a, i) => ({ a, i }))
    .sort((x, y) => (y.a.since ?? 0) - (x.a.since ?? 0) || y.i - x.i)
    .map(({ a }) => a));
/**
 * The announcements due on this device, newest first. The day is read whenever the list comes again (every half
 * hour), so a new day brings a daily one back.
 */
export const dueNotices = computed<readonly Announcement[]>(() => {
  const today = dayKey();
  return notices.value.filter((a) => !seen.value.includes(a.id) && !(a.daily && dailyClosed.value[a.id] === today));
});
/** Opened from the top bar. */
const boardAsked = ref(false);
/** The notice board: opened from the top bar, or by itself while an announcement is due; the update dialog first. */
export const noticeBoardShown = computed(() =>
  !updateDialogOpen.value && notices.value.length > 0 && (boardAsked.value || dueNotices.value.length > 0));
export function openNoticeBoard(): void {
  boardAsked.value = true;
}
/** Closing the board closes every announcement due on it: for good, or until tomorrow for a daily one. */
export function closeNoticeBoard(): void {
  boardAsked.value = false;
  for (const notice of [...dueNotices.value]) closeNotice(notice);
}
function closeNotice(notice: Announcement): void {
  if (!notice.daily) {
    readNotice(notice.id);
    return;
  }
  const kept = Object.entries(dailyClosed.value).filter(([id]) => id !== notice.id).slice(-(SEEN_KEPT - 1));
  dailyClosed.value = Object.fromEntries([...kept, [notice.id, dayKey()]]);
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(dailyClosed.value));
  } catch { /* private mode */ }
}
// A fresh install starts with the backlog put away: every announcement listed when the first list arrives counts as
// read, the newest one aside. Kept until that list arrives, also over a restart (consent comes before the network).
const QUIET_KEY = "asoultappo.notices.quiet";
let quiet = (() => {
  try { return localStorage.getItem(QUIET_KEY) === "1"; } catch { return false; }
})();
/** Called on the first consent of this device: the announcements listed when the next list arrives are put away. */
export function quietBacklog(): void {
  quiet = true;
  try { localStorage.setItem(QUIET_KEY, "1"); } catch { /* private mode */ }
}
function putBacklogAway(): void {
  quiet = false;
  try { localStorage.removeItem(QUIET_KEY); } catch { /* private mode */ }
  for (const notice of notices.value.slice(1)) closeNotice(notice);
}

/** Whether this device has closed the announcement [id] for good; the launch spotlight keeps its id in the same list. */
export const noticeSeen = (id: string) => seen.value.includes(id);
/** Closes the announcement [id] for good: a daily one stops coming back. */
export function readNotice(id: string): void {
  seen.value = [...seen.value.filter((s) => s !== id), id].slice(-SEEN_KEPT);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen.value));
  } catch { /* private mode */ }
}
/** An announcement's date on the board: 11月15日, with the year when it is not this China year. */
export function noticeDate(since: number, now = Date.now()): string {
  const parts = (t: number) => Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: DAY_ZONE, year: "numeric", month: "numeric", day: "numeric" })
      .formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  const day = parts(since * 1000);
  const year = day.year === parts(now).year ? "" : `${day.year}年`;
  return `${year}${day.month}月${day.day}日`;
}
const isNotice = (a: unknown): a is Announcement => {
  const n = a as Partial<Announcement> | null;
  return typeof n?.id === "string" && typeof n.title === "string" && typeof (n.body ?? "") === "string"
    && (n.daily === undefined || typeof n.daily === "boolean") && (n.since === undefined || typeof n.since === "number");
};

const isHttps = (v: unknown): v is string => typeof v === "string" && v.startsWith("https://");
const isSize = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
/** Keeps the picture, button label and link only in the shape the board can show; older servers send none. */
function noticeExtras(a: Announcement): Pick<Announcement, "image" | "buttonLabel" | "url"> {
  const img = a.image as Partial<NonNullable<Announcement["image"]>> | null | undefined;
  return {
    image: img && isHttps(img.url) && isSize(img.width) && isSize(img.height)
      ? { url: img.url, width: img.width, height: img.height }
      : null,
    buttonLabel: typeof a.buttonLabel === "string" ? a.buttonLabel : "",
    url: isHttps(a.url) ? a.url : null,
  };
}

const isOtaOffer = (b: unknown): b is OtaReleaseOffer => {
  const o = b as Partial<OtaReleaseOffer> | null;
  return !!o && typeof o === "object"
    && typeof o.version === "string" && o.version.trim().length > 0
    && typeof o.baseShellVersion === "string" && o.baseShellVersion.trim().length > 0
    && typeof o.baseBuildId === "string" && o.baseBuildId.trim().length > 0
    && (o.notes === undefined || typeof o.notes === "string")
    && (o.urgent === undefined || typeof o.urgent === "boolean")
    && (o.urls === undefined || (Array.isArray(o.urls) && o.urls.every((u) => typeof u === "string")));
};

const cleanVersion = (v: string): string => v.trim().replace(/^v/, "").split("+")[0] ?? v.trim();
const sameVersion = (a: string | null | undefined, b: string | null | undefined): boolean => {
  if (!a || !b) return false;
  return a === b || cleanVersion(a) === cleanVersion(b) || compareVersions(a, b) === 0;
};
const describeError = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/** The panel window tells the desk window while an official park link match is in play there. */
const remoteLinkPlaying = ref(false);

/** Whether the player is idle for background update pre-download (not in active ddz, official link, or RPS duel). */
export function isUpdateIdle(): boolean {
  return !ddzInGame.value && !linkPlaying.value && !remoteLinkPlaying.value && !duelBusy.value;
}

let matchedOtaOffer: OtaReleaseOffer | null = null;
let shellInfoPending: Promise<ShellUpdateInfo | null> | null = null;
let silentPollTimer: ReturnType<typeof setTimeout> | undefined;
let silentPreparePromise: Promise<boolean> | null = null;
let silentPreparingKey = "";
let silentFailedKey = "";

function cancelSilentPrepare(): void {
  clearTimeout(silentPollTimer);
  silentPollTimer = undefined;
}

function syncStagedReady(): void {
  const info = shellInfo.value;
  const offerVer = updateOffer.value?.version;
  if (!info || !offerVer || otaRevoked.value) return;
  if (updateKind.value === "shell" && sameVersion(info.stagedShellVersion, offerVer)) {
    updateReady.value = true;
    cancelSilentPrepare();
  } else if (updateKind.value === "ota" && sameVersion(info.stagedOtaVersion, offerVer)) {
    updateReady.value = true;
    cancelSilentPrepare();
  }
}

/** Synchronizes runtime shell/OTA metadata obtained from Rust (`shell_update_info`). */
export function initShellInfo(info: ShellUpdateInfo | null): void {
  shellInfo.value = info;
  if (info?.shellVersion) setShellVersionForApi(info.shellVersion);
  syncStagedReady();
}

/** Reads `shell_update_info` in Tauri on demand (deduplicated) so both main and panel windows see fresh state. */
export async function ensureShellInfo(force = false): Promise<ShellUpdateInfo | null> {
  if (!isTauri || STANDALONE) return shellInfo.value;
  if (shellInfo.value && !force) return shellInfo.value;
  if (!shellInfoPending) {
    shellInfoPending = getShellUpdateInfo().then((info) => {
      if (info) initShellInfo(info);
      return shellInfo.value;
    }).finally(() => {
      shellInfoPending = null;
    });
  }
  return shellInfoPending;
}

function effectiveShellVersion(info: ShellUpdateInfo | null = shellInfo.value): string {
  return info?.shellVersion || APP_VERSION;
}

function pickOtaOffer(latest: ReleaseInfo, info: ShellUpdateInfo | null): OtaReleaseOffer | null {
  if (!info?.baseBuildId || !latest.otaBundles?.length) return null;
  const revoked = new Set((latest.otaRevoke ?? []).map(cleanVersion));
  const blocked = new Set((info.blockedOtaVersions ?? []).map(cleanVersion));
  let best: OtaReleaseOffer | null = null;
  for (const bundle of latest.otaBundles) {
    if (bundle.baseShellVersion !== info.shellVersion) continue;
    if (bundle.baseBuildId !== info.baseBuildId) continue;
    const norm = cleanVersion(bundle.version);
    if (revoked.has(norm) || blocked.has(norm)) continue;
    if (!isNewer(bundle.version, APP_VERSION)) continue;
    if (!best || (compareVersions(bundle.version, best.version) ?? 0) > 0) best = bundle;
  }
  return best;
}

function scheduleSilentPrepare(): void {
  cancelSilentPrepare();
  // Only the main desktop window runs automatic background downloads to avoid duplicate panel/desk downloads.
  if (!isTauri || STANDALONE || isPanelWindow) return;
  const currentOffer = updateOffer.value;
  if (!currentOffer || updateReady.value || updateBusy.value || otaRevoked.value) return;
  const kind = updateKind.value;
  const version = cleanVersion(currentOffer.version);
  const key = `${kind}:${version}`;
  if (silentPreparingKey === key || silentFailedKey === key) return;
  if (!isUpdateIdle()) {
    silentPollTimer = setTimeout(() => {
      silentPollTimer = undefined;
      scheduleSilentPrepare();
    }, IDLE_POLL_MS);
    return;
  }
  void runSilentPrepare(kind, currentOffer.version, matchedOtaOffer);
}

async function runSilentPrepare(
  kind: "shell" | "ota",
  rawVersion: string,
  otaOffer: OtaReleaseOffer | null,
): Promise<boolean> {
  const version = cleanVersion(rawVersion);
  const key = `${kind}:${version}`;
  if (silentPreparePromise && silentPreparingKey === key) return silentPreparePromise;
  if (kind === "ota" && !otaOffer) return false;
  silentPreparingKey = key;
  const task = (async (): Promise<boolean> => {
    try {
      const ok = kind === "ota"
        ? await prepareOtaUpdate(otaOffer!)
        : await prepareShellUpdate(version);
      if (!ok) {
        silentFailedKey = key;
        writeLog("update", `silent prepare returned false: ${kind} ${version}`);
        return false;
      }
      if (updateKind.value === kind && sameVersion(updateOffer.value?.version, rawVersion)) {
        updateReady.value = true;
      }
      void ensureShellInfo(true);
      void import("@tauri-apps/api/event")
        .then(({ emit }) => emit(STAGED_EVENT, { kind, version }))
        .catch(() => {});
      writeLog("update", `silent prepare ready: ${kind} ${version}`);
      return true;
    } catch (e) {
      silentFailedKey = key;
      writeLog("update", `silent prepare failed: ${kind} ${version}: ${describeError(e)}`);
      return false;
    } finally {
      if (silentPreparingKey === key) {
        silentPreparingKey = "";
        silentPreparePromise = null;
      }
    }
  })();
  silentPreparePromise = task;
  return task;
}

type GithubAnswer = { ok: true; update: Update | null } | { ok: false };
let github: Promise<GithubAnswer> | null = null;
let looked = false;

/** The Tauri updater's answer from GitHub, asked once and shared; asked again after a failure. */
function askGithub(again = false): Promise<GithubAnswer> {
  if (!isTauri || STANDALONE) return Promise.resolve({ ok: false });
  if (!github || again) {
    github = import("@tauri-apps/plugin-updater")
      .then(({ check }) => check({ timeout: GITHUB_TIMEOUT_MS }))
      .then((update): GithubAnswer => ({ ok: true, update }), (): GithubAnswer => ({ ok: false }));
  }
  return github;
}

async function askServer(): Promise<ReleaseInfo | null> {
  try {
    const base = toHttpBase(settings.serverUrl);
    const found = await new Api(() => base, () => "").latestRelease();
    if (base !== toHttpBase(settings.serverUrl)) return null;
    const trusted = trustedOrigin(base);
    if (typeof found?.version !== "string") return null;
    return {
      version: found.version,
      notes: found.notes?.trim() ?? "",
      minVersion: typeof found.minVersion === "string" ? found.minVersion : null,
      minShellVersion: typeof found.minShellVersion === "string" ? found.minShellVersion : null,
      announcements: Array.isArray(found.announcements)
        ? found.announcements.filter(isNotice).map((a) => ({ ...a, body: a.body ?? "", ...noticeExtras(a) }))
        : [],
      otaBundles: trusted && Array.isArray(found.otaBundles)
        ? found.otaBundles.filter(isOtaOffer).map((b) => ({ ...b, notes: b.notes?.trim() ?? "" }))
        : [],
      otaRevoke: trusted && Array.isArray(found.otaRevoke)
        ? found.otaRevoke.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        : [],
    };
  } catch {
    return null;
  }
}

interface OfferOptions {
  manual: boolean;
  must: boolean;
  ota?: OtaReleaseOffer | null;
  ready?: boolean;
  revoked?: boolean;
}

function offer(found: ReleaseInfo, kind: "shell" | "ota", opts: OfferOptions): void {
  const sameOffer = sameVersion(updateOffer.value?.version, found.version) && updateKind.value === kind;
  updateOffer.value = found;
  updateKind.value = kind;
  matchedOtaOffer = kind === "ota" ? (opts.ota ?? null) : null;
  otaRevoked.value = Boolean(opts.revoked);
  updateUrgent.value = kind === "ota" && Boolean(opts.ota?.urgent);
  checkState.value = "idle";
  if (!updateBusy.value) updateFailed.value = false;
  if (opts.ready) {
    updateReady.value = true;
    cancelSilentPrepare();
  } else if (!sameOffer) {
    updateReady.value = false;
  }
  // Only manual checks or forced minimum-version updates open the modal automatically;
  // normal updates stay unobtrusive in the top bar and pre-download silently while idle.
  if (opts.manual || opts.must) {
    updateDialogOpen.value = true;
  }
  if (!opts.ready && !opts.revoked) {
    scheduleSilentPrepare();
  }
}

/** Counts the checks: an answer that comes back after a later check was started is left alone. A panel closed and
 *  reopened starts a new check while the old one may still be waiting on the server. */
let checks = 0;

/** The first check of this window has an answer, or has none to come: what the panel opens with is known. */
export const releaseChecked = ref(false);

/** Asks again when the panel comes back up: until the answer is in, what it opens with is not known again. */
export async function recheckRelease(): Promise<void> {
  releaseChecked.value = false;
  const before = checks;
  try {
    await lookForUpdate(false, true);
  } finally {
    // Not when a later check overtook this one: that one says.
    if (checks <= before + 1) releaseChecked.value = true;
  }
}

/**
 * Looks for a newer version: once by itself when the panel opens, again from the settings page ([manual]),
 * or again on the release watch ([again]). The server's answer also carries its minimum version and announcements.
 */
export async function lookForUpdate(manual = false, again = false): Promise<void> {
  // The standalone edition is updated by installing a newer one: nothing is asked.
  if (STANDALONE) return;
  if (checkState.value === "checking" || updateBusy.value) return;
  if (!manual && !agreed.value) return;
  if (!manual) {
    if (looked && !again) return;
    looked = true;
  } else {
    checkState.value = "checking";
  }
  const seq = checks + 1;
  try {
    await check(manual);
  } finally {
    if (manual && checkState.value === "checking") checkState.value = "idle";
    // An older check overtaken by a later one says nothing about what the panel opens with: the later one does.
    if (seq === checks) releaseChecked.value = true;
  }
}

async function check(manual: boolean): Promise<void> {
  const seq = ++checks;
  const info = await ensureShellInfo(true);
  if (seq !== checks) return;
  const latest = await askServer();
  if (seq !== checks) return;
  if (latest) {
    announcements.value = latest.announcements ?? [];
    // The board is the panel's (the desk window of the app reads the list too, for the minimum version).
    if (quiet && (isPanelWindow || !isTauri)) putBacklogAway();

    let revokedCurrent = false;
    if (latest.otaRevoke?.length) {
      revokedCurrent = await revokeOtaVersions(latest.otaRevoke);
      if (revokedCurrent) {
        await ensureShellInfo(true);
      }
      if (seq !== checks) return;
    }

    const currentInfo = shellInfo.value ?? info;
    const shellVer = effectiveShellVersion(currentInfo);
    const needMinVersion = Boolean(latest.minVersion && isNewer(latest.minVersion, APP_VERSION));
    const needMinShell = Boolean(latest.minShellVersion && isNewer(latest.minShellVersion, shellVer));
    const must = Boolean(needMinVersion || needMinShell);
    updateForced.value = must;
    silentFailedKey = "";

    // Priority (a): full shell update when a newer shell exists (without downgrading active OTA) or minShellVersion demands one.
    const newerShell = isNewer(latest.version, shellVer) && (compareVersions(latest.version, APP_VERSION) ?? -1) >= 0;
    if (newerShell || needMinShell) {
      const targetVersion = isNewer(latest.version, shellVer) ? latest.version : latest.minShellVersion!;
      const notes = isNewer(latest.version, shellVer) ? latest.notes : "";
      const ready = sameVersion(currentInfo?.stagedShellVersion, targetVersion);
      offer({ version: targetVersion, notes }, "shell", { manual, must, ready });
      return;
    }

    // Priority (b): incremental frontend OTA matching (baseShellVersion, baseBuildId).
    const ota = pickOtaOffer(latest, currentInfo);
    if (ota) {
      const ready = sameVersion(currentInfo?.stagedOtaVersion, ota.version);
      offer({ version: ota.version, notes: ota.notes }, "ota", { manual, must, ota, ready });
      return;
    }

    // Fallback when minVersion forces an update without a matching newer shell or OTA.
    if (must && latest.minVersion) {
      const ready = sameVersion(currentInfo?.stagedShellVersion, latest.minVersion);
      offer({ version: latest.minVersion, notes: "" }, "shell", { manual, must: true, ready });
      return;
    }

    // Current running OTA was revoked and no newer release replaces it: prompt an unobtrusive restart rollback.
    if (revokedCurrent) {
      offer(
        { version: shellVer, notes: "当前热更新已撤回，重启后将恢复稳定版本" },
        "ota",
        { manual, must: false, ready: true, revoked: true },
      );
      return;
    }

    // Priority (c): already on latest.
    if (!updateBusy.value && !otaRevoked.value) {
      updateOffer.value = null;
      matchedOtaOffer = null;
      updateReady.value = false;
      updateUrgent.value = false;
      cancelSilentPrepare();
    }
    if (manual) checkState.value = "latest";
    return;
  }

  // The server could not say: GitHub, if this device reaches it.
  const answer = await askGithub(manual);
  if (seq !== checks) return;
  const currentInfo = shellInfo.value ?? info;
  const shellVer = effectiveShellVersion(currentInfo);
  if (!answer.ok) {
    if (manual) checkState.value = "failed";
  } else if (answer.update && isNewer(answer.update.version, shellVer) && (compareVersions(answer.update.version, APP_VERSION) ?? -1) >= 0) {
    const ready = sameVersion(currentInfo?.stagedShellVersion, answer.update.version);
    offer(
      { version: answer.update.version, notes: answer.update.body?.trim() ?? "" },
      "shell",
      { manual, must: false, ready },
    );
  } else if (manual) {
    checkState.value = "latest";
  }
}

let panelSynced = false;
/**
 * The panel window's side of the watch, for as long as the window lives: a closed panel lets its pages go, while a
 * game of tile matching goes on and may end meanwhile, and the desk must hear of it (isUpdateIdle). A bundle staged
 * while the panel is closed is known on reopening.
 */
function syncPanelWindow(): void {
  if (panelSynced) return;
  panelSynced = true;
  effectScope(true).run(() => watch(linkPlaying, (playing) => {
    void import("@tauri-apps/api/event")
      .then(({ emitTo }) => emitTo("main", LINK_PLAYING_EVENT, playing))
      .catch(() => {});
  }, { immediate: true }));
  void import("@tauri-apps/api/event")
    .then(({ listen }) => listen<{ kind: "shell" | "ota"; version: string }>(STAGED_EVENT, ({ payload }) => {
      void ensureShellInfo(true);
      if (updateKind.value === payload.kind && sameVersion(updateOffer.value?.version, payload.version)) {
        updateReady.value = true;
      }
    }))
    .catch(() => {});
}

const WATCH_MS = 30 * 60 * 1000;
/** Asks again now and every half hour, so a minimum version, OTA bundle, or announcement arrives promptly. */
export function watchRelease(): () => void {
  if (STANDALONE) return () => {};
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  const cleanups: (() => void)[] = [];

  if (isTauri) {
    if (isPanelWindow) {
      void ensureShellInfo();
      syncPanelWindow();
    } else {
      void import("@tauri-apps/api/event")
        .then(({ listen }) => listen<boolean>(LINK_PLAYING_EVENT, ({ payload }) => {
          remoteLinkPlaying.value = Boolean(payload);
        }, { target: "main" }))
        .then((unlisten) => {
          if (disposed) unlisten();
          else cleanups.push(unlisten);
        })
        .catch(() => {});
    }
  }

  // Nothing is asked before the player agrees to the terms (src/legal); agreeing starts the watch.
  const stop = watch(agreed, (ok) => {
    if (!ok || timer) return;
    void recheckRelease();
    timer = setInterval(() => void lookForUpdate(false, true), WATCH_MS);
  }, { immediate: true });
  // A request refused for being outdated asks at once: the minimum version may have been raised since the last check.
  const stopOutdated = watch(clientOutdated, (outdated) => {
    if (outdated && agreed.value) void lookForUpdate(false, true);
  });

  return () => {
    disposed = true;
    stop();
    stopOutdated();
    clearInterval(timer);
    cancelSilentPrepare();
    for (const fn of cleanups) fn();
  };
}

export function openUpdateDialog(): void {
  if (!updateOffer.value) return;
  if (!updateBusy.value) updateFailed.value = false;
  updateDialogOpen.value = true;
}

export function dismissUpdate(): void {
  if (updateBusy.value || updateForced.value) return;
  updateDialogOpen.value = false;
  updateFailed.value = false;
}

/** The main site's download page, for players whose connection to GitHub is too slow or blocked. */
export function openDownloadPage(): void {
  openAboutLink(DOWNLOAD_PAGE);
}

function failed(): void {
  updateBusy.value = false;
  updateFailed.value = true;
  updatePercent.value = null;
}

/**
 * Installs or applies the offered update and restarts:
 * - `ota`: relaunches immediately if already staged, else prepares the OTA bundle first and then relaunches.
 * - `shell`: installs via `applyShellUpdate` (reusing staged cache if present) and relaunches; on failure offers `DOWNLOAD_PAGE`.
 */
export async function installUpdate(): Promise<void> {
  const want = updateOffer.value?.version;
  const kind = updateKind.value;
  writeLog("update", `install ${kind} ${want ?? "none"}, ready ${updateReady.value}, busy ${updateBusy.value}, failed ${updateFailed.value}`);
  if (!want || updateBusy.value) return;
  if (kind === "shell" && (updateFailed.value || !isTauri)) {
    openAboutLink(DOWNLOAD_PAGE);
    return;
  }
  if (kind === "ota" && !isTauri) {
    failed();
    return;
  }
  updateFailed.value = false;
  updateBusy.value = true;
  updatePercent.value = null;
  cancelSilentPrepare();

  let total = 0;
  let downloaded = 0;
  const onProgress = (event: UpdateProgressEvent) => {
    if (event.event === "Started") {
      downloaded = 0;
      total = event.data.content_length ?? 0;
      updatePercent.value = total > 0 ? 0 : null;
    } else if (event.event === "Progress") {
      downloaded += event.data.chunk_length;
      updatePercent.value = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : null;
    } else if (total > 0) {
      updatePercent.value = 100;
    }
  };

  try {
    const version = cleanVersion(want);
    const key = `${kind}:${version}`;
    if (silentPreparePromise && silentPreparingKey === key) {
      await silentPreparePromise.catch(() => false);
    }

    if (kind === "ota") {
      if (!updateReady.value) {
        if (!matchedOtaOffer) {
          failed();
          return;
        }
        const ok = await prepareOtaUpdate(matchedOtaOffer, onProgress);
        if (!ok) {
          failed();
          return;
        }
        updateReady.value = true;
      }
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
      return;
    }

    const installed = await applyShellUpdate(version, onProgress);
    if (!installed) {
      failed();
      return;
    }
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    writeLog("update", `install ${kind} ${want} error: ${describeError(e)}`);
    failed();
  }
}
