<script setup lang="ts">
// The turned tile grows into a portrait. The ticket opens from behind it and the pet flies back to that same tile.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { PET_BASE } from "../characters";
import { usePageActive } from "../composables/usePageActive";
import stage from "../assets/characters/嘉然好戏开场/stage/stage.webp";
import title from "../assets/characters/嘉然好戏开场/posterTitle.webp";
import SkinPortrait from "./SkinPortrait.vue";
import type { BoardEntry } from "./reveal-board";
import type { TicketPortrait } from "./stage-posters";

const props = defineProps<{ entry: BoardEntry; portrait: TicketPortrait; tile: HTMLElement | null; calm: boolean }>();
const emit = defineEmits<{ done: [] }>();
const active = usePageActive();
const root = ref<HTMLElement>();
const sleeve = ref<HTMLElement>();
const face = ref<HTMLElement>();
const paper = ref<HTMLElement>();
const pet = ref<HTMLElement>();
const action = ref<HTMLButtonElement>();
const phase = ref<"opening" | "open" | "closing">(props.calm ? "open" : "opening");
const crop = props.portrait;
const art = {
  width: `${2000 * crop.scale / 276 * 100}%`,
  left: `${(138 - crop.centre * crop.scale) / 276 * 100}%`,
  top: `${(16 - crop.top * crop.scale) / 394 * 100}%`,
};
const flight: Animation[] = [];
const ease = "cubic-bezier(.22,.78,.21,1)";
function play(el: Element, frames: Keyframe[], duration: number, delay = 0, easing = ease) {
  const a = el.animate(frames, { duration, delay, fill: "both", easing });
  flight.push(a);
  if (!active.value) a.pause();
  return a;
}
watch(active, (shown) => {
  for (const a of flight) {
    if (!shown && a.playState === "running") a.pause();
    else if (shown && a.playState === "paused") a.play();
  }
});
function clear() {
  for (const a of flight) a.cancel();
  flight.length = 0;
}
onBeforeUnmount(clear);

const folded = "inset(6.6% 10% 6.6% 63% round 14px)";
const full = "inset(0% 0% 0% 0% round 14px)";
// The portrait centre is 268px to the right of the ticket centre on the 1020px artwork.
const centred = "translateX(-26.27%)";
const unfold = "cubic-bezier(.22,.75,.2,1)";
function part(selector: string) {
  return root.value!.querySelector<HTMLElement>(selector)!;
}
function settle() {
  clear();
  phase.value = "open";
}
onMounted(() => {
  action.value?.focus({ preventScroll: true });
  if (props.calm) return;
  const box = props.tile?.querySelector(".body")?.getBoundingClientRect();
  const portrait = face.value!.getBoundingClientRect();
  const centre = sleeve.value!.getBoundingClientRect();
  const dx = box ? box.left + box.width / 2 - centre.left - centre.width / 2 : 0;
  const dy = box ? box.top + box.height / 2 - centre.top - centre.height / 2 : 0;
  const scale = box?.width ? box.width / portrait.width : .55;
  // Continue the board flip from its edge. The portrait catches the light before the left stub unfolds.
  play(part(".wash"), [{ opacity: 0 }, { opacity: 1 }], 590);
  play(face.value!, [
    { transform: `translate(${dx}px, ${dy}px) rotateY(82deg) rotate(-6deg) scale(${scale})`, easing: ease },
    { transform: "translate(0,-7%) rotateY(-9deg) rotate(-4deg) scale(1.08)", offset: .65, easing: "ease-in-out" },
    { transform: "none" },
  ], 660, 0, "linear");
  play(part(".hero"), [{ transform: "translateY(5%) scale(1.09)" }, { transform: "none" }], 1320);
  // The moving frame and paper share their horizontal travel, including the little recoil.
  play(sleeve.value!, [
    { transform: centred, easing: unfold },
    { transform: "translateX(.85%) rotate(1deg)", offset: .74, easing: "ease-in-out" },
    { transform: "none" },
  ], 770, 520, "linear");
  play(paper.value!, [{ clipPath: folded, opacity: 0 }, { opacity: 1, offset: .1 }, { clipPath: full }], 580, 520, unfold);
  play(part(".mark"), [{ transform: "translateX(22%)", opacity: 0 }, { transform: "none", opacity: 1 }], 410, 700);
  play(part("strong"), [{ transform: "translateY(20%)", opacity: 0 }, { transform: "none", opacity: 1 }], 430, 795);
  play(part(".caption"), [{ transform: "translateY(50%)", opacity: 0 }, { transform: "none", opacity: 1 }], 395, 925);
  play(pet.value!, [
    { transform: "translateY(45%) rotate(-9deg) scale(.52)", opacity: 0, easing: "ease-out" },
    { transform: "translateY(-29%) rotate(5deg) scale(1.04)", opacity: 1, offset: .44, easing: "ease-in" },
    { transform: "translateY(0) rotate(-1deg) scale(1.04,.94)", offset: .75, easing: ease },
    { transform: "none" },
  ], 640, 1010, "linear").onfinish = settle;
});

function lean(event?: PointerEvent) {
  if (props.calm || phase.value !== "open") return;
  const el = root.value!;
  const r = el.getBoundingClientRect();
  const x = event ? (event.clientX - r.left) / r.width - .5 : 0;
  const y = event ? (event.clientY - r.top) / r.height - .5 : 0;
  el.style.setProperty("--lean", `rotateX(${-y * 9}deg) rotateY(${x * 12}deg)`);
  el.style.setProperty("--pan", `translate(${x * 1.6}%, ${y * 1.4}%)`);
}

function requestClose() {
  if (phase.value === "closing") return;
  if (phase.value === "opening") return settle();
  if (props.calm) return emit("done");
  lean();
  phase.value = "closing";
  play(paper.value!, [{ clipPath: full }, { clipPath: folded, opacity: 0 }], 385, 30, "ease-in-out");
  play(sleeve.value!, [
    { transform: "none" }, { transform: centred, offset: .62 }, { transform: centred + " scale(.75)", opacity: 0 },
  ], 520, 15, "ease-in-out");
  play(part(".wash"), [{ opacity: 1 }, { opacity: 0 }], 350, 130);

  // Both SVGs use the pet's drawing coordinates. Land the desk's bottom centre on the same point
  // inside the cropped portrait, including the tile's tilt and any scale on the panel.
  const bust = props.tile?.querySelector<SVGSVGElement>(".bust");
  const matrix = bust?.getScreenCTM();
  const petEl = pet.value!;
  if (!bust || !matrix) {
    play(petEl, [{ opacity: 1 }, { opacity: 0 }], 420).onfinish = () => emit("done");
    return;
  }
  const target = new DOMPoint(PET_BASE.width / 2, PET_BASE.height).matrixTransform(matrix);
  const scene = root.value!;
  const bounds = scene.getBoundingClientRect();
  const zoom = bounds.width / scene.offsetWidth;
  const holder = petEl.offsetParent as HTMLElement;
  const dx = (target.x - bounds.left) / zoom - holder.offsetLeft - petEl.offsetLeft - petEl.offsetWidth / 2;
  const dy = (target.y - bounds.top) / zoom - holder.offsetTop - petEl.offsetTop - petEl.offsetHeight;
  const scale = Math.hypot(matrix.a, matrix.b) * PET_BASE.width / (zoom * petEl.offsetWidth);
  const rotation = Math.atan2(matrix.b, matrix.a) * 180 / Math.PI;
  const duration = 660;
  const { offsetWidth: w, offsetHeight: h } = petEl;
  const arc = Array.from({ length: 25 }, (_, i) => {
    const u = i / 24;
    const t = u * u * (3 - 2 * u);
    const lift = 4 * t * (1 - t);
    const x = dx * t - w * .28 * lift;
    const y = dy * t - h * .95 * lift;
    const tilt = rotation * t - 7 * Math.sin(2 * Math.PI * t);
    const size = 1 + (scale - 1) * t + .08 * lift;
    return { transform: `translate(${x}px, ${y}px) rotate(${tilt}deg) scale(${size})` };
  });
  // Bring the original drawing up underneath before removing the moving one, so the paper never shows through.
  play(petEl, arc, duration, 0, "linear");
  play(petEl, [{ clipPath: "inset(-20% -4% -4% -4%)" }, { clipPath: "inset(-20% 2% 5% 37%)" }], 285, 285);
  play(bust, [{ opacity: 0 }, { opacity: 1 }], 55, duration);
  play(petEl, [{ opacity: 1 }, { opacity: 0 }], 65, duration + 55).onfinish = () => emit("done");
}
defineExpose({ requestClose, returning: computed(() => phase.value === "closing") });
</script>

<template>
  <div ref="root" class="ticket-scene" :class="[phase, { calm, paused: !active }]" @click.stop="requestClose"
    @pointermove="lean" @pointerleave="lean()" role="group" :aria-label="`首次获得 ${entry.title}`">
    <div class="wash"></div>
    <div class="ticket">
      <div ref="sleeve" class="sleeve">
        <div ref="paper" class="paper">
          <div class="stub">A-SOUL 6TH ANNIVERSARY</div>
          <div class="print">
            <div class="mark"><img :src="title" alt="好戏开场" /></div>
            <strong>{{ entry.who }}</strong>
            <div class="caption">六周年限定桌宠</div>
          </div>
          <div class="lights" aria-hidden="true"><i v-for="i in 15" :key="i" :style="{ animationDelay: i * 110 + 'ms' }"></i></div>
        </div>
        <div ref="face" class="portrait">
          <img class="stage" :src="stage" alt="" />
          <img class="hero" :src="portrait.src" :style="art" alt="" />
          <i class="shine"></i>
        </div>
      </div>
      <span ref="pet" class="pet"><SkinPortrait :name="entry.item.ref" desk /></span>
    </div>
    <button ref="action" type="button" class="ui-btn primary large" :disabled="phase === 'closing'"
      :aria-label="phase === 'opening' ? '跳过揭晓动画' : '收下限定皮肤'">
      {{ phase === "opening" ? "跳过" : "收下" }}
    </button>
  </div>
</template>

<style scoped>
.ticket-scene {
  position: absolute; inset: 0; z-index: 10; display: grid; place-items: center; cursor: pointer;
  padding-bottom: 9cqh; perspective: 1800px; color: #ffedc6;
}
.wash { position: absolute; inset: 0; background: radial-gradient(ellipse at 50% 42%, #fffef7, #fcf5e9 60%, #f0e4d1); }
.ticket {
  position: relative; width: min(88cqw, 150cqh); aspect-ratio: 1020/454; container-type: inline-size;
  transform: var(--lean, rotateX(0deg) rotateY(0deg)) rotate(-.85deg); transition: transform 220ms ease-out;
}
.ticket * { pointer-events: none; }
.ticket img { display: block; max-width: none; }
.sleeve { position: absolute; inset: 0; perspective: 140cqw; }
.paper {
  position: absolute; inset: 0; overflow: hidden; border-radius: 1.9cqw;
  background: radial-gradient(ellipse at 62% 55%, transparent 12%, #31021355 94%), linear-gradient(121deg, #661328, #820c24 48%, #691227 82%, #5a0d22);
  box-shadow: inset 0 2px 1px #ffd09755, inset 0 -2px #460b16, 0 1.3cqw 1.4cqw #51121b30, 0 3.8cqw 5.7cqw -2.4cqw #60242165;
}
.paper::after, .portrait::after {
  content: ""; position: absolute; inset: 1.35cqw; border: 1px solid #f8ca899e; border-radius: 1.1cqw;
}
.stub, .lights {
  position: absolute; inset: 0 auto 0 0; width: 8.7%; display: flex; justify-content: center; align-items: center;
  background: #2702111a; border-right: .19cqw dashed #ffdfa084;
}
.stub { writing-mode: vertical-rl; transform: rotate(180deg); border-right: 0; border-left: .19cqw dashed #ffdfa084; font: 700 1.68cqw var(--font); letter-spacing: .18em; color: #f6d4a1; }
.lights { left: auto; right: 0; border-right: 0; border-left: .19cqw dashed #ffdfa084; flex-direction: column; gap: 1.65cqw; }
.lights i { width: .78cqw; aspect-ratio: 1; border-radius: 50%; background: #fff1c3; box-shadow: 0 0 1.3cqw #ffb342; opacity: .34; }
.ticket-scene:not(.calm) .lights i { animation: light 2400ms ease-in-out infinite; }
@keyframes light { 0%, 38%, 100% { opacity: .34; } 18% { opacity: 1; } }
.print { position: absolute; left: 10.4%; top: 0; width: 34.7%; height: 100%; text-align: center; }
.mark, .caption { position: absolute; width: 100%; display: flex; align-items: center; justify-content: center; gap: 1.65cqw; }
.mark { top: 9.7%; }
.mark img { width: 54%; filter: brightness(1.15) sepia(.24); }
.mark::before, .mark::after, .caption::before, .caption::after {
  content: ""; width: 5.7cqw; height: .8cqw; background: #f6cc92;
  clip-path: polygon(0 50%, 7% 0, 14% 42%, 100% 42%, 100% 58%, 14% 58%, 7% 100%);
}
.mark::after, .caption::after { transform: scaleX(-1); }
.print strong { display: block; position: absolute; top: 35.5%; width: 100%; font: 800 12.55cqw/1.2 var(--font); letter-spacing: .06em; text-indent: .06em; }
.caption { top: 75%; font: 700 2.26cqw var(--font); letter-spacing: .105em; }
.caption::before, .caption::after { width: 1.9cqw; }
.portrait {
  position: absolute; left: 62.75%; top: 6.6%; width: 27.06%; height: 86.8%; border-radius: 1.37cqw; overflow: hidden;
  background: #8a1f32; box-shadow: 0 0 0 .2cqw #dfac74, 0 1.3cqw 2.2cqw -.8cqw #30031066;
}
.stage { position: absolute; width: 100%; height: 100%; object-fit: cover; transform: scale(1.1); }
.hero { position: absolute; transform: var(--pan); transition: transform 180ms ease-out; }
.portrait::after { inset: 0; border: 0; background: linear-gradient(to top, #4b051be8, transparent 41%); }
.shine { position: absolute; inset: 0; border: 1px solid #ffdd9d99; border-radius: 1cqw; margin: 1cqw; z-index: 1; }
.opening .shine::after {
  content: ""; position: absolute; inset: -20% -48%; background: linear-gradient(111deg, transparent 36%, #fff8e256 49%, transparent 58%);
  animation: sheen .75s .36s both;
}
@keyframes sheen { from { transform: translateX(-85%); } to { transform: translateX(85%); } }
.pet svg { display: block; width: 100%; }
.pet { position: absolute; width: 21%; left: 39.8%; bottom: 13.2%; transform-origin: center bottom; filter: drop-shadow(0 .7cqw .5cqw #32111c2c); }
.ticket-scene .ui-btn { position: absolute; bottom: 6cqh; min-width: 120px; background: linear-gradient(#8f273e, #70152b); color: #ffefdb; --key-lip: #4d0a1e; }
.closing .ui-btn { visibility: hidden; }
.opening .paper::before {
  content: ""; position: absolute; inset: -50% auto -50% 0; width: 14%;
  background: linear-gradient(90deg, transparent, #ffebbb38, transparent);
  animation: pass 850ms 650ms ease-in-out both;
}
@keyframes pass { from { transform: translateX(-300%) skewX(-18deg); } to { transform: translateX(980%) skewX(-18deg); } }
.closing .ticket { transform: rotate(0deg); }
.ticket-scene.paused .paper::before { animation-play-state: paused; }
.ticket-scene.paused .lights i, .paused .shine::after { animation-play-state: paused; }
</style>
