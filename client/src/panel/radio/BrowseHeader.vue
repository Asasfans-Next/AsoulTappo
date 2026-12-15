<script setup lang="ts">
import Icon from "../../ui/Icon.vue";

defineProps<{ title: string; count?: number; unit: string; placeholder: string }>();
defineEmits<{ search: [] }>();
const query = defineModel<string>({ required: true });
</script>

<template>
  <header class="browse-head">
    <h2 class="ui-label">{{ title }}<small v-if="count != null">{{ count.toLocaleString("zh-CN") }} {{ unit }}</small></h2>
    <form role="search" @submit.prevent="$emit('search')">
      <Icon name="search" :size="16" />
      <input v-model="query" type="search" class="ui-input" maxlength="200" :placeholder="placeholder" :aria-label="placeholder" />
    </form>
  </header>
</template>

<style scoped>
.browse-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.ui-label { margin: 0; font-size: var(--fs-heading); }
form { display: flex; position: relative; align-items: center; color: var(--ink-3); }
form > :first-child { position: absolute; left: 12px; pointer-events: none; }
.ui-input { width: 260px; padding-left: 36px; background: var(--c-100); --paper: 1; }
.ui-input:not(:focus) { box-shadow: none; }
</style>
