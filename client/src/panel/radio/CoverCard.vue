<script setup lang="ts">
// A cover as a collectible (a session's, a playlist's, a work's): the frame in a white border, a little slanted, set
// straight and lifted while it or the key holding it is under the pointer. White in every look (`theme-keep`), as the
// tickets are. The covers of song rows stay flat pictures (Cover.vue).
import { computed } from "vue";
import Cover from "./Cover.vue";
import { radioTilt } from "./tilt";

const props = withDefaults(defineProps<{
  url: string | null | undefined;
  /** Gives the slant; none keeps the card upright. */
  seed?: string | number;
  size?: "sm" | "md" | "lg";
  /** Width over height of the picture. */
  ratio?: number;
  alt?: string;
}>(), { size: "md", ratio: 16 / 9, alt: "" });

const style = computed(() => ({
  "--tilt": props.seed == null ? "0deg" : radioTilt(props.seed),
  "--ratio": String(props.ratio),
}));
</script>

<template>
  <span class="cover-card theme-keep" :style="style">
    <Cover :url="url" :size="size" :alt="alt" />
  </span>
</template>

<style scoped>
.cover-card {
  display: block;
  box-sizing: border-box;
  padding: 4px;
  border-radius: var(--radius-m);
  background: var(--surface);
  rotate: var(--tilt);
  filter: drop-shadow(0 1px 1px rgba(var(--shadow-rgb), 0.1)) drop-shadow(0 6px 9px rgba(var(--shadow-rgb), 0.09));
  transition: rotate var(--dur-fast) var(--ease-out), translate var(--dur-fast) var(--ease-out);
}
:root[data-theme="circus"] .cover-card {
  background: color-mix(in srgb, var(--c-50) 25%, var(--surface));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rose-gold-edge) 50%, transparent);
  filter: drop-shadow(0 1px 1px rgba(var(--c-900-rgb), 0.14)) drop-shadow(0 6px 10px rgba(var(--c-900-rgb), 0.12));
}
.cover-card > .radio-cover {
  width: 100%;
  height: auto;
  aspect-ratio: var(--ratio);
  border-radius: 6px;
}
.cover-card:hover,
:is(:hover, :focus-visible) > .cover-card {
  rotate: 0deg;
  translate: 0 -3px;
}
@media (prefers-reduced-motion: reduce) {
  .cover-card { transition: none; }
}
</style>
