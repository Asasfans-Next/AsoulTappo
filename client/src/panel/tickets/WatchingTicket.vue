<script setup lang="ts">
// A broadcast on now whose ticket is being earned, at the end of the album: the ticket stands where the others do and
// comes out of a slot as the minutes are stayed, its top showing from the start and the whole of it once they are all
// stayed. The cell is a ticket's height from the start, so the album does not move. Its progress counts on between the
// folder's reads (useWatchedSeconds.ts), as the schedule's card does. Once the server has it earned it goes, and the
// ticket is in the album.
import { computed } from "vue";
import { reducedMotion } from "../../stores/theme";
import type { TicketProgress } from "../../stores/tickets";
import Icon from "../../ui/Icon.vue";
import type { LiveTicketType } from "../../net/api";
import type { WatchingEntry } from "./folder";
import FolderTicket from "./FolderTicket.vue";
import { useWatchedSeconds } from "./useWatchedSeconds";

const props = defineProps<{
  entry: WatchingEntry;
  type: LiveTicketType;
  kind: string;
  progress: TicketProgress;
  active: boolean;
}>();

const watched = useWatchedSeconds(() => props.progress, () => props.entry.end, () => props.active);
const fill = computed(() => (props.progress.required > 0 ? Math.min(1, watched.value / props.progress.required) : 0));
const left = computed(() => Math.ceil(Math.max(0, props.progress.required - watched.value) / 60));
/** The part of the ticket out of the slot: an edge from the start, all of it at the end. */
const out = computed(() => 0.14 + 0.86 * fill.value);
</script>

<template>
  <div
    class="slot" :class="{ calm: reducedMotion, done: left === 0 }" role="progressbar"
    :aria-label="`正在观看：${entry.title}`" aria-valuemin="0" :aria-valuemax="Math.ceil(progress.required / 60)"
    :aria-valuenow="Math.floor(watched / 60)"
  >
    <div class="feed" :style="{ '--out': out }">
      <FolderTicket :type="type" :kind="kind" :title="entry.title" :members="entry.members" :date="entry.date" />
      <i class="mouth" aria-hidden="true"></i>
    </div>
    <p class="note" :style="{ '--out': out }">
      <Icon :name="left ? 'clock' : 'ticket'" :size="12" />
      <span v-if="left">还差 <b>{{ left }}</b> 分钟</span>
      <span v-else>陪满了</span>
    </p>
  </div>
</template>

<style scoped>
/* Room under the ticket for the line under the slot once the ticket is all out. */
.slot {
  position: relative;
  padding-bottom: 24px;
}
/* The ticket in its place; the part still in the slot is cut off at the slot's edge. */
.feed {
  position: relative;
  filter: drop-shadow(0 1px 1px rgba(var(--shadow-rgb), 0.1)) drop-shadow(0 4px 8px rgba(var(--shadow-rgb), 0.08));
}
.feed > :deep(.ticket) {
  clip-path: inset(0 0 calc((1 - var(--out)) * 100%) 0);
  transition: clip-path 1s linear;
}
/* The slot the ticket comes out of: a dark step of the ramp, sunk into the page. */
.mouth {
  position: absolute;
  left: -3px;
  right: -3px;
  top: calc(var(--out) * 100% - 4px);
  height: 8px;
  border-radius: 4px;
  background: var(--c-200);
  --paper: 1;
  box-shadow: inset 0 2px 3px rgba(var(--shadow-rgb), 0.18);
  transition: top 1s linear;
}
:root[data-theme="circus"] .mouth {
  background: var(--velvet);
  --paper: 0;
  box-shadow: inset 0 2px 3px rgba(var(--c-900-rgb), 0.45), 0 0 0 1px var(--rose-gold-edge);
}
/* How long is left, just under the slot. */
.note {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(var(--out) * (100% - 24px) + 10px);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin: 0;
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--coral-ink);
  transition: top 1s linear;
}
.note b {
  font: 800 var(--fs-label)/1 var(--font-latin);
}
.calm .feed > :deep(.ticket),
.calm .mouth,
.calm .note {
  transition: none;
}
</style>
