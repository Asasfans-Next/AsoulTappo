<script setup lang="ts">
import { addTracks } from "../../radio/personal";
// Playback and page actions share one row. Extra choices open in the page's menu.
import { computed, onDeactivated, ref } from "vue";
import { isPerformanceAudioPlayable, type PerformanceDTO } from "../../fm/asfm";
import { detailQueue } from "../../radio/detail-actions";
import { fm } from "../../radio/remote";
import { REPLAY } from "../../radio/session-playback";
import Icon from "../../ui/Icon.vue";
import RadioMenu, { type RadioMenuItem } from "./RadioMenu.vue";

const props = defineProps<{
  items: readonly PerformanceDTO[];
  allowAdd?: boolean;
  replay?: boolean;
  playText?: string;
  actions?: readonly RadioMenuItem[];
  menuLabel?: string;
  menuItems?: RadioMenuItem[];
}>();
const emit = defineEmits<{ play: [] }>();
const playable = computed(() => props.items.some(isPerformanceAudioPlayable));
const anchor = ref<HTMLButtonElement>();
const open = ref(false);

function close() {
  open.value = false;
}
onDeactivated(close);

function play(shuffle: boolean) {
  emit("play");
  const { queue, first } = detailQueue(props.items, !!props.replay, shuffle);
  if (first >= 0) void fm("playQueue", queue, first, props.replay ? REPLAY : {});
}
</script>

<template>
  <template v-if="playable">
    <button type="button" class="ui-btn primary" @click="play(false)">
      <Icon name="play" :size="18" />{{ playText ?? "播放全部" }}
    </button>
    <button type="button" class="ui-btn ghost icon-key" title="随机播放" aria-label="随机播放" @click="play(true)">
      <Icon name="shuffle" :size="18" />
    </button>
  </template>
  <button v-if="allowAdd && items.length" type="button" class="ui-btn ghost action" @click="addTracks(items)">
    <Icon name="plus" :size="16" />加入歌单
  </button>
  <button
    v-for="action in actions" :key="action.label" type="button" class="ui-btn ghost action"
    :disabled="action.disabled" @click="action.run()"
  >
    <Icon v-if="action.icon" :name="action.icon" :size="16" />{{ action.label }}
  </button>
  <template v-if="menuLabel && menuItems">
    <button
      ref="anchor" type="button" class="ui-btn ghost icon-key" :title="menuLabel" :aria-label="menuLabel"
      aria-haspopup="menu" :aria-expanded="open" @click="open = !open"
    ><Icon name="menu" :size="18" /></button>
    <RadioMenu :anchor="anchor" :open="open" :label="menuLabel" :items="menuItems" @close="close">
      <slot :close="close" />
    </RadioMenu>
  </template>
</template>

<style scoped>
.icon-key { width: 36px; padding: 0; }
.action { padding: 0 10px; }
</style>
