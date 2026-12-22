<script setup lang="ts">
import { computed, ref, shallowRef, watch, onBeforeUnmount } from "vue";
import { fmAccountId } from "../../fm/account";
import { fmCoverUrl } from "../../fm/api";
import type { SharedList } from "../../fm/library-api";
import { copyRadioLink } from "../../radio/detail-actions";
import { openRadioDetail, openRadioTab, radioBack } from "../../radio/nav";
import { changedList, libraryRevision, listChanged, listError, resolveSongs, validListName } from "../../radio/personal";
import { byPerformanceDate, type PlaylistOrder } from "../../radio/playlist-order";
import { playlistDuration } from "../../radio/playlist-groups";
import { fm } from "../../radio/remote";
import { together } from "../../radio/together";
import { isLiveTrack, type TrackListItem } from "../../radio/trackText";
import Icon from "../../ui/Icon.vue";
import DetailHeader from "./DetailHeader.vue";
import DetailActions from "./DetailActions.vue";
import RadioConfirm from "./RadioConfirm.vue";
import RadioPicker from "./RadioPicker.vue";
import LoadState from "../../ui/LoadState.vue";
import TrackList from "./TrackList.vue";
import Cover from "./Cover.vue";

const props = defineProps<{ id: string; shared?: boolean }>();
const list = shallowRef<SharedList>();
const rows = shallowRef<TrackListItem[]>([]);
const tracks = computed(() => rows.value.filter(isLiveTrack));
const cover = computed(() => tracks.value[0] && fmCoverUrl(tracks.value[0]));
const duration = computed(() => playlistDuration(tracks.value.reduce((n, t) => n + t.durationMs, 0)));
const orderOptions = [{ value: "list", label: "歌单顺序" }, { value: "date", label: "演唱日期" }] as const;
const order = ref<PlaylistOrder>("list");
const newestFirst = ref(false);
const direction = computed(() => newestFirst.value ? "由早到晚" : "由晚到早");
// What the page lists and plays. The saved order stays in `rows`, which editing and the cover go by.
const shown = computed(() => order.value === "date" ? byPerformanceDate(rows.value, newestFirst.value) : rows.value);
const sharing = ref(false);
const editing = ref(false);
const name = ref("");
const draft = shallowRef<TrackListItem[]>([]);
const error = ref("");
const busy = ref(false);
const reload = ref(0);
const question = ref<"delete" | "enable" | "reset">();
const prompts = {
  delete: ["删除这张歌单？", "删除"],
  enable: ["开启歌单链接分享？", "开启并复制"],
  reset: ["更换链接并停用原链接？", "更换并复制"],
} as const;
let drag: number | undefined;
let active = true;
onBeforeUnmount(() => { active = false; });
watch(libraryRevision, () => {
  if (!props.shared && changedList.value === props.id && !editing.value) reload.value++;
});
watch([fmAccountId, reload], async ([owner], _, onCleanup) => {
  list.value = undefined;
  rows.value = [];
  draft.value = [];
  question.value = undefined;
  editing.value = false;
  error.value = "";
  if (!owner && !props.shared) { error.value = "登录后查看我的歌单"; return; }
  const c = new AbortController();
  onCleanup(() => c.abort());
  try {
    const data = props.shared ? await fm("resolvePersonal", props.id) : await fm("getPersonal", owner!, props.id);
    if (c.signal.aborted) return;
    const items = await resolveSongs(data.performanceIds, c.signal);
    if (c.signal.aborted) return;
    sharing.value = "shared" in data && !!data.shared;
    rows.value = items;
    list.value = data;
  } catch (e) { if (!c.signal.aborted) error.value = listError(e); }
}, { immediate: true });

function edit() {
  name.value = list.value!.name;
  draft.value = rows.value.slice();
  editing.value = true;
  error.value = "";
}
function move(from: number, to: number) {
  if (busy.value || to < 0 || to >= draft.value.length) return;
  const order = draft.value.slice();
  order.splice(to, 0, order.splice(from, 1)[0]!);
  draft.value = order;
}
async function perform(action: "save" | "fork" | "copy" | "delete" | "disable" | "enable" | "reset") {
  const owner = fmAccountId.value, item = list.value;
  if (!owner) { error.value = "登录后另存歌单"; return; }
  if (!item || busy.value) return;
  busy.value = true;
  error.value = "";
  const current = () => active && fmAccountId.value === owner;
  try {
    if (action === "delete") {
      await fm("removePersonal", owner, props.id, item.revision);
      if (current()) { radioBack(); listChanged(props.id); }
    } else if (action === "copy" || action === "fork" || action === "save") {
      const saved = action === "copy"
        ? await fm("copyPersonal", owner, props.id, item.revision, crypto.randomUUID(), item.name)
        : await fm("savePersonal", owner, action === "fork" ? crypto.randomUUID() : props.id, name.value,
          draft.value.map(t => t.id), action === "fork" ? 0 : item.revision);
      if (!current()) return;
      editing.value = false;
      listChanged(saved.id);
      if (action !== "save") openRadioDetail("personal", saved.id);
    } else {
      const { token } = await fm("sharePersonal", owner, props.id, action);
      if (!current()) return;
      sharing.value = !!token;
      listChanged("");
      if (token) await copyRadioLink("/fm/share#" + token);
      else void fm("notify", "已关闭分享");
    }
  } catch (e) { if (current()) error.value = listError(e); }
  finally { busy.value = false; }
}
const actions = computed(() => props.shared ? [
  { label: "另存为我的歌单", icon: "plus", disabled: busy.value, run: () => void perform("copy") },
] : [
  { label: "编辑", disabled: busy.value, run: edit },
  { label: sharing.value ? "复制链接" : "分享", icon: "copy", disabled: busy.value, run: () => {
    if (sharing.value) void perform("enable");
    else question.value = "enable";
  } },
]);
</script>

<template>
  <template v-if="list">
    <template v-if="editing">
      <form @submit.prevent="perform('save')">
        <input v-model="name" class="ui-input" aria-label="歌单名称" :disabled="busy" />
        <button class="ui-btn primary" :disabled="!validListName(name) || busy">保存</button>
        <button type="button" class="ui-btn ghost" :disabled="busy" @click="editing = false; error = ''">取消</button>
        <button type="button" class="ui-btn ghost" :disabled="busy" @click="question = 'delete'">删除歌单</button>
      </form>
    </template>
    <DetailHeader v-else kind="歌单" :title="list.name" :cover="cover" :facts="[`${rows.length} 首`, duration, shared ? '分享歌单' : sharing ? '已分享' : '私有']">
      <DetailActions :items="together.joined ? [] : shown.filter(isLiveTrack)" :actions="actions"
        :menu-label="!shared && sharing ? '管理分享' : undefined"
        :menu-items="[{label:'更换链接',disabled:busy,run:()=>question='reset'},{label:'关闭分享',disabled:busy,run:()=>perform('disable')}]" />
    </DetailHeader>
    <div v-if="error" role="alert">
      {{ error }} <button class="ui-btn small" @click="reload++">重新加载</button>
      <button v-if="editing" class="ui-btn small" :disabled="busy || !validListName(name)" @click="perform('fork')">另存副本</button>
    </div>
    <ol v-if="editing">
      <li v-for="(row,i) in draft" :key="row.id" :draggable="!busy" @dragstart="drag=i" @dragend="drag=undefined"
        @dragover.prevent @drop.prevent="drag !== undefined && move(drag,i)">
        <span>{{ i + 1 }}</span><Cover :url="isLiveTrack(row) ? fmCoverUrl(row) : null" size="sm" />
        <div><b>{{ row.title }}</b><small>{{ row.members.join("、") }} · {{ row.date || "暂不可用" }}</small></div>
        <button class="ui-btn small ghost" :disabled="!i || busy" aria-label="上移" @click="move(i,i-1)">↑</button>
        <button class="ui-btn small ghost" :disabled="i === draft.length-1 || busy" aria-label="下移" @click="move(i,i+1)">↓</button>
        <button class="ui-btn small ghost" :disabled="busy" @click="draft=draft.filter(r=>r!==row)">移除</button>
      </li>
    </ol>
    <template v-else-if="rows.length">
      <div v-if="rows.length > 1" class="order">
        <RadioPicker label="歌单排序依据" :options="orderOptions" :value="order" @pick="order = $event" />
        <button v-if="order === 'date'" type="button" class="ui-btn ghost small icon" :title="direction"
          :aria-label="'切换为' + direction" @click="newestFirst = !newestFirst">
          <Icon name="send" :size="16" :class="{ down: newestFirst }" />
        </button>
      </div>
      <TrackList :items="shown" label="歌单曲目" />
    </template>
    <LoadState v-else text="歌单还没有曲目" :action="shared ? undefined : '去曲库选歌'" @action="openRadioTab('songs')" />
    <RadioConfirm v-if="question" :title="prompts[question][0]" :confirm="prompts[question][1]" :danger="question === 'delete'"
      @confirm="perform(question!)" @close="question=undefined" />
  </template>
  <LoadState v-else-if="error" error :text="error" action="重试" @action="reload++" />
  <LoadState v-else text="正在加载歌单" />
</template>

<style scoped>
form, li, [role=alert] { display: flex; gap: 10px; align-items: center; }
form { padding: 4px; }
.order { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
.icon { flex: none; width: 28px; padding: 0; }
.down { transform: rotate(180deg); }
input, li div { flex: 1; min-width: 0; }
ol { padding: 0; margin: 0; list-style: none; }
li { padding: 8px; cursor: grab; border-radius: var(--radius-m); }
li:hover { background: var(--c-100); }
li > span { color: var(--ink-3); width: 22px; text-align: center; }
li :deep(.radio-cover) { width: 56px; height: 38px; }
b, small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
small { color: var(--ink-3); }
</style>
