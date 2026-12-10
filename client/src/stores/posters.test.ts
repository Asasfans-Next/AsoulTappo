import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive, ref, type Ref } from "vue";
import { exampleEconomy } from "../test/economy";
import type { PosterConfig } from "./economy";
import type { PosterSave } from "./posters";

const parkTry = vi.fn();
vi.mock("./park", () => ({ parkTry: (...a: unknown[]) => parkTry(...a) }));
const player = {
  status: null as unknown as Ref<{ player: string } | null>,
  collection: null as unknown as { owned: Record<string, number> },
  loadEconomy: vi.fn(),
};

/** Two posters of this build: the manifest of this branch has none yet. */
vi.mock("../manifest", async (original) => {
  const m = await original<typeof import("../manifest")>();
  const poster = (id: string) => ({
    id, name: id, members: ["嘉然"], image: `pack:posters/${id}/poster.webp`, thumb: `pack:posters/${id}/thumb.webp`,
    width: 3360, height: 1890, cols: 21, rows: 12, signs: [],
  });
  return { ...m, manifest: { ...m.manifest, posters: [poster("kv"), poster("later")] } };
});

type Reply = { ok: true; data: unknown } | { ok: false; error: { status: number; code: string; message: string; detail: object } };
interface Call { method: string; path: string; body: Record<string, unknown> | undefined; answer: (r: Reply) => void }

const NOW = Date.UTC(2026, 11, 21, 4);
const KV: PosterConfig = { id: "kv", price: 160, sure: 0.5, pity: 9, start: "2026-12-20T20:00:00+08:00" };
const LATER: PosterConfig = { ...KV, id: "later", start: "2027-01-01T00:00:00+08:00" };
const ECONOMY = { ...exampleEconomy, posters: [KV, LATER] };

let calls: Call[] = [];
const ok = (data: unknown): Reply => ({ ok: true, data });
const fail = (status: number, code: string, message = code): Reply => ({ ok: false, error: { status, code, message, detail: {} } });
const save = (over: Partial<PosterSave> = {}): PosterSave =>
  ({ have: 0, bits: "", dry: 0, pulls: 0, done: false, chance: 1, sureIn: 1, ...over });
const list = (kv: Partial<PosterSave> = {}) => ok({ player: "A", shards: 5000, posters: { kv: save(kv) } });

type Store = typeof import("./posters");
async function store(kv: Partial<PosterSave> | null = {}): Promise<Store> {
  const P = await import("./posters");
  if (kv) {
    const pending = P.loadPosters();
    calls[0]!.answer(list(kv));
    expect(await pending).toBe(true);
    calls.shift();
  }
  return P;
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.resetModules();
  player.status = ref({ player: "A" });
  player.collection = reactive({ owned: {} });
  player.loadEconomy.mockReset();
  vi.doMock("./player", () => ({ status: player.status, collection: player.collection, loadEconomy: player.loadEconomy }));
  const stored: Record<string, string> = {};
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored[k] ?? null,
    setItem: (k: string, v: string) => { stored[k] = v; },
    removeItem: (k: string) => { delete stored[k]; },
  });
  (await import("./economy")).setEconomy(ECONOMY);
  calls = [];
  parkTry.mockReset();
  parkTry.mockImplementation((method: string, path: string, body?: Record<string, unknown>) =>
    new Promise<Reply>((resolve) => calls.push({ method, path, body, answer: resolve })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the shelf", () => {
  it("offers the open posters this build has, then those the server lists", async () => {
    const P = await store(null);
    expect(P.posterShelf(Date.now()).map((c) => c.id)).toEqual(["kv"]);
    expect(P.posterShelf(Date.parse(LATER.start)).map((c) => c.id)).toEqual(["kv", "later"]);
    await store({ have: 3 });
    expect(P.posterState.value).toEqual({ kv: save({ have: 3 }) });
    // The server lists kv alone: later is not open there yet, whatever this clock says.
    expect(P.posterShelf(Date.parse(LATER.start)).map((c) => c.id)).toEqual(["kv"]);
  });

  it("finds a poster opened since the state was loaded, until a load lists it", async () => {
    const P = await store({ have: 3 });
    expect(P.posterUnseen(Date.now())).toEqual([]);
    const later = Date.parse(LATER.start);
    expect(P.posterUnseen(later)).toEqual(["later"]);
    expect(P.posterShelf(later).map((c) => c.id)).toEqual(["kv"]);
    const pending = P.loadPosters();
    calls[0]!.answer(ok({ player: "A", shards: 5000, posters: { kv: save({ have: 3 }), later: save() } }));
    expect(await pending).toBe(true);
    expect(P.posterUnseen(later)).toEqual([]);
    expect(P.posterShelf(later).map((c) => c.id)).toEqual(["kv", "later"]);
  });

  it("finds nothing unseen before the first load", async () => {
    const P = await store(null);
    expect(P.posterUnseen(Date.parse(LATER.start))).toEqual([]);
  });

  it("offers nothing on a server without posters", async () => {
    const P = await store(null);
    const pending = P.loadPosters();
    calls[0]!.answer(fail(404, "http_error", "Not Found"));
    expect(await pending).toBe(false);
    expect(P.posterShelf(Date.now())).toEqual([]);
    (await import("./economy")).setEconomy({ ...exampleEconomy, posters: undefined });
    await nextTick();
    expect(P.posterShelf(Date.now())).toEqual([]);
    // Only the refused load went out.
    expect(calls).toHaveLength(1);
  });

  it("asks nothing where the economy has no posters", async () => {
    (await import("./economy")).setEconomy({ ...exampleEconomy, posters: undefined });
    const P = await store(null);
    expect(await P.loadPosters()).toBe(false);
    expect(calls).toHaveLength(0);
    expect(P.posterShelf(Date.now())).toEqual([]);
  });
});

describe("pulling", () => {
  it("sends the price on show and hands back the pieces in order, with the poster before and after", async () => {
    const P = await store({ have: 130, dry: 3 });
    const pending = P.pullPoster("kv", 10);
    expect(P.posterPulling.value).toBe("kv");
    expect(calls[0]).toMatchObject({ method: "POST", path: "/api/posters/pull", body: { poster: "kv", n: 10, price: 160 } });
    // A second pull waits for the first.
    expect(await P.pullPoster("kv", 1)).toBeNull();
    const after = save({ have: 131, dry: 0, pulls: 150 });
    const pulls = [{ piece: 3, fresh: false }, { piece: 77, fresh: true }];
    calls[0]!.answer(ok({ player: "A", shards: 3400, poster: after, pulls, done: false }));
    expect(await pending).toEqual({ id: "kv", before: save({ have: 130, dry: 3 }), after, pulls, done: false });
    expect(P.posterState.value!.kv).toEqual(after);
    expect(P.posterPulling.value).toBe("");
    expect(P.posterError.value).toBe("");
  });

  it("hands over the poster's item when the pull made it whole", async () => {
    const P = await store({ have: 251, dry: 9 });
    const pending = P.pullPoster("kv", 10);
    const after = save({ have: 252, done: true, chance: 0, sureIn: 0 });
    calls[0]!.answer(ok({ poster: after, pulls: [{ piece: 0, fresh: true }], done: true, item: "poster:kv" }));
    expect(await pending).toMatchObject({ done: true, item: "poster:kv", pulls: [{ piece: 0, fresh: true }] });
    expect(P.posterDone("kv")).toBe(true);
    expect(P.posterAlbum.value.map((p) => p.id)).toEqual(["kv"]);
  });

  it("counts a poster whole that the collection holds", async () => {
    const P = await store(null);
    expect(P.posterAlbum.value).toEqual([]);
    player.collection.owned["poster:later"] = 1;
    expect(P.posterAlbum.value.map((p) => p.id)).toEqual(["later"]);
  });

  it("says why a pull was refused, and loads the state again", async () => {
    const P = await store({ have: 5 });
    const pending = P.pullPoster("kv", 1);
    calls[0]!.answer(fail(409, "price_changed", "价格已变动"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[1]).toMatchObject({ method: "GET", path: "/api/posters" });
    expect(await pending).toBeNull();
    expect(P.posterError.value).toBe("价格已变动");
    expect(player.loadEconomy).toHaveBeenCalled();
    calls[1]!.answer(list({ have: 5 }));
    await vi.advanceTimersByTimeAsync(0);
    // The load keeps the reason up.
    expect(P.posterError.value).toBe("价格已变动");
  });

  it("does not send a pull again without an answer: it loads what the pull may have brought", async () => {
    const P = await store({ have: 5 });
    const pending = P.pullPoster("kv", 10);
    calls[0]!.answer(fail(0, "offline"));
    expect(await pending).toBeNull();
    expect(P.posterError.value).toBe("无法连接服务器");
    expect(calls.map((c) => [c.method, c.path])).toEqual([["POST", "/api/posters/pull"], ["GET", "/api/posters"]]);
    calls[1]!.answer(list({ have: 15 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(P.posterState.value!.kv!.have).toBe(15);
  });

  it("takes no answer meant for an earlier save", async () => {
    const P = await store({ have: 5 });
    const pending = P.pullPoster("kv", 1);
    player.status.value = { player: "B" };
    await nextTick();
    expect(P.posterState.value).toBeNull();
    calls[0]!.answer(ok({ poster: save({ have: 6 }), pulls: [{ piece: 1, fresh: true }] }));
    expect(await pending).toBeNull();
    // The new save's load.
    expect(calls.at(-1)).toMatchObject({ method: "GET" });
    expect(P.posterState.value).toBeNull();
  });

  it("lets an older load not undo a pull's answer", async () => {
    const P = await store({ have: 5 });
    const load = P.loadPosters();
    const pull = P.pullPoster("kv", 1);
    calls[1]!.answer(ok({ poster: save({ have: 6 }), pulls: [{ piece: 1, fresh: true }] }));
    await pull;
    calls[0]!.answer(list({ have: 5 }));
    await load;
    expect(P.posterState.value!.kv!.have).toBe(6);
  });

  it("refuses posters it does not offer", async () => {
    const P = await store({});
    expect(await P.pullPoster("nowhere", 1)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
