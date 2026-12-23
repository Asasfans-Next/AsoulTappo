import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSSRApp, nextTick, ssrContextKey, type Ref } from "vue";
import { setFmLibraryAccess } from "../fm/account";
import { setFmApiBase } from "../fm/api";
import type { PerformanceDTO } from "../fm/asfm";
import { dismissFmNotice, fmNotices } from "../fm/notify";
import { getCurrentTrack, nextTrack, playQueue, setPlayerState } from "../fm/player-store";
import { deferred } from "../fm/test-helpers";
import RadioFeedback from "../panel/radio/RadioFeedback.vue";
import { APP_VERSION } from "../version";
import {
  feedbackDialog, findVideo, openFeedback, sendRadioFeedback, type RadioFeedbackDraft, type RadioFeedbackEntry, type TrackIssue,
} from "./feedback";
import { radioNav } from "./nav";

const BVID = "BV175PPzPEkj";
const track = (id: string) => ({
  id, workId: `w-${id}`, title: "夜的第七章", date: "2026-03-04", members: ["思诺", "心宜"], durationMs: 226_040,
  neteaseSongId: "42", sources: [], hasAudio: true,
}) as unknown as PerformanceDTO;

const posted: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
const lookups: string[] = [];
let answer: () => Response | Promise<Response>;
let lookup: () => Response | Promise<Response>;

beforeEach(() => {
  posted.length = lookups.length = 0;
  answer = () => Response.json({ id: "1" });
  lookup = () => new Response("not found", { status: 404 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method !== "POST") {
      lookups.push(url);
      return lookup();
    }
    posted.push({ url, init, body: JSON.parse(init.body as string) });
    return answer();
  }));
  setFmLibraryAccess({ base: () => "https://main.example/api/", token: () => null });
  setFmApiBase("https://radio.example/fm/api");
});
afterEach(() => {
  setPlayerState({ queue: [], currentIndex: -1, isPlaying: false, currentTimeSec: 0, durationSec: 0 });
  setFmLibraryAccess({ base: () => null, token: () => null });
  setFmApiBase(null);
  feedbackDialog.value = null;
  radioNav.stack = [];
  while (fmNotices.length) dismissFmNotice();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const client = { client: "tappo", version: APP_VERSION, platform: expect.any(String) };

it("sends a song's problem with how it played when the form opened, whatever plays by the time it is sent", async () => {
  const song = track("song");
  playQueue([song, track("next")]);
  setPlayerState({ currentTimeSec: 61.26, durationSec: 225.999 });
  const f = form({ topic: "track", track: song, kind: "clip" });
  f.detail.track = " 少了一段 ";
  setPlayerState({ currentTimeSec: 90, durationSec: 230, failedAudioTargets: ["netease"] });
  nextTrack();
  await f.send();
  expect(posted[0]!.url).toBe("https://main.example/api/feedback");
  expect(posted[0]!.init.credentials).toBe("omit");
  expect(posted[0]!.body).toEqual({
    targetType: "fm", targetId: "song", reason: "content_issue", kind: "clip", detail: "少了一段",
    context: {
      ...client, title: "夜的第七章", date: "2026-03-04", members: "思诺、心宜", catalogSec: 226,
      source: "netease", positionSec: 61.3, durationSec: 226,
    },
  });
});

it("names the source that failed last once all have", () => {
  const song = { ...track("song"), studioNeteaseSongId: "7" };
  playQueue([song]);
  setPlayerState({ failedAudioTargets: ["netease"] });
  openFeedback({ topic: "track", track: song });
  expect(feedbackDialog.value!.playback!.source).toBe("netease_studio");
  setPlayerState({ failedAudioTargets: ["netease_studio", "netease"] });
  openFeedback({ topic: "track", track: song });
  expect(feedbackDialog.value!.playback!.source).toBe("netease");
});

it("leaves out the playback of another song, also when the reported one comes up later", async () => {
  const song = track("song");
  playQueue([track("other"), song]);
  setPlayerState({ currentTimeSec: 61.26, durationSec: 225.999 });
  const f = form({ topic: "track", track: song, kind: "playback" });
  nextTrack();
  expect(getCurrentTrack()!.id).toBe("song");
  await f.send();
  expect(posted[0]!.body.context).toEqual({
    ...client, title: "夜的第七章", date: "2026-03-04", members: "思诺、心宜", catalogSec: 226,
  });
});

it("finds the first BV id or b23.tv link in a share message", () => {
  expect(findVideo(BVID)).toEqual({ bvid: BVID });
  expect(findVideo(`【夜的第七章-哔哩哔哩】 https://www.bilibili.com/video/${BVID}/?share_source=copy_web BV1cb6oBwEb1`)).toEqual({ bvid: BVID });
  expect(findVideo(`看这个视频${BVID}，没收录`)).toEqual({ bvid: BVID });
  expect(findVideo("【夜的第七章-哔哩哔哩】 https://b23.tv/AbC123x 快看")).toEqual({ link: "https://b23.tv/AbC123x" });
  for (const text of ["", "思诺的夜的第七章", "bv175PPzPEkj", "BV175PPzPEkjX", "https://b23.tv.example/abc", "http://b23.tv/abc"]) {
    expect(findVideo(text)).toEqual({});
  }
});

it("sends a missing version by its BV id, its short link or the words typed", async () => {
  const from = { workId: "w1", title: "夜的第七章" };
  const missing = (video: string, detail: string): RadioFeedbackDraft => ({ topic: "missing", video, detail, from });
  await sendRadioFeedback(missing(`【夜的第七章】 https://www.bilibili.com/video/${BVID}?p=1`, "思诺"));
  await sendRadioFeedback(missing("【夜的第七章】 https://b23.tv/AbC123x", ""));
  await sendRadioFeedback(missing(" 新春会那版 ", "思诺唱的"));
  const base = { targetType: "fm", targetId: "fm-missing", reason: "content_issue", kind: "missing" };
  expect(posted.map(({ body }) => body)).toEqual([
    { ...base, bvid: BVID, detail: "思诺", context: { ...client, ...from } },
    { ...base, detail: "", context: { ...client, ...from, link: "https://b23.tv/AbC123x" } },
    { ...base, detail: "新春会那版\n思诺唱的", context: { ...client, ...from } },
  ]);
});

it("sends anything else about the radio", async () => {
  await sendRadioFeedback({ topic: "general", detail: "想要倍速" });
  expect(posted[0]!.body).toEqual({
    targetType: "fm", targetId: "fm-general", reason: "other", kind: "other", detail: "想要倍速", context: client,
  });
});

it("says why a send failed: too many, refused, offline or no main site", async () => {
  const send = () => sendRadioFeedback({ topic: "general", detail: "x" });
  const failed = { ok: false, message: "反馈失败，请稍后重试" };
  answer = () => new Response("", { status: 429 });
  expect(await send()).toEqual({ ok: false, message: "反馈太频繁，请稍后再试" });
  answer = () => new Response("", { status: 500 });
  expect(await send()).toEqual(failed);
  answer = () => Promise.reject(new TypeError("offline"));
  expect(await send()).toEqual(failed);
  setFmLibraryAccess({ base: () => null, token: () => null });
  expect(await send()).toEqual(failed);
  expect(posted).toHaveLength(3);
});

interface Form {
  topics: { id: string }[];
  topic: Ref<string>;
  issue: Ref<TrackIssue | null>;
  trackHint: Ref<string>;
  video: Ref<string>;
  detail: { track: string; missing: string; general: string };
  draft: Ref<RadioFeedbackDraft | null>;
  busy: Ref<boolean>;
  error: Ref<string>;
  found: Ref<unknown>;
  send: () => Promise<void>;
  listen: (perf: PerformanceDTO) => void;
  openSession: (id: string) => void;
}
/** The form's own setup and handlers, without a page. */
function form(entry: RadioFeedbackEntry): Form {
  openFeedback(entry);
  const app = createSSRApp({});
  app.provide(ssrContextKey, {});
  const { setup } = RadioFeedback as unknown as { setup: (props: object, ctx: object) => Form };
  return app.runWithContext(() => setup({}, { expose() {}, emit() {} }));
}

it("asks for one problem, and for words with 其他", () => {
  const f = form({ topic: "track", track: track("song") });
  expect(f.topics.map((t) => t.id)).toEqual(["track", "missing", "general"]);
  expect(f.draft.value).toBeNull();
  f.issue.value = "audio";
  expect(f.draft.value).toMatchObject({ topic: "track", kind: "audio" });
  expect(f.trackHint.value).toBe("补充说明（选填）");
  f.issue.value = "other";
  expect(f.trackHint.value).toBe("遇到的问题或建议");
  expect(f.draft.value).toBeNull();
  f.detail.track = "声音忽大忽小";
  expect(f.draft.value).toMatchObject({ kind: "other", detail: "声音忽大忽小" });
});

it("opens where it was asked for, without a song tab when there is no song", () => {
  expect(form({ topic: "track", track: track("song"), kind: "playback" }).draft.value).toMatchObject({ kind: "playback" });
  const f = form({ topic: "missing", detail: "夜的第七章" });
  expect(f.topics.map((t) => t.id)).toEqual(["missing", "general"]);
  expect(f.draft.value).toMatchObject({ topic: "missing", detail: "夜的第七章" });
  f.detail.missing = " ";
  expect(f.draft.value).toBeNull();
});

it("keeps what was typed when a send fails, sends once at a time, and closes once one goes through", async () => {
  const f = form({ topic: "missing", from: { sessionId: "s1", date: "2026-03-04" } });
  f.video.value = "新春会那版";
  f.detail.missing = "思诺唱的";
  const response = deferred<Response>();
  answer = () => response.promise;
  const going = f.send();
  expect(f.busy.value).toBe(true);
  await f.send();
  expect(posted).toHaveLength(1);
  response.resolve(new Response("", { status: 429 }));
  await going;
  expect([f.busy.value, f.error.value, f.video.value, f.detail.missing]).toEqual([false, "反馈太频繁，请稍后再试", "新春会那版", "思诺唱的"]);
  expect(feedbackDialog.value).not.toBeNull();
  expect(fmNotices).toEqual([]);

  answer = () => Response.json({ id: "1" });
  await f.send();
  expect(posted[1]!.body.context).toMatchObject({ sessionId: "s1", date: "2026-03-04" });
  expect(feedbackDialog.value).toBeNull();
  expect(fmNotices).toEqual([{ text: "已收到反馈" }]);
});

it("looks a BV id up after a pause, and takes a missing endpoint for nothing found", async () => {
  vi.useFakeTimers();
  const f = form({ topic: "missing" });
  f.video.value = "BV1cb6oBwEb1";
  await nextTick();
  await vi.advanceTimersByTimeAsync(300);
  f.video.value = `https://www.bilibili.com/video/${BVID}`;
  await nextTick();
  await vi.advanceTimersByTimeAsync(399);
  expect(lookups).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(lookups).toEqual([`https://radio.example/fm/api/songs/by-bvid/${BVID}`]);
  expect(f.found.value).toBeNull();
  expect(f.draft.value).not.toBeNull();

  const hits = { performances: [track("song")], sessions: [{ id: "s1", date: "2026-01-11", title: "夜谈", songCount: 20 }] };
  lookup = () => Response.json(hits);
  f.video.value = "BV1cb6oBwEb1";
  await nextTick();
  await vi.advanceTimersByTimeAsync(400);
  expect(f.found.value).toEqual(hits);
  // A hit is only a hint: the version can still be sent.
  expect(f.draft.value).not.toBeNull();
  f.openSession("s1");
  expect(feedbackDialog.value).toBeNull();
  expect(radioNav.stack).toEqual([{ kind: "session", id: "s1" }]);
});
