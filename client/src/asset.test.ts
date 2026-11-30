import { afterEach, describe, expect, it, vi } from "vitest";

const ROOM = "https://room.test/tappo";
const CDN = "https://cdn.test/packs";
const PATH = "cards/bloom/c1700742793002.webp";
const PACK = `pack:${PATH}`;
const ROOM_ASSET = `${ROOM}/packs/${PATH}`;
const CDN_ASSET = `${CDN}/${PATH}?v=4c728bbd`;
const RETRY_MS = 10 * 60_000;

async function setup({ standalone = false, consent = true } = {}) {
  vi.resetModules();
  vi.useFakeTimers();
  if (standalone) {
    vi.doMock("./edition", async (original) => ({ ...await original<typeof import("./edition")>(), STANDALONE: true }));
  }
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  const { settings } = await import("./stores/settings");
  const { agree } = await import("./legal/consent");
  settings.serverUrl = `${ROOM}/`;
  if (consent) agree();
  return { ...await import("./asset"), settings, agree, fetch };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const ok = () => new Response(null, { status: 204 });

function pendingProbe() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock("./edition");
});

describe("pack assets", () => {
  it("uses room packs when server info omits the CDN", async () => {
    const { assetUrl, activePackBase, fetch } = await setup();
    fetch.mockResolvedValueOnce(Response.json({ accountLogin: false, mainApi: null }));
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);
    await settle();
    expect(activePackBase.value).toBe("");
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${ROOM}/api/info`, expect.objectContaining({ method: "GET" }));
  });

  it("uses the CDN from server info only after a successful CORS HEAD and adds the content hash", async () => {
    const { assetUrl, activePackBase, fetch } = await setup();
    const probe = pendingProbe();
    fetch.mockResolvedValueOnce(Response.json({ accountLogin: false, mainApi: null, packBase: `${CDN}/` }));
    fetch.mockReturnValueOnce(probe.promise);
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);
    await settle();
    expect(fetch).toHaveBeenNthCalledWith(2, `${CDN}/index.json`, expect.objectContaining({
      method: "HEAD", mode: "cors", signal: expect.any(AbortSignal),
    }));
    expect(activePackBase.value).toBe("");
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);
    probe.resolve(ok());
    await settle();
    expect(activePackBase.value).toBe(CDN);
    expect(assetUrl(PACK)).toBe(CDN_ASSET);
    expect(assetUrl("pack:missing-hash.webp")).toBe(`${CDN}/missing-hash.webp`);
  });

  it("keeps using the room after CORS failure, then probes again after ten minutes", async () => {
    const { assetUrl, setConfiguredPackBase, fetch } = await setup();
    fetch.mockRejectedValueOnce(new TypeError("CORS")).mockResolvedValueOnce(ok());
    setConfiguredPackBase(ROOM, CDN);
    await settle();
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);
    setConfiguredPackBase(ROOM, `${CDN}/`);
    await vi.advanceTimersByTimeAsync(RETRY_MS - 1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(assetUrl(PACK)).toBe(CDN_ASSET);
  });

  it("falls back immediately when a CDN failure is reported", async () => {
    const { assetUrl, activePackBase, markPackCdnFailed, setConfiguredPackBase, fetch } = await setup();
    fetch.mockResolvedValueOnce(ok());
    setConfiguredPackBase(ROOM, CDN);
    await settle();
    expect(assetUrl(PACK)).toBe(CDN_ASSET);
    markPackCdnFailed();
    expect(activePackBase.value).toBe("");
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);
    await vi.advanceTimersByTimeAsync(RETRY_MS - 1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("aborts the probe after five seconds and keeps serving room URLs", async () => {
    const { assetUrl, setConfiguredPackBase, fetch } = await setup();
    fetch.mockImplementationOnce((_url, init) => new Promise((_, reject) => {
      const signal = init!.signal!;
      signal.addEventListener("abort", () => reject(signal.reason));
    }));
    setConfiguredPackBase(ROOM, CDN);
    const signal = fetch.mock.calls[0][1]?.signal;
    await vi.advanceTimersByTimeAsync(4999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);
  });

  it("resets on a server switch and ignores a late probe from the old server", async () => {
    const { assetUrl, setConfiguredPackBase, settings, fetch } = await setup();
    const oldProbe = pendingProbe();
    fetch.mockReturnValueOnce(oldProbe.promise);
    setConfiguredPackBase(ROOM, CDN);
    expect(assetUrl(PACK)).toBe(ROOM_ASSET);

    const nextRoom = "https://other-room.test";
    const nextCdn = "https://other-cdn.test/packs";
    const nextProbe = pendingProbe();
    fetch.mockResolvedValueOnce(Response.json({ packBase: nextCdn })).mockReturnValueOnce(nextProbe.promise);
    settings.serverUrl = nextRoom;
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    oldProbe.resolve(ok());
    await settle();
    expect(assetUrl(PACK)).toBe(`${nextRoom}/packs/${PATH}`);
    nextProbe.resolve(ok());
    await settle();
    expect(assetUrl(PACK)).toBe(`${nextCdn}/${PATH}?v=4c728bbd`);
  });

  it("waits for consent before probing a configured CDN", async () => {
    const { assetUrl, agree, settings, setConfiguredPackBase, fetch } = await setup({ consent: false });
    setConfiguredPackBase(ROOM, CDN);
    expect(assetUrl(PACK)).toBe("");
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(ok());
    agree();
    await settle();
    expect(assetUrl(PACK)).toBe(CDN_ASSET);
    settings.termsAgreed = "";
    expect(assetUrl(PACK)).toBe("");
  });

  it("always uses local packs in the standalone edition", async () => {
    const { assetUrl, activePackBase, setConfiguredPackBase, fetch } = await setup({ standalone: true });
    const { resolveAsset } = await import("./manifest");
    setConfiguredPackBase(ROOM, CDN);
    expect(resolveAsset(PACK, ROOM, "/", CDN)).toBe(`/packs/${PATH}`);
    expect(assetUrl(PACK)).toBe(`/packs/${PATH}`);
    expect(activePackBase.value).toBe("");
    expect(fetch).not.toHaveBeenCalled();
  });
});
