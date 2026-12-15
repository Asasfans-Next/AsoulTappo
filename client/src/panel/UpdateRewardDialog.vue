<script setup lang="ts">
// Update rewards for this version, offered after the update dialog, the announcements and the launch spotlight (before a
// spotlight that takes the panel over, SignalSpotlight.vue). Closing it without claiming puts it away until the panel
// window opens again.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import Modal from "../ui/Modal.vue";
import Icon from "../ui/Icon.vue";
import { claimUpdateRewards, updateRewards } from "../stores/player";
import { noticeBoardShown, updateDialogOpen } from "../stores/update";
import { signalUp, spotlightAhead } from "../stores/spotlight";
import { panelQueue } from "../stores/guide";

const total = computed(() => updateRewards.value.reduce((n, r) => n + r.shards, 0));
const key = computed(() => updateRewards.value.map((r) => r.id).join(","));
const putAway = ref("");
const busy = ref(false);
// Not under a draw's reveal either, whose keys would reach it there.
const shown = computed(() => total.value > 0 && !updateDialogOpen.value && !noticeBoardShown.value && !spotlightAhead.value
  && !signalUp.value && !panelQueue.reveal && putAway.value !== key.value);
// The guide waits for it (stores/guide.ts). At once: the pool's opening must see it come up as the spotlight before it
// goes (BannerStage.vue), not a moment later.
watch(shown, (up) => { panelQueue.reward = up; }, { immediate: true, flush: "sync" });
onBeforeUnmount(() => { panelQueue.reward = false; });

async function claim() {
  busy.value = true;
  try {
    await claimUpdateRewards();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Modal v-if="shown" title="更新奖励" heading @close="putAway = key">
    <p class="gift"><Icon name="shard" :size="30" />+{{ total.toLocaleString("en-US") }}</p>
    <div class="acts">
      <button type="button" class="ui-btn primary" :disabled="busy" @click="claim">领取</button>
    </div>
  </Modal>
</template>

<style scoped>
.gift {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 8px 0 0;
  color: var(--coral-ink);
  font: 800 40px/1 var(--font-latin);
}
.acts {
  display: flex;
  justify-content: flex-end;
  margin-top: 24px;
}
.acts .primary {
  min-width: 96px;
}
</style>
