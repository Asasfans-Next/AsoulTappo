<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { wordCursor, type DeskLyricLine } from "./deskLyrics";

const props = defineProps<{ text: string; words?: DeskLyricLine["words"]; elapsed: number }>();
const clip = ref<HTMLElement>();
const strip = ref<HTMLElement>();
const edges = shallowRef<number[]>([]);
const room = ref(0);
function measure() {
  if (!clip.value || !strip.value) return;
  room.value = clip.value.clientWidth;
  // Layout coordinates stay in CSS pixels even when the entire pet is scaled.
  const rect = strip.value.getBoundingClientRect();
  const scale = strip.value.offsetWidth / rect.width;
  edges.value = rect.width ? [0, ...Array.from(strip.value.children, el => (el.getBoundingClientRect().right - rect.left) * scale)] : [];
}
let observer: ResizeObserver | undefined;
onMounted(() => {
  observer = new ResizeObserver(measure);
  observer.observe(clip.value!);
  observer.observe(strip.value!);
  measure();
});
watch(() => props.words, measure, { flush: "post" });
onBeforeUnmount(() => observer?.disconnect());
const cursor = computed(() => props.words ? wordCursor(props.words, props.elapsed) : 0);
const sung = computed(() => {
  const i = Math.floor(cursor.value);
  const x = edges.value[i] ?? 0;
  return x + ((edges.value[i + 1] ?? x) - x) * (cursor.value - i);
});
const stripStyle = computed(() => {
  const width = edges.value.at(-1) ?? 0;
  const shift = Math.max(0, Math.min(width - room.value, sung.value - room.value * 0.55));
  const fraction = width ? sung.value / width : cursor.value / (props.words?.length || 1);
  return { transform: `translateX(${-shift}px)`, "--sung": `${fraction * 100}%` };
});
</script>

<template>
  <span ref="clip" class="lyric-clip" :class="{timed: words?.length}" :aria-label="text">
    <span ref="strip" class="lyric-strip" :data-ink="text" :style="stripStyle">
      <template v-if="words?.length">
        <span v-for="([part], i) in words" :key="i">{{ part }}</span>
      </template>
      <template v-else>{{ text }}</template>
    </span>
  </span>
</template>

<style scoped>
.lyric-clip { display: block; min-width: 0; overflow: hidden; }
.timed .lyric-strip {
  position: relative; display: block; width: max-content; margin-inline: var(--lyric-start, auto) var(--lyric-end, auto);
  white-space: pre; color: var(--lyric-rest); paint-order: stroke fill;
}
/* Keep the outline and unsung line in place. Only the edge of the coloured copy moves. */
.timed .lyric-strip::after {
  position: absolute; inset: 0; content: attr(data-ink); color: var(--lyric-ink); -webkit-text-stroke: 0;
  clip-path: inset(0 calc(100% - var(--sung)) 0 0);
}
</style>
