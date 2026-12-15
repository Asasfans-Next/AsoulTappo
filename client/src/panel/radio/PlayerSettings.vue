<script setup lang="ts">
// The player's settings (design section 7.3), with the desktop lyrics and the pet's lyric bubble added: the web
// radio's floating lyrics settings have no place here, the desktop lyrics window is this app's own.
import { settings as fmSettings, type AppSettings } from "../../fm/settings-store";
import { playerState } from "../../fm/player-store";
import { fm } from "../../radio/remote";
import { FM_DESK_LYRICS_SIZES, settings } from "../../stores/settings";
import Modal from "../../ui/Modal.vue";
import SegTabs from "../../ui/SegTabs.vue";

const emit = defineEmits<{ close: [] }>();

const SOURCES = [{ id: "lyrics", label: "歌词同步优先" }, { id: "studio", label: "精修优先" }, { id: "live", label: "直播原声优先" }] as const;
const QUEUE_END = [{ id: "loop", label: "从头继续" }, { id: "stop", label: "停止" }] as const;
const SIZES = [{ id: "s", label: "小" }, { id: "m", label: "中" }, { id: "l", label: "大" }, { id: "xl", label: "特大" }] as const;
const ALIGN = [{ id: "left", label: "靠左" }, { id: "center", label: "居中" }] as const;
const DESK_SIZES = FM_DESK_LYRICS_SIZES.map((_, i) => ({ id: String(i), label: ["小", "中", "大", "特大"][i] ?? String(i) }));

function set(patch: Partial<AppSettings>) {
  void fm("updateSettings", patch);
}
</script>

<template>
  <Modal title="播放器设置" heading well @close="emit('close')">
    <div class="sheet">
      <h4 class="ui-label"><span>播放</span></h4>
      <div class="ui-group ui-frame">
        <div class="ui-row">
          <span>默认音源</span>
          <SegTabs
            :tabs="[...SOURCES]" :model-value="fmSettings.sourcePreference" label="默认音源"
            @update:model-value="set({ sourcePreference: $event })"
          />
        </div>
        <div class="ui-row">
          <label for="fm-loudness">音量均衡</label>
          <input id="fm-loudness" class="ui-switch" type="checkbox" :checked="playerState.loudnessEnabled" @change="fm('toggleLoudnessEnabled')" />
        </div>
        <div class="ui-row">
          <span>列表播完以后</span>
          <SegTabs :tabs="[...QUEUE_END]" :model-value="fmSettings.queueEnd" label="列表播完以后" @update:model-value="set({ queueEnd: $event })" />
        </div>
      </div>

      <h4 class="ui-label"><span>歌词</span></h4>
      <div class="ui-group ui-frame">
        <div class="ui-row">
          <span>歌词字号</span>
          <SegTabs :tabs="[...SIZES]" :model-value="fmSettings.lyricsSize" label="歌词字号" @update:model-value="set({ lyricsSize: $event })" />
        </div>
        <div class="ui-row">
          <span>歌词对齐</span>
          <SegTabs :tabs="[...ALIGN]" :model-value="fmSettings.lyricsAlign" label="歌词对齐" @update:model-value="set({ lyricsAlign: $event })" />
        </div>
        <div class="ui-row">
          <label for="fm-static">自动显示文本歌词</label>
          <input
            id="fm-static" class="ui-switch" type="checkbox" :checked="fmSettings.showStaticLyrics"
            @change="set({ showStaticLyrics: ($event.target as HTMLInputElement).checked })"
          />
        </div>
      </div>

      <h4 class="ui-label"><span>桌面歌词</span></h4>
      <div class="ui-group ui-frame">
        <div class="ui-row">
          <label for="fm-desk">桌面歌词</label>
          <input id="fm-desk" v-model="settings.fmDeskLyrics" class="ui-switch" type="checkbox" />
        </div>
        <div class="ui-row">
          <label for="fm-desk-lock">锁定位置</label>
          <input id="fm-desk-lock" v-model="settings.fmDeskLyricsLocked" class="ui-switch" type="checkbox" :disabled="!settings.fmDeskLyrics" />
        </div>
        <div class="ui-row">
          <span>字号</span>
          <SegTabs
            :tabs="DESK_SIZES" :model-value="String(settings.fmDeskLyricsSize)" label="桌面歌词字号"
            @update:model-value="settings.fmDeskLyricsSize = Number($event)"
          />
        </div>
      </div>

      <h4 class="ui-label"><span>桌宠</span></h4>
      <div class="ui-group ui-frame">
        <div class="ui-row">
          <label for="fm-pet">桌宠显示歌词</label>
          <input id="fm-pet" v-model="settings.fmPetLyrics" class="ui-switch" type="checkbox" />
        </div>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.sheet { display: flex; flex-direction: column; min-width: 520px; }
.ui-group + .ui-label { margin-top: 18px; }
</style>
