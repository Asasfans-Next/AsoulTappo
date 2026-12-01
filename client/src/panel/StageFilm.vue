<script setup lang="ts">
// A series' stage clip (characters.ts `stage`), one player from the film to the stage so the song never breaks: as the
// pool opens, the film is up over the whole panel at once, the picture breaking up as if the signal were taken over
// (filmGlitch.ts); a press or a key (where `skip` lets it) or the film's end at `until` pushes it into the stage, across the
// left of the pool under the sidebar, where it plays on cut to the stage's shape, over and over from the end of the
// intro: the window stays in
// the clip's middle, or with `follow` the camera (stageCamera.ts) moves it after the members. It lies on the page's
// ground with the poster spread (BannerStage.vue); `art` is the stage's box and `ground` the whole panel's, both from
// the spread's top left. On the stage a new box is eased into (a draw's reveal spreads it over the panel), and under a
// reveal's spotlight (stageHush) it plays on silent.
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { playCardVideo } from "../audio/cardSound";
import { settings } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import { stageHush } from "../stores/ui";
import aulosMark from "../assets/brand/aulos-logo.svg?url";
import { cropPlace, easeInOut, fitPlace, mixPlace, mixRect, type Place, type Rect, type StageCamera } from "./stageCamera";
import { burstAt, CLIP_BURSTS, ENTRY_BURSTS, FilmGlitch, PUSH_BURST } from "./filmGlitch";

const props = defineProps<{
  src: string;
  camera: () => Promise<StageCamera>;
  /** The window follows the members along the camera; without it, it stays in the clip's middle. */
  follow?: boolean;
  art: Rect;
  ground: Rect;
  /** The film is up over the whole panel: from false to true it starts again from its first frame. */
  film: boolean;
  /** A press may cut the film short; otherwise it plays to its end. */
  skip: boolean;
  /** Where the film ends on its own and pushes into the stage, in seconds into the clip. */
  until: number;
  /** It may play. */
  on: boolean;
}>();
const emit = defineEmits<{
  /** The film starts pushing into the stage, and once it is there. */
  land: [];
  landed: [];
  /** The film has played to its end. */
  seen: [];
  /** The clip would not play. */
  broken: [];
}>();

/** How long the push from the whole panel into the stage takes. */
const PUSH_MS = 1100;
/** A film that has not started after this long is given up. */
const STALL_MS = 4000;
/** On the stage the clip fades out across its box's right: from this part of its width to its edge. */
const FADE_FROM = 0.72;
/** How long the stage takes to ease into a new box. */
const RESHAPE_MS = 700;

const phase = ref<"film" | "push" | "stage">(props.film ? "film" : "stage");
const skippable = ref(false);
const video = ref<HTMLVideoElement>();
const reel = ref<HTMLElement>();
const clip = ref<HTMLElement>();
const fade = ref<HTMLElement>();
const dark = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();

/** The window in the clip's middle: until stage.json comes, or for good where it does not follow. */
let cam: StageCamera = { fps: 30, width: 1920, height: 800, at: 0.5, intro: { end: 0, x: 960, span: 1920, at: 0.5 }, x: [] };
let glitch: FilmGlitch | null = null;
let filmStart = 0;
let pushStart = 0;
let pushFrom: Place = { x: 0, y: 0, k: 1 };
let pushTo: Place = { x: 0, y: 0, k: 1 };
let started = false;
let frame = 0;
let lastStep = "";
let timers: number[] = [];
/** The box the stage is easing from, and since when. */
let artFrom: Rect | null = null;
let artStart = 0;
/** What was last written to each element's style: written again only when it changes. */
const written = new WeakMap<HTMLElement, Record<string, string>>();
function put(el: HTMLElement, prop: "transform" | "clipPath" | "maskImage" | "webkitMaskImage" | "opacity" | "visibility", value: string) {
  const was = written.get(el) ?? {};
  if (was[prop] === value) return;
  was[prop] = value;
  written.set(el, was);
  el.style[prop] = value;
}

const groundBox = (): Rect => ({ x: 0, y: 0, w: props.ground.w, h: props.ground.h });
/** The stage's box as it is now, easing into a new one. */
function artNow(now = performance.now()): Rect {
  if (!artFrom) return props.art;
  const p = (now - artStart) / RESHAPE_MS;
  if (p >= 1) {
    artFrom = null;
    return props.art;
  }
  return mixRect(artFrom, props.art, easeInOut(Math.max(0, p)));
}
/** The stage's box, from the ground's top left. */
function stageBox(): Rect {
  const a = artNow();
  return { x: a.x - props.ground.x, y: a.y - props.ground.y, w: a.w, h: a.h };
}
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

/** Lays the clip, its cut and its fades for where it is: over the whole panel (p 0), in the stage (p 1), or between. */
function paint(now: number) {
  const v = video.value;
  if (!v || !reel.value || !clip.value || !fade.value || !dark.value) return;
  let place: Place, p: number;
  if (phase.value === "film") {
    place = fitPlace(cam, groundBox());
    p = 0;
  } else if (phase.value === "push") {
    p = easeInOut(Math.min(1, (now - pushStart) / PUSH_MS));
    place = mixPlace(pushFrom, pushTo, p);
  } else {
    place = cropPlace(cam, v.currentTime, stageBox());
    p = 1;
  }
  put(reel.value, "transform", `translate(${place.x}px, ${place.y}px) scale(${place.k})`);
  const a = stageBox(), g = groundBox();
  put(clip.value, "clipPath", `inset(${a.y * p}px ${(g.w - a.x - a.w) * p}px ${(g.h - a.y - a.h) * p}px ${a.x * p}px)`);
  // The stage's fades: out across its right toward the standee, and at its foot.
  const across = `linear-gradient(90deg, #000 ${lerp(g.w + 1, a.x + FADE_FROM * a.w, p)}px, transparent ${lerp(g.w + 2, a.x + a.w, p)}px)`;
  const down = `linear-gradient(180deg, #000 ${lerp(g.h + 1, a.y + 0.8 * a.h, p)}px, transparent ${lerp(g.h + 2, a.y + a.h, p)}px)`;
  put(clip.value, "maskImage", across);
  put(clip.value, "webkitMaskImage", across);
  put(fade.value, "maskImage", down);
  put(fade.value, "webkitMaskImage", down);
  put(dark.value, "opacity", String(1 - Math.min(1, p * 1.3)));
}

const NONE = { amp: 0, step: -1, mark: false };
function glitchFrame(now: number) {
  const v = video.value, c = canvas.value;
  if (!v || !c) return;
  let b = NONE, key = "";
  if (glitch && !reducedMotion.value && phase.value !== "stage") {
    const all = [
      ["e", filmStart ? burstAt(ENTRY_BURSTS, now - filmStart) : NONE],
      ["c", burstAt(CLIP_BURSTS, v.currentTime * 1000)],
      ["p", pushStart ? burstAt([{ at: 0, ...PUSH_BURST }], now - pushStart) : NONE],
    ] as const;
    for (const [k, s] of all) if (s.amp > b.amp) [b, key] = [s, `${k}${s.step}`];
  }
  if (b.amp <= 0) {
    put(c, "visibility", "hidden");
    lastStep = "";
    return;
  }
  if (key === lastStep) return;
  lastStep = key;
  try {
    glitch!.draw(v, b.amp, b.mark);
    put(c, "visibility", "visible");
  } catch {
    // A canvas that cannot be drawn on (a clip it may not read, say): the film plays as it is.
    glitch = null;
    put(c, "visibility", "hidden");
  }
}

function tick(now: number) {
  frame = 0;
  const v = video.value;
  if (!v) return;
  if (phase.value === "push" && now - pushStart >= PUSH_MS) {
    phase.value = "stage";
    pushStart = 0;
    emit("landed");
  }
  reachEnd();
  paint(now);
  glitchFrame(now);
  if (phase.value !== "stage" || !v.paused || artFrom) frame = requestAnimationFrame(tick);
}
function kick() {
  if (!frame) frame = requestAnimationFrame(tick);
}

/** Plays with its sound as the cards' videos do, or silent where the stage is muted or hushed. */
function play(v: HTMLVideoElement) {
  if (!settings.stageMuted && !stageHush.value) return playCardVideo(v);
  v.muted = true;
  void v.play().catch(() => {});
}
watch(() => [settings.stageMuted, stageHush.value], ([muted, hush]) => {
  const v = video.value;
  if (!v) return;
  v.volume = settings.volume;
  v.muted = !!muted || !!hush || !settings.cardAudio;
});

function later(ms: number, fn: () => void) {
  timers.push(window.setTimeout(fn, ms));
}
function clearTimers() {
  for (const t of timers) window.clearTimeout(t);
  timers = [];
}
function listen(on: boolean) {
  if (on) {
    window.addEventListener("pointerdown", land, true);
    window.addEventListener("keydown", onKey, true);
  } else {
    window.removeEventListener("pointerdown", land, true);
    window.removeEventListener("keydown", onKey, true);
  }
}
function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Shift") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  land();
}
function openGate() {
  if (phase.value !== "film" || skippable.value) return;
  skippable.value = true;
  listen(true);
}
/** The film has played to its end: it pushes into the stage. */
function filmDone() {
  if (phase.value !== "film") return;
  emit("seen");
  land();
}
function reachEnd() {
  const v = video.value;
  if (v && phase.value === "film" && v.currentTime >= props.until) filmDone();
}

function startFilm() {
  const v = video.value;
  if (!v) return;
  clearTimers();
  listen(false);
  phase.value = "film";
  filmStart = performance.now();
  pushStart = 0;
  started = false;
  skippable.value = false;
  if (props.skip) openGate();
  v.currentTime = 0;
  play(v);
  later(STALL_MS, () => { if (!started && phase.value === "film") emit("broken"); });
  kick();
}
/** Pushes the film into the stage. */
function land() {
  const v = video.value;
  if (phase.value !== "film" || !v) return;
  clearTimers();
  listen(false);
  skippable.value = false;
  const now = performance.now();
  pushFrom = fitPlace(cam, groundBox());
  pushTo = cropPlace(cam, v.currentTime + PUSH_MS / 1000, stageBox());
  pushStart = now;
  phase.value = "push";
  emit("land");
  kick();
}
/** The film taken away at once (the stage stopped under it): the clip is in the stage already. */
function cut() {
  clearTimers();
  listen(false);
  skippable.value = false;
  phase.value = "stage";
  pushStart = 0;
  paint(performance.now());
  glitchFrame(performance.now());
}

function onPlaying() {
  started = true;
}
/** On the stage it goes round from the end of the intro; the film's end pushes it there. */
function onEnded() {
  const v = video.value;
  if (!v) return;
  v.currentTime = cam.intro.end;
  filmDone();
  if (phase.value !== "stage" || props.on) play(v);
}
/** The browser pauses a player moved on the page (the poster spread going onto the ground): it plays on. */
function onPause() {
  const v = video.value;
  if (v && !v.ended && (phase.value !== "stage" || props.on)) play(v);
}

watch(() => props.film, (film) => {
  if (film) startFilm();
  else if (phase.value === "film") cut();
});
watch(() => props.on, (on) => {
  const v = video.value;
  if (!v) return;
  if (!on) v.pause();
  else if (v.paused) {
    if (v.currentTime < cam.intro.end && phase.value === "stage") v.currentTime = cam.intro.end;
    play(v);
    kick();
  }
});
let groundWas = { w: props.ground.w, h: props.ground.h };
watch(() => props.art, (to, from) => {
  // On the stage it eases into a new box of the same panel from where it is; a resized panel, a film or a push takes it
  // as it comes.
  const same = props.ground.w === groundWas.w && props.ground.h === groundWas.h;
  groundWas = { w: props.ground.w, h: props.ground.h };
  if (same && phase.value === "stage" && !reducedMotion.value && from && (to.w !== from.w || to.h !== from.h)) {
    const now = performance.now();
    artFrom = artFrom ? mixRect(artFrom, from, easeInOut(Math.min(1, (now - artStart) / RESHAPE_MS))) : { ...from };
    artStart = now;
    kick();
  }
  paint(performance.now());
}, { flush: "post" });
watch(() => props.ground, () => paint(performance.now()), { deep: true, flush: "post" });

onMounted(() => {
  const c = canvas.value;
  if (c) glitch = FilmGlitch.create(c, aulosMark);
  if (props.follow) {
    void props.camera().then((loaded) => {
      cam = loaded;
      paint(performance.now());
    }).catch(() => {});
  }
  if (props.film) startFilm();
  else {
    if (video.value) video.value.currentTime = cam.intro.end;
    paint(performance.now());
    if (props.on && video.value) play(video.value);
  }
});
onBeforeUnmount(() => {
  clearTimers();
  listen(false);
  cancelAnimationFrame(frame);
  frame = 0;
});

defineExpose({ phase, skippable, land });
</script>

<template>
  <div class="stage-film" :class="[phase, { calm: reducedMotion }]" aria-hidden="true">
    <i ref="dark" class="film-dark" :style="{ left: `${ground.x}px`, top: `${ground.y}px`, width: `${ground.w}px`, height: `${ground.h}px` }"></i>
    <div ref="clip" class="film-clip" :style="{ left: `${ground.x}px`, top: `${ground.y}px`, width: `${ground.w}px`, height: `${ground.h}px` }">
      <div ref="fade" class="film-fade">
        <div ref="reel" class="film-reel">
          <video
            ref="video" :src="src" preload="auto" playsinline disablepictureinpicture
            @playing="onPlaying" @play="kick" @timeupdate="reachEnd" @ended="onEnded" @pause="onPause" @error="emit('broken')"
          ></video>
          <canvas ref="canvas" width="960" height="400"></canvas>
        </div>
      </div>
    </div>
    <div class="film-hud" :style="{ left: `${ground.x}px`, top: `${ground.y}px`, width: `${ground.w}px`, height: `${ground.h}px` }">
      <Transition name="skip">
        <span v-if="phase === 'film' && skippable" class="film-skip">点击跳过</span>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.stage-film {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.film-dark,
.film-clip,
.film-hud {
  position: absolute;
}
.film-dark {
  background: #000;
}
.film-clip {
  overflow: hidden;
}
.film-fade {
  position: absolute;
  inset: 0;
}
/* The clip at its own size, placed and scaled from its top left (paint()). */
.film-reel {
  position: absolute;
  left: 0;
  top: 0;
  width: 1920px;
  height: 800px;
  transform-origin: 0 0;
}
.film-reel video,
.film-reel canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.film-reel canvas {
  visibility: hidden;
}
.film-skip {
  position: absolute;
  right: 18px;
  bottom: 14px;
  color: rgb(255 255 255 / 0.5);
  font: 700 var(--fs-caption)/1 var(--font);
  letter-spacing: 0.08em;
}
.skip-enter-active {
  transition: opacity 600ms var(--ease-out);
}
.skip-leave-active {
  transition: opacity 160ms var(--ease-in);
}
.skip-enter-from,
.skip-leave-to {
  opacity: 0;
}
</style>
