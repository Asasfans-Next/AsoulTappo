import { computed, onScopeDispose, ref } from "vue";
import { fetchSessionDetail } from "../fm/api";
import {
  AUDIO_HEALTH_ALL, AUDIO_HEALTH_REPLAY_ANCHOR, isPerformanceAudioPlayable, isValidPlayableReplayAnchor, type PerformanceDTO,
} from "../fm/asfm";
import { getCurrentTrack, playerState } from "../fm/player-store";
import { fm } from "./remote";

export const REPLAY = { from: "replay" } as const;

/** Shelves prefer a replay anchor. The sessions tab starts at the first playable song of any kind. */
export function firstReplayTrackIndex(tracks: readonly PerformanceDTO[]) {
  const index = tracks.findIndex(track =>
    ((track.audioHealthMask ?? AUDIO_HEALTH_ALL) & AUDIO_HEALTH_REPLAY_ANCHOR) !== 0
    && track.replayAnchors?.some(isValidPlayableReplayAnchor),
  );
  return Math.max(0, index);
}

export function useSessionPlayback(source: "list" | "shelf") {
  const pending = ref<string>();
  const active = computed(() => playerState.playFrom === "replay" ? getCurrentTrack()?.sessionId : null);
  let current: AbortController | undefined;

  function cancel() {
    current?.abort();
    current = undefined;
    pending.value = undefined;
  }
  onScopeDispose(cancel);

  async function play(id: string, title: string) {
    cancel();
    if (active.value === id) {
      void fm("togglePlay");
      return;
    }
    const request = new AbortController();
    current = request;
    pending.value = id;
    try {
      const { performances } = await fetchSessionDetail(id, { signal: request.signal });
      if (request.signal.aborted) return;
      const shelf = source === "shelf";
      const items = shelf ? performances.filter(isPerformanceAudioPlayable) : performances;
      const first = shelf && items.length ? firstReplayTrackIndex(items) : items.findIndex(isPerformanceAudioPlayable);
      if (first < 0) void fm("notify", shelf ? `${title}没有可播放的演唱` : "本场暂无可播放的曲目");
      else void fm("playQueue", items, first, REPLAY);
    } catch {
      if (!request.signal.aborted) void fm("notify", source === "shelf" ? "曲目加载失败，请重试" : "本场曲目加载失败，请重试");
    } finally {
      if (current === request) {
        current = undefined;
        pending.value = undefined;
      }
    }
  }

  return { active, pending, play, cancel };
}
