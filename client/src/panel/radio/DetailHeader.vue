<script setup lang="ts">
// The head of a detail page (design section 5): the cover on the left; on the right the kind, the title, a line of
// facts, and the page's keys (the slot): play all, shuffle, its ⋯ menu.
import Cover from "./Cover.vue";

defineProps<{ kind: string; title: string; cover?: string | null; facts?: readonly string[]; wide?: boolean; round?: boolean }>();
</script>

<template>
  <header class="detail-head" :class="{ wide, round }">
    <Cover class="cover" :url="cover" size="lg" />
    <div class="text">
      <small class="kind">{{ kind }}</small>
      <h2 class="title">{{ title }}</h2>
      <p v-if="facts?.length" class="facts"><span v-for="(f, i) in facts" :key="i">{{ f }}</span></p>
      <slot name="below" />
      <div class="keys"><slot /></div>
    </div>
  </header>
</template>

<style scoped>
.detail-head { display: flex; gap: 20px; align-items: flex-end; }
.cover { width: 168px; height: 168px; border-radius: var(--radius-m); box-shadow: 0 6px 18px rgba(var(--shadow-rgb), 0.12); }
.wide .cover { width: 256px; height: 144px; }
.round .cover { border-radius: 50%; }
.text { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 6px; }
.kind { font-size: 12px; font-weight: 700; color: var(--coral-ink); letter-spacing: 0.06em; }
.title { margin: 0; font-size: 24px; line-height: 1.25; font-weight: 800; color: var(--ink); overflow-wrap: anywhere; }
.facts { margin: 0; display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 13px; color: var(--ink-2); }
.keys { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
</style>
