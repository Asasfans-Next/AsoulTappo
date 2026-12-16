<script lang="ts">
export const TICKET_WIDTH = 236;
export const TICKET_HEIGHT = 74;
</script>

<script setup lang="ts">
// A live ticket just earned, over the pet: its stub slides up out of a slot as a ticket machine gives it, in the
// colours of its members, with the date on the part kept. It goes by itself after a while; pressed, it opens the
// schedule page on the save's tickets (panel/tickets/TicketFolder.vue).
import { computed, watch } from "vue";
import { resolveMemberStripe } from "../panel/schedule/scheduleView";
import { dismissTicketNotice, ticketDate, ticketMemberName, ticketNotice, ticketTypeLabels } from "../stores/tickets";
import { reducedMotion } from "../stores/theme";
import { openPanel } from "../stores/ui";
import PetBubble from "./PetBubble.vue";

const props = defineProps<{ shift: number; below: boolean; paused?: boolean }>();
const visibleId = computed(() => props.paused ? undefined : ticketNotice.value?.eventId);
const SHOW_MS = 6000;

watch(visibleId, (id, _previous, onCleanup) => {
  if (!id) return;
  const timer = setTimeout(() => dismissTicketNotice(id), SHOW_MS);
  onCleanup(() => clearTimeout(timer));
}, { immediate: true });

function openTicketFolder() {
  if (!visibleId.value) return;
  dismissTicketNotice(visibleId.value);
  openPanel("schedule", { view: "tickets" });
}
const day = (date: string) => date.slice(5).replace("-", ".");
</script>

<template>
  <PetBubble :open="!!visibleId" :width="TICKET_WIDTH" :shift="shift" :below="below">
    <button
      v-if="ticketNotice" :key="ticketNotice.eventId" type="button" class="ticket" :class="{ calm: reducedMotion }"
      :style="{ '--band': resolveMemberStripe(ticketNotice.memberIds, false) }" :aria-label="`获得票根：${ticketNotice.title}`"
      @click="openTicketFolder"
    >
      <span class="paper">
        <i class="band" aria-hidden="true"></i>
        <span class="face">
          <span class="meta">
            <b class="got">票根 +1</b>
            <span class="who">{{ ticketTypeLabels[ticketNotice.type] }} · {{ ticketNotice.memberIds.map(ticketMemberName).join(" · ") }}</span>
          </span>
          <span class="title">{{ ticketNotice.title }}</span>
        </span>
        <i class="perf" aria-hidden="true"></i>
        <time class="day" :datetime="ticketDate(ticketNotice)">{{ day(ticketDate(ticketNotice)) }}</time>
      </span>
    </button>
  </PetBubble>
</template>

<style scoped>
.ticket {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
  /* The slot it comes out of. */
  overflow: hidden;
}
.paper {
  --x: 62px;
  --bite: 5px;
  position: relative;
  display: flex;
  align-items: stretch;
  min-height: 56px;
  border-radius: var(--radius-m);
  background: var(--surface);
  --paper: 1;
  color: var(--ink);
  -webkit-mask:
    radial-gradient(circle at calc(100% - var(--x)) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at calc(100% - var(--x)) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at calc(100% - var(--x)) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at calc(100% - var(--x)) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
  animation: print 620ms var(--ease-out) both;
}
@keyframes print {
  from {
    transform: translateY(70%);
    opacity: 0;
  }
  35% {
    opacity: 1;
  }
}
.calm .paper {
  animation: none;
}
.ticket:hover .paper {
  background: color-mix(in srgb, var(--c-50) 60%, var(--surface));
}
.ticket:focus-visible {
  outline: 2px solid var(--c-500);
  outline-offset: 1px;
  border-radius: var(--radius-m);
}
.band {
  flex: none;
  width: 5px;
  margin: 8px 0 8px 7px;
  border-radius: 3px;
  background: var(--band);
}
.face {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  padding: 7px 10px 8px 9px;
}
.meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-2);
}
.got {
  flex: none;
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
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 var(--fs-body)/1.25 var(--font);
}
.perf {
  position: absolute;
  top: 7px;
  bottom: 7px;
  right: var(--x);
  width: 3px;
  margin-right: -1.5px;
  background: radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
}
.day {
  flex: none;
  width: var(--x);
  display: grid;
  place-items: center;
  font: 800 19px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

:root[data-theme="circus"] .band { background: var(--velvet-band); }
:root[data-theme="circus"] .perf {
  background: radial-gradient(circle, var(--rose-gold-edge) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
}
</style>
