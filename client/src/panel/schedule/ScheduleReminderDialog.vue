<script setup lang="ts">
import { computed } from "vue";
import { pomodoroTune, wakeAudio } from "../../audio/sfx";
import { hasBeijingOffset, type ScheduleZone } from "../../calendar/time";
import {
  DEFAULT_CALENDAR_MEMBERS,
  FOLLOWABLE_MEMBER_IDS,
  type FollowableMemberId,
  type LiveRemindLead,
} from "../../calendar/types";
import { toggleMemberFollow } from "../../stores/liveCalendar";
import { settings } from "../../stores/settings";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Modal from "../../ui/Modal.vue";
import SegTabs from "../../ui/SegTabs.vue";
import { FIVE_MEMBER_DOT_BG, memberColorForId } from "./scheduleView";

defineProps<{ nowSec: number }>();
defineEmits<{ close: [] }>();

const ZONE_TABS: { id: ScheduleZone; label: string }[] = [
  { id: "local", label: "本地时间" },
  { id: "beijing", label: "北京时间" },
];

type LeadId = "0" | "5" | "15" | "30";
const LEAD_TABS: { id: LeadId; label: string }[] = [
  { id: "0", label: "准点" },
  { id: "5", label: "5 分钟" },
  { id: "15", label: "15 分钟" },
  { id: "30", label: "30 分钟" },
];

const leadModel = computed<LeadId>({
  get: () => String(settings.liveRemindMin) as LeadId,
  set: (v) => {
    settings.liveRemindMin = Number(v) as LiveRemindLead;
  },
});

const MEMBER_ROWS: { id: FollowableMemberId; label: string; characterId: string | null; color: string }[] =
  FOLLOWABLE_MEMBER_IDS.map((id) => {
    const info = DEFAULT_CALENDAR_MEMBERS[id]!;
    return {
      id,
      label: id === "asoul" ? "A-SOUL 团播" : info.name,
      characterId: info.characterId,
      color: id === "asoul" ? FIVE_MEMBER_DOT_BG : memberColorForId(id) ?? "var(--c-400)",
    };
  });

function isFollowedMember(id: FollowableMemberId): boolean {
  return settings.liveFollowMembers.includes(id);
}

function onSoundChange(e: Event) {
  const checked = (e.target as HTMLInputElement).checked;
  settings.liveSound = checked;
  if (checked) {
    wakeAudio();
    pomodoroTune("rest");
  }
}

function clearStarred() {
  settings.liveStarred = [];
}
</script>

<template>
  <Modal title="提醒设置" heading @close="$emit('close')">
    <div class="ui-sections">
      <div class="ui-group ui-frame">
        <label class="ui-row">
          <span>开播提醒</span>
          <input v-model="settings.liveRemind" class="ui-switch" type="checkbox" />
        </label>
        <div class="ui-row lead-row" :class="{ dim: !settings.liveRemind }">
          <span>提前时间</span>
          <SegTabs
            v-model="leadModel"
            :tabs="LEAD_TABS"
            label="提前时间"
            :disabled="!settings.liveRemind"
            class="lead-tabs"
          />
        </div>
        <label class="ui-row" :class="{ dim: !settings.liveRemind }">
          <span>提醒音效</span>
          <input
            :checked="settings.liveSound"
            class="ui-switch"
            type="checkbox"
            :disabled="!settings.liveRemind"
            @change="onSoundChange"
          />
        </label>
        <label class="ui-row" :class="{ dim: !settings.liveRemind }">
          <span>系统通知</span>
          <input
            v-model="settings.liveNotify"
            class="ui-switch"
            type="checkbox"
            :disabled="!settings.liveRemind"
          />
        </label>
        <label class="ui-row">
          <span>日程入口显示开播数</span>
          <input v-model="settings.scheduleLiveBadge" class="ui-switch" type="checkbox" />
        </label>
        <div v-if="!hasBeijingOffset(nowSec)" class="ui-row lead-row">
          <span>时间</span>
          <SegTabs v-model="settings.scheduleZone" :tabs="ZONE_TABS" label="时间" class="lead-tabs" />
        </div>
      </div>

      <section :class="{ dim: !settings.liveRemind }" :inert="!settings.liveRemind">
        <h4 class="ui-label">
          <span>关注成员</span>
          <small>{{ settings.liveFollowMembers.length }}/{{ MEMBER_ROWS.length }}</small>
        </h4>
        <div class="ui-group ui-frame">
          <div v-for="m in MEMBER_ROWS" :key="m.id" class="ui-row member-row">
            <span class="who">
              <CharacterAvatar v-if="m.characterId" :character="m.characterId" :size="26" class="ava" />
              <i v-else class="asoul-dot" :style="{ background: m.color }" aria-hidden="true"></i>
              <i v-if="m.characterId" class="pip-bar" :style="{ background: m.color }" aria-hidden="true"></i>
              <span>{{ m.label }}</span>
            </span>
            <button
              type="button"
              class="ui-btn small follow-btn"
              :class="{ on: isFollowedMember(m.id) }"
              :aria-pressed="isFollowedMember(m.id)"
              @click="toggleMemberFollow(m.id)"
            >
              {{ isFollowedMember(m.id) ? "已关注" : "关注" }}
            </button>
          </div>
          <div class="ui-row star-row">
            <span class="star-label">
              单场星标
              <b class="star-count">{{ settings.liveStarred.length }}</b>
            </span>
            <button
              type="button"
              class="ui-btn small ghost"
              :disabled="settings.liveStarred.length === 0"
              @click="clearStarred"
            >
              清空星标
            </button>
          </div>
        </div>
      </section>
    </div>
  </Modal>
</template>

<style scoped>
section {
  display: flex;
  flex-direction: column;
  transition: opacity var(--dur-fast);
}
.dim {
  opacity: 0.5;
}
.lead-row {
  flex-wrap: wrap;
  row-gap: 8px;
}
.lead-tabs :deep(button) {
  min-width: 0;
  height: 30px;
  padding: 0 9px;
  font-size: var(--fs-label);
}
.who {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.ava {
  border-radius: 50%;
}
.asoul-dot {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  flex: none;
}
.pip-bar {
  width: 4px;
  height: 12px;
  border-radius: 2px;
  flex: none;
}
.follow-btn {
  min-width: 64px;
}
.follow-btn.on {
  color: var(--coral-ink);
}
.star-label {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
}
.star-count {
  font: 800 var(--fs-number)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--coral-ink);
}
</style>
