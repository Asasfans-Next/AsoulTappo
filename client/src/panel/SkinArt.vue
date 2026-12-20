<script setup lang="ts">
import { skinSeries } from "../manifest";
import SkinPortrait from "./SkinPortrait.vue";
defineProps<{ name: string; owned?: boolean; detail?: boolean }>();
</script>

<template>
  <span class="skin-art" :class="{ locked: !owned }">
    <span class="heading">
      <span class="edition" aria-hidden="true">{{ skinSeries(name) }}</span>
      <slot />
    </span>
    <span class="stand">
      <SkinPortrait class="figure" :name="name" :detail="detail" />
    </span>
  </span>
</template>

<style scoped>
.skin-art { position: relative; display: block; aspect-ratio: 4 / 5; overflow: hidden; border-radius: var(--radius-l); background: var(--c-100); --paper: 1; color: var(--ground-ink, currentColor); isolation: isolate; container-type: inline-size; }
.heading {
  position: absolute; z-index: 2; inset: 7% 7% auto;
  display: flex; align-items: center; justify-content: space-between; gap: 4px;
}
.edition {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 clamp(12px, 8.6cqw, 21px)/1.3 var(--font);
  color: var(--ink);
}
.stand { position: absolute; inset: 20% 5% 7%; }
.figure {
  display: block;
  width: 100%;
  height: 100%;
  filter: var(--contour) drop-shadow(0 0 2.5px rgba(255, 255, 255, .9));
  transition: transform var(--dur-base) var(--ease-out), filter var(--dur-base);
}
.locked .figure { filter: var(--dim); }
</style>
