<script setup lang="ts">
// An event's signed poster on the official photocards' page (官周): its board (PosterBoard.vue) under the event's title
// and how many pieces are in. An event with a key visual stands on it (PhotoBackdrop.vue) and has its title for a name.
// The keys that pull are on the bar (PosterConsole.vue); the words back to the event's box are under the title
// (SideSwitch.vue), and the key by the title shows every event (EventPicker.vue). Another event's title and board go out
// the way the event went and come in from the other side, as on the box's page (PhotoStage.vue).
import { computed, watch } from "vue";
import { getPoster, pieceCount } from "../../posters";
import { seriesArt } from "../../photo/art";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import { titleVars, useTitleRatio } from "../photo/titleRatio";
import EventsKey from "../photo/EventsKey.vue";
import EventStep from "../photo/EventStep.vue";
import { eventDir } from "../photo/shop";
import PosterBoard from "./PosterBoard.vue";
import { boardStage, playing, posterBusy, showPoster, shown } from "./shop";

const props = defineProps<{
  /** The event, a series of photocards. */
  series: string;
  posterId: string;
  /** How many events the page has: past one, a key by the title shows them all (EventPicker.vue). */
  events?: number;
}>();
const emit = defineEmits<{ events: [] }>();

const poster = computed(() => getPoster(props.posterId));
const n = computed(() => (poster.value ? pieceCount(poster.value) : 0));
const here = computed(() => shown.id === props.posterId);
const have = computed(() => (here.value ? shown.have : 0));
const whole = computed(() => !!poster.value && n.value > 0 && have.value >= n.value);
watch(() => props.posterId, (id) => { if (id && shown.id !== id && !posterBusy.value) showPoster(id); }, { immediate: true });

const stage = computed(() => seriesArt(props.series)?.stage ?? null);
const rgb = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(" ")})`;
/** What the keys stand on, and the key visual's own dark and mist for them (`.on-poster`). */
const ground = computed<"paper" | "poster">(() => (stage.value ? "poster" : "paper"));
const tint = computed(() => (stage.value
  ? { "--poster-dark": rgb(stage.value.look.dark), "--poster-mist": rgb(stage.value.look.mist) }
  : undefined));
const titleRatio = useTitleRatio(() => stage.value?.title);
</script>

<template>
  <section class="poster-stage" :class="{ calm: reducedMotion, staged: stage }" :style="{ ...tint, '--dir': eventDir }">
    <header class="title" :class="{ sides: $slots.side }">
      <div class="keys">
        <div class="head">
          <EventStep class="headline" :on-poster="!!stage" :disabled="posterBusy">
            <Transition name="head" mode="out-in" :css="!reducedMotion">
              <img
                v-if="stage" :key="series" class="event-title" :src="stage.title" :alt="poster?.name" :style="titleVars(titleRatio)"
                draggable="false"
              />
              <h3 v-else :key="series">{{ poster?.name ?? "海报拼图" }}</h3>
            </Transition>
          </EventStep>
          <div v-if="$slots.side" class="side"><slot name="side" :ground="ground" /></div>
        </div>
        <Transition name="head" mode="out-in" :css="!reducedMotion">
          <p v-if="poster" :key="poster.id" class="total" :class="{ whole }"><b>{{ have }}</b><i>/ {{ n }}</i></p>
        </Transition>
        <div class="switch">
          <slot name="switch" :ground="ground"><span class="ui-eyebrow">POSTER</span></slot>
          <EventsKey v-if="(events ?? 0) > 1" :on-poster="!!stage" :disabled="posterBusy" :cue="!posterBusy" @open="emit('events')" />
        </div>
      </div>
      <span v-if="poster" class="bar" aria-hidden="true"><i :style="{ width: `${n ? (have / n) * 100 : 0}%` }"></i></span>
    </header>

    <div v-if="poster" class="slot">
      <Transition name="board" mode="out-in" :css="!reducedMotion">
        <PosterBoard :key="poster.id" :poster-id="poster.id">
          <button
            v-if="playing" type="button" class="ui-btn small ghost skip" @click="boardStage?.skip()"
          >
            <Icon name="skip" :size="13" />跳过
          </button>
          <span v-else-if="whole" class="whole-tag"><Icon name="check" :size="13" />已拼满</span>
        </PosterBoard>
      </Transition>
    </div>
  </section>
</template>

<style scoped>
.poster-stage {
  /* The same padding as the other pools' pages, so switching between them moves nothing (PoolStage.vue). */
  position: relative;
  flex: 1 0 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 26px 12px 34px;
  box-sizing: border-box;
}
.title .ui-eyebrow {
  margin-bottom: 8px;
  font-size: 13px;
  letter-spacing: 0.22em;
}
.head {
  position: relative;
  min-width: 0;
}
/* The switch to the event's box, under the title's right, by the key to the next event. */
.side {
  position: absolute;
  top: calc(100% + 2px);
  right: 0;
  white-space: nowrap;
}
.title.sides > .bar {
  margin-top: 28px;
}
.event-title {
  display: block;
  /* The first series' height, area for area (titleRatio.ts). */
  height: calc(clamp(52px, 7.4cqw, 76px) / var(--title-k, 1));
  /* Narrowed by the keys beside it (EventStep.vue), it keeps its shape. */
  object-fit: contain;
  margin: -4px 0 -6px -4px;
  filter: drop-shadow(0 0 1px color-mix(in srgb, var(--poster-dark, #14062e) 85%, transparent)) drop-shadow(0 2px 12px color-mix(in srgb, var(--poster-mist, #b08aff) 70%, transparent));
}
/* The event's title at the left, how many pieces are in, then the pools' keys and the key to every event at the right,
 * as on the box's page. */
.keys {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.keys > .total {
  align-self: center;
}
.keys > .switch {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  min-width: 0;
  margin-left: 6px;
}
.staged .total {
  color: #fff;
  text-shadow: 0 1px 8px var(--poster-dark, rgba(16, 6, 46, 0.8));
}
.staged .total b {
  color: #fff;
}
h3 {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 clamp(30px, 4.2cqw, 40px)/1.08 var(--font);
  letter-spacing: 0.03em;
}
.total {
  margin: 0 0 0 auto;
  flex: none;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink-3);
}
.total b {
  margin-right: 4px;
  font-size: 28px;
  color: var(--coral-ink);
  font-variant-numeric: tabular-nums;
}
.title > .bar {
  display: block;
  margin-top: 8px;
}
.bar {
  height: 4px;
  border-radius: 2px;
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  overflow: hidden;
}
.bar > i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--c-400), var(--c-500));
  --paper: 0;
  transition: width var(--dur-base) var(--ease-out);
}
:root[data-theme="circus"] .bar > i {
  background: linear-gradient(90deg, var(--velvet), var(--c-700));
}
.calm .bar > i {
  transition: none;
}
.slot {
  position: relative;
  flex: 1 1 0;
  min-height: 240px;
}
/* Another event: its title, count and board go out the way it went and come in from the other side (SWAP in
 * PhotoStage.vue). */
.head-enter-active,
.board-enter-active {
  transition: opacity 320ms var(--ease-out), transform 420ms cubic-bezier(0.16, 1, 0.3, 1);
}
.board-enter-active {
  transition-delay: 50ms;
}
.head-leave-active,
.board-leave-active {
  transition: opacity 170ms cubic-bezier(0.4, 0, 1, 1), transform 170ms cubic-bezier(0.4, 0, 1, 1);
}
.head-enter-from,
.board-enter-from {
  opacity: 0;
  transform: translateX(calc(var(--dir, 1) * 22px));
}
.head-leave-to,
.board-leave-to {
  opacity: 0;
  transform: translateX(calc(var(--dir, 1) * -22px));
}
.skip,
.whole-tag {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 2;
}
.whole-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border-radius: var(--radius-s);
  background: var(--surface);
  --paper: 1;
  color: var(--coral-ink);
  font: 800 var(--fs-label)/1 var(--font);
  box-shadow: var(--shadow-key);
}
</style>
