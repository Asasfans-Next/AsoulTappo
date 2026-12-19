<script setup lang="ts">
// The pool keeps its original poster under these plates until all four can move together.
// Their travel is smaller than the paint extended under each overlap by the photocard workflow.
import { ref, watch } from "vue";
import stage from "../assets/characters/嘉然好戏开场/stage/stage.webp";
import bella from "../assets/characters/嘉然好戏开场/stage/bella.webp";
import diana from "../assets/characters/嘉然好戏开场/stage/diana.webp";
import eileen from "../assets/characters/嘉然好戏开场/stage/eileen.webp";

const props = defineProps<{ active: boolean }>();
const planes = [stage, bella, diana, eileen];
const loaded = ref(0);
const layers = ref<HTMLElement>();
watch(() => props.active && loaded.value === planes.length, (active, _, clean) => {
  const el = layers.value;
  const host = el?.closest<HTMLElement>(".face");
  if (!active || !el || !host) return;
  const move = (event: PointerEvent) => {
    const r = host.getBoundingClientRect();
    el.style.setProperty("--dx", (1 - 2 * (event.clientX - r.left) / r.width) + "%");
    el.style.setProperty("--dy", (1 - 2 * (event.clientY - r.top) / r.height) + "%");
  };
  const reset = () => {
    el.style.removeProperty("--dx");
    el.style.removeProperty("--dy");
  };
  host.addEventListener("pointermove", move);
  host.addEventListener("pointerleave", reset);
  clean(() => {
    host.removeEventListener("pointermove", move);
    host.removeEventListener("pointerleave", reset);
    reset();
  });
});
</script>

<template>
  <div ref="layers" class="layers" :class="{ ready: loaded === planes.length }">
    <img v-for="src in planes" :key="src" :src="src" alt="" draggable="false" @load="loaded++" />
  </div>
</template>

<style scoped>
.layers,
.layers img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.layers { opacity: 0; }
.ready { opacity: 1; }
.layers img + img {
  transform: translate(calc(var(--dx, 0%) * var(--depth)), calc(var(--dy, 0%) * var(--depth)));
  transition: transform 420ms cubic-bezier(.17, .72, .25, 1);
}
.layers img:nth-child(2) { --depth: .38; }
.layers img:nth-child(3) { --depth: .47; }
.layers img:nth-child(4) { --depth: .72; }
</style>
