<script setup lang="ts">
// The same lyric controls in the player, its settings and the pet's strip.
import { useId } from "vue";
import { settings } from "../stores/settings";

const petId = useId();
const deskId = useId();
const lockId = useId();
</script>

<template>
  <div class="lyrics-switches">
    <label class="pop-row" :for="petId">
      <span>桌宠歌词</span>
      <input :id="petId" v-model="settings.fmPetLyrics" class="ui-switch" type="checkbox" />
    </label>
    <label class="pop-row" :for="deskId">
      <span>桌面歌词</span>
      <input :id="deskId" v-model="settings.fmDeskLyrics" class="ui-switch" type="checkbox" />
    </label>
    <label class="pop-row" :for="lockId" :class="{ disabled: !settings.fmDeskLyrics }">
      <span>锁定桌面歌词</span>
      <input :id="lockId" v-model="settings.fmDeskLyricsLocked" class="ui-switch" type="checkbox" :disabled="!settings.fmDeskLyrics" />
    </label>
  </div>
</template>

<style scoped>
.pop-row {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  min-height: 38px; font-size: var(--fs-body); font-weight: 700; color: var(--ink);
  white-space: nowrap; cursor: pointer;
}
.pop-row + .pop-row { border-top: 1px solid var(--c-100); }
.pop-row.disabled { opacity: 0.5; cursor: default; }
.pop-row input:disabled { cursor: default; }
</style>
