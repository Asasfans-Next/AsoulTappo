// The save's posters (src/posters.ts, server/app/posters.py): the pieces of each and what the next pull promises. A pull
// is decided, charged and credited by the server; its answer lists the pieces in the order they came, for the board to
// show one after another.
//
// Requests go through the park's request path (stores/park.ts), so the panel's are relayed to the desk window, and the
// answer's status (the shards) is applied on the way. A pull is never sent again by itself: without an answer the state
// is loaded instead. Every request belongs to a session, raised when the save or server changes: an answer from an
// earlier one changes nothing.
import { computed, ref, shallowRef, watch } from "vue";
import { STANDALONE } from "../edition";
import { toHttpBase } from "../net/protocol";
import { getPoster, openPosters, posterItem, posterList } from "../posters";
import { economy, type PosterConfig } from "./economy";
import { parkTry, type ParkError } from "./park";
import { collection, loadEconomy, status } from "./player";
import { settings } from "./settings";

/** A save's poster, as the server tells it. `chance` and `sureIn` are 0 once it is whole. */
export interface PosterSave {
  have: number;
  /** The pieces held (decodeBits in src/posters.ts). */
  bits: string;
  /** Repeats in a row. */
  dry: number;
  pulls: number;
  done: boolean;
  chance: number;
  sureIn: number;
}
/** A pull: the piece it gave, new or a repeat. */
export interface PosterPull { piece: number; fresh: boolean }
/** What a pull brought: the poster before and after, and the pieces in the order they came. */
export interface PosterResult {
  id: string;
  before: PosterSave | null;
  after: PosterSave;
  pulls: PosterPull[];
  /** This pull made it whole. */
  done: boolean;
  item?: string;
}
interface ListAnswer { posters: Record<string, PosterSave> }
interface PullAnswer { poster: PosterSave; pulls: PosterPull[]; done?: boolean; item?: string }

const OFFLINE = "无法连接服务器";

/** The server's latest state of every open poster; null before the first load. */
export const posterState = shallowRef<Record<string, PosterSave> | null>(null);
/** The poster a pull is out for; "" when none is. */
export const posterPulling = ref("");
/** Why the latest request failed; "" after one that worked. */
export const posterError = ref("");
/** The server answered that it has no posters. */
const refused = ref(false);

/** The server's posters, open or not; empty without them. */
const offered = computed<PosterConfig[]>(() => {
  const list = economy.value?.posters;
  return !STANDALONE && Array.isArray(list) ? list : [];
});
/** The posters open at [now] that this build has, in the server's order; once loaded, those the server lists. */
export function posterShelf(now: number): PosterConfig[] {
  if (refused.value) return [];
  const state = posterState.value;
  return openPosters(offered.value, now).filter((c) => !state || c.id in state);
}
/** The posters open at [now] by this clock that the loaded state does not list; empty before the first load. */
export function posterUnseen(now: number): string[] {
  const state = posterState.value;
  return state ? openPosters(offered.value, now).filter((c) => !(c.id in state)).map((c) => c.id) : [];
}
export const posterConfig = (id: string): PosterConfig | undefined => offered.value.find((c) => c.id === id);

const isSave = (v: unknown): v is PosterSave => {
  const s = v as Partial<PosterSave> | null;
  return !!s && typeof s === "object" && typeof s.have === "number" && typeof s.bits === "string" && typeof s.dry === "number";
};

/** The save holds the whole poster: the item, or the server's word. */
export function posterDone(id: string): boolean {
  return (collection.owned[posterItem(id)] ?? 0) > 0 || !!posterState.value?.[id]?.done;
}
/** The posters of this build the save holds whole, in the manifest's order. */
export const posterAlbum = computed(() => (STANDALONE ? [] : posterList.filter((p) => posterDone(p.id))));

/** The save the state belongs to: server and player. */
const identity = computed(() => `${toHttpBase(settings.serverUrl)}|${status.value?.player ?? ""}`);
let session = 0;
/** Requests sent, and the number of the latest one whose answer was taken: an older answer never replaces a newer. */
let asked = 0;
let taken = 0;
/** The store has been asked for something: it follows the save from then on. */
let used = false;

const messageOf = (e: ParkError) => (e.status === 0 ? OFFLINE : e.message || OFFLINE);
const badAnswer = (): ParkError => ({ status: 0, code: "bad_answer", message: "", detail: {} });

type Reply<T> = { ok: true; data: T } | { ok: false; error: ParkError };
/** A poster request; its state is taken before it resolves. null when the save changed meanwhile. */
async function request<T extends ListAnswer | PullAnswer>(method: "GET" | "POST", path: string, body?: unknown): Promise<Reply<T> | null> {
  const mine = session;
  const n = ++asked;
  const r = await parkTry<T>(method, `/api/posters${path}`, body);
  if (mine !== session || (!r.ok && r.error.code === "stale")) return null;
  if (!r.ok) {
    const { code, status: http } = r.error;
    // A server without posters, or from before them.
    if (http === 404 && code === "http_error") refused.value = true;
    return r;
  }
  const data = r.data as Partial<ListAnswer & PullAnswer> | null;
  const list = data?.posters;
  const one = data?.poster;
  if (method === "GET" ? !list || typeof list !== "object" : !isSave(one) || !Array.isArray(data?.pulls)) {
    return { ok: false, error: badAnswer() };
  }
  refused.value = false;
  if (n > taken) {
    taken = n;
    if (list) posterState.value = Object.fromEntries(Object.entries(list).filter(([, s]) => isSave(s)));
    else if (one && path === "/pull") posterState.value = { ...posterState.value, [(body as { poster: string }).poster]: one };
  }
  return r;
}

/** Loads the save's posters. false when the request failed (posterError says why). */
export async function loadPosters(): Promise<boolean> {
  used = true;
  if (!offered.value.length) return false;
  const r = await request<ListAnswer>("GET", "");
  if (!r) return false;
  posterError.value = r.ok ? "" : messageOf(r.error);
  return r.ok;
}

/** Pulls [n] pieces of the poster [id] at the price the page shows. null when refused (posterError says why). */
export async function pullPoster(id: string, n: 1 | 10): Promise<PosterResult | null> {
  used = true;
  const cfg = posterConfig(id);
  if (STANDALONE || posterPulling.value || !cfg || !getPoster(id)) return null;
  posterPulling.value = id;
  posterError.value = "";
  const mine = session;
  const before = posterState.value?.[id] ?? null;
  try {
    const r = await request<PullAnswer>("POST", "/pull", { poster: id, n, price: cfg.price });
    if (!r) return null;
    if (r.ok) {
      const { poster, pulls, done, item } = r.data;
      const fine = pulls.filter((p): p is PosterPull => !!p && Number.isInteger(p.piece) && typeof p.fresh === "boolean");
      return { id, before, after: poster, pulls: fine, done: !!done, ...(item ? { item } : {}) };
    }
    // What it was refused for may be news here: the price, or the poster whole or closed. Without an answer the pull
    // may have been made: a load shows what it brought.
    if (r.error.code === "price_changed") void loadEconomy();
    if (mine === session) posterError.value = messageOf(r.error);
    void request<ListAnswer>("GET", "");
    return null;
  } finally {
    if (mine === session) posterPulling.value = "";
  }
}

/** Another save or server: nothing of the last one stays. */
export function resetPosters(): void {
  session++;
  posterState.value = null;
  posterPulling.value = "";
  posterError.value = "";
  refused.value = false;
}

watch(identity, () => {
  resetPosters();
  if (used && status.value?.player) void loadPosters();
});
// Posters that come or go while the client runs, or a server that gained them after it refused.
watch(() => offered.value.map((c) => `${c.id}@${c.start}`).join(), (now, before) => {
  if (now === before) return;
  refused.value = false;
  if (used && status.value?.player) void loadPosters();
});
