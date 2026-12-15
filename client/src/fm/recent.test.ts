import { afterEach, describe, expect, test } from "vitest";
import type { FmRecentDTO } from "./library-api";
import { shallowRef } from "vue";
import { setFmLibraryAccess } from "./account";
import { groupRecentTracks, resolveRecentTracks } from "./recent-tracks";
import { AuthChangedError, type AuthState } from "./account";
import type { PerformanceDTO } from "./asfm";
import { createRecentStore } from "./recent-store";
import { deferred } from "./test-helpers";

const signedIn = (id: string): AuthState => ({ status: "authenticated", user: { id }, error: null } as AuthState);
const anonymous: AuthState = { status: "anonymous", user: null, error: null };
const checking: AuthState = { status: "checking", user: null, error: null };

interface Call { method: string; path: string; body: unknown }
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function fakeServer(items: FmRecentDTO[], historyEnabled = true) {
  const calls: Call[] = [];
  const state = { items: [...items], historyEnabled };
  const holds = new Map<string, Promise<void>>();
  const hold = (method: string, path: string) => {
    const release = deferred<void>();
    holds.set(`${method} ${path}`, release.promise);
    return release;
  };
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "http://fixture").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path, body });
    const response = respond(method, path, body);
    const held = holds.get(`${method} ${path}`);
    holds.delete(`${method} ${path}`);
    if (held) await held;
    return response;
  };

  function respond(method: string, path: string, body: unknown): Response {
    if (path === "/api/fm/recent" && method === "GET") return Response.json(structuredClone(state));
    if (path === "/api/fm/recent" && method === "POST") {
      const { performanceId } = body as { performanceId: string };
      if (!state.historyEnabled) return Response.json({ recorded: false });
      state.items = [{ performanceId, playedAt: 9_000 }, ...state.items.filter((item) => item.performanceId !== performanceId)];
      return Response.json({ recorded: true });
    }
    if (path === "/api/fm/recent" && method === "DELETE") {
      state.items = [];
      return Response.json({ ok: true });
    }
    if (path.startsWith("/api/fm/recent/") && method === "DELETE") {
      const id = decodeURIComponent(path.slice("/api/fm/recent/".length));
      state.items = state.items.filter((item) => item.performanceId !== id);
      return Response.json({ ok: true });
    }
    if (path === "/api/fm/preferences" && method === "PUT") {
      state.historyEnabled = (body as { historyEnabled: boolean }).historyEnabled;
      return Response.json({ historyEnabled: state.historyEnabled });
    }
    return new Response("not found", { status: 404 });
  }
  return { calls, state, hold };
}

const recent = (performanceId: string, playedAt: number): FmRecentDTO => ({ performanceId, playedAt });
const unknown: AuthState = { status: "unknown", user: null, error: null };

function storeFor(initial: AuthState, confirmAccount?: () => Promise<string | null>) {
  const auth = shallowRef(initial);
  const setAuth = (next: AuthState) => { auth.value = next; };
  setFmLibraryAccess({ base: () => "https://fixture", token: () => "test-token" });
  const store = createRecentStore({
    auth: () => auth.value,
    confirmAccount: confirmAccount ?? (async () => {
      const state = auth.value;
      return state.status === "authenticated" ? state.user.id : null;
    }),
  });
  return { store, setAuth };
}
const ids = (store: ReturnType<typeof createRecentStore>) => store.data.value?.items.map((item) => item.performanceId);

describe("最近播放存储", () => {
  test("读取后记录一首：移到最前、重复的只留一条", async () => {
    const server = fakeServer([recent("a", 3), recent("b", 2), recent("c", 1)]);
    const { store } = storeFor(signedIn("u1"));
    await store.load();
    expect(store.status.value).toBe("ready");
    expect(ids(store)).toEqual(["a", "b", "c"]);

    await store.record("c");
    expect(ids(store)).toEqual(["c", "a", "b"]);
    expect(server.calls.at(-1)).toEqual({ method: "POST", path: "/api/fm/recent", body: { performanceId: "c" } });
  });

  test("开关关着时不发记录请求、不更新列表；服务端说没记（别的设备关了开关）时同步开关", async () => {
    const server = fakeServer([recent("a", 1)]);
    const { store } = storeFor(signedIn("u1"));
    await store.load();

    await store.setHistoryEnabled(false);
    expect(store.data.value?.historyEnabled).toBe(false);
    const before = server.calls.length;
    await store.record("b");
    expect(server.calls.slice(before).map(({ method }) => method)).toEqual(["GET"]);
    expect(ids(store)).toEqual(["a"]);

    await store.setHistoryEnabled(true);
    server.state.historyEnabled = false;
    await store.record("b");
    expect(ids(store)).toEqual(["a"]);
    expect(store.data.value?.historyEnabled).toBe(false);
  });

  test("还没读过就听满：先读开关，关着时只读不记，开着时读完再记", async () => {
    const off = fakeServer([recent("a", 1)], false);
    const closed = storeFor(signedIn("u1")).store;
    await closed.record("b");
    expect(off.calls.map(({ method }) => method)).toEqual(["GET"]);
    expect(closed.data.value?.historyEnabled).toBe(false);

    const on = fakeServer([recent("a", 1)]);
    const open = storeFor(signedIn("u1")).store;
    await open.record("b");
    expect(on.calls.map(({ method }) => method)).toEqual(["GET", "POST"]);
    expect(ids(open)).toEqual(["b", "a"]);
  });

  test("在别的标签页或设备重新打开开关后，下一次听满先重读开关再记", async () => {
    const server = fakeServer([recent("a", 1)], false);
    const { store } = storeFor(signedIn("u1"));
    await store.load();
    server.state.historyEnabled = true;
    await store.record("b");
    expect(server.calls.map(({ method }) => method)).toEqual(["GET", "GET", "POST"]);
    expect(store.data.value?.historyEnabled).toBe(true);
    expect(ids(store)).toEqual(["b", "a"]);
  });

  test("开关读取失败时这次不记", async () => {
    const methods: string[] = [];
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      methods.push((init?.method ?? "GET").toUpperCase());
      return new Response("down", { status: 503 });
    };
    const { store } = storeFor(signedIn("u1"));
    const warn = console.warn;
    console.warn = () => {};
    try {
      await store.record("b");
    } finally {
      console.warn = warn;
    }
    expect(methods).toEqual(["GET"]);
    expect(store.status.value).toBe("error");
  });

  test("读到开着之后重读失败：听满时先再读一次，仍失败就不记；重读中听满、重读失败时也不记", async () => {
    fakeServer([recent("a", 1)]);
    const serverFetch = globalThis.fetch;
    const methods: string[] = [];
    let readFailure: Promise<void> | null = null;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      methods.push(method);
      if (readFailure && method === "GET") {
        await readFailure;
        return new Response("down", { status: 503 });
      }
      return serverFetch(input, init);
    };
    const { store } = storeFor(signedIn("u1"));
    await store.load();
    expect(store.data.value?.historyEnabled).toBe(true);
    const warn = console.warn;
    console.warn = () => {};
    try {
      readFailure = Promise.resolve();
      await store.load();
      expect(store.status.value).toBe("error");
      methods.length = 0;
      await store.record("b");
      expect(methods).toEqual(["GET"]);

      const release = deferred<void>();
      readFailure = release.promise;
      methods.length = 0;
      const reread = store.load();
      const recorded = store.record("c");
      release.resolve();
      await Promise.all([reread, recorded]);
      expect(methods).toEqual(["GET"]);
    } finally {
      console.warn = warn;
    }
    expect(ids(store)).toEqual(["a"]);
  });

  test("听满先排进队列、随后才开始重读时照常记录", async () => {
    const server = fakeServer([recent("a", 1)]);
    let gate: Promise<void> | null = null;
    const { store } = storeFor(signedIn("u1"), async () => {
      if (gate) await gate;
      return "u1";
    });
    await store.load();
    const release = deferred<void>();
    gate = release.promise;
    const recorded = store.record("b");
    const reread = store.load();
    expect(store.status.value).toBe("loading");
    release.resolve();
    await Promise.all([recorded, reread]);
    expect(server.calls.filter(({ method }) => method === "POST")).toHaveLength(1);
    expect(ids(store)).toEqual(["b", "a"]);
  });

  test("重读失败后、记录排到前又开始一次重读时，不按失败前的开关记录", async () => {
    fakeServer([recent("a", 1)]);
    const serverFetch = globalThis.fetch;
    const methods: string[] = [];
    let failReads = false;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      methods.push(method);
      if (failReads && method === "GET") return new Response("down", { status: 503 });
      return serverFetch(input, init);
    };
    let confirms = 0;
    const release = deferred<void>();
    const { store } = storeFor(signedIn("u1"), async () => {
      if (++confirms === 3) await release.promise;
      return "u1";
    });
    await store.load();
    failReads = true;
    const warn = console.warn;
    console.warn = () => {};
    try {
      const before = store.load();
      const recorded = store.record("b");
      await before;
      expect(store.status.value).toBe("error");
      const after = store.load();
      expect(store.status.value).toBe("loading");
      release.resolve();
      await Promise.all([recorded, after]);
    } finally {
      console.warn = warn;
    }
    expect(methods).not.toContain("POST");
    expect(ids(store)).toEqual(["a"]);
  });

  test("删单条：改过号的演唱存的几个编号一起删", async () => {
    const server = fakeServer([recent("new", 3), recent("other", 2), recent("old", 1)]);
    const { store } = storeFor(signedIn("u1"));
    await store.load();
    await store.remove(["new", "old"]);
    expect(ids(store)).toEqual(["other"]);
    expect(server.state.items.map((item) => item.performanceId)).toEqual(["other"]);
  });

  test("清空全部，开关不变", async () => {
    fakeServer([recent("a", 2), recent("b", 1)]);
    const { store } = storeFor(signedIn("u1"));
    await store.load();
    await store.clear(store.accountEpoch.value);
    expect(store.data.value).toEqual({ items: [], historyEnabled: true });
  });

  test("退出登录、身份失效或换账号时清掉内存里的记录，游客不发请求；登录状态确认中保留", async () => {
    const server = fakeServer([recent("a", 1)]);
    const { store, setAuth } = storeFor(signedIn("u1"));
    await store.load();

    setAuth(checking);
    store.syncAccount();
    expect(ids(store)).toEqual(["a"]);
    const before = server.calls.length;

    setAuth(signedIn("u1"));
    store.syncAccount();
    expect(ids(store)).toEqual(["a"]);

    setAuth(anonymous);
    store.syncAccount();
    expect(store.data.value).toBeNull();
    expect(store.status.value).toBe("idle");
    await store.record("b");
    expect(server.calls.length).toBe(before);

    setAuth(signedIn("u1"));
    await store.load();
    setAuth(unknown);
    store.syncAccount();
    expect(store.data.value).toBeNull();

    setAuth(signedIn("u1"));
    await store.load();
    setAuth(signedIn("u2"));
    store.syncAccount();
    expect(store.data.value).toBeNull();
  });

  test("刚在顶栏登录、登录请求还没收尾时先等确认账号再读；确认出来换了人就不读", async () => {
    const server = fakeServer([recent("a", 1)]);
    const confirmed = deferred<string | null>();
    const { store } = storeFor(signedIn("u1"), () => confirmed.promise);
    const loading = store.load();
    expect(store.load()).toBe(loading);
    await Promise.resolve();
    expect(server.calls.length).toBe(0);
    confirmed.resolve("u1");
    await loading;
    expect(server.calls.length).toBe(1);
    expect(ids(store)).toEqual(["a"]);

    const second = deferred<string | null>();
    const other = storeFor(signedIn("u1"), () => second.promise);
    const pending = other.store.load();
    other.setAuth(signedIn("u2"));
    other.store.syncAccount();
    second.resolve("u2");
    await pending;
    expect(server.calls.length).toBe(1);
    expect(other.store.data.value).toBeNull();
    expect(other.store.status.value).toBe("idle");
  });

  test("请求还没回来就退出登录：回来的结果不写进内存", async () => {
    const response = deferred<Response>();
    let requested = 0;
    globalThis.fetch = () => {
      requested += 1;
      return response.promise;
    };
    const { store, setAuth } = storeFor(signedIn("u1"));
    const loading = store.load();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requested).toBe(1);
    setAuth(anonymous);
    store.syncAccount();
    response.resolve(Response.json({ items: [recent("a", 1)], historyEnabled: true }));
    await loading;
    expect(store.data.value).toBeNull();
    expect(store.status.value).toBe("idle");
  });

  test("记录、删除、清空和开关按发起顺序执行：迟到的记录不会在清空后把曲目加回来", async () => {
    const server = fakeServer([recent("a", 1)]);
    const { store } = storeFor(signedIn("u1"));
    await store.load();
    const slowPost = server.hold("POST", "/api/fm/recent");
    const recording = store.record("b");
    const clearing = store.clear(store.accountEpoch.value);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(server.calls.map(({ method }) => method)).toEqual(["GET", "POST"]);
    slowPost.resolve();
    await Promise.all([recording, clearing]);
    expect(server.calls.map(({ method }) => method)).toEqual(["GET", "POST", "DELETE"]);
    expect(store.data.value?.items).toEqual([]);
    expect(server.state.items).toEqual([]);
  });

  test("重读还没回来时关掉开关：读取结果不会把开关盖回打开", async () => {
    const server = fakeServer([recent("a", 1)]);
    const { store } = storeFor(signedIn("u1"));
    await store.load();
    const slowGet = server.hold("GET", "/api/fm/recent");
    const reloading = store.load();
    const saving = store.setHistoryEnabled(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    slowGet.resolve();
    await Promise.all([reloading, saving]);
    expect(server.calls.map(({ method }) => method)).toEqual(["GET", "GET", "PUT"]);
    expect(store.data.value?.historyEnabled).toBe(false);
  });

  test("开关在排到时再看：先打开开关再记录，记录照常发出", async () => {
    const server = fakeServer([], false);
    const { store } = storeFor(signedIn("u1"));
    await store.load();
    await Promise.all([store.setHistoryEnabled(true), store.record("a")]);
    expect(ids(store)).toEqual(["a"]);
    expect(server.state.items.map(({ performanceId }) => performanceId)).toEqual(["a"]);
  });

  test("登录状态复查中听满的记录先挂起，确认还是同一账号后提交；换了账号就丢掉", async () => {
    const server = fakeServer([recent("a", 1)]);
    let confirm = deferred<string | null>();
    const { store, setAuth } = storeFor(signedIn("u1"), () => confirm.promise);
    const loading = store.load();
    confirm.resolve("u1");
    await loading;

    confirm = deferred<string | null>();
    setAuth(checking);
    store.syncAccount();
    const recording = store.record("b");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(server.calls.length).toBe(1);
    setAuth(signedIn("u1"));
    store.syncAccount();
    confirm.resolve("u1");
    await recording;
    expect(server.calls.at(-1)?.method).toBe("POST");
    expect(ids(store)).toEqual(["b", "a"]);

    confirm = deferred<string | null>();
    setAuth(checking);
    store.syncAccount();
    const dropped = store.record("c");
    setAuth(signedIn("u2"));
    store.syncAccount();
    confirm.resolve("u2");
    await dropped;
    expect(server.calls.length).toBe(2);
    expect(store.data.value).toBeNull();
  });

  test("清空绑定确认框打开时的账号：换号后点清空会报错，不发请求", async () => {
    const server = fakeServer([recent("a", 1)]);
    const { store, setAuth } = storeFor(signedIn("u1"));
    await store.load();
    const opened = store.accountEpoch.value;
    setAuth(signedIn("u2"));
    store.syncAccount();
    expect(store.accountEpoch.value).not.toBe(opened);
    await store.load();
    await expect(store.clear(opened)).rejects.toBeInstanceOf(AuthChangedError);
    expect(server.calls.some(({ method }) => method === "DELETE")).toBe(false);
  });

  test("读取失败时报错，可以重读", async () => {
    let fail = true;
    globalThis.fetch = async () => fail
      ? new Response("down", { status: 503 })
      : Response.json({ items: [recent("a", 1)], historyEnabled: true });
    const { store } = storeFor(signedIn("u1"));
    const warn = console.warn;
    console.warn = () => {};
    try {
      await store.load();
    } finally {
      console.warn = warn;
    }
    expect(store.status.value).toBe("error");
    fail = false;
    await store.load();
    expect(ids(store)).toEqual(["a"]);
  });
});

const perf = (id: string) => ({ id, title: id }) as PerformanceDTO;

describe("最近播放页的曲目", () => {
  test("改号的编号显示现行演唱并和新编号合成一行，下架和查不到的不显示", () => {
    const current = perf("new");
    const tracks = resolveRecentTracks(
      [recent("new", 5), recent("gone", 4), recent("x", 3), recent("old", 2), recent("unknown", 1)],
      { new: current, old: current, gone: null, x: perf("x") },
    );
    expect(tracks.map(({ track, playedAt, storedIds }) => [track.id, playedAt, storedIds])).toEqual([
      ["new", 5, ["new", "old"]],
      ["x", 3, ["x"]],
    ]);
  });

  test("按北京时间分今天、昨天、更早，空组不出现", () => {
    const at = (iso: string) => Date.parse(iso);
    const now = at("2026-12-15T01:00:00+08:00");
    const tracks = [
      { track: perf("today"), playedAt: at("2026-12-15T00:10:00+08:00"), storedIds: ["today"] },
      { track: perf("yesterday"), playedAt: at("2026-12-14T23:59:00+08:00"), storedIds: ["yesterday"] },
      { track: perf("earlier"), playedAt: at("2026-12-13T12:00:00+08:00"), storedIds: ["earlier"] },
    ];
    expect(groupRecentTracks(tracks, now).map(({ label, tracks }) => [label, tracks.map(({ id }) => id)])).toEqual([
      ["今天", ["today"]],
      ["昨天", ["yesterday"]],
      ["更早", ["earlier"]],
    ]);
    expect(groupRecentTracks(tracks.slice(2), now).map(({ label }) => label)).toEqual(["更早"]);
  });
});
