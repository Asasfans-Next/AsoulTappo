<script setup lang="ts">
// One ticket of the album, upright like a printed concert ticket: the face with the broadcast's type, its members and
// its title, a perforation between two bites, and the stub with the date and the ticket's number. A ticket is a real
// object, so it keeps its white paper in default and dark looks (`theme-keep`) and turns into a warm-ivory circus
// admission ticket with a velvet stub and rose-gold lettering under the circus look; the album (TicketFolder.vue) tilts
// it a little and sets it straight under the pointer. Being earned (WatchingTicket.vue), it has no number yet.
import { computed } from "vue";
import type { LiveTicketMember } from "../../net/api";
import { ticketMemberColor, ticketMemberName } from "../../stores/tickets";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Icon from "../../ui/Icon.vue";
import { DEFAULT_CALENDAR_MEMBERS } from "../../calendar/types";
import { GROUP_BAR_BG, isGroupStream, shownMemberIds, WEEKDAY_NAMES, weekdayOfDateKey } from "../schedule/scheduleView";

const props = withDefaults(defineProps<{
  kind: string;
  title: string;
  members: readonly LiveTicketMember[];
  /** "YYYY-MM-DD". */
  date: string;
  /** Seconds stayed with it. */
  watched?: number;
  /** The ticket's number; none while it is being earned. */
  no?: number;
  /** Made up for with shards. */
  madeUp?: boolean;
}>(), { watched: 0, no: 0, madeUp: false });

/** The three members of a group stream stand for it, by name as A-SOUL. */
const GROUP_IDS: readonly LiveTicketMember[] = ["diana", "eileen", "bella"];
const group = computed(() => isGroupStream(props.members));
const shown = computed(() => (group.value ? GROUP_IDS : shownMemberIds(props.members) as readonly LiveTicketMember[]));
const avatars = computed(() => shown.value
  .map((id) => DEFAULT_CALENDAR_MEMBERS[id]?.characterId)
  .filter((c): c is string => !!c)
  .slice(0, 3));
/** Each name after a bar of its colour, as the schedule's member keys have them. */
const names = computed(() => group.value
  ? [{ id: "asoul", name: "A-SOUL", bar: GROUP_BAR_BG }]
  : shown.value.map((id) => ({ id, name: ticketMemberName(id), bar: ticketMemberColor(id) })));
const day = computed(() => props.date.slice(5).replace("-", "."));
const weekday = computed(() => WEEKDAY_NAMES[weekdayOfDateKey(props.date)]);
/** How long it stayed: 1:05 for an hour and five minutes, 42' under an hour. */
const stay = computed(() => {
  const h = Math.floor(props.watched / 3600), m = Math.floor((props.watched % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")}` : `${m}'`;
});
</script>

<template>
  <article class="ticket theme-keep">
    <div class="face">
      <p class="top">
        <span v-if="kind" class="kind">{{ kind }}</span>
        <span class="avas" aria-hidden="true">
          <CharacterAvatar v-for="c in avatars" :key="c" :character="c" :size="22" class="ava" />
        </span>
      </p>
      <p class="who">
        <span v-for="n in names" :key="n.id" class="name"><i :style="{ background: n.bar }" aria-hidden="true"></i>{{ n.name }}</span>
      </p>
      <h5 class="title" :title="title">{{ title }}</h5>
    </div>
    <i class="perf" aria-hidden="true"></i>
    <div class="stub">
      <p class="when"><b class="day">{{ day }}</b><span class="weekday">{{ weekday }}</span></p>
      <p v-if="no" class="mark">
        <span class="no">NO.{{ String(no).padStart(3, "0") }}</span>
        <span v-if="madeUp" class="made-up">补票</span>
        <span v-else class="stay" :title="`陪看 ${stay}`"><Icon name="clock" :size="10" />{{ stay }}</span>
      </p>
    </div>
  </article>
</template>

<style scoped>
/* The face is a fixed height so every ticket of the album is the same size; the bites sit on the perforation. */
.ticket {
  --face-h: 106px;
  --bite: 7px;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  box-sizing: border-box;
  border-radius: var(--radius-m);
  background:
    radial-gradient(140% 90% at 100% 0, color-mix(in srgb, var(--c-100) 75%, transparent), transparent 62%),
    var(--surface);
  --paper: 1;
  color: var(--ink);
  -webkit-mask:
    radial-gradient(circle at 0 var(--face-h), transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at 100% var(--face-h), transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at 0 var(--face-h), transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at 100% var(--face-h), transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
}
p {
  margin: 0;
}
.face {
  height: var(--face-h);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 11px 0;
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 22px;
}
.kind {
  padding: 3px 6px;
  border-radius: 4px;
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
  font: 800 var(--fs-caption)/1 var(--font);
  white-space: nowrap;
}
.avas {
  display: flex;
  margin-left: auto;
}
.ava + .ava {
  margin-left: -7px;
}
.ava {
  box-shadow: 0 0 0 2px var(--surface);
  border-radius: 50%;
}
.who {
  display: flex;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-2);
}
.name {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.name i {
  width: 3px;
  height: 11px;
  border-radius: 2px;
}
.title {
  margin: 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  font: 800 var(--fs-body)/1.35 var(--font);
  word-break: break-all;
}
/* A row of holes from bite to bite. */
.perf {
  position: absolute;
  left: calc(var(--bite) + 4px);
  right: calc(var(--bite) + 4px);
  top: var(--face-h);
  height: 3px;
  margin-top: -1.5px;
  background: radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px) 0 50% / 6px 3px repeat-x;
  --paper: 1;
}
.stub {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 6px;
  padding: 11px 11px 10px;
  background: color-mix(in srgb, var(--c-50) 70%, transparent);
  --paper: 1;
}
.when {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.day {
  font: 800 24px/1 var(--font-latin);
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
}
.weekday {
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-3);
}
.mark {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
}
.no {
  font: 800 10px/1 var(--font-latin);
  letter-spacing: 0.14em;
  color: var(--ink-3);
}
.stay {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--coral-ink);
  font-variant-numeric: tabular-nums;
}
/* Made up for with shards: said on the stub, upright, in the coral of the tags. */
.made-up {
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
  font: 800 10px/1 var(--font);
}
:root[data-theme="circus"] .ticket {
  background:
    radial-gradient(140% 90% at 100% 0, color-mix(in srgb, var(--c-100) 55%, transparent), transparent 62%),
    var(--surface);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .kind {
  background: var(--c-100);
  color: var(--coral-ink);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .perf {
  z-index: 1;
  background: radial-gradient(circle, var(--rose-gold-edge) 1.1px, transparent 1.5px) 0 50% / 6px 3px repeat-x;
}
:root[data-theme="circus"] .stub {
  background: var(--velvet-band);
  --paper: 0;
  border-radius: 0 0 var(--radius-m) var(--radius-m);
  box-shadow:
    inset 1px 0 0 var(--rose-gold-edge),
    inset -1px 0 0 var(--rose-gold-edge),
    inset 0 -1px 0 var(--rose-gold-edge),
    var(--velvet-band-rim);
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .day {
  background: var(--rose-gold);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
:root[data-theme="circus"] .weekday,
:root[data-theme="circus"] .no,
:root[data-theme="circus"] .stay {
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .made-up {
  background: color-mix(in srgb, var(--rose-gold-ink) 16%, transparent);
  --paper: 0;
  color: var(--rose-gold-ink);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
</style>
