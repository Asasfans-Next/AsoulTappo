import { expect, test, vi } from "vitest";
import type { PerformanceDTO, ReplayAnchorDTO } from "./asfm";
import { getPlayableReplayAnchorGroups } from "./player-store";

test("同源备选分 P 只播一份，后续源区间正常串接", () => {
  const first: ReplayAnchorDTO = {
    targetKind: "official_replay",
    targetBvid: "BVReplayFixture",
    targetPage: 1,
    targetCid: 10,
    seq: 0,
    sourceKind: "netease",
    sourceStartMs: 0,
    sourceEndMs: 60_000,
    targetStartMs: 100_000,
    targetEndMs: 160_000,
    confidence: 0.9,
    method: "fingerprint_vocal",
  };
  const alternate: ReplayAnchorDTO = { ...first, seq: 1, targetPage: 2, targetCid: 11, alternateSourceRange: true };
  const second: ReplayAnchorDTO = {
    ...first,
    seq: 2,
    targetPage: 3,
    targetCid: 12,
    sourceStartMs: 60_000,
    sourceEndMs: 90_000,
    targetStartMs: 0,
    targetEndMs: 30_000,
  };
  const perf = { replayBvid: first.targetBvid, replayAnchors: [first, alternate, second] };

  expect(getPlayableReplayAnchorGroups(perf)).toEqual([[first, second]]);
  expect(getPlayableReplayAnchorGroups(perf, new Set([`bilibili:anchor:${first.targetBvid}:1:100000`])))
    .toEqual([[alternate, second]]);

  const previouslyPublished = { ...alternate, alternateSourceRange: undefined };
  expect(getPlayableReplayAnchorGroups({ ...perf, replayAnchors: [first, previouslyPublished, second] }))
    .toEqual([[first, second]]);
});

test("看视频打开指定的展示视频：与播放源不同时不沿用播放源的分 P、起止和标题，null 时不提供视频", async () => {
  const { openPerformanceVideo, playerState, closeBiliModal } = await import("./player-store");
  const { hasPerformanceVideo } = await import("./playback");
  const base = {
    id: "bili:BVfull", title: "歌", date: "2026-10-17", members: ["嘉然"], biliBvid: "BVfull", biliPage: 2,
    biliStartSec: 30, biliEndSec: 200, biliTitle: "搬运者的视频标题", replayBvid: null, replayAnchors: [],
  } as unknown as PerformanceDTO;

  openPerformanceVideo({ ...base, videoBvid: "BVpreview" });
  expect(playerState.biliModal).toMatchObject({ bvid: "BVpreview", page: 1, startSec: 0, endSec: null });
  expect(playerState.biliModal?.subtitle).not.toContain("搬运者");
  closeBiliModal();

  openPerformanceVideo(base);
  expect(playerState.biliModal).toMatchObject({ bvid: "BVfull", page: 2, startSec: 30, endSec: 200, subtitle: "搬运者的视频标题" });
  closeBiliModal();

  expect(hasPerformanceVideo({ ...base, videoBvid: null })).toBe(false);
  openPerformanceVideo({ ...base, videoBvid: null });
  expect(playerState.biliModal).toBeNull();
});

test("本机存的队列按接口取回的现行演唱刷新：旧编号换成现行编号并去重，正在播放的曲目不替换", async () => {
  const { applyQueueSnapshots, playerState, setPlayerState } = await import("./player-store");
  const item = (id: string, extra: Partial<PerformanceDTO> = {}) =>
    ({ id, title: id, date: "2026-10-17", members: ["嘉然"], replayAnchors: [], ...extra }) as unknown as PerformanceDTO;
  const canonical = item("bili:BVfull", { videoBvid: "BVpreview" });

  setPlayerState({ queue: [item("bili:BVfull"), item("bili:BVold"), item("other")], currentIndex: 2, isPlaying: false });
  applyQueueSnapshots({ "bili:BVfull": canonical, "bili:BVold": canonical, other: item("other", { title: "新标题" }) });
  expect(playerState.queue.map(({ id }) => id)).toEqual(["bili:BVfull", "other"]);
  expect(playerState.queue[0]?.videoBvid).toBe("BVpreview");
  expect(playerState.currentIndex).toBe(1);
  expect(playerState.queue[1]?.title).toBe("新标题");

  setPlayerState({ isPlaying: true });
  applyQueueSnapshots({ other: item("other", { title: "再改" }) });
  expect(playerState.queue[1]?.title).toBe("新标题");
  setPlayerState({ queue: [], currentIndex: -1, isPlaying: false });
});

test("录播队列支持单曲选源，换歌时重新按队列选录播", async () => {
  const {
    choosePlaybackSource, clearQueue, getPlaybackSourceTargets, nextTrack,
    playbackSource, playQueue, playerState, resolveCurrentAudioTarget, getCurrentTrack,
  } = await import("./player-store");
  const anchor: ReplayAnchorDTO = {
    targetKind: "official_replay", targetBvid: "BVReplay", targetPage: 1, targetCid: 10, seq: 0,
    sourceKind: "netease", sourceStartMs: 0, sourceEndMs: 212_952, targetStartMs: 6_491_152,
    targetEndMs: 6_704_104, confidence: 1, method: "fixture",
  };
  const a = {
    id: "a", title: "甲", neteaseSongId: "1", biliBvid: "BVClip", biliPage: 1, biliStartSec: 0, biliEndSec: 220,
    replayAnchors: [anchor], replayBvid: "BVReplay", durationMs: 220_000,
  } as unknown as PerformanceDTO;
  const b = { ...a, id: "b", neteaseSongId: "2" };
  try {
    playQueue([a, b], 0, { from: "replay" });
    expect(resolveCurrentAudioTarget(a)).toMatchObject({ startSec: 6491.152, endSec: 6704.104 });
    const sources = getPlaybackSourceTargets(a);
    expect(sources.map(playbackSource)).toEqual(["netease", "bilibili", "replay"]);
    choosePlaybackSource(sources[0]!);
    expect(resolveCurrentAudioTarget(a)?.kind).toBe("netease");
    expect(resolveCurrentAudioTarget(a, new Set(["netease"]))?.targetKey).toBe(sources[2]!.targetKey);
    nextTrack();
    expect(getCurrentTrack()?.id).toBe("b");
    expect(playerState.preferredAudioTargetKey).toBeNull();
    expect(resolveCurrentAudioTarget(b)?.targetKey).toBe(sources[2]!.targetKey);
  } finally {
    clearQueue();
  }
});

test("待播拖动只改变当前歌曲后面的顺序，播放历史按实际播放记录", async () => {
  const { clearQueue, moveUpcomingTrack, playerState, playQueue, removeFromQueue, rememberPlayedTrack } =
    await import("./player-store");
  const queue = ["a", "b", "c", "d"].map((id) => ({ id, title: id, neteaseSongId: id }) as PerformanceDTO);
  try {
    playQueue(queue, 1);
    expect(playerState.playedTrackIds).toEqual([]);
    rememberPlayedTrack("b");
    rememberPlayedTrack("c");
    moveUpcomingTrack(3, 2);
    expect(playerState.queue.map(({ id }) => id)).toEqual(["a", "b", "d", "c"]);
    expect(playerState.currentIndex).toBe(1);
    expect(playerState.playedTrackIds).toEqual(["c", "b"]);
    removeFromQueue("c");
    expect(playerState.playedTrackIds).toEqual(["b"]);
  } finally {
    clearQueue();
  }
});

test("同一句换版本把目标曲目、录播段和相对位置一同保存", async () => {
  const { clearQueue, playVersionAt, playerState, resolveAudioTarget, getCurrentTrack } =
    await import("./player-store");
  const anchor: ReplayAnchorDTO = {
    targetKind: "official_replay", targetBvid: "BVReplay", targetPage: 1, targetCid: 10, seq: 0,
    sourceKind: "netease", sourceStartMs: 0, sourceEndMs: 194_304, targetStartMs: 5_750_721,
    targetEndMs: 5_945_020, confidence: 1, method: "fixture",
  };
  const track = {
    id: "alternate", title: "漠河舞厅", date: "2025-02-15", members: ["嘉然", "乃琳"],
    neteaseSongId: "2677187817", replayAnchors: [anchor],
  } as unknown as PerformanceDTO;
  const saved = new Map<string, string>();
  const browser = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    localStorage: { setItem: (key: string, value: string) => saved.set(key, value) },
  } });
  try {
    const target = resolveAudioTarget(track, "auto", "replay")!;
    playVersionAt(track, target, 9.12);
    expect(getCurrentTrack()?.id).toBe(track.id);
    expect(playerState.isPlaying).toBe(true);
    expect(JSON.parse(saved.get("asoultappo.fm.player.v1")!)).toMatchObject({
      currentIndex: 0, currentTimeSec: 9.12, audioTargetKey: "bilibili:anchor:BVReplay:1:5750721",
    });
  } finally {
    clearQueue();
    if (browser) Object.defineProperty(globalThis, "window", browser);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("播放不在队列里的演唱时接在当前这首后面，队列为空时放在开头", async () => {
  const { playPerformance, playerState, setPlayerState } = await import("./player-store");
  const item = (id: string) =>
    ({ id, title: id, date: "2026-10-17", members: ["嘉然"], replayAnchors: [], audioSources: [] }) as unknown as PerformanceDTO;

  setPlayerState({ queue: [item("a"), item("b"), item("c")], currentIndex: 1, isPlaying: false });
  playPerformance(item("b-other-version"));
  expect(playerState.queue.map(({ id }) => id)).toEqual(["a", "b", "b-other-version", "c"]);
  expect(playerState.currentIndex).toBe(2);
  expect(playerState.isPlaying).toBe(true);

  setPlayerState({ queue: [], currentIndex: -1, isPlaying: false });
  playPerformance(item("only"));
  expect(playerState.queue.map(({ id }) => id)).toEqual(["only"]);
  expect(playerState.currentIndex).toBe(0);
  setPlayerState({ queue: [], currentIndex: -1, isPlaying: false });
});

test("队列的下一首沿原始录播顺序", async () => {
  const { clearQueue, playQueue, playerState } = await import("./player-store");
  const track = { id: "3393216724", neteaseSongId: "3393216724" } as PerformanceDTO;
  try {
    const second = { ...track, id: "second" };
    playQueue([track, second], 0, { from: "replay" });
    expect(playerState.queue.map((item) => item.id)).toEqual([track.id, "second"]);
  } finally {
    clearQueue();
  }
});

test("曲库顺序和随机都覆盖全部编号，跨批次按需补歌，切到普通队列后停止补歌", async () => {
  const player = await import("./player-store");
  const api = await import("./api");
  const ids = Array.from({ length: 257 }, (_, i) => String(i + 1));
  const song = (id: string) => ({ id, title: id, neteaseSongId: id } as PerformanceDTO);
  const list = vi.spyOn(api, "fetchSongQueue").mockResolvedValue({ ids });
  const lookup = vi.spyOn(api, "lookupSongs").mockImplementation(async (batch) => ({
    performances: Object.fromEntries(batch.map((id) => [id, song(id)])), removed: {},
  }));
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  try {
    await player.playCatalog({ sort: "hot" }, "list");
    expect(list).toHaveBeenCalledWith({ sort: "hot" });
    expect(lookup.mock.calls[0]?.[0]).toEqual(ids.slice(0, 50));
    player.playIndex(49);
    player.nextTrack();
    await tick();
    expect(player.getCurrentTrack()?.id).toBe("51");
    player.setPlayMode("shuffle");
    await tick();
    const played = new Set<string>();
    for (const _id of ids) {
      played.add(player.getCurrentTrack()!.id);
      player.nextTrack();
      if (player.playerState.queue.length - player.playerState.currentIndex <= 10) await tick();
    }
    expect(played).toEqual(new Set(ids));
    expect(player.playerState.queue.length).toBeLessThan(200);
    await player.playCatalog({}, "shuffle");
    expect(player.playerState.playMode).toBe("shuffle");
    player.playIndex(49);
    player.playQueue([song("other")]);
    await tick();
    expect(player.playerState.queue.map((item) => item.id)).toEqual(["other"]);
  } finally {
    player.clearQueue();
    player.setPlayMode("list");
    list.mockRestore();
    lookup.mockRestore();
  }
});

test("曲库换轮：歌都还在队列里就不再查询，等下一批时暂停就停在下一首，取走再放回接着补", async () => {
  const player = await import("./player-store");
  const api = await import("./api");
  const song = (id: string) => ({ id, title: id, neteaseSongId: id } as PerformanceDTO);
  let ids = ["a", "b", "c"];
  const list = vi.spyOn(api, "fetchSongQueue").mockImplementation(async () => ({ ids }));
  const lookup = vi.spyOn(api, "lookupSongs").mockImplementation(async (batch) => ({
    performances: Object.fromEntries(batch.map((id) => [id, song(id)])), removed: {},
  }));
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const queued = () => player.playerState.queue.map((item) => item.id);
  try {
    await player.playCatalog({}, "list");
    player.playIndex(2);
    lookup.mockClear();
    player.nextTrack();
    expect(player.getCurrentTrack()?.id).toBe("a");
    expect(queued()).toEqual(["c", "a", "b"]);
    expect(lookup).not.toHaveBeenCalled();

    ids = Array.from({ length: 120 }, (_, i) => String(i + 1));
    await player.playCatalog({}, "list");
    player.playIndex(49);
    player.nextTrack();
    player.pause();
    await tick();
    expect(player.getCurrentTrack()?.id).toBe("51");
    expect(player.playerState.isPlaying).toBe(false);

    const own = [...player.playerState.queue];
    const rest = player.takeCatalog();
    player.playQueue([song("room")]);
    expect(player.catalogHasMore()).toBe(false);
    player.playQueue(own, own.length - 1);
    player.putCatalogBack(rest);
    player.nextTrack();
    await tick();
    expect(player.getCurrentTrack()?.id).toBe("101");
    expect(queued().at(-1)).toBe("120");
  } finally {
    player.clearQueue();
    player.setPlayMode("list");
    list.mockRestore();
    lookup.mockRestore();
  }
});

test("自动选源先网易云、再 AS CDN、最后 B 站，录音放不了时先接它自己的切片", async () => {
  const { getAvailableAudioSources, playbackSource, resolveAudioTargetExcluding } = await import("./player-store");
  const { updateSettings, resetSettings } = await import("./settings-store");
  const song = {
    id: "order", neteaseSongId: "live", studioNeteaseSongId: "studio", biliBvid: "BVclip", biliPage: 1, durationMs: 200_000,
    audioCdn: { file: "a.m4a", bitrate: 128000, sourceId: "live", page: 1, startMs: 0, endMs: null },
  } as unknown as PerformanceDTO;
  const order = (perf: PerformanceDTO, preferred: "auto" | "netease" = "auto") => {
    const failed: string[] = [];
    const seen: string[] = [];
    for (let target; (target = resolveAudioTargetExcluding(perf, failed, preferred, "auto")); failed.push(target.targetKey)) {
      seen.push(playbackSource(target));
    }
    return seen;
  };
  try {
    expect(getAvailableAudioSources(song)).toEqual(["netease_studio", "netease", "cdn", "bilibili"]);
    updateSettings({ sourcePreference: "studio" });
    expect(order(song)).toEqual(["netease_studio", "netease", "cdn", "bilibili"]);
    expect(order(song, "netease")).toEqual(["netease", "cdn", "netease_studio", "bilibili"]);
    const studioCopy = { ...song, audioCdn: { ...song.audioCdn!, sourceId: "studio" } };
    expect(order(studioCopy)).toEqual(["netease_studio", "cdn", "netease", "bilibili"]);
    updateSettings({ sourcePreference: "live" });
    expect(order({ ...song, audioCdn: { ...song.audioCdn!, sourceId: "BVclip" } }))
      .toEqual(["netease", "cdn", "bilibili", "netease_studio"]);
  } finally {
    resetSettings();
  }
});
