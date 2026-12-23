<script setup lang="ts">
// The next broadcast (下一场), or the one on now, under the small calendar: its member at the keyboard, when it is and
// its title, in a cell like the week's (WeekAgenda.vue).
import { computed } from "vue";
import type { CalendarEventItem, CalendarMember } from "../../calendar/types";
import { liveTitle } from "../../calendar/title";
import { settings } from "../../stores/settings";
import { splitTag } from "./memberLook";
import MemberFace from "./MemberFace.vue";
import {
  formatScheduleTime, formatShortDate, getTicketState, isPreLive, memberNameForId, shiftDateKey, shownMemberIds, toScheduleDateKey,
} from "./scheduleView";

const props = defineProps<{
  event: CalendarEventItem & { startAt: number };
  /** The member shown, one of the broadcast's. */
  face: string;
  members: Readonly<Record<string, CalendarMember>>;
  todayKey: string;
  nowSec: number;
}>();

const on = computed(() => getTicketState(props.event, props.nowSec, settings.scheduleZone) === "live" && !isPreLive(props.event, props.nowSec, settings.scheduleZone));
const day = computed(() => {
  const date = toScheduleDateKey(props.event.startAt, settings.scheduleZone);
  return date === props.todayKey ? "" : date === shiftDateKey(props.todayKey, 1) ? "明天" : formatShortDate(date);
});
const who = computed(() => {
  const ids = shownMemberIds(props.event.memberIds);
  return ids.length > 2 ? "A-SOUL" : ids.map((id) => memberNameForId(id, props.members)).join("、");
});
const title = computed(() => splitTag(liveTitle(props.event.title, props.event.label)).rest);
</script>

<template>
  <button type="button" class="next" :class="{ on }" :title="title">
    <span class="pet" aria-hidden="true"><MemberFace :id="face" :key="face" /></span>
    <span class="words">
      <span class="by"><b class="label">{{ on ? "正在播" : "下一场" }}</b><span class="who">{{ who }}</span><span v-if="day">{{ day }}</span></span>
      <span class="when"><b>{{ formatScheduleTime(event.startAt, settings.scheduleZone) }}</b><span class="title">{{ title }}</span></span>
    </span>
  </button>
</template>

<style scoped>
.next {
  --face: 56px;
  display: flex;
  gap: 9px;
  width: 100%;
  height: var(--face);
  padding: 0 8px 0 0;
  border: 0;
  border-radius: 11px;
  background: color-mix(in srgb, var(--c-100) 62%, var(--surface));
  font: inherit;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}
.next:focus-visible {
  outline: 2px solid var(--c-400);
  outline-offset: 1px;
}
.next.on {
  box-shadow: 0 0 0 2px var(--c-500);
}
/* Cut by the cell, as in the week. */
.pet {
  flex: none;
  display: flex;
  overflow: hidden;
  border-radius: 11px 0 0 11px;
}
.pet > .member-face {
  justify-content: center;
  width: calc(var(--face) * 1.1);
  height: var(--face);
  background: color-mix(in srgb, var(--m) 20%, var(--surface));
}
.pet > .member-face :deep(svg) {
  flex: none;
  width: calc(var(--face) * 1.18);
  transform-origin: 50% 100%;
  transition: scale var(--dur-release) var(--ease-spring);
}
.next:hover .member-face :deep(svg) {
  scale: 1.06;
}
.words {
  flex: 1;
  min-width: 0;
  align-self: center;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.by,
.when {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
  white-space: nowrap;
}
.label {
  font-weight: 800;
  color: var(--coral-ink);
}
.who,
.title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.when > b {
  font: 800 19px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.title {
  font: 800 var(--fs-body)/1.2 var(--font);
  color: var(--ink);
}
.next:hover .title {
  color: var(--coral-ink);
}
:root[data-theme="aulos"] .next {
  background: color-mix(in srgb, #fff 7%, var(--surface));
}
:root[data-theme="aulos"] .pet > .member-face {
  background: color-mix(in srgb, var(--m) 40%, #3a3a42);
}
@media (prefers-reduced-motion: reduce) {
  .pet > .member-face :deep(svg) {
    transition: none;
  }
}
</style>
