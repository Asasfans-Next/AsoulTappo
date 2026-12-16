<script setup lang="ts">
// The photocards the save holds, to pin one to the profile: in the album's order (PhotoAlbum.vue), a signed card apart
// from its solo card, and those already pinned left out.
import { computed, watch } from "vue";
import { characterColor, manifest } from "../../manifest";
import { photoItems, type PhotoItem } from "../../photocards";
import { loadPhotocards, photoAlbums, photoState, photoView } from "../../stores/photocards";
import { online } from "../../stores/player";
import PhotoThumb from "./PhotoThumb.vue";
import { albumSections, photoName } from "./labels";

const props = defineProps<{ pinned: readonly string[] }>();
const emit = defineEmits<{ pick: [item: PhotoItem] }>();

watch(online, (on) => { if (on && !photoState.value) void loadPhotocards(); }, { immediate: true });

const albums = computed(() => photoAlbums.value.flatMap((series) => {
  const owned = photoView(series).owned;
  const items = photoItems(series).filter((i) => owned.has(i.id) && !props.pinned.includes(i.id));
  if (!items.length) return [];
  const name = manifest.photocards.find((s) => s.id === series)?.name ?? series;
  const sections = albumSections(items).map((s) => ({ ...s, color: s.member ? characterColor(s.member) : "" }));
  return [{ series, name, sections }];
}));
/** The save's photocards are on their way. */
const loading = computed(() => online.value && !photoState.value && photoAlbums.value.length > 0);
</script>

<template>
  <div class="photo-pick ui-scroll">
    <section v-for="a in albums" :key="a.series">
      <h3 v-if="albums.length > 1">{{ a.name }}</h3>
      <div v-for="s in a.sections" :key="s.key" class="shelf">
        <h4><i v-if="s.color" :style="{ background: s.color }" aria-hidden="true"></i>{{ s.label }}</h4>
        <div class="row" :class="{ wide: s.wide }">
          <button
            v-for="item in s.items" :key="item.id" type="button" class="sleeve" :class="item.kind" :title="photoName(item)"
            :aria-label="photoName(item)" data-rise @click="emit('pick', item)"
          >
            <PhotoThumb :item="item" lazy />
          </button>
        </div>
      </div>
    </section>
    <p v-if="!albums.length" class="ui-empty">{{ loading ? "…" : "没有可展示的小卡" }}</p>
  </div>
</template>

<style scoped>
.photo-pick {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 8px 10px 0;
}
h3 {
  margin: 0 0 10px;
  font: 800 var(--fs-strong)/1.2 var(--font);
}
.shelf {
  margin-bottom: 16px;
}
h4 {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 9px;
  font: 800 var(--fs-label)/1 var(--font);
}
h4 > i {
  width: 4px;
  height: 12px;
}
.row {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(70px, 1fr));
  gap: 12px;
}
.row.wide {
  grid-template-columns: repeat(auto-fill, minmax(116px, 1fr));
}
/* The album's sleeve: the card with a rim of clear film. */
.sleeve {
  display: block;
  padding: 3px;
  border: 0;
  border-radius: 4px;
  background: #fff;
  --paper: 0;
  box-shadow: 0 1px 2px rgba(var(--shadow-rgb), 0.12), 0 6px 14px -8px rgba(var(--shadow-rgb), 0.4);
  cursor: pointer;
  transition: transform var(--dur-base) var(--ease-out);
}
.sleeve:hover {
  transform: translateY(-4px);
}
.sleeve:focus-visible {
  outline: 2px solid var(--c-500);
  outline-offset: 2px;
}
.sleeve.sign {
  background: linear-gradient(160deg, var(--gold-soft), #fff 34%, var(--gold-soft) 78%, var(--gold));
  --paper: 0;
}
:root[data-theme="circus"] .sleeve {
  background: var(--surface);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rose-gold-edge) 55%, transparent), 0 1px 2px rgba(var(--c-900-rgb), 0.14), 0 6px 14px -8px rgba(var(--c-900-rgb), 0.4);
}
:root[data-theme="circus"] .sleeve:focus-visible {
  outline-color: var(--c-700);
}
</style>
