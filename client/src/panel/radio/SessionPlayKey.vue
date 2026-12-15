<script setup lang="ts">
import { computed } from "vue";
import { playerState } from "../../fm/player-store";
import Icon from "../../ui/Icon.vue";
import PlayingBars from "./PlayingBars.vue";

const props = defineProps<{ name: string; active: boolean; busy: boolean; small?: boolean }>();
const label = computed(() => props.busy ? "正在加载场次" : props.active && playerState.isPlaying ? "暂停" : "播放");
</script>

<template>
  <button
    type="button" class="ui-btn play" :class="{ primary: active, small }" :title="label" :aria-label="`${label} ${name}`"
    :disabled="busy" :aria-busy="busy"
  >
    <Icon v-if="busy" name="refresh" :size="16" />
    <PlayingBars v-else-if="active" :playing="playerState.isPlaying" />
    <Icon v-else name="play" :size="small ? 16 : 18" />
  </button>
</template>

<style scoped>
.play { width: 36px; padding: 0; flex: none; }
.play.small { width: 28px; }
</style>
