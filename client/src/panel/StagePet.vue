<script setup lang="ts">
// Live paw on the backpack stage. Pointer motion updates `pet` every frame, so this stays its
// own component: reading that state from EmotesPage would re-render the sticker grid with it.
import PetView from "../pet/PetView.vue";
import type { EmoteFrame } from "../pet/EmotePlayer";
import { pet } from "../stores/pet";
import { skinFormPin } from "../stores/skinForms";

defineProps<{ character: string; emote: EmoteFrame | null }>();

const SCALE = 1.42;
const EMOTE = 86;
const BUBBLE = { x: 36, y: 62 };
</script>

<template>
  <PetView
    :character="character" :scale="SCALE" :pose="pet" :form="skinFormPin(character)" preview
    :emote="emote" :min-emote="38" :max-emote="EMOTE" :bubble-shift="BUBBLE"
  />
</template>

<style scoped>
/* Contour stays on the still pictures (PetView's .still, with the second form's wings). The paw and keyboard move
   inside .art, and a filter on .art would redraw the whole pet on every pointer frame. Same split as the room seats. */
:deep(.still) {
  filter: var(--sticker-lg);
  transform: none;
  backface-visibility: visible;
}
/* Rasterize the static body and outline together. A composited child under the five drop shadows
   would take the filter chain onto the compositor along with every crossing paw frame. */
:deep(.still .bg) {
  transform: none;
  backface-visibility: visible;
  will-change: auto;
}
</style>
