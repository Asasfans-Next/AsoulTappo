<script setup lang="ts" generic="T">
// A member shelf holds one complete row of cards and expands in place to show the remaining rows.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Shelf from "./Shelf.vue";

const props = defineProps<{ title: string; items: readonly T[]; minWidth: number }>();
const grid = ref<HTMLElement>();
const width = ref(0);
const expanded = ref(false);
const gap = 14;
const columns = computed(() => Math.max(1, Math.floor((width.value + gap) / (props.minWidth + gap))));
const resize = new ResizeObserver(([entry]) => { width.value = entry.contentRect.width; });
onMounted(() => { if (grid.value) resize.observe(grid.value); });
onBeforeUnmount(() => resize.disconnect());
</script>

<template>
  <Shelf :title="title">
    <template #head>
      <button
        v-if="items.length > columns" type="button" class="ui-btn ghost small more"
        :aria-expanded="expanded" @click="expanded = !expanded"
      >{{ expanded ? "收起" : "全部" }}</button>
    </template>
    <div ref="grid" class="cards" :style="{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: `${gap}px` }">
      <slot :items="expanded ? items : items.slice(0, columns)" />
    </div>
  </Shelf>
</template>

<style scoped>
.more { margin-left: auto; }
.cards { display: grid; width: 100%; box-sizing: border-box; padding: 6px; align-items: start; }
</style>
