<script setup lang="ts">
// The desktop lyrics as both lyrics windows draw them (LyricsApp.vue in the app, WebDeskLyrics.vue in the browser
// preview): one line over whatever is behind. A click on the line brings its keys up over it on a shared ground: the
// track's keys, the size, a grip to move it by, lock and close. They go on another click, a while after the pointer
// leaves, or a while after it was last moved over them.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { FM_DESK_LYRICS_SIZES } from "../stores/settings";
import { currentTheme } from "../stores/uiTheme";
import Icon from "../ui/Icon.vue";
import type { DeskLyricsOp } from "./deskLyrics";

const props = defineProps<{ text: string; playing: boolean; size: number; locked: boolean }>();
const emit = defineEmits<{ op: [op: DeskLyricsOp]; grip: [e: PointerEvent] }>();

/** How long the keys stay after the pointer leaves them, and while it rests over them. */
const KEYS_LEAVE_MS = 1800;
const KEYS_IDLE_MS = 6000;

const open = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
function hideIn(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => { open.value = false; }, ms);
}
function toggle() {
  open.value = !open.value;
  if (open.value) hideIn(KEYS_IDLE_MS);
  else clearTimeout(timer);
}
function touched() {
  if (open.value) hideIn(KEYS_IDLE_MS);
}
function left() {
  if (open.value) hideIn(KEYS_LEAVE_MS);
}
watch(() => props.locked, (locked) => {
  if (!locked) return;
  open.value = false;
  clearTimeout(timer);
});
onBeforeUnmount(() => clearTimeout(timer));

const shown = computed(() => open.value && !props.locked);
const keyClass = computed(() => currentTheme() === "circus" ? "ui-btn small" : "key");
const fontPx = computed(() => FM_DESK_LYRICS_SIZES[props.size] ?? FM_DESK_LYRICS_SIZES[1]);
</script>

<template>
  <div
    class="desk-lyrics" :class="{ open: shown, locked }" :style="{ '--lyric-px': `${fontPx}px` }"
    @pointermove="touched" @pointerdown="touched" @pointerleave="left"
  >
    <nav class="keys" aria-label="桌面歌词" :inert="!shown">
      <button type="button" :class="keyClass" title="上一首" aria-label="上一首" @click="emit('op', 'prev')"><Icon name="prev" :size="16" /></button>
      <button type="button" :class="keyClass" :title="playing ? '暂停' : '播放'" :aria-label="playing ? '暂停' : '播放'" @click="emit('op', 'toggle')">
        <Icon :name="playing ? 'pause' : 'play'" :size="18" />
      </button>
      <button type="button" :class="keyClass" title="下一首" aria-label="下一首" @click="emit('op', 'next')"><Icon name="skip" :size="16" /></button>
      <i class="gap" aria-hidden="true"></i>
      <button type="button" class="text" :class="keyClass" title="缩小字号" aria-label="缩小字号" :disabled="size <= 0" @click="emit('op', 'smaller')">A−</button>
      <button
        type="button" class="text" :class="keyClass" title="放大字号" aria-label="放大字号" :disabled="size >= FM_DESK_LYRICS_SIZES.length - 1"
        @click="emit('op', 'bigger')"
      >A+</button>
      <i class="gap" aria-hidden="true"></i>
      <button type="button" class="grip" :class="keyClass" title="移动" aria-label="移动" @pointerdown="emit('grip', $event)"><Icon name="move" :size="16" /></button>
      <button type="button" :class="keyClass" title="锁定" aria-label="锁定" @click="emit('op', 'lock')"><Icon name="lock" :size="16" /></button>
      <button type="button" :class="keyClass" title="关闭" aria-label="关闭" @click="emit('op', 'close')"><Icon name="close" :size="16" /></button>
    </nav>
    <p class="line" :title="shown ? undefined : text" @click="toggle">{{ text || " " }}</p>
  </div>
</template>

<style scoped>
.desk-lyrics {
  box-sizing: border-box; width: fit-content; max-width: 100%; margin-inline: auto; padding: 4px 18px 6px;
  border-radius: 16px; display: flex; flex-direction: column; align-items: center; gap: 2px;
  font-family: var(--font); user-select: none; transition: background-color 0.2s ease;
}
.desk-lyrics:not(.locked):hover { background: rgba(var(--shadow-rgb), 0.16); }
.desk-lyrics.open, .desk-lyrics.open:hover { background: rgba(var(--shadow-rgb), 0.38); }
.desk-lyrics.locked { pointer-events: none; }

.keys {
  display: flex; align-items: center; justify-content: center; gap: 4px; height: 30px;
  opacity: 0; pointer-events: none; transition: opacity 0.2s ease;
}
.open .keys { opacity: 1; pointer-events: auto; }
.key {
  width: 28px; height: 28px; padding: 0; border: 0; border-radius: 50%;
  display: grid; place-items: center; background: transparent; color: #FFFFFF; cursor: pointer;
  transition: background-color 0.15s ease, transform 0.15s ease;
}
.key:hover:not(:disabled) { background: rgba(255, 255, 255, 0.16); transform: translateY(-1px); }
.key:disabled { opacity: 0.4; cursor: default; }
.key.text { font: 700 13px/1 var(--font-latin); letter-spacing: 0.02em; }
.key.grip { cursor: move; }
.gap { width: 1px; height: 16px; margin: 0 6px; background: rgba(255, 255, 255, 0.3); }

.line {
  max-width: 100%; margin: 0; font-size: var(--lyric-px); line-height: 1.32; font-weight: 700; letter-spacing: 0.02em;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #FFF8F4; cursor: pointer;
  text-shadow: 0 0 2px rgba(var(--shadow-rgb), 0.6), 0 1px 4px rgba(var(--shadow-rgb), 0.45);
}

:root[data-theme="circus"] .line {
  background: var(--rose-gold);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  -webkit-text-stroke: 0.04em var(--c-900);
  text-shadow: none;
  filter: drop-shadow(0 1px 1px var(--c-900));
}
:root[data-theme="circus"] .desk-lyrics:not(.locked):hover { background: color-mix(in srgb, var(--velvet) 18%, transparent); }
:root[data-theme="circus"] .desk-lyrics.open, :root[data-theme="circus"] .desk-lyrics.open:hover {
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge), var(--shadow-paper);
}
:root[data-theme="circus"] .keys .ui-btn { width: 28px; padding: 0; }
:root[data-theme="circus"] .keys .text { font: 800 var(--fs-body)/1 var(--font-latin); }
:root[data-theme="circus"] .keys .grip { cursor: move; }
:root[data-theme="circus"] .gap { background: var(--rose-gold-edge); }
@media (prefers-reduced-motion: reduce) {
  :root[data-theme="circus"] .keys .ui-btn { transform: none; transition: none; }
}
</style>
