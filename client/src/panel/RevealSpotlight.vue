<script setup lang="ts">
// A hidden card, a skin or a first animated card, lifted off its tile onto a band of its tone.
// The art flies between the tile and the stage, so the board below never loses its place. Once it
// lands it sways, and leans toward the pointer in 3D with glare and a holo sheen on hidden cards.
// Glare and holo are oversized layers that only move, with no blend modes, so a playing video
// stays smooth under them. A holo version (镭射款) is drawn by its shading instead: it swings once
// left and right so the light runs across the foil, and then follows the pointer.
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import beilaArt from "../assets/reveal/circus-beila.webp";
import beilaScene from "../assets/reveal/circus-beila-scene.webp";
import jiaranArt from "../assets/reveal/circus-jiaran.webp";
import jiaranScene from "../assets/reveal/circus-jiaran-scene.webp";
import nailinArt from "../assets/reveal/circus-nailin.webp";
import nailinScene from "../assets/reveal/circus-nailin-scene.webp";
import { usePageActive } from "../composables/usePageActive";
import { assetUrl } from "../asset";
import { vCardSound } from "../audio/cardSound";
import { cardFrame, cardWord } from "../cards";
import { getCharacter, PET_BASE } from "../characters";
import HoloArt from "../holo/HoloArt.vue";
import { FLAT, MAX_TILT, type Tilt } from "../holo/shader";
import { characterColor } from "../manifest";
import { EASE_IN_OUT, EASE_OUT } from "../ui/motion";
import Icon from "../ui/Icon.vue";
import { vReleaseVideo } from "../ui/releaseVideo";
import type { BoardEntry } from "./reveal-board";
import FormOverlay from "./FormOverlay.vue";
import { aftershock, decodeInto, factLines, type FactLine, framesMs, hauntFrames, lockFrames, pickOf, SPOT_BUGS, spotBugAt } from "./haunt";

const props = defineProps<{
  entry: BoardEntry;
  /** Its tile on the board, measured again for each flight so a resize or a scroll cannot strand it. */
  tile: HTMLElement | null;
  calm: boolean;
  /** The card's own sound: as it is, coming up over the stage's song and out as it leaves (`fade`), or none (`off`). */
  sound?: "own" | "fade" | "off";
  /** Haunted by the series' signal (haunt.ts): it breaks up about halfway in, and sometimes again where it rests. */
  haunted?: boolean;
  /** Over the Aulos pool: the band is the stage's dark glass lit by neon, in the title's fire with the glitch's cyan. */
  night?: boolean;
}>();
const emit = defineEmits<{ done: [] }>();

const LEFT = "translateX(-104%)";
const RIGHT = "translateX(104%)";
const IN_MS = 560;
const OUT_MS = 340;
const TILT_DEG = 14;
const SWAY_MS = 6000;
/** How fast the lean catches up: quick behind the pointer, slower back into the sway. */
const FOLLOW_MS = 70;
const SETTLE_MS = 240;
/** The one swing of a holo card once it lands: right, left and back over SWING_MS, MAX_TILT each way. */
const SWING_MS = 2400;
/** A drawn card's own sound plays a little above full volume. */
const DRAWN_GAIN = 1.15;
/** How long a card's own sound takes to come up over the stage's song (`sound` fade), as the song goes (StageFilm.vue). */
const SOUND_IN_MS = 1200;

const pageActive = usePageActive();
const landed = ref(props.calm);
const leaving = ref(false);
const fullReady = ref(false);
const card = computed(() => props.entry.card);
const skin = computed(() => props.entry.item.kind === "character");
const skinChar = computed(() => (skin.value ? getCharacter(props.entry.item.ref) : undefined));
/** A 好戏开场 skin comes on before the key visual: a corner of its scenery, and its member cut from it. */
const POSTERS: Record<string, { art: string; scene: string }> = {
  嘉然好戏开场: { art: jiaranArt, scene: jiaranScene },
  乃琳好戏开场: { art: nailinArt, scene: nailinScene },
  贝拉好戏开场: { art: beilaArt, scene: beilaScene },
};
const poster = computed(() => (skin.value && !props.night ? POSTERS[props.entry.item.ref] : undefined));
const hidden = computed(() => card.value?.tier === "big" || card.value?.tier === "small");
const big = computed(() => props.entry.drop.rarity === "legendary");
/**
 * Over the Aulos stage a skin is the draw's last reward and comes on like a screen switching on: the room cuts to
 * black, the band opens out of a line of light, and the desk scene flies in split into the glitch's cyan and magenta,
 * locking together as it lands, where a scan line runs down the stage and the outer ring burns in cyan.
 */
const finale = computed(() => !!props.night && skin.value && !props.calm);
/** How long the band takes to open before the desk scene leaves its tile. */
const FINALE_DELAY = 300;
/** Short protection frame so rapid clicks or Space presses cannot accidentally skip an entrance climax. */
const guardMs = computed(() => (props.calm ? 160 : finale.value ? 1000 : big.value || skin.value ? 680 : 460));
const canClose = ref(false);
let guardTimer = 0;

/** Hidden and limited cards wear their tier's frame, the same one their tile and the pool's hand show. */
const frameTier = computed(() => cardFrame(card.value));
/** The holo version's shading, when that is what came. */
const foil = computed(() => (props.entry.holo ? card.value?.holo : undefined));
/** The lean handed to the shading, written every frame with the hero's. */
const foilTilt = shallowRef<Tilt>(FLAT);
const leanDeg = computed(() => (foil.value ? MAX_TILT * 2 : TILT_DEG));
const word = computed(() => {
  if (skin.value) return "SKIN";
  if (foil.value) return "HOLO";
  return card.value ? cardWord(card.value) : "NEW";
});
/** A card whose sound fades out as it leaves plays on through its way out. */
const playing = computed(() => !!card.value?.video && landed.value && (!leaving.value || props.sound === "fade") && pageActive.value);
const cardSound = computed(() => (props.sound === "fade"
  ? { gain: DRAWN_GAIN, fadeIn: SOUND_IN_MS, out: leaving.value ? OUT_MS : 0 }
  : DRAWN_GAIN));

// A two-form skin shows what it does: once it has landed it changes into its second form and back, and the player can
// also toggle or pin either form directly inside the spotlight (including under reducedMotion).
const FORM_FIRST_MS = 900;
const FORM_ON_MS = 3200;
const FORM_OFF_MS = 1600;
const twoForm = computed(() => !!skinChar.value?.form);
const formThumbs = computed(() => (skinChar.value?.form ? [skinChar.value.bgSmall, skinChar.value.form.bgSmall] : null));
const formOn = ref(false);
const pinnedForm = ref<boolean | null>(null);
const formPulse = ref(0);
let formTimer = 0;
function turnForm(on: boolean, after: number) {
  formTimer = window.setTimeout(() => {
    formOn.value = on;
    if (on) formPulse.value += 1;
    turnForm(!on, on ? FORM_ON_MS : FORM_OFF_MS);
  }, after);
}
watch(() => twoForm.value && !props.calm && landed.value && !leaving.value && pageActive.value && pinnedForm.value === null, (autoCycle) => {
  window.clearTimeout(formTimer);
  if (pinnedForm.value === null) formOn.value = false;
  if (autoCycle) turnForm(true, FORM_FIRST_MS);
});
function selectForm(next: boolean) {
  if (!twoForm.value || leaving.value) return;
  window.clearTimeout(formTimer);
  pinnedForm.value = next;
  if (formOn.value !== next) {
    formOn.value = next;
    if (!props.calm) formPulse.value += 1;
  }
}
function stepForm(dir?: number) {
  if (!twoForm.value || leaving.value) return;
  selectForm(dir === undefined ? !formOn.value : dir > 0);
}
onBeforeUnmount(() => {
  window.clearTimeout(formTimer);
  window.clearTimeout(guardTimer);
});

const memberColor = computed(() => characterColor(props.entry.item.characters[0] ?? ""));
const BURST = Array.from({ length: 12 }, (_, n) => ({
  angle: `${n * 30 + (n % 2) * 11}deg`,
  reach: `${170 + (n % 4) * 40}px`,
  size: n % 3 === 0 ? 26 : n % 3 === 1 ? 14 : 20,
}));

const veil = ref<HTMLElement>();
const band = ref<HTMLElement>();
const hero = ref<HTMLElement>();
const tilt = ref<HTMLElement>();

const plate = ref<HTMLElement>();
const frameEl = ref<HTMLElement>();
const pet = ref<HTMLElement>();
const cardEl = ref<HTMLElement>();
const glare = ref<HTMLElement>();
const holo = ref<HTMLElement>();

/** Styles a part of the hero takes on to match its tile; the hero itself takes `transform`. */
type Look = Record<string, string>;
type Part = { el: HTMLElement; tile: Look };

const scalePx = (css: string, f: number) => css.replace(/(-?[\d.]+)px/g, (_, n: string) => `${(parseFloat(n) * f).toFixed(3)}px`);
const NO_SHADOW = "drop-shadow(rgba(0, 0, 0, 0) 0px 0px 0px)";
/** Pads a drop-shadow list to `count`, so two filter lists interpolate instead of flipping. */
function padShadows(filter: string, count: number): string {
  const have = filter === "none" ? 0 : filter.split("drop-shadow(").length - 1;
  return [filter === "none" ? "" : filter, ...Array(Math.max(0, count - have)).fill(NO_SHADOW)].join(" ").trim();
}
function read(el: HTMLElement, keys: string[]): Look {
  const style = getComputedStyle(el) as unknown as Record<string, string>;
  return Object.fromEntries(keys.map((k) => [k, style[k] ?? ""]));
}

/**
 * The hero laid over its tile: one matrix from the hero's resting box onto the tile's face, with
 * the tile's own rotation about its centre, and the styles that make the art look like the tile's.
 * A card matches its tile box for box. A skin's desk scene is placed so its pixels land where the
 * tile's bust draws them, then cut down to the tile's plate.
 */
function onTile(): { transform: string; parts: Part[] } | null {
  const flip = props.tile?.querySelector<HTMLElement>(".flipper");
  const body = props.tile?.querySelector<HTMLElement>(".body");
  const rest = hero.value?.getBoundingClientRect();
  if (!flip || !body || !rest?.width) return null;
  const box = body.getBoundingClientRect();
  const look = getComputedStyle(flip);
  const turn = ((parseFloat(look.rotate) || 0) * Math.PI) / 180;
  const [tx = 0, ty = 0] = look.translate === "none" ? [] : look.translate.split(" ").map(parseFloat);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const w = box.width;
  const h = box.height;

  // Face coordinates of the hero's top-left corner, and face pixels per hero pixel.
  let ox = 0;
  let oy = 0;
  let scale = w / rest.width;
  const parts: Part[] = [];
  const bust = flip.querySelector<SVGSVGElement>(".bust");
  const tilePlate = flip.querySelector<HTMLElement>(".plate");
  if (skin.value && bust && tilePlate && plate.value && frameEl.value && pet.value) {
    // The bust's box on the face: its centre comes out of the rotation unchanged, its size from layout.
    const b = bust.getBoundingClientRect();
    const p = tilePlate.getBoundingClientRect();
    const dx = b.left + b.width / 2 - (p.left + p.width / 2);
    const dy = b.top + b.height / 2 - (p.top + p.height / 2);
    const bs = getComputedStyle(bust);
    const bw = parseFloat(bs.width);
    const bh = parseFloat(bs.height);
    const bx = w / 2 + (cos * dx + sin * dy) - bw / 2;
    const by = h / 2 + (-sin * dx + cos * dy) - bh / 2;
    // PetBust fits its viewBox with xMidYMax meet; one unit of it is one pixel of the desk scene.
    const vb = bust.viewBox.baseVal;
    const unit = Math.min(bw / vb.width, bh / vb.height);
    ox = bx + (bw - vb.width * unit) / 2 - vb.x * unit;
    oy = by + bh - vb.height * unit - vb.y * unit;
    scale = unit / (rest.width / PET_BASE.width);

    const ps = getComputedStyle(tilePlate);
    const radius = scalePx(ps.borderRadius, 1 / scale);
    const left = -ox / scale;
    const top = -oy / scale;
    const pw = w / scale;
    const ph = h / scale;
    Object.assign(plate.value.style, {
      left: `${left}px`, top: `${top}px`, width: `${pw}px`, height: `${ph}px`,
      borderRadius: radius, boxShadow: scalePx(ps.boxShadow, 1 / scale),
    });
    const tileFilter = scalePx(bs.filter, 1 / scale);
    const restCount = getComputedStyle(pet.value).filter.split("drop-shadow(").length - 1;
    parts.push(
      { el: plate.value, tile: { opacity: "1" } },
      { el: frameEl.value, tile: { clipPath: `inset(${top}px ${rest.width - left - pw}px ${rest.height - top - ph}px ${left}px round ${radius})` } },
      { el: pet.value, tile: { filter: padShadows(tileFilter, restCount) } },
    );
  } else if (cardEl.value) {
    const art = getComputedStyle(flip.querySelector(".card-face") ?? flip);
    parts.push({ el: cardEl.value, tile: { borderRadius: scalePx(art.borderRadius, 1 / scale), boxShadow: scalePx(art.boxShadow, 1 / scale) } });
    for (const light of [glare.value, holo.value]) if (light) parts.push({ el: light, tile: { opacity: "0" } });
  }

  // Face position of that corner, turned about the face centre, then onto the screen.
  const fx = ox - w / 2;
  const fy = oy - h / 2;
  const e = box.left + w / 2 + tx + cos * fx - sin * fy - rest.left;
  const f = box.top + h / 2 + ty + sin * fx + cos * fy - rest.top;
  const m = [scale * cos, scale * sin, -scale * sin, scale * cos, e, f].map((n) => +n.toFixed(4));
  return { transform: `matrix(${m.join(", ")})`, parts };
}

/** Flights between the tile and the stage, kept so a close can take over one still under way. */
let flights: Animation[] = [];

/**
 * The lean is eased toward its target every frame, so taking or losing the pointer never jumps:
 * the target is the pointer while it is over the art, a slow sway otherwise, and flat on the way out.
 */
type Pose = { rx: number; ry: number; px: number; py: number };
const REST: Pose = { rx: 0, ry: 0, px: 0.3, py: 0.2 };
const pose: Pose = { ...REST };
let aim: { x: number; y: number } | null = null;
let frame = 0;
let last = 0;
let swayFrom = 0;
/** When the holo swing ends; the pointer takes over after it. */
let swingUntil = 0;
/** On the way out the lean flattens on a fixed clock, so it is level when the hero lands on its tile. */
let leaveAt = 0;
const leaveFrom: Pose = { ...REST };
const FLATTEN_MS = OUT_MS * 0.8;

function target(now: number): Pose {
  if (now < swingUntil) {
    const t = 1 - (swingUntil - now) / SWING_MS;
    // One full sine with an eased start and end, so it leaves and comes back to level smoothly.
    const s = Math.sin(t * 2 * Math.PI) * Math.sin(t * Math.PI);
    return { ...REST, rx: 1.5 * s, ry: MAX_TILT * s };
  }
  if (aim) return { rx: (0.5 - aim.y) * leanDeg.value, ry: (aim.x - 0.5) * leanDeg.value, px: aim.x, py: aim.y };
  const c = Math.cos(((now - swayFrom) / SWAY_MS) * 2 * Math.PI);
  return { ...REST, rx: 2 * c, ry: -5 * c };
}
function step(now: number) {
  const el = tilt.value;
  // Nobody sees a hidden panel: the lean rests there (a holo card's shading with it) and picks up when it is shown.
  if (!el || (!pageActive.value && !leaving.value)) {
    frame = 0;
    last = 0;
    return;
  }
  const dt = Math.min(64, now - (last || now));
  last = now;
  const keys = ["rx", "ry", "px", "py"] as const;
  let flattened = false;
  if (leaving.value) {
    const t = Math.min(1, (now - leaveAt) / FLATTEN_MS);
    const eased = t * t * (3 - 2 * t);
    for (const key of keys) pose[key] = leaveFrom[key] + (REST[key] - leaveFrom[key]) * eased;
    flattened = t >= 1;
  } else {
    const to = target(now);
    const k = now < swingUntil ? 1 : 1 - Math.exp(-dt / (aim ? FOLLOW_MS : SETTLE_MS));
    for (const key of keys) pose[key] += (to[key] - pose[key]) * k;
  }
  el.style.transform = `perspective(1000px) rotateX(${pose.rx.toFixed(2)}deg) rotateY(${pose.ry.toFixed(2)}deg)`;
  el.style.setProperty("--px", pose.px.toFixed(3));
  el.style.setProperty("--py", pose.py.toFixed(3));
  if (foil.value) foilTilt.value = { rx: pose.rx, ry: pose.ry };
  if (flattened) {
    frame = 0;
    last = 0;
    return;
  }
  frame = requestAnimationFrame(step);
}
function startSway() {
  if (props.calm || frame) return;
  const now = performance.now();
  swayFrom = now;
  if (foil.value) {
    swingUntil = now + SWING_MS;
    // The sway picks up from level where the swing leaves off.
    swayFrom = swingUntil - SWAY_MS / 4;
  }
  frame = requestAnimationFrame(step);
}

/** Pointer over the art: lean toward it and move the glare there. */
function lean(e: PointerEvent) {
  const box = hero.value?.getBoundingClientRect();
  if (!box?.width || !landed.value || leaving.value || props.calm) return;
  aim = {
    x: Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)),
    y: Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)),
  };
}
function rest() {
  aim = null;
}
watch(pageActive, (active) => {
  if (active && landed.value && !leaving.value && !props.calm && !frame) frame = requestAnimationFrame(step);
});
onBeforeUnmount(() => cancelAnimationFrame(frame));

let bugTimers: number[] = [];
let bugging: Animation | null = null;
/** A skin's ghosts drawing in on it (`finale`). */
let locking: Animation | null = null;
/** The card breaks up once, one of SPOT_BUGS at random, over its own transforms. */
function bug() {
  if (leaving.value || !tilt.value) return;
  const frames = hauntFrames(pickOf(SPOT_BUGS), 1.6);
  bugging?.cancel();
  bugging = tilt.value.animate(frames, { duration: framesMs(frames) });
}
function stopBugs() {
  bugTimers.forEach((t) => window.clearTimeout(t));
  bugTimers = [];
  bugging?.cancel();
  bugging = null;
  locking?.cancel();
  locking = null;
}
onBeforeUnmount(stopBugs);

/** Over the Aulos stage the facts come through the signal one line after another: what each line shows meanwhile. */
const shown = reactive<Partial<Record<FactLine, string | null>>>({});
let stopDecodes: (() => void)[] = [];
onBeforeUnmount(() => stopDecodes.forEach((stop) => stop()));

const go = ref<HTMLButtonElement>();
onMounted(() => {
  go.value?.focus({ preventScroll: true });
  guardTimer = window.setTimeout(() => {
    canClose.value = true;
  }, guardMs.value);
  if (props.calm) return;
  if (props.night) {
    const e = props.entry;
    const lines = factLines({ kind: e.kind, title: e.title, who: e.who, fresh: e.drop.new, shards: e.drop.shards });
    const from = finale.value ? FINALE_DELAY + 460 : 300;
    stopDecodes = lines.map(([line, text, at]) => decodeInto(text, from + at, (now) => {
      shown[line] = now;
    }));
  }
  if (finale.value) {
    band.value?.animate([
      { transform: "scaleX(0) scaleY(0.012)", filter: "brightness(4)" },
      { transform: "scaleX(1) scaleY(0.012)", filter: "brightness(4)", offset: 0.4 },
      { transform: "scaleX(1) scaleY(1.06)", filter: "brightness(1.5)", offset: 0.78 },
      { transform: "none", filter: "none" },
    ], { duration: 480, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)", fill: "both" });
    veil.value?.animate([{ backgroundColor: "#000" }, { backgroundColor: "#000", offset: 0.45 }, { backgroundColor: "rgb(6 6 7 / 0.78)" }],
      { duration: 1100, easing: "ease-out" });
  } else {
    band.value?.animate([{ transform: LEFT }, { transform: "none" }], { duration: 300, easing: EASE_IN_OUT, fill: "both" });
  }
  const start = onTile();
  const timing: KeyframeAnimationOptions = { duration: IN_MS, easing: EASE_OUT, fill: "both", delay: finale.value ? FINALE_DELAY : 0 };
  // On the desk scene alone, not on the tile's plate fading out behind it.
  if (finale.value) locking = frameEl.value?.animate(lockFrames(), { duration: IN_MS, delay: FINALE_DELAY, fill: "backwards" }) ?? null;
  const flight = hero.value?.animate(
    start
      ? [{ transform: start.transform }, { transform: "translateY(-14px) scale(1.04)", offset: 0.7 }, { transform: "none" }]
      : [{ transform: "scale(.6)", opacity: 0 }, { transform: "none", opacity: 1 }],
    timing,
  );
  flights = [
    ...(flight ? [flight] : []),
    ...(start?.parts ?? []).map(({ el, tile }) => el.animate([tile, read(el, Object.keys(tile))], timing)),
  ];
  void flight?.finished.then(() => {
    landed.value = true;
    startSway();
    const again = props.haunted ? aftershock() : null;
    if (again !== null) bugTimers.push(window.setTimeout(bug, again));
  }, () => {});
  if (props.haunted) bugTimers.push(window.setTimeout(bug, spotBugAt(IN_MS)));
});

function requestClose() {
  if (!canClose.value || leaving.value) return;
  void close();
}

async function close() {
  if (leaving.value) return;
  leaving.value = true;
  stopBugs();
  rest();
  if (props.calm) {
    emit("done");
    return;
  }
  leaveAt = performance.now();
  Object.assign(leaveFrom, pose);
  // Take over from wherever the way in has got to: note the styles on screen, drop the flight so
  // the resting box can be measured, and start from the noted styles in the same frame.
  const el = hero.value;
  const parts = [plate.value, frameEl.value, pet.value, cardEl.value, glare.value, holo.value].filter((p) => !!p);
  const keys = ["transform", "opacity", "clipPath", "filter", "borderRadius", "boxShadow"];
  const now = new Map(parts.map((p) => [p, read(p, keys)] as const));
  const heroNow = el ? read(el, ["transform", "opacity"]) : {};
  for (const f of flights) f.cancel();
  const back = onTile();
  const timing: KeyframeAnimationOptions = { duration: OUT_MS, easing: EASE_IN_OUT, fill: "both" };
  const pick = (from: Look, to: Look) => Object.fromEntries(Object.keys(to).map((k) => [k, from[k]!]));
  const moves = [
    band.value?.animate([{ transform: "none" }, { transform: RIGHT }], timing),
    el?.animate([heroNow, back ? { transform: back.transform, opacity: "1" } : { transform: "scale(.6)", opacity: 0 }], timing),
    ...(back?.parts ?? []).map(({ el: p, tile }) => p.animate([pick(now.get(p) ?? read(p, keys), tile), tile], timing)),
    veil.value?.animate([{ opacity: 1 }, { opacity: 0 }], timing),
  ];
  await Promise.allSettled(moves.map((m) => m?.finished));
  emit("done");
}

defineExpose({ close, requestClose, stepForm });
</script>

<template>
  <div
    class="spot" :class="[entry.tone, { skin, hidden, big, landed, leaving, calm, night, finale, paused: !pageActive }]" :style="entry.toneStyle"
    role="group" :aria-label="`${entry.kind}：${entry.title}`" @click="requestClose"
  >
    <i ref="veil" class="veil" aria-hidden="true"></i>
    <div ref="band" class="band" :class="{ postered: poster }" :style="poster && { '--scene': `url(${poster.scene})` }" aria-hidden="true">
      <template v-if="skin && !night && !poster"><i class="beam beam-l"></i><i class="beam beam-r"></i></template>
      <img v-if="poster" class="stage-art" :src="poster.art" alt="" draggable="false" />
      <i v-if="landed && !calm" class="flash"></i>
    </div>
    <div class="stage">
      <div class="hero-cell" @pointermove="lean" @pointerleave="rest" @click.stop="twoForm && stepForm()">
        <i class="spot-rays" aria-hidden="true"><i></i></i>
        <i v-if="skin" class="skin-podium" aria-hidden="true"></i>
        <i v-if="landed && !calm" class="ring" aria-hidden="true"></i>
        <i v-if="(big || finale) && landed && !calm" class="ring ring-outer" aria-hidden="true"></i>
        <i v-if="formPulse && !leaving && !calm" :key="formPulse" class="ring form-ring" aria-hidden="true"></i>
        <div ref="hero" class="hero">
          <div ref="tilt" class="tilt">
            <template v-if="skin">
              <i ref="plate" class="plate" aria-hidden="true"></i>
              <span ref="frameEl" class="frame" :class="{ shifted: formOn && !leaving && !calm }">
                <img ref="pet" class="pet" :class="{ under: formOn && landed && !leaving }" :src="entry.art" :alt="entry.title" draggable="false" />
                <FormOverlay v-if="twoForm && landed && !leaving" class="pet-form" :name="entry.item.ref" :on="formOn" />
              </span>
            </template>
            <span v-else-if="card" ref="cardEl" class="card" :class="frameTier">
              <i v-if="frameTier" class="metal" aria-hidden="true"></i>
              <img v-if="!foil" class="art" :src="entry.art" :alt="entry.title" draggable="false" />
              <span v-if="foil" class="art holo-wrap" :style="{ backgroundImage: `url(${entry.art})` }">
                <HoloArt :art="assetUrl(card.full)" :mask="assetUrl(foil.mask)" :shine="foil.shine" :tilt="foilTilt" :alt="entry.title" lit />
              </span>
              <img v-else-if="!card.video" class="art full" :class="{ ready: fullReady }" :src="assetUrl(card.full)" alt="" draggable="false" @load="fullReady = true" />
              <video v-if="playing && sound === 'off'" v-release-video class="art" :src="assetUrl(card.video)" :poster="entry.art" autoplay muted loop playsinline></video>
              <video v-else-if="playing" v-card-sound="cardSound" v-release-video class="art" :src="assetUrl(card.video)" :poster="entry.art" loop playsinline></video>
              <i v-if="hidden" ref="holo" class="holo" aria-hidden="true"></i>
              <i ref="glare" class="glare" aria-hidden="true"></i>
              <i class="sheen" aria-hidden="true"></i>
            </span>
          </div>
          <template v-if="landed && !calm">
            <span class="burst" aria-hidden="true">
              <i v-for="(s, n) in BURST" :key="n" :style="{ '--a': s.angle, '--d': s.reach }"><Icon name="spark" :size="s.size" /></i>
            </span>
            <Icon v-for="n in 6" :key="n" name="spark" :size="[26, 14, 20, 12, 22, 16][n - 1]" class="spark" :class="`s${n}`" />
          </template>
        </div>
      </div>
      <div class="facts">
        <b class="word" aria-hidden="true"><i v-for="(c, n) in [...word]" :key="n" :style="{ '--n': n }">{{ c }}</i></b>
        <div class="kind-row">
          <span class="ui-tag dark kind">{{ shown.kind ?? entry.kind }}</span>
          <div v-if="twoForm && formThumbs" class="form-switch" role="group" aria-label="形态" @click.stop>
            <button
              v-for="(thumb, i) in formThumbs" :key="i" type="button"
              class="form-pill" :class="{ on: formOn === !!i }" :aria-pressed="formOn === !!i"
              @click="selectForm(!!i)"
            >
              <span class="form-mini" aria-hidden="true"><img :src="thumb" alt="" draggable="false" /></span>
              <span>{{ i ? "二形态" : "一形态" }}</span>
            </button>
          </div>
        </div>
        <h3>{{ shown.title ?? entry.title }}</h3>
        <p class="who"><i :style="{ background: memberColor }"></i>{{ shown.who ?? entry.who }}</p>
        <p class="own">
          <template v-if="entry.drop.new"><Icon name="spark" :size="17" />{{ shown.own ?? "首次获得" }}</template>
          <template v-else>{{ shown.own ?? "已拥有" }}</template>
          <small v-if="entry.drop.shards">
            <Icon name="shard" :size="14" />{{ shown.swap ?? "自动兑换" }} <b>{{ shown.amount ?? `+${entry.drop.shards}` }}</b> {{ shown.unit ?? "碎片" }}
          </small>
        </p>
      </div>
    </div>
    <i v-if="finale && landed && !leaving" class="sweep" aria-hidden="true"></i>
    <div class="spot-foot" :class="{ ready: canClose }">
      <button ref="go" type="button" class="ui-btn primary large go" :class="{ pulse: canClose && !calm }" @click.stop="requestClose">
        继续<Icon name="forward" :size="16" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.spot {
  position: absolute;
  inset: 0;
  z-index: 6;
  overflow: hidden;
  cursor: pointer;
}
/* The board stays faintly behind, so the card visibly comes from and returns to it. */
.veil {
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--c-50) 90%, transparent);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  animation: veil-in 220ms var(--ease-out) both;
}
.calm .veil {
  animation: none;
}
.band {
  position: absolute;
  left: -4%;
  right: -4%;
  top: 22%;
  height: 56%;
  overflow: hidden;
  background: var(--tone-fill);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 6px rgba(255, 255, 255, 0.58), 0 22px 44px -22px var(--tone-glow);
}
.band::before,
.band::after {
  content: "";
  position: absolute;
  left: 5%;
  right: 5%;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.48) 18%, rgba(255, 255, 255, 0.48) 82%, transparent);
  pointer-events: none;
}
.band::before { top: 9px; }
.band::after { bottom: 9px; }
.big .band {
  box-shadow:
    0 0 0 6px rgba(255, 255, 255, 0.72),
    0 0 36px 4px rgba(var(--gold-rgb), 0.45),
    0 24px 48px -20px var(--tone-glow);
}
.flash {
  position: absolute;
  inset: 0;
  background: #fff;
  --paper: 0;
  color: var(--ground-ink, currentColor);
  animation: flash-out 480ms var(--ease-out) both;
}
.big.landed .stage {
  animation: hit 380ms var(--ease-out) both;
}
.stage {
  position: absolute;
  inset: 0 0 68px;
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
  align-items: center;
}
.hero-cell {
  position: relative;
  display: grid;
  place-items: center;
  height: 100%;
}
/* Slow radial spotlight beams behind the hero, masked cleanly so edges dissolve into the band. */
.spot-rays {
  position: absolute;
  left: 50%;
  top: 50%;
  width: min(82cqh, 520px);
  aspect-ratio: 1;
  translate: -50% -50%;
  border-radius: 50%;
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
  -webkit-mask: radial-gradient(circle, #000 18%, transparent 68%);
  mask: radial-gradient(circle, #000 18%, transparent 68%);
  transition: opacity 420ms var(--ease-out);
}
.landed .spot-rays {
  opacity: 0.42;
}
.big.landed .spot-rays {
  opacity: 0.62;
}
.spot-rays i {
  position: absolute;
  inset: -20%;
  background: repeating-conic-gradient(rgba(255, 255, 255, 0.88) 0 4.5deg, transparent 4.5deg 18deg);
  animation: spot-rays-turn 72s linear infinite;
}
.calm .spot-rays i,
.paused .spot-rays i,
.leaving .spot-rays {
  animation-play-state: paused;
}
.leaving .spot-rays {
  opacity: 0;
  transition-duration: 160ms;
}
/* Soft elliptical floor glow under a skin's desk scene so it stands on a lit stage. */
.skin-podium {
  position: absolute;
  left: 50%;
  top: 66%;
  width: min(44cqw, 460px);
  height: 46px;
  translate: -50% -50%;
  border-radius: 50%;
  background: radial-gradient(ellipse at center, rgba(255, 255, 255, 0.65) 0%, rgba(255, 255, 255, 0.18) 48%, transparent 74%);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-slow) var(--ease-out);
}
.landed:not(.leaving) .skin-podium {
  opacity: 1;
}
/*
 * The circus look: a skin comes on under two warm stage lights hung above the band, either side of its desk scene. They
 * swing in onto it as it lands, then sway a little, crossing and parting; the floor under it takes their warm light.
 * The hero sits in the stage's first column (1.05fr of 2.05fr), about 27% across the band and 67% down it.
 */
.beam {
  display: none;
  position: absolute;
  top: -8%;
  width: 36%;
  height: 96%;
  transform-origin: 50% 0;
  clip-path: polygon(43% 0, 57% 0, 100% 100%, 0 100%);
  background:
    radial-gradient(ellipse 16% 10% at 50% 0, rgb(255 253 248 / 0.95), transparent),
    linear-gradient(180deg, rgb(255 250 240 / 0.9), rgb(255 236 214 / 0.5) 40%, rgb(255 228 200 / 0.18) 80%, rgb(255 224 194 / 0));
  filter: blur(2px);
  opacity: 0;
  pointer-events: none;
}
:root[data-brand="circus"] .beam {
  display: block;
}
/* Hung at 4% and 52% across the band, each crossing the other onto the desk scene. */
.beam-l {
  left: -14%;
  --from: -64deg;
  --to: -38deg;
  --sway: 5deg;
}
.beam-r {
  left: 34%;
  --from: 64deg;
  --to: 38deg;
  --sway: -5deg;
}
/* For a skin the lights stand in for the turning rays. */
:root[data-brand="circus"] .spot.skin:not(.night) .spot-rays {
  display: none;
}
.landed .beam {
  animation:
    beam-in 820ms var(--ease-out) both,
    beam-sway 4.6s ease-in-out 820ms infinite alternate;
}
.calm .beam {
  animation: none;
  opacity: 1;
  rotate: var(--to);
}
.paused .beam {
  animation-play-state: paused;
}
@keyframes beam-in {
  from { opacity: 0; rotate: var(--from); }
  to { opacity: 1; rotate: var(--to); }
}
@keyframes beam-sway {
  from { opacity: 1; rotate: var(--to); }
  to { opacity: 1; rotate: calc(var(--to) + var(--sway)); }
}
:root[data-brand="circus"] .spot:not(.night) .skin-podium {
  width: min(50cqw, 520px);
  height: 58px;
  background: radial-gradient(ellipse at center, rgb(255 248 236 / 0.9) 0%, rgb(255 228 200 / 0.4) 46%, transparent 74%);
}
/*
 * The circus look shows a result on the tent's stage: the band is its velvet under a scalloped valance, edged in rose
 * gold, with a row of marquee bulbs along its foot, and the drawn one's tone glows where the art lands. Words are rose
 * gold and warm ivory. A holo version keeps its own spectrum for its band and word; a big hidden card keeps its gold
 * stage as in every look.
 */
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .veil {
  background: color-mix(in srgb, var(--velvet) 20%, color-mix(in srgb, var(--c-50) 92%, transparent));
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary):not(.tone-holo) .band {
  background:
    radial-gradient(ellipse 40% 92% at 27% 60%, color-mix(in srgb, var(--tone-glow) 80%, transparent), transparent 72%),
    var(--velvet-band);
  box-shadow: 0 0 0 4px var(--rose-gold-edge), 0 22px 44px -18px rgb(60 6 14 / 0.7);
}
:root[data-brand="circus"] .spot.big:not(.night):not(.tone-legendary):not(.tone-holo) .band {
  box-shadow:
    0 0 0 4px var(--rose-gold-edge),
    0 0 38px 8px color-mix(in srgb, var(--tone-glow) 70%, transparent),
    0 24px 48px -20px rgb(60 6 14 / 0.7);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .band::before {
  left: 0;
  right: 0;
  top: 0;
  height: 18px;
  z-index: 1;
  background:
    linear-gradient(var(--rose-gold-edge), var(--rose-gold-edge)) 0 0 / 100% 2px no-repeat,
    radial-gradient(circle at 50% 0, var(--velvet-lit) 0 14.5px, var(--rose-gold-edge) 15px 16.5px, transparent 17px) 0 0 / 48px 100% repeat-x,
    radial-gradient(circle at 50% 0, var(--circus-pink) 0 14.5px, var(--rose-gold-edge) 15px 16.5px, transparent 17px) 24px 0 / 48px 100% repeat-x;
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .band::after {
  left: 0;
  right: 0;
  bottom: 7px;
  height: 10px;
  background: var(--bulbs);
}
/* A 好戏开场 skin's band shows the key visual instead of velvet: the scenery behind the desk, darkened toward the words,
 * and the member fading in at the right. */
.stage-art {
  display: none;
}
:root[data-brand="circus"] .spot.skin:not(.night):not(.tone-legendary) .band.postered {
  background:
    linear-gradient(90deg, rgb(52 3 12 / 0) 36%, rgb(52 3 12 / 0.66) 52%, rgb(42 2 9 / 0.88) 72%),
    var(--scene) center / cover no-repeat,
    #4a0711;
}
:root[data-brand="circus"] .spot:not(.night) .stage-art {
  display: block;
  position: absolute;
  top: 0;
  /* The band runs 4% past each side of the stage. */
  right: 3.7%;
  height: 100%;
  aspect-ratio: 5 / 6;
  object-fit: cover;
  object-position: center top;
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 42%);
  mask-image: linear-gradient(90deg, transparent, #000 42%);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .flash {
  background: #fff3e6;
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .spot-rays i {
  background: repeating-conic-gradient(rgb(255 228 200 / 0.55) 0 4.5deg, transparent 4.5deg 18deg);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .ring {
  box-shadow: 0 0 0 3px var(--rose-gold-ink), 0 0 30px 6px var(--tone-glow), inset 0 0 30px 6px var(--tone-glow);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .ring-outer {
  box-shadow: 0 0 0 2px var(--circus-butter), 0 0 38px 8px color-mix(in srgb, var(--circus-butter) 60%, transparent);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .burst svg,
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .spark {
  fill: #ffe3b0;
  filter: drop-shadow(0 0 4px color-mix(in srgb, var(--circus-butter) 90%, transparent));
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary):not(.tone-holo) .facts {
  color: var(--velvet-ink);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary):not(.tone-holo) .word {
  color: var(--rose-gold-ink);
  text-shadow: 0 3px 0 rgb(48 4 12 / 0.6), 0 0 22px rgb(246 201 174 / 0.45);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary):not(.big):not(.tone-limited):not(.tone-holo) .kind {
  --tag-bg: var(--rose-gold);
  --tag-fg: var(--velvet);
  --paper: 0;
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .form-pill {
  --key-top: var(--velvet-lit);
  --key-bottom: #8a1a26;
  --key-lip: #4e0d16;
  box-shadow: 0 var(--key-lip-h) 0 var(--key-lip), inset 0 1px 0 rgb(255 214 170 / 0.45), 0 4px 10px -4px rgb(40 4 10 / 0.7);
  color: var(--velvet-ink);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .form-pill.on {
  --key-top: #fffcf7;
  --key-bottom: #fbf0e3;
  --key-lip: #e8c6ac;
  box-shadow: 0 0 0 1.5px var(--rose-gold-edge), 0 var(--key-lip-h) 0 var(--key-lip), 0 4px 10px -4px rgb(40 4 10 / 0.7);
  color: var(--velvet);
}
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .form-mini {
  background: rgb(255 243 230 / 0.88);
}
/* A skin in flight keeps the plate its tile has (RevealTile.vue). */
:root[data-brand="circus"] .spot:not(.night):not(.tone-legendary) .plate {
  background:
    radial-gradient(ellipse 90% 56% at 50% 100%, color-mix(in srgb, var(--tone-glow) 80%, transparent), transparent 74%),
    linear-gradient(180deg, #8f1d27, #5e0f19);
}
.ring {
  position: absolute;
  left: 50%;
  top: 50%;
  width: min(70cqh, 460px);
  aspect-ratio: 1;
  translate: -50% -50%;
  border-radius: 50%;
  box-shadow: 0 0 0 4px #fff, 0 0 30px 6px var(--tone-glow), inset 0 0 30px 6px var(--tone-glow);
  pointer-events: none;
  animation: ring-out 700ms var(--ease-out) both;
}
.ring-outer {
  width: min(82cqh, 530px);
  box-shadow: 0 0 0 2px var(--gold-soft), 0 0 38px 8px rgba(var(--gold-rgb), 0.72);
  animation: ring-out 880ms var(--ease-out) 90ms both;
}
.form-ring {
  width: min(56cqh, 380px);
  box-shadow:
    0 0 0 3px #fff,
    0 0 26px 5px color-mix(in srgb, var(--holo-lilac) 80%, transparent),
    inset 0 0 22px 4px color-mix(in srgb, var(--holo-pink) 65%, transparent);
  animation: form-ring-out 560ms var(--ease-out) both;
}
.hero {
  position: relative;
  height: min(76cqh, 540px);
  aspect-ratio: 0.7;
  transform-origin: 0 0;
  /* Frames are sized in its width, so the card and its tile draw the same frame at any size. */
  container-type: inline-size;
}
/* Its transform and the light's --px/--py are written every frame by the script. */
.tilt {
  position: absolute;
  inset: 0;
  will-change: transform;
}
.card {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 5px #fff, 0 24px 44px -18px rgba(var(--shadow-rgb), 0.55);
}
.big .card {
  box-shadow:
    0 0 0 5px #fff,
    0 0 32px 4px rgba(var(--gold-rgb), 0.52),
    0 26px 48px -18px rgba(var(--shadow-rgb), 0.6);
}
/* A band of the tier's metal inside the white edge. Same proportions as RevealTile's frame. */
.card.frame-gold,
.card.frame-rose,
.card.frame-pearl {
  border-radius: 5cqw;
  background: var(--frame-fill) var(--frame-at) / var(--frame-size);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
/*
 * The metal's light follows the lean. Like the glare it is an oversized layer that only moves, so
 * the card is not repainted every frame. 220% wide and shifted by 120% x the lean (54.55% of its
 * own size), it lines up with the tile's background-position for the same lean.
 */
.metal {
  position: absolute;
  left: 0;
  top: 0;
  width: 220%;
  height: 220%;
  background: var(--frame-fill);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  translate: calc(var(--px, 0.3) * -54.5455%) calc(var(--py, 0.2) * -54.5455%);
  will-change: translate;
  pointer-events: none;
}
/* Images and videos keep their own size under auto, so the size inside the frame is spelled out. */
.card.frame-gold .art,
.card.frame-rose .art,
.card.frame-pearl .art {
  inset: 1.5cqw;
  width: calc(100% - 3cqw);
  height: calc(100% - 3cqw);
  border-radius: 3.5cqw;
}

.art {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.holo-wrap {
  background: center / cover no-repeat;
}
.full {
  opacity: 0;
  transition: opacity var(--dur-slow);
}
.full.ready {
  opacity: 1;
}
/* Twice the card's size and centred on it; moving it by half its offset puts the light under the pointer. */
.glare,
.holo {
  position: absolute;
  inset: -50%;
  pointer-events: none;
  translate: calc((var(--px, 0.3) - 0.5) * 50%) calc((var(--py, 0.2) - 0.5) * 50%);
  will-change: translate;
}
.glare {
  background: radial-gradient(circle, rgba(255, 255, 255, 0.34), transparent 26%);
}
/* Holo foil on hidden cards: a band of pale hues that slides against the pointer. */
.holo {
  translate: calc((0.5 - var(--px, 0.3)) * 40%) calc((0.5 - var(--py, 0.2)) * 40%);
  background: var(--holo-film);
}
.sheen {
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 38%, rgba(255, 255, 255, 0.6) 50%, transparent 62%) 160% 0 / 260% 100% no-repeat;
}
.landed .sheen {
  animation: hero-sheen 760ms var(--ease-out) both;
}
/* A skin shows the whole desk scene, the way it will sit on the desktop. */
.skin .hero {
  width: min(52cqw, 600px);
  height: auto;
  aspect-ratio: 240 / 135;
}
/* The tile's plate, faded in behind the scene as it is cut down to the tile on the way back. */
.plate {
  position: absolute;
  opacity: 0;
  background: linear-gradient(180deg, var(--surface) 35%, color-mix(in srgb, var(--tone-glow) 34%, var(--surface)));
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
/* Clipped only in flight; the resting inset leaves room for the contour and the hop. */
.frame {
  position: absolute;
  inset: 0;
  clip-path: inset(-50% -50% -50% -50% round 0px);
}
.frame.shifted {
  animation: form-shift 420ms var(--ease-spring);
}
.pet {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  filter: var(--sticker-lg);
  opacity: 1;
  transition: opacity var(--dur-slow) var(--ease-out);
}
.skin.landed:not(.calm) .pet {
  animation: pet-hop 520ms var(--ease-spring) both;
}
/* Smoothly crossfades out as FormOverlay fades in, avoiding any silhouette pop at the end of the transition. */
.pet.under {
  opacity: 0;
}
.pet-form {
  filter: var(--sticker-lg);
}

.burst {
  position: absolute;
  z-index: 3;
  left: 50%;
  top: 50%;
  pointer-events: none;
}
.burst i {
  position: absolute;
  left: 0;
  top: 0;
  rotate: var(--a);
  transform-origin: 0 0;
}
.burst svg {
  position: absolute;
  left: 0;
  top: 0;
  stroke-width: 0;
  fill: #fff;
  filter: drop-shadow(0 0 3px var(--tone-glow));
  animation: burst-fly 860ms var(--ease-out) both;
}
.spark {
  position: absolute;
  z-index: 2;
  stroke-width: 0;
  fill: #fff;
  filter: drop-shadow(0 1px 2px rgba(var(--shadow-rgb), 0.25));
  animation: spark-in 600ms var(--ease-pop) 300ms both, twinkle 2.6s var(--ease-in-out) 1200ms infinite;
}
.s1 { right: -30px; top: 6%; }
.s2 { right: -14px; top: -4%; animation-delay: 380ms, 1400ms; }
.s3 { left: -34px; top: 36%; animation-delay: 440ms, 1600ms; }
.s4 { left: -16px; top: 28%; animation-delay: 500ms, 1800ms; }
.s5 { right: -36px; bottom: 16%; animation-delay: 420ms, 2000ms; }
.s6 { left: -22px; bottom: 6%; animation-delay: 540ms, 1500ms; }

/* Nothing rides back to the tile that the tile does not show. */
.leaving .spark {
  animation: spark-out 160ms var(--ease-in) both;
}
.leaving .burst {
  opacity: 0;
  transition: opacity var(--dur-fast);
}

.facts {
  position: relative;
  min-width: 0;
  padding-right: 36px;
  color: var(--tone-ink);
  animation: facts-in 380ms var(--ease-out) 220ms both;
}
.calm .facts {
  animation: none;
}
.leaving .facts {
  animation: facts-out 140ms var(--ease-in) both;
}
.word {
  display: flex;
  margin-left: -4px;
  font: 800 clamp(48px, 11cqw, 96px)/0.86 var(--font-latin);
  letter-spacing: 0.01em;
  color: #fff;
  text-shadow: 0 2px 0 rgba(var(--shadow-rgb), 0.08);
}
.word i {
  display: block;
  font-style: normal;
  animation: letter-stamp 420ms var(--ease-out) calc(260ms + var(--n) * 50ms) both;
}
.calm .word i {
  animation: none;
}
/* Chinese reads small beside the Latin word, so the facts run a size or two above body text. */
.kind-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 14px 0 0;
}
.kind {
  padding: 0 12px;
  font-size: 17px;
  line-height: 30px;
  border-radius: var(--radius-key-s);
}
/* Legendary hidden cards wear their gold foil tag. */
.big .kind {
  --tag-bg: var(--grad-gold);
  --paper: 0;
  --tag-fg: var(--ink);
  box-shadow: 0 0 0 1.5px #fff;
}
/* Interactive dual-form keycaps so the player can toggle Form 1 / Form 2 right inside the spotlight. */
.form-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.form-pill {
  --key-top: rgba(255, 255, 255, 0.92);
  --paper: 0;
  --key-bottom: var(--key-white-shade);
  --key-lip: var(--c-200);
  --key-lip-h: 2px;
  --key-y: 0px;
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px 0 5px;
  box-sizing: border-box;
  border: 0;
  border-radius: var(--radius-key-s);
  background: linear-gradient(180deg, var(--key-top), var(--key-bottom));
  box-shadow: 0 var(--key-lip-h) 0 var(--key-lip), 0 3px 8px -3px rgba(var(--c-900-rgb), 0.25);
  color: var(--ink-2);
  font: 800 13px/1 var(--font);
  cursor: pointer;
  transform: translateY(var(--key-y));
  transition:
    transform var(--dur-release) var(--ease-spring),
    box-shadow var(--dur-release) var(--ease-spring),
    color var(--dur-fast);
}
.form-pill:hover:not(.on) {
  --key-top: #fff;
  --paper: 0;
  --key-bottom: #fff;
  --key-y: -1px;
  color: var(--ink);
}
.form-pill.on {
  --key-top: color-mix(in srgb, var(--holo-pink) 58%, #fff);
  --paper: 0;
  --key-bottom: color-mix(in srgb, var(--holo-lilac) 64%, #fff);
  --key-lip: var(--pearl-deep);
  --key-y: 1px;
  --key-lip-h: 1px;
  box-shadow: 0 0 0 1.5px #fff, 0 var(--key-lip-h) 0 var(--key-lip), 0 3px 8px -3px rgba(var(--c-900-rgb), 0.28);
  color: var(--night-ink);
}
.form-pill:active {
  --key-y: 2px;
  --key-lip-h: 0px;
  transition-duration: var(--dur-press);
}
.form-mini {
  width: 20px;
  height: 20px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.72);
  --paper: 0;
  overflow: hidden;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.form-mini img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: 50% 100%;
}
/* A limited card's label is the pearl of its frame. */
.tone-limited .kind {
  --tag-bg: var(--grad-pearl);
  --paper: 0;
  --tag-fg: var(--night);
}
/* On the holo band: the band drifts, the label is night plum and the white word takes a darker shadow to read. */
.tone-holo .band {
  background-size: 300% 100%;
  animation: holo-drift 7s ease-in-out infinite alternate;
}
.calm .band {
  animation: none;
}
.tone-holo .kind {
  --tag-bg: var(--night);
  --paper: 0;
  --tag-fg: #fff;
}
.tone-holo .word {
  text-shadow: 0 2px 0 color-mix(in srgb, var(--night) 30%, transparent), 0 0 22px color-mix(in srgb, var(--night) 20%, transparent);
}
h3 {
  margin: 10px 0 8px;
  font: 800 clamp(28px, 4cqw, 40px)/1.2 var(--font);
  text-wrap: balance;
}
/* White paper, so the member's tick reads on any band. */
.who {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  padding: 4px 12px 4px 9px;
  border-radius: var(--radius-key-s);
  background: var(--surface);
  --paper: 1;
  box-shadow: var(--shadow-paper);
  color: var(--ink);
  font-size: 18px;
  font-weight: 800;
}
.who i {
  flex: none;
  width: 4px;
  height: 17px;
}
.own {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin: 16px 0 0;
  font-size: 17px;
  font-weight: 800;
}
.own b {
  font: 800 var(--fs-number)/1 var(--font-latin);
}
.own small {
  display: flex;
  flex-basis: 100%;
  align-items: center;
  gap: 4px;
  font-size: 14px;
  font-weight: 700;
}
.own small b {
  font-size: 17px;
}
.own svg {
  stroke-width: 0;
  fill: currentColor;
}

/* Bottom rhythm cue + continue keycap: steps softly from guard state into ready pulse. */
.spot-foot {
  position: absolute;
  z-index: 2;
  right: 24px;
  bottom: 18px;
  display: flex;
  align-items: center;
  gap: 14px;
  opacity: 0.58;
  transition: opacity var(--dur-base) var(--ease-out);
}
.spot-foot.ready {
  opacity: 1;
}
.leaving .spot-foot {
  opacity: 0;
  transition-duration: 140ms;
}
.go {
  min-width: 132px;
}

/*
 * Over the Aulos pool (`night`): the band is black glass with scanlines and a breath of the tone where the card lands,
 * edged by two neon tubes, the title's fire above and the glitch's cyan below (RevealScene.vue's .solo-band does the
 * same). The rays, rings and sparks burn in fire, a legend's outer ring in cyan; the word is a tube of the title's
 * neon that flickers on once its letters are up; tags, chips and keys are the stage's graphite glass in silver.
 */
.spot.night {
  --neon: -2px 0 rgb(64 236 255 / 0.55), 2px 0 rgb(255 52 196 / 0.55), 0 0 12px rgb(255 150 70 / 0.9), 0 0 30px rgb(255 110 30 / 0.55);
}
.spot.night .band {
  background:
    repeating-linear-gradient(180deg, rgb(255 255 255 / 0.035) 0 1px, transparent 1px 3px),
    radial-gradient(ellipse 52% 120% at 27% 50%, color-mix(in srgb, var(--tone-glow, rgb(255 150 70 / 0.7)) 38%, transparent), transparent 72%),
    linear-gradient(180deg, #18181c, #0b0b0d 55%, #131316);
  background-size: auto;
  box-shadow: 0 0 0 1px rgb(255 150 70 / 0.38), 0 0 28px -6px rgb(255 120 40 / 0.55), 0 22px 44px -22px #000;
  animation: none;
}
.spot.night .band::before,
.spot.night .band::after {
  left: 3%;
  right: 3%;
  height: 2px;
}
.spot.night .band::before {
  background: linear-gradient(90deg, transparent, #ff9646 14%, #ffd2ae 50%, #ff9646 86%, transparent);
  box-shadow: 0 0 10px 1px rgb(255 120 40 / 0.75);
}
.spot.night .band::after {
  background: linear-gradient(90deg, transparent, #40ecff 14%, #c8fbff 50%, #40ecff 86%, transparent);
  box-shadow: 0 0 10px 1px rgb(64 236 255 / 0.6);
}
.spot.night.big .band {
  box-shadow: 0 0 0 1px #ff9646, 0 0 44px 2px rgb(255 120 40 / 0.6), 0 24px 48px -20px #000;
}
.spot.night .flash {
  background: linear-gradient(90deg, rgb(64 236 255 / 0.9), #fff 42%, #ffd2ae 58%, rgb(255 52 196 / 0.9));
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.spot.night .spot-rays i {
  background: repeating-conic-gradient(rgb(255 150 70 / 0.62) 0 4.5deg, transparent 4.5deg 18deg);
}
.spot.night .skin-podium {
  background: radial-gradient(ellipse at center, rgb(255 150 70 / 0.5) 0%, rgb(255 110 30 / 0.14) 48%, transparent 74%);
}
.spot.night .ring {
  box-shadow: 0 0 0 3px #ff9646, 0 0 30px 6px rgb(255 120 40 / 0.6), inset 0 0 30px 6px rgb(255 120 40 / 0.42);
}
.spot.night .ring-outer {
  box-shadow: 0 0 0 2px #40ecff, 0 0 38px 8px rgb(64 236 255 / 0.5);
}
.spot.night .form-ring {
  box-shadow: 0 0 0 3px #ffd2ae, 0 0 26px 5px rgb(255 52 196 / 0.55), inset 0 0 22px 4px rgb(64 236 255 / 0.45);
}
.spot.night .card {
  box-shadow: 0 0 0 4px #141417, 0 0 0 5px rgb(255 150 70 / 0.7), 0 0 24px 2px rgb(255 120 40 / 0.32), 0 24px 44px -18px #000;
}
.spot.night.big .card {
  box-shadow: 0 0 0 4px #141417, 0 0 0 5px #ffd2ae, 0 0 36px 6px rgb(255 120 40 / 0.62), 0 26px 48px -18px #000;
}
.spot.night .burst svg,
.spot.night .spark {
  fill: #ffd2ae;
  filter: drop-shadow(0 0 4px rgb(255 120 40 / 0.9));
}
.spot.night .burst i:nth-child(3n) svg,
.spot.night .spark.s2,
.spot.night .spark.s5 {
  fill: #c8fbff;
  filter: drop-shadow(0 0 4px rgb(64 236 255 / 0.9));
}
.spot.night .facts {
  color: #ececef;
}
.spot.night .word {
  color: #fff6ee;
  text-shadow: var(--neon);
}
.spot.night:not(.calm) .word {
  animation: neon-on 900ms steps(1, end) 900ms both;
}
.spot.night .kind {
  --tag-bg: rgb(255 255 255 / 0.1);
  --tag-fg: #ececef;
  box-shadow: inset 0 0 0 1px rgb(255 150 70 / 0.55);
}
.spot.night.big .kind {
  --tag-bg: linear-gradient(180deg, #ffd2ae, #ff9646);
  --tag-fg: #2a1408;
  box-shadow: 0 0 14px rgb(255 120 40 / 0.6);
}
.spot.night.tone-holo .kind {
  --tag-bg: linear-gradient(90deg, rgb(64 236 255 / 0.22), rgb(255 52 196 / 0.22));
  box-shadow: inset 0 0 0 1px rgb(64 236 255 / 0.6);
}
.spot.night .who {
  background: rgb(255 255 255 / 0.08);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12);
  color: #ececef;
}
.spot.night .own > svg {
  fill: #ff9646;
  filter: drop-shadow(0 0 4px rgb(255 120 40 / 0.8));
}
.spot.night .own small b {
  color: #ffb27a;
}
.spot.night .form-pill {
  --key-top: rgb(255 255 255 / 0.16);
  --key-bottom: rgb(255 255 255 / 0.07);
  --key-lip: rgb(0 0 0 / 0.6);
  box-shadow: 0 var(--key-lip-h) 0 var(--key-lip), 0 3px 8px -3px #000;
  color: #b9b8c0;
}
.spot.night .form-pill:hover:not(.on) {
  --key-top: rgb(255 255 255 / 0.22);
  --key-bottom: rgb(255 255 255 / 0.1);
  color: #fff;
}
.spot.night .form-pill.on {
  --key-top: #ffb27a;
  --key-bottom: #ff9646;
  --key-lip: #a8481a;
  box-shadow: 0 0 0 1.5px rgb(255 210 174 / 0.7), 0 var(--key-lip-h) 0 var(--key-lip), 0 0 14px rgb(255 120 40 / 0.5);
  color: #2a1408;
}
.spot.night .form-mini {
  background: rgb(255 255 255 / 0.12);
}
/* A skin's entrance over the Aulos stage (`finale`): the room cuts straight to black, the stage hits as it lands,
 * the rays burn as a legend's, the word lights a little later and longer, and a scan line runs down the stage. */
.spot.finale .veil {
  animation: none;
}
.spot.finale.landed .stage {
  animation: hit 380ms var(--ease-out) both;
}
.spot.finale.landed .spot-rays {
  opacity: 0.62;
}
.spot.night.finale .word {
  animation-duration: 1200ms;
  animation-delay: 1000ms;
}
.sweep {
  position: absolute;
  inset: 0;
  z-index: 3;
  background: linear-gradient(180deg, transparent 49.5%, rgb(64 236 255 / 0.5) 49.8%, #e6fdff 50%, rgb(64 236 255 / 0.5) 50.2%, transparent 50.5%);
  filter: drop-shadow(0 0 6px rgb(64 236 255 / 0.85));
  opacity: 0;
  pointer-events: none;
  animation: sweep-down 760ms linear 60ms both;
}
/* The continue key is the board's bar's (RevealScene.vue .night .foot). */
.spot.night .spot-foot {
  --c-300: #ff9646;
  --c-500: #ff9646;
  --c-700: #ffb27a;
}
.spot.night .go {
  color: #3a222b;
}

@keyframes sweep-down {
  0% { opacity: 0; transform: translateY(-50%); }
  8%, 90% { opacity: 1; }
  100% { opacity: 0; transform: translateY(50%); }
}
@keyframes neon-on {
  0% { color: #5a4c44; text-shadow: none; }
  10% { color: #fff6ee; text-shadow: var(--neon); }
  18% { color: #5a4c44; text-shadow: none; }
  32% { color: #fff6ee; text-shadow: var(--neon); }
  40% { color: #8a7466; text-shadow: none; }
  48%, 100% { color: #fff6ee; text-shadow: var(--neon); }
}
@keyframes veil-in {
  from { opacity: 0; }
}
@keyframes flash-out {
  from { opacity: 0.9; }
  to { opacity: 0; }
}
@keyframes spot-rays-turn {
  to { rotate: 360deg; }
}
@keyframes hit {
  0% { translate: 0 0; }
  20% { translate: -7px 3px; }
  40% { translate: 6px -3px; }
  60% { translate: -4px 2px; }
  80% { translate: 2px -1px; }
  100% { translate: 0 0; }
}
@keyframes ring-out {
  from { opacity: 1; scale: 0.5; }
  to { opacity: 0; scale: 1.5; }
}
@keyframes form-ring-out {
  from { opacity: 0.9; scale: 0.55; }
  to { opacity: 0; scale: 1.38; }
}
@keyframes form-shift {
  0% { scale: 1; }
  45% { scale: 1.028; }
  100% { scale: 1; }
}
@keyframes hero-sheen {
  from { background-position: 160% 0; }
  to { background-position: -60% 0; }
}
@keyframes pet-hop {
  0% { transform: translateY(0) scale(1, 1); }
  35% { transform: translateY(-14%) scale(0.96, 1.05); }
  65% { transform: translateY(0) scale(1.05, 0.95); }
  100% { transform: none; }
}
@keyframes burst-fly {
  0% { opacity: 0; translate: -50% -50%; scale: 0.2; }
  15% { opacity: 1; }
  100% { opacity: 0; translate: calc(var(--d) - 50%) -50%; scale: 1.1; }
}
@keyframes spark-in {
  from { opacity: 0; transform: scale(0) rotate(-60deg); }
  to { opacity: 1; transform: none; }
}
@keyframes spark-out {
  to { opacity: 0; transform: scale(0.4); }
}
@keyframes twinkle {
  50% { transform: scale(0.7) rotate(20deg); opacity: 0.7; }
}
@keyframes letter-stamp {
  0% { opacity: 0; transform: scale(2.2); }
  55% { opacity: 1; transform: scale(0.92); }
  80% { transform: scale(1.04); }
  100% { opacity: 1; transform: none; }
}
@keyframes facts-out {
  to { opacity: 0; transform: translateX(10px); }
}
@keyframes facts-in {
  from { opacity: 0; transform: translateX(-14px); }
  to { opacity: 1; transform: none; }
}

@container reveal (max-width: 680px) {
  .stage { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .hero { height: min(62cqh, 420px); }
  .facts { padding-right: 18px; }
  .spark.s3, .spark.s4 { display: none; }
}
@container reveal (max-height: 520px) {
  .band { top: 18%; height: 64%; }
  .hero { height: 70cqh; }
  h3 { margin: 6px 0; }
  .own { margin-top: 8px; }
}
</style>
