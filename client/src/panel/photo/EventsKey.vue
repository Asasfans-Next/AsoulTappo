<script setup lang="ts">
// The key to every event of the official photocards' page (EventPicker.vue), by the pools' keys. It is marked while an
// event was never on show.
import Icon from "../../ui/Icon.vue";
import { eventIds, eventsFresh } from "./shop";

defineProps<{
  /** It lies on a key visual (`.on-poster`). */
  onPoster?: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <span class="events-key-wrap">
    <button
      type="button" class="ui-tab small events-key" :class="{ 'on-poster': onPoster }" :disabled="disabled" aria-haspopup="dialog"
      :aria-label="eventsFresh ? `全部演出 ${eventIds.length} 场，有没看过的` : `全部演出 ${eventIds.length} 场`" @click="emit('open')"
    >
      <Icon name="ticket" :size="14" />全部演出<i class="n">{{ eventIds.length }}</i>
      <i v-if="eventsFresh" class="fresh" aria-hidden="true"></i>
    </button>
  </span>
</template>

<style scoped>
.events-key-wrap {
  position: relative;
  display: inline-flex;
  margin-bottom: 3px;
}
.events-key {
  position: relative;
}
.events-key .n {
  font: 800 var(--fs-label)/1 var(--font-latin);
  font-style: normal;
  opacity: 0.72;
}
/* As the pools' keys mark what is new (PoolTabs.vue): a dot at its corner. */
.fresh {
  position: absolute;
  top: -3px;
  right: -3px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--c-500);
  box-shadow: 0 0 0 2px #fff;
}
.on-poster .fresh {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--poster-dark, #150d2e) 70%, transparent), 0 0 8px rgb(255 255 255 / 0.5);
}
:root[data-theme="circus"] .fresh {
  background: var(--c-700);
  box-shadow: 0 0 0 2px var(--surface);
}
</style>
