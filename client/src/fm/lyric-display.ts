// current, next and status are computed refs for the corresponding web accessors.
import { computed } from "vue";
import type { LyricsState } from "./lyrics-state";

export function createLyricDisplay(lyrics: LyricsState) {
  const current = computed<string | null>(() => {
    if (lyrics.mode.value !== "synced") return null;
    const index = lyrics.activeLineIndex.value;
    return index >= 0 ? (lyrics.parsed.value.lines[index]?.text ?? null) : null;
  });

  const next = computed<string | null>(() => {
    if (lyrics.mode.value !== "synced") return null;
    return lyrics.parsed.value.lines[lyrics.activeLineIndex.value + 1]?.text ?? null;
  });

  const status = computed<string | null>(() => {
    switch (lyrics.mode.value) {
      case "loading":
        return "正在加载歌词";
      case "error":
        return "歌词没有加载出来";
      case "none":
        return "这首歌还没有收录歌词";
      case "reference":
        return "这段演唱提供文本歌词";
      case "plain":
        return "这段演唱提供文本歌词";
      default:
        return null;
    }
  });

  return { current, next, status };
}
