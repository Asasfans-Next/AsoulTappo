<script setup lang="ts">
// A series' stage clip (characters.ts `stage`), one player from the film to the stage so the song never breaks: as the
// pool opens (after the takeover, `warn`, the panel first goes dark under an intruder's warning for WARN_MS: a red
// alarm, alerts piling up, the lot torn away), the film is up over the whole panel, the picture breaking up as if the
// signal were taken over (filmGlitch.ts); a press or a key (where `skip` lets it) or the film's end at `until` pushes it
// into the stage, across the left of the pool under the sidebar, where it plays on cut to the stage's shape, over and
// over from the end of the intro: the window stays in the clip's middle, or with `follow` the camera (stageCamera.ts)
// moves it after the members. It lies on the page's ground with the poster spread (BannerStage.vue); `art` is the
// stage's box and `ground` the whole panel's, both from the spread's top left. On the stage a new box is eased into (a
// draw's reveal spreads it over the panel), and under a reveal's spotlight (stageHush) it plays on, silent at once or
// faded out under a legend's own sound. The player gets the clip from videoSource.ts: where the clip is read whole
// first, the film holds its black (or the warning) until it is there.
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { playCardVideo } from "../audio/cardSound";
import { hushRadioFor } from "../radio/hush";
import { settings } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import { releaseVideoElement } from "../ui/releaseVideo";
import { stageHush } from "../stores/ui";
import aulosMark from "../assets/brand/aulos-logo.svg?url";
import { cropPlace, easeInOut, fitPlace, mixPlace, mixRect, type Place, type Rect, type StageCamera } from "./stageCamera";
import { burstAt, CLIP_BURSTS, ENTRY_BURSTS, FilmGlitch, PUSH_BURST } from "./filmGlitch";
import { holdStageSource } from "../videoSource";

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
  /** The film is held on its first frame under the intruder's warning before it comes up (the takeover's, once). */
  warn?: boolean;
}>();
const emit = defineEmits<{
  /** The film starts pushing into the stage, and once it is there. */
  land: [];
  landed: [];
  /** The film has played to its end. */
  seen: [];
  /** The clip would not play. */
  broken: [];
  /** Where the clip is, in seconds, as it plays (a few times a second). */
  clock: [seconds: number];
}>();

/** How long the intruder's warning holds the dark panel before the film comes up. */
const WARN_MS = 3000;
/** The alerts that pile up over the warning: where (percent of the panel) and when (ms into it). */
const ALERTS = [
  { x: 9, y: 16, at: 520 }, { x: 71, y: 12, at: 760 }, { x: 14, y: 66, at: 980 }, { x: 76, y: 62, at: 1180 },
  { x: 40, y: 8, at: 1380 }, { x: 4, y: 41, at: 1540 }, { x: 82, y: 37, at: 1680 }, { x: 47, y: 76, at: 1820 },
  { x: 25, y: 28, at: 1950 }, { x: 62, y: 33, at: 2060 },
];
/** How long the push from the whole panel into the stage takes. */
const PUSH_MS = 1100;
/** A film that has not started after this long is given up. */
const STALL_MS = 4000;
/** A clip read whole (videoSource.ts) that has not come after this long is given up. */
const SOURCE_MS = 10000;
/** On the stage the clip fades out across its box's right: from this part of its width to its edge. */
const FADE_FROM = 0.72;
/** How long the stage takes to ease into a new box. */
const RESHAPE_MS = 700;

const phase = ref<"film" | "push" | "stage">(props.film ? "film" : "stage");
/** The film is held on its first frame under the intruder's warning. */
const warning = ref(false);
const skippable = ref(false);
const video = ref<HTMLVideoElement>();
const reel = ref<HTMLElement>();
const clip = ref<HTMLElement>();
const fade = ref<HTMLElement>();
const dark = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();
/** The clip is ready at once or once the file has been read whole. */
const { url: holding, release } = holdStageSource(props.src);
const source = ref(typeof holding === "string" ? holding : undefined);
let sourcing: Promise<unknown> = Promise.resolve();
/** The film waits for the clip to roll. */
let rollWaiting = false;
/** The clip read whole failed or did not come in SOURCE_MS: the player is given up. */
let sourceLost = false;
let sourceTimer = 0;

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
  // The film reaching its end lands it from here, and landing kicks the loop: one frame asked for is enough. On the
  // stage the window moves only while it follows a member or frames the intro, or while its box eases; otherwise the
  // loop rests until a play, a new box, a film or the camera wakes it.
  const moving = !v.paused && (cam.x.length > 0 || v.currentTime < cam.intro.end);
  if (phase.value !== "stage" || artFrom || moving) kick();
}
function kick() {
  if (!frame) frame = requestAnimationFrame(tick);
}

/** How long the stage takes to fade out under a card's own sound (stageHush `fade`), and back. */
const HUSH_FADE_MS = 1200;
/** The stage's sound as a part of the volume setting: faded down under a legend's spotlight. */
let level = 1;
let fadeFrame = 0;
function applyLevel() {
  const v = video.value;
  if (v) v.volume = Math.max(0, Math.min(1, settings.volume * level));
}
/** Turns the stage's sound to `to` of the volume setting over HUSH_FADE_MS, playing on all the while. */
function fadeLevel(to: number) {
  cancelAnimationFrame(fadeFrame);
  const from = level, start = performance.now();
  const step = (now: number) => {
    const p = Math.min(1, (now - start) / HUSH_FADE_MS);
    level = from + (to - from) * p;
    applyLevel();
    fadeFrame = p < 1 ? requestAnimationFrame(step) : 0;
  };
  fadeFrame = requestAnimationFrame(step);
}

/** Plays with its sound as the cards' videos do, or silent where the stage is muted or cut short. */
function play(v: HTMLVideoElement) {
  if (!settings.stageMuted && stageHush.value !== "cut") {
    playCardVideo(v);
    applyLevel();
    return;
  }
  v.muted = true;
  // Its sound turned on later (the stage unmuted) quiets the radio then.
  hushRadioFor(v);
  void v.play().catch(() => {});
}
watch(() => [settings.stageMuted, stageHush.value] as const, ([muted, hush], [, was]) => {
  const v = video.value;
  if (!v) return;
  if (hush === "fade") fadeLevel(0);
  else if (was === "fade") fadeLevel(1);
  else {
    cancelAnimationFrame(fadeFrame);
    level = 1;
  }
  applyLevel();
  v.muted = muted || hush === "cut" || !settings.cardAudio;
});

function later(ms: number, fn: () => void) {
  timers.push(window.setTimeout(fn, ms));
}
function clearTimers() {
  for (const t of timers) window.clearTimeout(t);
  timers = [];
}
/** Before the gate opens: Escape meant for the film does not close the panel under it. */
function holdEscape(e: KeyboardEvent) {
  if (e.key === "Escape" && props.on) e.stopImmediatePropagation();
}
function listen(on: boolean) {
  window.removeEventListener("keydown", holdEscape, true);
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
function onTime() {
  const v = video.value;
  if (!v) return;
  reachEnd();
  emit("clock", v.currentTime);
}

function startFilm() {
  const v = video.value;
  if (!v) return;
  clearTimers();
  listen(false);
  phase.value = "film";
  filmStart = 0;
  pushStart = 0;
  started = false;
  skippable.value = false;
  if (props.skip) openGate();
  else window.addEventListener("keydown", holdEscape, true);
  v.currentTime = 0;
  if (!props.warn) {
    rollFilm();
    return;
  }
  warning.value = true;
  if (!v.paused) v.pause();
  later(WARN_MS, rollFilm);
  kick();
}
/** The warning torn away: the film comes up from its first frame. */
function rollFilm() {
  const v = video.value;
  if (!v || phase.value !== "film") return;
  if (source.value === undefined) {
    if (!rollWaiting && !sourceLost) {
      rollWaiting = true;
      void sourcing.then(() => {
        rollWaiting = false;
        rollFilm();
      });
    }
    return;
  }
  warning.value = false;
  filmStart = performance.now();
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
  if (warning.value) {
    warning.value = false;
    play(v);
  }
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
  warning.value = false;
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
/** The browser pauses a player moved on the page (the poster spread going onto the ground): it plays on, unless it was
 *  stopped on purpose (`on` off, a push included) or is being let go. */
function onPause() {
  const v = video.value;
  if (v && !gone && !v.ended && !warning.value && props.on) play(v);
}

watch(() => props.film, (film) => {
  if (film) startFilm();
  else if (phase.value === "film") cut();
});
watch(() => props.on, (on) => {
  const v = video.value;
  // Before the clip is there, its arrival plays it if it should.
  if (!v || source.value === undefined) return;
  if (!on) v.pause();
  else if (v.paused && !warning.value) {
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
  // The camera tells where the intro ends, which the stage goes round from; it moves the window only with `follow`.
  void props.camera().then((loaded) => {
    cam = props.follow ? loaded : { ...cam, intro: { ...cam.intro, end: loaded.intro.end } };
    const v = video.value;
    if (v && phase.value === "stage" && v.currentTime < cam.intro.end) v.currentTime = cam.intro.end;
    paint(performance.now());
    // A camera that follows moves the window from now on.
    kick();
  }).catch(() => {});
  // The film starts at once (its warning needs no clip) and rolls once the clip is there; the stage waits for it.
  if (typeof holding !== "string") {
    const lose = () => {
      if (gone || sourceLost || source.value !== undefined) return;
      sourceLost = true;
      emit("broken");
    };
    sourceTimer = window.setTimeout(lose, SOURCE_MS);
    sourcing = holding.then(async (url) => {
      window.clearTimeout(sourceTimer);
      if (gone || sourceLost) return;
      source.value = url;
      await nextTick();
      if (!gone && phase.value !== "film") startStage();
    }, () => {
      window.clearTimeout(sourceTimer);
      lose();
    });
  }
  if (props.film) startFilm();
  else if (source.value !== undefined) startStage();
  else paint(performance.now());
});
/** The stage plays on from the end of the intro. */
function startStage() {
  const v = video.value;
  if (!v) return;
  if (v.currentTime < cam.intro.end) v.currentTime = cam.intro.end;
  paint(performance.now());
  if (props.on) play(v);
}
/** Unmounting: its player is let go at once, so the browser frees the clip's decoder (ui/releaseVideo.ts), and so is
 *  its hold on the clip. */
let gone = false;
onBeforeUnmount(() => {
  gone = true;
  clearTimers();
  window.clearTimeout(sourceTimer);
  listen(false);
  cancelAnimationFrame(frame);
  cancelAnimationFrame(fadeFrame);
  frame = 0;
  if (video.value) releaseVideoElement(video.value);
  release();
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
            ref="video" :src="source" preload="auto" playsinline disablepictureinpicture
            @playing="onPlaying" @play="kick" @timeupdate="onTime" @ended="onEnded" @pause="onPause" @error="emit('broken')"
          ></video>
          <canvas ref="canvas" width="960" height="400"></canvas>
        </div>
      </div>
    </div>
    <div class="film-hud" :style="{ left: `${ground.x}px`, top: `${ground.y}px`, width: `${ground.w}px`, height: `${ground.h}px` }">
      <div v-if="phase === 'film' && warning" class="film-warn" :style="{ '--warn-ms': `${WARN_MS}ms` }">
        <div class="warn-screen">
          <i class="warn-glow"></i>
          <i class="warn-tape top"></i>
          <i class="warn-tape bottom"></i>
          <span
            v-for="(a, i) in ALERTS" :key="i" class="warn-alert"
            :style="{ left: `${a.x}%`, top: `${a.y}%`, '--at': `${a.at}ms` }"
          ><svg viewBox="0 0 24 22"><path d="M12 1.6 23 20.4H1z" /><rect x="10.9" y="7.4" width="2.2" height="7.4" /><rect x="10.9" y="16.2" width="2.2" height="2.2" /></svg>警告</span>
          <div class="warn-core">
            <div v-for="layer in ['cy', 'mg', 'main']" :key="layer" class="warn-sign" :class="layer">
              <svg class="warn-mark" viewBox="0 0 120 106">
                <path d="M60 6 114 100H6z" />
                <rect x="54" y="36" width="12" height="38" rx="2" />
                <rect x="54" y="80" width="12" height="12" rx="2" />
              </svg>
              <b>警告</b>
              <span>检测到外部信号入侵</span>
            </div>
          </div>
        </div>
        <i class="warn-snow"></i>
        <i class="warn-roll"></i>
        <i class="warn-scan"></i>
      </div>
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
/* The intruder's warning over the dark panel. Every frame is held 70ms, as the series' jitter (titleJitter.ts), so it
 * steps rather than eases; the last sixth tears it all away into the film's own breaking up. */
.film-warn {
  --alarm: #ff2b3d;
  --alarm-deep: #5c0710;
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: #000;
  animation: warn-out var(--warn-ms) steps(1, end) both;
}
/* It is seen on an old set: the picture a little soft and wavering, snow over it, a lighter band rolling down, the
 * scan lines and the dark rim of the tube on top. The snow and the band move by translate alone. */
.warn-screen {
  position: absolute;
  inset: 0;
  filter: blur(0.7px);
  animation: warn-waver 2300ms steps(1, end) infinite;
}
.warn-snow {
  position: absolute;
  inset: -80px;
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 2.2 -1'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")
    0 0 / 180px 180px;
  opacity: 0.2;
  mix-blend-mode: screen;
  animation: warn-snow 280ms steps(1, end) infinite;
}
.warn-roll {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 24%;
  background: linear-gradient(180deg, transparent, rgb(255 255 255 / 0.06) 45%, rgb(255 255 255 / 0.09) 55%, transparent);
  animation: warn-roll 2600ms linear infinite;
}
.warn-scan {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 75% 70% at 50% 50%, transparent 55%, rgb(0 0 0 / 0.72) 100%),
    repeating-linear-gradient(180deg, rgb(0 0 0 / 0.42) 0 2px, transparent 2px 4px);
}
.warn-glow {
  position: absolute;
  inset: 0;
  box-shadow: inset 0 0 70px 6px rgb(255 43 61 / 0.55), inset 0 0 0 3px rgb(255 43 61 / 0.8);
  animation: warn-blink 560ms steps(1, end) infinite;
}
.warn-tape {
  position: absolute;
  left: -40px;
  right: -40px;
  height: 24px;
  background: repeating-linear-gradient(-45deg, var(--alarm) 0 16px, #0b0b0b 16px 32px);
  box-shadow: 0 0 18px rgb(255 43 61 / 0.45);
  animation: warn-tape 900ms linear infinite;
}
.warn-tape.top {
  top: 26px;
}
.warn-tape.bottom {
  bottom: 26px;
  animation-direction: reverse;
}
.warn-alert {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px 6px 8px;
  border: 1.5px solid var(--alarm);
  border-radius: 4px;
  background: rgb(40 2 6 / 0.88);
  box-shadow: 0 0 14px rgb(255 43 61 / 0.4);
  color: var(--alarm);
  font: 800 14px/1 var(--font);
  letter-spacing: 0.18em;
  opacity: 0;
  animation: warn-pop 280ms steps(1, end) var(--at) forwards, warn-blink 560ms steps(1, end) calc(var(--at) + 280ms) infinite;
}
.warn-alert svg {
  width: 18px;
  height: 17px;
  fill: currentColor;
}
.warn-alert svg rect {
  fill: rgb(40 2 6);
}
.warn-core {
  position: absolute;
  left: 50%;
  top: 50%;
  translate: -50% -50%;
  animation: warn-core var(--warn-ms) steps(1, end) both;
}
.warn-sign {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  color: var(--alarm);
  text-shadow: -1.5px 0 rgb(64 236 255 / 0.45), 1.5px 0 rgb(255 52 196 / 0.45), 0 0 16px rgb(255 43 61 / 0.7);
}
.warn-sign.cy,
.warn-sign.mg {
  position: absolute;
  inset: 0;
  opacity: 0;
  text-shadow: none;
}
.warn-sign.cy {
  color: #40ecff;
  animation: warn-cy var(--warn-ms) steps(1, end) both;
}
.warn-sign.mg {
  color: #ff34c4;
  animation: warn-mg var(--warn-ms) steps(1, end) both;
}
.warn-sign.main {
  position: relative;
  animation: warn-main var(--warn-ms) steps(1, end) both;
}
.warn-mark {
  width: 132px;
  height: 117px;
  fill: currentColor;
  filter: drop-shadow(0 0 18px rgb(255 43 61 / 0.6));
}
.warn-sign.cy .warn-mark,
.warn-sign.mg .warn-mark {
  filter: none;
}
.warn-mark rect {
  fill: #000;
}
.warn-sign b {
  font: 900 56px/1 var(--font);
  letter-spacing: 0.32em;
  margin-right: -0.32em;
}
.warn-sign span {
  font: 800 17px/1 var(--font);
  letter-spacing: 0.2em;
  margin-right: -0.2em;
  color: #fff;
}
.warn-sign.cy span,
.warn-sign.mg span {
  color: inherit;
}
.calm .film-warn,
.calm .warn-screen,
.calm .warn-snow,
.calm .warn-roll,
.calm .warn-glow,
.calm .warn-tape,
.calm .warn-core,
.calm .warn-sign {
  animation: none;
}
.calm .warn-roll {
  display: none;
}
.calm .warn-alert {
  animation: warn-pop 1ms var(--at) forwards;
}
@keyframes warn-waver {
  0% { opacity: 1; translate: 0 0; }
  8% { opacity: 0.84; }
  10% { opacity: 1; }
  24% { translate: 2px 0; }
  26% { translate: 0 0; }
  41% { opacity: 0.9; }
  43% { opacity: 1; }
  58% { translate: -2.5px 0; }
  60% { translate: 0 0; }
  73% { opacity: 0.8; translate: 1px 0; }
  75% { opacity: 1; translate: 0 0; }
}
@keyframes warn-snow {
  0% { translate: 0 0; }
  20% { translate: -47px 31px; }
  40% { translate: 23px -58px; }
  60% { translate: -64px -12px; }
  80% { translate: 52px 44px; }
}
@keyframes warn-roll {
  from { translate: 0 -100%; }
  to { translate: 0 420%; }
}
@keyframes warn-blink {
  0% { opacity: 1; }
  62% { opacity: 0.35; }
}
@keyframes warn-tape {
  to { translate: 45.25px 0; }
}
@keyframes warn-pop {
  0% { opacity: 1; translate: -6px 2px; }
  25% { opacity: 0.4; translate: 5px -1px; }
  50% { opacity: 1; translate: 0 0; }
  100% { opacity: 1; translate: 0 0; }
}
/* The sign comes in torn, flickers now and then, and is torn apart at the end. */
@keyframes warn-core {
  0%, 3% { opacity: 0; }
  4% { opacity: 1; scale: 1.08; }
  7%, 100% { opacity: 1; scale: 1; }
}
@keyframes warn-main {
  0%, 4% { translate: -8px 0; clip-path: inset(0 0 55% 0); }
  6% { translate: 6px 0; clip-path: inset(40% 0 0 0); }
  8%, 30% { translate: 0 0; clip-path: inset(0); opacity: 1; }
  31% { translate: 4px 0; opacity: 0.2; }
  33%, 54% { translate: 0 0; opacity: 1; }
  55% { translate: -10px 2px; clip-path: inset(0 0 48% 0); }
  57%, 82% { translate: 0 0; clip-path: inset(0); }
  84% { translate: 14px 0; clip-path: inset(0 0 62% 0); }
  86% { translate: -18px 0; clip-path: inset(38% 0 20% 0); }
  88% { translate: 22px 0; clip-path: inset(66% 0 0 0); }
  90% { translate: -26px 0; clip-path: inset(12% 0 50% 0); }
  92% { translate: 30px 0; clip-path: inset(0 0 72% 0); opacity: 0.6; }
  94%, 100% { translate: 0 0; clip-path: inset(0); opacity: 0; }
}
@keyframes warn-cy {
  0%, 3% { opacity: 0; }
  4% { opacity: 0.9; translate: -9px 0; }
  7%, 30% { opacity: 0; translate: 0 0; }
  31% { opacity: 0.8; translate: -6px 1px; }
  33%, 54% { opacity: 0; translate: 0 0; }
  55% { opacity: 0.9; translate: -12px 0; }
  57%, 82% { opacity: 0; translate: 0 0; }
  84% { opacity: 0.95; translate: -16px 0; }
  88% { opacity: 0.95; translate: -24px 2px; }
  92% { opacity: 0.8; translate: -34px 0; }
  94%, 100% { opacity: 0; translate: 0 0; }
}
@keyframes warn-mg {
  0%, 3% { opacity: 0; }
  4% { opacity: 0.9; translate: 9px 0; }
  7%, 30% { opacity: 0; translate: 0 0; }
  31% { opacity: 0.8; translate: 6px -1px; }
  33%, 54% { opacity: 0; translate: 0 0; }
  55% { opacity: 0.9; translate: 12px 0; }
  57%, 82% { opacity: 0; translate: 0 0; }
  84% { opacity: 0.95; translate: 16px 0; }
  88% { opacity: 0.95; translate: 24px -2px; }
  92% { opacity: 0.8; translate: 34px 0; }
  94%, 100% { opacity: 0; translate: 0 0; }
}
/* At the end the warning flickers from its red to the jitter's cyan, is torn into bands and shut to a line, then gone
 * into the film. The black stays black. */
@keyframes warn-out {
  0%, 85% { filter: none; clip-path: inset(0); translate: 0 0; }
  86% { filter: hue-rotate(195deg); clip-path: inset(0 0 50% 0); translate: 18px 0; }
  88% { filter: none; clip-path: inset(30% 0 0 0); translate: -24px 0; }
  90% { filter: hue-rotate(195deg); clip-path: inset(10% 0 40% 0); translate: 30px 0; }
  92% { filter: none; clip-path: inset(55% 0 5% 0); translate: -36px 0; }
  94% { filter: hue-rotate(195deg); clip-path: inset(0 0 70% 0); translate: 40px 0; }
  96%, 100% { filter: none; clip-path: inset(48% 0 48% 0); translate: 0 0; }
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
