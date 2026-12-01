<script setup lang="ts">
// The skin on show's full-length picture (characters.ts `standee`), standing on a showcased pool's stage with a glow of
// its member's colour. Going to another skin's it tears across, as a skin of the series changes form (pet/formTear.ts):
// the new picture at once, with bands of both slipping sideways over it and its cyan and magenta outlines behind.
import { onBeforeUnmount, ref, watch } from "vue";
import { TEAR_MS, tearBands } from "../pet/formTear";
import { reducedMotion } from "../stores/theme";

const props = defineProps<{ src: string; color: string }>();

const tear = ref<{ from: string; to: string; bands: Record<string, string>[]; run: number } | null>(null);
let run = 0;
let timer = 0;
watch(() => props.src, (to, from) => {
  if (!from || !to || to === from || reducedMotion.value) return;
  tear.value = { from, to, bands: tearBands(), run: ++run };
  window.clearTimeout(timer);
  timer = window.setTimeout(() => (tear.value = null), TEAR_MS);
});
onBeforeUnmount(() => window.clearTimeout(timer));
const outline = (src: string) => ({ maskImage: `url("${src}")`, WebkitMaskImage: `url("${src}")` });
</script>

<template>
  <span class="standee" :style="{ '--glow': color }" aria-hidden="true">
    <img class="pic" :src="src" alt="" draggable="false" />
    <span v-if="tear" :key="tear.run" class="tear" :style="{ '--tear-ms': `${TEAR_MS}ms` }">
      <i class="ghost cyan" :style="outline(tear.to)"></i>
      <i class="ghost magenta" :style="outline(tear.to)"></i>
      <img v-for="(band, i) in tear.bands" :key="i" class="band" :src="i % 2 ? tear.from : tear.to" :style="band" alt="" draggable="false" />
    </span>
  </span>
</template>

<style scoped>
.standee {
  position: relative;
  display: block;
  isolation: isolate;
  filter: drop-shadow(0 0 1px rgb(0 0 0 / 0.5)) drop-shadow(0 0 22px color-mix(in srgb, var(--glow) 42%, transparent));
}
.pic,
.band,
.ghost {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.pic,
.band {
  object-fit: contain;
  object-position: 50% 100%;
}
.tear {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
/* The outlines lie behind the pictures: only their offset edges show. */
.ghost {
  z-index: -1;
  mask-size: contain;
  mask-position: 50% 100%;
  mask-repeat: no-repeat;
  -webkit-mask-size: contain;
  -webkit-mask-position: 50% 100%;
  -webkit-mask-repeat: no-repeat;
  opacity: 0;
  animation: tear-ghost var(--tear-ms) steps(1, end) both;
}
.cyan {
  background: rgb(64 236 255 / 0.6);
  --gx: -2%;
}
.magenta {
  background: rgb(255 52 196 / 0.6);
  --gx: 2%;
  animation-delay: 30ms;
}
@keyframes tear-ghost {
  0% { opacity: 1; translate: var(--gx) 0; }
  22% { opacity: 0.85; translate: calc(var(--gx) * -0.6) 0; }
  46% { opacity: 0.7; translate: calc(var(--gx) * 1.4) 0; }
  72% { opacity: 0.4; translate: calc(var(--gx) * 0.4) 0; }
  100% { opacity: 0; translate: 0 0; }
}
.band {
  clip-path: inset(var(--top) 0 var(--bottom) 0);
  animation: tear-band var(--tear-ms) steps(1, end) both;
}
@keyframes tear-band {
  0% { translate: calc(var(--a) * 2) 0; }
  18% { translate: calc(var(--b) * 2) 0; }
  40% { translate: calc(var(--a) * -2) 0; }
  62% { translate: var(--b) 0; }
  82% { translate: calc(var(--a) * 0.6) 0; opacity: 1; }
  100% { translate: 0 0; opacity: 0; }
}
</style>
