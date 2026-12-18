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
  const origin = strip.value.getBoundingClientRect().left;
  edges.value = [0, ...Array.from(strip.value.children, el => el.getBoundingClientRect().right - origin)];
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
const shift = computed(() => {
  const i = Math.floor(cursor.value);
  const x = edges.value[i] ?? 0;
  const sung = x + ((edges.value[i + 1] ?? x) - x) * (cursor.value - i);
  const excess = (edges.value.at(-1) ?? 0) - room.value;
  return Math.max(0, Math.min(excess, sung - room.value * 0.55));
});
</script>

<template>
  <span ref="clip" class="lyric-clip" :class="{timed: words?.length}" :aria-label="text">
    <span ref="strip" class="lyric-strip" :data-ink="text" :style="{ transform: 'translateX(' + -shift + 'px)' }">
      <template v-if="words?.length">
        <span v-for="([part], i) in words" :key="i" class="unit" :data-phase="cursor >= i+1 ? 'done' : cursor <= i ? 'rest' : 'now'"
          :style="cursor > i && cursor < i+1 ? { '--sung': (cursor - i)*100 + '%' } : undefined">{{ part }}</span>
      </template>
      <template v-else>{{ text }}</template>
    </span>
  </span>
</template>

<style scoped>
.lyric-clip { display: block; min-width: 0; overflow: hidden; }
.timed .lyric-strip { display: block; width: max-content; margin-inline: var(--lyric-start, auto) var(--lyric-end, auto); white-space: pre; }
.timed .lyric-strip::before {
  position: absolute; inset: 0; z-index: -1; content: attr(data-ink); color: transparent;
}
.unit { color: var(--lyric-ink); -webkit-text-stroke: 0; }
.unit[data-phase="rest"] { color: var(--lyric-rest); }
.unit[data-phase="now"] {
  background: linear-gradient(90deg, var(--lyric-ink) var(--sung), var(--lyric-rest) var(--sung));
  background-clip: text; -webkit-background-clip: text; color: transparent;
}
</style>
