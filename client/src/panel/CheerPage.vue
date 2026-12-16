<script setup lang="ts">
// 排行: the own namecard as others see it, editable in place, then the server-wide boards once the collection board
// loads: the collection board and those the server has besides it (this week's 连连看 and 斗地主, the check-in runs),
// each with the top three as their pets standing on a podium and the rest as rows, and the posters' hall of fame.
import { computed, defineAsyncComponent, onActivated, reactive, ref, watch } from "vue";
import { usePageActive } from "../composables/usePageActive";
import type { AlbumFilter } from "../cards";
import { characters } from "../characters";
import { characterColor, manifest, memberOf, type ManifestCard } from "../manifest";
import { collectionProgress } from "../items";
import type { Board, BoardOff, BoardPointKind, HallBoard, RankAnswer, RankBoard, RankKind, RankedSave } from "../net/api";
import { MAX_SHOWCASE } from "../net/protocol";
import type { PhotoItem } from "../photocards";
import type { CardPlace } from "../photo/place";
import { showcaseEntries, type ShowcaseEntry } from "../showcase";
import { activeAccount, collection, loadBoard, loadRanks } from "../stores/player";
import { shownNick } from "../stores/room";
import { settings } from "../stores/settings";
import NamePill from "../pet/NamePill.vue";
import NamePlate from "../pet/NamePlate.vue";
import { allPlates, getPlate, plateSize, plateUnlocked } from "../pet/plates";
import CharacterAvatar from "../ui/CharacterAvatar.vue";
import Icon from "../ui/Icon.vue";
import Modal from "../ui/Modal.vue";
import SegTabs from "../ui/SegTabs.vue";
import CardAlbum from "./CardAlbum.vue";
import CardDetail from "./CardDetail.vue";
import HallOfFame from "./HallOfFame.vue";
import ProfileCard from "./ProfileCard.vue";
import PetBust from "./PetBust.vue";
import ProfileDialog from "./ProfileDialog.vue";

const PhotoPick = defineAsyncComponent(() => import("./photo/PhotoPick.vue"));
const PhotoViewer = defineAsyncComponent(() => import("./photo/PhotoViewer.vue"));

const pageActive = usePageActive();
const name = computed(() => settings.nick.trim() || "匿名小面包");
const color = computed(() => characterColor(settings.character));
const plate = computed(() => getPlate(settings.plate));
const showcase = computed(() => showcaseEntries(settings.showcase));
const progress = computed(() => collectionProgress(collection.owned));

/** A card opened from the namecard: the plate's card or a showcase card, both owned. */
const viewing = ref<ManifestCard | null>(null);
/** A photocard opened from the namecard, with the others on show to step through. */
const looking = ref<{ item: PhotoItem; list: PhotoItem[]; from?: CardPlace } | null>(null);
function openEntry(entry: ShowcaseEntry, from?: CardPlace) {
  if (entry.card) viewing.value = entry.card;
  else looking.value = { item: entry.photo, list: showcase.value.flatMap((e) => (e.photo ? [e.photo] : [])), from };
}
function stepPhoto(item: PhotoItem) {
  if (looking.value) looking.value = { item, list: looking.value.list };
}
/** The picker in front of the page. */
const editing = ref<"plate" | "card" | null>(null);
/** What the showcase picker lists. */
const pickKind = ref<"card" | "photo">("card");
const PICK_TABS = [{ id: "card", label: "卡片" }, { id: "photo", label: "小卡" }] as const;
function pickEntry() {
  pickKind.value = "card";
  editing.value = "card";
}

/** Plates in the picker: the unlocked ones, at the backpack's size. */
const PLATE = plateSize(0.8);
const plates = computed(() => allPlates().filter((p) => plateUnlocked(p.id, collection.owned)));
function choosePlate(id: string) {
  settings.plate = id;
  editing.value = null;
}
/** Owned cards not on show yet; the album lists hidden cards first. */
const pickable = computed(() => manifest.cards.filter((c) => !settings.showcase.includes(c.id)));
/** The showcase is picked from the cards the save holds. */
const OWNED_CARDS: AlbumFilter = { kind: "all", own: "owned" };
/** Pins a card (its id) or a photocard (its item id) after those on show. */
function choose(id: string) {
  if (!settings.showcase.includes(id) && settings.showcase.length < MAX_SHOWCASE) {
    settings.showcase = [...settings.showcase, id];
  }
  editing.value = null;
}
function dropEntry(entry: ShowcaseEntry) {
  settings.showcase = settings.showcase.filter((id) => id !== entry.id);
}
/** The entries shown in a new order; ids this build does not know keep their place after them. */
function reorderCards(ids: string[]) {
  settings.showcase = [...ids, ...settings.showcase.filter((id) => !ids.includes(id))];
}

// The board: undefined while the first answer is out, null from a server without one or none at all.
const board = ref<Board | null | undefined>(undefined);
const REFRESH_MS = 10_000;
let asked = 0;
let loadedAt = 0;
async function refresh(force = false) {
  if (!force && Date.now() - loadedAt < REFRESH_MS) return;
  const n = ++asked;
  const b = await loadBoard();
  if (n !== asked) return;
  // A server from before the collection score answers without `points` or scores: no board then.
  board.value = b?.points ? b : null;
  loadedAt = Date.now();
}
/** The board on show: the collection board ("cards") or one of the others the server has. */
type Shown = "cards" | RankKind;
const LABELS: Record<Shown, string> = { cards: "收藏", link: "连连看", ddz: "斗地主", posters: "拼图", checkin: "签到" };
/** What a board's figure counts. */
const UNITS: Record<Exclude<Shown, "posters">, string> = { cards: "分", link: "分", ddz: "胜", checkin: "天" };
const WEEKLY: ReadonlySet<Shown> = new Set(["link", "ddz"]);
const shownKind = ref<Shown>("cards");
const kindTabs = computed(() => [
  { id: "cards" as Shown, label: LABELS.cards },
  ...(board.value?.ranks ?? []).filter((k) => k in LABELS).map((k) => ({ id: k as Shown, label: LABELS[k] })),
]);
watch(kindTabs, (tabs) => {
  if (!tabs.some((t) => t.id === shownKind.value)) shownKind.value = "cards";
});

// The other boards: undefined until asked, null when the server did not answer.
const others = reactive<Partial<Record<RankKind, RankAnswer | null>>>({});
const otherAt: Partial<Record<RankKind, number>> = {};
const otherAsked: Partial<Record<RankKind, number>> = {};
async function refreshOther(kind: RankKind, force = false) {
  if (!force && Date.now() - (otherAt[kind] ?? 0) < REFRESH_MS) return;
  const n = (otherAsked[kind] = (otherAsked[kind] ?? 0) + 1);
  const b = await loadRanks(kind);
  if (n !== otherAsked[kind]) return;
  others[kind] = b;
  otherAt[kind] = Date.now();
}
function refreshShown(force = false) {
  void refresh(force);
  if (shownKind.value !== "cards") void refreshOther(shownKind.value, force);
}
onActivated(() => refreshShown());
watch(shownKind, (kind) => {
  if (kind !== "cards") void refreshOther(kind);
});
watch(() => activeAccount()?.token, () => {
  for (const kind of Object.keys(others) as RankKind[]) {
    delete others[kind];
    delete otherAt[kind];
  }
  refreshShown(true);
});

/** A board by number, when one is on show and loaded. */
const ranked = computed<RankBoard | null>(() => {
  const kind = shownKind.value;
  const b = kind === "cards" || kind === "posters" ? null : others[kind];
  return b && b.kind !== "posters" ? b : null;
});
/** The other board on show did not load: the server did not answer. */
const shownFailed = computed(() => shownKind.value !== "cards" && others[shownKind.value] === null);
const hall = computed<HallBoard | null>(() => {
  const b = others.posters;
  return shownKind.value === "posters" && b?.kind === "posters" ? b : null;
});
/** What a row shows besides the save, on any board but the hall of fame: `value` is its figure, the rest are the
 *  capsules before it. */
interface Figures { value: number; big?: number; skins?: number; level?: number | null; games?: number }
type ShownRow = RankedSave & Figures;
const shownRows = computed<ShownRow[]>(() =>
  shownKind.value === "cards" ? (board.value?.cards ?? []).map((r) => ({ ...r, value: r.score })) : ranked.value?.rows ?? []);
/** Where the own save stands on the board on show. */
const me = computed<(Figures & { rank: number | null; off: BoardOff | null }) | null>(() => {
  if (shownKind.value === "cards") return board.value ? { ...board.value.me, value: board.value.me.score } : null;
  return ranked.value?.me ?? null;
});
const unit = computed(() => (shownKind.value === "posters" ? "" : UNITS[shownKind.value]));
const isMine = (r: RankedSave) => me.value?.rank != null && r.rank === me.value.rank;
const mineListed = computed(() => shownRows.value.some(isMine));
/** Others' nicks and plates follow the room settings; the own row shows as on the profile. */
const rowNick = (r: RankedSave) => (isMine(r) ? name.value : shownNick(r));
const rowPlate = (r: RankedSave) => (isMine(r) ? settings.plate || null : settings.showPlates ? r.plate : null);
const rankFrame = (rank: number | null) => (rank === 1 ? "frame-gold" : rank && rank <= 3 ? "frame-rose" : "");
/** Why the own save has no rank: off the boards by choice, no account, nothing on this board yet, or not counted yet. */
function offFor(off: BoardOff | null | undefined, value: number | null) {
  if (off === "hidden") return "已在设置里关闭上榜";
  if (off === "account") return "登录 Asasfans 后上榜";
  return value === 0 ? "暂无" : "稍后上榜";
}
const offText = computed(() =>
  offFor(me.value?.off, shownKind.value === "cards" ? null : me.value?.value ?? 0));
const hallOffText = computed(() => offFor(hall.value?.me.off, null));
const opened = ref<RankedSave | null>(null);
function openRow(r: RankedSave) {
  if (!isMine(r)) opened.value = r;
}
const podium = computed(() => shownRows.value.slice(0, 3));
const rest = computed(() => shownRows.value.slice(3));
const bustOf = (character: string) => (characters[character] ?? characters[memberOf(character)])?.bg ?? "";
/** The points table behind the info button, in reading order; kinds the server does not send are left out. */
const POINT_ROWS: [BoardPointKind, string][] = [
  ["big", "大隐藏"], ["skin", "皮肤"], ["epic", "史诗卡（含小隐藏）"], ["limited", "限定卡"], ["holo", "镭射款"], ["card", "普通卡"],
  ["emoteRare", "稀有表情"], ["emoteScratch", "阿草表情"], ["emoteUncommon", "罕见表情"], ["emote", "普通表情"],
];
const pointRows = computed(() =>
  POINT_ROWS.flatMap(([kind, label]) => {
    const points = board.value?.points?.[kind];
    return points == null ? [] : [{ kind, label, points }];
  }));
const showingPoints = ref(false);
const scoreText = (score: number) => score.toLocaleString("en-US");
</script>

<template>
  <div class="ui-sections">
    <ProfileCard
      data-rise :plate="plate" :name="name" :character="settings.character" :showcase="showcase" :progress="progress"
      editable :swappable="plates.length > 0"
      @open="openEntry" @swap="editing = 'plate'" @pick="pickEntry" @drop="dropEntry" @reorder="reorderCards"
    />

    <section v-if="board" data-rise>
      <h4 v-if="kindTabs.length < 2" class="ui-label">
        <span>全服收藏榜</span>
        <button type="button" class="ui-btn ghost small points-btn" title="收藏分" aria-label="收藏分" @click="showingPoints = true">
          <Icon name="info" :size="15" />
        </button>
      </h4>
      <div v-else class="board-head">
        <SegTabs v-model="shownKind" :tabs="kindTabs" label="排行榜" />
        <button
          v-if="shownKind === 'cards'" type="button" class="ui-btn ghost small points-btn" title="收藏分" aria-label="收藏分"
          @click="showingPoints = true"
        >
          <Icon name="info" :size="15" />
        </button>
        <span v-else-if="WEEKLY.has(shownKind)" class="scope">本周</span>
      </div>

      <template v-if="shownKind === 'posters'">
        <HallOfFame v-if="hall" :hall="hall" :off-text="hallOffText" @open="openRow" />
        <p v-else-if="shownFailed" class="ui-empty">暂无</p>
      </template>
      <template v-else-if="shownKind === 'cards' || ranked">
        <ol v-if="podium.length" class="podium">
          <li v-for="r in podium" :key="r.id" :class="`at${r.rank}`">
            <component
              :is="isMine(r) ? 'div' : 'button'" class="stand" :class="{ mine: isMine(r) }"
              v-bind="isMine(r) ? {} : { type: 'button', title: `${rowNick(r)}的主页` }" @click="openRow(r)"
            >
              <span class="figure">
                <Icon v-if="r.rank === 1" class="crown" name="crown" :size="24" />
                <PetBust v-if="bustOf(r.character)" class="figure-bust" :src="bustOf(r.character)" detail />
              </span>
              <span class="block">
                <span class="lid" :class="rankFrame(r.rank)" aria-hidden="true"></span>
                <b class="no">{{ r.rank }}</b>
                <span class="tag">
                  <NamePlate
                    v-if="rowPlate(r)" :card="rowPlate(r)!" :nick="rowNick(r)" :color="characterColor(r.character)"
                    :width="PLATE.width" :height="PLATE.height" still
                  />
                  <NamePill v-else :nick="rowNick(r)" :color="characterColor(r.character)" :width="PLATE.width" />
                </span>
                <span class="score">
                  <span v-if="r.big" class="big" title="大隐藏"><Icon name="crown" :size="13" />{{ r.big }}</span>
                  <span v-if="r.skins" class="skins" title="皮肤"><Icon name="shirt" :size="13" />{{ r.skins }}</span>
                  <span v-if="r.level" class="soft">第 {{ r.level }} 关</span>
                  <span v-if="r.games" class="soft">{{ r.games }} 局</span>
                  <b>{{ scoreText(r.value) }}</b><small>{{ unit }}</small>
                  <em v-if="isMine(r)" class="ui-tag">我</em>
                </span>
              </span>
            </component>
          </li>
        </ol>
        <p v-else class="ui-empty">暂无</p>

        <div v-if="me && !mineListed" class="row mine own">
          <span class="rank">{{ me.rank ?? "—" }}</span>
          <CharacterAvatar class="avatar" :character="settings.character" :size="32" />
          <span class="who">
            <NamePlate v-if="plate" :card="plate.id" :nick="name" :color="color" :width="PLATE.width" :height="PLATE.height" still />
            <NamePill v-else :nick="name" :color="color" :width="PLATE.width" />
            <em class="ui-tag">我</em>
          </span>
          <span v-if="me.rank" class="score">
            <span v-if="me.big" class="big" title="大隐藏"><Icon name="crown" :size="13" />{{ me.big }}</span>
            <span v-if="me.skins" class="skins" title="皮肤"><Icon name="shirt" :size="13" />{{ me.skins }}</span>
            <span v-if="me.level" class="soft">第 {{ me.level }} 关</span>
            <span v-if="me.games" class="soft">{{ me.games }} 局</span>
            <b>{{ scoreText(me.value) }}</b><small>{{ unit }}</small>
          </span>
          <span v-else class="off">{{ offText }}</span>
        </div>

        <ol v-if="rest.length" class="rows ui-group ui-frame">
          <li v-for="r in rest" :key="r.id">
            <component
              :is="isMine(r) ? 'div' : 'button'" class="row" :class="{ mine: isMine(r) }"
              v-bind="isMine(r) ? {} : { type: 'button', title: `${rowNick(r)}的主页` }" @click="openRow(r)"
            >
              <span class="rank">{{ r.rank }}</span>
              <CharacterAvatar class="avatar" :character="r.character" :size="32" />
              <span class="who">
                <NamePlate
                  v-if="rowPlate(r)" :card="rowPlate(r)!" :nick="rowNick(r)" :color="characterColor(r.character)"
                  :width="PLATE.width" :height="PLATE.height" still
                />
                <NamePill v-else :nick="rowNick(r)" :color="characterColor(r.character)" :width="PLATE.width" />
                <em v-if="isMine(r)" class="ui-tag">我</em>
              </span>
              <span class="score">
                <span v-if="r.big" class="big" title="大隐藏"><Icon name="crown" :size="13" />{{ r.big }}</span>
                <span v-if="r.skins" class="skins" title="皮肤"><Icon name="shirt" :size="13" />{{ r.skins }}</span>
                <span v-if="r.level" class="soft">第 {{ r.level }} 关</span>
                <span v-if="r.games" class="soft">{{ r.games }} 局</span>
                <b>{{ scoreText(r.value) }}</b><small>{{ unit }}</small>
              </span>
            </component>
          </li>
        </ol>
      </template>
      <p v-else-if="shownFailed" class="ui-empty">暂无</p>
    </section>

    <CardDetail v-if="viewing" :card="viewing" @close="viewing = null" />
    <PhotoViewer
      v-if="looking" :key="looking.item.series" :item="looking.item" :list="looking.list" :from="looking.from"
      @step="stepPhoto" @close="looking = null"
    />
    <Modal v-if="editing === 'plate'" title="换铭牌" heading wide @close="editing = null">
      <div class="plate-grid">
        <button type="button" class="plate-card ui-tile" :class="{ picked: !settings.plate }" @click="choosePlate('')">
          <span class="plate-well ui-frame"><NamePill :nick="name" :color="color" :width="PLATE.width" /></span>
          <b class="ui-tile-name">
            不使用铭牌
            <span v-if="!settings.plate" class="badge" aria-label="当前使用"><Icon name="check" :size="9" /></span>
          </b>
        </button>
        <button
          v-for="p in plates" :key="p.id" type="button" class="plate-card ui-tile" :class="{ picked: settings.plate === p.id }"
          @click="choosePlate(p.id)"
        >
          <span class="plate-well ui-frame">
            <NamePlate :card="p.id" :nick="name" :color="color" :width="PLATE.width" :height="PLATE.height" :still="!pageActive" />
          </span>
          <b class="ui-tile-name">
            <i v-if="p.kind === 'card'" :style="{ background: characterColor(p.card.characters[0]!) }" aria-hidden="true"></i>{{ p.name }}
            <span v-if="settings.plate === p.id" class="badge" aria-label="当前使用"><Icon name="check" :size="9" /></span>
          </b>
        </button>
      </div>
    </Modal>
    <Modal v-else-if="editing === 'card'" title="选展示卡" heading wide @close="editing = null">
      <SegTabs v-model="pickKind" class="pick-kind" :tabs="[...PICK_TABS]" label="展示的种类" />
      <div class="card-pick">
        <CardAlbum v-if="pickKind === 'card'" :cards="pickable" :filter="OWNED_CARDS" @inspect="choose($event.id)" />
        <PhotoPick v-else :pinned="settings.showcase" @pick="choose($event.id)" />
      </div>
    </Modal>
    <Modal v-if="showingPoints" title="收藏分" heading @close="showingPoints = false">
      <table class="points"><tbody>
        <tr v-for="p in pointRows" :key="p.kind"><td>{{ p.label }}</td><td>{{ p.points }} 分</td></tr>
      </tbody></table>
    </Modal>
    <ProfileDialog v-if="opened" :key="opened.id" :row="opened" @close="opened = null" />
  </div>
</template>

<style scoped>
/* The podium: second, first, third from the left; each pet stands on its block like an acrylic stand. */
.podium {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: end;
  gap: 14px;
  margin: 0 0 14px;
  padding: 0;
  list-style: none;
}
.podium .at1 { order: 2; }
.podium .at2 { order: 1; }
.podium .at3 { order: 3; }
.stand {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: var(--ink);
}
button.stand {
  cursor: pointer;
}
.figure {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-bottom: -2px;
  transition: transform var(--dur-base) var(--ease-out);
}
button.stand:hover .figure {
  transform: translateY(-4px);
}
.figure-bust {
  display: block;
  width: 110px;
  height: 100px;
  filter: var(--sticker-lg);
}
.at1 .figure-bust {
  width: 132px;
  height: 120px;
}
.crown {
  color: var(--gold);
  margin-bottom: -4px;
}
.block {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 18px 10px 16px;
  overflow: hidden;
  border-radius: var(--radius-l) var(--radius-l) var(--radius-m) var(--radius-m);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}
.at1 .block { min-height: 168px; }
.at2 .block { min-height: 146px; }
.at3 .block { min-height: 132px; }
.stand.mine .block {
  box-shadow: inset 0 0 0 2px var(--c-500), var(--shadow-paper);
}
/* The lid: the podium's metal, gold for first and coral for second and third. */
.lid {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 8px;
  background: var(--frame-fill, var(--keep-200)) var(--frame-at, 0 0) / var(--frame-size, auto);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.no {
  font: 800 40px/1 var(--font-latin);
  color: var(--coral-ink);
}
.at1 .no {
  font-size: 48px;
  color: color-mix(in oklab, var(--gold) 70%, var(--ink));
}
.tag {
  max-width: 100%;
  display: flex;
  justify-content: center;
  overflow: hidden;
}

.rows {
  margin: 0;
}
.row {
  width: 100%;
  display: grid;
  grid-template-columns: 30px 32px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 50px;
  padding: 7px 18px 7px 12px;
  box-sizing: border-box;
  border: 0;
  background: none;
  font: inherit;
  color: var(--ink);
  text-align: left;
}
button.row {
  cursor: pointer;
  transition: background var(--dur-fast);
}
button.row:hover {
  background: color-mix(in srgb, var(--c-100) 45%, var(--surface));
  --paper: 1;
}
.row.mine {
  background: color-mix(in srgb, var(--c-100) 70%, var(--surface));
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.rank {
  text-align: center;
  font: 800 var(--fs-number)/1 var(--font-latin);
  color: var(--ink-3);
}
.avatar {
  border-radius: 50%;
}
.who {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}
.who > :first-child {
  flex: none;
}
.score {
  display: flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 4px;
  white-space: nowrap;
}
.score b {
  font: 800 var(--fs-number)/1 var(--font-latin);
}
.block .score b {
  font-size: 24px;
}
/* Room for the widest score, so the counts before it line up from row to row. */
.row .score b {
  min-width: 4.6ch;
  text-align: right;
}
.score small {
  font: 700 var(--fs-caption)/1 var(--font-latin);
  color: var(--ink-3);
}
.score .ui-tag {
  margin-left: 6px;
}
/* Big hidden cards and skins, a link game's level, dou dizhu games: small tinted capsules ahead of the figure. */
.big,
.skins,
.soft {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  padding: 0 8px 0 6px;
  box-sizing: border-box;
  border-radius: 10px;
  font: 800 var(--fs-label)/1 var(--font-latin);
}
.big {
  background: color-mix(in oklab, var(--gold) 16%, var(--surface));
  --paper: 1;
  color: color-mix(in oklab, var(--gold) 70%, var(--ink));
}
.big svg {
  color: var(--gold);
}
.skins {
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
}
.soft {
  background: var(--c-100);
  --paper: 1;
  color: var(--ink-2);
}
.score > b {
  margin-left: 6px;
}
.off {
  grid-column: 4 / -1;
  justify-self: end;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-3);
  white-space: nowrap;
}
/* The own rank, when it is off the podium and the rows, right under the podium. */
.own {
  margin-bottom: 14px;
  border-radius: var(--radius-l);
  box-shadow: var(--shadow-paper), inset 0 0 0 2px var(--c-300);
}
.points-btn {
  align-self: center;
  width: 28px;
  margin: -6px 0;
  padding: 0;
}
/* The boards to switch between, and what the one on show counts over. */
.board-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 14px;
}
.board-head .points-btn {
  margin: 0;
}
.scope {
  font-size: var(--fs-label);
  font-weight: 800;
  color: var(--ink-3);
}
.points {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-body);
}
.points td {
  padding: 10px 6px;
  border-bottom: 1px solid var(--c-100);
}
.points td:last-child {
  text-align: right;
  font: 800 var(--fs-body) var(--font-latin);
}

/* The pickers: the backpack's plate tiles, and the album limited to owned cards. */
.plate-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(196px, 1fr));
  gap: 10px;
}
.plate-card {
  --radius: var(--radius-m);
}
.plate-well {
  width: 100%;
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.plate-card.picked .plate-well {
  outline: 2px solid var(--c-500);
  outline-offset: -2px;
}
.plate-well > :first-child {
  transition: transform var(--dur-base) var(--ease-out);
}
.plate-card:hover .plate-well > :first-child {
  transform: translateY(-2px);
}
.plate-card .ui-tile-name {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin-top: 4px;
  font: 800 var(--fs-label) var(--font);
}
.plate-card .ui-tile-name i {
  flex: none;
  width: 4px;
  height: 11px;
}
.badge {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--c-500);
  --paper: 0;
  color: var(--ink);
}
.pick-kind {
  align-self: flex-start;
}
.card-pick {
  height: min(440px, calc(100cqh - 140px));
  display: flex;
  flex-direction: column;
}
:root[data-theme="circus"] .stand.mine .block {
  box-shadow: inset 0 0 0 2px var(--c-700), var(--shadow-paper);
}
:root[data-theme="circus"] .own {
  box-shadow: var(--shadow-paper), inset 0 0 0 1.5px var(--rose-gold-edge);
}
:root[data-theme="circus"] .plate-card.picked .plate-well {
  outline-color: var(--c-700);
}
:root[data-theme="circus"] .badge {
  background: var(--velvet);
  color: var(--surface);
}
</style>
