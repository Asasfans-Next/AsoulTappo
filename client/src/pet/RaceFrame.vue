<script setup lang="ts">
// The browser preview's race window: the page that watches a race (panel/park/RaceWatch.vue) in a frame of the
// window's size over the desk page, which its bar moves. The app opens a window of its own instead (stores/ui.ts,
// openRaceWindow).
import { onBeforeUnmount, reactive } from "vue";
import RaceWatch from "../panel/park/RaceWatch.vue";
import { raceFrame } from "../stores/ui";

/** The window's size in the app (src-tauri/src/lib.rs, RACE_SIZE). */
const W = 1180;
const H = 740;
/** How far the frame was moved from the middle of the page. */
const at = reactive({ x: 0, y: 0 });
let from: { x: number; y: number; px: number; py: number } | null = null;

function onMove(e: PointerEvent) {
  if (!from) return;
  at.x = from.x + e.clientX - from.px;
  at.y = from.y + e.clientY - from.py;
}
function onUp() {
  from = null;
  window.removeEventListener("pointermove", onMove);
  window.removeEventListener("pointerup", onUp);
}
function drag(e: PointerEvent) {
  from = { x: at.x, y: at.y, px: e.clientX, py: e.clientY };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}
onBeforeUnmount(onUp);
</script>

<template>
  <div
    class="race-frame" data-hit data-no-drag
    :style="{ '--w': `${W}px`, '--h': `${H}px`, translate: `calc(-50% + ${at.x}px) calc(-50% + ${at.y}px)` }"
  >
    <RaceWatch :key="raceFrame.n" :replay="raceFrame.replay" @close="raceFrame.open = false" @drag="drag" />
  </div>
</template>

<style scoped>
.race-frame {
  position: fixed;
  left: 50%;
  top: 50%;
  z-index: 3000;
  width: min(var(--w), 100vw - 24px);
  height: min(var(--h), 100vh - 24px);
  border-radius: var(--radius-l);
  box-shadow:
    0 0 0 1px rgba(var(--c-900-rgb), 0.14),
    0 24px 60px -24px rgba(var(--c-900-rgb), 0.55);
  pointer-events: auto;
}

:root[data-theme="circus"] .race-frame {
  box-shadow: 0 0 0 1px var(--rose-gold-edge), 0 24px 60px -24px rgba(var(--shadow-rgb), 0.45);
}
:root[data-theme="circus"] .race-frame :deep(.bar .mode),
:root[data-theme="circus"] .race-frame :deep(.bar .round) {
  background: var(--c-100);
  color: var(--coral-ink);
  font-family: var(--font-latin);
  font-variant-numeric: tabular-nums;
}
:root[data-theme="circus"] .race-frame :deep(.bar .mode.live),
:root[data-theme="circus"] .race-frame :deep(.bar .round.final) {
  background: var(--velvet);
  color: var(--surface);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .race-frame :deep(.round.final .round-pips i.todo) { background: color-mix(in srgb, var(--surface) 30%, transparent); }
:root[data-theme="circus"] .race-frame :deep(.round.final .round-pips i.done) { background: var(--rose-gold-ink); }
:root[data-theme="circus"] .race-frame :deep(.round.final .round-pips i.now) { background: var(--velvet); }
:root[data-theme="circus"] .race-frame :deep(.bar .progress) { background: color-mix(in srgb, var(--surface) 25%, transparent); }
</style>
