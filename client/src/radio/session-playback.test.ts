import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope } from "vue";
import { fetchSessionDetail } from "../fm/api";
import type { LiveSessionDetailDTO, PerformanceDTO, ReplayAnchorDTO } from "../fm/asfm";
import { playerState } from "../fm/player-store";
import { deferred } from "../fm/test-helpers";
import { copyRadioLink, detailQueue } from "./detail-actions";
import { fm } from "./remote";
import { firstReplayTrackIndex, useSessionPlayback } from "./session-playback";

vi.mock("../fm/api", () => ({
  fetchSessionDetail: vi.fn(), fmWebUrl: (path: string) => `https://radio.test/fm${path}`,
}));
vi.mock("./remote", () => ({ fm: vi.fn() }));

const clip = { id: "clip", sessionId: "a", biliBvid: "BV1" } as PerformanceDTO;
const off = { ...clip, id: "off", audioHealthMask: 0 };
const replay = {
  id: "live", sessionId: "a",
  replayAnchors: [{ targetBvid: "BV2", targetKind: "official_replay", targetStartMs: 500, targetEndMs: 2200 } as ReplayAnchorDTO],
} as PerformanceDTO;
const items = [off, clip, replay];
const session = { performances: items } as LiveSessionDetailDTO;
let scope: ReturnType<typeof effectScope>;
beforeEach(() => {
  scope = effectScope();
  Object.assign(playerState, { queue: [], currentIndex: -1, playFrom: "auto" });
});
afterEach(() => {
  scope.stop();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("session card playback", () => {
  it("replaces an ordinary queue of the same session but toggles in replay mode", async () => {
    vi.mocked(fetchSessionDetail).mockResolvedValue(session);
    Object.assign(playerState, { queue: [clip], currentIndex: 0 });
    const playback = scope.run(() => useSessionPlayback("list"))!;
    await playback.play("a", "春天");
    expect(fm).toHaveBeenCalledWith("playQueue", items, 1, { from: "replay" });
    playerState.playFrom = "replay";
    await playback.play("a", "春天");
    expect(fetchSessionDetail).toHaveBeenCalledTimes(1);
    expect(fm).toHaveBeenLastCalledWith("togglePlay");
  });

  it("distinguishes no playable audio from a failed request", async () => {
    vi.mocked(fetchSessionDetail).mockResolvedValueOnce({ ...session, performances: [off] }).mockRejectedValueOnce(new Error());
    const playback = scope.run(() => useSessionPlayback("list"))!;
    await playback.play("a", "春天");
    expect(fm).toHaveBeenLastCalledWith("notify", "本场暂无可播放的曲目");
    await playback.play("b", "夏天");
    expect(fm).toHaveBeenLastCalledWith("notify", "本场曲目加载失败，请重试");
    expect(playback.pending.value).toBeUndefined();
  });

  it("ignores an earlier request after another card or a track row wins", async () => {
    const a = deferred<LiveSessionDetailDTO>();
    const b = deferred<LiveSessionDetailDTO>();
    vi.mocked(fetchSessionDetail).mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    const playback = scope.run(() => useSessionPlayback("shelf"))!;
    const first = playback.play("a", "春天");
    const second = playback.play("b", "夏天");
    expect(vi.mocked(fetchSessionDetail).mock.calls[0][1]?.signal?.aborted).toBe(true);
    a.reject(new Error());
    await first;
    expect(playback.pending.value).toBe("b");
    playback.cancel();
    b.resolve(session);
    await second;
    expect(fm).not.toHaveBeenCalled();
  });

  it("prefers the first healthy replay anchor on a member shelf", async () => {
    vi.mocked(fetchSessionDetail).mockResolvedValueOnce(session);
    const playback = scope.run(() => useSessionPlayback("shelf"))!;
    await playback.play("a", "春天");
    expect(fm).toHaveBeenCalledWith("playQueue", [clip, replay], 1, { from: "replay" });
    expect(firstReplayTrackIndex([clip, { ...replay, audioHealthMask: 1 }, replay])).toBe(2);
    expect(firstReplayTrackIndex([clip, { ...replay, replayAnchors: [] }])).toBe(0);
  });
});

it("keeps every session row, restricts other header queues to playable tracks and shuffles a copy", () => {
  expect(detailQueue(items, true, false)).toEqual({ queue: items, first: 1 });
  expect(detailQueue(items, false, false)).toEqual({ queue: [clip, replay], first: 0 });
  expect(detailQueue([off], true, false).first).toBe(-1);
  vi.spyOn(Math, "random").mockReturnValue(0);
  expect(detailQueue(items, true, true)).toEqual({ queue: [clip, replay, off], first: 0 });
  expect(detailQueue(items, false, true)).toEqual({ queue: [replay, clip], first: 0 });
  expect(items).toEqual([off, clip, replay]);
});

it("copies the web link and reports the clipboard result through the desk", async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await copyRadioLink("/sessions/2026:1");
  expect(writeText).toHaveBeenCalledWith("https://radio.test/fm/sessions/2026:1");
  expect(fm).toHaveBeenLastCalledWith("notify", "链接已复制");
  await copyRadioLink("/works/1");
  expect(fm).toHaveBeenLastCalledWith("notify", "复制链接失败，请重试");
});
