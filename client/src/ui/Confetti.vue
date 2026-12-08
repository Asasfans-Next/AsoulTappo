<script setup lang="ts">
// Two party poppers at the bottom corners of the box it fills, fired each time [run] goes up: paper bits in the
// members' colors and gold fly up across each other to about the top of the box, then flutter down and fade. Nothing of
// it takes the mouse. The paths are worked out up front (linear drag and gravity) and played as keyframes, so they
// cost no script per frame.
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { MEMBER_COLORS } from "../characterMeta";

const props = defineProps<{ run: number }>();

const PER_SIDE = 44;
const DURATION_MS = 3000;
const FRAMES = 30;
/** Drag (1/s) and gravity (px/s² for a box BASE_H high): the bits slow at once and fall at about 200 px/s there. */
const DRAG = 3.5;
const GRAVITY = 700;
/** The box height the speeds below are for: they and gravity grow with the box, so the bits reach as high in any. */
const BASE_H = 400;
const COLORS = [...Object.values(MEMBER_COLORS), ...Object.values(MEMBER_COLORS), "#f6c453", "#f6c453", "#fff3d6"];

interface Bit {
  id: number; x: number; y: number; w: number; h: number; round: boolean; color: string; frames: Keyframe[]; delay: number;
}
interface Flash { id: number; x: number; y: number; flip: boolean; size: number }

const bits = ref<Bit[]>([]);
const flashes = ref<Flash[]>([]);
const box = ref<HTMLElement>();
let seq = 0;
let clearTimer: ReturnType<typeof setTimeout> | undefined;
let running: Animation[] = [];

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]!;

/** Keyframes of one bit shot from its corner with speed [v] (px/s) at [angle] (rad from straight up, + is right). */
function path(v: number, angle: number, k: number): Keyframe[] {
  const vx = v * Math.sin(angle), vy = -v * Math.cos(angle);
  const fall = (GRAVITY * k) / DRAG;
  const spin = rand(-720, 720), turn0 = rand(0, 360);
  const flip = rand(7, 14), flip0 = rand(0, Math.PI * 2);
  const sway = rand(5, 14) * k, swayW = rand(5, 9);
  const out: Keyframe[] = [];
  for (let i = 0; i <= FRAMES; i++) {
    const t = (i / FRAMES) * (DURATION_MS / 1000);
    const e = 1 - Math.exp(-DRAG * t);
    // Sways only once it has slowed and begins to fall.
    const x = (vx / DRAG) * e + sway * Math.sin(swayW * t) * Math.min(1, t / 0.6);
    const y = fall * t + ((vy - fall) / DRAG) * e;
    const fade = t < 2 ? 1 : Math.max(0, 1 - (t - 2) / 1);
    out.push({
      transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${(turn0 + spin * t).toFixed(0)}deg) scaleY(${Math.cos(flip0 + flip * t).toFixed(2)})`,
      opacity: fade,
    });
  }
  return out;
}

function fire() {
  const w = box.value?.clientWidth ?? 0, h = box.value?.clientHeight ?? 0;
  if (!w || !h) return;
  const k = h / BASE_H;
  const size = Math.min(1.5, Math.max(1, k * 0.8));
  const corners = [
    { x: w * 0.03, y: h, side: 1 },
    { x: w * 0.97, y: h, side: -1 },
  ];
  const next: Bit[] = [];
  for (const c of corners) {
    for (let i = 0; i < PER_SIDE; i++) {
      // Most go up and in across the box; a few go straight up.
      const angle = c.side * rand(0.05, 0.8);
      const v = rand(1100, 1700) * k;
      const strip = Math.random() < 0.25, round = !strip && Math.random() < 0.3;
      next.push({
        id: ++seq, x: c.x, y: c.y,
        w: (strip ? 4 : 7) * size, h: (strip ? 15 : round ? 7 : 11) * size,
        round, color: pick(COLORS), frames: path(v, angle, k), delay: rand(0, 120),
      });
    }
  }
  for (const a of running) a.cancel();
  running = [];
  bits.value = next;
  flashes.value = corners.map((c) => ({ id: ++seq, x: c.x, y: c.y, flip: c.side < 0, size: 70 * size }));
  void nextTick(() => {
    const els = box.value?.querySelectorAll<HTMLElement>(".bit") ?? [];
    els.forEach((el, i) => {
      const bit = bits.value[i];
      if (!bit || typeof el.animate !== "function") return;
      running.push(el.animate(bit.frames, { duration: DURATION_MS, delay: bit.delay, easing: "linear", fill: "both" }));
    });
  });
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    bits.value = [];
    flashes.value = [];
    running = [];
  }, DURATION_MS + 300);
}

// Mounted with a burst already due (the panel opened on it): it goes off at once.
onMounted(() => { if (props.run > 0) fire(); });
watch(() => props.run, (n, was) => { if (n > was) fire(); });
onBeforeUnmount(() => {
  clearTimeout(clearTimer);
  for (const a of running) a.cancel();
});
</script>

<template>
  <div ref="box" class="confetti" aria-hidden="true">
    <span
      v-for="f in flashes" :key="f.id" class="flash" :class="{ flip: f.flip }"
      :style="{ left: `${f.x}px`, top: `${f.y}px`, width: `${f.size}px`, height: `${f.size}px` }"
    ></span>
    <i
      v-for="b in bits" :key="b.id" class="bit" :class="{ round: b.round }"
      :style="{ left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px`, background: b.color }"
    ></i>
  </div>
</template>

<style scoped>
.confetti { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.bit {
  position: absolute; translate: -50% -50%; border-radius: 1.5px;
  opacity: 0; will-change: transform, opacity; box-shadow: inset 0 -1px 0 rgb(0 0 0 / 0.12);
}
.bit.round { border-radius: 50%; }
/* The popper's bang: a burst of light at the corner, pointing up and in. */
.flash {
  position: absolute; translate: -50% -70%; border-radius: 50%; rotate: 25deg;
  background: radial-gradient(closest-side, rgb(255 250 232 / 0.95), rgb(246 196 83 / 0.7) 45%, transparent 75%);
  animation: bang 460ms var(--ease-out) both;
}
.flash.flip { rotate: -25deg; }
@keyframes bang {
  0% { opacity: 0; scale: 0.2 0.4; }
  25% { opacity: 1; scale: 1 1.3; }
  100% { opacity: 0; scale: 1.4 1.8; }
}
</style>
