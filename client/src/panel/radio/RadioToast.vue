<script setup lang="ts">
// The radio's notice (design section 0): a small slip at the bottom middle of the page, above the player bar, gone
// after three seconds; one key when the notice carries an action (已收藏 with 撤销). Notices queue on the desk.
import { onBeforeUnmount, watch } from "vue";
import { fmNotices } from "../../fm/notify";
import { fm, type FmOp } from "../../radio/remote";

const SHOW_MS = 3000;
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => fmNotices[0], (notice) => {
  clearTimeout(timer);
  if (notice) timer = setTimeout(() => void fm("dismissNotice"), SHOW_MS);
}, { immediate: true });
onBeforeUnmount(() => clearTimeout(timer));

function act() {
  const action = fmNotices[0]?.action;
  void fm("dismissNotice");
  if (action) void (fm as (op: FmOp, ...args: unknown[]) => Promise<unknown>)(action.op as FmOp, ...(action.args ?? []));
}
</script>

<template>
  <Transition name="toast" appear>
    <div v-if="fmNotices[0]" :key="fmNotices.length + fmNotices[0].text" class="radio-toast" role="status">
      <span>{{ fmNotices[0].text }}</span>
      <button v-if="fmNotices[0].action" type="button" class="ui-btn small" @click="act">{{ fmNotices[0].action.label }}</button>
    </div>
  </Transition>
</template>

<style scoped>
.radio-toast {
  display: flex; align-items: center; gap: 12px; min-height: 40px; padding: 6px 8px 6px 16px; box-sizing: border-box;
  border-radius: var(--radius-m); background: var(--surface); --paper: 1; color: var(--ink); font-size: 13px; font-weight: 700;
  box-shadow: 0 10px 28px rgba(var(--shadow-rgb), 0.2), 0 2px 6px rgba(var(--shadow-rgb), 0.08);
  white-space: nowrap;
}
:root[data-theme="circus"] .radio-toast {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge), 0 10px 28px rgba(var(--c-900-rgb), 0.2), 0 2px 6px rgba(var(--c-900-rgb), 0.08);
}
.radio-toast:not(:has(.ui-btn)) { padding-right: 16px; }
.toast-enter-active, .toast-leave-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(8px); }
</style>
