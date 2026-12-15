<script setup lang="ts">
// A titled row of cards for the home and member pages: fits as many whole cards as the container width allows, hides
// the overflow without horizontal scrolling or clipped edges, and optionally places a link key at the tail of the row.
// When `itemWidth` is given the row lays out equal-width grid columns; otherwise it measures fixed-width slotted cards.
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";

const props = withDefaults(defineProps<{
  title: string;
  link?: string;
  /** Minimum card width (px) for equal-width grid columns; omit to measure fixed-width slotted cards. */
  itemWidth?: number;
  /** Gap between cards (px). */
  gap?: number;
  /** Cap the column count to the number of items when fewer than a full row. */
  fit?: boolean;
}>(), { gap: 12 });
defineEmits<{ link: [] }>();

const row = ref<HTMLElement>();
const cols = ref(props.itemWidth ? Math.max(1, Math.floor((768 + props.gap) / (props.itemWidth + props.gap))) : 1);
const rowStyle = computed(() => ({
  "--shelf-gap": `${props.gap}px`,
  ...(props.itemWidth != null ? { "--shelf-cols": String(cols.value) } : {}),
}));

function measure() {
  const el = row.value;
  if (!el) return;
  const style = getComputedStyle(el);
  const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const width = el.clientWidth - pad;
  if (width <= 0) return;
  const children = [...el.children] as HTMLElement[];
  if (!children.length) return;

  let maxCols: number;
  if (props.itemWidth != null) {
    maxCols = Math.max(1, Math.floor((width + props.gap) / (props.itemWidth + props.gap)));
    cols.value = props.fit ? Math.min(children.length, maxCols) : maxCols;
  } else {
    children[0]!.removeAttribute("data-shelf-hidden");
    const itemW = children[0]!.offsetWidth;
    if (itemW <= 0) return;
    maxCols = Math.max(1, Math.floor((width + props.gap) / (itemW + props.gap)));
  }
  for (let i = 0; i < children.length; i++) {
    children[i]!.toggleAttribute("data-shelf-hidden", i >= maxCols);
  }
}

let resizeObserver: ResizeObserver | undefined;
let mutationObserver: MutationObserver | undefined;

onMounted(() => {
  measure();
  if (!row.value) return;
  resizeObserver = new ResizeObserver(measure);
  resizeObserver.observe(row.value);
  mutationObserver = new MutationObserver(measure);
  mutationObserver.observe(row.value, { childList: true });
});
onActivated(() => void nextTick(measure));
watch(() => [props.itemWidth, props.gap, props.fit, props.link], () => void nextTick(measure));
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  mutationObserver?.disconnect();
});
</script>

<template>
  <section class="shelf">
    <header class="head">
      <h3>{{ title }}</h3>
      <slot name="head" />
    </header>
    <div class="body">
      <div ref="row" class="row" :class="{ grid: itemWidth != null }" :style="rowStyle">
        <slot />
      </div>
      <button v-if="link" type="button" class="tail ui-btn small" @click="$emit('link')">
        <span>{{ link }}</span><Icon name="forward" :size="14" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.shelf { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.head { display: flex; align-items: center; gap: 10px; min-height: 28px; min-width: 0; }
.head h3 { flex: none; margin: 0; font: 800 var(--fs-number)/1.2 var(--font); color: var(--ink); }
.body { display: flex; align-items: center; gap: 12px; min-width: 0; }
.row {
  flex: 1; min-width: 0; display: flex; gap: var(--shelf-gap, 12px);
  padding: 6px 4px 10px; box-sizing: border-box;
}
.row.grid { display: grid; grid-template-columns: repeat(var(--shelf-cols, 1), minmax(0, 1fr)); }
.row > :deep(*) { flex: none; min-width: 0; }
.row > :deep([data-shelf-hidden]) { display: none !important; }
.tail { flex: none; gap: 4px; }
</style>
