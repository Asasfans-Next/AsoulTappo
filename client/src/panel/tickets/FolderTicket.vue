<script setup lang="ts">
// One ticket of the folder, as a concert ticket's stub: the members' colours down its left edge, its face, a row of
// holes, and the date on the part that is kept. Held, it is solid paper with its number; missed but still to be made
// up for, a dashed outline with the 补票 key on the stub; missed for good, a faint outline. Being watched (a broadcast
// on now), it is solid paper with a bar along its face filling in the members' colours, and how many minutes are left
// on the stub.
import { computed } from "vue";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import { resolveMemberStripe, WEEKDAY_NAMES, weekdayOfDateKey } from "../schedule/scheduleView";
import type { FolderState } from "./folder";

const props = withDefaults(defineProps<{
  /** watching: the broadcast is on and its ticket being earned (WatchingTicket.vue). */
  state: FolderState | "watching";
  kind: string;
  names: string;
  title: string;
  members: readonly string[];
  /** "YYYY-MM-DD". */
  date: string;
  /** Seconds stayed with it, on a held or watched ticket. */
  watched?: number;
  /** The seconds that earn the ticket, on one being watched. */
  required?: number;
  /** The held ticket's number. */
  no?: number;
  /** Made up for with shards: the round stamp. */
  stamped?: boolean;
  /** The stamp is pressed on as the ticket comes in. */
  landing?: boolean;
  price?: number;
  /** The make-up key waits (a purchase or a load under way). */
  busy?: boolean;
}>(), { watched: 0, required: 0, no: 0, stamped: false, landing: false, price: undefined, busy: false });
const emit = defineEmits<{ makeup: [] }>();

const band = computed(() => resolveMemberStripe(props.members, props.state === "missed"));
/** The members' colours along the progress bar, left to right. */
const bar = computed(() => band.value.replace("linear-gradient(180deg", "linear-gradient(90deg"));
const day = computed(() => props.date.slice(5).replace("-", "."));
const weekday = computed(() => WEEKDAY_NAMES[weekdayOfDateKey(props.date)]);
const fill = computed(() => (props.required > 0 ? Math.min(1, props.watched / props.required) : 0));
const left = computed(() => Math.ceil(Math.max(0, props.required - props.watched) / 60));
/** How long it stayed, as the stub has it: 1:05 for an hour and five minutes, 42' under an hour. */
function stay(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")}` : `${m}'`;
}
</script>

<template>
  <article
    class="stub-card" :class="[state, { landing, calm: reducedMotion }]" :style="{ '--band': band }"
  >
    <i class="band" aria-hidden="true"></i>
    <div class="face">
      <p class="meta"><span v-if="kind" class="kind">{{ kind }}</span><span class="who">{{ names }}</span></p>
      <h5 class="title" :title="title">{{ title }}</h5>
      <i
        v-if="state === 'watching'" class="bar" role="progressbar" :aria-valuenow="Math.floor(watched / 60)"
        aria-valuemin="0" :aria-valuemax="Math.ceil(required / 60)" :style="{ '--bar': bar, '--fill': fill }"
      ></i>
    </div>
    <i class="perf" aria-hidden="true"></i>
    <div class="stub">
      <template v-if="state === 'watching'">
        <template v-if="left > 0">
          <span class="weekday">还差</span>
          <b class="day left">{{ left }}</b>
          <span class="weekday">分钟</span>
        </template>
        <Icon v-else name="ticket" :size="24" class="earned" />
      </template>
      <template v-else>
        <b class="day">{{ day }}</b>
        <template v-if="state === 'held'">
          <span class="weekday">{{ weekday }}</span>
          <span class="stay" :title="`陪看 ${stay(watched)}`"><Icon name="clock" :size="10" />{{ stay(watched) }}</span>
        </template>
        <button
          v-else-if="state === 'makeup'" type="button" class="ui-btn small primary make" :disabled="busy"
          :aria-label="`补票：${title}`" @click="emit('makeup')"
        >
          补票<small v-if="price != null"><Icon name="shard" :size="10" />{{ price }}</small>
        </button>
        <span v-else class="gone">已错过</span>
      </template>
    </div>
    <span v-if="state === 'held' && no" class="no">NO.{{ String(no).padStart(3, "0") }}</span>
    <span v-if="stamped" class="stamp" aria-label="补票">补票</span>
  </article>
</template>

<style scoped>
.stub-card {
  --x: 88px;
  --bite: 6px;
  position: relative;
  display: flex;
  align-items: stretch;
  width: 100%;
  min-height: 70px;
  box-sizing: border-box;
  border-radius: var(--radius-l);
  background:
    radial-gradient(120% 140% at 100% 0, color-mix(in srgb, var(--c-100) 70%, transparent), transparent 60%),
    var(--surface);
  --paper: 1;
  color: var(--ink);
  filter: drop-shadow(0 1px 2px rgba(var(--shadow-rgb), 0.06)) drop-shadow(0 6px 12px rgba(var(--shadow-rgb), 0.1));
  -webkit-mask:
    radial-gradient(circle at calc(100% - var(--x)) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at calc(100% - var(--x)) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at calc(100% - var(--x)) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at calc(100% - var(--x)) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
}
.band {
  flex: none;
  width: 7px;
  margin: 9px 0 9px 8px;
  border-radius: 4px;
  background: var(--band);
}
.face {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  padding: 10px 14px 12px 11px;
}
.meta {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  min-width: 0;
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-2);
}
.kind {
  flex: none;
  padding: 3px 6px;
  border-radius: 4px;
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
  font-weight: 800;
}
.who {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.title {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 var(--fs-strong)/1.25 var(--font);
}
.perf {
  position: absolute;
  top: 9px;
  bottom: 9px;
  right: var(--x);
  width: 3px;
  margin-right: -1.5px;
  background: radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
  --paper: 1;
}
.stub {
  position: relative;
  flex: none;
  width: var(--x);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 3px;
  padding: 8px 6px 16px;
}
.day {
  position: relative;
  font: 800 24px/1 var(--font-latin);
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
}
.weekday {
  position: relative;
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-3);
}
.stay {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--coral-ink);
  font-variant-numeric: tabular-nums;
}
.no {
  position: absolute;
  right: 0;
  bottom: 5px;
  width: var(--x);
  text-align: center;
  font: 800 9px/1 var(--font-latin);
  letter-spacing: 0.16em;
  color: var(--ink-3);
  opacity: 0.8;
}
/* Made up for with shards: a round red stamp pressed on the perforation, clear of the date. */
.stamp {
  position: absolute;
  right: calc(var(--x) - 9px);
  top: 50%;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 2px solid currentColor;
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--surface), inset 0 0 0 3px currentColor;
  color: color-mix(in srgb, var(--c-700) 80%, transparent);
  font: 800 12px/1 var(--font);
  letter-spacing: 0.08em;
  transform: translateY(-50%) rotate(-14deg);
  mix-blend-mode: multiply;
  pointer-events: none;
}
/* Multiply vanishes on the night paper: the ink is lit instead. */
:root[data-theme="aulos"] .stamp {
  color: color-mix(in srgb, var(--c-400) 85%, transparent);
  mix-blend-mode: normal;
}
.landing .stamp {
  animation: stamp-down 420ms var(--ease-out) both;
}
@keyframes stamp-down {
  from {
    opacity: 0;
    transform: translateY(-50%) rotate(-24deg) scale(1.8);
  }
  60% {
    opacity: 1;
  }
}

/* Not held: the outline of the ticket, dashed. Still to make up for, its stub carries the coral 补票 key; missed for
 * good, it is faint. */
.stub-card:is(.makeup, .missed) {
  background: transparent;
  filter: none;
  outline: 1.5px dashed var(--c-400);
  outline-offset: -1.5px;
  color: var(--ink-2);
}
.stub-card:is(.makeup, .missed) .kind {
  background: none;
  padding: 0;
  color: inherit;
}
.stub-card.makeup .day {
  color: var(--ink-2);
}
.stub-card.missed {
  outline-color: var(--c-300);
  color: var(--ink-3);
  opacity: 0.6;
}
.stub-card.missed .day {
  color: var(--ink-3);
}
.gone {
  font: 800 var(--fs-label)/1 var(--font);
  color: var(--ink-3);
}
.make {
  height: 26px;
  padding: 0 8px;
  gap: 3px;
  margin-top: 2px;
}
.make small {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  font: 800 var(--fs-caption)/1 var(--font-latin);
}

/* Being watched: the bar under the title fills in the members' colours, over a coral tint; the stub counts down. */
.bar {
  position: relative;
  display: block;
  height: 5px;
  margin-top: 2px;
  border-radius: 3px;
  background: var(--c-100);
  --paper: 1;
  overflow: hidden;
}
.bar::after {
  content: "";
  position: absolute;
  inset: 0;
  background: var(--bar);
  clip-path: inset(0 calc((1 - var(--fill)) * 100%) 0 0);
  transition: clip-path 1s linear;
}
.watching .stub {
  padding-bottom: 8px;
}
.day.left,
.earned {
  color: var(--coral-ink);
}
.calm .bar::after {
  transition: none;
}
.calm.landing .stamp {
  animation: none;
}
</style>
