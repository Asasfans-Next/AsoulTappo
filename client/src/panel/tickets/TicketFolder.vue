<script setup lang="ts">
import { computed, watch } from "vue";
import type { LiveTicket } from "../../net/api";
import { economy } from "../../stores/economy";
import { status } from "../../stores/player";
import {
  loadTicketFolder, ticketFolder, ticketMemberColor, ticketMemberName, ticketMembers, ticketSave,
  ticketsEnabled, ticketsError, ticketsLoading, ticketTypeLabels,
} from "../../stores/tickets";

const minutes = computed(() => economy.value?.tickets?.enabled ? economy.value.tickets.minutes : 0);
const months = computed(() => {
  const groups = new Map<string, LiveTicket[]>();
  for (const ticket of ticketFolder.value?.tickets ?? []) {
    const month = ticket.date.slice(0, 7);
    const group = groups.get(month) ?? [];
    group.push(ticket);
    groups.set(month, group);
  }
  return groups;
});

const monthLabel = (month: string) => `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`;

function watchTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor(seconds % 3600 / 60);
  const secs = seconds % 60;
  if (hours) return `${hours} 小时 ${mins} 分钟`;
  if (mins) return `${mins} 分钟 ${secs} 秒`;
  return `${secs} 秒`;
}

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

    <section v-for="[month, tickets] in months" :key="month" class="month">
      <h3>{{ monthLabel(month) }}</h3>
      <ul class="ticket-list">
        <li v-for="ticket in tickets" :key="ticket.eventId" class="ticket"
          :style="{ '--accent': ticketMemberColor(ticket.memberIds[0]!) }">
          <div class="face">
            <div class="meta">
              <span v-for="id in ticket.memberIds" :key="id" class="member"
                :style="{ '--member': ticketMemberColor(id) }">{{ ticketMemberName(id) }}</span>
              <span class="type">{{ ticketTypeLabels[ticket.type] }}</span>
            </div>
            <strong class="title">{{ ticket.title }}</strong>
          </div>
          <div class="stub">
            <time :datetime="ticket.date" class="date">{{ ticket.date.slice(5) }}</time>
            <span>陪看 {{ watchTime(ticket.watchedSeconds) }}</span>
          </div>
        </li>
      </ul>
    </section>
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
  --stub: 112px;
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
</style>
