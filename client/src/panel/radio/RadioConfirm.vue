<script setup lang="ts">
// A question before something that cannot be taken back (clearing the queue): its title, and the two keys.
import Modal from "../../ui/Modal.vue";

defineProps<{ title: string; confirm: string }>();
const emit = defineEmits<{ close: []; confirm: [] }>();
</script>

<template>
  <Modal :title="title" heading @close="emit('close')">
    <div class="keys">
      <button type="button" class="ui-btn" @click="emit('close')">取消</button>
      <button type="button" class="ui-btn primary" @click="emit('confirm'); emit('close')">{{ confirm }}</button>
    </div>
  </Modal>
</template>

<style scoped>
.keys { display: flex; justify-content: flex-end; gap: 10px; padding-top: 6px; }
</style>
