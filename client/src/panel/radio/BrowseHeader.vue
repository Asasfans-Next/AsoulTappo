<script setup lang="ts">
// The browse title, result count and search field, with room for a primary action and a search scope.
import Icon from "../../ui/Icon.vue";

defineProps<{ title: string; count?: number | string; unit: string; placeholder: string; maxlength?: number }>();
defineEmits<{ search: [] }>();
const query = defineModel<string>({ required: true });
</script>

<template>
  <header class="browse-head">
    <h2 class="ui-label">{{ title }}<small v-if="count != null">{{ count.toLocaleString("zh-CN") }} {{ unit }}</small></h2>
    <slot name="action" />
    <form role="search" @submit.prevent="$emit('search')">
      <Icon name="search" :size="16" />
      <input
        v-model="query" type="search" class="ui-input" :maxlength="maxlength ?? 200" :placeholder="placeholder"
        :aria-label="'搜索' + title" spellcheck="false"
      />
      <slot />
    </form>
  </header>
</template>

<style scoped>
.browse-head, form { display: flex; align-items: center; gap: 16px; }
.ui-label { margin: 0; font-size: var(--fs-heading); }
.ui-label small { font-family: var(--font-latin); font-variant-numeric: tabular-nums; }
form { position: relative; margin-left: auto; gap: 10px; color: var(--ink-3); }
form > :first-child { position: absolute; left: 12px; pointer-events: none; }
.ui-input { width: 274px; padding-left: 36px; background: var(--c-100); --paper: 1; }
.ui-input:not(:focus) { box-shadow: none; }
</style>
