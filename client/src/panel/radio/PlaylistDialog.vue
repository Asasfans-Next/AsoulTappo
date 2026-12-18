<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { fmAccountId } from "../../fm/account";
import type { PlaylistSummary } from "../../fm/library-api";
import { openRadioDetail, openRadioMine } from "../../radio/nav";
import { listChanged, listError, parsePlaylistUrl, playlistDialog, resolveSongs, validListName } from "../../radio/personal";
import { fm } from "../../radio/remote";
import Modal from "../../ui/Modal.vue";

const source = playlistDialog.value!;
const ids = source === "link" ? [] : source.ids;
const creating = ref(!ids.length);
const owner = fmAccountId.value;
const title = computed(() => source === "link" ? "打开歌单" : creating.value ? "新建歌单" : "加入歌单");
const lists = shallowRef<PlaylistSummary[]>([]);
const value = ref("");
const error = ref("");
const busy = ref(false);
const controller = new AbortController();
const close = () => { playlistDialog.value = null; };
const newId = crypto.randomUUID();
watch(fmAccountId, close);
onBeforeUnmount(() => controller.abort());
if (owner && ids.length) {
  void fm("listPersonal", owner).then(data => { lists.value = data.items; }, e => { error.value = listError(e); });
}
async function submit(target?: string) {
  if (busy.value) return;
  if (source === "link") {
    const link = parsePlaylistUrl(value.value);
    if (!link) { error.value = "请输入有效的 FM 歌单链接"; return; }
    close();
    openRadioDetail(link.kind, link.id);
    return;
  }
  if (!owner || owner !== fmAccountId.value) return;
  if (!target && !validListName(value.value)) { error.value = "请输入 1 至 40 字的歌单名"; return; }
  busy.value = true;
  error.value = "";
  try {
    const list = target ? await fm("getPersonal", owner, target) : null;
    const order = list ? (await resolveSongs(list.performanceIds, controller.signal)).map(t => t.id) : [];
    const additions = ids.filter(id => !order.includes(id));
    if (ids.length && !additions.length) { error.value = "所选演唱已经在歌单里"; return; }
    if (order.length + additions.length > 500) { error.value = "每张歌单最多 500 首，请减少所选曲目"; return; }
    if (controller.signal.aborted) return;
    const saved = await fm("savePersonal", owner, target ?? newId, list?.name ?? value.value, [...order, ...additions], list?.revision ?? 0);
    if (fmAccountId.value !== owner) return;
    listChanged(saved.id);
    if (controller.signal.aborted) return;
    close();
    if (ids.length) void fm("notify", `已将 ${additions.length} 首加入「${saved.name}」`);
    else openRadioDetail("personal", saved.id);
  } catch (e) { error.value = listError(e); }
  finally { busy.value = false; }
}
</script>

<template>
  <Modal :title="title" heading @close="close">
    <div class="list-form">
      <button v-if="source !== 'link' && !owner" class="ui-btn primary" @click="close(); openRadioMine('favorites')">登录后创建歌单</button>
      <template v-else>
        <span v-if="source !== 'link' && ids.length">{{ source.scope }} · {{ ids.length }} 首</span>
        <form v-if="creating" @submit.prevent="submit()">
          <input v-model="value" class="ui-input" autofocus :placeholder="source === 'link' ? '粘贴歌单链接' : '歌单名称，最多 40 字'" :aria-label="title" />
          <button class="ui-btn primary" :disabled="busy || !value.trim()">{{ source === 'link' ? "打开" : ids.length ? "创建并加入" : "创建" }}</button>
        </form>
        <template v-else>
          <button class="ui-btn" :disabled="busy" @click="creating = true; error = ''">新建歌单</button>
          <button v-for="list in lists" :key="list.id" class="ui-btn ghost choice" :disabled="busy" @click="submit(list.id)">
            <span>{{ list.name }}</span><small>{{ list.count }} 首</small>
          </button>
        </template>
      </template>
      <span v-if="error" role="alert">{{ error }}</span>
    </div>
  </Modal>
</template>

<style scoped>
.list-form { display: grid; gap: 10px; color: var(--ink-2); }
form { display: flex; gap: 8px; }
input { flex: 1; min-width: 0; }
.choice { justify-content: space-between; }
.choice span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.choice small { flex: none; }
</style>
