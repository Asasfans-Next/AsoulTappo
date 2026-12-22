<script setup lang="ts">
// The radio's timed line over the pet, yielding to the pet's other bubbles. A short handle under the line marks
// the folded player. A click opens it upward (lyricMenu.ts) with the song, play keys, desktop lyrics and their lock, the radio
// and a key to hide the bubble. With click-through on, only the line shows.
import { computed, onBeforeUnmount, watch } from "vue";
import { formatPerformanceMembers } from "../fm/asfm";
import { currentTrack } from "../fm/playback";
import { playerState } from "../fm/player-store";
import { deskLyricsNow, deskLyricsClockNow } from "../radio/desk";
import KaraokeText from "../radio/KaraokeText.vue";
import { useDeskLine } from "../radio/useDeskLine";
import { fm } from "../radio/remote";
import { myTurn, together } from "../radio/together";
import { youId } from "../stores/room";
import { settings } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import { openPanel } from "../stores/ui";
import Icon from "../ui/Icon.vue";
import { LYRIC_WIDTH } from "./lyricBubbleSize";
import { LYRIC_MENU_IDLE_MS, lyricMenu, lyricShown } from "./lyricMenu";
import PetBubble from "./PetBubble.vue";

const props = defineProps<{ shift: number; below: boolean; paused?: boolean }>();

const frame = useDeskLine(deskLyricsNow, computed(deskLyricsClockNow), "", () => !props.paused);
const line = computed(() => frame.value.index >= 0 ? frame.value : null);
const track = computed(() => currentTrack.value);
const members = computed(() => (track.value ? formatPerformanceMembers(track.value) : ""));
const passive = computed(() => settings.clickThrough);
const open = computed(() => lyricShown(
  { paused: !!props.paused, playing: playerState.isPlaying, line: !!line.value, track: !!track.value }, lyricMenu.open,
));

let idle: ReturnType<typeof setTimeout> | undefined;
function close() {
  clearTimeout(idle);
  lyricMenu.open = false;
}
function toggle() {
  if (passive.value) return;
  if (lyricMenu.open) close();
  else lyricMenu.open = true;
}
function hold() {
  clearTimeout(idle);
}
function letGo() {
  if (!lyricMenu.open) return;
  clearTimeout(idle);
  idle = setTimeout(close, LYRIC_MENU_IDLE_MS);
}
watch([open, passive], ([shown, through]) => { if (!shown || through) close(); });
onBeforeUnmount(close);

function openRadio() {
  close();
  openPanel("fm");
}
</script>

<template>
  <PetBubble :open="open" :width="LYRIC_WIDTH" :shift="shift" :below="below" :passive="passive" yields>
    <div class="lyric" :class="{ opened: lyricMenu.open }" @pointerenter="hold" @pointerleave="letGo">
      <button
        type="button" class="line" :disabled="passive" :aria-expanded="lyricMenu.open" aria-label="歌词" aria-live="off"
        @click="toggle"
      >
        <Transition :name="reducedMotion ? '' : 'line'">
          <KaraokeText v-if="line" :key="line.index" :text="line.text" :words="line.words" :elapsed="line.elapsed" class="text" />
          <span v-else key="rest" class="text rest">♪</span>
        </Transition>
        <span class="metadata" :aria-hidden="!lyricMenu.open">
          <span v-if="track" class="song"><b>{{ track.title }}</b><template v-if="members"> · {{ members }}</template></span>
        </span>
        <span v-if="!lyricMenu.open && !passive" class="grip" aria-hidden="true"></span>
      </button>
      <div class="more" :inert="!lyricMenu.open">
        <div class="inner">
          <div class="keys">
            <button
              v-if="!together.joined" type="button" class="ui-btn small ghost key" title="上一首" aria-label="上一首"
              @click="fm('prevTrack')"
            ><Icon name="prev" :size="14" /></button>
            <button
              type="button" class="ui-btn small primary key" :title="playerState.isPlaying ? '暂停' : '播放'"
              :aria-label="playerState.isPlaying ? '暂停' : '播放'" @click="fm('togglePlay')"
            ><Icon :name="playerState.isPlaying ? 'pause' : 'play'" :size="14" /></button>
            <button
              v-if="!together.joined || myTurn(youId)" type="button" class="ui-btn small ghost key"
              :title="together.joined ? '切掉我点的这首' : '下一首'" aria-label="下一首" @click="fm('nextTrack')"
            ><Icon name="skip" :size="14" /></button>
            <span v-if="together.joined" class="ui-tag">一起听</span>
            <span class="gap"></span>
            <button
              type="button" class="ui-btn small ghost key word" :class="{ on: settings.fmDeskLyrics }" title="桌面歌词"
              aria-label="桌面歌词" :aria-pressed="settings.fmDeskLyrics" @click="settings.fmDeskLyrics = !settings.fmDeskLyrics"
            >词</button>
            <button
              v-if="settings.fmDeskLyrics" type="button" class="ui-btn small ghost key" :class="{ on: settings.fmDeskLyricsLocked }"
              title="锁定桌面歌词" aria-label="锁定桌面歌词" :aria-pressed="settings.fmDeskLyricsLocked"
              @click="settings.fmDeskLyricsLocked = !settings.fmDeskLyricsLocked"
            ><Icon name="lock" :size="14" /></button>
            <button type="button" class="ui-btn small ghost key" title="打开电台" aria-label="打开电台" @click="openRadio">
              <Icon name="radio" :size="14" />
            </button>
            <button
              type="button" class="ui-btn small ghost key" title="关闭桌宠歌词" aria-label="关闭桌宠歌词"
              @click="settings.fmPetLyrics = false"
            ><Icon name="off" :size="14" /></button>
          </div>
        </div>
      </div>
    </div>
  </PetBubble>
</template>

<style scoped>
.lyric { display: flex; flex-direction: column; }
.line {
  /* Keep the handle above the rotated paper tip of the circus bubble. */
  z-index: 1;
  position: relative; display: grid; grid-template-columns: minmax(0,1fr); grid-template-rows: minmax(22px,auto) auto;
  align-items: center; margin: -8px -10px 0; padding: 8px 14px 0; border: 0; background: none;
  font: inherit; color: inherit; cursor: pointer;
}
.line:disabled { cursor: default; }
.grip {
  position: absolute; left: 50%; bottom: -6px; translate: -50% 0;
  width: 18px; height: 3px; border-radius: 2px; background: var(--c-300);
}
.text {
  grid-area: 1/1; width: 100%; font-size: 14px; font-weight: 800; line-height: 1.4;
  color: var(--coral-ink); --lyric-ink: var(--coral-ink); --lyric-rest: var(--ink-3); text-align: center;
}
.text:not(.timed) {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.rest { color: var(--ink-3); }
/* The bubble's foot stays on the pet's head, so the added rows push the line up. */
.more, .metadata { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--dur-fast) var(--ease-out); }
.more { margin-inline: -8px; }
.metadata { grid-area: 2/1; min-width: 0; }
.opened .more, .opened .metadata { grid-template-rows: 1fr; }
.inner, .song {
  min-height: 0; overflow: hidden; opacity: 0;
  transition: opacity var(--dur-fast) ease;
}
.inner { padding-inline: 8px; }
.opened .inner, .opened .song { opacity: 1; }
.song {
  white-space: nowrap; text-overflow: ellipsis; text-align: center; font-size: 12px; line-height: 27px;
  color: var(--ink-3); font-weight: 400;
}
.song b { color: var(--ink-2); }
/* The key lip and shadow extend below the button, inside the sliding row's clip. */
.keys { display: flex; align-items: center; gap: 2px; padding: 2px 0 7px; }
.keys .primary { --key-glow: 0 0 0 transparent; }
.key { width: 28px; padding: 0; justify-content: center; }
.key.on { color: var(--coral-ink); }
.word { font-size: 13px; font-weight: 800; }
.keys .ui-tag { margin-left: 5px; line-height: 20px; --tag-bg: var(--c-100); --tag-fg: var(--coral-ink); }
.gap { flex: 1; }
.line-enter-active, .line-leave-active { transition: opacity var(--dur-fast) ease, transform var(--dur-fast) ease; }
.line-enter-from { opacity: 0; transform: translateY(4px); }
.line-leave-to { opacity: 0; transform: translateY(-4px); }
</style>
