<script lang="ts">
export const TICKET_WIDTH = 254;
export const TICKET_HEIGHT = 78;
</script>

<script setup lang="ts">
import { computed, watch } from "vue";
import { dismissTicketNotice, ticketMemberColor, ticketMemberName, ticketNotice } from "../stores/tickets";
import { openPanel, type Page } from "../stores/ui";
import PetBubble from "./PetBubble.vue";

const props = defineProps<{ shift: number; below: boolean; paused?: boolean }>();
const visibleId = computed(() => props.paused ? undefined : ticketNotice.value?.eventId);
// TODO: point this to the ticket folder when navigation is connected.
const TICKET_PAGE: Page | undefined = undefined;
const SHOW_MS = 5000;

watch(visibleId, (id, _previous, onCleanup) => {
  if (!id) return;
  const timer = setTimeout(() => dismissTicketNotice(id), SHOW_MS);
  onCleanup(() => clearTimeout(timer));
}, { immediate: true });

function openTicketFolder() {
  if (!visibleId.value) return;
  dismissTicketNotice(visibleId.value);
  openPanel(TICKET_PAGE);
}
</script>

<template>
  <PetBubble :open="!!visibleId" :width="TICKET_WIDTH" :shift="shift" :below="below">
    <button v-if="ticketNotice" type="button" class="ticket" @click="openTicketFolder">
      <span class="face">
        <span class="members">
          <span v-for="id in ticketNotice.memberIds" :key="id" class="member"
            :style="{ '--member': ticketMemberColor(id) }">{{ ticketMemberName(id) }}</span>
        </span>
        <strong class="title" :title="ticketNotice.title">{{ ticketNotice.title }}</strong>
      </span>
      <span class="stub">
        <strong>获得票根</strong>
        <time :datetime="ticketNotice.date">{{ ticketNotice.date }}</time>
      </span>
    </button>
  </PetBubble>
</template>

<style scoped>
.ticket {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  width: 100%;
  min-height: 54px;
  padding: 0;
  border: 1px solid var(--c-200);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font: 700 var(--fs-label)/1.3 var(--font);
  text-align: left;
  cursor: pointer;
}
.ticket:hover, .ticket:focus-visible { border-color: var(--c-600); }
.face, .stub { display: grid; align-content: center; gap: 5px; min-width: 0; padding: 6px 8px; }
.members { display: flex; gap: 5px; overflow: hidden; }
.member { border-bottom: 2px solid var(--member); white-space: nowrap; }
.title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stub { border-left: 1px dashed var(--c-300); color: var(--coral-ink); }
.stub time { color: var(--ink-2); font-variant-numeric: tabular-nums; }
</style>
