import { describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "../version";
import { Api, ActivityReporter, ApiError, newToken, PARK_PATH } from "./api";

const resp = (status: number, body: unknown) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response);

describe("Api", () => {
  it("sends the token header and json body", async () => {
    const f = vi.fn(() => resp(200, { shards: 1600 }));
    const api = new Api(() => "http://h:1/", () => "tok", f);
    const batch = { taps: 7, session: "s".repeat(24), sequence: 1 };
    await api.activity(batch);
    expect(f).toHaveBeenCalledWith("http://h:1/api/activity", expect.objectContaining({
      method: "POST", body: JSON.stringify(batch),
      headers: expect.objectContaining({ "X-Player-Token": "tok", "Content-Type": "application/json" }),
    }));
  });
  it("posts only the count to the unified resonance route", async () => {
    const f = vi.fn(() => resp(200, { drops: [] }));
    const api = new Api(() => "http://h", () => "tok", f);
    await api.resonate(10);
    expect(f).toHaveBeenCalledWith("http://h/api/resonance/draw", expect.objectContaining({ method: "POST", body: JSON.stringify({ count: 10 }) }));
  });
  it("uses the account token for a linked save and sends both tokens when linking", async () => {
    const f = vi.fn(() => resp(200, {}));
    const api = new Api(() => "http://h", () => ({ bearer: "acct" }), f);
    await api.me();
    expect(f).toHaveBeenLastCalledWith("http://h/api/me", expect.objectContaining({ headers: { Authorization: "Bearer acct", "X-Client-Version": APP_VERSION } }));
    await api.link("acct", "guest");
    expect(f).toHaveBeenLastCalledWith("http://h/api/account/link", expect.objectContaining({
      method: "POST", headers: expect.objectContaining({ Authorization: "Bearer acct", "X-Player-Token": "guest" }),
    }));
  });
  it("says it knows photocards in the showcase when it reads and writes the loadout and opens a board profile", async () => {
    const f = vi.fn(() => resp(200, {}));
    const api = new Api(() => "http://h", () => "tok", f);
    await api.loadout();
    expect(f).toHaveBeenLastCalledWith("http://h/api/loadout?photos=1", expect.objectContaining({ method: "GET" }));
    const showcase = ["c1", "photo:asoul2026/group-1", "sign:asoul2026/diana-1"];
    await api.setLoadout({ showcase });
    expect(f).toHaveBeenLastCalledWith("http://h/api/loadout?photos=1", expect.objectContaining({
      method: "POST", body: JSON.stringify({ showcase }),
    }));
    await api.boardProfile("a b");
    expect(f).toHaveBeenLastCalledWith("http://h/api/board/profile/a%20b?showcase=5&photos=1", expect.objectContaining({ method: "GET" }));
    await api.photoHolders();
    expect(f).toHaveBeenLastCalledWith("http://h/api/photocards/holders", expect.objectContaining({ method: "GET" }));
  });
  it("keeps the choice details of a 409", async () => {
    const detail = { code: "account_has_save", message: "账号已有桌宠存档", account: { shards: 1 }, guest: { shards: 2 } };
    const api = new Api(() => "http://h", () => "t", () => resp(409, { detail }));
    await expect(api.link("acct", "t")).rejects.toMatchObject({ code: "account_has_save", detail: { account: { shards: 1 }, guest: { shards: 2 } } });
  });
  it("turns server errors into ApiError with the code", async () => {
    const api = new Api(() => "http://h", () => "t", () => resp(409, { detail: { code: "no_shards", message: "碎片不足" } }));
    await expect(api.resonate()).rejects.toMatchObject({ status: 409, code: "no_shards", message: "碎片不足" });
    const api2 = new Api(() => "http://h", () => "t", () => resp(500, "x"));
    await expect(api2.me()).rejects.toBeInstanceOf(ApiError);
  });
});

describe("ActivityReporter", () => {
  it("tells the server about a cooldown once, with or without taps", async () => {
    const batches: unknown[] = [];
    const r = new ActivityReporter(async (batch) => { batches.push(batch); }, "s".repeat(24));
    r.add(3);
    r.cool(41_500);
    expect(r.due(1_000)).toBe(true);
    expect(await r.flush(1_000)).toBe(true);
    expect(r.due(2_000)).toBe(false);
    r.cool(80_000);
    expect(await r.flush(30_000)).toBe(true);
    expect(await r.flush(31_000)).toBe(true);
    expect(batches).toEqual([
      { taps: 3, session: "s".repeat(24), sequence: 1, cooldown: 41 },
      { taps: 0, session: "s".repeat(24), sequence: 2, cooldown: 50 },
    ]);
  });
  it("says how many taps other software sent once the hook can tell", async () => {
    const batches: unknown[] = [];
    const session = "s".repeat(24);
    const r = new ActivityReporter(async (batch) => { batches.push(batch); }, session);
    // A hook that cannot tell (macOS, a gamepad press): the batch says nothing.
    r.add(2);
    await r.flush();
    r.add(1, false);
    r.add(3, true);
    r.add(1);
    await r.flush();
    // The count starts over with each batch, and a batch of a hand's taps says zero.
    r.add(4, false);
    await r.flush();
    expect(batches).toEqual([
      { taps: 2, session, sequence: 1 },
      { taps: 5, session, sequence: 2, injected: 3 },
      { taps: 4, session, sequence: 3, injected: 0 },
    ]);
  });
  it("retries the committed batch identity without crediting new input twice", async () => {
    const seen = new Set<string>();
    let credited = 0;
    let first = true;
    const r = new ActivityReporter(async (batch) => {
      const key = `${batch.session}:${batch.sequence}`;
      if (!seen.has(key)) { seen.add(key); credited += batch.taps; }
      if (first) { first = false; throw new TypeError("response lost"); }
    });
    r.add(10);
    expect(await r.flush()).toBe(false);
    r.add(2);
    expect(await r.flush()).toBe(true);
    expect(credited).toBe(10);
    expect(await r.flush()).toBe(true);
    expect(credited).toBe(12);
  });
  it("concurrent flushes await the same request", async () => {
    let release!: () => void;
    const send = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const r = new ActivityReporter(send);
    r.add(10);
    const a = r.flush();
    const b = r.flush();
    expect(a).toBe(b);
    release();
    expect(await b).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("batches counts and keeps them when sending fails", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(undefined);
    const r = new ActivityReporter(send);
    r.add(); r.add(4);
    expect(await r.flush()).toBe(false);
    expect(r.size).toBe(5);
    r.add(2);
    expect(await r.flush()).toBe(true);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ taps: 5, sequence: 1 }));
    expect(r.size).toBe(2);
    expect(await r.flush()).toBe(true);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ taps: 2, sequence: 2 }));
    expect(r.size).toBe(0);
  });
  it("caps the pending count", () => {
    const r = new ActivityReporter(async () => {});
    r.add(10000);
    expect(r.size).toBe(5000);
  });
});

describe("misc", () => {
  it("tokens are long hex and differ", () => {
    const a = newToken();
    expect(a).toMatch(/^[0-9a-f]{48}$/);
    expect(newToken()).not.toBe(a);
  });
});

describe("PARK_PATH", () => {
  it("lets the race's history and replays through, as the panel window asks for them through the desk window", () => {
    for (const p of ["/api/park/race", "/api/park/race/history", "/api/park/race/replay/1794568200"]) expect(PARK_PATH.test(p)).toBe(true);
    expect(PARK_PATH.test("/api/me")).toBe(false);
  });

  it("lets photocards through and nothing that only begins like them", () => {
    for (const p of ["/api/photocards", "/api/photocards/buy", "/api/photocards/open", "/api/photocards/swap"])
      expect(PARK_PATH.test(p)).toBe(true);
    for (const p of ["/api/photocardsx", "/api/photocards/../me", "/x/api/photocards"]) expect(PARK_PATH.test(p)).toBe(false);
  });

  it("lets posters through and nothing that only begins like them", () => {
    for (const p of ["/api/posters", "/api/posters/pull"]) expect(PARK_PATH.test(p)).toBe(true);
    for (const p of ["/api/postersx", "/api/posters/../me", "/x/api/posters"]) expect(PARK_PATH.test(p)).toBe(false);
  });
});

describe("Api timeouts", () => {
  it("gives a draw longer than other requests before giving up", async () => {
    vi.useFakeTimers();
    try {
      // Answers after 15 seconds unless the request was given up first.
      const f = (_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
        init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        setTimeout(() => resolve({ ok: true, status: 200, json: async () => ({ drops: [] }) } as Response), 15000);
      });
      const api = new Api(() => "http://h", () => "t", f);
      const me = expect(api.me()).rejects.toThrow("aborted");
      const draw = api.resonate(10);
      await vi.advanceTimersByTimeAsync(15000);
      await me;
      expect(await draw).toEqual({ drops: [] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ActivityReporter.drop", () => {
  it("forgets the batch on its way and what comes after", async () => {
    const send = vi.fn(() => Promise.reject(new Error("refused")));
    const r = new ActivityReporter(send);
    r.add(3);
    const first = r.flush();
    r.drop();
    expect(await first).toBe(false);
    r.add(2);
    expect(r.size).toBe(0);
    expect(r.due()).toBe(false);
    expect(await r.flush()).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
