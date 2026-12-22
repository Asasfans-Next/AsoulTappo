import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import type { ListenState } from "../net/protocol";

const track = (id: string, durationMs = 200_000) => ({ id, title: id, members: [], durationMs, workId: `w-${id}` }) as never;

let stop: (() => void) | undefined;
beforeEach(() => vi.resetModules());
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
});

async function desk() {
  const room = {
    conn: ref("open"), lastListenState: null, listenHooks: {} as Record<string, (...a: never[]) => void>, listenOn: ref(true),
    readRoomClock: vi.fn(), roomId: ref("r1"), sendListen: vi.fn(), youId: ref("me"),
  };
  vi.doMock("../stores/room", () => room);
  const lookupSongs = vi.fn(async (ids: string[]) => ({ performances: Object.fromEntries(ids.map((id) => [id, track(id)])), removed: {} }));
  vi.doMock("../fm/api", async (load) => ({ ...(await load<object>()), lookupSongs }));
  const player = await import("../fm/player-store");
  const listen = await import("./listen");
  const { together } = await import("./together");
  const { fmNotices } = await import("../fm/notify");
  const { fm } = await import("./remote");
  player.playQueue([track("own1"), track("own2")], 1);
  player.setPlayerState({ isPlaying: false, currentTimeSec: 42 });
  stop = listen.startTogether();
  const state = (patch: Partial<ListenState>) => room.listenHooks.onState!({
    type: "listen_state", listeners: ["me"], current: null, queue: [], serverMs: Date.now(), ...patch,
  } as never);
  return { room, player, listen, together, fmNotices, fm, state, lookupSongs };
}

const entry = (id: string, by: string, performanceId: string) => ({ id, by, performanceId, durationMs: 200_000, at: 0 });

it("plays the room's song where the room is, and keeps the own queue for after", async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  const { room, player, listen, together, state } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  expect(room.sendListen).toHaveBeenCalledWith({ type: "listen_join" });
  expect(together.joined).toBe(true);
  // Nothing in the room yet: the own queue waits aside, out of the player.
  expect(player.playerState.queue).toEqual([]);

  state({ current: { entry: entry("e1", "other", "song1"), startedAt: 1_000_000 - 30_000 } });
  await vi.waitFor(() => expect(player.playerState.queue.map((t) => t.id)).toEqual(["song1"]));
  expect(player.playerState.isPlaying).toBe(true);
  expect(player.fmClock.currentTimeSec).toBeCloseTo(30, 0);

  listen.leaveTogether();
  expect(room.sendListen).toHaveBeenLastCalledWith({ type: "listen_leave" });
  expect(together.joined).toBe(false);
  expect(player.playerState.queue.map((t) => t.id)).toEqual(["own1", "own2"]);
  expect(player.playerState.currentIndex).toBe(1);
  expect(player.playerState.isPlaying).toBe(false);
  expect(player.fmClock.currentTimeSec).toBe(42);
});

it("moves back to the room's position after drifting a second or more", async () => {
  vi.useFakeTimers({ now: 2_000_000 });
  const { room, player, listen, state } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  state({ current: { entry: entry("e1", "other", "song1"), startedAt: 2_000_000 } });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("song1"));
  // The room is 3 s in at the next check: half a second off is left alone.
  player.setPlayerState({ currentTimeSec: 3.5 });
  vi.advanceTimersByTime(3000);
  expect(player.fmClock.currentTimeSec).toBe(3.5);
  player.setPlayerState({ currentTimeSec: 10 });
  vi.advanceTimersByTime(3000);
  expect(player.fmClock.currentTimeSec).toBeCloseTo(6, 0);
  // Left alone while the stream loads.
  player.setPlayerState({ currentTimeSec: 20, isLoading: true });
  vi.advanceTimersByTime(3000);
  expect(player.fmClock.currentTimeSec).toBe(20);
});

it("plays the same recording of the room's song for every listener, whatever their own default source", async () => {
  const { room, player, listen, state } = await desk();
  const { updateSettings } = await import("../fm/settings-store");
  updateSettings({ sourcePreference: "studio" });
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  const both = { ...(track("dual") as object), neteaseSongId: "1", studioNeteaseSongId: "2" };
  const { together } = await import("./together");
  together.tracks.dual = both as never;
  state({ current: { entry: entry("e1", "other", "dual"), startedAt: Date.now() } });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("dual"));
  expect(player.playerState.preferredAudioSource).toBe("netease");
});

it("uses the actual clip length for room time when the catalog duration includes another take", async () => {
  const { room, listen } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  const api = await import("../fm/api");
  const probe = vi.spyOn(api, "fetchBiliAudioStream").mockResolvedValue({ durationSec: 157.269 } as never);
  try {
    const id = "bili:BV1X8xb6vExt";
    await listen.requestTogether({ ...(track(id, 313000) as object), biliBvid: "BV1QT4F6QEEp", biliPage: 1, audioHealthMask: 12 } as never);
    expect(room.sendListen).toHaveBeenLastCalledWith({ type: "listen_request", performanceId: id, durationMs: 157269 });
  } finally {
    probe.mockRestore();
  }
});

it("asks for songs, as many of one's own as the server takes, and tells when one got in", async () => {
  const { room, listen, together, fmNotices, state } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  state({});
  // Catalog ids carry colons.
  const id = "sweep:BV1na1gzcEj4:p1:1848000";
  listen.requestTogether(track(id, 180_500));
  expect(room.sendListen).toHaveBeenLastCalledWith({ type: "listen_request", performanceId: id, durationMs: 180_500 });
  state({ current: { entry: entry("e1", "me", id), startedAt: Date.now() } });
  expect(fmNotices.at(-1)?.text).toBe("已点歌");

  state({ current: { entry: entry("e1", "me", "a"), startedAt: Date.now() }, queue: [entry("e2", "me", "b")] });
  room.sendListen.mockClear();
  listen.requestTogether(track("c"));
  expect(room.sendListen).not.toHaveBeenCalled();
  expect(fmNotices.at(-1)?.text).toContain("每人最多排 2 首");
  expect(together.queue).toHaveLength(1);

  // The same list on a server that says five.
  const queue = ["b", "c", "d"].map((id, i) => entry(`q${i}`, "me", id));
  state({ current: { entry: entry("e1", "me", "a"), startedAt: Date.now() }, queue, perMember: 5 });
  listen.requestTogether(track("e", 60_000));
  expect(room.sendListen).toHaveBeenLastCalledWith({ type: "listen_request", performanceId: "e", durationMs: 60_000 });
  state({ current: { entry: entry("e1", "me", "a"), startedAt: Date.now() }, queue: [...queue, entry("q3", "me", "e")], perMember: 5 });
  room.sendListen.mockClear();
  listen.requestTogether(track("f"));
  expect(room.sendListen).not.toHaveBeenCalled();
  expect(fmNotices.at(-1)?.text).toContain("每人最多排 5 首");
});

it("lets the next key cut short one's own song for the room, and nobody else's", async () => {
  const { room, player, listen, fm, fmNotices, state } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  const waiting = entry("e2", "other", "song2");
  state({ current: { entry: entry("e1", "me", "song1"), startedAt: Date.now() }, queue: [waiting] });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("song1"));
  room.sendListen.mockClear();
  await fm("nextTrack");
  // A second press before the room answers does not ask again.
  await fm("nextTrack");
  expect(room.sendListen.mock.calls).toEqual([[{ type: "listen_withdraw", entryId: "e1" }]]);
  // The room moves on when the server says so, not before.
  expect(player.playerState.queue[0]?.id).toBe("song1");
  state({ current: { entry: waiting, startedAt: Date.now() } });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("song2"));
  expect(player.playerState.isPlaying).toBe(true);

  room.sendListen.mockClear();
  await fm("nextTrack");
  expect(room.sendListen).not.toHaveBeenCalled();
  expect(fmNotices.at(-1)?.text).toBe("只能切掉自己点的歌");
});

it("leaves the queue to the room while listening together", async () => {
  const { room, player, listen, fm, fmNotices, state } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  state({ current: { entry: entry("e1", "other", "song1"), startedAt: Date.now() } });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("song1"));
  await fm("playQueue", [track("x")], 0);
  expect(player.playerState.queue[0]?.id).toBe("song1");
  expect(fmNotices.at(-1)?.text).toContain("点歌");
  await fm("togglePlay");
  expect(player.playerState.isPlaying).toBe(false);
});

it("ends with the room: leaving it brings the own queue back, a reconnect joins again", async () => {
  const { room, player, listen, together } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  room.conn.value = "reconnecting";
  room.listenHooks.onClosed!();
  expect(together.joined).toBe(true);
  room.sendListen.mockClear();
  room.listenHooks.onJoined!("r1" as never, true as never);
  expect(room.sendListen).toHaveBeenCalledWith({ type: "listen_join" });

  room.conn.value = "idle";
  room.listenHooks.onClosed!();
  expect(together.joined).toBe(false);
  expect(player.playerState.queue.map((t) => t.id)).toEqual(["own1", "own2"]);
});

it("uses the measured AS CDN duration for room requests", async () => {
  const { room, listen } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  const id = "bili:BV1X8xb6vExt";
  await listen.requestTogether({ ...(track(id, 313000) as object), biliBvid: "BV1QT4F6QEEp", biliPage: 1, audioHealthMask: 12,
    audioCdn: { sourceId: "BV1QT4F6QEEp", file: "clip.m4a", durationMs: 157269, page: 1, startMs: 0, endMs: null },
  } as never);
  expect(room.sendListen).toHaveBeenLastCalledWith({ type: "listen_request", performanceId: id, durationMs: 157269 });
});

it("plays the room's song from NetEase when the AS CDN copy was cut from it, for the copy's measured length", async () => {
  vi.useFakeTimers({ now: 4_000_000 });
  const { room, player, listen, state, lookupSongs } = await desk();
  const copy = (id: string, sourceId: string) => ({ ...(track(id, 313000) as object), neteaseSongId: id, biliBvid: "BVclip", biliPage: 1,
    audioCdn: { sourceId, file: "clip.m4a", durationMs: 157269, page: 1, startMs: 0, endMs: null } }) as never;
  lookupSongs.mockImplementation(async (ids: string[]) => ({
    performances: Object.fromEntries(ids.map((id) => [id, copy(id, id === "same" ? id : "BVclip")])), removed: {},
  }));
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  await listen.requestTogether(copy("same", "same"));
  expect(room.sendListen).toHaveBeenLastCalledWith({ type: "listen_request", performanceId: "same", durationMs: 157269 });

  state({ current: { entry: entry("e1", "other", "same"), startedAt: 4_000_000 } });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("same"));
  expect(player.playerState.preferredAudioSource).toBe("netease");
  // Cut from another recording, the copy is what everyone plays.
  state({ current: { entry: entry("e2", "other", "other"), startedAt: 4_000_000 } });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("other"));
  expect(player.playerState.preferredAudioSource).toBe("cdn");
});

it("stays paused through a reconnect, and lets the next song wait paused", async () => {
  vi.useFakeTimers({ now: 3_000_000 });
  const { room, player, listen, state } = await desk();
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  state({ current: { entry: entry("e1", "other", "song1"), startedAt: 3_000_000 } });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("song1"));
  player.pause();

  room.conn.value = "reconnecting";
  room.listenHooks.onClosed!();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(player.playerState.queue[0]?.id).toBe("song1");
  room.listenHooks.onJoined!("r1" as never, true as never);
  state({ current: { entry: entry("e2", "other", "song2"), startedAt: 3_008_000 } });
  await vi.waitFor(() => expect(player.playerState.queue[0]?.id).toBe("song2"));
  expect(player.playerState.isPlaying).toBe(false);
});

it("brings the rest of a catalog selection back with the own queue", async () => {
  const { room, player, listen, lookupSongs } = await desk();
  const api = await import("../fm/api");
  const ids = Array.from({ length: 80 }, (_, i) => `s${i + 1}`);
  const list = vi.spyOn(api, "fetchSongQueue").mockResolvedValue({ ids });
  lookupSongs.mockImplementation(async (batch: string[]) => ({
    performances: Object.fromEntries(batch.map((id) => [id, { ...(track(id) as object), neteaseSongId: id } as never])), removed: {},
  }));
  await player.playCatalog({}, "list");
  list.mockRestore();
  expect(player.playerState.queue).toHaveLength(50);
  room.listenHooks.onJoined!("r1" as never, true as never);
  listen.joinTogether();
  expect(player.catalogHasMore()).toBe(false);
  listen.leaveTogether();
  expect(player.playerState.queue).toHaveLength(50);
  player.playIndex(49);
  player.nextTrack();
  await vi.waitFor(() => expect(player.getCurrentTrack()?.id).toBe("s51"));
  expect(player.playerState.queue.at(-1)?.id).toBe("s80");
});
