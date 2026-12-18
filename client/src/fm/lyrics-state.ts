// The web lyric getters are computed refs. Only loaded data and request status are mirrored.
import { computed, effectScope, reactive, ref, watch } from "vue";
import { resolveFmApiBase } from "./api";
import { settings } from "./settings-store";
import type { LyricsResponseDTO } from "./asfm";
import {
  canSyncLyricsSource,
  forgetLyrics,
  getCachedLyrics,
  loadLyrics,
  lyricPlaybackTimeSec,
  lyricsToSrt,
  parseLrc,
  replayLyricTimeSec,
} from "./lyrics";
import { activeSegmentIndex, SOURCE_LABELS } from "./playback";
import {
  fmClock, getCurrentTrack, getPlaybackSourceTargets, playbackSource, playerState, type AudioPlaybackTarget,
  resolveCurrentAudioTarget, seekTo, togglePlay,
} from "./player-store";

export type LyricsMode = "loading" | "error" | "synced" | "reference" | "plain" | "none";

export function createLyricsState(active?: () => boolean) {
  const track = computed(getCurrentTrack);
  const target = computed(() => {
    const current = track.value;
    return current ? resolveCurrentAudioTarget(current) : null;
  });
  const anchor = computed(() => {
    const audio = target.value;
    return audio?.kind === "bilibili" ? audio.segments[activeSegmentIndex.value]?.anchor : undefined;
  });
  const source = computed(() => {
    const segment = anchor.value;
    return segment ? segment.sourceKind : target.value?.kind ?? null;
  });
  const lyricsState = reactive({
    open: false,
    data: null as LyricsResponseDTO | null,
    status: "loading" as "loading" | "error" | "ready",
    candidate: null as { trackId: string; target: AudioPlaybackTarget } | null,
  });
  const request = ref(0);
  const enabled = computed(() => active ? active() : lyricsState.open || settings.floatingEnabled);

  function setLyricsOpen(open: boolean): void {
    lyricsState.open = open;
  }

  const parsed = computed(() => parseLrc(lyricsState.data?.lrcText ?? "", lyricsState.data?.wordTimings));
  const timeline = computed(() => {
    const audio = target.value;
    const lyrics = lyricsState.data;
    return parsed.value.lines.map((line) => audio && lyrics ? lyricPlaybackTimeSec(line.timeSec, audio, lyrics) : null);
  });
  const mode = computed<LyricsMode>(() => {
    const state = lyricsState.status;
    if (state !== "ready") return state;
    if (!parsed.value.lines.length) return "none";
    const lyrics = lyricsState.data!;
    const segment = anchor.value;
    const synced = segment ? replayLyricTimeSec(0, segment, lyrics) !== null : canSyncLyricsSource(lyrics, source.value);
    if (synced && timeline.value.some((time) => time !== null)) return "synced";
    return parsed.value.synced ? "reference" : "plain";
  });

  function lineAt(now: number) {
    if (mode.value !== "synced") return -1;
    let index = -1;
    let previous = -1;
    timeline.value.forEach((time, i) => {
      if (time !== null && time <= now && time >= previous) {
        index = i;
        previous = time;
      }
    });
    return index;
  }
  const activeLineIndex = computed(() => lineAt(fmClock.currentTimeSec + (lyricsState.data?.wordTimings ? 0 : 0.12)));

  function startFmLyrics(): () => void {
    const scope = effectScope(true);
    scope.run(() => {
      watch([() => track.value?.id, source, request, enabled, resolveFmApiBase], ([id, kind, , visible, base], _, cleanup) => {
        if (!visible || !id || !base) return;
        const cached = getCachedLyrics(id, kind);
        lyricsState.data = cached ?? null;
        lyricsState.status = cached ? "ready" : "loading";
        if (cached) return;

        let current = true;
        cleanup(() => { current = false; });
        void loadLyrics(id, kind).then((lyrics) => {
          if (!current) return;
          lyricsState.data = lyrics;
          lyricsState.status = "ready";
        }, (error: unknown) => {
          if (!current) return;
          console.warn(`加载演唱 ${id} 的歌词失败`, error);
          lyricsState.status = "error";
        });
      }, { immediate: true });

      // Look for another source with a usable timeline when this one has reference lyrics.
      watch([enabled, track, mode, target, resolveFmApiBase], async ([visible, current, state, audio, base], _, cleanup) => {
        lyricsState.candidate = null;
        if (!visible || !current || state !== "reference" || !base) return;
        let valid = true;
        cleanup(() => { valid = false; });
        const options = getPlaybackSourceTargets(current).filter((option) => option.targetKey !== audio?.targetKey);
        const results = await Promise.all(options.map(async (option) => {
          const segment = option.kind === "bilibili" ? option.segments[0]?.anchor : undefined;
          try {
            const lyrics = await loadLyrics(current.id, segment ? segment.sourceKind : option.kind);
            return parseLrc(lyrics.lrcText ?? "").lines.some((line) => lyricPlaybackTimeSec(line.timeSec, option, lyrics) !== null)
              ? option : null;
          } catch (error) {
            console.warn(`加载演唱 ${current.id} 的备用音源歌词失败`, error);
            return null;
          }
        }));
        const result = results.find((option) => option !== null);
        if (valid && result) lyricsState.candidate = { trackId: current.id, target: result };
      }, { immediate: true });
    });
    return () => scope.stop();
  }

  const syncSource = computed(() => {
    if (mode.value !== "reference") return null;
    const option = lyricsState.candidate;
    if (!option || option.trackId !== track.value?.id) return null;
    const kind = playbackSource(option.target);
    return { target: option.target, label: kind === "replay" ? "录播" : SOURCE_LABELS[kind] };
  });

  function seekToLine(index: number) {
    const time = timeline.value[index];
    if (time == null) return;
    seekTo(time);
    if (!playerState.isPlaying) togglePlay();
  }

  function retry() {
    const current = track.value;
    if (!current) return;
    forgetLyrics(current.id, source.value);
    request.value++;
  }

  function exportSrt() {
    const current = track.value;
    if (!current) return null;
    const times = timeline.value;
    const srt = lyricsToSrt(parsed.value.lines.map((line, index) => ({ ...line, timeSec: times[index] ?? -1 })));
    const filename = `${current.title} ${current.date}.srt`.replace(/[\\/:*?"<>|]+/g, "_");
    return { filename, content: srt };
  }

  function downloadSrt() {
    const file = exportSrt();
    if (!file) return;
    const url = URL.createObjectURL(new Blob([file.content], { type: "application/x-subrip;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = file.filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return {
    lyricsState, startFmLyrics, setLyricsOpen, track, parsed, mode, timeline, lineAt, activeLineIndex,
    seekToLine, retry, exportSrt, downloadSrt, syncSource,
  };
}

export type LyricsState = ReturnType<typeof createLyricsState>;

export const lyrics = createLyricsState();
export const { lyricsState, startFmLyrics, setLyricsOpen, seekToLine, retry: retryLyrics, exportSrt, downloadSrt } = lyrics;
