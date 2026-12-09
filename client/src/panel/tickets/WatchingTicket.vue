<script setup lang="ts">
// A broadcast on now whose ticket is being earned, at the top of the folder: its progress counts on between the
// folder's reads (useWatchedSeconds.ts), as the schedule's card does. Once earned it goes, and the ticket is in the list.
import type { TicketProgress } from "../../stores/tickets";
import type { WatchingEntry } from "./folder";
import FolderTicket from "./FolderTicket.vue";
import { useWatchedSeconds } from "./useWatchedSeconds";

const props = defineProps<{
  entry: WatchingEntry;
  kind: string;
  names: string;
  progress: TicketProgress;
  active: boolean;
}>();

const watched = useWatchedSeconds(() => props.progress, () => props.entry.end, () => props.active);
</script>

<template>
  <FolderTicket
    state="watching" :kind="kind" :names="names" :title="entry.title" :members="entry.members" :date="entry.date"
    :watched="watched" :required="progress.required"
  />
</template>
