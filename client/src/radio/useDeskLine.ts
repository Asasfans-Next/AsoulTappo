import { computed, onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from "vue";
import { clockTime, deskFrame, type DeskLyrics, type DeskLyricsClock } from "./deskLyrics";

export function useDeskLine(lyrics: Ref<DeskLyrics>, clock: Ref<DeskLyricsClock>, idle: string, enabled = () => true) {
  const time = shallowRef(clockTime(clock.value, Date.now()));
  const frame = computed(() => deskFrame(lyrics.value, time.value, idle));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let raf = 0;
  let correction = 0;
  let correctedAt = 0;
  const remaining = (now: number) => correction * Math.max(0, 1 - (now - correctedAt) / 240);

  function stop() {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
  }
  function tick() {
    const now = Date.now();
    time.value = clockTime(clock.value, now) + remaining(now);
    if (!enabled() || !clock.value.playing || clock.value.buffering) return;
    const { index, words, elapsed } = frame.value;
    const last = words?.at(-1);
    if (last && elapsed < last[1] + last[2]) {
      raf = requestAnimationFrame(tick);
      return;
    }
    const next = lyrics.value.lines[index + 1];
    if (!next) return;
    const lead = next.words?.length || last ? 0 : 0.12;
    timer = setTimeout(tick, Math.max(4, (next.t - lead - clockTime(clock.value, now)) * 1000));
  }
  onMounted(() => watch([lyrics, clock, enabled], ([song, sample, on], [previous, old, wasOn]) => {
    stop();
    const now = Date.now();
    // Blend small audio-clock corrections across frames. Seeks, pauses and track changes take effect immediately.
    const drift = on && wasOn && song === previous && old?.playing && !old.buffering && sample.playing && !sample.buffering
      ? clockTime(old, now) + remaining(now) - clockTime(sample, now) : 0;
    correction = Math.abs(drift) < 0.08 ? drift : 0;
    correctedAt = now;
    tick();
  }, { immediate: true }));
  onBeforeUnmount(stop);
  return frame;
}
