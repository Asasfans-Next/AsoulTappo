<script setup lang="ts">
// 好戏开场 skins keep their member artwork. A holo draw prints its own thumbnail on the right.
import type { StagePoster } from "./stage-posters";

defineProps<{ poster: StagePoster }>();
</script>

<template>
  <i class="stage-scene" :class="{ bare: !poster.art && !poster.print, print: poster.print }" :style="{ '--scene': `url(${poster.scene})` }">
    <img v-if="poster.art" class="stage-art" :src="poster.art" alt="" draggable="false" />
  </i>
</template>

<style scoped>
.stage-scene {
  display: none;
}
:root[data-brand="circus"] .stage-scene {
  --shade: linear-gradient(90deg, rgb(52 3 12 / 0) 36%, rgb(52 3 12 / 0.66) 52%, rgb(42 2 9 / 0.88) 72%);
  display: block;
  position: absolute;
  inset: 0;
  background:
    var(--shade),
    var(--scene) center / cover no-repeat,
    #4a0711;
}
:root[data-brand="circus"] .stage-scene.bare {
  --shade: linear-gradient(90deg, transparent 38%, rgb(60 6 14 / 0.74) 50%, rgb(60 6 14 / 0.74) 68%, transparent 88%);
}
:root[data-brand="circus"] .stage-scene.print {
  inset: 0 var(--art-right, 0) 0 auto;
  width: 32%;
  background: var(--scene) center 20% / cover no-repeat;
  opacity: 0.38;
  mask-image: linear-gradient(90deg, transparent, #000 85%);
}
@container reveal (max-width: 680px) {
  :root[data-brand="circus"] .stage-scene.print {
    opacity: 0.16;
  }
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
