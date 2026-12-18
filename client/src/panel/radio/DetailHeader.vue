<script setup lang="ts">
// A catalog cover or member portrait beside the title, facts, optional credits and a single row of keys.
import Cover from "./Cover.vue";
import CoverCard from "./CoverCard.vue";

defineProps<{ kind: string; title: string; cover?: string | null; facts?: readonly string[]; seed?: string; round?: boolean }>();
</script>

<template>
  <header class="detail-head" :class="{ round }">
    <Cover v-if="round" class="portrait" :url="cover" size="lg" />
    <CoverCard v-else :url="cover" :seed="seed" size="lg" />
    <div class="text">
      <div class="kind"><small>{{ kind }}</small><slot name="tags" /></div>
      <h2 class="title">{{ title }}</h2>
      <p v-if="facts?.length" class="facts"><span v-for="(f, i) in facts" :key="i">{{ f }}</span></p>
      <slot name="below" />
      <div class="keys"><slot /></div>
    </div>
  </header>
</template>

<style scoped>
.detail-head { display: grid; grid-template-columns: 256px minmax(0, 1fr); align-items: center; gap: 22px; padding: 0 4px 6px; }
.detail-head.round { grid-template-columns: 128px minmax(0, 1fr); }
.portrait { width: 128px; height: 128px; border-radius: 50%; }
.text { display: flex; flex-direction: column; gap: 5px; overflow-wrap: anywhere; }
.kind { display: flex; align-items: baseline; gap: 10px; }
.kind small { flex: none; font-size: var(--fs-label); font-weight: 800; color: var(--ink-3); }
.title { margin: 0; font-size: var(--fs-title); line-height: 1.2; font-weight: 800; color: var(--ink); }
.facts {
  margin: 0; display: flex; flex-wrap: wrap; gap: 2px 14px; color: var(--ink-2);
  font: 600 var(--fs-body)/1.4 var(--font-latin); font-variant-numeric: tabular-nums;
}
.keys { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 5px; }
.keys:empty { display: none; }
</style>
