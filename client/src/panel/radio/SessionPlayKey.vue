<script setup lang="ts">
// A square session key in the default or small size, with playback bars for the current session.
import { computed } from "vue";
import { playerState } from "../../fm/player-store";
import Icon from "../../ui/Icon.vue";
import PlayingBars from "./PlayingBars.vue";

const props = defineProps<{ name: string; active: boolean; busy: boolean; small?: boolean }>();
const playing = computed(() => props.active && playerState.isPlaying);
const label = computed(() => props.busy ? "正在加载场次" : playing.value ? "暂停" : "播放");
</script>

<template>
  <button
    type="button" class="ui-btn play" :class="{ primary: active, on: playing, small }" :title="label" :aria-label="`${label} ${name}`"
    :aria-pressed="playing" :disabled="busy" :aria-busy="busy"
  >
    <Icon v-if="busy" name="refresh" :size="16" />
    <PlayingBars v-else-if="active" :playing="playing" />
    <Icon v-else name="play" :size="small ? 16 : 18" />
  </button>
</template>

<style scoped>
.play { width: 36px; padding: 0; flex: none; }
.play.small { width: 28px; }
@media (prefers-reduced-motion: reduce) {
  .play { transition: none; }
}
</style>
