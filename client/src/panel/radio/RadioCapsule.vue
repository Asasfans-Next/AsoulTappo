<script setup lang="ts">
// The radio in the panel's top bar (design section 1), on every page but the radio's own while something is queued:
// the cover, the title and a play key. A click on it goes to the radio's now playing; while the player has an error
// it says so and offers to try again.
import { computed } from "vue";
import { fmCoverUrl } from "../../fm/api";
import { currentTrack } from "../../fm/playback";
import { playerState } from "../../fm/player-store";
import { radioLayers } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { together } from "../../radio/together";
import { ui } from "../../stores/ui";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";

const track = computed(() => currentTrack.value);
const failed = computed(() => !!playerState.error);

function open() {
  ui.page = "fm";
  radioLayers.nowPlaying = true;
}
</script>

<template>
  <div v-if="track" class="capsule" :class="{ failed }">
    <button type="button" class="open" :title="`${track.title}，打开正在播放`" @click="open">
      <Cover :url="fmCoverUrl(track)" size="xs" />
      <span class="name">{{ failed ? "播放出错" : track.title }}</span>
      <span v-if="together.joined" class="ui-tag">一起听</span>
    </button>
    <button
      v-if="failed" type="button" class="key" title="重试" aria-label="重试" @click="fm('retryPlayback')"
    ><Icon name="refresh" :size="14" /></button>
    <button
      v-else type="button" class="key" :title="playerState.isPlaying ? '暂停' : '播放'" :aria-label="playerState.isPlaying ? '暂停' : '播放'"
      @click="fm('togglePlay')"
    ><Icon :name="playerState.isPlaying ? 'pause' : 'play'" :size="14" /></button>
  </div>
</template>

<style scoped>
.capsule {
  display: inline-flex; align-items: center; gap: 2px; height: 30px; max-width: 220px; margin-right: 6px; padding: 0 2px 0 1px;
  box-sizing: border-box; border-radius: var(--radius-key); background: var(--surface); --paper: 1; box-shadow: var(--shadow-paper);
  color: var(--ink);
}
.open {
  min-width: 0; height: 28px; display: flex; align-items: center; gap: 8px; padding: 0 6px 0 0; border: 0; background: none;
  font: inherit; color: inherit; cursor: pointer;
}
.open .radio-cover { width: 28px; height: 28px; border-radius: calc(var(--radius-key) - 1px); }
.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 800; }
.failed .name { color: var(--bad-ink); }
.open:hover .name { color: var(--coral-ink); }
.ui-tag { flex: none; }
.key {
  flex: none; width: 24px; height: 24px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 50%;
  background: var(--c-500); color: #fff; cursor: pointer; transition: transform 0.15s ease, background-color 0.15s ease;
}
.key:hover { transform: translateY(-1px); background: var(--c-400, var(--c-500)); }
</style>
