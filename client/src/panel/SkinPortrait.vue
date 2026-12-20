<script setup lang="ts">
// Skin cards use the desk pose, including both resting paws. Keep face thumbnails for small avatars.
import { computed, useId } from "vue";
import { getCharacter, PET_BASE } from "../characters";

const props = defineProps<{ name: string; detail?: boolean; desk?: boolean; second?: boolean }>();
const skin = computed(() => getCharacter(props.name)!);
const picture = computed(() => props.second && skin.value.form ? skin.value.form : skin.value);
const { width, height, keyboard, mouse } = PET_BASE;
const cut = useId();
// Leave room above the canvas for the hats and below the desk for the dangling charms.
// The left edge follows the monitor down to its stand, then widens around the hair.
const portrait = "76 -23 160 151";
const desktop = `0 0 ${width} ${height}`;
</script>

<template>
  <svg :viewBox="desk ? desktop : portrait" preserveAspectRatio="xMidYMax meet" :overflow="desk ? 'visible' : 'hidden'" aria-hidden="true">
    <clipPath v-if="!desk" :id="cut">
      <path d="M89 -23 H236 V112 Q236 122 228 122 H84 Q76 122 76 112 H80 L89 95 Z M115 122 H186 V128 H115 Z" />
    </clipPath>
    <g :clip-path="desk ? undefined : `url(#${cut})`">
      <image :href="detail ? picture.bg : picture.bgSmall" x="0" y="-60" :width="width" :height="height + 60" preserveAspectRatio="xMidYMax meet" />
      <image :href="skin.keyboard" :x="keyboard.x" :y="keyboard.y" :width="keyboard.size" :height="keyboard.size" />
      <image :href="skin.mouse" :x="mouse.x" :y="mouse.y" :width="mouse.size" :height="mouse.size" />
    </g>
  </svg>
</template>
