<script setup lang="ts">
// The line of the radio's song being sung, over the own pet (the setting 桌宠显示歌词): only while the radio plays a
// song with timed lyrics, and not while another bubble of the pet has something to say. Desk only; loaded with the
// radio (radio/desk.ts keeps the lyrics loaded while the setting is on).
import { computed } from "vue";
import { fmClock, playerState } from "../fm/player-store";
import { deskLyricsNow } from "../radio/desk";
import { lineAt } from "../radio/deskLyrics";
import { reducedMotion } from "../stores/theme";
import { LYRIC_WIDTH } from "./lyricBubbleSize";
import PetBubble from "./PetBubble.vue";

const props = defineProps<{ shift: number; below: boolean; paused?: boolean }>();

const line = computed(() => {
  const lines = deskLyricsNow.value.lines;
  if (!lines.length) return null;
  const i = lineAt(lines, fmClock.currentTimeSec);
  return i >= 0 ? { i, text: lines[i]!.text } : null;
});
const open = computed(() => !props.paused && playerState.isPlaying && !!line.value);
</script>

<template>
  <PetBubble :open="open" :width="LYRIC_WIDTH" :shift="shift" :below="below">
    <div class="lyric" aria-live="off">
      <Transition :name="reducedMotion ? '' : 'line'" mode="out-in">
        <p v-if="line" :key="line.i">{{ line.text }}</p>
      </Transition>
    </div>
  </PetBubble>
</template>

<style scoped>
.lyric {
  min-height: 40px; display: grid; place-items: center; padding: 8px 14px; box-sizing: border-box;
  border-radius: var(--radius-m); background: var(--surface); --paper: 1; box-shadow: var(--shadow-paper);
  pointer-events: none;
}
p {
  margin: 0; font-size: 13px; font-weight: 800; line-height: 1.4; color: var(--coral-ink); text-align: center;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.line-enter-active, .line-leave-active { transition: opacity 0.18s ease, transform 0.18s ease; }
.line-enter-from { opacity: 0; transform: translateY(4px); }
.line-leave-to { opacity: 0; transform: translateY(-4px); }
</style>
