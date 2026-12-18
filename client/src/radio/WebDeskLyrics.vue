<script setup lang="ts">
// Desktop lyrics for the development browser preview only. The browser has no separate Tauri lyrics window, so the
// desk draws the line from its own playback clock at the bottom of the page; its grip moves it within the page.
import { computed, ref } from "vue";
import { settings } from "../stores/settings";
import DeskLyricsView from "./DeskLyricsView.vue";
import { deskLyricsClockNow, deskLyricsNow, runLyricsOp } from "./desk";
import { useDeskLine } from "./useDeskLine";

const clock = computed(deskLyricsClockNow);
const line = useDeskLine(deskLyricsNow, clock, "AsoulTappo 电台");

const offset = ref({ x: 0, y: 0 });
function grip(e: PointerEvent) {
  if (e.button !== 0) return;
  const key = e.currentTarget as HTMLElement;
  const from = { x: e.clientX - offset.value.x, y: e.clientY - offset.value.y };
  key.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => { offset.value = { x: m.clientX - from.x, y: m.clientY - from.y }; };
  const done = () => {
    key.removeEventListener("pointermove", move);
    key.removeEventListener("pointerup", done);
    key.removeEventListener("pointercancel", done);
  };
  key.addEventListener("pointermove", move);
  key.addEventListener("pointerup", done);
  key.addEventListener("pointercancel", done);
}
</script>

<template>
  <div class="web-desk-lyrics" :style="{ translate: `${offset.x}px ${offset.y}px` }" aria-live="off">
    <DeskLyricsView
      :frame="line" :playing="clock.playing" :size="settings.fmDeskLyricsSize" :locked="settings.fmDeskLyricsLocked"
      @op="runLyricsOp" @grip="grip"
    />
  </div>
</template>

<style scoped>
.desk > .web-desk-lyrics {
  position: fixed; inset: auto 18px 16px; max-width: 760px; margin-inline: auto; z-index: 41;
  pointer-events: none;
}
.web-desk-lyrics > :deep(.desk-lyrics) { pointer-events: auto; }
.web-desk-lyrics > :deep(.desk-lyrics.locked) { pointer-events: none; }
</style>
