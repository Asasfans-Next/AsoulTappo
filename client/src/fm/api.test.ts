import { afterEach, expect, test, vi } from "vitest";
import {
  biliAudioProxyUrl, fetchSongs, fmFrameUrl, fmWebUrl, FmUnavailableError, neteaseAudioProxyUrl, neteaseCdnUrl,
  resolveFmApiBase, setFmApiBase,
} from "./api";
import {
  AuthChangedError, fetchAccountFavorites, recordRecentPlay, setFmLibraryAccess, syncAccountFavorites,
} from "./library-api";
import { deferred } from "./test-helpers";

afterEach(() => {
  setFmApiBase(null);
  setFmLibraryAccess({ base: () => null, token: () => null });
  vi.unstubAllGlobals();
});

test("服务端还没下发目录地址时请求直接报错", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(resolveFmApiBase()).toBeNull();
  await expect(fetchSongs()).rejects.toBeInstanceOf(FmUnavailableError);
  expect(() => neteaseAudioProxyUrl("1")).toThrow(FmUnavailableError);
  expect(fetch).not.toHaveBeenCalled();
});

test("目录、代理音频和分享地址跟随下发的电台路径，封面帧走 CDN", async () => {
  const base = "https://radio.example/fm/api";
  setFmApiBase(base + "/");
  const fetch = vi.fn().mockResolvedValue(Response.json({ items: [] }));
  vi.stubGlobal("fetch", fetch);
  await fetchSongs({ q: "a/b", members: ["乃琳", "乃琳"], performancesOnly: true, includeGraduated: false });
  expect(fetch.mock.calls[0][0]).toBe(base + "/songs?q=a%2Fb&members=%E4%B9%83%E7%90%B3&performancesOnly=true&includeGraduated=false");
  expect(fmFrameUrl("BV1")).toBe("https://dl.len5010.top/fm/frames/BV1-1280.webp");
  expect(neteaseAudioProxyUrl("1/2")).toBe(base + "/stream/netease/1%2F2/audio");
  expect(biliAudioProxyUrl("BV1", 3)).toBe(base + "/stream/bilibili/BV1/audio?page=3");
  expect(fmWebUrl("/works/a")).toBe("https://radio.example/fm/works/a");
  expect(fmWebUrl("/fm/sessions/date:BV1#fm-track-7")).toBe("https://radio.example/fm/sessions/date:BV1#fm-track-7");
});

test("主站请求只用 Bearer，保留 409 错误码和提示", async () => {
  setFmLibraryAccess({ base: () => "https://main.example/", token: () => "test-token" });
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ recorded: true }))
    .mockResolvedValueOnce(Response.json({ error: "收藏已达上限，先移出一些再收藏", code: "FM_FAVORITES_LIMIT" }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  await recordRecentPlay("42");
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("https://main.example/fm/recent");
  expect(init.credentials).toBe("omit");
  expect(Object.fromEntries(new Headers(init.headers))).toEqual({
    authorization: "Bearer test-token", "content-type": "application/json",
  });
  await expect(syncAccountFavorites([{ op: "add", performanceId: "42" }])).rejects.toMatchObject({
    status: 409, code: "FM_FAVORITES_LIMIT", message: "收藏已达上限，先移出一些再收藏",
  });
});

test("收到响应前和解析响应期间换令牌都丢弃结果", async () => {
  let token = "first";
  setFmLibraryAccess({ base: () => "https://main.example", token: () => token });
  const response = deferred<Response>();
  const body = deferred<unknown>();
  const reading = deferred<void>();
  const fetch = vi.fn().mockReturnValueOnce(response.promise).mockResolvedValueOnce({
    ok: true, json: () => { reading.resolve(); return body.promise; },
  });
  vi.stubGlobal("fetch", fetch);
  const first = fetchAccountFavorites();
  token = "second";
  response.resolve(Response.json({ items: [] }));
  await expect(first).rejects.toBeInstanceOf(AuthChangedError);
  const second = fetchAccountFavorites();
  await reading.promise;
  token = "";
  body.resolve({ items: [] });
  await expect(second).rejects.toBeInstanceOf(AuthChangedError);
  await expect(fetchAccountFavorites()).rejects.toBeInstanceOf(AuthChangedError);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("网易云直连只接受 HTTPS 音乐 CDN 地址", () => {
  for (const url of [undefined, "invalid", "http://m7.music.126.net/a", "https://m7.music.126.net.evil.test/a",
    "https://user@m7.music.126.net/a", "https://m7.music.126.net:8443/a"]) {
    expect(neteaseCdnUrl(url)).toBeNull();
  }
});
