<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, watch } from "vue";
import { characterColor, emoteCover, manifest, memberOf } from "../manifest";
import { shownSkinName, skinMatches } from "../stores/skinNotes";
import { setSkinForm, skinFormPin } from "../stores/skinForms";
import { characters, getCharacter } from "../characters";
import { assetUrl } from "../asset";
import { getItem, ownsCharacter, ownsEmote, starterEmotesOf, type Item } from "../items";
import { collection, error } from "../stores/player";
import { isRandomSkin, settings, toggleRandomSkin } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import { sendEmote } from "../stores/room";
import { ui } from "../stores/ui";
import { EmotePlayer, type EmoteFrame } from "../pet/EmotePlayer";
import MemberStrip from "./MemberStrip.vue";
import StagePet from "./StagePet.vue";
import PetBust from "./PetBust.vue";
import SkinPortrait from "./SkinPortrait.vue";
import NamePill from "../pet/NamePill.vue";
import NamePlate from "../pet/NamePlate.vue";
import PlateDetail from "./PlateDetail.vue";
import { allPlates, plateMembers, plateSize, plateUnlocked, type Plate } from "../pet/plates";
import { usePageActive } from "../composables/usePageActive";
import VirtualGrid from "../ui/VirtualGrid.vue";
import SegTabs from "../ui/SegTabs.vue";
import Icon from "../ui/Icon.vue";
import { flyArc, rise, squash } from "../ui/motion";

type MainKind = "all" | "emote" | "pet" | "plate";
const mainTab = ref<MainKind>("all");
const query = ref("");
/** What the shelves are searched for: spaces around it and case make no difference. */
const needle = computed(() => query.value.trim().toLowerCase());
const named = (...names: string[]) => names.some((n) => n.toLowerCase().includes(needle.value));
const actionNote = ref("");

// A member key narrows the shelves to her and changes nothing else: the pet is only changed from the shelf of skins.
// The picked key again, or ALL, lifts the filter.
const member = ref("all");
function pickMember(name: string) {
  member.value = name === member.value ? "all" : name;
}
const inMember = (name: string) => member.value === "all" || memberOf(name) === member.value;
/** 阿草's emotes belong to no member: they stay on the shelf whoever is picked. */
const setShown = (s: { character: string; source?: string }) => !!s.source || inMember(s.character);

// ---- live stage preview
const preview = ref<EmoteFrame | null>(null);
const player = new EmotePlayer((f) => (preview.value = f), () => settings.emoteHoldMs);
onBeforeUnmount(() => player.clear());
onDeactivated(() => player.clear());

const quickKeys = computed(() =>
  settings.favorites.length ? settings.favorites : starterEmotesOf(settings.character),
);

function pokeStage() {
  const keys = quickKeys.value;
  if (keys.length) player.play(keys[Math.floor(Math.random() * keys.length)]!);
}

const root = ref<HTMLElement>();
const listing = ref<HTMLElement>();
watch([mainTab, member], () => nextTick(() => rise(listing.value, root.value)));

// Replays the member-color band over the stage on every character switch.
const ribbon = ref(0);
watch(() => settings.character, () => ribbon.value++);

const MEMBER_ORDER = manifest.characters.map((c) => c.name);
const skinRank = (name: string) => {
  const idx = MEMBER_ORDER.indexOf(memberOf(name));
  return idx >= 0 ? idx : 999;
};

// Dynamic pet skins from characters.ts: owned ones first, each group in canonical member order (supports future outfits/skins)
const lockedRank = (name: string) => Number(!ownsCharacter(name, collection.owned));
const knownCharacters = new Set([
  ...manifest.characters.map((c) => c.name),
  ...manifest.skins.map((s) => s.name),
]);
const ownedRandomCount = computed(() =>
  new Set(settings.randomSkins.filter((n) => knownCharacters.has(n) && ownsCharacter(n, collection.owned))).size,
);
/** The two pictures of the pet on the stage when its skin has two forms: the keys that hold it in one. */
const stageForms = computed(() => {
  const c = getCharacter(settings.character);
  return c?.form ? [c.bg, c.form.bg] : null;
});
const hasCape = computed(() => !!getCharacter(settings.character)?.withoutCape);
const capeOn = computed({
  get: () => skinFormPin(settings.character) !== true,
  set: (on: boolean) => setSkinForm(settings.character, on ? null : true),
});

const petSkins = computed(() =>
  Object.values(characters)
    .filter((c) => inMember(c.name) && skinMatches(c.name, needle.value))
    .sort((a, b) => lockedRank(a.name) - lockedRank(b.name) || skinRank(a.name) - skinRank(b.name)
      || a.name.localeCompare(b.name, "zh-CN")),
);

// Name plates on partners' desks (big hidden cards, then 阿草's and the 衣橱 ones): unlocked ones first, each group in
// manifest order.
// Shown as a partner at x0.8 would see it.
const { width: PLATE_W, height: PLATE_H } = plateSize(0.8);
const pageActive = usePageActive();
/** The plate open in the preview dialog. */
const plateView = ref<Plate | null>(null);
const plateOpen = (id: string) => plateUnlocked(id, collection.owned);
const plateNick = computed(() => settings.nick.trim() || "匿名小面包");
/** 阿草's plate belongs to no member: it stays on the shelf whoever is picked. */
const plateShown = (p: Plate) => { const members = plateMembers(p); return !members.length || members.some(inMember); };
const plates = computed(() =>
  allPlates()
    .filter((p) => plateShown(p) && named(p.name))
    .sort((a, b) => Number(plateOpen(b.id)) - Number(plateOpen(a.id))),
);

// Single flat list of OWNED emotes for the Backpack (no 21 Bilibili pack accordions!)
const ownedEmotes = computed(() => {
  if (mainTab.value === "pet" || mainTab.value === "plate") return [];
  const list: { key: string; name: string; img: string; animated?: boolean; character: string; setName: string; rarity: string }[] = [];
  for (const s of manifest.emoteSets) {
    if (!setShown(s)) continue;
    for (const e of s.emotes) {
      if (!ownsEmote(e.key, collection.owned)) continue;
      if (!named(e.name, s.name)) continue;
      list.push({
        key: e.key,
        name: e.name,
        img: e.thumb ?? e.img,
        animated: e.animated,
        character: s.character,
        setName: s.name,
        rarity: s.rarity,
      });
    }
  }
  return list;
});

const totalOwnedEmotes = computed(() =>
  manifest.emoteSets
    .filter(setShown)
    .reduce((acc, s) => acc + s.emotes.filter((e) => ownsEmote(e.key, collection.owned)).length, 0),
);

const mainTabs = computed(() => [
  { id: "all" as const, label: "全部" },
  { id: "emote" as const, label: "表情", count: totalOwnedEmotes.value },
  { id: "pet" as const, label: "桌宠", count: petSkins.value.length },
  { id: "plate" as const, label: "铭牌", count: plates.value.length },
]);

const showPets = computed(() => mainTab.value === "all" || mainTab.value === "pet");
const showPlates = computed(() => mainTab.value === "all" || mainTab.value === "plate");
const nothingFound = computed(
  () => !ownedEmotes.value.length && !(showPets.value && petSkins.value.length) && !(showPlates.value && plates.value.length),
);

const favorites = computed(() => Array.from({ length: 8 }, (_, n) => getItem(`emote:${settings.favorites[n]}`)));
/** The quick key a sticker sits on, 1-8, or 0. */
const keyOf = (key: string) => settings.favorites.indexOf(key) + 1;

// ---- stickers fly between their tiles and the quick keys
const pad = ref<HTMLElement>();
const keyEl = (n: number) => pad.value?.querySelectorAll<HTMLElement>(".sq-slot")[n];
const keyArt = (n: number) => keyEl(n)?.querySelector<HTMLImageElement>("img");
/** The sticker's tile while it is drawn on screen; the virtual grid leaves most of them out. */
function tileArt(key: string): HTMLImageElement | null {
  const img = root.value?.querySelector<HTMLImageElement>(`[data-emote="${CSS.escape(key)}"] .ui-well img`);
  if (!img || !root.value) return null;
  const box = img.getBoundingClientRect();
  const view = root.value.getBoundingClientRect();
  return box.bottom > view.top && box.top < view.bottom ? img : null;
}
function sink(el: HTMLElement | undefined) {
  if (reducedMotion.value) return;
  el?.animate([{ transform: "translateY(0)" }, { transform: "translateY(3px)" }, { transform: "translateY(0)" }], { duration: 240, easing: "ease-out" });
}
async function flyIn(key: string, from: DOMRect | undefined, n: number) {
  await nextTick();
  const art = keyArt(n);
  if (!from || !art) return;
  art.style.visibility = "hidden";
  await flyArc(art, art.src, from, art.getBoundingClientRect());
  art.style.visibility = "";
  if (settings.favorites[n] !== key) return;
  squash(art);
  sink(keyEl(n));
}
async function flyOut(key: string, n: number) {
  const art = keyArt(n);
  if (!art) return;
  const from = art.getBoundingClientRect();
  const src = art.src;
  await nextTick();
  const home = tileArt(key);
  if (home) home.style.visibility = "hidden";
  await flyArc(pad.value ?? art, src, from, home?.getBoundingClientRect() ?? null, true);
  if (home) {
    home.style.visibility = "";
    squash(home);
  }
}

function toggleFavKey(key: string, from?: Element | null) {
  actionNote.value = "";
  const at = settings.favorites.indexOf(key);
  if (at >= 0) {
    void flyOut(key, at);
    settings.favorites.splice(at, 1);
  } else if (settings.favorites.length < 8) {
    const n = settings.favorites.length;
    settings.favorites.push(key);
    player.play(key);
    void flyIn(key, from?.getBoundingClientRect(), n);
  } else {
    player.play(key);
    actionNote.value = "快捷表情已满 8/8";
  }
}

function favorite(item: Item) {
  toggleFavKey(item.ref);
}

// While a sticker is dragged over the pad, its empty keys light up as places to drop it.
const dragDepth = ref(0);
function dropOn(e: DragEvent, n: number) {
  dragDepth.value = 0;
  assign(e, n);
}

function assign(e: DragEvent, n: number) {
  const key = e.dataTransfer?.getData("text/plain");
  if (!key || !ownsEmote(key, collection.owned)) return;
  const next = settings.favorites.filter((k) => k !== key);
  next.splice(Math.min(n, next.length), 0, key);
  settings.favorites = next.slice(0, 8);
  player.play(key);
}

function fireEmote(key: string) {
  player.play(key);
  sendEmote(key);
}

</script>

<template>
  <div class="emotes-page">
    <section class="showcase">
      <div class="stage" :class="{ 'has-cape': hasCape }" data-rise @click="pokeStage">
        <span class="stage-bg" aria-hidden="true">
          <i class="stage-light"></i>
          <i class="stage-floor"></i>
          <i v-if="ribbon" :key="ribbon" class="stage-ribbon"></i>
        </span>
        <div class="stage-pet">
          <StagePet :character="settings.character" :emote="preview" />
        </div>
        <button type="button" class="stage-name ui-btn" title="更换桌宠" @click.stop="mainTab = 'pet'">
          <i aria-hidden="true"></i><span>{{ shownSkinName(settings.character) }}</span><Icon name="down" :size="12" />
        </button>
        <label v-if="hasCape" class="cape-toggle" @click.stop>
          披风<input v-model="capeOn" class="ui-switch" type="checkbox" />
        </label>
        <div v-else-if="stageForms" class="stage-forms" role="group" aria-label="形态" @click.stop>
          <button
            v-for="(src, i) in stageForms" :key="i" type="button" class="ui-tab small on-coral stage-form"
            :class="{ on: skinFormPin(settings.character) === !!i }" :aria-pressed="skinFormPin(settings.character) === !!i"
            :aria-label="i ? '二形态' : '一形态'" :title="i ? '二形态' : '一形态'" @click="setSkinForm(settings.character, !!i)"
          >
            <PetBust :src="src" />
          </button>
          <button
            type="button" class="ui-tab small on-coral stage-form" :class="{ on: skinFormPin(settings.character) === null }"
            :aria-pressed="skinFormPin(settings.character) === null" aria-label="默认" title="默认"
            @click="setSkinForm(settings.character, null)"
          >
            <Icon name="off" :size="16" />
          </button>
        </div>
      </div>

      <div
        ref="pad" class="desk" :class="{ dropping: dragDepth > 0 }" data-rise
        @dragenter="dragDepth++" @dragleave="dragDepth = Math.max(0, dragDepth - 1)" @drop="dragDepth = 0"
      >
        <div class="fav-head">
          <h3 class="ui-label fav-title">
            <span>快捷表情</span>
            <small v-if="!actionNote">{{ settings.favorites.length }}/8</small>
          </h3>
          <small v-if="actionNote" class="fav-note">{{ actionNote }}</small>
        </div>
        <div class="slots">
          <button
            v-for="(item, n) in favorites" :key="n" type="button"
            class="sq-slot ui-btn" :class="{ filled: !!item }"
            :title="item ? item.name : `快捷表情 ${n + 1}`"
            @dragover.prevent @drop.prevent="dropOn($event, n)"
            @click="item && favorite(item)"
          >
            <img v-if="item" :src="assetUrl(emoteCover(item.ref))" :alt="item.name" decoding="async" draggable="false" />
            <span v-else class="slot-no" aria-hidden="true">{{ n + 1 }}</span>
          </button>
        </div>
      </div>
    </section>

    <div class="filters">
      <MemberStrip :model-value="member" @update:model-value="pickMember" />
      <SegTabs v-model="mainTab" class="kind-tabs" :tabs="mainTabs" label="背包分类" />
      <label class="search">
        <Icon name="search" :size="14" />
        <input v-model="query" class="ui-input" placeholder="搜索背包…" aria-label="搜索背包" />
      </label>
    </div>

    <p v-if="error" class="ui-error" role="alert">{{ error }}</p>

    <div ref="root" class="scroller ui-scroll" @dragend="dragDepth = 0">
      <div ref="listing" class="shelves">
        <section v-if="showPets && petSkins.length" class="shelf">
          <div class="shelf-head shelf-row">
            <h4 class="ui-label"><span>桌宠形象</span><small>{{ petSkins.length }}</small></h4>
            <div v-if="ownedRandomCount > 0" class="random-bar">
              <span class="ui-tag rand-count"><Icon name="dice" :size="11" />开机随机 {{ ownedRandomCount }}</span>
              <button type="button" class="ui-btn small ghost rand-clear" @click="settings.randomSkins = []">清空</button>
            </div>
          </div>
          <div class="pet-grid">
            <div v-for="skin in petSkins" :key="`pet:${skin.name}`" class="pet-cell" data-rise>
              <button
                type="button"
                class="pet-card ui-tile" :class="{ picked: settings.character === skin.name, locked: !ownsCharacter(skin.name, collection.owned) }"
                :disabled="!ownsCharacter(skin.name, collection.owned)"
                :title="`${ownsCharacter(skin.name, collection.owned) ? '切换桌宠' : '未解锁'}：${shownSkinName(skin.name)}`"
                @click="settings.character = skin.name; pokeStage()"
              >
                <span class="pet-well ui-frame ui-well">
                  <SkinPortrait class="pet-svg" :name="skin.name" />
                  <span v-if="settings.character === skin.name" class="badge in-use" aria-label="当前使用"><Icon name="check" :size="11" /></span>
                  <span v-else-if="!ownsCharacter(skin.name, collection.owned)" class="badge lock" aria-label="未解锁"><Icon name="lock" :size="11" /></span>
                </span>
                <b class="ui-tile-name"><i :style="{ background: characterColor(skin.name) }" aria-hidden="true"></i>{{ shownSkinName(skin.name) }}</b>
              </button>
              <button
                v-if="ownsCharacter(skin.name, collection.owned)" type="button"
                class="rand-mini ui-btn small" :class="{ on: isRandomSkin(skin.name) }"
                :aria-pressed="isRandomSkin(skin.name)"
                :title="isRandomSkin(skin.name) ? '移出开机随机' : '加入开机随机'"
                :aria-label="`${skin.name} ${isRandomSkin(skin.name) ? '移出开机随机' : '加入开机随机'}`"
                @click.stop="toggleRandomSkin(skin.name)"
              ><Icon name="dice" :size="12" /></button>
            </div>
          </div>
        </section>

        <section v-if="showPlates && plates.length" class="shelf">
          <h4 class="ui-label shelf-head"><span>铭牌</span><small>{{ plates.length }}</small></h4>
          <div class="plate-grid">
            <button
              type="button" class="plate-card ui-tile" :class="{ picked: !settings.plate }"
              data-rise @click="settings.plate = ''"
            >
              <span class="plate-well ui-frame">
                <NamePill :nick="plateNick" :color="characterColor(settings.character)" :width="PLATE_W" />
              </span>
              <b class="ui-tile-name">
                不使用铭牌
                <span v-if="!settings.plate" class="badge in-use" aria-label="当前使用"><Icon name="check" :size="9" /></span>
              </b>
            </button>
            <button
              v-for="p in plates" :key="`plate:${p.id}`" type="button"
              class="plate-card ui-tile" :class="{ picked: settings.plate === p.id, locked: !plateOpen(p.id), sweep: p.kind === 'sweep' }"
              :title="`预览铭牌：${p.name}`" data-rise
              @click="plateView = p"
            >
              <span class="plate-well ui-frame">
                <NamePlate
                  :card="p.id" :nick="plateNick" :color="characterColor(settings.character)"
                  :width="PLATE_W" :height="PLATE_H" :still="!plateOpen(p.id) || !pageActive"
                />
              </span>
              <b class="ui-tile-name">
                <i v-if="p.kind === 'card'" :style="{ background: characterColor(p.card.characters[0]!) }" aria-hidden="true"></i>{{ p.name }}
                <span v-if="settings.plate === p.id" class="badge in-use" aria-label="当前使用"><Icon name="check" :size="9" /></span>
                <span v-else-if="!plateOpen(p.id)" class="badge lock" aria-label="未解锁"><Icon name="lock" :size="9" /></span>
              </b>
            </button>
          </div>
          <PlateDetail v-if="plateView" :plate="plateView" @close="plateView = null" />
        </section>

        <section v-if="mainTab === 'all' || mainTab === 'emote'" class="shelf">
          <h4 class="ui-label shelf-head"><span>表情贴纸</span><small>{{ ownedEmotes.length }}</small></h4>
          <VirtualGrid class="emote-grid" :items="ownedEmotes" :item-key="(e) => e.key" extra>
            <template #default="{ item: e }">
            <div
              class="emote-cell" draggable="true" data-rise :data-emote="e.key"
              @dragstart="$event.dataTransfer?.setData('text/plain', e.key)"
            >
              <button
                type="button" class="emote-card ui-tile"
                :class="[e.rarity, { picked: keyOf(e.key) > 0 }]"
                :title="`${e.name}（${e.setName}）`" :aria-pressed="keyOf(e.key) > 0"
                @click="toggleFavKey(e.key, ($event.currentTarget as HTMLElement).querySelector('img'))"
              >
                <span class="ui-frame ui-well">
                  <img :src="assetUrl(e.img)" :alt="e.name" loading="lazy" decoding="async" draggable="false" />
                  <span v-if="e.animated" class="dynamic ui-tag dark" title="动态表情"><Icon name="play" :size="9" /></span>
                  <span v-if="keyOf(e.key)" class="key-no" :aria-label="`快捷表情 ${keyOf(e.key)}`">{{ keyOf(e.key) }}</span>
                </span>
                <b class="ui-tile-name">{{ e.name }}</b>
              </button>
              <button type="button" class="send-mini ui-btn small primary" title="发送" :aria-label="`发送 ${e.name}`" @click="fireEmote(e.key)">
                <Icon name="spark" :size="12" />
              </button>
            </div>

            </template>
            <template #extra>
            <!-- Shortcut tile to unlock/craft more emotes in Dex -->
            <button
              type="button"
              class="emote-card more-card ui-tile"
              data-rise
              @click="ui.page = 'dex'"
            >
              <span class="ui-frame ui-well">
                <Icon name="codex" :size="24" />
              </span>
              <b class="ui-tile-name">全部图鉴 →</b>
            </button>
            </template>
          </VirtualGrid>
        </section>
      </div>

      <p v-if="nothingFound" class="ui-empty">没有匹配的内容</p>
    </div>
  </div>
</template>

<style scoped>
/* Only the shelves scroll: the pet and the quick keys stay put, so a sticker can be dragged up from any depth. */
.emotes-page {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 20px 0 16px;
}

.showcase {
  flex: none;
  display: flex;
  gap: 12px;
  height: 214px;
}

/* The pet sits outside the clipped background so it can break the frame. */
.stage {
  position: relative;
  flex: 1;
  min-width: 0;
  cursor: pointer;
}
.stage-bg {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: var(--radius-l);
  background: linear-gradient(180deg, var(--c-200), var(--c-300));
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
/* A soft white spotlight behind the pet, and its shadow on the floor. */
.stage-light {
  position: absolute;
  left: 50%;
  top: 0;
  width: 360px;
  height: 100%;
  transform: translateX(-50%);
  background: radial-gradient(ellipse 50% 60% at 50% 46%, rgba(255, 255, 255, 0.78), rgba(255, 255, 255, 0) 100%);
}
/* The Aulos look: a white spotlight on the night is a grey haze; the light is a faint warm one instead. */
:root[data-theme="aulos"] .stage-light {
  background: radial-gradient(ellipse 50% 60% at 50% 46%, rgb(255 190 150 / 0.16), rgb(255 190 150 / 0) 100%);
}
:root[data-theme="circus"] .stage-bg {
  background: linear-gradient(180deg, var(--c-100), var(--c-200));
  box-shadow: inset 0 0 0 1px var(--theatre-rule);
}
:root[data-theme="circus"] .stage-light {
  background: radial-gradient(ellipse 50% 60% at 50% 46%, color-mix(in srgb, var(--surface) 82%, transparent), transparent 100%);
}
.stage-floor {
  position: absolute;
  left: 50%;
  bottom: 4px;
  width: 260px;
  height: 26px;
  transform: translateX(-50%);
  border-radius: 50%;
  background: radial-gradient(closest-side, rgba(var(--c-900-rgb), 0.2), transparent);
}
.stage-ribbon {
  position: absolute;
  inset: 0 -4%;
  background: var(--char);
  transform: translateX(-112%);
  animation: ribbon 760ms var(--ease-in-out);
}
@keyframes ribbon {
  to {
    transform: translateX(112%);
  }
}
.stage-pet {
  position: absolute;
  z-index: 1;
  left: 50%;
  bottom: 0;
  transform: translateX(-50%);
}

/* The pet's name is a key: it opens the pet shelf. */
.stage-name {
  position: absolute;
  z-index: 2;
  left: 12px;
  top: 12px;
  gap: 7px;
  padding: 0 12px 0 11px;
  font-size: var(--fs-strong);
}
.stage-name i {
  width: 4px;
  height: 14px;
  border-radius: 1px;
  background: var(--char);
}
.stage-name .icon {
  color: var(--ink-3);
}
.has-cape .stage-name {
  max-width: calc(100% - 128px);
}
.has-cape .stage-name span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.cape-toggle {
  position: absolute;
  z-index: 2;
  top: 12px;
  right: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px 6px 12px;
  border-radius: var(--radius-key);
  background: var(--surface);
  --paper: 1;
  box-shadow: var(--shadow-paper);
  color: var(--ink);
  font: 700 var(--fs-body)/1 var(--font);
  cursor: pointer;
}
/* A two-form skin's forms, one above the other: the pet held in the first or the second, or changed by typing. */
.stage-forms {
  position: absolute;
  z-index: 2;
  right: 12px;
  bottom: 15px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.stage-form {
  width: 36px;
  padding: 0;
}
.stage-form svg {
  width: 30px;
  height: 24px;
}

/* The quick keys: a sheet of paper holding two rows of four keys. */
.desk {
  flex: none;
  width: 264px;
  padding: 12px 14px 15px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}
.fav-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.fav-title {
  margin: 0;
  white-space: nowrap;
}
.fav-note {
  font-size: var(--fs-caption);
  font-weight: 700;
  color: var(--coral-ink);
  white-space: nowrap;
}
.slots {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px 8px;
}
.sq-slot {
  width: auto;
  height: auto;
  aspect-ratio: 1;
  min-width: 0;
  padding: 5px;
}
.sq-slot img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  display: block;
  filter: var(--sticker);
}
.slot-no {
  font: 800 var(--fs-number)/1 var(--font-latin);
  color: var(--c-300);
}
/* A sticker on its way: every empty key lights up as a place to drop it. */
.dropping .sq-slot:not(.filled) {
  --key-top: var(--c-100);
  --paper: 1;
  --key-bottom: var(--c-100);
  outline: 2px solid var(--c-500);
  outline-offset: -2px;
}
.dropping .sq-slot:not(.filled) .slot-no {
  color: var(--c-600);
}

/* One row of 32px controls on one line. */
.filters {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 3px;
}
.kind-tabs {
  flex: 1 1 200px;
  min-width: 0;
}
.search {
  flex: 0 1 148px;
  min-width: 96px;
  position: relative;
  display: flex;
  align-items: center;
  color: var(--ink-3);
}
.search .icon {
  position: absolute;
  z-index: 1;
  left: 10px;
  pointer-events: none;
}
.search input {
  width: 100%;
  height: 32px;
  padding: 0 10px 0 30px;
  font-size: var(--fs-label);
}

/* Bleeds past the page gutters so a tile's lift is not cut at the edge.
 * The gutter is kept for scrollbars that take room (Windows): the sticker grid sizes its rows from its width, so a
 * bar that came and went would change the height that decides whether the bar shows (see ui/VirtualGrid.vue). */
.scroller {
  flex: 1;
  min-height: 0;
  margin: -4px -14px 0 -8px;
  padding: 4px 14px 14px 8px;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
}
/* WebKit before Safari 18.2 (older macOS) has no scrollbar-gutter: a bar that always shows keeps the width fixed. */
@supports not (scrollbar-gutter: stable) {
  .scroller {
    overflow-y: scroll;
  }
}
.shelves {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.shelf-head {
  margin: 0 0 10px;
}
.shelf-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.shelf-row .ui-label {
  margin: 0;
}
.random-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}
.rand-count {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  line-height: 22px;
}
.rand-clear {
  height: 22px;
  padding: 0 8px;
  font-size: var(--fs-caption);
}
.pet-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: 12px;
}
.pet-cell {
  position: relative;
  min-width: 0;
  display: flex;
}
.pet-cell .pet-card {
  width: 100%;
}
.pet-well .badge {
  left: 6px;
  right: auto;
}
.rand-mini {
  position: absolute;
  right: 4px;
  top: 4px;
  z-index: 4;
  width: 24px;
  height: 24px;
  padding: 0;
  opacity: 0;
  color: var(--ink-2);
  transition: opacity var(--dur-fast), transform var(--dur-release) var(--ease-spring), box-shadow var(--dur-release) var(--ease-spring), color var(--dur-fast);
}
.pet-cell:hover .rand-mini,
.pet-cell:focus-within .rand-mini,
.rand-mini:focus-visible,
.rand-mini.on {
  opacity: 1;
}
.rand-mini.on:not(:disabled) {
  --key-top: var(--c-400);
  --paper: 0;
  --key-bottom: var(--c-500);
  --key-lip: var(--c-600);
  color: var(--ink);
}
.rand-mini.on:hover:not(:disabled) {
  --key-top: color-mix(in oklab, var(--c-400) 70%, #fff);
  --paper: 0;
  --key-bottom: var(--c-400);
}
.pet-card {
  --radius: var(--radius-m);
  --well-ratio: 5 / 4;
}
/* Acrylic standees: the contour, a soft clear edge around it and an oval base (as many filter passes as a sticker). */
.pet-well {
  align-items: flex-end;
  padding: 6px 4px 0;
}
.pet-well::after {
  content: "";
  position: absolute;
  left: 18%;
  right: 18%;
  bottom: 5px;
  height: 9px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.85);
  --paper: 0;
  box-shadow: 0 2px 0 var(--c-200);
}
:root[data-theme="circus"] .slot-no {
  color: var(--c-600);
}
:root[data-theme="circus"] .dropping .sq-slot:not(.filled) {
  outline-color: var(--c-700);
}
:root[data-theme="circus"] .dropping .sq-slot:not(.filled) .slot-no {
  color: var(--c-700);
}
:root[data-theme="circus"] .rand-mini.on:not(:disabled) {
  --key-top: var(--c-700);
  --key-bottom: var(--velvet);
  --key-lip: var(--c-900);
  color: var(--surface);
}
:root[data-theme="circus"] .rand-mini.on:hover:not(:disabled) {
  --key-top: color-mix(in oklab, var(--c-700) 82%, var(--surface));
  --key-bottom: var(--c-700);
}
:root[data-theme="circus"] .pet-well::after {
  background: color-mix(in srgb, var(--surface) 88%, transparent);
}
.pet-svg {
  position: relative;
  z-index: 1;
  width: 100%;
  height: calc(100% - 8px);
  margin-bottom: 8px;
  display: block;
  filter: var(--contour) drop-shadow(0 0 2.5px rgba(255, 255, 255, 0.9));
  transition: transform var(--dur-base) var(--ease-out);
}
.pet-card:hover:not(:disabled) .pet-svg {
  transform: translateY(-3px);
}
.pet-card:disabled {
  cursor: default;
}
.pet-card.locked .pet-svg {
  filter: var(--dim);
}
.pet-card .ui-tile-name {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font: 800 var(--fs-strong) var(--font);
}
.pet-card .ui-tile-name i {
  flex: none;
  width: 4px;
  height: 11px;
}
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
.plate-card.locked .plate-well > :first-child {
  filter: var(--dim);
}
/* 阿草's plate is grey until its emotes are all collected, as under the scratch album. */
.plate-card.locked.sweep .plate-well > :first-child {
  filter: grayscale(1);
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
/* The plate fills most of its well, so the status sits after the name instead of on the well. */
.plate-card .ui-tile-name .badge {
  position: static;
  flex: none;
  width: 14px;
  height: 14px;
}
.badge {
  position: absolute;
  z-index: 2;
  right: 6px;
  top: 6px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  display: grid;
  place-items: center;
}
.badge.in-use {
  background: var(--c-500);
  --paper: 0;
  color: var(--ink);
}
.badge.lock {
  background: var(--surface);
  --paper: 1;
  color: var(--ink-3);
}
.dynamic { position: absolute; right: 5px; bottom: 5px; }
/* The quick key a sticker sits on, matching the numbers on the pad. */
.key-no {
  position: absolute;
  z-index: 1;
  left: 5px;
  top: 5px;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  box-sizing: border-box;
  border-radius: 9px;
  background: var(--c-500);
  --paper: 0;
  color: var(--ink);
  font: 800 var(--fs-label)/17px var(--font-latin);
  text-align: center;
}

.emote-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
  gap: 12px 10px;
}
.emote-cell {
  position: relative;
  min-width: 0;
  display: flex;
}
.emote-cell .emote-card {
  width: 100%;
}
/* Its key number says it is on the pad; the coral ring stays for the pet in use. */
.emote-card.picked:not(:focus-visible) .ui-well {
  outline: none;
}
/* A quiet tile: no slot until the pointer is over it. */
.more-card .ui-well {
  background: transparent;
  color: var(--coral-ink);
  transition: background var(--dur-fast);
}
.more-card:hover .ui-well {
  background: var(--c-100);
  --paper: 1;
}
.more-card .ui-tile-name {
  color: var(--ink-2);
}
.send-mini {
  position: absolute;
  right: 4px;
  top: 4px;
  z-index: 4;
  width: 26px;
  height: 24px;
  padding: 0;
  opacity: 0;
  transition: opacity var(--dur-fast), transform var(--dur-release) var(--ease-spring), box-shadow var(--dur-release) var(--ease-spring);
}
.emote-cell:hover .send-mini,
.send-mini:focus-visible {
  opacity: 1;
}

@container panel (max-width: 860px) {
  .filters {
    flex-wrap: wrap;
    gap: 8px 10px;
  }
  .desk {
    width: 196px;
  }
  .stage-pet {
    transform: translateX(-50%) scale(0.74);
    transform-origin: 50% 100%;
  }
  .stage-light {
    width: 280px;
  }
  .stage-floor {
    width: 200px;
  }
  .slots {
    gap: 6px;
  }
}
/* Short windows give the stage's height to the shelves. */
@container panel (max-height: 580px) {
  .has-cape .stage-name,
  .cape-toggle {
    top: 6px;
    height: 28px;
    box-sizing: border-box;
    font-size: var(--fs-label);
  }
  .has-cape .stage-name {
    left: 8px;
    gap: 4px;
    padding: 0 8px;
    max-width: calc(100% - 116px);
  }
  .cape-toggle {
    right: 8px;
    padding: 2px 6px 2px 10px;
  }
  .showcase {
    height: 142px;
  }
  .stage-pet {
    transform: translateX(-50%) scale(0.62);
    transform-origin: 50% 100%;
  }
  .stage-floor {
    width: 170px;
    height: 18px;
  }
  .desk {
    padding: 8px 10px 11px;
    gap: 6px;
  }
  .slots {
    grid-template-columns: repeat(4, minmax(0, 44px));
    justify-content: space-between;
    gap: 6px 4px;
  }
}
</style>
