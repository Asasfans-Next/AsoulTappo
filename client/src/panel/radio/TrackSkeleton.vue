<script setup lang="ts">
defineProps<{ compact?: boolean }>();
</script>

<template>
  <div class="rows" :class="{ compact }" role="status" aria-label="加载中">
    <span v-for="i in compact ? 12 : 7" :key="i" aria-hidden="true"></span>
  </div>
</template>

<style scoped>
.rows { display: grid; gap: 2px 16px; padding: 6px; border-radius: var(--radius-l); background: var(--c-100); --paper: 1; }
.rows.compact { grid-template-columns: repeat(2, 1fr); }
.rows span { display: flex; gap: 12px; align-items: center; padding: 0 8px; height: 52px; }
.compact span { height: 48px; }
.rows span::before, .rows span::after {
  content: ""; background: color-mix(in oklab, var(--ink-3) 14%, var(--surface)); --paper: 1; border-radius: var(--radius-s);
}
.rows span::before { width: 36px; height: 36px; }
.rows span::after { width: 44%; height: 12px; }
.rows span:nth-child(3n)::after { width: 56%; }
</style>
