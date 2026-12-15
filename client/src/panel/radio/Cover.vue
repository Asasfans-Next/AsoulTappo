<script setup lang="ts">
// A cover frame of the radio's catalog (a still of the stream or the video), at the size the catalog serves it. It is
// a picture, not a collectible: it never tilts. Without one, or when it fails, the radio's mark stands in.
import { computed, ref } from "vue";
import { optimizeCoverUrl, type ImagePreset } from "../../fm/asfm";
import Icon from "../../ui/Icon.vue";

const PRESETS = { xs: "avatar-sm", sm: "cover-sm", md: "cover-md", lg: "cover-lg" } satisfies Record<string, ImagePreset>;

const props = withDefaults(defineProps<{ url: string | null | undefined; size?: keyof typeof PRESETS; alt?: string }>(), {
  size: "sm", alt: "",
});
const failed = ref<string>();
const src = computed(() => optimizeCoverUrl(props.url, PRESETS[props.size]));
</script>

<template>
  <span class="radio-cover">
    <img
      v-if="src && src !== failed" :src="src" :alt="alt" loading="lazy" decoding="async" referrerpolicy="no-referrer"
      draggable="false" @error="failed = src"
    />
    <Icon v-else name="radio" :size="size === 'lg' || size === 'md' ? 32 : 18" />
  </span>
</template>

<style scoped>
.radio-cover {
  display: grid; place-items: center; overflow: hidden; flex: none;
  background: var(--c-100); color: var(--c-400); border-radius: var(--radius-s, 8px);
}
.radio-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
</style>
