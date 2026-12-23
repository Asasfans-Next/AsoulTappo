<script setup lang="ts">
// One ticket of the album. What it is printed as follows the broadcast (shape.ts), so a wall of them is told apart at a
// glance: a cinema ticket, a slip off a roll, a wide one with everybody on it, or a gala ticket on the show's key visual.
// Each says the same four things in the same order: who, what, which day, and how long the save stayed. A ticket is a
// real object, so it keeps its white paper in default and dark looks (`theme-keep`) and turns warm ivory with a
// rose-gold edge under the circus look; the album (TicketFolder.vue) tilts it a little and sets it straight under the
// pointer. Being earned (WatchingTicket.vue), it does not say how long yet.
import { computed } from "vue";
import type { LiveTicketMember, LiveTicketType } from "../../net/api";
import { ticketMemberName } from "../../stores/tickets";
import { faceIds, memberLook, splitProgramme, splitTag, stayText } from "../schedule/memberLook";
import MemberFace from "../schedule/MemberFace.vue";
import { WEEKDAY_NAMES, weekdayOfDateKey } from "../schedule/scheduleView";
import { showArt } from "../schedule/showArt";
import { ticketShape } from "./shape";

const props = withDefaults(defineProps<{
  type: LiveTicketType;
  kind: string;
  title: string;
  members: readonly LiveTicketMember[];
  /** "YYYY-MM-DD". */
  date: string;
  /** Seconds stayed with it; none while it is being earned. */
  watched?: number;
  /** Made up for with shards. */
  madeUp?: boolean;
}>(), { watched: undefined, madeUp: false });

const shape = computed(() => ticketShape(props));
const art = computed(() => showArt(props.title, props.date));
const faces = computed(() => faceIds(props.members).map((id) => ({ id, color: memberLook([id]).wash })));
/** The title apart from its programme's name and its own tag (3D, 歌舞), which says the kind better where it has one. */
const parts = computed(() => {
  const { programme, name } = splitProgramme(splitTag(props.title).rest);
  const { tag, rest } = splitTag(name);
  return { programme, name: rest, kind: splitTag(props.title).tag || tag || props.kind };
});
const who = computed(() => (faces.value.length > 2 ? "A-SOUL" : faces.value.map((f) => ticketMemberName(f.id as LiveTicketMember)).join("、")));
/** By the title of a ticket whose picture does not say who and what kind already: the programme's own name if it has one. */
const over = computed(() => parts.value.programme || [who.value, parts.value.kind].filter(Boolean).join(" · "));
const day = computed(() => props.date.slice(5).replace("-", "."));
const weekday = computed(() => WEEKDAY_NAMES[weekdayOfDateKey(props.date)]);
const stay = computed(() => (props.madeUp ? "补票" : props.watched === undefined ? "" : `观看 ${stayText(props.watched)}`));
</script>

<template>
  <article class="ticket theme-keep" :class="shape" :style="faces.length === 1 ? { '--m': faces[0]!.color } : undefined">
    <template v-if="shape === 'gala' && art">
      <img class="kv" :src="art.wide" alt="" draggable="false" />
      <img v-if="art.title" class="lettering" :src="art.title" :alt="parts.name" draggable="false" />
      <div class="gala-stub">
        <span>{{ art.occasion }}</span><b class="day">{{ day }}</b><span>{{ weekday }}</span>
        <span v-if="stay" class="stay">{{ stay }}</span>
      </div>
    </template>
    <template v-else>
      <p v-if="shape === 'slip'" class="slip-head">
        <span>{{ who }}<br />{{ kind }}</span>
        <MemberFace v-for="f in faces" :id="f.id" :key="f.id" />
      </p>
      <div v-else class="art" :class="{ one: faces.length === 1 }">
        <span v-for="f in faces" :key="f.id" class="pane" :style="{ '--m': f.color }">
          <span v-if="faces.length === 1" class="name">{{ who }}<small>{{ parts.kind }}</small></span>
          <MemberFace :id="f.id" detail />
        </span>
      </div>
      <div class="body">
        <small v-if="faces.length !== 1" class="over">{{ over }}</small>
        <h5 class="title" :title="title">{{ parts.name }}</h5>
        <p class="when"><b class="day">{{ day }}</b><span>{{ weekday }}</span></p>
        <p class="stay">{{ stay }}</p>
      </div>
    </template>
  </article>
</template>

<style scoped>
.ticket {
  --art-h: 82px;
  --bite: 6px;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  border-radius: var(--radius-m);
  background: var(--surface);
  --paper: 1;
  color: var(--ink);
  overflow: hidden;
}
p {
  margin: 0;
}
/* ---- A cinema ticket, and the wide one with everybody: the faces on a breath of their colours, which are full only along
 *      the top edge, over the words, and bitten at the fold. The album is a wall of these: a gala ticket is the one that shines. */
.film,
.crew {
  -webkit-mask:
    radial-gradient(circle at 0 var(--art-h), transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at 100% var(--art-h), transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at 0 var(--art-h), transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at 100% var(--art-h), transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
}
.art {
  flex: none;
  display: flex;
  height: var(--art-h);
}
.pane {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  border-top: 4px solid var(--m);
  background: color-mix(in srgb, var(--m) 16%, var(--surface));
  overflow: hidden;
}
.pane > .member-face {
  width: min(82px, 96%);
}
.one .pane {
  justify-content: flex-end;
}
.one .pane > .member-face {
  width: 86px;
  margin-right: -4px;
}
.name {
  position: absolute;
  left: 10px;
  top: 8px;
  font: 800 var(--fs-strong)/1.2 var(--font);
}
.name small {
  display: block;
  font: 700 var(--fs-label)/1.3 var(--font);
}
.body {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 9px 11px 10px;
}
.over {
  font: 700 var(--fs-label)/1.3 var(--font);
  color: var(--ink-2);
}
.title {
  margin: 0;
  min-height: 2.6em;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  font: 800 15px/1.3 var(--font);
  word-break: break-word;
}
.over + .title {
  min-height: 1.3em;
  -webkit-line-clamp: 1;
  line-clamp: 1;
  font-size: var(--fs-number);
}
.when {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  margin-top: auto;
  padding-top: 8px;
  background: radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px) 0 0 / 6px 3px repeat-x;
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
}
.day {
  font: 800 24px/1 var(--font-latin);
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.stay {
  min-height: 1.2em;
  margin-top: 5px;
  font: 700 var(--fs-label)/1.2 var(--font);
  color: var(--ink-2);
}
/* ---- A slip off a roll, torn at both ends. */
.slip {
  --tooth: 9px;
  border-radius: 0;
  padding: 7px 0;
  -webkit-mask:
    conic-gradient(from 135deg at top, transparent, #000 1deg 89deg, transparent 90deg) 50% 0 / var(--tooth) 51% repeat-x,
    conic-gradient(from -45deg at bottom, transparent, #000 1deg 89deg, transparent 90deg) 50% 100% / var(--tooth) 51% repeat-x;
  mask:
    conic-gradient(from 135deg at top, transparent, #000 1deg 89deg, transparent 90deg) 50% 0 / var(--tooth) 51% repeat-x,
    conic-gradient(from -45deg at bottom, transparent, #000 1deg 89deg, transparent 90deg) 50% 100% / var(--tooth) 51% repeat-x;
}
.slip-head {
  flex: none;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  height: calc(var(--art-h) - 7px);
  padding: 0 8px 0 11px;
  font: 800 var(--fs-strong)/1.3 var(--font);
}
.slip-head > span:first-child {
  align-self: center;
}
.slip-head > .member-face {
  width: 72px;
}
.slip .body {
  padding-bottom: 4px;
}
/* ---- A gala ticket: the show's key visual across the album, its date on a deep red stub, edged in gold. */
.gala {
  height: 158px;
  border-radius: 14px;
  background: #5E121E;
  --paper: 0;
  color: #FFE9C4;
}
.gala::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 2px #E5B872;
  pointer-events: none;
}
.kv {
  position: absolute;
  inset: 0 116px 0 0;
  width: calc(100% - 116px);
  height: 100%;
  object-fit: cover;
  object-position: 46% 18%;
}
.lettering {
  position: absolute;
  left: 10px;
  bottom: 8px;
  width: 128px;
  filter: drop-shadow(0 2px 5px rgb(48 6 12 / 0.9));
}
.gala-stub {
  position: absolute;
  inset: 0 0 0 auto;
  width: 116px;
  box-sizing: border-box;
  padding: 0 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: radial-gradient(circle, #E5B872 1.1px, transparent 1.5px) 0 0 / 3px 6px repeat-y, #5E121E;
  font: 700 var(--fs-label)/1.2 var(--font);
  text-align: center;
}
.gala-stub .day {
  font-size: 36px;
  color: inherit;
}
.gala-stub .stay {
  margin: 0;
  color: inherit;
}
:root[data-theme="circus"] .ticket:is(.film, .crew) {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .when {
  background-image: radial-gradient(circle, var(--rose-gold-edge) 1.1px, transparent 1.5px);
}
</style>
