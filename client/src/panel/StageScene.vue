<script setup lang="ts">
// Under the 好戏开场 look, a reveal band shows the key visual over its velvet (stage-posters.ts): the scenery, darkened
// toward the words, and for a 好戏开场 skin its member fading in at the right. Other looks draw nothing.
import type { StagePoster } from "./stage-posters";

defineProps<{ poster: StagePoster }>();
</script>

<template>
  <i class="stage-scene" :style="{ '--scene': `url(${poster.scene})` }">
    <img v-if="poster.art" class="stage-art" :src="poster.art" alt="" draggable="false" />
  </i>
</template>

<style scoped>
.stage-scene {
  display: none;
}
:root[data-brand="circus"] .stage-scene {
  display: block;
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, rgb(52 3 12 / 0) 36%, rgb(52 3 12 / 0.66) 52%, rgb(42 2 9 / 0.88) 72%),
    var(--scene) center / cover no-repeat,
    #4a0711;
}
.stage-art {
  position: absolute;
  top: 0;
  /* How far the band runs past the stage's right side. */
  right: var(--art-right, 0);
  height: 100%;
  aspect-ratio: 5 / 6;
  object-fit: cover;
  object-position: center top;
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 42%);
  mask-image: linear-gradient(90deg, transparent, #000 42%);
}
</style>
