<script setup lang="ts">
// The key to every event of the official photocards' page (EventPicker.vue), by the pools' keys. It is marked while an
// event was never on show. The first time it is seen, the other events' tickets fan out of it and go back in, once.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { manifest } from "../../manifest";
import { seriesArt } from "../../photo/art";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import { eventIds, eventsFanned, eventsFresh, markEventsFanned, shopSeries } from "./shop";

const props = defineProps<{
  /** It lies on a key visual (`.on-poster`). */
  onPoster?: boolean;
  disabled?: boolean;
  /** It can be seen now: the tickets may fan out. */
  cue?: boolean;
}>();
const emit = defineEmits<{ open: [] }>();

/** How many tickets fan out at most, how long they are out, and how long after it comes in sight (the page's keys come
 *  back a while after the key visual was seen by itself, PhotoStage.vue). */
const FAN = { most: 3, ms: 1900, after: 1150 };
const css = (c: readonly number[]) => c.map((v) => Math.round(v * 255)).join(" ");
const tickets = computed(() => eventIds.value.filter((id) => id !== shopSeries.value).slice(0, FAN.most).map((id, i, all) => {
  const art = seriesArt(id);
  return {
    id, title: art?.stage?.title, name: manifest.photocards.find((s) => s.id === id)?.name ?? id,
    style: { "--board": css(art?.look.box ?? [0.98, 0.59, 0.43]), "--i": i - (all.length - 1) / 2, "--n": i },
  };
}));
const fanning = ref(false);
let timers: number[] = [];
watch(() => !!props.cue && eventIds.value.length > 1 && !eventsFanned.value, (go) => {
  for (const t of timers) clearTimeout(t);
  timers = [];
  if (!go) return;
  if (reducedMotion.value) return markEventsFanned();
  timers.push(window.setTimeout(() => { fanning.value = true; }, FAN.after));
  timers.push(window.setTimeout(() => {
    fanning.value = false;
    markEventsFanned();
  }, FAN.after + FAN.ms));
}, { immediate: true });
onBeforeUnmount(() => {
  for (const t of timers) clearTimeout(t);
  // Cut short, it fans again the next time.
  fanning.value = false;
});
</script>

<template>
  <span class="events-key-wrap" :class="{ fanning }">
    <span v-if="fanning" class="fan" aria-hidden="true">
      <i v-for="t in tickets" :key="t.id" class="ticket" :style="t.style">
        <img v-if="t.title" :src="t.title" alt="" draggable="false" />
        <b v-else>{{ t.name }}</b>
      </i>
    </span>
    <button
      type="button" class="ui-tab small events-key" :class="{ 'on-poster': onPoster }" :disabled="disabled" aria-haspopup="dialog"
      :aria-label="eventsFresh ? `全部演出 ${eventIds.length} 场，有没看过的` : `全部演出 ${eventIds.length} 场`" @click="emit('open')"
    >
      <Icon name="ticket" :size="14" />全部演出<i class="n">{{ eventIds.length }}</i>
      <i v-if="eventsFresh" class="fresh" aria-hidden="true"></i>
    </button>
  </span>
</template>

<style scoped>
.events-key-wrap {
  position: relative;
  display: inline-flex;
  margin-bottom: 3px;
}
/* The tickets fan out over the title below it. */
.events-key-wrap.fanning {
  z-index: 3;
}
.events-key {
  position: relative;
}
.events-key .n {
  font: 800 var(--fs-label)/1 var(--font-latin);
  font-style: normal;
  opacity: 0.72;
}
/* As the pools' keys mark what is new (PoolTabs.vue): a dot at its corner. */
.fresh {
  position: absolute;
  top: -3px;
  right: -3px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--c-500);
  box-shadow: 0 0 0 2px #fff;
}
.on-poster .fresh {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--poster-dark, #150d2e) 70%, transparent), 0 0 8px rgb(255 255 255 / 0.5);
}

/* The other events' tickets come out from behind the key, fan out below it and go back in. */
.fan {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.ticket {
  --w: 66px;
  position: absolute;
  left: calc(50% - var(--w) / 2);
  top: 2px;
  display: grid;
  place-items: center;
  width: var(--w);
  height: 36px;
  box-sizing: border-box;
  padding: 3px 6px;
  border-radius: 5px;
  background: linear-gradient(180deg, color-mix(in oklab, rgb(var(--board)) 82%, #fff), rgb(var(--board)));
  /* A stub's notches at its sides. */
  -webkit-mask: radial-gradient(circle 4px at 0 50%, #0000 98%, #000) left / 51% 100% no-repeat,
    radial-gradient(circle 4px at 100% 50%, #0000 98%, #000) right / 51% 100% no-repeat;
  mask: radial-gradient(circle 4px at 0 50%, #0000 98%, #000) left / 51% 100% no-repeat,
    radial-gradient(circle 4px at 100% 50%, #0000 98%, #000) right / 51% 100% no-repeat;
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.45);
  filter: drop-shadow(0 4px 8px rgb(0 0 0 / 0.3));
  font-style: normal;
  animation: ticket-fan 1900ms var(--ease-in-out) both;
  animation-delay: calc(var(--n) * 70ms);
}
.ticket img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  filter: drop-shadow(0 0 1px rgb(0 0 0 / 0.5));
}
.ticket b {
  font: 800 10px/1.1 var(--font);
  color: #fff;
  text-align: center;
}
@keyframes ticket-fan {
  0% {
    opacity: 0;
    transform: translate(0, -4px) rotate(0deg) scale(0.7);
  }
  22%,
  70% {
    opacity: 1;
    transform: translate(calc(var(--i) * 58px), 40px) rotate(calc(var(--i) * 9deg)) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(0, -4px) rotate(0deg) scale(0.7);
  }
}
.fanning .events-key {
  animation: key-nudge 1900ms var(--ease-in-out);
}
@keyframes key-nudge {
  0%,
  100% { transform: none; }
  18% { transform: translateY(-2px); }
  32% { transform: none; }
}
</style>
