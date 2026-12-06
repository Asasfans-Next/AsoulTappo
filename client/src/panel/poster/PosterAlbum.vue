<script setup lang="ts">
// The posters in the dex (海报): those put together, a tile each; one opens over the whole panel.
import { onMounted, ref, watch } from "vue";
import { assetUrl } from "../../asset";
import { loadPosters, posterAlbum, posterState } from "../../stores/posters";
import { online } from "../../stores/player";
import { rise } from "../../ui/motion";
import PosterViewer from "./PosterViewer.vue";

const wall = ref<HTMLElement>();
const open = ref("");
watch(online, (on) => { if (on && !posterState.value) void loadPosters(); }, { immediate: true });
onMounted(() => rise(wall.value));
</script>

<template>
  <div ref="wall" class="poster-album ui-scroll">
    <div class="grid">
      <button
        v-for="p in posterAlbum" :key="p.id" type="button" class="ui-tile poster" :title="p.name" data-rise
        @click="open = p.id"
      >
        <span class="ui-frame ui-well"><img :src="assetUrl(p.thumb)" :alt="p.name" loading="lazy" decoding="async" draggable="false" /></span>
        <b class="ui-tile-name">{{ p.name }}</b>
      </button>
    </div>
  </div>
  <PosterViewer v-if="open" :poster-id="open" @close="open = ''" />
</template>

<style scoped>
.poster-album {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 2px 6px 8px 0;
  scrollbar-gutter: stable;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 16px 14px;
}
.poster {
  --well-ratio: 16 / 9;
  --radius: var(--radius-m);
  align-items: stretch;
}
.poster .ui-well {
  padding: 0;
}
.poster .ui-well img {
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  object-fit: cover;
  filter: none;
}
.poster:hover .ui-well img {
  transform: scale(1.03);
}
.poster .ui-tile-name {
  margin-top: 7px;
  text-align: left;
}
</style>
