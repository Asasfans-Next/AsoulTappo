<script setup lang="ts">
// How a ticket is had, standing at the top of the folder: three steps joined by arrows, and apart from them the
// make-up terms. Numbers come from the server (stores/tickets.ts); a term an older server does not send is left out.
import Icon from "../../ui/Icon.vue";

defineProps<{
  /** Minutes online during a broadcast that earn its ticket. */
  minutes: number;
  /** Days after a broadcast it can be made up for, and the price in shards; without a price no make-up cell. */
  days?: number;
  price?: number;
}>();
</script>

<template>
  <div class="flow" role="group" aria-label="票根规则">
    <ol class="steps">
      <li><Icon name="tv" :size="15" /><span>直播时桌宠在线</span></li>
      <li class="arrow" aria-hidden="true"><Icon name="forward" :size="12" /></li>
      <li><Icon name="clock" :size="15" /><span>累计 <b>{{ minutes }}</b> 分钟</span></li>
      <li class="arrow" aria-hidden="true"><Icon name="forward" :size="12" /></li>
      <li><Icon name="ticket" :size="15" /><span>得到票根</span></li>
    </ol>
    <p v-if="price != null" class="makeup">
      <Icon name="repeat" :size="15" />
      <span v-if="days != null">错过 <b>{{ days }}</b> 天内可补</span>
      <span v-else>错过可补</span>
      <span class="price"><Icon name="shard" :size="12" /><b>{{ price }}</b></span>
    </p>
  </div>
</template>

<style scoped>
/* One strip of paper: the steps, and after a wider gap the make-up terms. */
.flow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px 16px;
  flex-wrap: wrap;
  padding: 0 12px;
  min-height: 36px;
  box-sizing: border-box;
  border-radius: var(--radius-m);
  background: var(--surface);
  --paper: 1;
  color: var(--ink-2);
  box-shadow: var(--shadow-paper);
  font: 800 var(--fs-label)/1 var(--font);
  white-space: nowrap;
}
.steps,
.makeup {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  padding: 0;
  min-height: 36px;
}
.steps {
  list-style: none;
}
.steps li {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.steps li > :deep(svg),
.makeup > :deep(svg) {
  color: var(--coral-ink);
}
.steps .arrow {
  color: var(--ink-3);
}
.steps .arrow > :deep(svg) {
  color: inherit;
}
b {
  font: 800 var(--fs-strong)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.makeup {
  flex: none;
}
.price {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--coral-ink);
}
.price b {
  font-size: var(--fs-label);
  color: inherit;
}
</style>
