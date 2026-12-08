<script setup lang="ts">
// The event's title between keys to the event before and after it, round, so that the title itself says there are more
// (the key by the pools' keys shows them all, EventsKey.vue). With one event, the title alone.
import { computed } from "vue";
import { manifest } from "../../manifest";
import Icon from "../../ui/Icon.vue";
import { eventIds, shopSeries, stepEvent } from "./shop";

defineProps<{
  /** It lies on a key visual (`.on-poster`). */
  onPoster?: boolean;
  disabled?: boolean;
  /** The key visual is seen by itself: the keys are out of the way, the title is not. */
  away?: boolean;
}>();

const nameOf = (by: 1 | -1): string => {
  const ids = eventIds.value, at = ids.indexOf(shopSeries.value);
  const id = ids[(at + by + ids.length) % ids.length] ?? "";
  return manifest.photocards.find((s) => s.id === id)?.name ?? id;
};
const many = computed(() => eventIds.value.length > 1);
</script>

<template>
  <div class="event-step" :class="{ many, away }">
    <button
      v-if="many" type="button" class="ui-tab small step" :class="{ 'on-poster': onPoster }" :disabled="disabled" :inert="away"
      :aria-label="`上一场：${nameOf(-1)}`" :title="nameOf(-1)" @click="stepEvent(-1)"
    >
      <Icon name="back" :size="15" />
    </button>
    <slot />
    <button
      v-if="many" type="button" class="ui-tab small step" :class="{ 'on-poster': onPoster }" :disabled="disabled" :inert="away"
      :aria-label="`下一场：${nameOf(1)}`" :title="nameOf(1)" @click="stepEvent(1)"
    >
      <Icon name="forward" :size="15" />
    </button>
  </div>
</template>

<style scoped>
.event-step {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
/* The title gives way to the keys beside it. */
.event-step :slotted(*) {
  flex: 0 1 auto;
  min-width: 0;
}
.step {
  flex: none;
  width: 28px;
  padding: 0;
  justify-content: center;
  /* Back after the key visual was seen by itself, as the pools' keys come back (PhotoStage.vue). */
  transition: opacity 420ms var(--ease-out) 620ms;
}
.away .step {
  opacity: 0;
  transition: opacity 240ms var(--ease-out);
}
</style>
