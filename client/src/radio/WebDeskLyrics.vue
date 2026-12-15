<script setup lang="ts">
// Desktop lyrics for the development browser preview only. The browser has no separate Tauri lyrics window,
// so the desk draws the two alternating rows from its own playback clock.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { FM_DESK_LYRICS_SIZES, settings } from "../stores/settings";
import { deskLyricsClockNow, deskLyricsNow } from "./desk";
import { clockTime, deskRows } from "./deskLyrics";

const clock = computed(deskLyricsClockNow);
const now = ref(Date.now());
let frame = 0;
function tick() {
  now.value = Date.now();
  frame = requestAnimationFrame(tick);
}
watch(() => clock.value.playing, (playing) => {
  cancelAnimationFrame(frame);
  now.value = Date.now();
  if (playing) frame = requestAnimationFrame(tick);
}, { immediate: true });
onBeforeUnmount(() => cancelAnimationFrame(frame));

const rows = computed(() => deskRows(deskLyricsNow.value, clockTime(clock.value, now.value)));
const current = computed(() => rows.value[1].fill !== null ? 1 : 0);
const fontPx = computed(() => FM_DESK_LYRICS_SIZES[settings.fmDeskLyricsSize] ?? FM_DESK_LYRICS_SIZES[1]);
</script>

<template>
  <div class="web-desk-lyrics" :style="{ fontSize: `${fontPx}px` }" aria-live="off">
    <p v-for="(row, i) in rows" :key="i" class="row" :class="{ current: i === current }">
      <span class="line">
        <span class="base">{{ row.text || "&nbsp;" }}</span>
        <span
          v-if="row.fill !== null" class="fill" aria-hidden="true"
          :style="{ clipPath: `inset(-20% ${(100 - row.fill * 100).toFixed(2)}% -20% 0)` }"
        >{{ row.text }}</span>
      </span>
    </p>
  </div>
</template>

<style scoped>
.desk > .web-desk-lyrics {
  position: fixed; inset: auto 18px 16px; max-width: 760px; margin-inline: auto; z-index: 41;
  pointer-events: none; user-select: none; font-family: var(--font); font-weight: 700; line-height: 1.32;
  letter-spacing: 0.02em; color: var(--c-50);
  text-shadow: 0 0 2px rgba(var(--shadow-rgb), 0.6), 0 1px 4px rgba(var(--shadow-rgb), 0.45);
}
.row { margin: 0; font-size: 0.75em; }
.row.current { font-size: 1em; }
.row:last-child { text-align: right; }
.line { position: relative; display: inline-block; max-width: 100%; vertical-align: top; }
.base, .fill { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fill { position: absolute; inset: 0; color: var(--c-400); }
</style>
