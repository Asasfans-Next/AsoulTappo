<script setup lang="ts">
// A poster on a 2D canvas (poster/paint.ts), fitted into its box at the poster's own proportions. On the page it is the
// board: the pale poster with the pieces held in colour, and the pieces of a pull flying in one after another. In the
// dex it is the whole poster. A frame is drawn when something changes; only flying pieces and the light along the
// signatures run frames of their own, and only while they last.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { activePackBase, assetUrl, markPackCdnFailed } from "../../asset";
import { usePageActive } from "../../composables/usePageActive";
import { getPoster } from "../../posters";
import { buildLayers, drawBoard, drawGleam, drawPiece, loadPosterArt, pieceSprite, type PosterArt, type PosterLayers } from "../../poster/paint";
import { reducedMotion } from "../../stores/theme";
import { boardStage, pityCells, pullKeys, shown, type BoardStage, type Step } from "./shop";

const props = withDefaults(defineProps<{
  posterId: string;
  /** `board`: the page's, with the pieces held; `whole`: the poster put together, as the dex shows it. */
  mode?: "board" | "whole";
}>(), { mode: "board" });

const poster = computed(() => getPoster(props.posterId));
const box = ref<HTMLElement>();
const boardEl = ref<HTMLElement>();
const canvasEl = ref<HTMLCanvasElement>();
const glowEl = ref<HTMLCanvasElement>();
const flashEl = ref<HTMLElement>();
const flyEl = ref<HTMLElement>();
const pageActive = usePageActive();

/** The board's size on the page, in CSS pixels. */
const size = ref({ w: 0, h: 0 });
const art = shallowRef<PosterArt | null>(null);
const layers = shallowRef<PosterLayers | null>(null);
const failed = ref(false);

// ---- size
let sizes: ResizeObserver | null = null;
function fit() {
  const el = box.value, p = poster.value;
  if (!el || !p) return;
  const bw = el.clientWidth, bh = el.clientHeight;
  if (bw < 10 || bh < 10) return;
  const ratio = p.width / p.height;
  const w = Math.min(bw, bh * ratio);
  const next = { w: Math.floor(w), h: Math.floor(w / ratio) };
  if (next.w !== size.value.w || next.h !== size.value.h) size.value = next;
}
onMounted(() => {
  fit();
  if (typeof ResizeObserver !== "undefined" && box.value) {
    sizes = new ResizeObserver(fit);
    sizes.observe(box.value);
  }
});

// ---- pictures
const url = computed(() => (poster.value ? assetUrl(poster.value.image) : ""));
let loads = 0;
watch([poster, url], async ([p, u]) => {
  const mine = ++loads;
  art.value = null;
  layers.value = null;
  failed.value = false;
  if (!p || !u) return;
  try {
    const loaded = await loadPosterArt(p, u);
    if (mine === loads) art.value = loaded;
  } catch {
    if (mine !== loads) return;
    failed.value = true;
    // A pack file the CDN did not deliver sends pack URLs back to the room server: the URL changes and it loads again.
    const base = activePackBase.value;
    if (base && u.startsWith(`${base}/`)) markPackCdnFailed();
  }
}, { immediate: true });

// ---- layers, built again for another size
let frame = 0;
watch([art, size], () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const a = art.value, { w, h } = size.value;
    if (!a || !w || !h) return;
    // Never more pixels than the poster has; the whole poster has twice as many, as the viewer zooms in on it.
    const dpr = Math.min((window.devicePixelRatio || 1) * (props.mode === "whole" ? 2 : 1), a.poster.width / w);
    layers.value = buildLayers(a, Math.round(w * dpr), Math.round(h * dpr), props.mode === "board");
  });
}, { immediate: true });

const ctx = () => canvasEl.value?.getContext("2d") ?? null;
function draw() {
  const l = layers.value, c = canvasEl.value, g = ctx();
  if (!l || !c || !g) return;
  if (c.width !== l.w || c.height !== l.h) {
    c.width = l.w;
    c.height = l.h;
  }
  if (glowEl.value && (glowEl.value.width !== l.w || glowEl.value.height !== l.h)) {
    glowEl.value.width = l.w;
    glowEl.value.height = l.h;
  }
  drawBoard(g, l, props.mode === "board" && shown.id === props.posterId ? shown.held : new Uint8Array(0));
}
watch(layers, draw, { flush: "post" });
// What the server tells changes the board; pieces landing draw themselves.
watch(() => [shown.rev, shown.id], () => { if (!run) draw(); }, { flush: "post" });

// ---- pulls
const STEP_MS = 140;
const FLY_MS = 480;
const BOUNCE_MS = 460;
interface Run { skipped: boolean; flights: Set<Animation>; wakes: Set<() => void> }
let run: Run | null = null;

/** Waits [ms], or less once the run is skipped. */
function wait(r: Run, ms: number): Promise<void> {
  if (r.skipped || ms <= 0) return Promise.resolve();
  return new Promise((done) => {
    const wake = () => {
      clearTimeout(timer);
      r.wakes.delete(wake);
      done();
    };
    const timer = setTimeout(wake, ms);
    r.wakes.add(wake);
  });
}
function animate(r: Run, el: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Promise<void> {
  if (r.skipped) return Promise.resolve();
  const a = el.animate(frames, options);
  r.flights.add(a);
  return a.finished.then(() => {}, () => {}).finally(() => r.flights.delete(a));
}

/** Where a client rectangle is in the flying layer. */
function inFly(rect: DOMRect) {
  const base = flyEl.value!.getBoundingClientRect();
  return { x: rect.left - base.left, y: rect.top - base.top, w: rect.width, h: rect.height };
}

/** A piece flies from the keys to its place; a new one snaps in, a repeat knocks and bounces off into the pity's cells. */
async function fly(r: Run, step: Step, k: number): Promise<HTMLElement | null> {
  const l = layers.value, layer = flyEl.value, board = canvasEl.value;
  if (r.skipped || !l || !layer || !board) return null;
  const sprite = pieceSprite(l, step.piece);
  if (!sprite) return null;
  const rect = board.getBoundingClientRect();
  const s = rect.width / l.w;
  const at = inFly(rect);
  const el = sprite.canvas;
  el.className = "piece";
  const w = sprite.canvas.width * s, h = sprite.canvas.height * s;
  const tx = at.x + sprite.x * s, ty = at.y + sprite.y * s;
  Object.assign(el.style, { left: `${tx}px`, top: `${ty}px`, width: `${w}px`, height: `${h}px` });
  layer.append(el);
  // From the keys, fanned out a little.
  const keys = pullKeys.value?.getBoundingClientRect();
  const from = keys ? inFly(keys) : { x: at.x + at.w / 2, y: at.y + at.h + 80, w: 0, h: 0 };
  const fx = from.x + from.w / 2 - w / 2 + ((k % 5) - 2) * 18 - tx, fy = from.y + from.h / 2 - h / 2 - ty;
  const turn = ((k * 37) % 50) - 25;
  await animate(r, el, [
    { transform: `translate(${fx}px, ${fy}px) rotate(${turn}deg) scale(0.5)`, opacity: 0 },
    { transform: `translate(${fx * 0.35}px, ${fy * 0.35 - 30}px) rotate(${turn * 0.4}deg) scale(1.18)`, opacity: 1, offset: 0.55 },
    { transform: "translate(0, -6px) rotate(0deg) scale(1.08)", opacity: 1, offset: 0.86 },
    { transform: "translate(0, 0) rotate(0deg) scale(1)", opacity: 1 },
  ], { duration: FLY_MS, easing: "cubic-bezier(0.25, 0.7, 0.3, 1)", fill: "forwards" });
  return el;
}

async function bounce(r: Run, el: HTMLElement, k: number): Promise<void> {
  const cells = pityCells.value?.getBoundingClientRect();
  const to = cells ? inFly(cells) : null;
  const left = parseFloat(el.style.left), top = parseFloat(el.style.top);
  const w = parseFloat(el.style.width), h = parseFloat(el.style.height);
  const side = k % 2 ? 1 : -1;
  const dx = to ? to.x + to.w / 2 - left - w / 2 : side * 60, dy = to ? to.y + to.h / 2 - top - h / 2 : 160;
  await animate(r, el, [
    { transform: "translate(0, 0) rotate(0deg) scale(1)", opacity: 1 },
    { transform: `translate(${side * 14}px, -22px) rotate(${side * 14}deg) scale(1.05)`, opacity: 1, offset: 0.25 },
    { transform: `translate(${dx}px, ${dy}px) rotate(${side * 90}deg) scale(0.12)`, opacity: 0.2 },
  ], { duration: BOUNCE_MS, easing: "cubic-bezier(0.4, 0, 0.6, 1)", fill: "forwards" });
}

function bump(r: Run) {
  if (boardEl.value) void animate(r, boardEl.value, [{ transform: "scale(1)" }, { transform: "scale(1.006)" }, { transform: "scale(1)" }], { duration: 220, easing: "ease-out" });
}
function flash(r: Run) {
  if (flashEl.value) void animate(r, flashEl.value, [{ opacity: 0 }, { opacity: 0.6, offset: 0.25 }, { opacity: 0 }], { duration: 560, easing: "ease-out" });
}

/** The light along the signatures; skipped or done, it is gone. Not played under reduced motion. */
function gleam(r: Run | null): Promise<void> {
  const l = layers.value, g = glowEl.value?.getContext("2d");
  if (!l || !g || !l.signs.length || r?.skipped || reducedMotion.value) return Promise.resolve();
  return new Promise((done) => {
    const start = performance.now();
    const tick = (now: number) => {
      const on = !r?.skipped && pageActive.value && drawGleam(g, l, now - start);
      if (on) {
        gleamFrame = requestAnimationFrame(tick);
        return;
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, l.w, l.h);
      gleamFrame = 0;
      stopGleam = null;
      done();
    };
    stopGleam = () => {
      cancelAnimationFrame(gleamFrame);
      g.clearRect(0, 0, l.w, l.h);
      gleamFrame = 0;
      stopGleam = null;
      done();
    };
    gleamFrame = requestAnimationFrame(tick);
  });
}
let gleamFrame = 0;
let stopGleam: (() => void) | null = null;

const stage: BoardStage = {
  async play(steps, land) {
    run?.wakes.forEach((w) => w());
    // Reduced motion: the run starts skipped, so the pieces land at once.
    const r: Run = { skipped: reducedMotion.value, flights: new Set(), wakes: new Set() };
    run = r;
    try {
      let landed = Promise.resolve();
      const all = steps.map((step, k) => {
        const flown = wait(r, k * STEP_MS).then(() => fly(r, step, k));
        landed = Promise.all([flown, landed]).then(async ([el]) => {
          if (step.fresh) {
            const g = ctx(), l = layers.value;
            if (g && l && !r.skipped) drawPiece(g, l, step.piece);
            el?.remove();
            land(step);
            if (!r.skipped) {
              bump(r);
              if (step.quarter) flash(r);
            }
          } else {
            if (el) await bounce(r, el, k);
            el?.remove();
            land(step);
          }
        });
        return landed;
      });
      await Promise.all(all);
      if (steps.at(-1)?.whole && !r.skipped) {
        flash(r);
        // Under the flash the cut goes: the board is drawn whole.
        await wait(r, 140);
        draw();
        await wait(r, 120);
        await gleam(r);
      }
    } finally {
      for (const a of r.flights) a.cancel();
      flyEl.value?.replaceChildren();
      if (run === r) run = null;
      draw();
    }
  },
  skip() {
    const r = run;
    if (!r) return;
    r.skipped = true;
    r.wakes.forEach((w) => w());
    for (const a of [...r.flights]) a.finish();
    stopGleam?.();
  },
};

onMounted(() => { if (props.mode === "board") boardStage.value = stage; });
watch(pageActive, (on) => { if (!on) stage.skip(); });
onBeforeUnmount(() => {
  stage.skip();
  stopGleam?.();
  if (boardStage.value === stage) boardStage.value = null;
  sizes?.disconnect();
  cancelAnimationFrame(frame);
  loads++;
});

/** Plays the light along the signatures once (the dex's poster). */
async function replay(): Promise<void> {
  stopGleam?.();
  await gleam(null);
}
defineExpose({ replay, ready: computed(() => !!layers.value) });
</script>

<template>
  <div ref="box" class="poster-box">
    <div
      ref="boardEl" class="board" :class="[mode, { ready: !!layers }]"
      :style="{ width: `${size.w}px`, height: `${size.h}px` }"
    >
      <img v-if="!layers && poster" class="wait" :src="assetUrl(poster.thumb)" alt="" draggable="false" />
      <canvas ref="canvasEl" class="paint" :aria-label="poster?.name" role="img"></canvas>
      <canvas ref="glowEl" class="glow" aria-hidden="true"></canvas>
      <i ref="flashEl" class="flash" aria-hidden="true"></i>
      <slot />
    </div>
    <Teleport v-if="mode === 'board'" defer to=".panel-overlay">
      <div ref="flyEl" class="poster-fly" style="pointer-events: none" aria-hidden="true"></div>
    </Teleport>
  </div>
</template>

<style scoped>
.poster-box {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.board {
  position: relative;
  flex: none;
  border-radius: var(--radius-m);
  overflow: hidden;
  background: #efebe8;
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}
.board.whole {
  border-radius: 0;
  box-shadow: none;
  background: none;
}
.paint,
.glow,
.wait,
.flash {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.wait {
  object-fit: cover;
  filter: grayscale(1) blur(6px);
  opacity: 0.5;
}
.board.whole .wait {
  filter: none;
  opacity: 1;
}
.glow,
.flash {
  pointer-events: none;
}
.flash {
  background: radial-gradient(ellipse at 50% 50%, rgba(255, 255, 255, 0.95), rgba(255, 244, 222, 0.6) 70%);
  opacity: 0;
}
.poster-fly {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
.poster-fly :deep(.piece) {
  position: absolute;
  filter: drop-shadow(0 6px 8px rgba(40, 20, 30, 0.35));
  will-change: transform, opacity;
}
</style>
