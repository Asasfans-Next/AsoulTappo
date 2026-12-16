<script setup lang="ts">
// A poster's rules: the chance of a new piece as the poster fills, worked out from the server's numbers, and the few
// rules that go with it. The row of where the poster stands now is marked.
import { computed } from "vue";
import { formatCount } from "../../income";
import { chanceText, getPoster, pieceCount, posterOdds, sureCount } from "../../posters";
import { posterConfig } from "../../stores/posters";
import Modal from "../../ui/Modal.vue";
import { shown } from "./shop";

const props = defineProps<{ posterId: string }>();
const emit = defineEmits<{ close: [] }>();

const poster = computed(() => getPoster(props.posterId));
const cfg = computed(() => posterConfig(props.posterId) ?? null);
const n = computed(() => (poster.value ? pieceCount(poster.value) : 0));
const first = computed(() => (cfg.value ? sureCount(n.value, cfg.value.sure) : 0));
const have = computed(() => (shown.id === props.posterId ? shown.have : 0));
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Rows: the part that is certain, then steps of the rest. */
const rows = computed(() => {
  const c = cfg.value;
  if (!c || !n.value) return [];
  const out = [{ key: "sure", at: `0–${pct(c.sure)}`, chance: "100%", on: have.value <= first.value }];
  const marks = [0.6, 0.7, 0.8, 0.9, 0.95].filter((m) => m > c.sure);
  marks.forEach((m, i) => {
    const at = Math.round(n.value * m);
    const next = marks[i + 1] !== undefined ? Math.round(n.value * marks[i + 1]!) : n.value;
    out.push({
      key: `${m}`, at: pct(m), chance: chanceText(posterOdds(n.value, at, 0, c).chance),
      // The first step reaches back to where the certain part ends.
      on: have.value >= (i === 0 ? first.value + 1 : at) && have.value < next,
    });
  });
  return out;
});
</script>

<template>
  <Modal :title="`${poster?.name ?? ''}拼图规则`" heading @close="emit('close')">
    <template v-if="cfg && poster">
      <table class="rates">
        <thead><tr><th>拼图进度</th><th>新块概率</th></tr></thead>
        <tbody>
          <tr v-for="r in rows" :key="r.key" :class="{ on: r.on, sure: r.key === 'sure' }">
            <td><span class="kind"><i class="swatch" aria-hidden="true"></i>{{ r.at }}</span></td>
            <td class="num">{{ r.chance }}</td>
          </tr>
        </tbody>
      </table>
      <ul class="rules">
        <li>共 {{ n }} 块，每抽 <b>{{ formatCount(cfg.price) }}</b> 碎片，得到其中一块</li>
        <li>前 {{ first }} 块每抽必出新块</li>
        <li>之后新块概率 = 未拼块数 ÷ {{ n - first }}</li>
        <li>连续 {{ cfg.pity }} 抽重复，下一抽必出新块</li>
        <li>十连中途拼满时，按实际抽数扣碎片</li>
        <li>拼满得到亲签海报，收进图鉴</li>
      </ul>
    </template>
    <p v-else class="wait" role="status">连接服务器后显示</p>
  </Modal>
</template>

<style scoped>
/* The table of the resonance page's odds (ResonancePage.vue). */
.rates {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-body);
}
th {
  padding: 2px 8px 9px;
  border-bottom: 1px solid var(--c-200);
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-3);
  text-align: right;
  white-space: nowrap;
}
th:first-child {
  text-align: left;
}
td {
  padding: 9px 8px;
  border-bottom: 1px solid var(--c-100);
  font-weight: 700;
  color: var(--ink);
  white-space: nowrap;
}
tbody tr:last-child td {
  border-bottom: 0;
}
.kind {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink-2);
}
.swatch {
  flex: none;
  width: 4px;
  height: 13px;
  border-radius: 2px;
  background: var(--c-200);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.sure .swatch {
  background: var(--c-500);
  --paper: 0;
}
:root[data-theme="circus"] .sure .swatch {
  background: var(--c-700);
}
/* Where the poster stands now. */
tr.on {
  background: linear-gradient(90deg, var(--c-100), transparent 80%);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
tr.on .kind,
tr.on .num {
  color: var(--coral-ink);
}
.num {
  text-align: right;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.rules {
  margin: 12px 0 0;
  padding: 8px 12px 8px 28px;
  border-radius: var(--radius-s);
  background: var(--c-50);
  --paper: 1;
  font-size: var(--fs-label);
  line-height: 1.7;
  color: var(--ink-2);
}
.rules b {
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink);
}
.wait {
  margin: 0;
  padding: 16px 0 8px;
  text-align: center;
  font-size: var(--fs-body);
  font-weight: 700;
  color: var(--ink-3);
}
</style>
