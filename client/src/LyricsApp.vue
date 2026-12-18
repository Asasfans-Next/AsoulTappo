<script setup lang="ts">
// The radio's lyrics over the desktop (src-tauri/src/lib.rs, open_lyrics): the line being sung over whatever is behind,
// its keys a click away (radio/DeskLyricsView.vue). The window moves by the keys' grip; locked, the pointer goes
// through it and it is unlocked from the radio.
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { computed, onMounted } from "vue";
import { isTauri } from "./composables/tauri";
import { deskLyrics, deskLyricsClock, deskLyricsOp } from "./desktop/lyricsBridge";
import DeskLyricsView from "./radio/DeskLyricsView.vue";
import type { DeskLyricsOp } from "./radio/deskLyrics";
import { useDeskLine } from "./radio/useDeskLine";
import { FM_DESK_LYRICS_SIZES, settings } from "./stores/settings";

const line = useDeskLine(deskLyrics, deskLyricsClock, "AsoulTappo 电台");
const playing = computed(() => deskLyricsClock.value.playing);

// The track's keys go to the desk, which plays; the window's own settings are kept here and synced back.
function op(name: DeskLyricsOp) {
  switch (name) {
    case "bigger":
    case "smaller":
      settings.fmDeskLyricsSize = Math.min(FM_DESK_LYRICS_SIZES.length - 1,
        Math.max(0, settings.fmDeskLyricsSize + (name === "bigger" ? 1 : -1)));
      break;
    case "lock":
      settings.fmDeskLyricsLocked = true;
      if (isTauri) void invoke("set_lyrics_locked", { locked: true }).catch(() => {});
      break;
    case "close":
      settings.fmDeskLyrics = false;
      break;
    default:
      void deskLyricsOp(name).catch(() => {});
  }
}
function grip(e: PointerEvent) {
  if (e.button !== 0 || !isTauri) return;
  void getCurrentWindow().startDragging().catch(() => {});
}

onMounted(async () => {
  // Created hidden; shown once drawn, without taking the keyboard.
  if (isTauri) await invoke("show_lyrics").catch(() => {});
});
</script>

<template>
  <main class="lyrics-window">
    <DeskLyricsView
      :frame="line" :playing="playing" :size="settings.fmDeskLyricsSize" :locked="settings.fmDeskLyricsLocked"
      @op="op" @grip="grip"
    />
  </main>
</template>

<style>
html, body, #app { margin: 0; height: 100%; background: transparent; overflow: hidden; }
</style>

<style scoped>
.lyrics-window {
  box-sizing: border-box; height: 100vh; padding: 0 8px 4px; cursor: default;
  display: flex; flex-direction: column; justify-content: flex-end;
}
</style>
