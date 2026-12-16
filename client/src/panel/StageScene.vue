<script setup lang="ts">
// Under the 好戏开场 look, a reveal band shows the key visual over its velvet (stage-posters.ts). For a 好戏开场 skin
// its member fades in at the right and the scenery darkens toward them; any other drop is darkened only behind the
// words. Other looks draw nothing.
import type { StagePoster } from "./stage-posters";

defineProps<{ poster: StagePoster }>();
</script>

<template>
  <i class="stage-scene" :class="{ bare: !poster.art }" :style="{ '--scene': `url(${poster.scene})` }">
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
