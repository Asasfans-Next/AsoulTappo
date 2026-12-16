<script setup lang="ts">
// The strip's lyric switches open below the pet or above its head, like the status keys.
import { ref } from "vue";
import LyricsSwitches from "../radio/LyricsSwitches.vue";
import { useLift } from "./lift";

const props = defineProps<{ ceiling?: number }>();
const root = ref<HTMLElement>();
const { up, style: lift } = useLift(root, () => props.ceiling);
</script>

<template>
  <div ref="root" class="lyrics-dock" :class="{ up }" :style="lift" role="group" aria-label="歌词" data-hit data-no-drag>
    <LyricsSwitches />
  </div>
</template>

<style scoped>
.lyrics-dock {
  position: absolute;
  left: 50%;
  top: calc(100% + 10px);
  transform: translateX(calc(-50% + var(--shift, 0px)));
  z-index: 20;
  min-width: 176px;
  padding: 6px 12px;
  border-radius: 14px;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 1px 2px rgba(var(--shadow-rgb), 0.12), 0 8px 20px -6px rgba(var(--shadow-rgb), 0.35);
  font-family: var(--font);
  animation: drop-in var(--dur-base) var(--ease-out);
  cursor: default;
}
.lyrics-dock.up {
  top: auto;
  bottom: calc(100% + 10px);
  animation-name: rise-in;
}
@keyframes drop-in {
  from {
    opacity: 0;
    transform: translate(calc(-50% + var(--shift, 0px)), -8px);
  }
}
@keyframes rise-in {
  from {
    opacity: 0;
    transform: translate(calc(-50% + var(--shift, 0px)), 8px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .lyrics-dock, .lyrics-dock.up { animation: none; }
}
</style>
