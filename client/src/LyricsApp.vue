<script setup lang="ts">
// The radio's lyrics over the desktop (src-tauri/src/lib.rs, open_lyrics): two rows of lines over whatever is behind,
// the line being sung filling with coral as it goes (radio/deskLyrics.ts). Under the pointer the window shows a
// ground to drag it by and its keys; locked, the pointer goes through it and it is unlocked from the radio.
import { invoke } from "@tauri-apps/api/core";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { isTauri } from "./composables/tauri";
import { deskLyrics, deskLyricsClock, deskLyricsOp } from "./desktop/lyricsBridge";
import { clockTime, deskRows, type DeskLyricsOp } from "./radio/deskLyrics";
import { FM_DESK_LYRICS_SIZES, settings } from "./stores/settings";
import Icon from "./ui/Icon.vue";

const now = ref(Date.now());
let frame = 0;
function tick() {
  now.value = Date.now();
  frame = requestAnimationFrame(tick);
}
// Frames only while the track plays: a paused line stands still.
watch(() => deskLyricsClock.value.playing, (playing) => {
  cancelAnimationFrame(frame);
  now.value = Date.now();
  if (playing) frame = requestAnimationFrame(tick);
}, { immediate: true });

const rows = computed(() => {
  if (!deskLyrics.value.has) return [{ text: "AsoulTappo 电台", fill: null }, { text: "", fill: null }];
  return deskRows(deskLyrics.value, clockTime(deskLyricsClock.value, now.value));
});
const fontPx = computed(() => FM_DESK_LYRICS_SIZES[settings.fmDeskLyricsSize] ?? FM_DESK_LYRICS_SIZES[1]);
const playing = computed(() => deskLyricsClock.value.playing);

const hover = ref(false);
watch(() => settings.fmDeskLyricsLocked, (locked) => { if (locked) hover.value = false; });

function op(name: DeskLyricsOp) {
  void deskLyricsOp(name).catch(() => {});
}
function resize(step: number) {
  settings.fmDeskLyricsSize = Math.min(FM_DESK_LYRICS_SIZES.length - 1, Math.max(0, settings.fmDeskLyricsSize + step));
}
function lock() {
  settings.fmDeskLyricsLocked = true;
  hover.value = false;
  if (isTauri) void invoke("set_lyrics_locked", { locked: true }).catch(() => {});
}
function close() {
  settings.fmDeskLyrics = false;
}
async function drag(e: PointerEvent) {
  if (e.button !== 0 || (e.target as HTMLElement).closest("button") || !isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  void getCurrentWindow().startDragging().catch(() => {});
}

onMounted(async () => {
  // Created hidden; shown once drawn, without taking the keyboard.
  if (isTauri) await invoke("show_lyrics").catch(() => {});
});
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>

<template>
  <main
    class="lyrics-window" :class="{ hover: hover && !settings.fmDeskLyricsLocked }" :style="{ '--lyric-px': `${fontPx}px` }"
    @pointerenter="hover = true" @pointerleave="hover = false" @pointerdown="drag"
  >
    <nav class="keys" aria-label="桌面歌词">
      <button type="button" class="key" title="上一首" aria-label="上一首" @click="op('prev')"><Icon name="prev" :size="16" /></button>
      <button type="button" class="key main" :title="playing ? '暂停' : '播放'" :aria-label="playing ? '暂停' : '播放'" @click="op('toggle')">
        <Icon :name="playing ? 'pause' : 'play'" :size="18" />
      </button>
      <button type="button" class="key" title="下一首" aria-label="下一首" @click="op('next')"><Icon name="skip" :size="16" /></button>
      <i class="gap" aria-hidden="true"></i>
      <button
        type="button" class="key text" title="缩小字号" aria-label="缩小字号" :disabled="settings.fmDeskLyricsSize <= 0"
        @click="resize(-1)"
      >A−</button>
      <button
        type="button" class="key text" title="放大字号" aria-label="放大字号"
        :disabled="settings.fmDeskLyricsSize >= FM_DESK_LYRICS_SIZES.length - 1" @click="resize(1)"
      >A+</button>
      <i class="gap" aria-hidden="true"></i>
      <button type="button" class="key" title="锁定" aria-label="锁定" @click="lock"><Icon name="lock" :size="16" /></button>
      <button type="button" class="key" title="关闭" aria-label="关闭" @click="close"><Icon name="close" :size="16" /></button>
    </nav>
    <div class="rows">
      <p v-for="(row, i) in rows" :key="i" class="row" :class="{ lower: i === 1 }">
        <span class="line">
          <span class="base">{{ row.text || "&nbsp;" }}</span>
          <span
            v-if="row.fill !== null" class="fill" aria-hidden="true"
            :style="{ clipPath: `inset(-20% ${(100 - row.fill * 100).toFixed(2)}% -20% 0)` }"
          >{{ row.text }}</span>
        </span>
      </p>
    </div>
  </main>
</template>

<style>
html, body, #app { margin: 0; height: 100%; background: transparent; overflow: hidden; }
</style>

<style scoped>
.lyrics-window {
  box-sizing: border-box; height: 100vh; padding: 4px 18px 8px; border-radius: 16px;
  display: flex; flex-direction: column; justify-content: flex-end; gap: 2px;
  font-family: var(--font); user-select: none; cursor: default;
  transition: background-color 0.2s ease;
}
.lyrics-window.hover { background: rgba(var(--shadow-rgb), 0.38); cursor: move; }

.keys {
  display: flex; align-items: center; justify-content: center; gap: 4px; height: 30px;
  opacity: 0; pointer-events: none; transition: opacity 0.2s ease;
}
.hover .keys { opacity: 1; pointer-events: auto; }
.key {
  width: 28px; height: 28px; padding: 0; border: 0; border-radius: 50%;
  display: grid; place-items: center; background: transparent; color: #FFFFFF; cursor: pointer;
  transition: background-color 0.15s ease, transform 0.15s ease;
}
.key:hover:not(:disabled) { background: rgba(255, 255, 255, 0.16); transform: translateY(-1px); }
.key:disabled { opacity: 0.4; cursor: default; }
.key.text { font: 700 13px/1 var(--font-latin); letter-spacing: 0.02em; }
.gap { width: 1px; height: 16px; margin: 0 6px; background: rgba(255, 255, 255, 0.3); }

.rows { display: flex; flex-direction: column; }
.row {
  margin: 0; font-size: var(--lyric-px); line-height: 1.32; font-weight: 700; letter-spacing: 0.02em;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.row.lower { text-align: right; }
.line { position: relative; display: inline-block; max-width: 100%; }
.base, .fill {
  text-shadow: 0 0 2px rgba(var(--shadow-rgb), 0.6), 0 1px 4px rgba(var(--shadow-rgb), 0.45);
}
.base { color: #FFF8F4; }
.fill { position: absolute; inset: 0; color: var(--c-400); white-space: nowrap; }
</style>
