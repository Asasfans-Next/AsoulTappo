<script setup lang="ts">
// Three bars that bounce while the track plays and rest while it is paused.
defineProps<{ playing: boolean }>();
</script>

<template>
  <span class="bars" :class="{ playing }" aria-hidden="true"><i></i><i></i><i></i></span>
</template>

<style scoped>
.bars { display: inline-flex; align-items: flex-end; gap: 2px; width: 14px; height: 12px; }
.bars i { flex: 1; height: 40%; border-radius: 1px; background: currentColor; }
.bars.playing i { animation: bounce 0.9s ease-in-out infinite; }
.bars.playing i:nth-child(2) { animation-delay: -0.3s; }
.bars.playing i:nth-child(3) { animation-delay: -0.6s; }
@keyframes bounce { 0%, 100% { height: 30%; } 50% { height: 100%; } }
@media (prefers-reduced-motion: reduce) { .bars.playing i { animation: none; height: 70%; } }
</style>
