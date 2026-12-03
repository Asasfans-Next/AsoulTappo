<script setup lang="ts">
import { computed } from "vue";
import Modal from "../ui/Modal.vue";
import { reducedMotion } from "../stores/theme";
import {
  dismissUpdate, installUpdate, openDownloadPage, otaRevoked, updateBusy, updateDialogOpen, updateFailed,
  updateForced, updateKind, updateOffer, updatePercent, updateReady,
} from "../stores/update";

const title = computed(() => {
  if (otaRevoked.value) return "需要重启恢复";
  return updateForced.value ? "需要更新" : "发现新版本";
});

const label = computed(() => {
  if (updateBusy.value) {
    if (updatePercent.value != null) return `${updatePercent.value}%`;
    if (updateReady.value) return updateKind.value === "ota" ? "重启中" : "安装中";
    return "下载中";
  }
  if (updateFailed.value) return updateKind.value === "ota" ? "重试" : "去下载页";
  if (updateReady.value) return updateKind.value === "ota" ? "立即重启生效" : "立即安装更新";
  return "更新";
});

const failedNote = computed(() =>
  updateKind.value === "ota" ? "热更新暂未完成，请稍后重试" : "自动更新失败，请到下载页手动安装",
);
</script>

<template>
  <Modal v-if="updateDialogOpen && updateOffer" :title="title" heading :locked="updateForced" @close="dismissUpdate">
    <p class="ver">{{ updateOffer.version }}</p>
    <p v-if="updateOffer.notes" class="notes">{{ updateOffer.notes }}</p>
    <p v-if="updateFailed" role="status" class="failed">{{ failedNote }}</p>
    <div class="acts">
      <button v-if="!updateForced" type="button" class="ui-btn" :disabled="updateBusy" @click="dismissUpdate">稍后</button>
      <button v-if="updateKind === 'shell' && !updateFailed" type="button" class="ui-btn" @click="openDownloadPage">去网页下载</button>
      <button
        type="button" class="ui-btn primary" :class="{ pulse: !updateBusy && !reducedMotion }"
        :aria-busy="updateBusy || undefined" @click="installUpdate"
      >{{ label }}</button>
    </div>
  </Modal>
</template>

<style scoped>
.ver {
  margin: 0;
  font: 800 40px/1 var(--font-latin);
  color: var(--ink);
}
.notes {
  margin: 14px 0 0;
  white-space: pre-wrap;
  font-size: var(--fs-strong);
  font-weight: 700;
  line-height: 1.55;
  color: var(--ink);
}
.failed {
  margin: 14px 0 0;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--coral-ink);
}
.acts {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}
.acts .primary {
  min-width: 96px;
}
</style>
