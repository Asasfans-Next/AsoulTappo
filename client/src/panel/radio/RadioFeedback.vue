<script setup lang="ts">
// The radio's feedback form (radio/feedback.ts): what is wrong with a song, a version the catalog lacks, or anything
// else about the radio. The desk sends it. A send that fails leaves what was typed; closing the form drops it.
import { computed, reactive, ref, shallowRef, watch } from "vue";
import { fetchSongsByBvid } from "../../fm/api";
import { formatPerformanceMembers, isPerformanceAudioPlayable, type PerformanceDTO, type SongsByBvidResponse } from "../../fm/asfm";
import { parseSessionTitle } from "../../fm/session-title";
import {
  FEEDBACK_DETAIL_MAX, FEEDBACK_FAILED, feedbackDialog, findVideo, TRACK_ISSUES, type RadioFeedbackDraft, type RadioFeedbackResult,
  type TrackIssue,
} from "../../radio/feedback";
import { openRadioDetail } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { together } from "../../radio/together";
import Modal from "../../ui/Modal.vue";
import SegTabs from "../../ui/SegTabs.vue";

const LOOKUP_DELAY_MS = 400;

const entry = feedbackDialog.value!;
const track = entry.topic === "track" ? entry.track : null;
const topic = ref<RadioFeedbackDraft["topic"]>(entry.topic);
const topics = [
  ...(track ? [{ id: "track" as const, label: "歌曲问题" }] : []),
  { id: "missing" as const, label: "缺少版本" },
  { id: "general" as const, label: "其他问题" },
];
const issue = ref<TrackIssue | null>(entry.topic === "track" ? entry.kind ?? null : null);
// 其他 says nothing by itself, so it needs words.
const trackHint = computed(() => issue.value === "other" ? "遇到的问题或建议" : "补充说明（选填）");
const video = ref("");
const detail = reactive({ track: "", missing: entry.topic === "missing" ? entry.detail ?? "" : "", general: "" });

const draft = computed<RadioFeedbackDraft | null>(() => {
  if (topic.value === "track") {
    if (!track || !issue.value || (issue.value === "other" && !detail.track.trim())) return null;
    return { topic: "track", track, kind: issue.value, detail: detail.track };
  }
  if (topic.value === "missing") {
    if (!video.value.trim() && !detail.missing.trim()) return null;
    return { topic: "missing", video: video.value, detail: detail.missing, from: entry.topic === "missing" ? entry.from : undefined };
  }
  return detail.general.trim() ? { topic: "general", detail: detail.general } : null;
});

function close() {
  if (feedbackDialog.value === entry) feedbackDialog.value = null;
}

const busy = ref(false);
const error = ref("");
async function send() {
  if (!draft.value || busy.value) return;
  busy.value = true;
  error.value = "";
  const result = await fm("sendFeedback", draft.value).catch((): RadioFeedbackResult => ({ ok: false, message: FEEDBACK_FAILED }));
  busy.value = false;
  if (result.ok) {
    close();
    void fm("notify", "已收到反馈");
  } else if (feedbackDialog.value === entry) error.value = result.message;
  // The page turned away meanwhile and took the form with it.
  else void fm("notify", result.message);
}

// ---- whether the catalog has the video already. Anything that goes wrong counts as not found.
const found = shallowRef<SongsByBvidResponse | null>(null);
watch(() => findVideo(video.value).bvid, (bvid, _, cleanup) => {
  found.value = null;
  if (!bvid) return;
  const controller = new AbortController();
  const timer = setTimeout(async () => {
    const result = await fetchSongsByBvid(bvid, { signal: controller.signal }).catch(() => null);
    if (!controller.signal.aborted) found.value = result;
  }, LOOKUP_DELAY_MS);
  cleanup(() => {
    clearTimeout(timer);
    controller.abort();
  });
});
function listen(perf: PerformanceDTO) {
  close();
  if (!isPerformanceAudioPlayable(perf)) openRadioDetail("work", perf.workId);
  else if (together.joined) void fm("listenRequest", perf);
  else void fm("playPerformance", perf);
}
function openSession(id: string) {
  close();
  openRadioDetail("session", id);
}
</script>

<template>
  <Modal title="电台反馈" heading :locked="busy" @close="close">
    <form class="feedback" @submit.prevent="send">
      <SegTabs v-model="topic" :tabs="topics" label="反馈分类" :disabled="busy" />

      <template v-if="topic === 'track' && track">
        <p class="song">
          <b>{{ track.title }}</b>
          <span>{{ [track.date, formatPerformanceMembers(track)].filter(Boolean).join(" · ") }}</span>
        </p>
        <div class="issues" role="group" aria-label="歌曲问题">
          <button
            v-for="item in TRACK_ISSUES" :key="item.id" type="button" class="ui-tab" :class="{ on: issue === item.id }"
            :aria-pressed="issue === item.id" :disabled="busy" @click="issue = item.id"
          >{{ item.label }}</button>
        </div>
        <textarea
          v-model="detail.track" class="ui-input text" :maxlength="FEEDBACK_DETAIL_MAX" rows="3" :placeholder="trackHint"
          :aria-label="trackHint" :disabled="busy"
        ></textarea>
      </template>

      <template v-else-if="topic === 'missing'">
        <input
          v-model="video" class="ui-input" placeholder="BV 号或 B 站链接" aria-label="BV 号或 B 站链接" autocomplete="off" :disabled="busy"
        />
        <div v-if="found && (found.performances.length || found.sessions.length)" class="found" role="status">
          <template v-if="found.performances.length">
            <b>这个视频已收录</b>
            <button
              v-for="perf in found.performances" :key="perf.id" type="button" class="ui-btn small ghost" :disabled="busy" @click="listen(perf)"
            ><span>{{ perf.title }}</span><small>{{ perf.date }}</small></button>
          </template>
          <button
            v-for="session in found.sessions" :key="session.id" type="button" class="ui-btn small ghost" :disabled="busy"
            @click="openSession(session.id)"
          ><span>这是{{ parseSessionTitle(session.title).name }}的录播</span><small>{{ session.date }}</small></button>
        </div>
        <textarea
          v-model="detail.missing" class="ui-input text" :maxlength="FEEDBACK_DETAIL_MAX" rows="4" placeholder="歌名、日期、谁唱的"
          aria-label="歌名、日期、谁唱的" :disabled="busy"
        ></textarea>
      </template>

      <textarea
        v-else v-model="detail.general" class="ui-input text" :maxlength="FEEDBACK_DETAIL_MAX" rows="6" placeholder="遇到的问题或建议"
        aria-label="遇到的问题或建议" :disabled="busy"
      ></textarea>

      <p v-if="error" class="ui-error" role="alert">{{ error }}</p>
      <button class="ui-btn primary large" type="submit" :disabled="!draft || busy">{{ busy ? "发送中" : "发送" }}</button>
    </form>
  </Modal>
</template>

<style scoped>
.feedback { display: flex; flex-direction: column; gap: 14px; padding: 4px 0 6px; }
.song { margin: 0; display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-label); color: var(--ink-3); }
.song b { font-size: var(--fs-number); font-weight: 800; color: var(--ink); overflow-wrap: anywhere; }
.issues { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 8px; }
.issues .ui-tab { padding: 0; }
.feedback .ui-input { background: var(--c-100); --paper: 1; box-shadow: none; }
.feedback .ui-input:focus { box-shadow: 0 0 0 2px var(--focus, var(--ink)); }
.feedback .text { height: auto; padding: 10px 12px; line-height: 1.5; resize: vertical; }
.found { display: flex; flex-direction: column; gap: 2px; max-height: 144px; overflow-y: auto; font-size: var(--fs-body); color: var(--ink); }
.found b { flex: none; padding: 0 0 4px 2px; }
.found .ui-btn { flex: none; justify-content: space-between; padding: 0 8px; }
.found .ui-btn span { overflow: hidden; text-overflow: ellipsis; }
.found small { flex: none; font: 800 var(--fs-label) var(--font-latin); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.ui-error { margin: 0; }
</style>
