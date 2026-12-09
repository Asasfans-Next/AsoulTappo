<script setup lang="ts">
// The warning before the panel's proportions are unlocked (the lock by 面板大小 on the settings page). Its unlock key
// waits WAIT_S seconds, counted on the key, every time the dialog opens.
import { onBeforeUnmount, onMounted, ref } from "vue";
import Modal from "../ui/Modal.vue";

const emit = defineEmits<{ close: []; confirm: [] }>();

const WAIT_S = 3;
const left = ref(WAIT_S);
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  timer = setInterval(() => {
    left.value -= 1;
    if (left.value <= 0) clearInterval(timer);
  }, 1000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <Modal title="解锁拉伸比例" heading @close="emit('close')">
    <div class="sheet">
      <p>解锁后可以拖动面板边缘，随意改变宽高比例。</p>
      <p class="warn">面板只按默认比例设计。改变比例会导致非常多组件出现 bug 和比例问题：错位、重叠、显示不全，部分页面可能无法正常使用。</p>
      <p>再点一次锁即可恢复默认比例。</p>
      <div class="keys">
        <button type="button" class="ui-btn" @click="emit('close')">取消</button>
        <button type="button" class="ui-btn primary" :disabled="left > 0" @click="emit('confirm')">
          {{ left > 0 ? `解锁（${left}）` : "解锁" }}
        </button>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.sheet {
  display: grid;
  gap: 10px;
  width: 340px;
}
p {
  margin: 0;
  font: 600 var(--fs-body)/1.6 var(--font);
}
.warn {
  font-weight: 800;
  color: var(--coral-ink);
}
.keys {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}
.keys .primary {
  min-width: 88px;
  font-variant-numeric: tabular-nums;
}
</style>
