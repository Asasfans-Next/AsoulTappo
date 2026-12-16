<script lang="ts">
/** The bubble's size, for keeping it on screen (duelPick.ts, bubblePlacement). */
export const RACE_WIDTH = 204;
export const RACE_HEIGHT = 52;
</script>

<script setup lang="ts">
// Over the own pet when a dumpling race starts, while the reminder is on (settings.raceRemind, the race page's
// switch): one line and the key that opens the race's window (stores/ui.ts, openRaceWindow). The race is followed
// quietly (raceFeed.ts): one question at its start and one at its end. Each race is told once, for a while, and only
// as it starts: an app opened in the middle of one says nothing. While [paused] (another bubble holds the spot)
// it waits.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRaceFeed } from "../panel/park/raceFeed";
import { windowVisible } from "../stores/activity";
import { economy } from "../stores/economy";
import { noPark } from "../stores/park";
import { online } from "../stores/player";
import { settings } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import { openRaceWindow } from "../stores/ui";
import PetBubble from "./PetBubble.vue";

const props = defineProps<{ shift: number; below: boolean; paused?: boolean }>();

/** How long the bubble stays, ms. */
const SHOW_MS = 15_000;
/** A race seen later than this after its start is not told, ms. */
const FRESH_MS = 30_000;

const feed = useRaceFeed({ view: "schedule" });
const on = computed(() => settings.raceRemind && online.value && !noPark.value && !!economy.value?.park?.race);
watch(() => on.value && windowVisible.value, (active) => (active ? feed.start() : feed.stop()), { immediate: true });

const told = ref(0);
const up = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => (feed.live.value ? feed.scheduledRace.value : null), (r) => {
  if (!r || r.id === told.value || feed.serverNow.value - r.startsAt * 1000 > FRESH_MS) return;
  told.value = r.id;
  up.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => (up.value = false), SHOW_MS);
});
// The reminder switched off takes the bubble down with it.
watch(on, (is) => { if (!is) up.value = false; });
onBeforeUnmount(() => {
  clearTimeout(timer);
  feed.stop();
});

function watchRace() {
  up.value = false;
  openRaceWindow();
}
</script>

<template>
  <PetBubble :open="up && !props.paused" :width="RACE_WIDTH" :shift="shift" :below="below">
    <div class="race" :class="{ calm: reducedMotion }" role="status">
      <i class="dot" aria-hidden="true"></i>
      <p>团子赛跑开赛了</p>
      <button type="button" class="ui-btn small primary" @click="watchRace">观赛</button>
    </div>
  </PetBubble>
</template>

<style scoped>
.race { display: flex; align-items: center; gap: 7px; min-height: 28px; }
.dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--c-600);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 2px var(--c-200);
  animation: race-beat 1.2s var(--ease-out) infinite;
}
.calm .dot { animation: none; }
@keyframes race-beat { 50% { opacity: 0.3; } }
.race p { flex: 1; min-width: 0; margin: 0; font: 800 var(--fs-label)/1.4 var(--font); white-space: nowrap; }

:root[data-theme="circus"] .race {
  box-sizing: content-box;
  margin: -3px -5px;
  padding: 3px 7px;
  border-radius: var(--radius-m);
  background: var(--velvet-band);
  box-shadow: var(--velvet-band-rim);
  color: var(--surface);
}
:root[data-theme="circus"] .dot { background: var(--rose-gold-ink); box-shadow: none; }
:root[data-theme="circus"] .race .ui-btn { outline: 1px solid var(--rose-gold-edge); }
</style>
