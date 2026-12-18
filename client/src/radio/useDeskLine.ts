import { computed, onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from "vue";
import { clockTime, deskFrame, type DeskLyrics, type DeskLyricsClock } from "./deskLyrics";

export function useDeskLine(lyrics: Ref<DeskLyrics>, clock: Ref<DeskLyricsClock>, idle: string, enabled = () => true) {
  const now = shallowRef(Date.now());
  const frame = computed(() => deskFrame(lyrics.value, clockTime(clock.value, now.value), idle));
  let timer: ReturnType<typeof setTimeout> | undefined;
  function wake() {
    clearTimeout(timer);
    now.value = Date.now();
    if (!enabled() || !clock.value.playing) return;
    const { index, words, elapsed } = frame.value;
    const last = words?.at(-1);
    const next = lyrics.value.lines[index + 1];
    const lead = next?.words?.length || last ? 0 : 0.12;
    const wait = next ? (next.t - lead - clockTime(clock.value, now.value)) * 1000 : Infinity;
    const delay = last && elapsed < last[1] + last[2] ? Math.min(wait, 1000 / 30) : wait;
    if (Number.isFinite(delay)) timer = setTimeout(wake, Math.max(4, Math.ceil(delay)));
  }
  onMounted(() => watch([lyrics, clock, enabled], wake, { immediate: true }));
  onBeforeUnmount(() => clearTimeout(timer));
  return frame;
}
