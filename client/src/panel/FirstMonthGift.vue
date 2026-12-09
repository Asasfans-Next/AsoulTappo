<script setup lang="ts">
// The first month's confetti across the panel and its gift's dialog (stores/firstMonth.ts), after the panel's opening
// queue: the update, announcements, new skins and the update reward come first.
import { onBeforeUnmount } from "vue";
import { usePageActive } from "../composables/usePageActive";
import { COINS } from "../firstMonth";
import { claimFirstMonth, closeFirstMonth, firstMonth, signInForFirstMonth, startFirstMonth } from "../stores/firstMonth";
import { panelQueueBusy } from "../stores/guide";
import { ui } from "../stores/ui";
import Confetti from "../ui/Confetti.vue";
import Modal from "../ui/Modal.vue";
import { COIN } from "./park/coin";
import { popCoins } from "./park/pops";

const active = usePageActive();
const stop = startFirstMonth(() => active.value, () => !panelQueueBusy.value);
onBeforeUnmount(stop);

async function claim() {
  const coins = await claimFirstMonth();
  if (coins > 0) popCoins(coins);
}
function signIn() {
  signInForFirstMonth();
  ui.page = "settings";
}
</script>

<template>
  <Confetti v-if="firstMonth.burst" class="first-month-confetti" :run="firstMonth.burst" />
  <Modal v-if="firstMonth.open" title="满月快乐" heading @close="closeFirstMonth">
    <p class="gift"><img :src="COIN" alt="驼币" draggable="false" />+{{ COINS }}</p>
    <p v-if="firstMonth.note" class="note">{{ firstMonth.note }}</p>
    <p v-else-if="firstMonth.phase === 'login'" class="note">登录 Asasfans 账号后领取</p>
    <div class="acts">
      <button v-if="firstMonth.phase === 'login'" type="button" class="ui-btn primary" @click="signIn">登录</button>
      <button v-else type="button" class="ui-btn primary" :disabled="firstMonth.busy" @click="claim">领取</button>
    </div>
  </Modal>
</template>

<style scoped>
/* Over the dialogs (the panel's overlay is 5): the bits fly past the gift's dialog as it comes up. */
.first-month-confetti { z-index: 6; }
.gift {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 8px 0 0;
  color: var(--coral-ink);
  font: 800 40px/1 var(--font-latin);
}
.gift img { width: 40px; height: 40px; }
.note {
  margin: 12px 0 0;
  text-align: center;
  color: var(--ink-2);
  font: 700 var(--fs-label)/1.4 var(--font);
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
