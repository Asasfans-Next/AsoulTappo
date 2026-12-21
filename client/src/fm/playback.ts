// The web player signals are refs into playbackState. Track, source and time getters are computed refs.
import type { AudioSourceKind, PerformanceDTO } from "./asfm";
import { computed, reactive, toRefs } from "vue";
import {
  getAvailableAudioSources,
  getCurrentTrack,
  performanceVideoBvid,
  playerState,
  fmClock,
  resolveCurrentAudioTarget,
  selectPrimaryReplayAnchor,
  seekTo,
  setPreferredAudioSource,
} from "./player-store";

export const playbackState = reactive({
  activeSegmentIndex: 0,
  isSeeking: false,
  seekPreviewSec: 0,
  audioOutputSuspended: false,
  audioResumeFailed: false,
});

export const { activeSegmentIndex, isSeeking, seekPreviewSec, audioOutputSuspended, audioResumeFailed } =
  toRefs(playbackState);

export function setActiveSegmentIndex(index: number): void {
  activeSegmentIndex.value = index;
}

export function setAudioOutputSuspended(suspended: boolean): void {
  audioOutputSuspended.value = suspended;
}

export function setAudioResumeFailed(failed: boolean): void {
  audioResumeFailed.value = failed;
}

export function previewSeek(sec: number): void {
  isSeeking.value = true;
  seekPreviewSec.value = sec;
}

export function commitSeek(sec: number): void {
  isSeeking.value = false;
  seekTo(sec);
}

export function cancelSeek(): void {
  isSeeking.value = false;
}

interface EngineActions {
  retry: () => void;
  resumeOutput: () => Promise<void>;
}

let engineActions: EngineActions | null = null;

export function registerEngineActions(actions: EngineActions | null): void {
  engineActions = actions;
}

export function retryPlayback(): void {
  engineActions?.retry();
}

export function resumeAudioOutput(): void {
  void engineActions?.resumeOutput();
}

export const currentTrack = computed(getCurrentTrack);

export const availableSources = computed<AudioSourceKind[]>(() => {
  const track = getCurrentTrack();
  return track ? getAvailableAudioSources(track) : [];
});

export const hasPlayableSource = computed(() => availableSources.value.length > 0);

export const activeSourceKind = computed<AudioSourceKind | null>(() => {
  const track = getCurrentTrack();
  if (!track) return null;
  const target = resolveCurrentAudioTarget(track);
  return target?.kind ?? playerState.activeAudioSource ?? null;
});

export function cycleAudioSource(): void {
  const sources = availableSources.value;
  if (sources.length <= 1) return;
  const current = activeSourceKind.value ?? sources[0];
  const index = current ? sources.indexOf(current) : -1;
  const next = sources[(index + 1) % sources.length];
  if (next) setPreferredAudioSource(next);
}

export const effectiveDuration = computed<number>(() => {
  if (playerState.durationSec > 0) return playerState.durationSec;
  const track = getCurrentTrack();
  if (!track) return 0;
  if (track.durationMs > 0) return track.durationMs / 1000;
  const target = resolveCurrentAudioTarget(track);
  if (target?.kind !== "bilibili") return 0;
  return target.segments.reduce(
    (sum, seg) => sum + (seg.endSec !== null && seg.endSec > seg.startSec ? seg.endSec - seg.startSec : 0),
    0,
  );
});

export const displayTime = computed(() => isSeeking.value ? seekPreviewSec.value : fmClock.currentTimeSec);

export function hasPerformanceVideo(perf: PerformanceDTO | null | undefined): boolean {
  return Boolean(perf && (performanceVideoBvid(perf) || perf.replayBvid || selectPrimaryReplayAnchor(perf)));
}

export const SOURCE_LABELS: Record<AudioSourceKind, string> = {
  netease_studio: "精修版",
  netease: "网易云",
  bilibili: "B 站",
  cdn: "AS CDN",
};
