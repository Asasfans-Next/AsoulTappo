<script setup lang="ts">
// 拼图名人堂: per poster, who finished it in order. The first few stand as their pets under the poster, the rest follow
// as small rows, folded after a few; the own place sits in the poster's heading.
import { computed, reactive } from "vue";
import { assetUrl } from "../asset";
import { characters } from "../characters";
import { characterColor, memberOf } from "../manifest";
import type { HallBoard, HallRow } from "../net/api";
import { getPoster } from "../posters";
import { shownNick } from "../stores/room";
import { settings } from "../stores/settings";
import NamePill from "../pet/NamePill.vue";
import CharacterAvatar from "../ui/CharacterAvatar.vue";
import Icon from "../ui/Icon.vue";
import PetBust from "./PetBust.vue";

const props = defineProps<{ hall: HallBoard; offText: string }>();
const emit = defineEmits<{ open: [row: HallRow] }>();

/** Finishers standing as pets, and the rows shown after them before the rest is unfolded. */
const STANDING = 5;
const FOLDED = 10;

/** The posters this build has, with their finishers and the own place. */
const posters = computed(() =>
  props.hall.posters.flatMap((entry) => {
    const poster = getPoster(entry.id);
    return poster ? [{ ...entry, poster, mine: props.hall.me.done[entry.id] ?? null }] : [];
  }));
const unfolded = reactive(new Set<string>());

const name = computed(() => settings.nick.trim() || "匿名小面包");
type Entry = (typeof posters.value)[number];
const isMine = (p: Entry, r: HallRow) => p.mine?.rank != null && p.mine.rank === r.rank;
const nickOf = (p: Entry, r: HallRow) => (isMine(p, r) ? name.value : shownNick(r));
const characterOf = (p: Entry, r: HallRow) => (isMine(p, r) ? settings.character : r.character);
const bustOf = (character: string) => (characters[character] ?? characters[memberOf(character)])?.bg ?? "";
const standing = (p: Entry) => p.rows.slice(0, STANDING);
const following = (p: Entry) => p.rows.slice(STANDING, unfolded.has(p.id) ? undefined : STANDING + FOLDED);
const pad = (n: number) => String(n).padStart(2, "0");
/** When it was finished, in local time: the date, and the date with the time. */
const dateOf = (at: number) => { const d = new Date(at * 1000); return `${d.getMonth() + 1}/${d.getDate()}`; };
const timeOf = (at: number) => { const d = new Date(at * 1000); return `${dateOf(at)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const placeClass = (rank: number) => (rank === 1 ? "gold" : rank <= 3 ? "rose" : "");
function open(p: Entry, r: HallRow) {
  if (!isMine(p, r)) emit("open", r);
}
</script>

<template>
  <div class="halls">
    <p v-if="!posters.length" class="ui-empty">暂无</p>
    <article v-for="p in posters" :key="p.id" class="hall">
      <header class="head">
        <span class="cover ui-frame"><img :src="assetUrl(p.poster.thumb)" alt="" draggable="false" /></span>
        <span class="title">
          <b>{{ p.poster.name }}</b>
          <small>{{ p.count }} 人</small>
        </span>
        <span v-if="p.mine" class="own">
          <em class="ui-tag">我</em>
          <template v-if="p.mine.rank"><b>{{ p.mine.rank }}</b><small>位</small></template>
          <span v-else class="off">{{ offText }}</span>
        </span>
      </header>

      <ol v-if="p.rows.length" class="standing">
        <li v-for="r in standing(p)" :key="r.id">
          <component
            :is="isMine(p, r) ? 'div' : 'button'" class="stand" :class="{ mine: isMine(p, r) }"
            v-bind="isMine(p, r) ? {} : { type: 'button', title: `${nickOf(p, r)}的主页` }" @click="open(p, r)"
          >
            <span class="figure">
              <PetBust v-if="bustOf(characterOf(p, r))" class="bust" :src="bustOf(characterOf(p, r))" detail />
            </span>
            <span class="no" :class="placeClass(r.rank)">
              <Icon v-if="r.rank === 1" name="crown" :size="13" />{{ r.rank }}
            </span>
            <NamePill :nick="nickOf(p, r)" :color="characterColor(characterOf(p, r))" :width="128" />
            <small class="at" :title="timeOf(r.at)">{{ dateOf(r.at) }}</small>
          </component>
        </li>
      </ol>
      <p v-else class="ui-empty">暂无</p>

      <ol v-if="following(p).length" class="following">
        <li v-for="r in following(p)" :key="r.id">
          <component
            :is="isMine(p, r) ? 'div' : 'button'" class="line" :class="{ mine: isMine(p, r) }"
            v-bind="isMine(p, r) ? {} : { type: 'button', title: `${nickOf(p, r)}的主页` }" @click="open(p, r)"
          >
            <span class="rank">{{ r.rank }}</span>
            <CharacterAvatar class="avatar" :character="characterOf(p, r)" :size="24" />
            <span class="nick">{{ nickOf(p, r) }}</span>
            <small class="at">{{ timeOf(r.at) }}</small>
          </component>
        </li>
      </ol>
      <button
        v-if="!unfolded.has(p.id) && p.rows.length > STANDING + FOLDED" type="button" class="ui-btn ghost small unfold"
        @click="unfolded.add(p.id)"
      >
        全部 {{ p.rows.length }} 位<Icon name="down" :size="13" />
      </button>
    </article>
  </div>
</template>

<style scoped>
.halls {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
/* One sheet of paper per poster. */
.hall {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px 16px;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}
.head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.cover {
  --radius: var(--radius-m);
  flex: none;
  width: 96px;
  height: 54px;
  background: var(--c-100);
  --paper: 1;
}
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.title {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.title b {
  font: 800 var(--fs-section)/1.2 var(--font);
  color: var(--ink);
}
.title small,
.own small {
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--coral-ink);
}
.own {
  flex: none;
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}
.own .ui-tag {
  align-self: center;
  margin-right: 4px;
}
.own b {
  font: 800 22px/1 var(--font-latin);
  color: var(--ink);
}
.off {
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-3);
}

/* The first finishers, standing side by side under the poster. */
.standing {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.stand {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 6px 4px 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: var(--radius-m);
  background: none;
  font: inherit;
  color: var(--ink);
}
button.stand {
  cursor: pointer;
}
.stand.mine {
  background: color-mix(in srgb, var(--c-100) 70%, var(--surface));
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.figure {
  display: block;
  transition: transform var(--dur-base) var(--ease-out);
}
button.stand:hover .figure {
  transform: translateY(-1px);
}
.bust {
  display: block;
  width: 88px;
  height: 80px;
  filter: var(--sticker-lg);
}
.no {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font: 800 var(--fs-number)/1 var(--font-latin);
  color: var(--ink-3);
}
.no.gold {
  color: color-mix(in oklab, var(--gold) 70%, var(--ink));
}
.no.gold svg {
  color: var(--gold);
}
.no.rose {
  color: var(--coral-ink);
}
.stand .at {
  font: 700 var(--fs-caption)/1 var(--font-latin);
  color: var(--ink-3);
}

/* The finishers after them: two columns of small rows. */
.following {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px 12px;
  margin: 0;
  padding: 10px 0 0;
  list-style: none;
  border-top: 1px solid var(--c-100);
}
.line {
  width: 100%;
  display: grid;
  grid-template-columns: 26px 24px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 4px 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: var(--radius-s);
  background: none;
  font: inherit;
  color: var(--ink);
  text-align: left;
}
button.line {
  cursor: pointer;
  transition: background var(--dur-fast);
}
button.line:hover {
  background: color-mix(in srgb, var(--c-100) 45%, var(--surface));
  --paper: 1;
}
.line.mine {
  background: color-mix(in srgb, var(--c-100) 70%, var(--surface));
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.line .rank {
  text-align: center;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink-3);
}
.line .avatar {
  border-radius: 50%;
}
.line .nick {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-body);
  font-weight: 800;
}
.line .at {
  font: 700 var(--fs-label)/1 var(--font-latin);
  color: var(--ink-3);
  white-space: nowrap;
}
.unfold {
  align-self: center;
  gap: 4px;
}
</style>
