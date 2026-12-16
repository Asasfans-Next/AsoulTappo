<script setup lang="ts">
// The paper strip under the pet: tap count, available draws, lyrics for the current track, quick emotes
// and the panel key. Each thousand taps the number pops and throws a few sparks.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { reducedMotion } from "../stores/theme";
import Icon from "../ui/Icon.vue";

// `grip` draws the handle on the strip's left end: "menu" opens the strip's menu (`gripOpen` while it is open),
// "pin" keeps a strip that a click brought out.
// The strip is laid out `width` px wide and drawn `zoom` times as large (stripFit in bounds.ts); what the slot holds
// hangs from the drawn strip at its own size.
const props = withDefaults(defineProps<{
  count: number; view: "today" | "total"; width: number; quickOpen: boolean; draws: number; grip?: "menu" | "pin";
  gripOpen?: boolean; zoom?: number; lyrics?: boolean | null; lyricsOpen?: boolean;
}>(), { zoom: 1, lyrics: null });
defineEmits<{ toggleView: []; quick: []; menu: []; resonance: []; grip: []; lyrics: [] }>();
const fmt = (n: number) => n.toLocaleString("en-US");

// A long count gets a smaller type instead of being cut off: millions still fit beside the keys.
const FIGURE_PX = 22;
const FIGURE_MIN_PX = 13;
const figure = ref<HTMLElement>();
const figurePx = ref(FIGURE_PX);
async function fitFigure() {
  const box = figure.value;
  const text = box?.querySelector("b");
  if (!box || !text) return;
  // Measured at full size: the text's own width against the room the strip leaves it.
  text.style.fontSize = `${FIGURE_PX}px`;
  const need = text.scrollWidth;
  const room = box.clientWidth;
  figurePx.value = need > room && room > 0 ? Math.max(FIGURE_MIN_PX, Math.floor((FIGURE_PX * room) / need)) : FIGURE_PX;
  // Set here as well: the binding does not write again when the size comes out the same as before.
  text.style.fontSize = `${figurePx.value}px`;
}
onMounted(fitFigure);
watch(
  () => [fmt(props.count).length, props.width, props.draws > 0, props.lyrics != null, props.view, props.grip] as const,
  () => nextTick(fitFigure),
);

/** The strip's own height: the slot hangs from its bottom and the pet's desk covers its top 4px. */
const HEIGHT = 40;
const TUCK = 4;
const boxStyle = computed(() => {
  const k = props.zoom;
  return {
    width: `${props.width * k}px`, height: `${HEIGHT * k}px`, marginTop: `${-TUCK * k}px`,
    // Scales the slide of App.vue's strip transition along with the strip.
    "--bar-zoom": `${k}`,
  };
});
// No transform at full size: it would make the strip a stacking context and a containing block it is not now.
const faceStyle = computed(() => ({ width: `${props.width}px`, ...(props.zoom !== 1 ? { transform: `scale(${props.zoom})` } : {}) }));

const MILESTONE = 1000;
/** A larger jump is a reload or a sync, not taps crossing the line. */
const MAX_STEP = 200;
const SPARKS = 6;
const burst = ref(0);
watch(
  () => [props.count, props.view] as const,
  ([to, view], [from, was]) => {
    if (view !== was || reducedMotion.value) return;
    const step = to - from;
    if (step <= 0 || step > MAX_STEP || Math.floor(to / MILESTONE) <= Math.floor(from / MILESTONE)) return;
    burst.value++;
  },
);
</script>

<template>
  <!-- Marked for the mouse on its own: a strip wider than the pet's box stands out beside it. -->
  <div class="bar-box" :style="boxStyle" data-hit>
    <div class="bar" :style="faceStyle">
      <button
        type="button" class="count" data-guide="count"
        :title="view === 'today' ? '今日敲击' : '累计敲击'"
        @click="$emit('toggleView')"
      >
        <span ref="figure" class="figure">
          <b :key="burst" :class="{ pop: burst > 0 }" :style="{ fontSize: `${figurePx}px` }">{{ fmt(count) }}</b>
          <span v-if="burst" :key="burst" class="burst" aria-hidden="true">
            <i v-for="n in SPARKS" :key="n" :style="{ '--a': `${(n - 1) * (360 / SPARKS) + 30}deg` }"></i>
          </span>
        </span>
        <small>{{ view === "today" ? "今日" : "累计" }}</small>
      </button>
      <button
        v-if="draws > 0" type="button" class="draw ui-btn small primary" data-guide="draw"
        :title="`共鸣 ${draws}`" :aria-label="`共鸣，可共鸣 ${draws} 次`" @click="$emit('resonance')"
      >
        <Icon class="draw-icon" name="card-spark" :size="15" />
        <span class="draw-word">共鸣</span>
        <b>{{ draws }}</b>
      </button>
      <Transition name="lyrics-key" @after-enter="fitFigure" @after-leave="fitFigure">
        <button
          v-if="lyrics != null" type="button" class="key lyrics-key ui-btn small" :class="{ on: lyrics }"
          title="歌词" aria-label="歌词" :aria-pressed="lyrics" :aria-expanded="lyricsOpen" @click="$emit('lyrics')"
        >词</button>
      </Transition>
      <button
        type="button" class="key spark ui-btn small" :aria-expanded="quickOpen"
        title="发表情" aria-label="发表情" @click="$emit('quick')"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2.5l2.5 7L21.5 12l-7 2.5L12 21.5l-2.5-7L2.5 12l7-2.5z" fill="currentColor" />
        </svg>
      </button>
      <button type="button" class="key ui-btn small" title="打开面板" aria-label="打开面板" data-guide="menu" @click="$emit('menu')">
        <Icon name="menu" :size="15" />
      </button>
      <button
        v-if="grip" type="button" class="grip" :class="grip" :title="grip === 'pin' ? '固定' : '更多'"
        :data-guide="grip === 'menu' ? 'grip' : undefined"
        :aria-label="grip === 'pin' ? '固定' : '任务栏'" :aria-expanded="grip === 'menu' ? !!gripOpen : undefined"
        @click="$emit('grip')"
      ></button>
    </div>
    <slot />
  </div>
</template>

<style scoped>
/* The strip as drawn: what the slot holds is placed against this box. */
.bar-box {
  position: relative;
}
/* Floats over any wallpaper, so its shadow is crisper than paper on the page. */
.bar {
  position: relative;
  transform-origin: 0 0;
  container: bar / inline-size;
  --gap: 6px;
  display: flex;
  align-items: center;
  gap: var(--gap);
  height: 40px;
  padding: 0 var(--gap);
  box-sizing: border-box;
  border-radius: 12px;
  background: var(--surface);
  --paper: 1;
  box-shadow: 0 1px 2px rgba(var(--shadow-rgb), 0.12), 0 6px 16px -6px rgba(var(--shadow-rgb), 0.35);
  font-family: var(--font);
  color: var(--ink);
}
/* A handle on the strip's left end, away from the keys: a short upright line with a larger area to press. */
.grip {
  position: absolute;
  left: 0;
  top: 0;
  width: 14px;
  height: 100%;
  padding: 0;
  border: none;
  border-radius: 12px 0 0 12px;
  background: transparent;
  cursor: pointer;
}
.grip::before {
  content: "";
  position: absolute;
  left: 5px;
  top: 50%;
  width: 3px;
  height: 14px;
  translate: 0 -50%;
  border-radius: 2px;
  background: var(--c-200);
  --paper: 1;
  transition: background var(--dur-fast), height var(--dur-fast) var(--ease-out);
}
/* The count moves right by the handle's width, so its hover face does not reach under the line. */
.bar:has(.grip) { padding-left: 13px; }
.grip.pin::before { background: var(--c-400); --paper: 0; }
.grip:hover::before { height: 20px; background: var(--c-500); --paper: 0; }
/* A quiet key: its face comes up under the pointer. */
/* The count face and the keys share one 28px face height; the bottom margin makes room for the
 * keys' 3px lip, so the group (lip included) sits centred and every top and bottom edge lines up. */
.count,
.bar > .ui-btn {
  height: 28px;
  margin-bottom: 3px;
}
.bar > .ui-btn {
  flex: none;
}
.count {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 5px;
  padding: 0 8px 0 10px;
  border: none;
  border-radius: var(--radius-key-s);
  background: transparent;
  cursor: pointer;
  font: inherit;
  color: inherit;
  line-height: 28px;
  transition: background var(--dur-fast);
}
.count:hover {
  background: var(--c-100);
  --paper: 1;
}
.count:active {
  background: var(--c-200);
  --paper: 1;
}
.count:focus-visible {
  outline-offset: -2px;
}
/* The number clips itself on a short strip; the sparks sit beside it so they are never clipped. */
.figure {
  position: relative;
  min-width: 0;
  display: flex;
}
.count b {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font: 800 22px/28px var(--font-latin);
  color: var(--ink);
  white-space: nowrap;
}
.count small {
  flex: none;
  font-size: var(--fs-caption);
  font-weight: 800;
  color: var(--coral-ink);
}
.count b.pop {
  animation: count-pop 420ms var(--ease-pop);
}
@keyframes count-pop {
  30% {
    transform: scale(1.22);
    color: var(--coral-ink);
  }
}
/* Sparks thrown outward from the number's middle, once per thousand. */
.burst {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 2;
  width: 0;
  height: 0;
  pointer-events: none;
}
.burst i {
  position: absolute;
  left: -3.5px;
  top: -3.5px;
  width: 7px;
  height: 7px;
  background: var(--c-500);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
  opacity: 0;
  animation: spark-fly 600ms var(--ease-out) both;
}
@keyframes spark-fly {
  0% {
    opacity: 1;
    transform: rotate(var(--a)) translateY(0) scale(0.4);
  }
  60% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: rotate(var(--a)) translateY(-26px) scale(1);
  }
}
.draw {
  flex: none;
  gap: 4px;
  padding: 0 9px;
}
.draw b {
  font: 800 var(--fs-strong)/1 var(--font-latin);
}
.draw-icon {
  display: none;
}
/* Short strip: the key folds to its icon and the number, so the other keys keep their place. */
@container bar (max-width: 300px) {
  .draw {
    padding: 0 7px;
  }
  .draw-icon {
    display: block;
  }
  .draw-word {
    display: none;
  }
}
.key {
  flex: none;
  width: 28px;
  padding: 0;
}
.key svg,
.key :deep(.icon) {
  display: block;
  flex: none;
}
.lyrics-key {
  font-size: var(--fs-body);
  font-weight: 800;
}
.lyrics-key-enter-active,
.lyrics-key-leave-active {
  overflow: hidden;
  pointer-events: none;
  transition: opacity var(--dur-base) var(--ease-out), width var(--dur-base) var(--ease-out), margin-right var(--dur-base) var(--ease-out);
}
.lyrics-key-enter-from,
.lyrics-key-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: no-preference) {
  .lyrics-key-enter-from,
  .lyrics-key-leave-to {
    width: 0;
    margin-right: calc(-1 * var(--gap));
  }
}
.spark svg {
  transition: transform var(--dur-slow) var(--ease-out);
}
.spark[aria-expanded="true"] svg {
  transform: rotate(45deg);
}

:root[data-theme="circus"] .bar {
  background: var(--surface);
  outline: 1px solid var(--rose-gold-edge);
  outline-offset: -1px;
}
:root[data-theme="circus"] .count small { color: var(--coral-ink); }
:root[data-theme="circus"] .bar b { font-variant-numeric: tabular-nums; }
</style>
