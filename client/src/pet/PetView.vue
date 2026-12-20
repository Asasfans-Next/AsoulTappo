<script setup lang="ts">
// The layered desk pet (background, keyboard paw, mouse paw, click images) plus the emote bubble and the tap
// combo. A two-form skin lays its second picture over the first and shows it while the player keeps typing; a part of
// the second picture may move there, in frames stepped through over it. A skin marked to (characters.ts) changes form
// with a short digital tear instead of the fade: bands of the two pictures slip sideways over each other between a cyan
// and a magenta copy of its outline, and are gone again within TEAR_MS.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { usePageActive } from "../composables/usePageActive";
import { remoteMotion } from "../net/MotionFrames";
import { getCharacter, headAnchor, PET_BASE } from "../characters";
import { characterColor } from "../manifest";
import EmoteBubble from "./EmoteBubble.vue";
import ComboBubble from "./ComboBubble.vue";
import Icon from "../ui/Icon.vue";
import type { EmoteFrame } from "./EmotePlayer";
import type { ComboFrame } from "./TapCombo";
import { SkinForm } from "./SkinForm";
import { loopGrid, loopImgStyle, useSheetLoop } from "./loopSheet";
import { pawPainter, type PawPose } from "./pawPaint";
import { usePartnerLoops } from "./partnerLoops";
import { formTear, TEAR_MS, type FormTear } from "./formTear";
import { reducedMotion } from "../stores/theme";

/** WebView2: see `.on-windows .bg` below. */
const ON_WINDOWS = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);

const props = withDefaults(
  defineProps<{
    character: string;
    motionId?: string;
    /**
     * The own pet: the input hook's pose (stores/pet.ts), drawn straight onto the layers as it changes, so the paws
     * moving never render this view or its parent. In place of keyDown, formPress, mouseDx/Dy and left/rightDown.
     */
    pose?: Readonly<PawPose & { formPress: number }>;
    /** The backpack mirrors the same mouse paw already moving on the desk. */
    preview?: boolean;
    scale?: number;
    /** Local pet: keyboard layer pressed state (driven by global key hook). */
    keyDown?: boolean;
    /** Press edges on this device, including keys pressed while another key stays held. */
    formPress?: number;
    /** Remote pet: increments on every tap batch -> short keyboard bounce. */
    pulse?: number;
    mouseDx?: number;
    mouseDy?: number;
    leftDown?: boolean;
    rightDown?: boolean;
    smoothMouse?: boolean;
    emote?: EmoteFrame | null;
    combo?: ComboFrame | null;
    /** Icon before the combo's number: a partner's combo counts taps, the own pet's counts shards. */
    comboIcon?: string;
    /** Shards a scratch card or a duel just paid, shown large beside the head. */
    win?: ComboFrame | null;
    /** Increments when the player drank water after a reminder: a cup beside the head for a moment. */
    sip?: number;
    /** How much of the figure shows (settings.petOpacity on the desk); the bubbles beside it stay solid. */
    opacity?: number;
    /** smallest emote picture height in px (keeps remote bubbles readable) */
    minEmote?: number;
    /** largest emote picture height in px, for frames too short for a scaled-up bubble */
    maxEmote?: number;
    /** moves the bubble off the top of the head, px */
    bubbleShift?: { x: number; y: number };
    /** emote bubble grows to the left (pet near the right screen edge) */
    flipBubble?: boolean;
    /** A showcase holds a two-form skin in one of its forms; left out, presses decide (SkinForm.ts). */
    form?: boolean | null;
    /** On the desk: what the second form draws past the picture's right edge takes the mouse (hit.ts). */
    reachHit?: boolean;
  }>(),
  {
    scale: 1, keyDown: false, pulse: 0, sip: 0, mouseDx: 0, mouseDy: 0, leftDown: false, rightDown: false,
    emote: null, combo: null, win: null, minEmote: 44, maxEmote: Infinity, bubbleShift: () => ({ x: 0, y: 0 }), flipBubble: false,
    form: null,
  },
);

const assets = computed(() => getCharacter(props.character));
const active = usePageActive();
const root = ref<HTMLElement>();
const inView = ref(false);
let visibility: IntersectionObserver | undefined;
let stopMotion: (() => void) | undefined;
onMounted(() => {
  visibility = new IntersectionObserver(([entry]) => { inView.value = !!entry?.isIntersecting; });
  if (root.value) visibility.observe(root.value);
});
/** The paws are drawn straight onto the layers (pawPaint.ts), never by a render: another member's pet, the own pet. */
const direct = computed(() => !!props.motionId || !!props.pose);
// Another member's pet is drawn from the room's updates: each update sets where the mouse layer goes and the
// stylesheet glides it there, so nothing renders or runs between updates.
// Subscribed only while it can be seen, which is also what the room is asked to send (net/MotionFrames.ts).
watch([() => props.motionId, () => props.scale, assets, active, inView, root], () => {
  stopMotion?.(); stopMotion = undefined;
  const el = root.value;
  if (!props.motionId || !el || !active.value || !inView.value) return;
  const paint = pawPainter(el, props.scale);
  // The first paint is the pose held when subscribing; the ones after it are the member moving.
  let held = true;
  stopMotion = remoteMotion.subscribe(props.motionId, (pose) => {
    paint(pose, pose.keyDown);
    if (!held) partnerLoops.note();
    held = false;
  });
}, { flush: "post" });
onBeforeUnmount(() => { stopMotion?.(); visibility?.disconnect(); });
const s = computed(() => props.scale);
const u = (v: number) => `${v * s.value}px`;

const pulseDown = ref(false);
let pulseTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(pulseTimer));
watch(
  () => props.pulse,
  () => {
    if (!active.value) return;
    if (props.motionId) { remoteMotion.pulse(props.motionId); return; }
    pulseDown.value = true;
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(() => (pulseDown.value = false), 70);
  },
);
const pressed = computed(() => props.keyDown || pulseDown.value);

// The own pet's pose, painted whenever it changes; bound to the layers again when the pet is drawn anew.
let paintOwn: ((pose: PawPose, pressed: boolean) => void) | null = null;
const ownPressed = () => !!props.pose?.keyDown || pulseDown.value;
const ownPose = computed(() => !props.motionId && (!props.preview || (active.value && inView.value)) ? props.pose : undefined);
watch([ownPose, () => props.scale, assets, root], () => {
  const el = root.value, pose = ownPose.value;
  paintOwn = pose && el && assets.value ? pawPainter(el, props.scale, props.preview) : null;
  if (paintOwn && pose) paintOwn(pose, ownPressed());
}, { flush: "post", immediate: true });
watch(() => (ownPose.value ? [ownPose.value.dx, ownPose.value.dy, ownPose.value.left, ownPose.value.right, ownPressed()] : null), () => {
  if (paintOwn && ownPose.value) paintOwn(ownPose.value, ownPressed());
}, { flush: "post" });

// ---- the second form of a two-form skin: the own pet times its presses, another member's pet its tap batches
const typedForm = ref(false);
const formOn = computed(() => (props.form ?? typedForm.value) && !!assets.value?.form);
let form: SkinForm | undefined;
watch(() => assets.value?.form, (has) => {
  form?.reset();
  form = has ? new SkinForm((on) => (typedForm.value = on)) : undefined;
}, { immediate: true });
onBeforeUnmount(() => form?.reset());
watch(() => props.formPress ?? props.pose?.formPress, (press) => {
  if (press !== undefined) form?.press(Date.now());
});
watch(() => props.pulse, () => {
  if (props.formPress === undefined && !props.pose) form?.press(Date.now());
});
const sized = (p: { bg: string; bgSmall: string; bgMedium: string }) =>
  (s.value <= 1 ? p.bgSmall : s.value <= 2 ? p.bgMedium : p.bg);

// ---- the digital tear of a skin that changes form so (formTear.ts): only on a change of form while it is seen
const glitch = computed(() => !!assets.value?.form?.glitch && !reducedMotion.value);
const tear = ref<FormTear & { run: number } | null>(null);
let tearRun = 0;
let tearTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(tearTimer));
watch([formOn, () => props.character], ([on, name], [was, wasName]) => {
  const a = assets.value;
  const pictures = glitch.value && a?.form ? { first: sized(a), second: sized(a.form) } : null;
  const next = active.value ? formTear({ on, name }, { on: was, name: wasName }, pictures) : null;
  if (!next) return;
  tear.value = { ...next, run: ++tearRun };
  clearTimeout(tearTimer);
  tearTimer = setTimeout(() => (tear.value = null), TEAR_MS);
});
// The frames sit on the second picture, which is drawn at the canvas width from the bottom up.
const loop = computed(() => assets.value?.form?.loop);
const loopGridMode = computed(() => !!loop.value?.cell && loopGrid(loop.value).rows > 1);
const loopSheetStyle = computed(() => loopImgStyle(loop.value));
const loopImg = ref<HTMLImageElement>();
useSheetLoop(loopImg, () => loop.value, () => formOn.value && active.value);
const loopStyle = computed(() => {
  const l = loop.value;
  if (!l) return {};
  const k = (PET_BASE.width * s.value) / l.width;
  return {
    left: `${l.x * k}px`, bottom: `${(l.height - l.y - l.h) * k}px`, width: `${l.w * k}px`, height: `${l.h * k}px`,
    ...(loopGridMode.value ? {} : { "--loop-steps": l.frames, "--loop-dur": `${l.frames * l.ms}ms` }),
  };
});

/**
 * The parts of the loop drawn past the picture's edges (嘉然然龙's open wing on the right, 乃琳法师's star disc and
 * 贝拉炎头队长's flames above), in the loop's own place: on the desk each is a hit target of its own, since the pet's
 * box (`data-hit-inset`) ends at the picture. Above and below take the loop's columns over the picture, the sides the
 * loop's full height.
 */
const reachStyles = computed(() => {
  const l = loop.value;
  if (!l || !props.reachHit) return [];
  const k = (PET_BASE.width * s.value) / l.width;
  const w = PET_BASE.width * s.value, h = PET_BASE.height * s.value;
  // The loop's box in the picture's px; the second picture is drawn at the picture's width from the bottom up.
  const left = l.x * k, right = (l.x + l.w) * k;
  const top = h - (l.height - l.y) * k, bottom = top + l.h * k;
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  const inLeft = Math.max(left, 0), inRight = Math.min(right, w);
  if (top < 0 && inRight > inLeft) boxes.push({ x: inLeft, y: top, w: inRight - inLeft, h: Math.min(bottom, 0) - top });
  if (bottom > h && inRight > inLeft) boxes.push({ x: inLeft, y: Math.max(top, h), w: inRight - inLeft, h: bottom - Math.max(top, h) });
  if (left < 0) boxes.push({ x: left, y: top, w: Math.min(right, 0) - left, h: bottom - top });
  if (right > w) boxes.push({ x: Math.max(left, w), y: top, w: right - Math.max(left, w), h: bottom - top });
  return boxes.map((b) => ({ left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` }));
});

// Another member's loop frames go on while that member taps, moves or changes form, the desk idle or not.
const partnerLoops = usePartnerLoops(root, () => !!props.motionId, () => [props.pulse, formOn.value]);

// ---- the cup after a drink of water
const SIP_MS = 3200;
const sipShown = ref(0);
let sipTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(sipTimer));
watch(() => props.sip, (n) => {
  sipShown.value = n;
  clearTimeout(sipTimer);
  sipTimer = setTimeout(() => (sipShown.value = 0), SIP_MS);
});

const box = computed(() => ({
  width: `${Math.round(PET_BASE.width * s.value)}px`,
  height: `${Math.round(PET_BASE.height * s.value)}px`,
}));
const kbStyle = computed(() => {
  const k = PET_BASE.keyboard;
  const box = { left: u(k.x), top: u(k.y), width: u(k.size), height: u(k.size) };
  // Layers drawn straight onto (`direct`) are moved by the painters above, never by a render.
  return direct.value ? box : { ...box, transform: `translateY(${(pressed.value ? k.pressOffset : 0) * s.value}px)` };
});
const mouseStyle = computed(() => {
  const m = PET_BASE.mouse;
  const box = { left: u(m.x), top: u(m.y), width: u(m.size), height: u(m.size) };
  return direct.value ? box : { ...box, transform: `translate(${props.mouseDx * s.value}px, ${props.mouseDy * s.value}px)` };
});
const clickColor = computed(() => characterColor(assets.value?.name ?? props.character));
const clickMask = (src: string) => ({ maskImage: `url("${src}")`, WebkitMaskImage: `url("${src}")` });
const leftClickStyle = computed(() => (assets.value
  ? { ...mouseStyle.value, ...clickMask(assets.value.leftClick), backgroundColor: clickColor.value }
  : mouseStyle.value));
const rightClickStyle = computed(() => (assets.value
  ? { ...mouseStyle.value, ...clickMask(assets.value.rightClick), backgroundColor: clickColor.value }
  : mouseStyle.value));

const head = computed(() => headAnchor(props.character));

// ---- emote bubble / combo
const emoteSize = computed(() => Math.min(props.maxEmote, Math.max(props.minEmote, 72 * s.value)));
const bubbleAnchor = computed(() => ({
  x: (head.value.x + (props.flipBubble ? -20 : 20)) * s.value + props.bubbleShift.x,
  y: (head.value.y + 16) * s.value + props.bubbleShift.y,
}));
</script>

<template>
  <div ref="root" class="pet" :class="{ 'smooth-mouse': smoothMouse, 'remote-motion': !!motionId, 'direct-pose': direct, 'on-windows': ON_WINDOWS }" :style="box">
    <div v-if="assets" class="art" :style="opacity !== undefined && opacity < 1 ? { opacity } : undefined">
      <div class="still">
        <img class="layer bg" :class="{ under: formOn, cut: glitch }" :src="props.form && assets.withoutCape ? assets.withoutCape : sized(assets)" :style="{ width: box.width }" draggable="false" alt="" />
        <Transition :name="loop?.entrance === 'summon' ? 'loop-summon' : 'loop'">
          <span v-if="loop?.behind && formOn && active" class="layer loop" :style="loopStyle"><img ref="loopImg" :class="{ 'grid-loop': loopGridMode }" :style="loopSheetStyle" :src="loop.src" draggable="false" alt="" /></span>
        </Transition>
        <img v-if="assets.form" class="layer bg form" :class="{ shown: formOn, cut: glitch }" :src="sized(assets.form)" :style="{ width: box.width }" draggable="false" alt="" />
        <Transition :name="loop?.entrance === 'summon' ? 'loop-summon' : 'loop'">
          <span v-if="loop && !loop.behind && formOn && active" class="layer loop" :style="loopStyle"><img ref="loopImg" :class="{ 'grid-loop': loopGridMode }" :style="loopSheetStyle" :src="loop.src" draggable="false" alt="" /></span>
        </Transition>
        <span v-if="tear" :key="tear.run" class="tear" :style="{ '--tear-ms': `${TEAR_MS}ms` }" aria-hidden="true">
          <i class="ghost cyan" :style="{ maskImage: `url(&quot;${tear.to}&quot;)`, WebkitMaskImage: `url(&quot;${tear.to}&quot;)` }"></i>
          <i class="ghost magenta" :style="{ maskImage: `url(&quot;${tear.to}&quot;)`, WebkitMaskImage: `url(&quot;${tear.to}&quot;)` }"></i>
          <img v-for="(band, i) in tear.bands" :key="i" class="band" :src="i % 2 ? tear.from : tear.to" :style="band" draggable="false" alt="" />
        </span>
      </div>
      <img class="layer kb" :class="direct ? undefined : { down: pressed }" :src="assets.keyboard" :style="kbStyle" draggable="false" alt="" />
      <img class="layer mouse" :src="assets.mouse" :style="mouseStyle" draggable="false" alt="" />
      <span v-if="direct || leftDown" class="layer mouse click" :class="{ 'click-left': direct }" :style="leftClickStyle" />
      <span v-if="direct || rightDown" class="layer mouse click" :class="{ 'click-right': direct }" :style="rightClickStyle" />
    </div>
    <div v-else class="missing">?</div>
    <template v-if="formOn && active">
      <span v-for="(at, i) in reachStyles" :key="i" class="reach" data-hit :style="at"></span>
    </template>

    <ComboBubble :frame="combo" :icon="comboIcon" :x="(PET_BASE.keyboard.x + 12) * s" :y="(PET_BASE.keyboard.y - 6) * s" :size="Math.max(14, 18 * s)" />
    <ComboBubble
      :frame="win" :icon="win?.icon ?? 'shard'" :x="(head.x + (flipBubble ? 34 : -34)) * s" :y="(head.y + 8) * s" :size="Math.max(20, 26 * s)"
    />
    <EmoteBubble :frame="emote" :anchor="bubbleAnchor" :size="emoteSize" :flip="flipBubble" />
    <span
      v-if="sipShown" :key="sipShown" class="sip"
      :style="{ left: `${(head.x + (flipBubble ? 30 : -30)) * s}px`, top: `${(head.y - 14) * s}px`, '--sip': `${Math.max(26, 34 * s)}px` }"
    >
      <Icon name="cup" :size="Math.round(Math.max(26, 34 * s) * 0.58)" />
    </span>
  </div>
</template>

<style scoped>
.pet { position: relative; user-select: none; }
.art { position: absolute; inset: 0; }
.layer { position: absolute; pointer-events: none; }
/* The pictures and the second form's moving part, without the paws: an outline put on the pet goes round this, so it
   runs round body and wings as one, and the paws moving never redraw it. */
.still { position: absolute; inset: 0; pointer-events: none; transform: translateZ(0); backface-visibility: hidden; }
/* Width only, bottom-aligned: a picture taller than the canvas holds headwear above it and draws past the top. */
.bg { left: 0; bottom: 0; height: auto; transform: translateZ(0); backface-visibility: hidden; }
/* WebView2 hands an image that is alone in a compositing layer to the GPU as it is and scales it there without
   mipmaps: a 480 px picture shown at a quarter of that comes out blurred. A near-transparent pixel of background in the
   picture's bottom left corner gives its layer a second thing to draw, so the layer is rasterized at the size shown. */
.on-windows .bg { background: linear-gradient(rgb(0 0 0 / 0.004), rgb(0 0 0 / 0.004)) no-repeat 0 100% / 1px 1px; }
/* The second form fades in over the first, which then hides; going back, the first shows before the fade out. */
.bg.under { visibility: hidden; transition: visibility 0s linear var(--dur-slow); }
.bg.form { opacity: 0; will-change: opacity; transition: opacity var(--dur-slow) var(--ease-out); }
.bg.form.shown { opacity: 1; }
/* A skin that tears into its other form changes at once: the tear covers the change. */
.bg.cut, .bg.under.cut { transition: none; }
/* The tear stays in the picture's box (with room above it for headwear), so nothing of it reaches past the pet. */
.tear { position: absolute; inset: -30% 0 0 0; overflow: hidden; pointer-events: none; }
.tear .ghost, .tear .band { position: absolute; left: 0; bottom: 0; width: 100%; }
/* The outlines lie behind the pictures (`.still` is their stacking context): only their offset edges show. */
.tear .ghost {
  z-index: -1;
  height: 100%;
  mask-size: 100% auto; mask-position: 0 100%; mask-repeat: no-repeat;
  -webkit-mask-size: 100% auto; -webkit-mask-position: 0 100%; -webkit-mask-repeat: no-repeat;
  opacity: 0;
  animation: tear-ghost var(--tear-ms) steps(1, end) both;
}
.tear .cyan { background: rgb(64 236 255 / 0.55); --gx: -1.2%; }
.tear .magenta { background: rgb(255 52 196 / 0.55); --gx: 1.2%; animation-delay: 30ms; }
@keyframes tear-ghost {
  0% { opacity: 1; translate: var(--gx) 0; }
  22% { opacity: 0.85; translate: calc(var(--gx) * -0.6) 0; }
  46% { opacity: 0.7; translate: calc(var(--gx) * 1.4) 0; }
  72% { opacity: 0.4; translate: calc(var(--gx) * 0.4) 0; }
  100% { opacity: 0; translate: 0 0; }
}
.tear .band {
  height: auto;
  clip-path: inset(var(--top) 0 var(--bottom) 0);
  animation: tear-band var(--tear-ms) steps(1, end) both;
}
@keyframes tear-band {
  0% { translate: var(--a) 0; }
  18% { translate: var(--b) 0; }
  40% { translate: calc(var(--a) * -1) 0; }
  62% { translate: calc(var(--b) * 0.5) 0; }
  82% { translate: calc(var(--a) * 0.3) 0; opacity: 1; }
  100% { translate: 0 0; opacity: 0; }
}
/* The frames of the loop in one picture, moved a frame at a time behind a window one frame wide.
   Only there while the second form shows, so nothing runs otherwise; it comes and goes with the same fade. */
.loop { overflow: hidden; }
.loop img { position: absolute; left: 0; top: 0; max-width: none; height: 100%; will-change: transform; animation: loop-steps var(--loop-dur) steps(var(--loop-steps)) infinite; }
.loop img.grid-loop { animation: none; }
@keyframes loop-steps {
  to { transform: translateX(-100%); }
}
.loop-enter-active, .loop-leave-active { transition: opacity var(--dur-slow) var(--ease-out); }
.loop-enter-from, .loop-leave-to { opacity: 0; }
/* A summoned loop spins up from a point, overbright, out of a flash of light, and folds back into one. */
.loop-summon-enter-active { animation: loop-summon 680ms var(--ease-out) both; }
.loop-summon-leave-active { animation: loop-dismiss 460ms var(--ease-in) both; }
.loop-summon-enter-active::after, .loop-summon-leave-active::after {
  content: ""; position: absolute; inset: 0; border-radius: 50%;
  background: radial-gradient(closest-side, rgb(255 248 226 / 0.95), rgb(255 208 120 / 0.6) 42%, transparent 74%);
}
.loop-summon-enter-active::after { animation: loop-flash-in 680ms ease-out both; }
.loop-summon-leave-active::after { animation: loop-flash-out 460ms ease-in both; }
@keyframes loop-summon {
  0% { opacity: 0; transform: scale(0.15) rotate(-150deg); filter: brightness(2.6); }
  50% { opacity: 1; transform: scale(1.1) rotate(8deg); filter: brightness(1.6); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); filter: brightness(1); }
}
@keyframes loop-dismiss {
  0% { opacity: 1; transform: scale(1) rotate(0deg); filter: brightness(1); }
  30% { opacity: 1; transform: scale(1.08) rotate(-10deg); filter: brightness(1.7); }
  100% { opacity: 0; transform: scale(0.12) rotate(140deg); filter: brightness(2.8); }
}
@keyframes loop-flash-in {
  0% { opacity: 0; transform: scale(0.3); }
  25% { opacity: 1; transform: scale(0.9); }
  100% { opacity: 0; transform: scale(1.15); }
}
@keyframes loop-flash-out {
  0%, 25% { opacity: 0; transform: scale(1); }
  70% { opacity: 1; transform: scale(0.9); }
  100% { opacity: 0; transform: scale(0.6); }
}
/* The two paws are layers of their own: moving one changes where its layer is put, and nothing is painted
   again. Without this every step of a paw repaints the tiles under the pet. */
.kb, .mouse { will-change: transform; }
.kb { transition: transform var(--dur-fast) var(--ease-pop); }
.kb.down { transition: transform 50ms var(--ease-out); }
.smooth-mouse .mouse { transition: transform 60ms linear; }
/* Updates come every 100ms (net/MotionSender.ts): the layer takes that long to reach each one. */
.remote-motion .mouse { transition: transform 100ms linear; }
.direct-pose .click-left, .direct-pose .click-right { display: none; }
.click { mask-size: 100% 100%; mask-repeat: no-repeat; -webkit-mask-size: 100% 100%; -webkit-mask-repeat: no-repeat; }
.missing { color: var(--surface); opacity: 0.5; }
/* Draws nothing: it only takes the mouse over what the loop draws past the picture, which its layers let through. */
.reach { position: absolute; }
/* A paper disc with the cup, popping up beside the head and drifting off. */
.sip {
  position: absolute;
  width: var(--sip);
  height: var(--sip);
  translate: -50% -50%;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--surface);
  --paper: 1;
  color: var(--c-600);
  box-shadow: 0 2px 6px rgba(var(--shadow-rgb), 0.35);
  pointer-events: none;
  animation: sip-pop 3.2s var(--ease-out) both;
}
@keyframes sip-pop {
  0% { opacity: 0; scale: 0.4; }
  10% { opacity: 1; scale: 1.12; }
  18% { scale: 1; }
  80% { opacity: 1; translate: -50% -50%; }
  100% { opacity: 0; translate: -50% -110%; }
}

:root[data-theme="circus"] .sip { outline: 1px solid var(--rose-gold-edge); color: var(--coral-ink); }
</style>
