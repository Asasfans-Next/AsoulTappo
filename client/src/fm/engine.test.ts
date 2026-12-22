import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import type { PerformanceDTO, ReplayAnchorDTO } from "./asfm";
import { setFmLibraryAccess } from "./account";
import { setFmApiBase } from "./api";
import { fmEndHold } from "./output-level";
import { startFmEngine } from "./engine";
import { activeSegmentIndex, commitSeek, previewSeek, retryPlayback } from "./playback";
import {
  choosePlaybackSource, getPlaybackSourceTargets, clearQueue, fmClock, nextTrack, pause, playCatalog, playIndex, playQueue, playerState, seekTo, setPlayMode,
  setVolume, toggleLoudnessEnabled, toggleMute, togglePlay,
} from "./player-store";
import { recentPlays } from "./recent-store";
import { resetSettings, updateSettings } from "./settings-store";
import { deferred } from "./test-helpers";

class FakeAudio extends EventTarget {
  src = "";
  sources: string[] = [];
  paused = true;
  ended = false;
  seeking = false;
  currentTime = 0;
  duration = 240;
  readyState = 1;
  volume = 1;
  muted = false;
  buffered = { length: 1, start: () => 0, end: () => 40 };
  removed = false;

  emit(event: string) { this.dispatchEvent(new Event(event)); }
  getAttribute(name: string) { return name === "src" ? this.src : null; }
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() {
    this.currentTime = 0;
    if (this.src) {
      this.sources.push(this.src);
      this.emit("loadstart");
    }
  }
  play = vi.fn(async () => {
    this.paused = false;
    this.emit("play");
    this.emit("playing");
  });
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.emit("pause");
  }
  tick(time: number) {
    this.currentTime = time;
    this.emit("timeupdate");
  }
  remove() { this.removed = true; }
}

const base = "https://radio.example/fm/api";
const track = (id: string, extra: Partial<PerformanceDTO> = {}) => ({
  id, title: id, members: ["嘉然"], durationMs: 240000, neteaseSongId: id, ...extra,
}) as PerformanceDTO;

let audio: FakeAudio;
let stop: () => void;
const fetchMock = vi.fn(async (input: string, init: RequestInit) => {
  if (input.endsWith("/fm/recent")) {
    return Response.json(init.method === "POST" ? { recorded: true } : { items: [], historyEnabled: true });
  }
  if (input.includes("/stream/netease/")) return Response.json({ gain: -6, br: 320000 });
  if (input.includes("/stream/bilibili/")) return Response.json({ durationSec: 240, bandwidth: 128000 });
  throw new Error(input);
});

beforeEach(() => {
  audio = new FakeAudio();
  vi.stubGlobal("fetch", fetchMock);
  setFmApiBase(base);
  stop = startFmEngine(() => audio as unknown as HTMLAudioElement);
});

afterEach(() => {
  fmEndHold.on = false;
  stop();
  clearQueue();
  resetSettings();
  setPlayMode("list");
  setVolume(0.8);
  if (!playerState.loudnessEnabled) toggleLoudnessEnabled();
  setFmLibraryAccess({ base: () => null, token: () => null });
  recentPlays.syncAccount();
  setFmApiBase(null);
  fetchMock.mockClear();
  vi.unstubAllGlobals();
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("精修、网易云直播和 B 站分 P 依次尝试，全部失败后可以重试", async () => {
  playQueue([track("live", { studioNeteaseSongId: "studio", biliBvid: "BV1", biliPage: 2 })]);
  await flush();
  expect(audio.src).toBe(base + "/stream/netease/studio/audio");
  expect(playerState.activeAudioSource).toBe("netease_studio");
  audio.emit("error");
  await flush();
  expect(audio.src).toBe(base + "/stream/netease/live/audio");
  expect(playerState.error).toBeNull();
  audio.emit("error");
  await flush();
  expect(audio.src).toBe(base + "/stream/bilibili/BV1/audio?page=2");
  expect(playerState.bitrate).toBe(128000);
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    base + "/stream/netease/studio", base + "/stream/netease/live", base + "/stream/bilibili/BV1?page=2",
  ]);
  audio.emit("error");
  await flush();
  expect(playerState.failedAudioTargets).toEqual(["netease_studio", "netease", "bilibili:clip:BV1:2"]);
  expect(playerState.error).toBe("B 站音频加载失败，请重试或打开 B 站视频");
  expect(playerState.isPlaying).toBe(false);
  expect(playerState.isLoading).toBe(false);
  expect(audio.src).toBe("");
  retryPlayback();
  await flush();
  expect(audio.src).toBe(base + "/stream/netease/studio/audio");
  expect(playerState.error).toBeNull();
});

test("流信息请求失败、播放失败和媒体错误保留各自文案", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: "暂不可用" }, { status: 503 }));
  playQueue([track("error")]);
  await flush();
  expect(playerState.error).toBe("音频加载失败（暂不可用）");
  audio.play.mockRejectedValueOnce(new Error("decode"));
  retryPlayback();
  await flush();
  expect(playerState.error).toBe("无法播放当前音频，请点击重试或切换下一首");
  retryPlayback();
  await flush();
  audio.emit("error");
  await flush();
  expect(playerState.error).toBe("音频加载失败，请重试或切换下一首");
});

test("暂停继续复用媒体，同步音量、均衡、静音和分段相对进度", async () => {
  playQueue([track("cut", { neteaseStartSec: 15, neteaseEndSec: 55 })]);
  await flush();
  audio.emit("loadedmetadata");
  expect(audio.currentTime).toBe(15);
  expect(playerState.durationSec).toBe(40);
  audio.tick(18);
  audio.emit("waiting");
  expect(playerState.isLoading).toBe(true);
  audio.emit("canplay");
  expect(playerState.isLoading).toBe(false);
  expect(fmClock).toEqual({ currentTimeSec: 3, bufferedSec: 25 });
  previewSeek(5);
  audio.tick(19);
  expect(fmClock.currentTimeSec).toBe(3);
  commitSeek(5);
  expect(audio.currentTime).toBe(20);
  pause();
  await nextTick();
  expect(audio.paused).toBe(true);
  setVolume(0.5);
  await nextTick();
  expect(audio.volume).toBeCloseTo(0.5 * 10 ** (-6 / 20));
  toggleLoudnessEnabled();
  toggleMute();
  togglePlay();
  await nextTick();
  expect(audio.volume).toBe(0.5);
  expect(audio.muted).toBe(true);
  setVolume(0.35);
  await nextTick();
  expect(audio.muted).toBe(false);
  expect(audio.volume).toBeCloseTo(0.35);
  expect(audio.paused).toBe(false);
  expect(audio.currentTime).toBe(20);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(audio.play).toHaveBeenCalledTimes(2);
});

test("连续有效播放满十秒只记一次最近播放", async () => {
  setFmLibraryAccess({ base: () => "https://main.example", token: () => "user" });
  playQueue([track("listen")]);
  await flush();
  const records = () => fetchMock.mock.calls.filter(([, init]) => init.method === "POST");
  audio.tick(9.99);
  await flush();
  expect(records()).toHaveLength(0);
  audio.tick(10);
  await flush();
  expect(records()).toHaveLength(1);
  expect(records()[0][0]).toBe("https://main.example/fm/recent");
  expect(JSON.parse(String(records()[0][1].body))).toEqual({ performanceId: "listen" });
  expect(recentPlays.data.value?.items[0].performanceId).toBe("listen");
  audio.tick(25);
  await flush();
  expect(records()).toHaveLength(1);
});

test("同一分 P 内跳段不重拉，跨分 P 延续进度，列表最后一首按设置停止", async () => {
  updateSettings({ queueEnd: "stop" });
  const anchor = (seq: number, page: number, start: number): ReplayAnchorDTO => ({
    seq, targetBvid: "BVreplay", targetKind: "official_replay", targetPage: page, targetCid: page,
    sourceKind: "netease", sourceStartMs: seq * 10000, sourceEndMs: (seq + 1) * 10000,
    targetStartMs: start, targetEndMs: start + 10000, confidence: 1, method: "fixture",
  });
  playQueue([track("replay", { replayAnchors: [anchor(0, 1, 15000), anchor(1, 1, 50000), anchor(2, 2, 5000)] })],
    0, { from: "replay" });
  await flush();
  audio.emit("loadedmetadata");
  expect(audio.currentTime).toBe(15);
  expect(playerState.durationSec).toBe(30);
  audio.tick(24.9);
  await nextTick();
  expect(activeSegmentIndex.value).toBe(1);
  expect(audio.currentTime).toBe(50);
  expect(audio.sources).toHaveLength(1);
  pause();
  await flush();
  seekTo(22);
  await flush();
  seekTo(23);
  togglePlay();
  await flush();
  audio.emit("loadedmetadata");
  expect(activeSegmentIndex.value).toBe(2);
  expect(audio.src).toBe(base + "/stream/bilibili/BVreplay/audio?page=2");
  expect(audio.currentTime).toBe(8);
  audio.tick(14.95);
  await nextTick();
  expect(fmClock.currentTimeSec).toBe(0);
  expect(playerState.isPlaying).toBe(false);
  expect(activeSegmentIndex.value).toBe(0);
});

test("快速换歌作废旧请求，停止后移除监听并释放音频", async () => {
  const delayed = deferred<Response>();
  fetchMock.mockReturnValueOnce(delayed.promise);
  playQueue([track("first"), track("second")]);
  await nextTick();
  nextTrack();
  await flush();
  expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true);
  delayed.resolve(Response.json({ br: 1 }));
  await flush();
  expect(audio.sources).toEqual([base + "/stream/netease/second/audio"]);
  stop();
  expect(audio.removed).toBe(true);
  expect(audio.paused).toBe(true);
  expect(audio.src).toBe("");
  audio.tick(25);
  expect(fmClock.currentTimeSec).toBe(0);
  togglePlay();
  await nextTick();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("列表预选下一首的同步音源，播放只取当前曲目的音频", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    requests.push(url);
    if (!url.includes("/lyrics/")) return fetchMock(url, init);
    return Response.json({
      lrcText: "[00:01]歌词", audioSourceKind: "netease", hasLiveTimeline: url.endsWith("source=netease"),
    });
  });
  playQueue(["current", "upcoming"].map((id) => track(id, { hasLyrics: true, studioNeteaseSongId: id + "-studio" })));
  await flush();
  expect(requests.filter((url) => url.includes("/lyrics/"))).toHaveLength(4);
  expect(audio.sources).toEqual([base + "/stream/netease/current/audio"]);
  nextTrack();
  await flush();
  expect(requests).toHaveLength(6);
  expect(audio.src).toBe(base + "/stream/netease/upcoming/audio");
});

test("停止引擎取消歌词预选和保存定时器", async () => {
  vi.useFakeTimers();
  try {
    stop();
    stop = startFmEngine(() => audio as unknown as HTMLAudioElement);
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", (_url: string, { signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return new Promise<Response>((_, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("cancel", "AbortError")));
      });
    });
    playQueue([track("pending", { hasLyrics: true, studioNeteaseSongId: "studio" })]);
    await nextTick();
    expect(signals).toHaveLength(2);
    expect(playerState.isLoading).toBe(true);
    stop();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("MediaSession 同步媒体信息和位置，停止引擎撤销系统操作", async () => {
  stop();
  const handlers = new Map<string, MediaSessionActionHandler | null>();
  const session = {
    metadata: null, playbackState: "none", setPositionState: vi.fn(),
    setActionHandler: (action: string, handler: MediaSessionActionHandler | null) => handlers.set(action, handler),
  };
  vi.stubGlobal("navigator", { mediaSession: session });
  vi.stubGlobal("MediaMetadata", class {
    constructor(info: MediaMetadataInit) { Object.assign(this, info); }
  });
  stop = startFmEngine(() => audio as unknown as HTMLAudioElement);
  playQueue([track("song")]);
  await flush();
  expect(session.metadata).toMatchObject({ title: "song", artist: "嘉然" });
  expect(session.playbackState).toBe("playing");
  const metadata = session.metadata;
  session.setPositionState.mockClear();
  for (let i = 1; i <= 40; i++) audio.tick(i / 4);
  expect(fmClock.currentTimeSec).toBe(10);
  expect(session.setPositionState).not.toHaveBeenCalled();
  audio.emit("playing");
  expect(session.setPositionState).toHaveBeenLastCalledWith({ duration: 240, playbackRate: 1, position: 10 });
  handlers.get("seekto")!({ action: "seekto", seekTime: 18 });
  expect(audio.currentTime).toBe(18);
  expect(session.setPositionState).toHaveBeenCalledWith({ duration: 240, playbackRate: 1, position: 18 });
  fmEndHold.on = true;
  handlers.get("seekto")!({ action: "seekto", seekTime: 64 });
  handlers.get("previoustrack")!({ action: "previoustrack" });
  handlers.get("nexttrack")!({ action: "nexttrack" });
  await flush();
  expect(audio.currentTime).toBe(18);
  handlers.get("pause")!({ action: "pause" });
  await nextTick();
  expect(session.playbackState).toBe("paused");
  expect(session.metadata).toBe(metadata);
  stop();
  expect(session.metadata).toBeNull();
  expect(session.playbackState).toBe("none");
  expect([...handlers.values()].every((handler) => handler === null)).toBe(true);
});

test("音频上下文尚未恢复时停止，关闭上下文并清理定时器", async () => {
  stop();
  vi.useFakeTimers();
  const close = vi.fn(async () => {});
  try {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("AudioContext", class extends EventTarget {
      state = "suspended";
      resume = () => new Promise<void>(() => {});
      close = close;
    });
    stop = startFmEngine(() => audio as unknown as HTMLAudioElement);
    playQueue([track("resume")]);
    await nextTick();
    expect(vi.getTimerCount()).toBeGreaterThan(1);
    stop();
    expect(close).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

const cdn = "https://m7.music.126.net/audio/song.mp3?x=a%2Fb&y=1";

test("网易云直连保留签名，播放中断后从原片段位置通过主站续播一次", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ url: cdn, br: 128000 }));
  playQueue([track("cut", { neteaseStartSec: 15, neteaseEndSec: 55 })]);
  await flush();
  expect(audio.src).toBe(cdn);
  audio.emit("loadedmetadata");
  audio.tick(24);
  audio.emit("error");
  await flush();
  expect(audio.sources).toEqual([cdn, base + "/stream/netease/cut/audio"]);
  audio.emit("loadedmetadata");
  expect(audio.currentTime).toBe(24);
  expect(playerState.failedAudioTargets).toEqual([]);
  expect(playerState.isPlaying).toBe(true);
  audio.emit("error");
  await flush();
  expect(playerState.failedAudioTargets).toContain("netease");
  expect(audio.sources).toHaveLength(2);
});

test("直连播放请求被拒时，先切回同一音源的代理", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ url: cdn }));
  audio.play.mockRejectedValueOnce(new DOMException("unsupported", "NotSupportedError"));
  playQueue([track("one")]);
  await flush();
  expect(audio.sources).toEqual([cdn, base + "/stream/netease/one/audio"]);
  expect(playerState.isPlaying).toBe(true);
});

test("直连持续缓冲时回退，暂停会取消计时，换曲后重新尝试直连", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ url: cdn }));
  playQueue([track("first"), track("second")]);
  await flush();
  vi.useFakeTimers();
  try {
    audio.emit("waiting");
    pause();
    await nextTick();
    await vi.advanceTimersByTimeAsync(6100);
    expect(audio.src).toBe(cdn);
    togglePlay();
    await nextTick();
    audio.emit("waiting");
    await vi.advanceTimersByTimeAsync(6100);
    expect(audio.src).toBe(base + "/stream/netease/first/audio");
    fetchMock.mockResolvedValueOnce(Response.json({ url: cdn }));
    nextTrack();
    await vi.advanceTimersByTimeAsync(10);
    expect(audio.src).toBe(cdn);
  } finally {
    vi.useRealTimers();
  }
});

test("直连还在收数据时继续等，断流 6 秒或等满 18 秒才回退", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ url: cdn }));
  playQueue([track("slow"), track("stuck")]);
  await flush();
  vi.useFakeTimers();
  try {
    audio.emit("waiting");
    await vi.advanceTimersByTimeAsync(5000);
    audio.emit("progress");
    await vi.advanceTimersByTimeAsync(5000);
    expect(audio.src).toBe(cdn);
    await vi.advanceTimersByTimeAsync(2100);
    expect(audio.src).toBe(base + "/stream/netease/slow/audio");
    fetchMock.mockResolvedValueOnce(Response.json({ url: cdn }));
    nextTrack();
    await vi.advanceTimersByTimeAsync(10);
    audio.emit("waiting");
    for (let second = 0; second < 17; second++) {
      audio.emit("progress");
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(audio.src).toBe(cdn);
    await vi.advanceTimersByTimeAsync(1100);
    expect(audio.src).toBe(base + "/stream/netease/stuck/audio");
  } finally {
    vi.useRealTimers();
  }
});

test("AS CDN 切片从零起播，回源恢复录播时间且能手选切回", async () => {
  const song = track("clip", {
    biliBvid: "BVclip", biliPage: 2, biliStartSec: 120, biliEndSec: 180,
    audioCdn: { file: "cut.m4a", bitrate: 192000, sourceId: "BVclip", page: 2, startMs: 120000, endMs: 180000 },
  });
  playQueue([song]);
  choosePlaybackSource(getPlaybackSourceTargets(song).find(t => t.targetKey === "cdn")!);
  await flush();
  expect(audio.src).toBe("https://dl.len5010.top/fm/audio/cut.m4a");
  audio.emit("loadedmetadata");
  expect(audio.currentTime).toBe(0);
  audio.tick(12);
  audio.emit("error");
  await flush();
  expect(audio.src).toBe(base + "/stream/bilibili/BVclip/audio?page=2&origin=1");
  audio.emit("loadedmetadata");
  expect(audio.currentTime).toBe(132);
  const sources = getPlaybackSourceTargets(song);
  choosePlaybackSource(sources.find(t => t.targetKey === "netease")!);
  await flush();
  expect(audio.src).toBe(base + "/stream/netease/clip/audio?origin=1");
  choosePlaybackSource(sources.find(t => t.targetKey === "cdn")!);
  await flush();
  expect(audio.src).toBe("https://dl.len5010.top/fm/audio/cut.m4a");
});

test("曲库播完一轮要等下一批时停在歌尾，补到后接着放，补不到就停下并能重试", async () => {
  const songs = Object.fromEntries(["a", "b", "c"].map((id) => [id, track(id)]));
  // 录播里的一段：媒体本身比这首歌长得多。
  const cut = track("cut", { neteaseSongId: null, biliBvid: "BV1", biliStartSec: 1000, biliEndSec: 1200, durationMs: 200000, audioHealthMask: 4 });
  let lookup = Promise.resolve({ ...songs, cut } as Record<string, PerformanceDTO>);
  const radio = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    if (input.includes("/songs/queue")) return Response.json({ ids: ["a", "b", "gone", "cut"] });
    if (input.includes("/songs/lookup")) return Response.json({ performances: await lookup, removed: {} });
    if (input.includes("/stream/bilibili/")) return Response.json({ durationSec: 7200, bandwidth: 128000 });
    return radio(input, init);
  });
  try {
    audio.duration = 7200;
    await playCatalog({}, "list");
    playIndex(2);
    await flush();
    audio.emit("loadedmetadata");
    expect(playerState.queue[2]?.id).toBe("cut");

    lookup = Promise.reject(new TypeError("offline"));
    lookup.catch(() => {});
    audio.tick(1199.9);
    expect(audio.paused).toBe(true);
    expect(playerState.isPlaying).toBe(true);
    expect(playerState.isLoading).toBe(true);
    await flush();
    await flush();
    expect(audio.paused).toBe(true);
    expect(playerState.isPlaying).toBe(false);
    expect(playerState.isLoading).toBe(false);
    expect(playerState.queue.map((item) => item.id)).toEqual(["a", "b", "cut"]);

    const later = deferred<Record<string, PerformanceDTO>>();
    lookup = later.promise;
    nextTrack();
    later.resolve({ ...songs, cut });
    await flush();
    await flush();
    expect(playerState.queue.map((item) => item.id)).toEqual(["cut", "a", "b"]);
    expect(playerState.queue[playerState.currentIndex]?.id).toBe("a");
    expect(playerState.isPlaying).toBe(true);
    expect(audio.paused).toBe(false);
  } finally {
    fetchMock.mockImplementation(radio);
  }
});

const copied = (id: string) => track(id, {
  neteaseStartSec: 15, neteaseEndSec: 55,
  audioCdn: { file: id + ".m4a", bitrate: 128000, sourceId: id, page: 1, startMs: 15000, endMs: 55000 },
});

test("有 AS CDN 切片的歌先走网易云直连，放不了就从同一位置接切片，切片也不行才走主站", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ url: cdn, br: 320000 }));
  playQueue([copied("both")]);
  await flush();
  expect(audio.src).toBe(cdn);
  audio.emit("loadedmetadata");
  audio.tick(24);
  audio.emit("error");
  await flush();
  expect(audio.src).toBe("https://dl.len5010.top/fm/audio/both.m4a");
  audio.emit("loadedmetadata");
  expect(audio.currentTime).toBe(9);
  expect(playerState.isPlaying).toBe(true);
  expect(playerState.error).toBeNull();
  audio.emit("error");
  await flush();
  expect(audio.src).toBe(base + "/stream/netease/both/audio?origin=1");
});

test("网易云没给直连地址或断流 6 秒时，直接换 AS CDN 切片", async () => {
  playQueue([copied("nolink")]);
  await flush();
  expect(audio.sources).toEqual(["https://dl.len5010.top/fm/audio/nolink.m4a"]);

  fetchMock.mockResolvedValueOnce(Response.json({ url: cdn }));
  playQueue([copied("stall")]);
  await flush();
  expect(audio.src).toBe(cdn);
  vi.useFakeTimers();
  try {
    audio.emit("waiting");
    await vi.advanceTimersByTimeAsync(12_100);
    await nextTick();
  } finally {
    vi.useRealTimers();
  }
  await flush();
  expect(audio.src).toBe("https://dl.len5010.top/fm/audio/stall.m4a");
});
