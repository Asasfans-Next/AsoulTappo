// The line the desktop lyrics show (LyricsApp.vue, WebDeskLyrics.vue), from the track's lines and a clock: it changes
// as the next line starts, on a timer set to that moment, and stands still while the track is paused.
import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from "vue";
import { clockTime, deskLine, untilNextLine, type DeskLyrics, type DeskLyricsClock } from "./deskLyrics";

/** `idle`: shown while no track is in the player. */
export function useDeskLine(lyrics: Ref<DeskLyrics>, clock: Ref<DeskLyricsClock>, idle: string): ComputedRef<string> {
  const now = ref(Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  function wake() {
    clearTimeout(timer);
    now.value = Date.now();
    if (!clock.value.playing) return;
    const wait = untilNextLine(lyrics.value.lines, clockTime(clock.value, now.value));
    // A little past the moment, so the next line has started when it is read.
    if (wait !== null) timer = setTimeout(wake, wait * 1000 + 20);
  }
  watch([lyrics, clock], wake, { immediate: true });
  onBeforeUnmount(() => clearTimeout(timer));
  return computed(() => lyrics.value.has ? deskLine(lyrics.value, clockTime(clock.value, now.value)) : idle);
}
