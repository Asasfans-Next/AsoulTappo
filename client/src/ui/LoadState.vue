<script setup lang="ts">
// A list's state in place of its rows: loading, failed with a retry key, or empty with a line and optional keys (the
// slot's go beside the action's). A list that did not load says so here; "暂无" is for one that loaded with nothing in it.
defineProps<{ text: string; hint?: string; action?: string; error?: boolean }>();
defineEmits<{ action: [] }>();
</script>

<template>
  <div class="load-state" :class="{ error }" :role="error ? 'alert' : 'status'">
    <p class="text">{{ text }}</p>
    <p v-if="hint" class="hint">{{ hint }}</p>
    <div v-if="action || $slots.default" class="keys">
      <button v-if="action" type="button" class="ui-btn small" @click="$emit('action')">{{ action }}</button>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.load-state { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 36px 16px; text-align: center; }
.text { margin: 0; font-size: 14px; font-weight: 700; color: var(--ink-2); }
.error .text { color: var(--bad-ink); }
.hint { margin: 0; font-size: 12px; color: var(--ink-3); }
.keys { display: flex; gap: 8px; margin-top: 6px; }
</style>
