<script setup lang="ts">
// The two sides of an event on the official photocards' page: its box of photocards and its signed poster, each with how
// much of it the save holds. Only where the event has both.
import { computed } from "vue";
import { decodeBits, getPoster, pieceCount } from "../../posters";
import { photoItems } from "../../photocards";
import { photoView } from "../../stores/photocards";
import { posterState } from "../../stores/posters";
import type { EventSide } from "./shop";

const props = defineProps<{
  series: string;
  poster: string;
  side: EventSide;
  disabled?: boolean;
  /** On a key visual: clear keys over its dark (`.on-poster`). */
  staged?: boolean;
}>();
const emit = defineEmits<{ pick: [side: EventSide] }>();

const cards = computed(() => {
  const items = photoItems(props.series), owned = photoView(props.series).owned;
  return { got: items.filter((i) => owned.has(i.id)).length, of: items.length };
});
const pieces = computed(() => {
  const p = getPoster(props.poster);
  if (!p) return { got: 0, of: 0 };
  const n = pieceCount(p), save = posterState.value?.[props.poster];
  return { got: save ? save.have ?? decodeBits(save.bits, n).reduce((a, b) => a + b, 0) : 0, of: n };
});
const sides = computed(() => [
  { id: "box" as const, label: "小卡", ...cards.value },
  { id: "poster" as const, label: "海报", ...pieces.value },
]);
</script>

<template>
  <div class="event-sides" role="tablist" aria-label="小卡和海报">
    <button
      v-for="s in sides" :key="s.id" type="button" role="tab" class="ui-tab small side" :class="{ on: s.id === side, 'on-poster': staged }"
      :aria-selected="s.id === side" :disabled="disabled && s.id !== side" @click="s.id !== side && emit('pick', s.id)"
    >
      {{ s.label }}<i class="count"><b>{{ s.got }}</b>/{{ s.of }}</i>
    </button>
  </div>
</template>

<style scoped>
.event-sides {
  display: flex;
  gap: 8px;
}
.count {
  font: 700 var(--fs-label)/1 var(--font-latin);
  font-style: normal;
  opacity: 0.72;
  font-variant-numeric: tabular-nums;
}
.count b {
  font-weight: 800;
}
</style>
