<script setup lang="ts">
// A name plate: the strip across the eyes in a gold frame, with the nickname in white on a dark wash at the left.
// A big hidden card plays its video; a sweep plate (a still picture on coral) glides between its two bands; a series
// plate plays its own video under one fixed crop.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { assetUrl } from "../asset";
import { usePageActive } from "../composables/usePageActive";
import { renderActive } from "../stores/activity";
import { reducedMotion } from "../stores/theme";
import { roomStatus } from "../roomStatus";
import Icon from "../ui/Icon.vue";
import { getPlate, motionArt, plateArt, sweepArt, sweepFrames, panCycle, videoFace, type ArtBox } from "./plates";
import { followVideo } from "./plateVideo";
import { useInView } from "./inView";

const props = withDefaults(
  /** `card` is the plate id: a big hidden card's id or a manifest plate's. */
  defineProps<{
    card: string; nick: string; width: number; height: number; color?: string; still?: boolean; font?: number;
    /** The member's room status, shown before the nickname. */
    status?: string | null;
  }>(),
  { color: undefined, still: false, font: undefined, status: null },
);
const shownStatus = computed(() => roomStatus(props.status));

const FRAME = 2;
const plate = computed(() => getPlate(props.card));
const card = computed(() => (plate.value?.kind === "card" ? plate.value.card : null));
const crop = computed(() => (plate.value?.kind === "card" ? plate.value.crop : null));
const sweep = computed(() => (plate.value?.kind === "sweep" ? plate.value.sweep : null));
const series = computed(() => (plate.value?.kind === "series" ? plate.value : null));
const inner = computed(() => ({ w: props.width - FRAME * 2, h: props.height - FRAME * 2 }));
const sweepBoxes = computed(() => (sweep.value ? sweepArt(sweep.value, inner.value.w, inner.value.h) : null));
/** A series plate's video and its poster sit in the same box for the whole loop. */
const seriesArt = computed(() => (series.value ? motionArt(series.value, inner.value.w, inner.value.h) : null));
const stillArt = computed(() =>
  sweepBoxes.value?.face ?? seriesArt.value ?? (crop.value ? plateArt(crop.value, inner.value.w, inner.value.h) : null));
const artSrc = computed(() =>
  sweep.value?.src ?? (series.value ? assetUrl(series.value.poster) : card.value ? assetUrl(card.value.thumb) : ""));
const videoSrc = computed(() => series.value?.video ?? card.value?.video ?? null);
const pageActive = usePageActive();
const root = ref<HTMLElement>();
/** Watched only on a plate that moves: off screen (a partner past the screen's side) its video is not decoded. */
const inView = useInView(root, () => !props.still && (!!videoSrc.value || !!sweep.value));
// The video and the sweep loop for as long as they are let: they stop with the idle desk and off screen too.
const moving = computed(() => pageActive.value && renderActive.value && !props.still && !reducedMotion.value && inView.value);
const playing = computed(() => !!videoSrc.value && moving.value);

const canvas = ref<HTMLCanvasElement>();
const drawn = ref(false);
let stop: (() => void) | undefined;

watch([playing, plate, canvas, inner], () => {
  stop?.();
  stop = undefined;
  drawn.value = false;
  const cvs = canvas.value, src = videoSrc.value, cr = crop.value, fixed = seriesArt.value;
  const ctx = cvs?.getContext("2d");
  if (!playing.value || !cvs || !ctx || !src || !(cr || fixed)) return;
  const { w, h } = inner.value;
  // Only the narrow video strip needs a backing canvas. The name and frame stay at full resolution.
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  cvs.width = Math.round(w * dpr);
  cvs.height = Math.round(h * dpr);
  const staticArt: ArtBox | null = fixed ?? (cr && !cr.pan ? plateArt(videoFace(cr, 0), w, h) : null);
  stop = followVideo(assetUrl(src), (video) => {
    const art: ArtBox = staticArt ?? plateArt(videoFace(cr!, performance.now()), w, h);
    const k = video.videoWidth / art.width;
    ctx.drawImage(video, -art.left * k, -art.top * k, w * k, h * k, 0, 0, cvs.width, cvs.height);
    drawn.value = true;
  });
}, { immediate: true, flush: "post" });
onBeforeUnmount(() => stop?.());

// A sweep plate moves its picture from the first band to the face and back: the face is where the picture sits,
// the first band an offset from it.
const img = ref<HTMLImageElement>();
let sweeping: Animation | undefined;
watch([moving, sweep, sweepBoxes, img], () => {
  sweeping?.cancel();
  sweeping = undefined;
  const el = img.value, sw = sweep.value, boxes = sweepBoxes.value;
  if (!moving.value || !el?.animate || !sw || !boxes) return;
  const dx = boxes.from.left - boxes.face.left, dy = boxes.from.top - boxes.face.top;
  sweeping = el.animate(
    sweepFrames(sw.rhythm).map(({ offset, p, easing }) =>
      ({ offset, easing, transform: `translate(${dx * (1 - p)}px, ${dy * (1 - p)}px)` })),
    { duration: panCycle(sw.rhythm), iterations: Infinity },
  );
}, { immediate: true, flush: "post" });
onBeforeUnmount(() => sweeping?.cancel());

const px = (n: number) => `${n}px`;
</script>

<template>
  <div
    v-if="plate && stillArt" ref="root" class="plate frame-gold"
    :style="{ width: px(width), height: px(height), '--r': px(Math.round(height * 0.27)) }"
  >
    <div class="win" :class="{ sweep: !!sweep }">
      <img
        ref="img" class="art" :src="artSrc" alt="" draggable="false" decoding="async"
        :style="{ width: px(stillArt.width), height: px(stillArt.height), left: px(stillArt.left), top: px(stillArt.top) }"
      />
      <canvas v-if="playing" ref="canvas" class="art" :class="{ on: drawn }" :style="{ width: px(inner.w), height: px(inner.h) }"></canvas>
      <div
        class="name"
        :style="{ maxWidth: px(inner.w - 8), fontSize: font ? px(font) : undefined }"
      >
        <span v-if="shownStatus" class="status"><Icon :name="shownStatus.icon" :size="Math.round((font ?? 12) * 1.25)" /><span class="label">{{ shownStatus.label }}</span></span>
        <i v-if="color" :style="{ background: color }" aria-hidden="true"></i>
        <span class="nick">{{ nick }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.plate {
  position: relative;
  flex: none;
  margin-top: 1px;
  padding: 2px;
  box-sizing: border-box;
  border-radius: var(--r);
  background: var(--frame-fill);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  background-size: var(--frame-size);
  background-position: var(--frame-at);
  box-shadow: 0 1px 2px rgba(var(--shadow-rgb), 0.2), 0 5px 12px -5px rgba(var(--shadow-rgb), 0.45);
}
.win {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: calc(var(--r) - 2px);
  background: var(--ink);
}
/* A cut-out picture stands on the coral of the sidebar it comes from. */
.win.sweep {
  background: var(--c-500);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.art {
  position: absolute;
  display: block;
  max-width: none;
  pointer-events: none;
  user-select: none;
}
canvas.art {
  left: 0;
  top: 0;
  opacity: 0;
  transition: opacity var(--dur-slow);
}
canvas.art.on {
  opacity: 1;
}
/* The wash grows with the name and fades out to its right, so a short name leaves the face clear. */
.name {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px 0 9px;
  box-sizing: border-box;
  background: linear-gradient(90deg, color-mix(in oklab, var(--ink) 74%, transparent), color-mix(in oklab, var(--ink) 52%, transparent));
  font-family: var(--font);
  font-size: var(--fs-label);
  font-weight: 800;
  color: var(--on-ink);
  text-shadow: 0 1px 2px rgba(var(--shadow-rgb), 0.75), 0 0 6px rgba(var(--shadow-rgb), 0.45);
  white-space: nowrap;
}
.name::after {
  content: "";
  position: absolute;
  left: 100%;
  top: 0;
  bottom: 0;
  width: 20px;
  background: linear-gradient(90deg, color-mix(in oklab, var(--ink) 52%, transparent), transparent);
  pointer-events: none;
}
.name i {
  flex: none;
  width: 4px;
  height: 11px;
  border-radius: 1px;
}
/* The room status, in the nickname's white; the icon gets the text's shadow as a filter. */
.name .status {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.name .status .icon {
  filter: drop-shadow(0 1px 1px rgba(var(--shadow-rgb), 0.75));
}
.name .nick {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* The font's ink sits below the middle of its line box; lifted, the text lines up with the tick and the icon. */
.name .label,
.name .nick {
  position: relative;
  top: -0.03em;
}

:root[data-theme="circus"] .plate {
  background: var(--velvet);
  outline: 1px solid var(--rose-gold-edge);
  outline-offset: -1px;
}
:root[data-theme="circus"] .win.sweep { background: var(--velvet-band); }
:root[data-theme="circus"] .name {
  background: linear-gradient(90deg, color-mix(in srgb, var(--c-900) 88%, transparent), color-mix(in srgb, var(--c-900) 68%, transparent));
  color: var(--surface);
}
:root[data-theme="circus"] .name::after {
  background: linear-gradient(90deg, color-mix(in srgb, var(--c-900) 68%, transparent), transparent);
}
</style>
