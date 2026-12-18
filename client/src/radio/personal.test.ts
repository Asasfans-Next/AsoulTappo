import { afterEach, expect, test, vi } from "vitest";
import { fmAccountId, setFmLibraryAccess } from "../fm/account";
import { setFmApiBase } from "../fm/api";
import type { PerformanceDTO } from "../fm/asfm";
import { AuthChangedError, playlistOps } from "../fm/library-api";
import { orderedSongs, parsePlaylistUrl, resolveSongs, validListName } from "./personal";

const key = "a".repeat(64);
const id = "de6041f1-ce07-4e82-8257-a21af5c961dd";
const base = "https://demo.invalid/dynamics/api";
afterEach(() => {
  vi.unstubAllGlobals();
  setFmApiBase(null);
  setFmLibraryAccess({base: () => null, token: () => null});
});

test("歌单链接跟随电台地址，拒绝其他来源和查询参数中的令牌", () => {
  setFmApiBase("https://radio.invalid/fm/api");
  expect(parsePlaylistUrl(`https://radio.invalid/fm/share#${key}`)).toEqual({kind:"shared",id:key});
  expect(parsePlaylistUrl("https://radio.invalid/fm/playlists/经典%3A精选")).toEqual({kind:"playlist",id:"经典:精选"});
  expect(parsePlaylistUrl(`https://other.invalid/fm/share#${key}`)).toBeUndefined();
  expect(parsePlaylistUrl(`https://radio.invalid/fm/share?token=${key}`)).toBeUndefined();
  expect(validListName("🌙".repeat(40))).toBe(true);
  expect(validListName("🌙".repeat(41))).toBe(false);
});

test("桌面按面板打开时的账号提交，访客解析不带登录信息", async () => {
  let session = "alice";
  setFmLibraryAccess({base: () => base, token: () => session});
  const owner = fmAccountId.value!;
  const fetch = vi.fn().mockImplementation(() => Response.json({name:"晚场",revision:2,performanceIds:["123"]}));
  vi.stubGlobal("fetch", fetch);
  await playlistOps.resolvePersonal(key);
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe(base+"/fm/shares/resolve");
  expect(new Headers(init.headers).has("authorization")).toBe(false);
  expect(JSON.parse(init.body)).toEqual({token:key});
  await playlistOps.copyPersonal(owner,key,2,id,"副本");
  expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({name:"副本",id,revision:2,token:key});
  await playlistOps.savePersonal(owner,id,"晚场",["123","456"],3);
  expect(JSON.parse(fetch.mock.calls[2]![1].body)).toEqual({name:"晚场",baseRevision:3,performanceIds:["123","456"]});
  await playlistOps.sharePersonal(owner,id,"reset");
  expect(fetch.mock.calls[3]![0]).toBe(base+"/fm/playlists/"+id+"/share?reset=1");
  session = "bob";
  expect(() => playlistOps.removePersonal(owner,id,3)).toThrow(AuthChangedError);
  expect(fetch).toHaveBeenCalledTimes(4);
});

test("按首个位置合并改号，同一作品的其他场次和未知编号保留", () => {
  const a = {id:"1",title:"夏天的风"} as PerformanceDTO;
  const b = {...a,id:"2"};
  expect(orderedSongs(["alias","gone","1","2","constructor"],{performances:{alias:a,1:a,2:b},removed:{}}).map(r=>r.id))
    .toEqual(["1","gone","2","constructor"]);
});

test("500 个最长编号按编码后长度分批并恢复原曲序", async () => {
  setFmApiBase("https://radio.invalid/fm/api");
  const fetch = vi.fn().mockImplementation(()=>Response.json({performances:{},removed:{}}));
  vi.stubGlobal("fetch",fetch);
  const ids = Array.from({length:500},(_,i)=>"a"+String(i).padStart(63,":"));
  expect((await resolveSongs(ids)).map(r=>r.id)).toEqual(ids);
  expect(fetch.mock.calls.length).toBeGreaterThan(1);
  for (const [url] of fetch.mock.calls) expect(url.length).toBeLessThan(8000);
});
