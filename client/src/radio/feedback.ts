// The radio's feedback (panel/radio/RadioFeedback.vue): which form is open and what it starts from, and the send. The
// desk window sends it (radio/remote.ts), since only the desk knows what is playing and how far.
import { shallowRef } from "vue";
import { libraryBase } from "../fm/account";
import { jsonRequest } from "../fm/api-core";
import type { PerformanceDTO } from "../fm/asfm";
import { fmClock, getCurrentTrack, playerState, resolveCurrentAudioTarget } from "../fm/player-store";
import { APP_VERSION } from "../version";

export const TRACK_ISSUES = [
  { id: "playback", label: "播放不了" },
  { id: "audio", label: "声音有问题" },
  { id: "clip", label: "片段切错了" },
  { id: "info", label: "歌曲信息不对" },
  { id: "lyrics", label: "歌词不对" },
  { id: "other", label: "其他" },
] as const;
export type TrackIssue = (typeof TRACK_ISSUES)[number]["id"];

/** The work or the session a missing version was reported from. */
export interface MissingFrom { title?: string; date?: string; workId?: string; sessionId?: string }

export type RadioFeedbackEntry =
  | { topic: "track"; track: PerformanceDTO; kind?: TrackIssue }
  | { topic: "missing"; from?: MissingFrom; detail?: string };

/** What the player filled in. Plain data: the panel sends it to the desk over IPC. */
export type RadioFeedbackDraft =
  | { topic: "track"; track: PerformanceDTO; kind: TrackIssue; detail: string }
  | { topic: "missing"; video: string; detail: string; from?: MissingFrom }
  | { topic: "general"; detail: string };

export type RadioFeedbackResult = { ok: true } | { ok: false; message: string };

export const FEEDBACK_FAILED = "反馈失败，请稍后重试";
export const FEEDBACK_DETAIL_MAX = 1000;
const PLATFORM_MAX = 120;
/** Below the panel's wait for the desk (desktop/transport.ts), so the panel hears how it went. */
const SEND_TIMEOUT_MS = 20000;

/** The open feedback form, in the window it was opened in; null when closed. */
export const feedbackDialog = shallowRef<RadioFeedbackEntry | null>(null);
export function openFeedback(entry: RadioFeedbackEntry): void {
  feedbackDialog.value = entry;
}

/** The first BV id in pasted text (a whole share message too), else its b23.tv short link. */
export function findVideo(text: string): { bvid?: string; link?: string } {
  const bvid = text.match(/\bBV[0-9A-Za-z]{10}\b/)?.[0];
  if (bvid) return { bvid };
  const link = text.match(/https:\/\/b23\.tv\/[0-9A-Za-z]+/)?.[0];
  return link ? { link } : {};
}

function seconds(value: number): number | undefined {
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 10) / 10 : undefined;
}

function playbackOf(track: PerformanceDTO) {
  if (getCurrentTrack()?.id !== track.id) return {};
  return {
    source: resolveCurrentAudioTarget(track)?.targetKey,
    positionSec: seconds(fmClock.currentTimeSec),
    durationSec: seconds(playerState.durationSec),
  };
}

function feedbackBody(draft: RadioFeedbackDraft) {
  const client = { client: "tappo", version: APP_VERSION, platform: navigator.userAgent.slice(0, PLATFORM_MAX) };
  const detail = draft.detail.trim();
  if (draft.topic === "track") {
    const { track } = draft;
    return {
      targetType: "fm", targetId: track.id, reason: "content_issue", kind: draft.kind, detail,
      context: {
        ...client, title: track.title, date: track.date, members: track.members.join("、"),
        catalogSec: seconds(track.durationMs / 1000), ...playbackOf(track),
      },
    };
  }
  if (draft.topic === "missing") {
    const video = draft.video.trim();
    const { bvid, link } = findVideo(video);
    return {
      targetType: "fm", targetId: "fm-missing", reason: "content_issue", kind: "missing", bvid,
      detail: bvid || link ? detail : [video, detail].filter(Boolean).join("\n"),
      context: { ...client, ...draft.from, link },
    };
  }
  return { targetType: "fm", targetId: "fm-general", reason: "other", kind: "other", detail, context: client };
}

/** Sends [draft] from the desk window. */
export async function sendRadioFeedback(draft: RadioFeedbackDraft): Promise<RadioFeedbackResult> {
  const base = libraryBase();
  if (!base) return { ok: false, message: FEEDBACK_FAILED };
  try {
    const response = await fetch(`${base}/feedback`, jsonRequest("POST", feedbackBody(draft), {
      credentials: "omit", signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    }));
    if (response.ok) return { ok: true };
    return { ok: false, message: response.status === 429 ? "反馈太频繁，请稍后再试" : FEEDBACK_FAILED };
  } catch {
    return { ok: false, message: FEEDBACK_FAILED };
  }
}
