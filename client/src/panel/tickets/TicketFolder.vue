<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { formatScheduleTime, toScheduleDateKey } from "../../calendar/time";
import type { LiveTicket, TicketMakeupOffer } from "../../net/api";
import { economy } from "../../stores/economy";
import { status } from "../../stores/player";
import {
  buyTicketMakeup, loadTicketFolder, ticketBuyError, ticketBuying, ticketFolder, ticketMemberColor, ticketMemberName, ticketMembers, ticketSave,
  ticketsEnabled, ticketsError, ticketsLoading, ticketTypeLabels,
} from "../../stores/tickets";
import Modal from "../../ui/Modal.vue";

const minutes = computed(() => economy.value?.tickets?.enabled ? economy.value.tickets.minutes : 0);
const selected = ref<TicketMakeupOffer | null>(null);
const months = computed(() => {
  const groups = new Map<string, (LiveTicket | TicketMakeupOffer)[]>();
  const folder = ticketFolder.value;
  const entries = [...(folder?.tickets ?? []), ...(folder?.makeupOffers ?? [])];
  for (const ticket of entries.sort((a, b) => b.date.localeCompare(a.date))) {
    const month = ticket.date.slice(0, 7);
    const group = groups.get(month) ?? [];
    group.push(ticket);
    groups.set(month, group);
  }
  return groups;
});

const monthLabel = (month: string) => `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`;
const earnedLabel = (seconds: number) => `${toScheduleDateKey(seconds, "beijing")} ${formatScheduleTime(seconds, "beijing")}`;

function watchTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor(seconds % 3600 / 60);
  const secs = seconds % 60;
  if (hours) return `${hours} 小时 ${mins} 分钟`;
  if (mins) return `${mins} 分钟 ${secs} 秒`;
  return `${secs} 秒`;
}

function selectOffer(ticket: LiveTicket | TicketMakeupOffer) {
  if ("price" in ticket) selected.value = ticket;
}

function confirmMakeup() {
  const offer = selected.value;
  if (!offer) return;
  selected.value = null;
  void buyTicketMakeup(offer);
}

watch([ticketSave, ticketsEnabled], () => { selected.value = null; });
watch([ticketSave, ticketsEnabled, () => status.value?.ticketNew?.map((ticket) => ticket.eventId).join(",")], () => {
  void loadTicketFolder();
}, { immediate: true });
</script>

<template>
  <section v-if="ticketsEnabled" class="folder">
    <header class="heading">
      <h2>直播票夹</h2>
      <p>直播期间在线累计 {{ minutes }} 分钟即可获得票根</p>
    </header>
    <section v-if="ticketFolder" class="attendance">
      <h3>今年陪看</h3>
      <ul>
        <li v-for="id in ticketMembers" :key="id" :style="{ '--member': ticketMemberColor(id) }">
          <span>{{ ticketMemberName(id) }}</span>
          <strong>{{ ticketFolder.yearCounts[id] ?? 0 }} 场</strong>
        </li>
      </ul>
    </section>
    <p v-if="ticketsError" class="state" role="status">
      {{ ticketsError }}
      <button type="button" class="ui-btn small" @click="loadTicketFolder">重试</button>
    </p>
    <p v-else-if="!ticketFolder && ticketsLoading" class="state" role="status">正在加载票夹</p>
    <p v-else-if="ticketFolder && !months.size" class="state">还没有直播票根</p>
    <p v-if="ticketBuyError" class="state" role="alert">{{ ticketBuyError }}</p>

    <section v-for="[month, tickets] in months" :key="month" class="month">
      <h3>{{ monthLabel(month) }}</h3>
      <ul class="ticket-list">
        <li v-for="ticket in tickets" :key="ticket.eventId">
          <component :is="'price' in ticket ? 'button' : 'div'" class="ticket" :class="{ slot: 'price' in ticket }"
            :type="'price' in ticket ? 'button' : undefined"
            :disabled="'price' in ticket ? ticketBuying || ticketsLoading : undefined"
            :style="{ '--accent': ticketMemberColor(ticket.memberIds[0]!) }" @click="selectOffer(ticket)">
            <span class="face">
              <span class="meta">
                <span v-for="id in ticket.memberIds" :key="id" class="member"
                  :style="{ '--member': ticketMemberColor(id) }">{{ ticketMemberName(id) }}</span>
                <span class="type">{{ ticketTypeLabels[ticket.type] }}</span>
                <span v-if="'makeup' in ticket && ticket.makeup" class="stamp">补票</span>
              </span>
              <strong class="title">{{ ticket.title }}</strong>
              <span v-if="'earnedAt' in ticket" class="earned">领取于 {{ earnedLabel(ticket.earnedAt) }}</span>
            </span>
            <span class="stub">
              <time :datetime="ticket.date" class="date">{{ ticket.date.slice(5) }}</time>
              <span v-if="'price' in ticket" class="offer">补票 · {{ ticket.price }} 碎片</span>
              <span v-else>陪看 {{ watchTime(ticket.watchedSeconds) }}</span>
            </span>
          </component>
        </li>
      </ul>
    </section>
    <Modal v-if="selected" title="确认补票" heading @close="selected = null">
      <div class="confirmation">
        <strong>{{ selected.title }}</strong>
        <p>花费 {{ selected.price }} 碎片补领这张票根？</p>
        <div class="actions">
          <button type="button" class="ui-btn" @click="selected = null">取消</button>
          <button type="button" class="ui-btn primary" :disabled="ticketBuying || ticketsLoading" @click="confirmMakeup">确认补票</button>
        </div>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.folder { display: grid; gap: 20px; color: var(--ink); }
.heading h2, h3, p { margin: 0; }
.heading h2 { font-size: var(--fs-title); }
.heading p { margin-top: 4px; color: var(--ink-2); font-size: var(--fs-body); }
h3 { font-size: var(--fs-strong); }
ul { padding: 0; margin: 0; list-style: none; }
.attendance ul {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(84px, 1fr));
  gap: 8px;
  margin-top: 8px;
}
.attendance li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-top: 2px solid var(--member);
  border-radius: 5px;
  background: var(--surface);
  font-size: var(--fs-label);
}
.attendance strong { white-space: nowrap; }
.state { color: var(--ink-2); font-size: var(--fs-body); }
.ticket-list { display: grid; gap: 8px; margin-top: 8px; }
.ticket {
  --stub: 116px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--stub);
  border-radius: 8px;
  background: var(--surface);
  --paper: 1;
  mask: radial-gradient(circle at calc(100% - var(--stub)) 0, transparent 5px, black 5.5px),
        radial-gradient(circle at calc(100% - var(--stub)) 100%, transparent 5px, black 5.5px);
  mask-composite: intersect;
}
.face { display: grid; gap: 6px; border-left: 4px solid var(--accent); padding: 11px 12px; }
.meta { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; font-size: var(--fs-label); }
.member { border-bottom: 2px solid var(--member); font-weight: 700; }
.type { color: var(--ink-2); }
.title { overflow-wrap: anywhere; font-size: var(--fs-strong); }
.earned { color: var(--ink-2); font-size: var(--fs-caption); }
.stub {
  display: grid;
  align-content: center;
  gap: 4px;
  padding: 8px;
  border-left: 1px dashed var(--c-300);
  background: color-mix(in srgb, var(--accent) 8%, var(--surface));
  color: var(--ink-2);
  font-size: var(--fs-caption);
}
.date { font: 800 var(--fs-section)/1 var(--font-latin); color: var(--ink); }
.slot {
  width: 100%;
  padding: 0;
  border: 1px dashed var(--c-300);
  background: transparent;
  color: var(--ink);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.slot .face { border-left: 0; padding-left: 15px; }
.slot .stub { background: transparent; }
.slot:hover:not(:disabled), .slot:focus-visible { background: var(--surface); border-color: var(--c-600); }
.slot:disabled { cursor: wait; }
.offer { font-weight: 800; color: var(--coral-ink); }
.stamp {
  margin-inline-start: auto;
  padding: 1px 5px;
  border: 2px solid currentColor;
  border-radius: 3px;
  color: var(--coral-ink);
  transform: rotate(-8deg);
  font-weight: 800;
}
.confirmation { display: grid; gap: 8px; color: var(--ink); }
.confirmation p { color: var(--ink-2); }
.actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
</style>
