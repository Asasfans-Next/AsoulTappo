<script setup lang="ts">
// Loading rows follow the cover, text and time columns of the full and compact track lists.
defineProps<{ compact?: boolean }>();
</script>

<template>
  <div class="rows" :class="{ compact }" role="status" aria-label="加载中">
    <div v-for="i in compact ? 12 : 7" :key="i" class="row" aria-hidden="true">
      <span class="cover"></span>
      <span class="main">
        <span class="title"></span>
        <span v-if="!compact" class="sub"></span>
      </span>
      <span v-if="!compact" class="date"></span>
      <span v-if="!compact" class="duration"></span>
    </div>
  </div>
</template>

<style scoped>
.rows { display: grid; gap: 2px 16px; padding: 6px; border-radius: var(--radius-l); background: var(--c-100); --paper: 1; }
.rows.compact { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.row {
  display: grid; grid-template-columns: 36px minmax(0, 1fr) 64px 40px 58px; gap: 12px; align-items: center;
  box-sizing: border-box; height: 52px; padding: 6px 8px;
}
.compact .row { grid-template-columns: 36px minmax(0, 1fr) 58px; height: 48px; }
.main { display: flex; flex-direction: column; gap: 7px; }
.cover, .title, .sub, .date, .duration {
  height: 10px; border-radius: var(--radius-s); background: color-mix(in srgb, var(--ink-3) 14%, var(--surface));
}
.cover { height: 36px; }
.title { width: 44%; height: 12px; }
.row:nth-child(3n) .title { width: 56%; }
.sub { width: 62%; }
.duration { width: 28px; justify-self: end; }
</style>
