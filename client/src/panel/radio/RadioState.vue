<script setup lang="ts">
// A list's state in place of its rows: loading, failed with a retry key, or empty with a line and an optional key.
defineProps<{ text: string; hint?: string; action?: string; error?: boolean }>();
defineEmits<{ action: [] }>();
</script>

<template>
  <div class="radio-state" :class="{ error }" :role="error ? 'alert' : 'status'">
    <p class="text">{{ text }}</p>
    <p v-if="hint" class="hint">{{ hint }}</p>
    <button v-if="action" type="button" class="ui-btn small" @click="$emit('action')">{{ action }}</button>
  </div>
</template>

<style scoped>
.radio-state { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 36px 16px; text-align: center; }
.text { margin: 0; font-size: 14px; font-weight: 700; color: var(--ink-2); }
.error .text { color: var(--bad-ink); }
.hint { margin: 0; font-size: 12px; color: var(--ink-3); }
.radio-state .ui-btn { margin-top: 6px; }
</style>
