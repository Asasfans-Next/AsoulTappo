<script setup lang="ts">
// A titled row of cards that scrolls sideways (the home page's shelves, a member's sessions and works). The cards are
// the slot's; an optional link key at the right of the title.
defineProps<{ title: string; link?: string }>();
defineEmits<{ link: [] }>();
</script>

<template>
  <section class="shelf">
    <header class="head">
      <h3>{{ title }}</h3>
      <slot name="head" />
      <button v-if="link" type="button" class="link ui-btn small ghost" @click="$emit('link')">{{ link }}</button>
    </header>
    <div class="row ui-scroll"><slot /></div>
  </section>
</template>

<style scoped>
.shelf { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.head { display: flex; align-items: center; gap: 10px; min-height: 28px; }
.head h3 { margin: 0; font-size: 16px; font-weight: 800; color: var(--ink); }
.link { margin-left: auto; }
.row { display: flex; gap: 12px; overflow-x: auto; overflow-y: hidden; padding: 2px 2px 10px; scroll-snap-type: x proximity; }
.row > :deep(*) { flex: none; scroll-snap-align: start; }
</style>
