import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { plateCard, plateSet } from "../pet/plates";
import { TERMS_VERSION } from "../legal";
import { APP_VERSION } from "../version";
import { withEconomy } from "../test/economy";

let player: typeof import("./player") | undefined;
const response = (data: unknown) => ({ ok: true, json: async () => data }) as Response;
const statusFor = (server: string) => ({ shards: server === "a" ? 800 : 0 });
const collectionFor = (server: string) => ({ owned: { [server]: 1 }, recent: [] });

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", { getItem: withEconomy(() => null, "http://a"), setItem: () => {} });
});
afterEach(async () => {
  player?.stopReporting();
  await vi.advanceTimersByTimeAsync(0);
  player = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup(server = "http://a", agreed = true) {
  const { settings } = await import("./settings");
  settings.serverUrl = server;
  if (agreed) { settings.termsAgreed = TERMS_VERSION; settings.statementSeen = APP_VERSION; }
  player = await import("./player");
  player.startReporting();
  return { settings, p: player };
}

it("signing in moves new input to the account save while pending input stays with the guest save", async () => {
  const activities: string[] = [];
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const headers = init!.headers as Record<string, string>;
    if (url.endsWith("/activity")) activities.push(headers.Authorization ?? headers["X-Player-Token"]!);
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { shards: 0 });
  });
  // Account tokens only go to trusted servers; tests run as a dev build, which trusts localhost.
  const { p, settings } = await setup("http://localhost:1");
  await vi.advanceTimersByTimeAsync(0);
  const guest = p.token;
  p.countInput();
  await p.setAccount({ server: settings.serverUrl, token: "acct", user: { id: "u", username: "alice", email: "a@example.com" } }, true);
  p.countInput();
  await vi.advanceTimersByTimeAsync(20000);
  expect(p.token).not.toBe(guest);
  expect(activities).toEqual([guest, "Bearer acct"]);
});

it("keeps pending batches and their retries at the original server", async () => {
  const activities: { url: string; body: unknown }[] = [];
  let failA = true;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const server = new URL(url).hostname;
    if (url.endsWith("/activity")) {
      activities.push({ url, body: JSON.parse(init!.body as string) });
      if (server === "a" && failA) { failA = false; throw new TypeError("offline"); }
    }
    return response(url.endsWith("/collection") ? collectionFor(server) : statusFor(server));
  });
  const { settings, p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(p.collection.owned).toEqual({ a: 1 });
  p.countInput();
  settings.serverUrl = "http://b";
  expect(p.status.value).toBeNull();
  expect(p.collection.owned).toEqual({});
  await vi.advanceTimersByTimeAsync(0);
  expect(p.online.value).toBe(true);
  p.countInput(); p.countInput();
  await vi.advanceTimersByTimeAsync(20000);
  expect(activities.map((r) => r.url)).toEqual(["http://a/api/activity", "http://a/api/activity", "http://b/api/activity"]);
  expect(activities[0]).toEqual(activities[1]);
  expect(activities[2].body).toMatchObject({ taps: 2, sequence: 1 });
  expect(p.status.value?.shards).toBe(0);
  expect(p.collection.owned).toEqual({ b: 1 });
});

it("marks the version outdated while the server refuses it, keeps the taps, and clears once it is taken again", async () => {
  let refuse = false;
  const sent: unknown[] = [];
  const outdated = { ok: false, status: 426, json: async () => ({ detail: { code: "client_outdated", message: "请更新" } }) } as Response;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (refuse && (url.endsWith("/presence") || url.endsWith("/activity"))) return outdated;
    if (url.endsWith("/activity")) sent.push(JSON.parse(init!.body as string));
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { shards: 320 });
  });
  const { clientOutdated } = await import("./outdated");
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(clientOutdated.value).toBe(false);
  refuse = true;
  p.countInput();
  await vi.advanceTimersByTimeAsync(20000);
  expect(clientOutdated.value).toBe(true);
  refuse = false;
  await vi.advanceTimersByTimeAsync(20000);
  expect(clientOutdated.value).toBe(false);
  expect(sent).toMatchObject([{ taps: 1, sequence: 1 }]);
});

it("ignores a previous server's slow refresh after switching", async () => {
  let release!: (r: Response) => void;
  const slow = new Promise<Response>((resolve) => { release = resolve; });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "http://a/api/me") return slow;
    const server = new URL(url).hostname;
    return response(url.endsWith("/collection") ? collectionFor(server) : statusFor(server));
  });
  const { settings, p } = await setup();
  settings.serverUrl = "http://b";
  await vi.advanceTimersByTimeAsync(0);
  release(response(statusFor("a")));
  await vi.advanceTimersByTimeAsync(0);
  expect(p.status.value?.shards).toBe(0);
  expect(p.collection.owned).toEqual({ b: 1 });
});

it("discards a draw result after switching servers", async () => {
  let release!: (r: Response) => void;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/resonance/draw")) return new Promise<Response>((resolve) => { release = resolve; });
    const server = new URL(url).hostname;
    return response(url.endsWith("/collection") ? collectionFor(server) : statusFor(server));
  });
  const { settings, p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  const draw = p.resonate();
  await vi.advanceTimersByTimeAsync(0);
  settings.serverUrl = "http://b";
  await vi.advanceTimersByTimeAsync(0);
  release(response({ shards: 800, drops: [] }));
  expect(await draw).toBeNull();
  expect(p.status.value?.shards).toBe(0);
});

it("sends nothing to the server until the terms are agreed, then starts reporting", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { shards: 0 });
  });
  const { p, settings } = await setup("http://a", false);
  p.countInput();
  await vi.advanceTimersByTimeAsync(60000);
  expect(urls).toEqual([]);
  settings.termsAgreed = TERMS_VERSION;
  settings.statementSeen = APP_VERSION;
  await vi.advanceTimersByTimeAsync(0);
  expect(urls.some((u) => u.endsWith("/me"))).toBe(true);
  await vi.advanceTimersByTimeAsync(20000);
  expect(urls.some((u) => u.endsWith("/presence"))).toBe(true);
});

it("keeps a cooldown report and the last batch unsent before the terms are agreed", async () => {
  const fetch = vi.fn(async () => response({ shards: 0 }));
  vi.stubGlobal("fetch", fetch);
  const { p } = await setup("http://a", false);
  p.countInput();
  p.reportCooldown(Date.now() + 5000);
  p.stopReporting();
  await vi.advanceTimersByTimeAsync(30000);
  expect(fetch).not.toHaveBeenCalled();
});

it("reports running time even when there are no key presses", async () => {
  const heartbeats: { session: string; tickets?: boolean }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/presence")) heartbeats.push(JSON.parse(init!.body as string));
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : {
      shards: 320,
    });
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(40000);
  expect(heartbeats).toHaveLength(3);
  expect(new Set(heartbeats.map((body) => body.session)).size).toBe(1);
  expect(heartbeats.map((body) => body.tickets)).toEqual([true, true, true]);
  expect(p.draws.value).toBe(2);
  p.stopReporting();
  await vi.advanceTimersByTimeAsync(40000);
  expect(heartbeats).toHaveLength(3);
});

it("equips an original member when a saved skin is locked after collection loads", async () => {
  vi.stubGlobal("fetch", async (url: string) => response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { shards: 1600 }));
  const { settings, p } = await setup();
  settings.character = "贝拉山海经";
  await vi.advanceTimersByTimeAsync(0);
  expect(settings.character).toBe("贝拉");
  settings.character = "贝拉山海经";
  p.online.value = false;
  p.sanitizeLoadout();
  expect(settings.character).toBe("贝拉山海经");
  p.online.value = true;
  p.collection.owned["char:贝拉山海经"] = 1;
  p.sanitizeLoadout();
  expect(settings.character).toBe("贝拉山海经");
});

it("takes off a plate whose set is not collected and sends the one that is", async () => {
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/loadout?photos=1") && init?.body) sent.push(JSON.parse(String(init.body)));
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { shards: 1600 });
  });
  const { settings, p } = await setup();
  settings.plate = "c1762331462002";
  await vi.advanceTimersByTimeAsync(0);
  expect(settings.plate).toBe("");
  // The big hidden card alone no longer unlocks its plate.
  p.collection.owned["card:c1762331462002"] = 1;
  settings.plate = "c1762331462002";
  p.sanitizeLoadout();
  expect(settings.plate).toBe("");
  for (const c of plateSet(plateCard("c1762331462002")!)) p.collection.owned[`card:${c.id}`] = 1;
  settings.plate = "c1762331462002";
  p.sanitizeLoadout();
  expect(settings.plate).toBe("c1762331462002");
  await vi.advanceTimersByTimeAsync(500);
  expect(sent.at(-1)).toMatchObject({ plate: "c1762331462002" });
});

it("takes off 阿草's plate before a server without the set ever hears of it", async () => {
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/loadout?photos=1") && init?.body) {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      // an older server knows no such plate
      if (body.plate === "achao") return { ok: false, status: 400, json: async () => ({ detail: { code: "bad_item", message: "not a big hidden card" } }) } as Response;
    }
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: "p1", shards: 1600 });
  });
  const { settings } = await import("./settings");
  settings.plate = "achao";
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(500);
  expect(settings.plate).toBe("");
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.some((b) => (b as { plate?: unknown }).plate === "achao")).toBe(false);
  expect(p.error.value).toBe("");
});

// ---------------------------------------------------------------- loadout ownership
const OWNER = "asoultappo.loadoutOwner.v1";
function memoryStorage(initial: Record<string, string> = {}) {
  const saved = new Map(Object.entries(initial));
  return {
    saved,
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  };
}
function loadoutServer(stored: unknown, failPull = false, pullGate: Promise<void> = Promise.resolve()) {
  const calls: string[] = [];
  const pushed: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/loadout?photos=1")) {
      if (init?.method === "POST") {
        calls.push("push");
        pushed.push(JSON.parse(String(init.body)));
        return response(stored);
      }
      calls.push("pull");
      await pullGate;
      return failPull ? ({ ok: false, status: 500, json: async () => ({}) } as Response) : response(stored);
    }
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: "p1", shards: 0 });
  });
  return { calls, pushed };
}

it("pushes the local loadout to the save it belongs to", async () => {
  vi.stubGlobal("localStorage", memoryStorage({ [OWNER]: "http://a|p1" }));
  const { calls, pushed } = loadoutServer({ character: "贝拉", favorites: [], plate: null });
  const { settings } = await setup();
  settings.character = "乃琳";
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual(["push"]);
  expect(pushed[0]).toMatchObject({ character: "乃琳" });
  expect(settings.character).toBe("乃琳");
});

it("loads the stored loadout of another save instead of pushing the local one to it", async () => {
  const storage = memoryStorage({ [OWNER]: "http://a|old" });
  vi.stubGlobal("localStorage", storage);
  const { starterEmotesOf } = await import("../items");
  const favorites = starterEmotesOf("贝拉").slice(0, 2);
  const { calls, pushed } = loadoutServer({ character: "贝拉", favorites, plate: null });
  const { settings } = await setup();
  settings.character = "乃琳";
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual(["pull"]);
  expect(settings.character).toBe("贝拉");
  expect(settings.favorites).toEqual(favorites);
  expect(storage.saved.get(OWNER)).toBe("http://a|p1");
  // From now on local changes belong to this save.
  settings.character = "嘉然";
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual(["pull", "push"]);
  expect(pushed[0]).toMatchObject({ character: "嘉然" });
});

it("gives another save this device's board nick and opt-out once its loadout is loaded", async () => {
  vi.stubGlobal("localStorage", memoryStorage({ [OWNER]: "http://a|old" }));
  const { calls, pushed } = loadoutServer({ character: "贝拉", favorites: [], plate: null, showcase: [], nick: "", board: true });
  const { settings: local } = await import("./settings");
  local.nick = "LEN";
  local.onBoard = false;
  await setup();
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual(["pull", "push"]);
  expect(pushed[0]).toMatchObject({ character: "贝拉", nick: "LEN", board: false });
});

it("does not push local changes to another save while its loadout is loading", async () => {
  vi.stubGlobal("localStorage", memoryStorage({ [OWNER]: "http://a|old" }));
  let release!: () => void;
  const { calls } = loadoutServer({ character: "贝拉", favorites: [], plate: null }, false, new Promise((r) => { release = r; }));
  const { settings } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toEqual(["pull"]);
  settings.character = "乃琳";
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual(["pull"]);
  release();
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual(["pull"]);
  expect(settings.character).toBe("贝拉");
});

it("a save that never chose a character keeps the member of the local one", async () => {
  vi.stubGlobal("localStorage", memoryStorage({ [OWNER]: "http://a|old" }));
  loadoutServer({ character: null, favorites: [], plate: null });
  const { settings } = await setup();
  settings.character = "贝拉山海经";
  await vi.advanceTimersByTimeAsync(0);
  expect(settings.character).toBe("贝拉");
});

it("pushes nothing to another save when its loadout cannot be loaded", async () => {
  const storage = memoryStorage({ [OWNER]: "http://a|old" });
  vi.stubGlobal("localStorage", storage);
  const { calls } = loadoutServer(null, true);
  const { settings } = await setup();
  settings.character = "乃琳";
  await vi.advanceTimersByTimeAsync(500);
  settings.character = "嘉然";
  await vi.advanceTimersByTimeAsync(500);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every((c) => c === "pull")).toBe(true);
  expect(storage.saved.get(OWNER)).toBe("http://a|old");
});

it("tries again after a heartbeat when another save's loadout could not be loaded", async () => {
  const storage = memoryStorage({ [OWNER]: "http://a|old" });
  vi.stubGlobal("localStorage", storage);
  let fail = true;
  let pulls = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/loadout?photos=1") && init?.method !== "POST") {
      pulls++;
      return fail ? ({ ok: false, status: 500, json: async () => ({}) } as Response) : response({ character: "贝拉", favorites: [], plate: null });
    }
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: "p1", shards: 0 });
  });
  const { settings } = await setup();
  settings.character = "乃琳";
  await vi.advanceTimersByTimeAsync(500);
  expect(storage.saved.get(OWNER)).toBe("http://a|old");
  fail = false;
  const before = pulls;
  await vi.advanceTimersByTimeAsync(20000);
  expect(pulls).toBe(before + 1);
  expect(settings.character).toBe("贝拉");
  expect(storage.saved.get(OWNER)).toBe("http://a|p1");
});

it("the first run adopts the current save and keeps the local loadout", async () => {
  const storage = memoryStorage();
  vi.stubGlobal("localStorage", storage);
  const { calls, pushed } = loadoutServer({ character: "贝拉", favorites: [], plate: null });
  const { settings } = await setup();
  settings.character = "乃琳";
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual(["push"]);
  expect(pushed[0]).toMatchObject({ character: "乃琳" });
  expect(storage.saved.get(OWNER)).toBe("http://a|p1");
});

it("never uses a stored account session on an untrusted server", async () => {
  const session = { server: "http://a", token: "acct", user: { id: "u", username: "alice", email: null } };
  vi.stubGlobal("localStorage", memoryStorage({ "asoultappo.account.v1": JSON.stringify(session) }));
  const auth: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const headers = init!.headers as Record<string, string>;
    auth.push(headers.Authorization ?? "guest");
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: "p1", shards: 0 });
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(p.account.value?.token).toBe("acct");
  expect(p.activeAccount()).toBeNull();
  expect(auth.length).toBeGreaterThan(0);
  expect(auth.every((a) => a === "guest")).toBe(true);
});

it("keeps a scratch card's prize out of the balance until the card is revealed", async () => {
  const calls: string[] = [];
  const card = { id: 7, cells: ["200", "200", "200", "500", "1000", "500", "1000", "achao.01", "achao.01"] };
  let revealed = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const status = { player: "p1", shards: revealed ? 1300 : 1100, scratch: { left: 19, pity: 1 } };
    if (path === "/api/scratch" && init?.method === "POST") return response({ ...status, card });
    if (path === "/api/scratch") return response({ day: "2026-11-09", left: 19, pity: 1, card: revealed ? null : card });
    if (path === "/api/scratch/reveal") {
      expect(JSON.parse(init!.body as string)).toEqual({ card: 7 });
      revealed = true;
      return response({ ...status, shards: 1300, prize: { shards: 200, item: null } });
    }
    return response(path === "/api/collection" ? { owned: {}, recent: [] } : status);
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await p.buyScratch()).toEqual(card);
  expect(p.scratchCard.value).toEqual(card);
  expect(p.shards.value).toBe(1100);
  expect(p.status.value).not.toHaveProperty("card");
  // another visit to the page finds the same card
  p.scratchCard.value = null;
  await p.loadScratch();
  expect(p.scratchCard.value).toEqual(card);
  expect(await p.revealScratch(7)).toEqual({ shards: 200, item: null });
  expect(p.shards.value).toBe(1300);
  expect(p.scratchCard.value).toBeNull();
  expect(p.status.value).not.toHaveProperty("prize");
  expect(calls.filter((c) => c.includes("scratch"))).toEqual(
    ["POST /api/scratch", "GET /api/scratch", "POST /api/scratch/reveal"]);
});

it("adds a scratch emote to the collection and leaves a card that could not be revealed on the table", async () => {
  const card = { id: 3, cells: Array.from({ length: 9 }, (_, n) => (n < 3 ? "achao.02" : String(n))) };
  let down = true;
  let owned: Record<string, number> = {};
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname;
    const status = { player: "p1", shards: 500, scratch: { left: 19, pity: 0 } };
    if (path === "/api/scratch") return response({ ...status, card });
    if (path === "/api/scratch/reveal") {
      if (down) throw new TypeError("offline");
      owned = { "emote:achao.02": 1 };
      return response({ ...status, prize: { shards: 0, item: "emote:achao.02" } });
    }
    return response(path === "/api/collection" ? { owned, recent: [] } : status);
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  await p.buyScratch();
  expect(await p.revealScratch(3)).toBeNull();
  expect(p.scratchCard.value).toEqual(card);
  expect(p.error.value).toBe("无法连接服务器");
  down = false;
  expect(await p.revealScratch(3)).toEqual({ shards: 0, item: "emote:achao.02" });
  expect(p.collection.owned).toEqual({ "emote:achao.02": 1 });
  expect(p.freshItems.has("emote:achao.02")).toBe(true);
  expect(p.scratchCard.value).toBeNull();
});

it("forgets the scratch card on the table when another save is selected", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname;
    const status = { player: new URL(url).hostname, shards: 500, scratch: { left: 19, pity: 0 } };
    if (path === "/api/scratch") return response({ ...status, card: { id: 1, cells: [] } });
    return response(path === "/api/collection" ? { owned: {}, recent: [] } : status);
  });
  const { p, settings } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  await p.buyScratch();
  expect(p.scratchCard.value).not.toBeNull();
  settings.serverUrl = "http://b";
  expect(p.scratchCard.value).toBeNull();
});

it("asks nothing about scratch cards from a server that has none", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path.startsWith("/api/scratch")) return { ok: false, status: 404, json: async () => ({ detail: "Not Found" }) } as Response;
    return response(path === "/api/collection" ? { owned: {}, recent: [] } : { player: "p1", shards: 500 });
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  await p.loadScratch();
  expect(calls.filter((c) => c.includes("scratch"))).toEqual([]);
  expect(p.error.value).toBe("");
  expect(p.scratchCard.value).toBeNull();
});

it("offers the update rewards this version reaches and claims them in one request", async () => {
  const claims: string[] = [];
  let open = [{ id: 1, version: "0.0.1", shards: 300 }, { id: 2, version: "999.0.0", shards: 900 }];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/collection")) return response({ owned: {}, recent: [] });
    if (url.endsWith("/update-reward")) {
      claims.push((init!.headers as Record<string, string>)["X-Client-Version"]!);
      open = open.filter((r) => r.id !== 1);
      return response({ shards: 1900, updateRewards: open, reward: { shards: 300, ids: [1] } });
    }
    return response({ shards: 1600, updateRewards: open });
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(p.updateRewards.value.map((r) => r.id)).toEqual([1]);
  expect(await p.claimUpdateRewards()).toBe(300);
  expect(claims).toHaveLength(1);
  expect(p.status.value?.shards).toBe(1900);
  expect(p.updateRewards.value).toEqual([]);
});

// ---------------------------------------------------------------- draws whose answer was lost
/** A server that holds [total] draws; the draw request's answer never comes back (`lose`). */
function drawServer(opts: { draws: boolean; lose: "network" | "refused" }) {
  let total = 5;
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    asked.push(`${init?.method ?? "GET"} ${path}`);
    if (path.endsWith("/resonance/draw")) {
      if (opts.lose === "refused") {
        return { ok: false, status: 409, json: async () => ({ detail: { code: "no_shards", message: "碎片不足" } }) } as Response;
      }
      if (opts.draws) total += 2;
      throw new TypeError("Failed to fetch");
    }
    if (path.endsWith("/resonance/history")) {
      // Newest first: the two drawn, then older rows that are not this draw.
      return response({ next: null, drops: [
        { id: 9, item: "holo:c1781070981002", rarity: "common", new: true, ts: 2, source: "draw" },
        { id: 8, item: "card:c1762331462002", rarity: "legendary", new: false, ts: 2, source: "draw" },
        { id: 7, item: "emote:x", rarity: "rare", new: true, ts: 1, source: "craft" },
        { id: 6, item: "card:c1781070981009", rarity: "legendary", new: true, ts: 1, source: "draw" },
      ] });
    }
    if (path.endsWith("/collection")) return response({ owned: { "card:c1762331462002": 2 }, recent: [] });
    return response({ player: "p1", shards: 800, resonance: { total, pity: { legendary: 0, skin: 0 }, hardPity: { legendary: 90, skin: 60 } } });
  });
  return asked;
}

it("shows a draw the server made when its answer was lost", async () => {
  drawServer({ draws: true, lose: "network" });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  const draw = p.resonate(2);
  await vi.advanceTimersByTimeAsync(0);
  const drops = await draw;
  expect(drops?.map((d) => d.item)).toEqual(["card:c1762331462002", "card:c1781070981002"]);
  expect(drops?.[0]).toMatchObject({ new: false, count: 2, tier: "big" });
  expect(drops?.[1]).toMatchObject({ holo: true, new: true });
  expect(p.status.value?.resonance.total).toBe(7);
  expect(p.online.value).toBe(true);
  expect(p.error.value).toBe("");
});

it("says a draw did not happen when the save's draws stay the same", async () => {
  const asked = drawServer({ draws: false, lose: "network" });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  const draw = p.resonate(2);
  await vi.advanceTimersByTimeAsync(10000);
  expect(await draw).toBeNull();
  expect(asked.filter((a) => a === "GET /api/me").length).toBeGreaterThan(1);
  expect(asked).not.toContain("GET /api/resonance/history");
  expect(p.online.value).toBe(true);
  expect(p.error.value).toBe("共鸣没有完成，请重试");
});

it("looks for nothing after a draw the server refused", async () => {
  const asked = drawServer({ draws: false, lose: "refused" });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  const before = asked.length;
  expect(await p.resonate(2)).toBeNull();
  expect(asked.slice(before)).toEqual(["POST /api/resonance/draw"]);
  expect(p.error.value).toBe("碎片不足");
});

// ---------------------------------------------------------------- a new save the server will not start yet
it("shows why a new save is refused and loads it once the server starts it", async () => {
  const storage = memoryStorage();
  vi.stubGlobal("localStorage", storage);
  let full = true;
  vi.stubGlobal("fetch", async (url: string) => {
    if (full && !url.endsWith("/economy")) {
      return { ok: false, status: 429, json: async () => ({ detail: { code: "too_many_saves", message: "这个网络新建的存档太多，请一小时后再试" } }) } as Response;
    }
    return response(url.endsWith("/collection") ? { owned: { "emote:x": 1 }, recent: [] } : { player: "p1", shards: 1600 });
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(p.error.value).toBe("这个网络新建的存档太多，请一小时后再试");
  expect(p.status.value).toBeNull();
  await vi.advanceTimersByTimeAsync(20000);
  expect(p.error.value).toBe("这个网络新建的存档太多，请一小时后再试");
  full = false;
  await vi.advanceTimersByTimeAsync(20000);
  expect(p.error.value).toBe("");
  expect(p.status.value?.player).toBe("p1");
  expect(p.collection.owned).toEqual({ "emote:x": 1 });
  expect(storage.saved.get(OWNER)).toBe("http://a|p1");
});

it("retries a failed refresh after heartbeats without flashing its message each time", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/collection")) return { ok: false, status: 400, json: async () => ({ detail: { code: "bad", message: "坏了" } }) } as Response;
    return response({ player: "p1", shards: 1600 });
  });
  const { watch } = await import("vue");
  const { settings } = await import("./settings");
  settings.serverUrl = "http://a";
  settings.termsAgreed = TERMS_VERSION;
  settings.statementSeen = APP_VERSION;
  const p = player = await import("./player");
  const errors: string[] = [];
  watch(p.error, (e) => errors.push(e), { flush: "sync" });
  p.startReporting();
  await vi.advanceTimersByTimeAsync(60000);
  // Set by the first refresh, cleared by the first heartbeat; the retries after each heartbeat leave it alone.
  expect(errors).toEqual(["坏了", ""]);
});

// ---------------------------------------------------------------- signing in and out
it("sends nothing with the new guest token while signing in", async () => {
  const sent: { path: string; credential: string }[] = [];
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const headers = init!.headers as Record<string, string>;
    sent.push({ path: new URL(url).pathname, credential: headers.Authorization ?? headers["X-Player-Token"] ?? "" });
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: headers.Authorization ? "acc" : "g", shards: 0 });
  });
  const { p, settings } = await setup("http://localhost:1");
  await vi.advanceTimersByTimeAsync(0);
  const before = sent.length;
  await p.setAccount({ server: settings.serverUrl, token: "acct", user: { id: "u", username: "alice", email: "a@example.com" } }, true);
  await vi.advanceTimersByTimeAsync(21000);
  const during = sent.slice(before);
  expect(during.length).toBeGreaterThan(0);
  expect(during.filter((r) => r.credential === p.token)).toEqual([]);
  expect(during.every((r) => r.credential === "Bearer acct" || r.path === "/api/economy" || r.path === "/api/manifest")).toBe(true);
  // Signing out goes back to the new guest token in one step.
  const signedIn = sent.length;
  await p.setAccount(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.slice(signedIn).map((r) => r.credential)).toContain(p.token);
});

it("drops the taps of a signed-out account once the server refuses its token, and keeps the current session's", async () => {
  const activities: string[] = [];
  let revoked = false;
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const headers = init!.headers as Record<string, string>;
    const credential = headers.Authorization ?? headers["X-Player-Token"] ?? "";
    if (url.endsWith("/activity")) activities.push(credential);
    // Only taps are refused, so the session signed in again below stays the current one.
    if (credential === "Bearer acct" && revoked && url.endsWith("/activity")) {
      return { ok: false, status: 401, json: async () => ({ detail: { code: "account_expired", message: "主站登录已过期，请重新登录" } }) } as Response;
    }
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: "p", shards: 0 });
  });
  const { p, settings } = await setup("http://localhost:1");
  await vi.advanceTimersByTimeAsync(0);
  await p.setAccount({ server: settings.serverUrl, token: "acct", user: { id: "u", username: "alice", email: "a@example.com" } });
  await vi.advanceTimersByTimeAsync(0);
  p.countInput();
  revoked = true;
  await p.setAccount(null);
  await vi.advanceTimersByTimeAsync(60000);
  expect(activities.filter((c) => c === "Bearer acct")).toHaveLength(1);
  // Signed in again with a token the server refuses, the current session keeps trying.
  await p.setAccount({ server: settings.serverUrl, token: "acct", user: { id: "u", username: "alice", email: "a@example.com" } });
  p.countInput();
  await vi.advanceTimersByTimeAsync(40000);
  expect(activities.filter((c) => c === "Bearer acct").length).toBeGreaterThan(2);
});

it("keeps the same status reference on equivalent heartbeats and updates when any field changes", async () => {
  let shards = 320;
  let news: { id: number; ts: number; kind: string; nick: string }[] = [{ id: 1, ts: 100, kind: "big", nick: "a" }];
  vi.stubGlobal("fetch", async (url: string) => response(
    url.endsWith("/collection")
      ? { owned: {}, recent: [] }
      : { player: "p1", shards, park: { coins: 2, news: news.map((n) => ({ ...n })) } },
  ));
  const { watch } = await import("vue");
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  const firstRef = p.status.value;
  expect(firstRef).not.toBeNull();
  let changes = 0;
  const stop = watch(p.status, () => { changes += 1; }, { flush: "sync" });
  await vi.advanceTimersByTimeAsync(40000);
  expect(p.status.value).toBe(firstRef);
  expect(changes).toBe(0);
  shards = 350;
  await vi.advanceTimersByTimeAsync(20000);
  expect(p.status.value).not.toBe(firstRef);
  expect(p.status.value?.shards).toBe(350);
  expect(changes).toBe(1);
  const secondRef = p.status.value;
  news = [...news, { id: 2, ts: 200, kind: "big", nick: "b" }];
  await vi.advanceTimersByTimeAsync(20000);
  expect(p.status.value).not.toBe(secondRef);
  expect(changes).toBe(2);
  stop();
});

// ---------------------------------------------------------------- photocards on the profile
it("keeps pinned photocards when it takes down cards the save does not hold", async () => {
  vi.stubGlobal("fetch", async (url: string) =>
    response(url.endsWith("/collection") ? { owned: { "card:held": 1 }, recent: [] } : { player: "p1", shards: 0 }));
  const { settings, p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  p.collection.owned["card:held"] = 1;
  settings.showcase = ["photo:asoul2026/group-1", "gone", "held", "sign:asoul2026/diana-1"];
  p.sanitizeLoadout();
  expect(settings.showcase).toEqual(["photo:asoul2026/group-1", "held", "sign:asoul2026/diana-1"]);
});

it("answers the holders count, and null from a server without it or with no answer", async () => {
  const count = { at: 1, series: { asoul2026: { collectors: 2, cards: { "diana-1": 1 }, signed: {} } } };
  let answer: "ok" | "404" | "down" = "ok";
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/api/photocards/holders")) {
      if (answer === "down") throw new TypeError("Failed to fetch");
      if (answer === "404") return { ok: false, status: 404, json: async () => ({ detail: "Not Found" }) } as Response;
      return response(count);
    }
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: "p1", shards: 0 });
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await p.loadPhotoHolders()).toEqual(count);
  answer = "404";
  expect(await p.loadPhotoHolders()).toBeNull();
  answer = "down";
  expect(await p.loadPhotoHolders()).toBeNull();
  expect(p.error.value).toBe("");
});

it("sends the calendar's time zone with the check-in requests", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("/api/checkin")) {
      asked.push(`${init?.method} ${url}`);
      return response(init?.method === "POST"
        ? { player: "p1", shards: 1680, prize: { index: 0, shards: 80, day: "2026-12-09" } }
        : { today: "2026-12-09", available: true, days: [] });
    }
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: "p1", shards: 1600 });
  });
  try {
    const { p, settings } = await setup();
    await vi.advanceTimersByTimeAsync(0);
    const pacific = -new Date().getTimezoneOffset();
    expect([-480, -420]).toContain(pacific);
    await p.loadCheckins();
    settings.scheduleZone = "beijing";
    expect((await p.checkin())?.prize.day).toBe("2026-12-09");
    expect(asked).toEqual([`GET http://a/api/checkin?tz=${pacific}`, "POST http://a/api/checkin?tz=480"]);
    expect(p.checkins.value).toEqual({ today: "2026-12-09", available: false, days: [{ day: "2026-12-09", prize: 0, shards: 80 }] });
  } finally {
    vi.unstubAllEnvs();
  }
});

it("takes the month's check-in flag into the status, which may still count days in the zone before", async () => {
  let month = { today: "2026-12-10", available: false, days: [] as unknown[] };
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/api/checkin")) return response(month);
    return response(url.endsWith("/collection") ? { owned: {}, recent: [] } : { player: "p1", shards: 1600, checkin: { available: true } });
  });
  const { p } = await setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(p.status.value?.checkin).toEqual({ available: true });
  await p.loadCheckins(540);
  expect(p.status.value).toMatchObject({ shards: 1600, checkin: { available: false } });
  // The same flag leaves the status as it is.
  const kept = p.status.value;
  month = { ...month, available: false };
  await p.loadCheckins(540);
  expect(p.status.value).toBe(kept);
});

it("keeps the legacy guest save on the official origin and isolates custom servers", async () => {
  const saved = new Map([["asoultappo.token.v1", "official-guest-save"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  const { settings, p } = await setup("https://custom.test/game", false);
  const guest = p.token;
  expect(guest).not.toBe("official-guest-save");
  settings.serverUrl = "https://len5010.top/tappo";
  expect(p.token).toBe("official-guest-save");
  settings.serverUrl = "https://custom.test:9000";
  expect(p.token).not.toBe(guest);
  expect(p.token).not.toBe("official-guest-save");
  settings.serverUrl = "https://custom.test/game";
  expect(p.saveCode.value).toBe(guest);
});
