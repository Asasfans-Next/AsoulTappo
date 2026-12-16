<script setup lang="ts">
// The circus look's theatre curtain (ui/curtain.ts) on a canvas, with its lettering in the slot: it closes over a page
// turn or a draw and opens again, the lettering showing while it is closed. It fills its parent, which sizes it.
import { nextTick, onBeforeUnmount, ref } from "vue";
import { clamp01, drawCurtain, span, type CurtainMove } from "../ui/curtain";

const root = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();
const words = ref<HTMLElement>();

let move: CurtainMove = "close";
let t = 1;
/** Whether the stage is shut as it stands. */
let shut = false;
/** 1 running forward, -1 sent back. */
let dir = 1;
let frame = 0;
let fallback = 0;
let finish: ((sentBack: boolean) => void) | null = null;

/** Draws the pose; `still` for a frame that stays up, which is worth the screen's full sharpness. */
function paint(still = false) {
  const cv = canvas.value;
  const box = root.value;
  if (!cv || !box) return;
  const w = box.clientWidth;
  const h = box.clientHeight;
  if (!w || !h) return;
  // In motion the cloth is drawn at most one and a half times over, which keeps a frame short.
  const scale = Math.min(window.devicePixelRatio || 1, still ? 2 : 1.5);
  const width = Math.round(w * scale);
  const height = Math.round(h * scale);
  if (cv.width !== width || cv.height !== height) {
    cv.width = width;
    cv.height = height;
  }
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  drawCurtain(ctx, w, h, move, t);
  if (words.value) words.value.style.opacity = String(move === "close" ? span(t, 0.55, 1) : 1 - span(t, 0, 0.34));
}

function halt() {
  cancelAnimationFrame(frame);
  window.clearTimeout(fallback);
}

/** Ends whatever is running where it is headed. */
function settle() {
  halt();
  const done = finish;
  finish = null;
  if (!done) return;
  t = dir > 0 ? 1 : 0;
  shut = move === "close" ? dir > 0 : dir < 0;
  paint(shut);
  done(dir < 0);
}

function run(next: CurtainMove, ms: number): Promise<boolean> {
  settle();
  move = next;
  t = 0;
  dir = 1;
  shut = false;
  return new Promise((resolve) => {
    finish = resolve;
    let last = performance.now();
    const step = (now: number) => {
      t = clamp01(t + (dir * (now - last)) / ms);
      last = now;
      if ((dir > 0 && t >= 1) || (dir < 0 && t <= 0)) return settle();
      paint();
      frame = requestAnimationFrame(step);
    };
    paint();
    frame = requestAnimationFrame(step);
    // A window that draws no frames (hidden) still gets its page turned.
    fallback = window.setTimeout(settle, ms * 2 + 300);
  });
}

/** Shut at once, for the frame the panel opens on. */
function hold() {
  settle();
  move = "close";
  t = 1;
  shut = true;
  paint(true);
  void nextTick(() => paint(true));
}

/** Closes over the page; a curtain already shut (sent back while opening) stays as it is. */
async function cover(ms: number): Promise<void> {
  await nextTick();
  if (shut) {
    paint(true);
    return;
  }
  await run("close", ms);
}

/** Opens; resolves true when rewind() sent it back shut. */
function reveal(ms: number): Promise<boolean> {
  return run("open", ms);
}

function rewind() {
  if (finish && move === "open") dir = -1;
}

/** Gone at once, open and drawn off the stage, whatever was running ended as if opened; one sent back stays as it is. */
function clear() {
  if (finish && dir < 0) return;
  halt();
  const done = finish;
  finish = null;
  move = "open";
  t = 1;
  dir = 1;
  shut = false;
  const cv = canvas.value;
  if (cv) {
    cv.getContext("2d")?.setTransform(1, 0, 0, 1, 0, 0);
    cv.getContext("2d")?.clearRect(0, 0, cv.width, cv.height);
  }
  if (words.value) words.value.style.opacity = "0";
  done?.(false);
}

onBeforeUnmount(() => {
  halt();
  finish = null;
});

defineExpose({ hold, cover, reveal, rewind, clear });
</script>

<template>
  <div ref="root" class="curtain-stage">
    <canvas ref="canvas"></canvas>
    <div ref="words" class="words"><slot /></div>
  </div>
</template>

<style scoped>
.curtain-stage {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.words {
  position: absolute;
  inset: 0;
  opacity: 0;
}
</style>
