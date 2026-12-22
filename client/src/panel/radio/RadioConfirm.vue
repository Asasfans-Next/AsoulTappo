<script setup lang="ts">
// A question before something with an effect beyond this list: its title, and the two keys. `danger`: it cannot be taken
// back (clearing the queue, deleting a playlist).
import Modal from "../../ui/Modal.vue";

defineProps<{ title: string; confirm: string; danger?: boolean }>();
const emit = defineEmits<{ close: []; confirm: [] }>();
</script>

<template>
  <Modal :title="title" heading @close="emit('close')">
    <div class="keys">
      <button type="button" class="ui-btn" @click="emit('close')">取消</button>
      <button type="button" class="ui-btn" :class="danger ? 'danger' : 'primary'" @click="emit('confirm'); emit('close')">{{ confirm }}</button>
    </div>
  </Modal>
</template>

<style scoped>
.keys { display: flex; justify-content: flex-end; gap: 10px; padding-top: 6px; }
</style>
