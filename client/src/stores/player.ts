import { computed, reactive, ref, shallowRef, watch } from "vue";
import {
  Api, ActivityReporter, ApiError, newToken,
  type Board, type CheckinMonth, type CheckinResult, type Collection, type Credential, type Drop, type DropHistory, type HistoryDrop, type Loadout, type LoadoutPatch, type MainUser,
  type LiveTicket, type PhotoHolders, type PlayerStatus, type RankAnswer, type RankKind, type ResonanceResult, type ScratchCard,
  type ScratchRevealResult, type TapDays,
} from "../net/api";
import { MAX_BOARD_NICK, MAX_SHOWCASE, toHttpBase, type DdzLobby, type MemberProfile } from "../net/protocol";
import { accountLoginTrusted, trustedOrigin } from "../net/trust";
import { everyItem, ownsCharacter, ownsEmote } from "../items";
import { setConfiguredPackBase } from "../asset";
import { plateUnlocked } from "../pet/plates";
import { getCard, manifest, memberOf, type Rarity } from "../manifest";
import { pickRandomSkin, settings } from "./settings";
import { scheduleZoneOffset } from "../calendar/time";
import { economy, economyDue, setEconomy } from "./economy";
import { isMirrorWindow } from "../composables/tauri";
import { agreed } from "../legal/consent";
import { requestDesktop } from "../desktop/transport";
import { compareVersions } from "../semver";
import { APP_VERSION } from "../version";
import { STANDALONE, StandaloneRefused } from "../edition";
import { hallOn } from "../ddz/hall";
import { noteAccepted, noteRefusal } from "./outdated";
import { isPhotoEntry } from "../showcase";

const TOKEN_KEY = "asoultappo.token.v1";

// The existing key belongs to the official service. A custom origin gets its own guest save.
function guestKey(): string {
  const base = toHttpBase(settings.serverUrl);
  if (STANDALONE) return TOKEN_KEY;
  try {
    const url = new URL(base);
    if (url.protocol === "https:" && url.origin === "https://len5010.top") return TOKEN_KEY;
    return TOKEN_KEY + ":" + url.origin;
  } catch {
    return TOKEN_KEY + ":invalid";
  }
}

function loadToken(): string {
  try {
    const t = localStorage.getItem(guestKey());
    if (t && t.length >= 16) return t;
    const n = newToken();
    localStorage.setItem(guestKey(), n);
    return n;
  } catch {
    return newToken();
  }
}

export let token = loadToken();
export const saveCode = ref(token);
watch(guestKey, () => {
  token = loadToken();
  saveCode.value = token;
}, { flush: "sync" });
watch(saveCode, (code) => { token = code; }, { flush: "sync" });

// ---------------------------------------------------------------- account
// A main-site account signed in on one server. While it is active the save linked to it replaces the guest save.
const ACCOUNT_KEY = "asoultappo.account.v1";
export interface AccountSession { server: string; token: string; user: MainUser }

function loadAccount(): AccountSession | null {
  try {
    const raw = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? "null");
    return raw?.token && raw?.server && raw?.user?.id ? raw : null;
  } catch {
    return null;
  }
}
export const account = ref<AccountSession | null>(loadAccount());

/** The account for the selected server, if any. A stored session never counts on an untrusted server. */
export function activeAccount(): AccountSession | null {
  const a = account.value;
  const base = toHttpBase(settings.serverUrl);
  return a && a.server === base && trustedOrigin(base) ? a : null;
}

/** Signs this device into [session] (null signs out). A guest save that now belongs to the account gets replaced. */
export async function setAccount(session: AccountSession | null, retireGuest = false): Promise<AccountSession | null> {
  if (isMirrorWindow) {
    account.value = await requestDesktop<AccountSession | null>("setAccount", session, retireGuest);
    if (retireGuest) saveCode.value = loadToken();
    return account.value;
  }
  if (session) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(session));
  else localStorage.removeItem(ACCOUNT_KEY);
  // The account first: the new guest token below then never becomes the save requests go to while signing in, so
  // signing in makes no empty guest save on the server (each would count against the address's new saves).
  account.value = session;
  if (retireGuest) {
    const fresh = newToken();
    localStorage.setItem(guestKey(), fresh);
    saveCode.value = fresh;
  }
  return session;
}

// The panel window follows sign-ins and sign-outs made by the desk window (same origin, shared storage).
if (isMirrorWindow) {
  window.addEventListener?.("storage", (e) => {
    if (e.key === ACCOUNT_KEY) account.value = loadAccount();
    if (e.key === guestKey()) saveCode.value = loadToken();
  });
}

/** Picks up a username or email changed on the website. */
export async function refreshAccount(): Promise<void> {
  if (STANDALONE) return;
  const a = activeAccount();
  if (!a) return;
  try {
    const { user } = await new Api(() => a.server, () => ({ bearer: a.token })).account();
    if (account.value?.token === a.token && (user.username !== a.user.username || user.email !== a.user.email)) {
      await setAccount({ ...a, user });
    }
  } catch (e) {
    if (e instanceof ApiError && e.code === "account_expired") await setAccount(null);
  }
}

function credential(base: string): Credential {
  const a = account.value;
  return a && a.server === base && trustedOrigin(base) ? { bearer: a.token } : token;
}

export const status = ref<PlayerStatus | null>(null);
export const presenceTicketNew = shallowRef<LiveTicket[]>([]);
/** The server's configured asset pack CDN base URL from `/api/info`, or null when unset. */
export const serverPackBase = ref<string | null>(null);
/** The radio's catalog API (`/api/info` fmApi): without it the server offers no radio and the panel shows none. */
export const serverFmApi = ref<string | null>(null);
/** The main site (`/api/info` mainApi), where a signed-in account keeps its radio favourites and recent plays. */
export const serverMainApi = ref<string | null>(null);
/** The standalone edition owns everything from the start and never asks for the collection. */
export const collection = reactive<Collection>({ owned: STANDALONE ? everyItem() : {}, recent: [] });
export const online = ref(false);
export const error = ref("");
export const draws = computed(() => {
  const cost = economy.value?.resonance.cost;
  return cost ? Math.floor((status.value?.shards ?? 0) / cost) : 0;
});
const presenceSession = newToken();
let heartbeatBusy = false;

/** Structural equality for JSON-shaped PlayerStatus payloads, avoiding redundant reactive churn on 20s heartbeats. */
function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameJson(a[i], b[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = Object.keys(ao);
  if (keys.length !== Object.keys(bo).length) return false;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(bo, k) || !sameJson(ao[k], bo[k])) return false;
  }
  return true;
}

export async function heartbeat(): Promise<void> {
  if (heartbeatBusy) return;
  heartbeatBusy = true;
  const session = current;
  const gen = generation;
  try {
    const result = await serial(session, () => session.api.presence(presenceSession, true));
    if (session === current && gen === generation) {
      if (!sameJson(status.value, result)) status.value = result;
      if (result.ticketNew || presenceTicketNew.value.length) presenceTicketNew.value = result.ticketNew ?? [];
      online.value = true;
      noteAccepted();
      error.value = "";
      if (loadoutPending || refreshPending) {
        loadoutPending = false;
        void refresh(true);
      }
      if (economyDue()) void loadEconomy();
      loadServerInfo(session, toHttpBase(settings.serverUrl));
    }
  } catch (e) {
    if (session === current && gen === generation) {
      if (!(e instanceof ApiError) || e.status >= 500) online.value = false;
      noteRefusal(e);
    }
  } finally {
    heartbeatBusy = false;
  }
}

export const shards = computed(() => status.value?.shards ?? 0);
/** Items obtained in this session that the player has not looked at yet. */
export const freshItems = reactive(new Set<string>());

interface Session { api: Api; reporter: ActivityReporter; tail: Promise<unknown> }
/**
 * Runs the session's requests one after another. Nothing reaches the server before the player agrees to the terms
 * (src/legal): a request that comes up before that fails unsent, and a batch of taps stays queued for later.
 */
function serial<T>(session: Session, fn: () => Promise<T>): Promise<T> {
  const next = session.tail.then(() => {
    // The standalone edition starts nothing that gets here; anything that still does is refused unsent.
    if (STANDALONE) throw new StandaloneRefused(toHttpBase(settings.serverUrl));
    if (!agreed.value) throw new Error("terms not agreed");
    return fn();
  });
  session.tail = next.catch(() => {});
  return next;
}
const sessions = new Map<string, Session>();
let generation = 0;
let timer: ReturnType<typeof setInterval> | undefined;

function sessionFor(base: string): Session {
  const auth = credential(base);
  const key = `${base}|${typeof auth === "string" ? auth : `account:${auth.bearer}`}`;
  const found = sessions.get(key);
  if (found) return found;
  const api = new Api(() => base, () => auth);
  const session: Session = { api, tail: Promise.resolve(), reporter: new ActivityReporter(async (batch) => {
    const gen = generation;
    let result: PlayerStatus;
    try {
      result = await serial(session, () => api.activity(batch));
    } catch (e) {
      // A session left behind (signed out, another save) whose account token the server no longer takes: its taps
      // can never be credited, so they are dropped instead of being sent again every 20 seconds. The current
      // session keeps its batch for the next try, as before.
      if (e instanceof ApiError && e.code === "account_expired" && session !== current) {
        session.reporter.drop();
        sessions.delete(key);
      }
      if (current === session && gen === generation) noteRefusal(e);
      throw e;
    }
    if (current === session && gen === generation) {
      status.value = result;
      online.value = true;
      noteAccepted();
      error.value = "";
    }
  }) };
  sessions.set(key, session);
  return session;
}

let currentBase = toHttpBase(settings.serverUrl);
let serverInfoBase = "";
let serverInfoPendingBase = "";
/** When `/api/info` of serverInfoBase was read, or last failed to be. */
let serverInfoAt = 0;
let serverInfoFailed = false;
/** A failed read is tried again after this; one read is read again after SERVER_INFO_MAX_AGE_MS (a server updated
 * while the client runs offers the radio then). */
const SERVER_INFO_RETRY_MS = 60_000;
const SERVER_INFO_MAX_AGE_MS = 10 * 60_000;
let current = sessionFor(currentBase);

/**
 * Fetches `/api/info` after `refresh()` and with each heartbeat to discover `packBase` and the radio's `fmApi`: once
 * per server base, again after a failure and when it is old. A failure keeps what was read.
 */
function loadServerInfo(session: Session, base: string): void {
  if (STANDALONE || !agreed.value || !base || serverInfoPendingBase === base) return;
  if (serverInfoBase === base
    && Date.now() - serverInfoAt < (serverInfoFailed ? SERVER_INFO_RETRY_MS : SERVER_INFO_MAX_AGE_MS)) return;
  serverInfoPendingBase = base;
  void session.api.info().then((info) => {
    if (toHttpBase(settings.serverUrl) !== base) return;
    serverInfoBase = base;
    serverInfoAt = Date.now();
    serverInfoFailed = false;
    const packBase = typeof info?.packBase === "string" ? info.packBase.trim() : "";
    serverPackBase.value = packBase || null;
    setConfiguredPackBase(base, serverPackBase.value);
    const fmApi = typeof info?.fmApi === "string" ? info.fmApi.trim() : "";
    serverFmApi.value = /^https?:\/\//.test(fmApi) ? fmApi.replace(/\/+$/, "") : null;
    serverMainApi.value = accountLoginTrusted(base, info?.mainApi) ? info.mainApi!.replace(/\/+$/, "") : null;
  }, () => {
    // Optional server metadata: a network failure, or a mock that does not serve /api/info, is tried again later.
    if (toHttpBase(settings.serverUrl) !== base) return;
    serverInfoBase = base;
    serverInfoAt = Date.now();
    serverInfoFailed = true;
  }).finally(() => {
    if (serverInfoPendingBase === base) serverInfoPendingBase = "";
  });
}

/** [quiet]: the message stays as it is (a retry nobody asked for). */
function fail(e: unknown, quiet = false): void {
  // A rejected request (4xx) means the server is reachable; only network / 5xx errors are "offline".
  if (!(e instanceof ApiError) || e.status >= 500) online.value = false;
  noteRefusal(e);
  if (!quiet) error.value = e instanceof ApiError ? e.message : "无法连接服务器";
  if (e instanceof ApiError && e.code === "account_expired") void setAccount(null);
}

/** Run a request on the current session; results of older server selections are dropped (null). */
async function call<T>(fn: (api: Api) => Promise<T>): Promise<T | null> {
  const session = current;
  const gen = generation;
  try {
    const r = await serial(session, () => fn(session.api));
    return session === current && gen === generation ? r : null;
  } catch (e) {
    if (session === current && gen === generation) fail(e);
    return null;
  }
}

/**
 * Like call(), for callers that show their own errors (the park, stores/park.ts): the error comes back instead of
 * going to `error`. Network and 5xx failures still count as offline, and an expired account still signs out. null
 * when the server selection changed meanwhile.
 */
export async function attempt<T>(fn: (api: Api) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown } | null> {
  const session = current;
  const gen = generation;
  try {
    const value = await serial(session, () => fn(session.api));
    return session === current && gen === generation ? { ok: true, value } : null;
  } catch (e) {
    if (session !== current || gen !== generation) return null;
    if (!(e instanceof ApiError) || e.status >= 500) online.value = false;
    noteRefusal(e);
    if (e instanceof ApiError && e.code === "account_expired") void setAccount(null);
    return { ok: false, error: e };
  }
}

let economyLoad: { generation: number; pending: Promise<void> } | undefined;
let startupRoll: { expectedCharacter: string; roll: number } | null = null;

const knownCharacter = (name: string) =>
  manifest.characters.some((c) => c.name === name) || manifest.skins.some((s) => s.name === name);

/**
 * Picks one owned entry from `settings.randomSkins` once on app start. When the pool holds unlockable skins in the
 * online edition, waits for the first `refresh()` so `collection.owned` is loaded before `sanitizeLoadout` runs; if
 * an expired account signs out to the guest save during startup, re-applies the roll onto that save's loadout.
 */
export function rollStartupCharacter(rand: () => number = Math.random): void {
  if (isMirrorWindow || !settings.randomSkins.length) {
    startupRoll = null;
    return;
  }
  const valid = settings.randomSkins.filter(knownCharacter);
  if (!valid.length) {
    startupRoll = null;
    return;
  }
  const roll = rand();
  if (STANDALONE) {
    const picked = pickRandomSkin(valid, (n) => ownsCharacter(n, collection.owned), () => roll);
    if (picked) settings.character = picked;
    startupRoll = null;
    return;
  }
  if (valid.every((n) => ownsCharacter(n, collection.owned))) {
    const picked = pickRandomSkin(valid, (n) => ownsCharacter(n, collection.owned), () => roll);
    if (picked) settings.character = picked;
  }
  startupRoll = { expectedCharacter: settings.character, roll };
}

function settleStartupCharacter(owned: Record<string, number>): void {
  if (!startupRoll) return;
  const { expectedCharacter, roll } = startupRoll;
  startupRoll = null;
  if (settings.character !== expectedCharacter) return;
  const picked = pickRandomSkin(
    settings.randomSkins,
    (n) => knownCharacter(n) && ownsCharacter(n, owned),
    () => roll,
  );
  if (picked) settings.character = picked;
}
/** Asks the current server for its economy (src/stores/economy.ts); failures keep what is cached and retry later. */
export async function loadEconomy(base = toHttpBase(settings.serverUrl)): Promise<void> {
  if (base !== toHttpBase(settings.serverUrl)) return;
  if (isMirrorWindow) return requestDesktop("loadEconomy", base).catch(() => {});
  if (economyLoad?.generation === generation) return economyLoad.pending;
  let at = 0;
  const pending = attempt((api) => {
    at = Date.now();
    return api.economy();
  }).then((got) => {
    if (got?.ok) setEconomy(got.value, base, at);
  }).finally(() => {
    if (economyLoad?.pending === pending) economyLoad = undefined;
  });
  economyLoad = { generation, pending };
  return pending;
}

/** [retry]: a heartbeat got through after this failed before; failing again leaves the message alone. */
export async function refresh(retry = false): Promise<void> {
  const session = current;
  const gen = generation;
  let player: string;
  try {
    const [s, c] = await serial(session, () => Promise.all([session.api.me(), session.api.collection()]));
    if (session !== current || gen !== generation) return;
    player = s.player;
    refreshPending = false;
    status.value = s;
    collection.owned = c.owned;
    collection.recent = c.recent;
    online.value = true;
    error.value = "";
  } catch (e) {
    if (session === current && gen === generation) {
      if (!(e instanceof ApiError && e.code === "account_expired")) {
        settleStartupCharacter({});
      }
      // A heartbeat cleared the message just before: setting it again on every retry would flash it each time.
      fail(e, retry);
      refreshPending = true;
    }
    return;
  }
  void loadEconomy();
  const base = toHttpBase(settings.serverUrl);
  loadServerInfo(session, base);
  const save = saveKey(base, player);
  if (loadoutOwner !== null && loadoutOwner !== save) {
    const rollOnSwitch = startupRoll && settings.character === startupRoll.expectedCharacter ? startupRoll.roll : null;
    startupRoll = null;
    // Another save: its stored loadout replaces the local one, which the previous save already holds.
    const stored = await call((api) => api.loadout());
    if (session !== current || gen !== generation) return;
    if (!stored) {
      // Nothing is pushed and no owner recorded; the next heartbeat that gets through refreshes again.
      if (rollOnSwitch !== null) startupRoll = { expectedCharacter: settings.character, roll: rollOnSwitch };
      loadoutPending = true;
      return;
    }
    applyLoadout(stored);
    if (rollOnSwitch !== null) {
      const picked = pickRandomSkin(
        settings.randomSkins,
        (n) => knownCharacter(n) && ownsCharacter(n, collection.owned),
        () => rollOnSwitch,
      );
      if (picked) settings.character = picked;
    }
    sanitizeLoadout();
    // The board nick and opt-out belong to this device, not to the save: they count as pushed only as the save
    // holds them, and a difference goes to the save now rather than with the next local change.
    const local = localLoadout();
    lastPushed = JSON.stringify({
      ...local,
      character: stored.character || memberOf(settings.character),
      nick: stored.nick ?? local.nick,
      board: stored.board ?? local.board,
    });
    setLoadoutOwner(save);
    if (JSON.stringify(local) !== lastPushed) void pushLoadout();
    return;
  }
  if (loadoutOwner === null) setLoadoutOwner(save); // first run: the local loadout belongs to this save
  settleStartupCharacter(collection.owned);
  sanitizeLoadout();
  void pushLoadout();
}

async function flush(session: Session): Promise<boolean> {
  const gen = generation;
  const ok = await session.reporter.flush();
  if (!ok && session === current && gen === generation) online.value = false;
  return ok;
}

watch(() => [settings.serverUrl, saveCode.value, account.value?.token] as const, ([url]) => {
  if (isMirrorWindow || STANDALONE) return;
  const previous = current;
  const nextBase = toHttpBase(url);
  if (nextBase !== currentBase) {
    currentBase = nextBase;
    serverPackBase.value = null;
    serverFmApi.value = null;
    serverMainApi.value = null;
    serverInfoBase = "";
    serverInfoPendingBase = "";
  }
  const next = sessionFor(nextBase);
  // Requests still go to the same save (a new guest token while an account is signed in): nothing to switch.
  if (next === current) return;
  generation++;
  current = next;
  status.value = null;
  presenceTicketNew.value = [];
  collection.owned = {};
  collection.recent = [];
  checkins.value = null;
  scratchCard.value = null;
  freshItems.clear();
  online.value = false;
  error.value = "";
  lastPushed = "";
  loadoutPending = false;
  refreshPending = false;
  // Each reporter keeps its original server and batch identity, including retries.
  void flush(previous);
  if (timer) { void refresh(); void heartbeat(); }
}, { flush: "sync" });

/** One tap; `injected` as the input hook said of it (see InputEvent). */
export function countInput(injected?: boolean): void {
  current.reporter.add(1, injected);
}

/** The input guard stopped counting taps until `until` (ms): tell the server now, so the multiplier stops too. */
export function reportCooldown(until: number): void {
  current.reporter.cool(until);
  void flush(current);
}

/** Set while reporting waits for the player to agree to the terms. */
let waiting: (() => void) | undefined;

export function startReporting(everyMs = 20000): void {
  // The standalone edition has no server: taps are counted on this device only (stores/pet.ts).
  if (STANDALONE || timer || waiting) return;
  if (!agreed.value) {
    // Nothing reaches the server before the player agrees to the terms (src/legal); agreeing starts it.
    waiting = watch(agreed, (ok) => {
      if (!ok) return;
      waiting?.();
      waiting = undefined;
      startReporting(everyMs);
    });
    return;
  }
  void refresh().then(heartbeat); // establishes the input and running-time baselines
  timer = setInterval(() => {
    void heartbeat();
    for (const session of sessions.values()) {
      if (session.reporter.due()) void flush(session);
    }
  }, everyMs);
}

export function stopReporting(): void {
  waiting?.();
  waiting = undefined;
  if (timer) clearInterval(timer);
  timer = undefined;
  for (const session of sessions.values()) void flush(session);
}

/**
 * Reloads the status after the room server moved shards (a duel's bets and prize). It waits behind requests already
 * on their way, so an older answer cannot put the previous balance back afterwards.
 */
export async function reloadStatus(): Promise<void> {
  if (isMirrorWindow) return;
  const s = await call((api) => api.me());
  if (s) status.value = s;
}

/** Desk window only: loads the collection again after items arrived (the panel gets it with the next sync). */
export async function reloadCollection(): Promise<void> {
  const c = await call((api) => api.collection());
  if (c) {
    collection.owned = c.owned;
    collection.recent = c.recent;
  }
}

export async function resonate(count = 1, banner?: string): Promise<Drop[] | null> {
  if (isMirrorWindow) {
    // The desk window waits for the draw and its checks (desktop/transport.ts); a reply lost past that closes the reveal.
    return requestDesktop<Drop[] | null>("resonate", count, banner).catch((e: unknown) => {
      error.value = e instanceof Error ? e.message : String(e);
      return null;
    });
  }
  const session = current;
  const gen = generation;
  // The save's draws so far: a draw whose answer was lost shows as these having gone up.
  const before = status.value?.resonance?.total;
  let r: ResonanceResult;
  let recovered = false;
  try {
    r = await serial(session, () => session.api.resonate(count, banner));
  } catch (e) {
    if (session !== current || gen !== generation) return null;
    // A refusal (4xx) is final. A lost answer (network, timeout, a proxy's 5xx) may hide a draw the server made.
    const lost = !(e instanceof ApiError) || e.status >= 500;
    const found = lost && before !== undefined ? await findDraw(session, gen, before, count, banner) : null;
    if (session !== current || gen !== generation) return null;
    if (!found?.status) {
      fail(e);
      return null;
    }
    status.value = found.status;
    online.value = true;
    if (!found.drops) {
      error.value = "共鸣没有完成，请重试";
      return null;
    }
    // Drawn, but the drops could not be read: the history has them.
    error.value = found.drops.length ? "" : "共鸣已完成，结果在共鸣记录里";
    r = { ...found.status, drops: found.drops };
    recovered = true;
  }
  if (session !== current || gen !== generation) return null;
  status.value = r;
  for (const d of r.drops) {
    // A holo draw is two items: `new` is the holo version's, `cardNew` the card's.
    if (d.holo && d.new) freshItems.add(`holo:${d.item.slice(5)}`);
    if (d.holo ? d.cardNew : d.new) freshItems.add(d.item);
  }
  await reloadCollection();
  // The history keeps no counts: a found draw shows what the save holds now.
  if (recovered) for (const d of r.drops) d.count = collection.owned[d.item] ?? 1;
  return r.drops;
}

/** Waits before each read that looks for a draw whose answer was lost: the server may still be drawing. */
const DRAW_CHECKS_MS = [0, 3000, 6000];

/**
 * Looks for the draw of [count] made from [before] draws in all. `status` null: the server could not be reached;
 * `drops` null: the draw did not happen; an empty list: it did, and its drops could not be read.
 */
async function findDraw(session: Session, gen: number, before: number, count: number, banner?: string):
  Promise<{ status: PlayerStatus | null; drops: Drop[] | null }> {
  let seen: PlayerStatus | null = null;
  for (const wait of DRAW_CHECKS_MS) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    if (session !== current || gen !== generation) break;
    try {
      seen = await serial(session, () => session.api.me());
    } catch {
      continue;
    }
    // A draw is all or nothing (one transaction on the server), so the total moves by its whole count.
    if ((seen.resonance?.total ?? before) - before >= count) {
      const drops = await serial(session, () => lastDraws(session.api, count, banner)).catch(() => []);
      return { status: seen, drops };
    }
  }
  return { status: seen, drops: null };
}

/** The last [count] drops drawn from [banner] (the standing pool without one), in the order drawn. */
async function lastDraws(api: Api, count: number, banner?: string): Promise<Drop[]> {
  const rows: HistoryDrop[] = [];
  let next: number | undefined;
  for (let page = 0; page < 3 && rows.length < count; page++) {
    const got = await api.history(next);
    rows.push(...(got.drops ?? []).filter((d) => d.source === "draw" && (d.pool ?? "") === (banner ?? "")));
    if (!got.next) break;
    next = got.next;
  }
  const featured = new Set(banner ? economy.value?.resonance.banners?.find((b) => b.id === banner)?.items : []);
  return rows.slice(0, count).reverse().map((row) => {
    // The history keeps a holo draw as its holo version, and no shards for repeats.
    const holo = row.item.startsWith("holo:");
    const item = holo ? `card:${row.item.slice(5)}` : row.item;
    const card = item.startsWith("card:") ? getCard(item.slice(5)) : undefined;
    return {
      item, rarity: row.rarity as Rarity, new: row.new, count: 1, shards: 0,
      ...(card ? { tier: card.tier } : {}),
      ...(holo ? { holo: true, cardNew: false } : {}),
      ...(featured.has(item) ? { featured: true } : {}),
    };
  });
}

export type HistoryReply = { ok: true; page: DropHistory } | { ok: false; message: string };
/** A page of the save's own drops ([before]: the `next` of the page before), or the line saying why it did not come. */
export async function loadHistory(before?: number): Promise<HistoryReply> {
  const lost: HistoryReply = { ok: false, message: "无法连接服务器" };
  if (isMirrorWindow) return requestDesktop<HistoryReply>("loadHistory", before).catch(() => lost);
  const r = await attempt((api) => api.history(before));
  if (!r) return lost;
  if (r.ok) return { ok: true, page: { drops: r.value.drops ?? [], next: r.value.next ?? null } };
  const e = r.error;
  // A server from before the history has no such path.
  if (e instanceof ApiError && e.status === 404) return { ok: false, message: "这个服务器不支持共鸣记录" };
  return e instanceof ApiError && e.status < 500 ? { ok: false, message: e.message } : lost;
}

export type TapDaysReply = { ok: true; data: TapDays } | { ok: false; message: string };
/** The save's taps per day for the heatmap (TapHeatmap.vue), or the line saying why they did not come. */
export async function loadTapDays(): Promise<TapDaysReply> {
  const lost: TapDaysReply = { ok: false, message: "无法连接服务器" };
  if (isMirrorWindow) return requestDesktop<TapDaysReply>("loadTapDays").catch(() => lost);
  const r = await attempt((api) => api.tapDays());
  if (!r) return lost;
  if (r.ok) return { ok: true, data: { days: r.value.days ?? [], today: r.value.today } };
  const e = r.error;
  // A server from before the heatmap has no such path.
  if (e instanceof ApiError && e.status === 404) return { ok: false, message: "这个服务器还没有敲击记录" };
  return e instanceof ApiError && e.status < 500 ? { ok: false, message: e.message } : lost;
}

export async function craftItem(item: string): Promise<boolean> {
  if (isMirrorWindow) return requestDesktop("craftItem", item);
  const r = await call((api) => api.craft(item));
  if (!r) return false;
  status.value = r;
  freshItems.add(item);
  await reloadCollection();
  return true;
}

// ---------------------------------------------------------------- daily check-in
/** This month's check-ins, loaded by the check-in page. */
export const checkins = ref<CheckinMonth | null>(null);

/** The time zone the check-in counts days in, minutes east of UTC: the calendar's (settings.scheduleZone), so the day
 *  checked in is the calendar's today. Read at each request: another zone or a moved system clock counts from the next. */
export const checkinZone = (): number => scheduleZoneOffset(settings.scheduleZone);

/** [tz]: the zone to count days in; a mirror window sends its own to the desk. */
export async function loadCheckins(tz = checkinZone()): Promise<void> {
  if (isMirrorWindow) return requestDesktop("loadCheckins", tz);
  const month = await call((api) => api.checkinMonth(tz));
  if (!month) return;
  checkins.value = month;
  // The server keeps [tz] for the save's status from now on; the last status may still count days in the zone before.
  const s = status.value;
  if (s?.checkin && s.checkin.available !== month.available) status.value = { ...s, checkin: { available: month.available } };
}

/** The check-ins of `month` ("YYYY-MM"), for looking back over the calendar; null when the request failed or the
 *  server only answers this month (from before months could be asked for). Not kept: the calendar keeps what it read. */
export async function loadCheckinMonth(month: string, tz = checkinZone()): Promise<CheckinMonth | null> {
  if (isMirrorWindow) return requestDesktop<CheckinMonth | null>("loadCheckinMonth", month, tz);
  const r = await call((api) => api.checkinMonth(tz, month));
  return r && (r.month ?? r.today.slice(0, 7)) === month ? r : null;
}

let checkingIn = false;

/** Checks in for today. null when the request failed or today was taken on another device; the month reloads then. */
export async function checkin(tz = checkinZone()): Promise<CheckinResult | null> {
  if (isMirrorWindow) return requestDesktop("checkin", tz);
  if (checkingIn) return null;
  checkingIn = true;
  try {
    const r = await call((api) => api.checkin(tz));
    if (!r) {
      await loadCheckins(tz);
      return null;
    }
    status.value = r;
    const { day, index: prize, shards } = r.prize;
    const month = checkins.value;
    if (month && month.today.slice(0, 7) === day.slice(0, 7)) {
      const days = [...month.days.filter((d) => d.day !== day), { day, prize, shards }].sort((x, y) => x.day.localeCompare(y.day));
      checkins.value = { today: day, available: false, days };
    } else {
      await loadCheckins(tz);
    }
    return r;
  } finally {
    checkingIn = false;
  }
}

// ---------------------------------------------------------------- update rewards
/** Update rewards this client's version reaches and the save has not claimed; the server checks the version again. */
export const updateRewards = computed(() =>
  (status.value?.updateRewards ?? []).filter((r) => (compareVersions(APP_VERSION, r.version) ?? -1) >= 0));

let claiming = false;

/** Claims every reward in updateRewards at once; the shards paid, or null when nothing was (the status reloads). */
export async function claimUpdateRewards(): Promise<number | null> {
  if (isMirrorWindow) return requestDesktop("claimUpdateRewards");
  if (claiming) return null;
  claiming = true;
  try {
    const r = await call((api) => api.claimUpdateReward());
    if (!r) {
      await reloadStatus();
      return null;
    }
    status.value = r;
    return r.reward.shards;
  } finally {
    claiming = false;
  }
}

// ---------------------------------------------------------------- scratch cards
/** The card bought and not revealed yet, loaded by the scratch page. Its prize is paid when it is revealed. */
export const scratchCard = ref<ScratchCard | null>(null);

export async function loadScratch(): Promise<void> {
  // A server without scratch cards says so in its status; asking it anyway would only raise an error.
  if (!status.value?.scratch) return;
  if (isMirrorWindow) return requestDesktop("loadScratch");
  const state = await call((api) => api.scratchState());
  if (state) scratchCard.value = state.card;
}

let buyingScratch = false;

/** Buys a card, or picks up the one still on the table. null when the server refused or could not be reached. */
export async function buyScratch(): Promise<ScratchCard | null> {
  if (isMirrorWindow) return requestDesktop("buyScratch");
  if (buyingScratch) return null;
  buyingScratch = true;
  try {
    const r = await call((api) => api.scratchBuy());
    if (!r) return null;
    const { card, ...rest } = r;
    status.value = rest;
    scratchCard.value = card;
    return card;
  } finally {
    buyingScratch = false;
  }
}

/** Collects a card's prize. null when the request failed: the card stays on the table and can be revealed again. */
export async function revealScratch(card: number): Promise<ScratchRevealResult["prize"] | null> {
  if (isMirrorWindow) return requestDesktop("revealScratch", card);
  const r = await call((api) => api.scratchReveal(card));
  if (!r) return null;
  const { prize, ...rest } = r;
  status.value = rest;
  if (scratchCard.value?.id === card) scratchCard.value = null;
  if (prize.item) {
    freshItems.add(prize.item);
    await reloadCollection();
  }
  return prize;
}

// ---------------------------------------------------------------- loadout
// Sync the selected character, favorites and name plate. The local values belong to one save (server and player
// id): while that save is selected they are pushed to it; when another save is selected, its stored loadout is
// loaded instead, so switching saves never overwrites one save's loadout with what another save owns.
const LOADOUT_OWNER_KEY = "asoultappo.loadoutOwner.v1";
const saveKey = (base: string, player: string) => `${base}|${player}`;

function loadLoadoutOwner(): string | null {
  try {
    return localStorage.getItem(LOADOUT_OWNER_KEY);
  } catch {
    return null;
  }
}
let loadoutOwner = loadLoadoutOwner();
/** The loadout last pushed to or loaded from the current save, so an unchanged one is not sent again. */
let lastPushed = "";
/** The current save's stored loadout could not be loaded yet. */
let loadoutPending = false;
/**
 * The status and collection could not be loaded yet (a refusal such as too_many_saves, or no connection). The next
 * heartbeat that gets through loads them, so a save the server starts later is not left without its collection.
 */
let refreshPending = false;

function setLoadoutOwner(save: string): void {
  loadoutOwner = save;
  try {
    localStorage.setItem(LOADOUT_OWNER_KEY, save);
  } catch {
    /* storage unavailable */
  }
}

/** A save that never chose a character keeps the member of the local one, never a skin it may not own. */
function applyLoadout(l: Loadout): void {
  settings.character = l.character || memberOf(settings.character);
  settings.favorites = Array.isArray(l.favorites) ? l.favorites.slice(0, 8) : [];
  settings.plate = l.plate || "";
  settings.showcase = Array.isArray(l.showcase) ? l.showcase.slice(0, MAX_SHOWCASE) : [];
}

export function localLoadout(): LoadoutPatch {
  return {
    character: settings.character,
    favorites: [...settings.favorites],
    plate: settings.plate || null,
    showcase: [...settings.showcase],
    nick: settings.nick.trim().slice(0, MAX_BOARD_NICK),
    board: settings.onBoard,
  };
}

/** Drop equipped things the player does not own (once the collection is known). */
export function sanitizeLoadout(): void {
  if (!online.value) return;
  const owned = collection.owned;
  if (!ownsCharacter(settings.character, owned)) settings.character = memberOf(settings.character);
  const favs = settings.favorites.filter((k) => ownsEmote(k, owned));
  if (favs.length !== settings.favorites.length) settings.favorites = favs;
  if (settings.plate && !plateUnlocked(settings.plate, owned)) settings.plate = "";
  // Photocards are not in the collection: stores/photocards.ts takes down those the save no longer holds.
  const shown = settings.showcase.filter((id) => isPhotoEntry(id) || (owned[`card:${id}`] ?? 0) > 0);
  if (shown.length !== settings.showcase.length) settings.showcase = shown;
}

export async function pushLoadout(): Promise<boolean> {
  // status is null between a save switch and its refresh; a different save must load its own loadout first.
  const s = status.value;
  if (!online.value || !s || saveKey(toHttpBase(settings.serverUrl), s.player) !== loadoutOwner) return false;
  const loadout = localLoadout();
  const ok = (await call((api) => api.setLoadout(loadout))) !== null;
  if (ok) lastPushed = JSON.stringify(loadout);
  return ok;
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => [settings.character, settings.favorites.join(","), settings.plate, settings.showcase.join(","), settings.nick, settings.onBoard],
  () => {
    if (isMirrorWindow) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { if (JSON.stringify(localLoadout()) !== lastPushed) void pushLoadout(); }, 400);
  },
);

// ---------------------------------------------------------------- board
// Read-only and never fatal: a server from before the board answers 404, which must not show as an error.
/** The collection board; null when the server has none or does not answer. */
export async function loadBoard(): Promise<Board | null> {
  if (isMirrorWindow) return requestDesktop<Board | null>("loadBoard").catch(() => null);
  const session = current;
  return serial(session, () => session.api.board()).catch(() => null);
}

/** A board of the 排行 page besides the collection board; null when the server has none or does not answer. */
export async function loadRanks(kind: RankKind): Promise<RankAnswer | null> {
  if (isMirrorWindow) return requestDesktop<RankAnswer | null>("loadRanks", kind).catch(() => null);
  const session = current;
  return serial(session, () => session.api.ranks(kind))
    .then((r) => (r && r.kind === kind ? r : null))
    .catch(() => null);
}

/**
 * Desk: the last lobby of the current server listed the hall's tables (src/ddz/hall.ts); false until one did, and on a
 * server without the lobby.
 */
export const ddzHallOn = ref(false);

/**
 * The dou dizhu lobby (GET /api/ddz/lobby); "off" on a server without it, null when the server does not answer.
 * [hall]: the tag of the list of tables the caller holds; while it is the same list the answer says so (`hallSame`)
 * and leaves the tables out (src/ddz/hall.ts withHeldTables).
 */
export async function loadDdzLobby(hall?: string): Promise<DdzLobby | "off" | null> {
  if (isMirrorWindow) return requestDesktop<DdzLobby | "off" | null>("loadDdzLobby", hall ?? null).catch(() => null);
  const session = current;
  return serial(session, () => session.api.ddzLobby(hall))
    .then((lobby) => (lobby && Array.isArray(lobby.tiers) ? lobby : null))
    .catch((e: unknown) => (e instanceof ApiError && e.status === 404 ? "off" as const : null))
    .then((lobby) => {
      // Only a server with the hall knows its list is the same.
      if (lobby && session === current) ddzHallOn.value = lobby !== "off" && (lobby.hallSame === true || hallOn(lobby));
      return lobby;
    });
}

/** How many saves hold each photocard; null when the server has no such count (404) or does not answer. */
export async function loadPhotoHolders(): Promise<PhotoHolders | null> {
  if (isMirrorWindow) return requestDesktop<PhotoHolders | null>("loadPhotoHolders").catch(() => null);
  const session = current;
  return serial(session, () => session.api.photoHolders()).catch(() => null);
}

/** The profile of a save on the collection board; null when it is no longer on it or the server does not answer. */
export async function loadBoardProfile(id: string): Promise<MemberProfile | null> {
  if (isMirrorWindow) return requestDesktop<MemberProfile | null>("loadBoardProfile", id).catch(() => null);
  const session = current;
  return serial(session, () => session.api.boardProfile(id)).catch(() => null);
}
