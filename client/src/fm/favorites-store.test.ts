import { afterAll, beforeAll, describe, expect, vi, test } from "vitest";
import type { FmFavoriteOp } from "./library-api";
import { ApiError } from "./api-core";
import { AuthChangedError, type AuthState } from "./account";
import { fetchAccountFavorites, setFmLibraryAccess } from "./library-api";
import type { PerformanceDTO, PerformanceRemovalDTO } from "./asfm";
import { createFavoritesStore, FAVORITES_STORAGE_KEY } from "./favorites-store";
import { createMemoryStorage, deferred } from "./test-helpers";

const warn = vi.spyOn(console, "warn");
beforeAll(() => { warn.mockImplementation(() => {}); });
afterAll(() => warn.mockRestore());

const perf = (id: string, extra: Partial<PerformanceDTO> = {}) =>
  ({ id, title: id, date: "2026-10-17", members: ["嘉然"], replayAnchors: [], ...extra }) as unknown as PerformanceDTO;

const removal = (id: string): PerformanceRemovalDTO => ({
  id, title: id, members: ["嘉然"], date: "2021-03-02", reasonCode: "fan_radio_only", reason: "仅有网易云粉丝电台来源",
});

const signedIn = (id = "account-1"): AuthState => ({ status: "authenticated", user: { id }, error: null });
const anonymous: AuthState = { status: "anonymous", user: null, error: null };
const checking: AuthState = { status: "checking", user: null, error: null };
const unknown: AuthState = { status: "unknown", user: null, error: null };
const unavailable: AuthState = { status: "unavailable", user: null, error: "登录状态读取失败，请重试" };

interface Options {
  server?: Array<[string, number]>;
  catalog?: Record<string, PerformanceDTO>;
  removed?: Record<string, PerformanceRemovalDTO>;
  local?: PerformanceDTO[];
}

function harness(options: Options = {}) {
  const storage = createMemoryStorage();
  if (options.local) storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(options.local));
  const server = new Map(options.server);
  const removed = options.removed ?? {};
  const current = (id: string) => options.catalog ? options.catalog[id] : removed[id] ? undefined : perf(id);
  const notices: string[] = [];
  const syncCalls: FmFavoriteOp[][] = [];
  const lookupCalls: string[][] = [];
  let fetches = 0;

  function applyOnServer(ops: readonly FmFavoriteOp[]) {
    for (const { op, performanceId } of ops) {
      if (op === "remove") server.delete(performanceId);
      else if (!server.has(performanceId)) server.set(performanceId, Math.max(5_000, ...server.values()) + 1);
    }
  }
  let onSync = async (ops: readonly FmFavoriteOp[]) => applyOnServer(ops);
  let onLookup = async (ids: readonly string[]) => ids;
  let account: string | null = null;

  const store = createFavoritesStore({
    storage: () => storage,
    currentAccount: async () => account,
    fetchFavorites: async () => {
      fetches += 1;
      return { items: [...server].map(([performanceId, addedAt]) => ({ performanceId, addedAt })).sort((a, b) => b.addedAt - a.addedAt) };
    },
    syncFavorites: (ops) => {
      syncCalls.push([...ops]);
      return onSync(ops);
    },
    lookup: async (requested) => {
      lookupCalls.push([...requested]);
      const ids = await onLookup(requested);
      return {
        performances: Object.fromEntries(ids.flatMap((id) => {
          const found = current(id);
          return found ? [[id, found]] : [];
        })),
        removed: Object.fromEntries(ids.flatMap((id) => removed[id] ? [[id, removed[id]]] : [])),
      };
    },
    notify: (message) => notices.push(message),
    now: () => 1_000,
  });
  const setAuth = store.setAuth;
  store.setAuth = (state) => {
    if (state.status === "authenticated") account = state.user.id;
    if (state.status === "anonymous") account = null;
    setAuth(state);
  };

  return {
    store, storage, server, notices, syncCalls, lookupCalls, applyOnServer,
    get fetches() { return fetches; },
    setSync(handler: (ops: readonly FmFavoriteOp[]) => Promise<void>) { onSync = handler; },
    setLookup(handler: (ids: readonly string[]) => Promise<readonly string[]>) { onLookup = handler; },
    localIds: () => (JSON.parse(storage.getItem(FAVORITES_STORAGE_KEY) ?? "[]") as PerformanceDTO[]).map(({ id }) => id),
  };
}

const itemIds = (h: ReturnType<typeof harness>) => h.store.favoriteItems.value.map(({ id }) => id);
const trackIds = (h: ReturnType<typeof harness>) => h.store.favoriteTracks.value.map(({ id }) => id);

describe("账号模式", () => {
  test("登录后读取账号收藏：按收藏时间新的在前，下架的作为下架条目，曲库查不到的不显示", async () => {
    const h = harness({
      server: [["a", 1], ["gone", 2], ["b", 3], ["missing", 4]],
      catalog: { a: perf("a"), b: perf("b") },
      removed: { gone: removal("gone") },
      local: [perf("guest")],
    });
    expect(h.store.favoritesStatus.value).toEqual({ source: "pending", loaded: false, error: null });
    h.store.setAuth(signedIn());
    expect(h.store.favoritesStatus.value).toEqual({ source: "account", loaded: false, error: null });
    expect(h.store.localFavoriteCount.value).toBe(1);
    await h.store.whenIdle();

    expect(h.store.favoritesStatus.value).toEqual({ source: "account", loaded: true, error: null });
    expect(trackIds(h)).toEqual(["b", "gone", "a"]);
    expect(itemIds(h)).toEqual(["b", "a"]);
    expect(h.store.isFavorite("b")).toBe(true);
    expect(h.store.isFavorite("guest")).toBe(false);
    expect(h.syncCalls).toEqual([]);
  });

  test("曲库查询每批最多 200 个编号，标签页重新可见时重新读取且只查新编号", async () => {
    const h = harness({ server: Array.from({ length: 250 }, (_, index) => [`p${index}`, index + 1] as [string, number]) });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    expect(h.lookupCalls.map((ids) => ids.length)).toEqual([200, 50]);
    expect(h.store.favoriteItems.value).toHaveLength(250);

    h.server.set("other-device", 9_999);
    h.store.refreshAccount();
    await h.store.whenIdle();
    expect(h.fetches).toBe(2);
    expect(h.lookupCalls.at(-1)).toEqual(["other-device"]);
    expect(itemIds(h)[0]).toBe("other-device");
  });

  test("账号收藏读到之前不能点星：已收藏的不会被当成新收藏，撤销也删不掉原有收藏", async () => {
    const h = harness({ server: [["x", 1]] });
    const lookup = deferred<void>();
    h.setLookup(async (ids) => {
      await lookup.promise;
      return ids;
    });
    h.store.setAuth(signedIn());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.store.favoritesStatus.value.loaded).toBe(false);
    expect(h.store.toggleFavorite(perf("x"))).toBe(false);
    h.store.undoFavorite(...h.store.favoriteUndo("x").args);
    expect(h.notices).toEqual(["正在读取收藏，请稍后再试", "正在读取收藏，请稍后再试"]);
    lookup.resolve();
    await h.store.whenIdle();
    expect(h.syncCalls).toEqual([]);
    expect(h.store.isFavorite("x")).toBe(true);
    expect([...h.server.keys()]).toEqual(["x"]);
  });

  test("点星立即生效，提交失败时撤回这一首并提示", async () => {
    const h = harness({ server: [["a", 1], ["b", 2]] });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    h.setSync(async () => {
      throw new ApiError("收藏已达上限，先移出一些再收藏", 409, "FM_FAVORITES_LIMIT");
    });

    expect(h.store.toggleFavorite(perf("c"))).toBe(true);
    expect(itemIds(h)).toEqual(["c", "b", "a"]);
    await h.store.whenIdle();
    expect(itemIds(h)).toEqual(["b", "a"]);
    expect(h.notices).toEqual(["收藏已达上限，先移出一些再收藏"]);

    h.setSync(async () => {
      throw new ApiError("收藏保存失败（HTTP 500）", 500);
    });
    expect(h.store.toggleFavorite(perf("a"))).toBe(false);
    expect(itemIds(h)).toEqual(["b"]);
    await h.store.whenIdle();
    expect(itemIds(h)).toEqual(["b", "a"]);
    expect(h.notices.at(-1)).toBe("收藏保存失败（HTTP 500）");
  });

  test("连续点星按顺序逐个提交；前一次失败只撤回那一次，后面的操作照常生效", async () => {
    const h = harness();
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    const first = deferred<void>();
    let inFlight = 0;
    let maxInFlight = 0;
    let calls = 0;
    h.setSync(async (ops) => {
      calls += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (calls === 1) await first.promise;
        h.applyOnServer(ops);
      } finally {
        inFlight -= 1;
      }
    });

    expect(h.store.toggleFavorite(perf("x"))).toBe(true);
    expect(h.store.toggleFavorite(perf("x"))).toBe(false);
    expect(h.store.toggleFavorite(perf("x"))).toBe(true);
    expect(h.store.isFavorite("x")).toBe(true);
    await Promise.resolve();
    expect(h.syncCalls).toEqual([[{ op: "add", performanceId: "x" }]]);

    first.reject(new Error("网络断开"));
    await h.store.whenIdle();
    expect(maxInFlight).toBe(1);
    expect(h.syncCalls.map(([op]) => op!.op)).toEqual(["add", "remove", "add"]);
    expect(h.store.isFavorite("x")).toBe(true);
    expect([...h.server.keys()]).toEqual(["x"]);
    expect(h.notices).toEqual(["收藏保存失败，请稍后重试"]);
  });

  test("曲库改号时提交删旧加新，从早到晚一批提交；新编号已收藏时只删旧编号，位置不动", async () => {
    const h = harness({
      server: [["old1", 1], ["new3", 2], ["old2", 3], ["old3", 4], ["z", 5]],
      catalog: { old1: perf("new1"), old2: perf("new2"), old3: perf("new3"), new3: perf("new3"), z: perf("z") },
    });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();

    expect(h.syncCalls).toEqual([[
      { op: "remove", performanceId: "old1" }, { op: "add", performanceId: "new1" },
      { op: "remove", performanceId: "old2" }, { op: "add", performanceId: "new2" },
      { op: "remove", performanceId: "old3" }, { op: "add", performanceId: "new3" },
    ]]);
    expect(itemIds(h)).toEqual(["new2", "new1", "z", "new3"]);
    expect([...h.server.keys()].sort()).toEqual(["new1", "new2", "new3", "z"]);
  });

  test("改号提交失败时界面仍按现行演唱显示，移出收藏会删掉旧编号", async () => {
    const h = harness({ server: [["old", 1]], catalog: { old: perf("new") } });
    h.setSync(async () => {
      throw new ApiError("收藏保存失败（HTTP 503）", 503);
    });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    expect(itemIds(h)).toEqual(["new"]);
    expect(h.store.favoritesStatus.value.error).toBe("收藏曲目编号更新失败（HTTP 503）");

    h.setSync(async (ops) => h.applyOnServer(ops));
    h.store.removeFavorite("new");
    await h.store.whenIdle();
    expect(h.syncCalls.at(-1)).toEqual([{ op: "remove", performanceId: "new" }, { op: "remove", performanceId: "old" }]);
    expect(itemIds(h)).toEqual([]);
    expect(h.server.size).toBe(0);
  });

  test("登录状态复查时保留账号收藏但拒绝修改，退出登录回到本机收藏并丢弃没提交完的操作", async () => {
    const h = harness({ server: [["a", 1]], local: [perf("guest2"), perf("guest1")] });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();

    h.store.setAuth(checking);
    expect(itemIds(h)).toEqual(["a"]);
    expect(h.store.toggleFavorite(perf("b"))).toBe(false);
    expect(h.notices).toEqual(["正在确认登录状态，请稍后再试"]);
    h.store.setAuth(signedIn());
    expect(h.fetches).toBe(1);

    const hanging = deferred<void>();
    h.setSync(() => hanging.promise);
    h.store.toggleFavorite(perf("b"));
    expect(itemIds(h)).toEqual(["b", "a"]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.syncCalls).toEqual([[{ op: "add", performanceId: "b" }]]);

    h.store.setAuth(anonymous);
    expect(h.store.favoritesStatus.value.source).toBe("guest");
    expect(h.store.localFavoriteCount.value).toBe(0);
    expect(itemIds(h)).toEqual(["guest2", "guest1"]);
    hanging.reject(new Error("账号状态已变化"));
    await h.store.whenIdle();
    await Promise.resolve();
    expect(itemIds(h)).toEqual(["guest2", "guest1"]);
    expect(h.notices).toHaveLength(1);

    expect(h.store.toggleFavorite(perf("guest3"))).toBe(true);
    expect(h.localIds()).toEqual(["guest3", "guest2", "guest1"]);
  });

  test("同一账号提交时身份校验失败不按失败撤回，重新读取以服务端为准", async () => {
    const h = harness({ server: [["a", 1]] });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    h.setSync(async (ops) => {
      h.applyOnServer(ops);
      throw new AuthChangedError();
    });
    h.store.toggleFavorite(perf("b"));
    await h.store.whenIdle();
    expect(h.notices).toEqual([]);
    expect(h.fetches).toBe(2);
    expect(itemIds(h)).toEqual(["b", "a"]);
  });

  test("账号模式下本机收藏损坏时只按空计数，不提示", async () => {
    const h = harness({ server: [["a", 1]] });
    h.storage.setItem(FAVORITES_STORAGE_KEY, "{broken");
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    expect(h.store.localFavoriteCount.value).toBe(0);
    expect(h.notices).toEqual([]);
  });

  test("登录写操作结束后再读账号收藏，身份确认期间等令牌就绪", async () => {
    const requests: string[] = [];
    let token: string | null = null;
    const confirmed = deferred<string | null>();
    setFmLibraryAccess({ base: () => "https://fixture", token: () => token });
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      requests.push(input);
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer ready");
      return Response.json({ items: [{ performanceId: "a", addedAt: 1 }] });
    });
    const store = createFavoritesStore({
      storage: () => createMemoryStorage(),
      currentAccount: () => confirmed.promise,
      fetchFavorites: fetchAccountFavorites,
      syncFavorites: async () => {},
      lookup: async (ids) => ({ performances: Object.fromEntries(ids.map((id) => [id, perf(id)])), removed: {} }),
      notify: () => {},
      now: () => 1_000,
    });
    try {
      store.setAuth(anonymous);
      await store.whenIdle();
      expect(store.favoritesStatus.value.source).toBe("guest");
      store.setAuth(signedIn());
      await Promise.resolve();
      expect(requests).toHaveLength(0);
      token = "ready";
      confirmed.resolve("account-1");
      await store.whenIdle();
      expect(store.favoritesStatus.value).toEqual({ source: "account", loaded: true, error: null });
      expect(store.favoriteItems.value.map(({ id }) => id)).toEqual(["a"]);
      expect(requests.filter((url) => url.endsWith("/api/fm/favorites"))).toHaveLength(1);
    } finally {
      token = null;
      vi.unstubAllGlobals();
    }
  });

  test("身份失效（unknown）时清掉账号收藏并作废进行中的请求，之后的 unavailable 不再显示旧账号数据", async () => {
    const h = harness({ server: [["a", 1]] });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    const hanging = deferred<void>();
    h.setSync(() => hanging.promise);
    h.store.toggleFavorite(perf("b"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.syncCalls).toHaveLength(1);

    h.store.setAuth(unknown);
    expect(h.store.favoritesStatus.value).toEqual({ source: "pending", loaded: false, error: null });
    expect(trackIds(h)).toEqual([]);
    h.store.setAuth(checking);
    h.store.setAuth(unavailable);
    hanging.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(trackIds(h)).toEqual([]);
    expect(h.store.toggleFavorite(perf("c"))).toBe(false);
    expect(h.notices).toEqual(["登录状态读取失败，收藏暂时不能修改"]);

    h.setSync(async (ops) => h.applyOnServer(ops));
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    expect(itemIds(h)).toEqual(["a"]);
  });

  test("已收藏提示的撤销在换了账号后不再执行", async () => {
    const h = harness({ server: [["x", 1]] });
    h.store.setAuth(signedIn("account-1"));
    await h.store.whenIdle();
    h.store.removeFavorite("x");
    await h.store.whenIdle();
    expect(h.store.toggleFavorite(perf("x"))).toBe(true);
    const staleUndo = h.store.favoriteUndo("x");
    const undo = h.store.favoriteUndo("x");
    await h.store.whenIdle();

    h.store.undoFavorite(...undo.args);
    await h.store.whenIdle();
    expect(h.store.isFavorite("x")).toBe(false);

    h.server.set("x", 2);
    h.store.setAuth(signedIn("account-2"));
    await h.store.whenIdle();
    const calls = h.syncCalls.length;
    h.store.undoFavorite(...staleUndo.args);
    await h.store.whenIdle();
    expect(h.syncCalls).toHaveLength(calls);
    expect(h.store.isFavorite("x")).toBe(true);
    expect(h.notices).toEqual(["登录状态已经变化，撤销没有执行"]);
  });

  test("改号提交中取消收藏，改号失败后旧编号和现行编号都删掉", async () => {
    const h = harness({ server: [["old", 1]], catalog: { old: perf("new"), new: perf("new") } });
    const renaming = deferred<void>();
    h.setSync(async (ops) => {
      if (h.syncCalls.length === 1) await renaming.promise;
      h.applyOnServer(ops);
    });
    h.store.setAuth(signedIn());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.syncCalls).toEqual([[{ op: "remove", performanceId: "old" }, { op: "add", performanceId: "new" }]]);

    h.store.removeFavorite("new");
    expect(itemIds(h)).toEqual([]);
    renaming.reject(new ApiError("收藏保存失败（HTTP 503）", 503));
    await h.store.whenIdle();
    expect(h.syncCalls.at(-1)).toEqual([{ op: "remove", performanceId: "new" }, { op: "remove", performanceId: "old" }]);
    expect(h.server.size).toBe(0);
    expect(itemIds(h)).toEqual([]);
  });

  test("重读期间取消收藏，重读发现的旧编号一起删掉，不会被随后的改号加回来", async () => {
    const h = harness({ server: [["new", 1]], catalog: { old: perf("new"), new: perf("new") } });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    h.server.set("old", 2);
    h.store.refreshAccount();
    h.store.removeFavorite("new");
    await h.store.whenIdle();
    expect(h.syncCalls).toEqual([[{ op: "remove", performanceId: "new" }, { op: "remove", performanceId: "old" }]]);
    expect(h.server.size).toBe(0);
    expect(itemIds(h)).toEqual([]);
  });

  test("登录状态复查期间标签页重新可见，同一账号确认后补读一次", async () => {
    const h = harness({ server: [["a", 1]] });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    h.server.set("other-device", 9);
    h.store.setAuth(checking);
    h.store.refreshAccount();
    await h.store.whenIdle();
    expect(h.fetches).toBe(1);
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    expect(h.fetches).toBe(2);
    expect(itemIds(h)).toEqual(["other-device", "a"]);
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    expect(h.fetches).toBe(2);
  });

  test("换账号时清掉上一个账号的收藏", async () => {
    const h = harness({ server: [["a", 1]] });
    h.store.setAuth(signedIn("account-1"));
    await h.store.whenIdle();
    h.server.clear();
    h.server.set("other", 1);
    h.store.setAuth(signedIn("account-2"));
    expect(itemIds(h)).toEqual([]);
    await h.store.whenIdle();
    expect(itemIds(h)).toEqual(["other"]);
  });

  test("读取失败时显示错误，重试后恢复", async () => {
    const h = harness({ server: [["a", 1]] });
    let calls = 0;
    const store = createFavoritesStore({
      storage: () => h.storage,
      currentAccount: async () => "account-1",
      fetchFavorites: async () => {
        calls += 1;
        if (calls === 1) throw new ApiError("收藏读取失败（HTTP 502）", 502);
        return { items: [{ performanceId: "a", addedAt: 1 }] };
      },
      syncFavorites: async () => {},
      lookup: async () => ({ performances: { a: perf("a") }, removed: {} }),
      notify: () => {},
      now: () => 1_000,
    });
    store.setAuth(signedIn());
    await store.whenIdle();
    expect(store.favoritesStatus.value).toEqual({ source: "account", loaded: false, error: "收藏读取失败（HTTP 502）" });
    expect(store.toggleFavorite(perf("b"))).toBe(false);
    store.retryFavorites();
    await store.whenIdle();
    expect(store.favoritesStatus.value).toEqual({ source: "account", loaded: true, error: null });
    expect(store.favoriteItems.value.map(({ id }) => id)).toEqual(["a"]);
  });
});

describe("合并本机收藏", () => {
  function mergeFixture() {
    const mergeable = Array.from({ length: 204 }, (_, index) => perf(`g${index}`)).reverse();
    const local = [perf("gone"), perf("missing"), perf("dup"), ...mergeable];
    const catalog: Record<string, PerformanceDTO> = Object.fromEntries(mergeable.map((item) => [item.id, item]));
    catalog.dup = perf("g0");
    catalog.kept = perf("kept");
    return harness({ server: [["kept", 1]], catalog, removed: { gone: removal("gone") }, local });
  }

  test("从旧到新每批 100 个提交，几个旧编号并到同一首时只提交一次，下架和查不到的留在本机", async () => {
    const h = mergeFixture();
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    expect(h.store.localFavoriteCount.value).toBe(207);

    const result = await h.store.mergeLocalFavorites();
    await h.store.whenIdle();
    expect(result).toEqual({ merged: 205, skipped: 2 });
    expect(h.syncCalls.map((ops) => ops.length)).toEqual([100, 100, 4]);
    expect(h.syncCalls.flat().every(({ op }) => op === "add")).toBe(true);
    expect(h.syncCalls[0]!.slice(0, 2).map(({ performanceId }) => performanceId)).toEqual(["g0", "g1"]);
    expect(h.syncCalls[2]!.map(({ performanceId }) => performanceId)).toEqual(["g200", "g201", "g202", "g203"]);
    expect(h.localIds()).toEqual(["gone", "missing"]);
    expect(h.store.localFavoriteCount.value).toBe(2);
    expect(itemIds(h).slice(0, 2)).toEqual(["g203", "g202"]);
    expect(itemIds(h).at(-1)).toBe("kept");
    expect(h.store.favoriteItems.value).toHaveLength(205);
    expect(h.fetches).toBe(2);
  });

  test("中途失败时停下报错，只从本机删掉已成功的批次，合并期间本机新增的收藏保留", async () => {
    const h = mergeFixture();
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    let batches = 0;
    h.setSync(async (ops) => {
      batches += 1;
      if (batches === 1) {
        const current = JSON.parse(h.storage.getItem(FAVORITES_STORAGE_KEY)!) as PerformanceDTO[];
        h.storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([perf("late"), ...current]));
      }
      if (batches === 2) throw new ApiError("收藏保存失败（HTTP 500）", 500);
      h.applyOnServer(ops);
    });

    await expect(h.store.mergeLocalFavorites()).rejects.toThrow("合并中断：收藏保存失败（HTTP 500）。已合并 101 首。");
    await h.store.whenIdle();
    expect(h.syncCalls).toHaveLength(2);
    const local = h.localIds();
    expect(local).toHaveLength(207 - 101 + 1);
    expect(local[0]).toBe("late");
    for (const merged of ["g0", "dup", "g99"]) expect(local).not.toContain(merged);
    for (const kept of ["g100", "g203", "gone", "missing"]) expect(local).toContain(kept);
    expect(h.store.localFavoriteCount.value).toBe(107);
    expect(h.server.size).toBe(101);
    expect(h.fetches).toBe(2);
  });

  test("合并时曲库查询失败报中文错误，本机收藏不动", async () => {
    const h = harness({ local: [perf("guest")] });
    const store = createFavoritesStore({
      storage: () => h.storage,
      currentAccount: async () => "account-1",
      fetchFavorites: async () => ({ items: [] }),
      syncFavorites: async () => {},
      lookup: async () => {
        throw new TypeError("Failed to fetch");
      },
      notify: (message) => h.notices.push(message),
      now: () => 1_000,
    });
    store.setAuth(signedIn());
    await store.whenIdle();
    await expect(store.mergeLocalFavorites()).rejects.toThrow("查询曲库失败，请稍后重试");
    expect(h.localIds()).toEqual(["guest"]);
    expect(store.localFavoriteCount.value).toBe(1);
  });

  test("清空本机收藏只动本机数据", async () => {
    const h = harness({ server: [["a", 1]], local: [perf("guest")] });
    h.store.setAuth(signedIn());
    await h.store.whenIdle();
    expect(h.store.clearLocalFavorites()).toBe(true);
    expect(h.localIds()).toEqual([]);
    expect(h.store.localFavoriteCount.value).toBe(0);
    expect(itemIds(h)).toEqual(["a"]);
  });
});

describe("游客模式", () => {
  test("进入游客模式时按现行演唱刷新本机快照，旧编号并入现行编号，下架的作为下架条目", async () => {
    const h = harness({
      local: [perf("gone"), perf("bili:BVfull"), perf("bili:BVold")],
      catalog: { "bili:BVfull": perf("bili:BVfull", { videoBvid: "BVpreview" }), "bili:BVold": perf("bili:BVfull", { videoBvid: "BVpreview" }) },
      removed: { gone: removal("gone") },
    });
    h.store.setAuth(anonymous);
    expect(h.store.favoritesStatus.value).toEqual({ source: "guest", loaded: false, error: null });
    await h.store.whenIdle();
    expect(h.store.favoritesStatus.value).toEqual({ source: "guest", loaded: true, error: null });
    expect(h.localIds()).toEqual(["gone", "bili:BVfull"]);
    expect(h.store.favoriteItems.value[1]?.videoBvid).toBe("BVpreview");
    expect(h.store.favoriteTracks.value[0]).toEqual(removal("gone"));
    expect(h.syncCalls).toEqual([]);
  });

  test("写本机收藏前重读最新列表，另一个标签页的改动不会被覆盖", async () => {
    const h = harness({ local: [perf("a")] });
    h.store.setAuth(anonymous);
    await h.store.whenIdle();
    h.storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([perf("b"), perf("a")]));
    expect(h.store.toggleFavorite(perf("c"))).toBe(true);
    expect(h.localIds()).toEqual(["c", "b", "a"]);
    expect(itemIds(h)).toEqual(["c", "b", "a"]);

    h.storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([perf("d"), perf("c"), perf("b"), perf("a")]));
    expect(h.store.toggleFavorite(perf("a"))).toBe(false);
    expect(h.localIds()).toEqual(["d", "c", "b"]);
  });

  test("快照刷新期间另一个标签页新收藏的歌不会被写回覆盖", async () => {
    const h = harness({ local: [perf("bili:BVold")], catalog: { "bili:BVold": perf("bili:BVnew") } });
    const lookup = deferred<void>();
    h.setLookup(async (ids) => {
      await lookup.promise;
      return ids;
    });
    h.store.setAuth(anonymous);
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([perf("b"), perf("bili:BVold")]));
    lookup.resolve();
    await h.store.whenIdle();
    expect(h.localIds()).toEqual(["b", "bili:BVnew"]);
  });

  test("本机存储写失败时提示，收藏保持原样", async () => {
    const h = harness({ local: [perf("a")] });
    h.store.setAuth(anonymous);
    await h.store.whenIdle();
    h.storage.setItem = () => {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    };

    expect(h.store.toggleFavorite(perf("b"))).toBe(false);
    expect(itemIds(h)).toEqual(["a"]);
    expect(h.store.toggleFavorite(perf("a"))).toBe(false);
    expect(itemIds(h)).toEqual(["a"]);
    expect(h.notices).toEqual(["收藏没有保存：存储不可用或空间已满", "收藏没有保存：存储不可用或空间已满"]);
    expect(h.localIds()).toEqual(["a"]);
  });

  test("本机收藏损坏时提示并按空处理，切换收藏写回存储", async () => {
    const h = harness();
    h.storage.setItem(FAVORITES_STORAGE_KEY, "{broken");
    h.store.setAuth(anonymous);
    await h.store.whenIdle();
    expect(h.notices).toEqual(["本机收藏数据损坏，已忽略"]);
    expect(h.store.toggleFavorite(perf("a"))).toBe(true);
    expect(h.localIds()).toEqual(["a"]);
    h.store.removeFavorite("a");
    expect(h.localIds()).toEqual([]);
  });
});
