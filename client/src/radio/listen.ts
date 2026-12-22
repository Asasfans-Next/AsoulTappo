// Listening together, the desk's side (design section 9, as LEN ruled it). The room's server keeps the list and the
// clock; this window plays the room's song at the server's position, corrects itself when it drifts a second or more,
// and stops at a song's end until the room moves on. Joining puts the own queue aside; leaving (or leaving the room,
// or the radio going off) brings it back, paused where it was. Requests and withdrawals go to the server, which
// answers every listener with the new list.
import { watch } from "vue";
import { fetchBiliAudioStream, lookupSongs } from "../fm/api";
import type { AudioSourceKind, PerformanceDTO } from "../fm/asfm";
import { fmNotify } from "../fm/notify";
import { fmEndHold } from "../fm/output-level";
import {
  audioCdnFor, clearQueue, estimateTrackDurationSec, fmClock, persistPlayerState, playerState, playQueue, queueAside, resolveAudioTarget,
  putCatalogBack, resolveCurrentAudioTarget, seekTo, setPlayerState, takeCatalog, type QueueAside,
} from "../fm/player-store";
import type { ListenErrorCode, ListenState } from "../net/protocol";
import { conn, lastListenState, listenHooks, listenOn, readRoomClock, roomId, sendListen, youId } from "../stores/room";
import { radioFocus } from "./focus";
import { myRequests, myTurn, together, togetherPositionSec } from "./together";

/** Seconds off the room's position before the player is moved to it. */
const DRIFT_SEC = 1;
const CHECK_MS = 3000;
/** Clock samples kept; the one with the shortest round trip wins. */
const CLOCK_SAMPLES = 6;
/** Catalog ids look like `bili:BV…` or `sweep:BV…:p1:1848000`; the server takes the same characters. */
const PERFORMANCE_ID = /^[A-Za-z0-9_:.-]{1,128}$/;
/**
 * The recording every listener plays of the room's song, whatever their own 默认音源: the live sound first, as the
 * performance was sung. Different recordings of one performance do not line up second by second.
 */
const ROOM_SOURCES: readonly AudioSourceKind[] = ["netease", "bilibili", "netease_studio"];

function roomSource(track: PerformanceDTO): AudioSourceKind | "auto" {
  // The AS CDN copy names the recording. One cut from NetEase plays from there, which lines up with members of older
  // versions playing the copy.
  const copy = resolveAudioTarget(track, "cdn", "auto");
  if (copy?.targetKey === "cdn") return copy.kind === "bilibili" ? "cdn" : copy.kind;
  return ROOM_SOURCES.find((kind) => resolveAudioTarget(track, kind, "auto")?.kind === kind) ?? "auto";
}

const ERRORS: Record<ListenErrorCode, string> = {
  full: "歌单已满，等前面的歌播完再点",
  too_fast: "点得太快了",
  not_listener: "加入一起听后就能点歌",
  not_yours: "只能撤回或切掉自己点的歌",
  bad_request: "这首歌暂时点不了",
};
const RECONNECTING = "正在重新连接，连上后再点";
/** Per member in lists of servers that do not say (before 2.0.1). */
const PER_MEMBER_BEFORE = 2;

/** This member has as many songs in as one may, and is told so. */
function atLimit(): boolean {
  if (myRequests(youId.value) < together.perMember) return false;
  fmNotify(`每人最多排 ${together.perMember} 首，等你的歌播完再点`);
  return true;
}

let saved: QueueAside | null = null;
let joinedRoom = "";
/** A join sent, its listen_state not seen yet: a list without this member does not end the listening meanwhile. */
let joining = false;
let lastEntry = "";
let pending: { performanceId: string; known: Set<string> } | null = null;
/** The entry a withdrawal was sent for, until the server answers: a second press does not ask again. */
let withdrawing = "";
let clock: { offsetMs: number; rttMs: number }[] = [];
let lookups = new Set<string>();
/** Songs whose lookup failed (not found is not a failure), by when: looked up again after LOOKUP_RETRY_MS. */
const lookupFailed = new Map<string, number>();
const LOOKUP_RETRY_MS = 15_000;
let missingTold = "";
let timer: ReturnType<typeof setInterval> | undefined;

function entryIds(): Set<string> {
  const ids = new Set(together.queue.map((entry) => entry.id));
  if (together.current) ids.add(together.current.entry.id);
  return ids;
}

function noteClock(serverMs: number, rttMs: number | null) {
  if (rttMs === null) {
    if (!clock.length) together.offsetMs = serverMs - Date.now();
    return;
  }
  clock = [...clock, { offsetMs: serverMs + rttMs / 2 - Date.now(), rttMs }].slice(-CLOCK_SAMPLES);
  together.offsetMs = clock.reduce((best, sample) => (sample.rttMs < best.rttMs ? sample : best)).offsetMs;
}

async function lookUp(ids: string[]) {
  const wanted = ids.filter((id) => !together.tracks[id] && !lookups.has(id) && PERFORMANCE_ID.test(id));
  if (!wanted.length) return;
  for (const id of wanted) lookups.add(id);
  try {
    const found = await lookupSongs(wanted);
    Object.assign(together.tracks, found.performances);
    for (const id of wanted) lookupFailed.delete(id);
  } catch {
    // Tried again with the next list, or by sync() while the room plays one of them.
    for (const id of wanted) lookupFailed.set(id, Date.now());
  } finally {
    for (const id of wanted) lookups.delete(id);
  }
  sync();
}

/**
 * The player empty while the room plays nothing: the own queue waits aside (and stays as saved, not persisted over),
 * so the bar and the top bar's capsule do not show an own song under the room's name.
 */
function showNothing() {
  if (!playerState.queue.length && !playerState.isPlaying) return;
  setPlayerState({
    queue: [], currentIndex: -1, playedTrackIds: [], isPlaying: false, isLoading: false, currentTimeSec: 0, bufferedSec: 0,
    durationSec: 0, activeAudioSource: null, preferredAudioSource: "auto", preferredAudioTargetKey: null, failedAudioTargets: [],
    error: null,
  });
}

/** Plays what the room plays, where it is now. */
function sync() {
  // Reconnecting, what the room plays is not known: the song here goes on, or stays paused, until the room is back.
  if (!together.joined || joining || !together.available) return;
  const current = together.current;
  if (!current) {
    showNothing();
    lastEntry = "";
    return;
  }
  const id = current.entry.performanceId;
  const track = together.tracks[id];
  if (!track) {
    if (lookups.has(id)) return;
    const failed = lookupFailed.get(id);
    if (failed !== undefined && Date.now() - failed >= LOOKUP_RETRY_MS) {
      void lookUp([id]);
      return;
    }
    if (missingTold !== current.entry.id) {
      missingTold = current.entry.id;
      // Nothing of the song before stays to be played on while the room plays this one.
      showNothing();
      lastEntry = "";
      fmNotify("这首歌暂时放不了，等下一首");
    }
    return;
  }
  const position = togetherPositionSec();
  if (lastEntry !== current.entry.id || playerState.queue[playerState.currentIndex]?.id !== track.id) {
    // Paused here (by hand, by the boss key or under another sound, radio/focus.ts), the next song waits paused too;
    // after a song's own end, or nothing, it plays.
    const hold = lastEntry !== "" && playerState.queue.length > 0 && !playerState.isPlaying && !fmEndHold.ended
      && !playerState.error;
    lastEntry = current.entry.id;
    fmEndHold.ended = false;
    // The same song asked for again plays the same source, which a new position alone does not move.
    const again = playerState.queue[playerState.currentIndex]?.id === track.id;
    playQueue([track], 0);
    const source = roomSource(track);
    setPlayerState({
      currentTimeSec: position, preferredAudioSource: source,
      ...(source === "auto" ? {} : { activeAudioSource: source }),
      ...(hold ? { isPlaying: false } : {}),
    });
    if (again) seekTo(position);
    return;
  }
  // A stream still loading is behind by its loading time: moving it would only start the loading over.
  if (!playerState.isPlaying || playerState.isLoading || fmEndHold.ended) return;
  if (Math.abs(fmClock.currentTimeSec - position) >= DRIFT_SEC) seekTo(position);
}

function onState(state: ListenState) {
  together.available = true;
  together.listeners = state.listeners;
  together.current = state.current;
  together.queue = state.queue;
  together.perMember = state.perMember ?? PER_MEMBER_BEFORE;
  if (!entryIds().has(withdrawing)) withdrawing = "";
  const me = youId.value;
  const listed = !!me && state.listeners.includes(me);
  if (listed) joining = false;
  else if (together.joined && !joining) leaveLocal();

  if (pending) {
    const known = pending.known;
    const id = pending.performanceId;
    const mine = [...(state.current ? [state.current.entry] : []), ...state.queue]
      .some((entry) => entry.by === me && entry.performanceId === id && !known.has(entry.id));
    if (mine) {
      pending = null;
      fmNotify("已点歌");
    }
  }

  const ids = [...(state.current ? [state.current.entry.performanceId] : []), ...state.queue.map((entry) => entry.performanceId)];
  for (const id of Object.keys(together.tracks)) if (!ids.includes(id)) delete together.tracks[id];
  for (const id of [...lookupFailed.keys()]) if (!ids.includes(id)) lookupFailed.delete(id);
  void lookUp(ids);
  sync();
}

function onError(code: ListenErrorCode) {
  pending = null;
  withdrawing = "";
  if (code === "not_listener" && together.joined) {
    joining = false;
    leaveLocal();
  }
  if (code !== "full" || !atLimit()) fmNotify(ERRORS[code]);
}

/** Starts listening with the room: the own queue is put aside. */
export function joinTogether(): void {
  if (!together.available || together.joined) return;
  const track = playerState.queue[playerState.currentIndex];
  saved = {
    queue: [...playerState.queue], index: playerState.currentIndex, timeSec: fmClock.currentTimeSec,
    durationSec: playerState.durationSec, playFrom: playerState.playFrom, played: [...playerState.playedTrackIds],
    preferredAudioSource: playerState.preferredAudioSource, preferredAudioTargetKey: playerState.preferredAudioTargetKey,
    targetKey: (track && resolveCurrentAudioTarget(track)?.targetKey) ?? null,
    catalog: takeCatalog(),
  };
  // Saved meanwhile in place of the room's songs (fm/player-store.ts).
  queueAside.saved = saved;
  joinedRoom = roomId.value;
  together.joined = true;
  radioFocus.together = true;
  fmEndHold.on = true;
  fmEndHold.ended = false;
  lastEntry = "";
  missingTold = "";
  joining = true;
  showNothing();
  sendListen({ type: "listen_join" });
  readRoomClock();
  clearInterval(timer);
  timer = setInterval(sync, CHECK_MS);
}

/** Stops listening; the own queue comes back, paused where it was. */
export function leaveTogether(): void {
  if (!together.joined) return;
  sendListen({ type: "listen_leave" });
  leaveLocal();
}

function leaveLocal() {
  clearInterval(timer);
  timer = undefined;
  const wasJoined = together.joined;
  together.joined = false;
  radioFocus.together = false;
  fmEndHold.on = false;
  fmEndHold.ended = false;
  joining = false;
  pending = null;
  withdrawing = "";
  lastEntry = "";
  const back = saved;
  saved = null;
  queueAside.saved = null;
  lookupFailed.clear();
  if (!wasJoined) return;
  if (back?.queue.length) {
    // The room's song is the own one: the same source stays loaded, and only a seek moves it back.
    const again = playerState.queue[playerState.currentIndex]?.id === back.queue[back.index]?.id;
    playQueue(back.queue, back.index, { from: back.playFrom });
    putCatalogBack(back.catalog);
    setPlayerState({
      isPlaying: false, currentTimeSec: back.timeSec, playedTrackIds: back.played,
      durationSec: back.durationSec || estimateTrackDurationSec(back.queue[back.index]),
      preferredAudioSource: back.preferredAudioSource, preferredAudioTargetKey: back.preferredAudioTargetKey,
    });
    if (again) seekTo(back.timeSec);
    persistPlayerState();
  } else clearQueue();
}

/** Asks for `track` to be played to the room, after the songs asked for before it. */
export async function requestTogether(track: PerformanceDTO): Promise<void> {
  if (!together.joined) return;
  // Reconnecting, the request would not be sent (stores/room.ts), and is not kept for later.
  if (!together.available || !listenOn.value) {
    fmNotify(RECONNECTING);
    return;
  }
  if (atLimit()) return;
  // Room time follows the recording selected for everyone, including cuts of a longer replay.
  const target = resolveAudioTarget(track, roomSource(track), "auto");
  let seconds = estimateTrackDurationSec(track);
  if (target && (target.targetKey === "cdn" || audioCdnFor(track, target))) {
    seconds = (track.audioCdn?.durationMs ?? track.durationMs) / 1000;
  } else if (target?.kind === "bilibili") {
    if (target.segments.every(s => s.endSec !== null)) {
      seconds = target.segments.reduce((total, s) => total + s.endSec! - s.startSec, 0);
    } else {
      const room = joinedRoom;
      try {
        const stream = await fetchBiliAudioStream(target.bvid, target.page);
        const length = stream.durationSec - target.startSec;
        if (length > 0 && Math.abs(length - seconds) > 1) seconds = length;
      } catch {
        // A cached recording can still play when Bilibili is unavailable.
      }
      if (!together.joined || joinedRoom !== room || !together.available || !listenOn.value) return;
      if (atLimit()) return;
    }
  } else if (target?.endSec != null) {
    seconds = target.endSec - target.startSec;
  }
  const durationMs = Math.round(seconds * 1000);
  if (!PERFORMANCE_ID.test(track.id) || durationMs < 1000 || durationMs > 1_200_000) {
    fmNotify(ERRORS.bad_request);
    return;
  }
  together.tracks[track.id] = track;
  pending = { performanceId: track.id, known: entryIds() };
  sendListen({ type: "listen_request", performanceId: track.id, durationMs });
}

/** Takes back an own request: one waiting leaves the list, the one playing gives way to the next for everyone. */
export function withdrawTogether(entryId: string): void {
  if (!together.joined || entryId === withdrawing) return;
  if (!together.available || !listenOn.value) {
    fmNotify(RECONNECTING);
    return;
  }
  withdrawing = entryId;
  sendListen({ type: "listen_withdraw", entryId });
}

/** The next-song keys while listening together: they cut short an own song, and nobody else's. */
export function skipTogether(): void {
  if (together.current && myTurn(youId.value)) withdrawTogether(together.current.entry.id);
  else fmNotify("只能切掉自己点的歌");
}

/** On the desk while the radio is on (radio/desk.ts). */
export function startTogether(): () => void {
  together.available = listenOn.value;
  listenHooks.onJoined = (room, on) => {
    together.available = on;
    if (!together.joined) return;
    if (!on || room !== joinedRoom) {
      leaveLocal();
      return;
    }
    // The connection came back to the same room: the server let go of this listener with the old one.
    joining = true;
    sendListen({ type: "listen_join" });
    readRoomClock();
  };
  listenHooks.onClosed = () => {
    together.available = false;
    together.listeners = [];
    together.current = null;
    together.queue = [];
    withdrawing = "";
    clock = [];
    // Reconnecting keeps the listening for the same room; leaving the room ends it.
    if (conn.value === "idle") leaveLocal();
  };
  listenHooks.onState = onState;
  listenHooks.onError = onError;
  listenHooks.onClock = noteClock;
  // Left while reconnecting, the room is gone without a second close (stores/room.ts tells of the first only).
  const stopIdle = watch(conn, (c) => { if (c === "idle" && together.joined) leaveLocal(); });
  if (listenOn.value && lastListenState) onState(lastListenState);
  // Playing again after a pause goes back to where the room is.
  const stopResume = watch(() => playerState.isPlaying, (playing) => { if (playing && together.joined) sync(); });
  return () => {
    stopResume();
    stopIdle();
    if (together.joined) leaveTogether();
    for (const key of Object.keys(listenHooks) as (keyof typeof listenHooks)[]) delete listenHooks[key];
    together.available = false;
  };
}
