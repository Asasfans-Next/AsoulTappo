<script lang="ts">
/** The limited pools whose key visual has developed since the app started: it develops once a pool. */
const developed = new Set<string>();
</script>

<script setup lang="ts">
// The stage of a limited pool, laid out as the standing pool's (PoolStage.vue): a hero on the left, the pool's name
// and a sheet of paper on the right, with what is left of the pool's time beside the item on show. Where the pool
// raises the limited tier's odds the hero is the standing pool's hand (CardHand.vue) dealing the limited cards, with
// the featured item on show standing at its foot; else it is a pearl card with the featured items piled on it as
// stickers. A pool featuring a skin with an official poster (characters.ts) has no card and no sheet: the poster spreads
// over the left of the panel, from its top edge down under the action bar, and the right is a scrapbook of the skin's
// member (her cards as photos, her emotes as stickers) with the item on show large in front of it and one line of the
// pool under them; the scrapbook fills as the pool comes on screen. Where the poster's title lettering reads the pool's
// name, that title lies on the poster's lower left in place of the name. Where the skin also has a clip of its PV, the
// clip plays there first each time the pool comes on screen, and the poster and its title come in as it ends. A featured
// skin sits at its desk as on the desktop; a two-form skin types for a moment and changes into its second form, as it
// does for the player. A pool featuring a skin whose series has a landscape key visual (characters.ts) lays it over the
// whole panel instead, under the sidebar and the paper, with the series' title cut from it in place of the name and the
// item on show standing at its foot; a skin of such a series tears into its other form (PetView.vue). The first time the
// pool is seen after the app starts it opens on the picture as the photocards' page does: the picture develops out of
// the paper over the whole panel with its own light leaking over it and its title large at its foot, then the page
// comes back and the title goes up to its place; then it drifts and its stars twinkle. A series with a whole stage
// video (Aulos') lays its pool on the night the stage is shot on: each time the pool comes on screen the video is up
// over the whole panel at once as a film, then it pushes into the left of the stage and plays on there, the standee of
// the skin on show on the right (StageFilm.vue). A title drawn for a digital jitter jolts with one now and then
// (titleJitter.ts). The
// sheet lists what the pool holds: its featured items as standees (the one on show times its own turn), then the 衣橱
// series as a row (CollectionRows.vue); under the sheet the 衣橱 cards pass by. A pool with more featured items than a
// row of standees takes keeps a lineup under the hero.
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { inShownPage, usePageActive } from "../composables/usePageActive";
import { assetUrl } from "../asset";
import { formReach, getCharacter, headAnchor, PET_BASE } from "../characters";
import { cardLabel } from "../cards";
import { characterColor, emoteCover, getCard, manifest, memberOf, RARITY_ORDER, skinSeries } from "../manifest";
import { collectible, RARITY_LABEL, type Item } from "../items";
import type { Rarity } from "../manifest";
import { bannerBaseRates, featuredItems } from "../resonance";
import { collection } from "../stores/player";
import type { Banner } from "../stores/economy";
import { settings } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import { ground, stageCue } from "../stores/ui";
import { poolLook } from "../stores/uiTheme";
import { spotlightShown } from "../stores/spotlight";
import { noticeBoardShown, updateDialogOpen } from "../stores/update";
import { panelQueue } from "../stores/guide";
import { arrowSelect } from "../ui/focus";
import Icon from "../ui/Icon.vue";
import PetView from "../pet/PetView.vue";
import PetBust from "./PetBust.vue";
import SkinPortrait from "./SkinPortrait.vue";
import CardHand from "./CardHand.vue";
import CollectionRows from "./CollectionRows.vue";
import Standee from "./Standee.vue";
import StageFilm from "./StageFilm.vue";
import CircusLayers from "./CircusLayers.vue";
import { holdStageSource, useVideoSource } from "../videoSource";
import { vReleaseVideo } from "../ui/releaseVideo";
import { playCardVideo, vCardSound } from "../audio/cardSound";
import type { Plate } from "../pet/plates";
import { JITTER_MS, JITTER_SLICES, jitterKeyframes } from "./titleJitter";

const props = defineProps<{
  banner: Banner;
  busy: boolean;
  paused?: boolean;
  /** What is left of the pool's time, as the pool keys had it. */
  left?: string;
}>();
const emit = defineEmits<{ inspect: [item: Item]; plate: [plate: Plate] }>();

/** A skin types this long in its first form, then shows its second for the rest of its turn. */
const TYPE_MS = 1900;
const KEY_MS = 120;
const PILE = 3;
/** A row of standees takes this many featured items; more get a lineup under the hero. */
const STANDS = 5;
const LEAN_DEG = 8;

const items = computed(() => featuredItems(props.banner));
const at = ref(0);
watch(() => props.banner.id, () => (at.value = 0));
const active = computed(() => items.value[at.value % Math.max(1, items.value.length)]);
const owns = (item: Item) => (collection.owned[item.id] ?? 0) > 0;
const got = computed(() => items.value.filter(owns).length);

/** The featured skin whose official poster spreads over the left of the stage in place of the wash: the first with one.
 *  Its clips go with the poster, whichever item is on show. */
const showSkin = computed(() => {
  for (const item of items.value) {
    const c = item.kind === "character" ? getCharacter(item.ref) : undefined;
    if (c?.poster) return c;
  }
  return undefined;
});
const posterArt = computed(() => (showcased.value ? showSkin.value?.poster ?? "" : ""));
/** The clip of the PV of the skin on show, where it has one: it plays where the poster spreads, before the poster. */
const pvArt = computed(() => showSkin.value?.pv ?? "");
/** A whole stage video of the series: the film as the pool opens, then the stage where the poster spreads. */
const stageClip = computed(() => showSkin.value?.stage);
/** A series with a stage video lays its pool on the night the stage is shot on, from edge to edge of the panel: the
 *  pool keys and the window's keys stand on it, and what lies on the right is set light. In a column (a narrow panel)
 *  the poster stays in the stage over the paper. */
const night = computed(() => staged.value && !stacked.value);
/** The pool of a series with a stage video, in whatever layout: Aulos'. */
const staged = computed(() => showcased.value && !!stageClip.value);
/** The full-length picture of the skin on show, where it has one, and its member's colour. It stands between the clip
 *  and the scrapbook, so not in a column. */
const standee = computed(() => {
  const item = stacked.value ? undefined : front.value?.item;
  const src = item?.kind === "character" ? getCharacter(item.ref)?.standee : undefined;
  return src ? { src, color: characterColor(memberOf(item!.ref)) } : null;
});
/** The title cut out of a featured skin's poster, where its lettering reads the pool's name: it lies on the spread
 *  poster for the name. Its pale lines are drawn for the poster, so it never stands on the paper. */
const titleCut = computed(() => {
  if (!showcased.value && !wideTitle.value) return undefined;
  for (const item of items.value) {
    const title = item.kind === "character" ? getCharacter(item.ref)?.posterTitle : undefined;
    if (title?.text === props.banner.name) return title;
  }
  return undefined;
});
const titleArt = computed(() => titleCut.value?.src ?? "");
/** The flames off a title drawn burning, played under it. */
const titleFlame = computed(() => titleCut.value?.flame ?? "");
/** The title as its series' PV animates it, where it has that, on the key visual's stage instead of the still cut: its
 *  canvas runs past the lettering's box (characters.ts `posterTitle.motion`). While the stage holds still, its quiet
 *  frame. */
const titleMotion = computed(() => (wideTitle.value ? titleCut.value?.motion : undefined));
const titleMotionStyle = computed(() => {
  const b = titleMotion.value?.box;
  return b ? { left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${b[2] * 100}%`, height: `${b[3] * 100}%` } : undefined;
});
/** The featured skin keeping its series' landscape key visual, where one has it. */
const wideSkin = computed(() => {
  for (const item of items.value) {
    const c = item.kind === "character" ? getCharacter(item.ref) : undefined;
    if (c?.posterWide) return c;
  }
  return undefined;
});
/** The landscape key visual of a featured skin's series, where one has it: it lies over the whole panel. */
const wideArt = computed(() => wideSkin.value?.posterWide ?? "");
/** How it lies there, where it is not 锚定黎明's. */
const wideLayout = computed(() => wideSkin.value?.wideLayout);
/** The series' PV, played where the cut lies as the pool opens. */
const wideFilmArt = computed(() => wideSkin.value?.wideFilm ?? "");
const wide = computed(() => !!wideArt.value);
/** The cut of it that fills the whole panel while the pool opens on it, from the same skin. */
const wholeArt = computed(() => {
  for (const item of items.value) {
    const c = item.kind === "character" ? getCharacter(item.ref) : undefined;
    if (c?.posterWide) return c.posterWhole ?? "";
  }
  return "";
});
/** The stage is a column (a narrow panel): the name and the pool keys lie on the paper below the key visual. */
const stacked = ref(false);
/** The title cut from the key visual stands for the name where the name lies on it. */
const wideTitle = computed(() => wide.value && !stacked.value);
/** What the pool keys stand on. */
const keysGround = computed<"paper" | "poster" | "night">(() => (night.value ? "night" : wideTitle.value ? "poster" : "paper"));
/** The key visual's night and mist, for the pool keys on it (`.on-poster`): 锚定黎明's, or the circus' red velvet and
 *  warm light (好戏开场). */
const DAWN_TINT = { "--poster-dark": "rgb(16 16 42)", "--poster-mist": "rgb(192 178 242)" };
const CIRCUS_TINT = { "--poster-dark": "rgb(46 9 14)", "--poster-mist": "rgb(255 214 170)" };
const WIDE_TINT = computed(() => (wideLayout.value?.look === "circus" ? CIRCUS_TINT : DAWN_TINT));
/** A stage's night and the light of its title's fire, for the pool keys on it: Aulos'. */
const NIGHT_TINT = { "--poster-dark": "rgb(10 10 11)", "--poster-mist": "rgb(255 150 70)" };
const washArt = computed(() => {
  const item = active.value;
  if (!item) return "";
  return item.kind === "character" ? getCharacter(item.ref)?.bgSmall ?? "" : assetUrl(item.art);
});

interface Figure { item: Item; step: number; skin: boolean; twoForm: boolean; art: string }
const figure = (item: Item, step: number): Figure => {
  const skin = item.kind === "character";
  const card = skin ? undefined : getCard(item.ref);
  return { item, step, skin, twoForm: skin && !!getCharacter(item.ref)?.form, art: card ? assetUrl(card.full) : "" };
};
/** The limited tier's cards (the 衣橱 cards), where this pool raises their odds. */
const LIMITED = collectible.filter((item) => item.rarity === "limited" && item.kind === "card");
const raised = computed(() => !!props.banner.rates?.limited && bannerBaseRates(props.banner).limited > 0);
/** A pool featuring a skin with an official poster spreads the poster over the left in place of the pearl card: the
 *  item on show sits on the paper instead, large. */
const showcased = computed(() => !wide.value && !raised.value && !!showSkin.value);
/** A showcased pool of one item: the paper's middle shows it, so no standee repeats it under the count. */
const soleShow = computed(() => showcased.value && items.value.length === 1);

// A showcased pool has a scrapbook on the right in place of the sheet: the cards of the members of its featured skins
// as photos, their emotes as stickers between them, around and behind the item on show, each member's in turn. They
// are what they have been, not what the pool gives: they cannot be picked.
/** Where the photos and stickers lie, in parts of the scrapbook (x, y of the top left corner, in %) and their turn. */
interface Slot { x: number; y: number; r: number }
/** Two rows of three photos, the lower one behind the item on show; the stickers on their corners and in their gaps. */
const PHOTO_SLOTS: Slot[] = [
  { x: 5, y: 6, r: -7 }, { x: 38, y: 3, r: 4 }, { x: 70, y: 7, r: 8 },
  { x: 14, y: 35, r: 5 }, { x: 46, y: 33, r: -4 }, { x: 74, y: 37, r: -8 },
];
const STICKER_SLOTS: Slot[] = [
  { x: 27, y: 28, r: -12 }, { x: 62, y: 1, r: 9 }, { x: 20, y: 0, r: -8 },
  { x: 63, y: 29, r: 8 }, { x: 29, y: 58, r: -4 }, { x: 85, y: 73, r: 12 },
];
/** Up to `n` of the lists' items, one of each list in turn, none twice. */
function inTurn<T>(lists: T[][], n: number): T[] {
  const out: T[] = [];
  const seen = new Set<T>();
  for (let i = 0; out.length < n && lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const x = l[i];
      if (x !== undefined && !seen.has(x) && out.length < n) {
        seen.add(x);
        out.push(x);
      }
    }
  }
  return out;
}
/** The photos and stickers come in this far apart after the PV; then one catches the light every GLINT_S seconds. */
const MEMORY_STEP_MS = 110;
const GLINT_S = 3.2;
const memories = computed(() => {
  // A series on its stage's night has no scrapbook: the standee stands there.
  if (!showcased.value || stageClip.value) return [];
  const members = [...new Set(items.value.filter((i) => i.kind === "character").map((i) => memberOf(i.ref)))];
  // Each member's own cards first, the rarer first; a card of several of them is taken once.
  const cardsOf = (member: string) => manifest.cards.filter((c) => c.characters.includes(member))
    .sort((a, b) => a.characters.length - b.characters.length || RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity));
  const photos = inTurn(members.map(cardsOf), PHOTO_SLOTS.length)
    .map((c, i) => ({ kind: "photo", src: assetUrl(c.thumb), slot: PHOTO_SLOTS[i]! }));
  const emotesOf = (member: string) => manifest.emoteSets.filter((s) => s.character === member && !s.source).flatMap((s) => s.emotes);
  const stickers = inTurn(members.map(emotesOf), STICKER_SLOTS.length)
    .map((e, i) => ({ kind: "sticker", src: assetUrl(emoteCover(e.key)), slot: STICKER_SLOTS[i]! }));
  // They come in a photo and a sticker in turn; the stickers lie over the photos.
  const turn = (kind: string, i: number) => (kind === "photo" ? 2 * i : i < photos.length ? 2 * i + 1 : photos.length + i);
  const all = [...photos, ...stickers];
  // Over a round the light goes from one to another out of the order they came in.
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const hop = [7, 5, 3].find((k) => gcd(k, all.length) === 1) ?? 1;
  return all.map((m, n) => {
    const at = turn(m.kind, m.kind === "photo" ? n : n - photos.length);
    return {
      ...m,
      style: {
        left: `${m.slot.x}%`, top: `${m.slot.y}%`, "--rot": `${m.slot.r}deg`, "--at": `${at * MEMORY_STEP_MS}ms`,
        "--glint": `${((at * hop) % all.length) * GLINT_S}s`, "--round": `${all.length * GLINT_S}s`,
      },
    };
  });
});
/** The limited cards a member at a time, so neighbours differ: the hand deals them in this order. */
const DEALT = (() => {
  const by = new Map<string, Item[]>();
  for (const item of LIMITED) {
    const member = item.characters[0] ?? "";
    by.set(member, [...(by.get(member) ?? []), item]);
  }
  const rows = [...by.values()];
  const dealt: Item[] = [];
  for (let i = 0; rows.some((row) => row[i]); i++) for (const row of rows) if (row[i]) dealt.push(row[i]!);
  return dealt;
})();
/** The same cards passing under the sheet. */
const strip = computed(() =>
  (raised.value ? DEALT : []).map((item) => ({ item, art: assetUrl(getCard(item.ref)?.thumb ?? item.art) })));
/** Keyboard focus in the strip stops it and lets it scroll, so the focused card is in view. */
const stripKeyed = ref(false);
function onStripKey(e: KeyboardEvent) {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  const root = e.currentTarget as HTMLElement | null;
  if (!step || !root) return;
  const cards = [...root.querySelectorAll<HTMLButtonElement>(".strip-group:first-child button:not(:disabled)")];
  const cur = cards.indexOf(document.activeElement as HTMLButtonElement);
  if (cur < 0) return;
  e.preventDefault();
  cards[(cur + step + cards.length) % cards.length]?.focus();
}
/** The pile: the item on show and, on the pearl card, the next ones behind it. */
const pile = computed(() => {
  const n = items.value.length;
  const shown = raised.value ? Math.min(1, n) : Math.min(PILE, n);
  return Array.from({ length: shown }, (_, step) => figure(items.value[(at.value + step) % n]!, step));
});
/** What the pool's featured items are called: skins when they all are. */
const featuredWord = computed(() => (items.value.every((i) => i.kind === "character") ? "本期皮肤" : "本期限定"));
/** With too many featured items for a row of standees, a lineup under the hero picks among them. */
const lined = computed(() => items.value.length > STANDS);
const odds = (r: Rarity) => (props.banner.rates?.[r] ? `${RARITY_LABEL[r]} ${props.banner.rates[r]}%` : "");
/** The odds beside the featured items: their own tier's rate here, or the tiers of theirs this pool rates. */
const featuredOdds = computed(() => {
  if (props.banner.rate) return `UP ${props.banner.rate}%`;
  const tiers = [...new Set(items.value.flatMap((i) => i.rarity ?? []))];
  return tiers.map(odds).filter(Boolean).join(" · ");
});
const front = computed(() => pile.value[0]);
const petReach = computed(() => {
  const extra = Math.max(0, ...items.value.map((item) => item.kind === "character" ? formReach(item.ref) : 0));
  return 1 + extra / PET_BASE.width;
});
/** The two pictures of the skin on show, for its form keys. */
const forms = computed(() => {
  const c = front.value?.twoForm ? getCharacter(front.value.item.ref) : undefined;
  return c?.form ? [c.bgSmall, c.form.bgSmall] : null;
});

/** The skin on show peeks over the top of the sheet, in the form the hero shows; a long pool name leaves it no room,
 *  and a showcased pool has it large on the sheet already. */
const PEEK_NAME = 5;
const peek = computed(() => {
  const item = active.value;
  const c = item?.kind === "character" ? getCharacter(item.ref) : undefined;
  if (!c || showcased.value || wide.value || props.banner.name.length > PEEK_NAME) return null;
  const second = formShown.value && !!c.form;
  return { key: `${item!.id}${second ? "+" : ""}`, src: second ? c.form!.bg : c.bg };
});

const feature = computed(() => {
  const item = active.value;
  if (!item) return null;
  if (item.kind === "character") {
    const member = memberOf(item.ref);
    return { title: item.name, who: member, color: characterColor(member), series: skinSeries(item.ref), kind: "皮肤", owned: owns(item) };
  }
  const card = getCard(item.ref);
  const label = card ? cardLabel(card) : { title: item.name, who: item.characters.join(" ") };
  return { title: label.title, who: label.who, color: characterColor(item.characters[0] ?? ""), series: item.group, kind: "卡牌", owned: owns(item) };
});

const pageActive = usePageActive();
const pointing = ref(false);
watch(() => props.busy, () => (pointing.value = false));
// A detail sheet hands focus back to the card that opened it: that is not the keyboard walking the strip.
watch(() => props.paused, (paused) => { if (!paused) stripKeyed.value = false; }, { flush: "post" });
const playing = computed(() => pageActive.value && !reducedMotion.value && !props.busy && !props.paused);
/** The stage plays on through a draw, whose reveal is laid over it in its night (RevealScene.vue). */
const stagePlaying = computed(() => pageActive.value && !reducedMotion.value && !props.paused);

// The PV plays each time the pool comes on screen, once; the featured items wait for it before taking turns (`.pv`
// stops their ticks). Anything that stops the stage (a draw, a detail sheet, the page or window going away) ends it,
// and so does a clip that fails or has not started after PV_STALL_MS: the poster comes in instead. It plays with its
// sound as the cards' videos do (audio/cardSound.ts): the page or window going away silences it.
const PV_STALL_MS = 4000;
const pvOn = ref(false);
const pvSrc = useVideoSource(() => pvOn.value ? pvArt.value : "");
/** Each start mounts a fresh player, so the clip plays from its first frame. */
const pvRun = ref(0);
let pvStall = 0;
/** The browser pauses a clip taken off the page, as the poster spread is when it goes onto the ground (`grounded`) or
 *  back: one that should play plays on from where it was. */
function playOn(e: Event, should: boolean) {
  const video = e.target as HTMLVideoElement;
  if (should && !video.ended) playCardVideo(video);
}

// A series' stage video (characters.ts `stage`) is its pool's film each time the pool comes on screen, in place of the
// PV: the page is out of the way at once (ground.film) and the film is up over the whole panel with its sound, the
// picture breaking up as it comes. It ends on its own FILM_END_S into the clip. The first time (settings.openingsSeen)
// it plays to there and is seen from then; later a press or a key may cut it short at once. Cut short or played
// through, it pushes into the stage and the page comes back around it, and it plays on there; anything that stops the
// stage takes the film away at once.
// Muted (settings.stageMuted, the action bar's key) it plays silent, and the pool opens on the stage with no film.
const FILM_END_S = 13;
/** On the stage the window follows the members along the series' camera (stage.json); off, it stays in the clip's
 *  middle. */
const FOLLOW_MEMBERS = false;
/** The film is up over the whole panel. */
const filming = ref(false);
/** The film is pushing into the stage. */
const landing = ref(false);
/** This film may be cut short. */
const skip = ref(false);
/** This film comes up out of the takeover's dark (SignalSpotlight.vue): the intruder's warning goes first. */
const warn = ref(false);
/** The stage video would not play: the poster stays. */
const stageBroken = ref(false);
/** The stage video plays: on the stage night, laid on the ground. */
const stageOn = computed(() => !!stageClip.value && night.value && !!grounded.value && !stageBroken.value);
/** How long the panel jolts as the film lands. */
const QUAKE_MS = 420;
let quakeTimer = 0;
function quake() {
  if (reducedMotion.value) return;
  window.clearTimeout(quakeTimer);
  ground.quake = "";
  void nextTick(() => {
    ground.quake = "small";
    quakeTimer = window.setTimeout(() => (ground.quake = ""), QUAKE_MS);
  });
}
/** A dialog over the whole panel hides the stage: an update, the notice board, the new skins' spotlight, the update
 *  reward, the first month's gift. Neither opening starts under one, and one coming up takes it away. */
const panelCovered = computed(() => updateDialogOpen.value || noticeBoardShown.value || spotlightShown.value
  || panelQueue.reward || panelQueue.firstMonth);
function openingStart(): boolean {
  const skin = showSkin.value?.name;
  if (!staged.value || stacked.value || stageBroken.value || settings.stageMuted || !skin || panelCovered.value) return false;
  skip.value = settings.openingsSeen.includes(skin);
  warn.value = ground.cut === "black";
  filming.value = true;
  return true;
}
/** The film has played to its end: it has been seen. */
function filmSeen() {
  const skin = showSkin.value?.name;
  if (skin && !settings.openingsSeen.includes(skin)) settings.openingsSeen = [...settings.openingsSeen, skin];
}
function filmLand() {
  filming.value = false;
  landing.value = true;
}
function filmLanded() {
  landing.value = false;
  if (playing.value) quake();
}
function stageFailed() {
  stageBroken.value = true;
  openingEnd();
}
/** The film taken away at once. */
function openingEnd() {
  filming.value = false;
  landing.value = false;
}
onBeforeUnmount(() => {
  // The film's hold on the panel goes first: the watches that follow `filming` into ground stop with the stage, and the
  // next page would open with no body and no sidebar.
  if (filming.value) {
    ground.film = false;
    ground.whole = ground.opening = false;
  }
  openingEnd();
  window.clearTimeout(quakeTimer);
  ground.quake = "";
});

function pvEnd() {
  clearTimeout(pvStall);
  pvStall = 0;
  pvOn.value = false;
}
function pvStart() {
  pvEnd();
  if (!showcased.value || !playing.value) return;
  if (openingStart() || !pvArt.value) return;
  pvRun.value += 1;
  pvOn.value = true;
  pvStall = window.setTimeout(pvEnd, PV_STALL_MS);
}
function pvPlaying() {
  clearTimeout(pvStall);
  pvStall = 0;
}
watch(pageActive, (on) => { if (on) pvStart(); }, { immediate: true });
// Asked to play its film again on screen (the panel coming back from dark into it).
watch(stageCue, () => { if (pageActive.value && staged.value) pvStart(); });
watch(playing, (on) => {
  if (on) return;
  openingEnd();
  pvEnd();
});
watch(panelCovered, (covered) => { if (covered) openingEnd(); });
watch(pvArt, () => { if (pvOn.value) pvEnd(); });

const hold = computed(() => !playing.value || pointing.value);
// The strip stops where nobody sees it pass: under a detail sheet, the odds or a reveal, and on a page not shown.
const stripCovered = computed(() => !pageActive.value || props.busy || !!props.paused);

// The pearl plate leans toward the pointer, up to LEAN_DEG, and its frame metal and glare follow.
const heroEl = ref<HTMLElement>();
let leanBox: DOMRect | null = null;
let leanFrame = 0;
let leanAt = { x: 0, y: 0 };
function writeLean(x: number, y: number) {
  const el = heroEl.value;
  if (!el) return;
  el.style.setProperty("--lx", x.toFixed(3));
  el.style.setProperty("--ly", y.toFixed(3));
  el.style.setProperty("--frame-x", (0.3 + x * 0.25).toFixed(3));
  el.style.setProperty("--frame-y", (0.2 + y * 0.25).toFixed(3));
}
function leanStart(e: PointerEvent) {
  pointing.value = true;
  leanBox = (e.currentTarget as HTMLElement).getBoundingClientRect();
}
function leanMove(e: PointerEvent) {
  if (!leanBox || !playing.value) return;
  const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));
  leanAt = {
    x: clampUnit(((e.clientX - leanBox.left) / leanBox.width) * 2 - 1),
    y: clampUnit(((e.clientY - leanBox.top) / leanBox.height) * 2 - 1),
  };
  if (!leanFrame) leanFrame = requestAnimationFrame(() => {
    leanFrame = 0;
    writeLean(leanAt.x, leanAt.y);
  });
}
function leanEnd() {
  leanBox = null;
  cancelAnimationFrame(leanFrame);
  leanFrame = 0;
  writeLean(0, 0);
}
watch(playing, (on) => { if (!on) writeLean(0, 0); });

// The front skin's turn: it types in its first form, then changes. A form key pins one of the two while the pointer
// stays on the stage.
const typed = ref(false);
const pinned = ref<boolean | null>(null);
const keyDown = ref(false);
const formPulse = ref(0);
let typeTimer = 0;
let keyTimer = 0;
function stopTurn() {
  window.clearTimeout(typeTimer);
  window.clearInterval(keyTimer);
  typeTimer = keyTimer = 0;
  keyDown.value = false;
}
function startTurn() {
  stopTurn();
  typed.value = false;
  if (!front.value?.twoForm || !playing.value) return;
  keyTimer = window.setInterval(() => (keyDown.value = !keyDown.value), KEY_MS);
  typeTimer = window.setTimeout(() => (typed.value = true), TYPE_MS);
}
watch([() => front.value?.item.id, playing], startTurn, { immediate: true });
const formShown = computed(() => pinned.value ?? typed.value);
/** The skin on show tears into its other form by itself (PetView.vue): no ring goes out behind it. */
const tears = computed(() => !!front.value?.skin && !!getCharacter(front.value.item.ref)?.form?.glitch);
watch(formShown, (on, was) => {
  if (on && was === false && !reducedMotion.value && !tears.value) formPulse.value += 1;
});
function pin(form: boolean) {
  pinned.value = form;
}
function unpoint() {
  pointing.value = false;
  pinned.value = null;
  leanEnd();
}
function go(step: number) {
  const n = items.value.length;
  if (!step || props.busy || n < 2) return;
  pinned.value = null;
  at.value = (at.value + step + n) % n;
}
function onFeaturedKey(e: KeyboardEvent) {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  const root = e.currentTarget as HTMLElement | null;
  if (!step || !root) return;
  const buttons = [...root.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const cur = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (cur < 0) return;
  e.preventDefault();
  const next = (cur + step + buttons.length) % buttons.length;
  buttons[next]?.focus();
  go(next - at.value);
}

// Where the stage lies in a row, the spread poster lies on the page's ground (MainPanel.vue), under the sidebar's seam
// and the window keys: it reaches up to the panel's top edge, which the page does not. Narrow, it stays in the stage.
/** How far the spread poster reaches past the hand: on its right, under the paper's edge, and below the stage, under
 *  the action bar. */
const SPREAD = { right: 140, foot: 10 };
const stageEl = ref<HTMLElement>();
const handEl = ref<HTMLElement>();
/** The page is the one shown: under another page the ground is bare (KeepAlive leaves what is teleported there). */
const there = ref(inShownPage());
onActivated(() => { there.value = true; });
onDeactivated(() => { there.value = false; });
interface Box { left: number; top: number; width: number; height: number; groundW: number; groundH: number }
/** The spread poster's box on the ground, from the panel's top edge; none while it stays in the stage. */
const grounded = ref<Box | null>(null);
/** The page's scroller: a scrolled page takes the poster up with it. */
let scroller: HTMLElement | null = null;
function placeGround() {
  const stage = stageEl.value, hand = handEl.value;
  if (stage) stacked.value = getComputedStyle(stage).flexDirection !== "row";
  const ground = stage?.closest(".main")?.querySelector<HTMLElement>(".page-ground");
  if (!showcased.value || !stage || !hand || !ground || getComputedStyle(stage).flexDirection !== "row") {
    grounded.value = null;
    // The film needs the ground: in a column the pool shows its poster.
    if (filming.value) openingEnd();
    return;
  }
  const g = ground.getBoundingClientRect(), s = stage.getBoundingClientRect(), h = hand.getBoundingClientRect();
  const up = scroller?.scrollTop ?? 0;
  const box: Box = {
    left: Math.round(s.left - g.left),
    top: -Math.round(up),
    width: Math.round(h.right + SPREAD.right - s.left),
    height: Math.round(s.bottom + SPREAD.foot - g.top + up),
    groundW: Math.round(g.width),
    groundH: Math.round(g.height + up),
  };
  const was = grounded.value;
  if (!was || (Object.keys(box) as (keyof Box)[]).some((k) => was[k] !== box[k])) {
    grounded.value = box;
  }
}
/** How far across the panel the stage video reaches, under the sidebar on its left and fading out toward the standee. */
const STAGE_REACH = 0.9;
/** Where the stage video lies on the stage (from the panel's left edge, as tall as the stage) and the whole ground,
 *  both from the spread's top left. */
const filmBoxes = computed(() => {
  const b = grounded.value;
  if (!b) return null;
  const whole = { x: -b.left, y: -b.top, w: b.groundW, h: b.groundH + b.top };
  // Under a draw's reveal it spreads over the whole panel, fading only at its right and bottom edges.
  return { art: ground.drawNight ? whole : { x: -b.left, y: 0, w: Math.round(b.groundW * STAGE_REACH), h: b.height }, ground: whole };
});
const groundBox = computed(() => {
  const b = grounded.value;
  return b ? {
    left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`,
    "--ground-left": `${-b.left}px`, "--ground-w": `${b.groundW}px`, "--ground-h": `${b.groundH}px`,
  } : undefined;
});

// The numbers below were set for 锚定黎明's 8K key visual, laid away until that series comes (docs/assets/dawn-poster);
// no series has a key visual now, and the Aulos poster will set its own.
// A series' key visual lies on the page's ground over the whole panel, the sidebar over its left: at least WIDE.tall of
// the panel high and wide enough to reach its right side, with its first member's face (WIDE.first of its width) clear
// of the sidebar by WIDE.clear. 锚定黎明's 贝拉 then stands at the sidebar, 嘉然 in the room left of the paper and 乃琳
// above the paper. WIDE.ratio is the picture down to just above its title lettering; it is let down until that reaches the
// middle of the item on show, by at most WIDE.deep of its height, and its night goes on above it (.wide-sky). The file
// goes on below (WIDE.pic, build_poster.py) and fades into the paper just above 锚定黎明's desk, WIDE.foot of the way down
// the item on show.
const DAWN_WIDE = { ratio: 2000 / 789, pic: 2000 / 911, first: 0.235, clear: 120, tall: 0.6, deep: 0.3, foot: 0.82 };
/** Another series' numbers where its posterWide.json gives them (characters.ts WideLayout). */
const wideFit = computed(() => ({ ...DAWN_WIDE, ...wideLayout.value?.wide }));
/** Seen by itself it fills the panel edge to edge with its cut posterWhole.webp, which lies on it in parts of its width
 *  (both are the 8K poster from its top to the same depth: docs/assets/dawn-poster/build_whole.py), and `top` of its
 *  height down from the picture's top (好戏开场's PV and cut lose the strip the official watermark is in); a panel wider
 *  than the cut loses WHOLE_CUT.above of what is cut off from its top, the rest from its foot. 锚定黎明's. */
const DAWN_WHOLE_CUT = { left: 1114 / 7680, width: 4800 / 7680, top: 0, ratio: 2400 / 1515, above: 0.25, fit: "cover" as "cover" | "contain" };
const wholeCut = computed(() => ({ ...DAWN_WHOLE_CUT, ...wideLayout.value?.whole }));
/** Where the cut lies on the panel `g`: covering it, or with `fit` "contain" all of it on it (a PV's whole picture), the
 *  panel's ground in the bars. */
function cutOn(g: { width: number; height: number }, c: typeof DAWN_WHOLE_CUT) {
  const cw = c.fit === "contain" ? Math.min(g.width, g.height * c.ratio) : Math.max(g.width, g.height * c.ratio), ch = cw / c.ratio;
  return { cw, ch, cx: (g.width - cw) / 2, cy: (g.height - ch) * c.above };
}
const wholeBox = computed(() => {
  const c = wholeCut.value;
  return { left: `${c.left * 100}%`, top: `${c.top * 100}%`, width: `${c.width * 100}%`, aspectRatio: String(c.ratio) };
});
const infoEl = ref<HTMLElement>();
/** Where it lies on the page (`d` below the page's top), how high down to its lettering (`h`), where it has faded out
 *  (`f`, from its top), where the sidebar ends (`s`), how wide the title may be (`r`), and how it is moved and scaled from
 *  there to lie over the whole panel. */
const wideAt = ref<{
  x: number; y: number; d: number; f: number; h: number; w: number; s: number; r: number; wx: number; wy: number; wk: number;
} | null>(null);
function placeWide() {
  const stage = stageEl.value, info = infoEl.value;
  const floor = stage?.closest(".main")?.querySelector<HTMLElement>(".page-ground");
  if (!wide.value || !stage || !info || !floor) {
    wideAt.value = null;
    return;
  }
  const g = floor.getBoundingClientRect();
  if (!g.width || !g.height) return;
  const WIDE = wideFit.value, WHOLE_CUT = wholeCut.value;
  stacked.value = getComputedStyle(stage).flexDirection !== "row";
  // The sidebar's place on the page, not where it has slid to while the key visual is seen by itself (MainPanel.vue).
  const sideEl = stage.closest(".face")?.querySelector<HTMLElement>(".side");
  const side = sideEl
    ? sideEl.getBoundingClientRect().right - new DOMMatrixReadOnly(getComputedStyle(sideEl).transform).m41
    : stage.getBoundingClientRect().left;
  const face = side - g.left + WIDE.clear;
  // Tall enough, out to the panel's right edge, and back to the sidebar however narrow the panel is.
  const w = Math.round(Math.max(g.height * WIDE.tall * WIDE.ratio, (g.width - face) / (1 - WIDE.first), WIDE.clear / WIDE.first));
  const up = Math.round(scroller?.scrollTop ?? 0), h = w / WIDE.ratio, hero = plateEl.value;
  // By layout: the stage comes in from a little below (ResonancePage.vue), and the opening moves the item on show out of
  // the way meanwhile.
  const inStage = hero && !stacked.value ? layoutTop(hero, stage) : null;
  const stageTop = stage.getBoundingClientRect().top - new DOMMatrixReadOnly(getComputedStyle(stage).transform).m42;
  const at0 = inStage === null ? null : stageTop - g.top + up + inStage;
  const d = at0 === null ? 0 : Math.round(Math.min(h * WIDE.deep, Math.max(0, at0 + hero!.offsetHeight / 2 - h)));
  // Where it has faded into the paper, from its top.
  const f = at0 === null ? Math.round(h) : Math.round(Math.min(w / WIDE.pic, Math.max(h * 0.8, at0 + hero!.offsetHeight * WIDE.foot - d)));
  const x = Math.round(face - w * WIDE.first), y = d - up;
  // The cut covers the panel, or lies whole on it; the picture goes where the cut lies on it.
  const { cw, cx, cy } = cutOn(g, WHOLE_CUT), pw = cw / WHOLE_CUT.width;
  const s = Math.round(side - g.left), r = Math.round(info.getBoundingClientRect().left - g.left - s - TITLE_AT.clear - TITLE_AT.keys);
  const at = { x, y, d, f, h: Math.round(h), w, s, r, wx: Math.round(cx - WHOLE_CUT.left * pw - x), wy: Math.round(cy - WHOLE_CUT.top * (pw / WIDE.pic) - y), wk: Math.round((pw / w) * 10000) / 10000 };
  const was = wideAt.value;
  if (!was || (Object.keys(at) as (keyof typeof at)[]).some((k) => was[k] !== at[k])) wideAt.value = at;
}
/** How far down `el` lies in `root`, one of its offset parents, without the transforms on the way. */
function layoutTop(el: HTMLElement, root: HTMLElement): number | null {
  let top = 0;
  for (let e: Element | null = el; e !== root; e = (e as HTMLElement).offsetParent) {
    if (!(e instanceof HTMLElement)) return null;
    top += e.offsetTop;
  }
  return top;
}
/** The title's place: in the sky at the panel's top left, clear of the sidebar and the panel's top, and of the pool keys
 *  by TITLE_AT.keys, so the pool keys and the paper leave the picture's right side open. */
const TITLE_AT = { clear: 40, top: 30, keys: 24 };
const titleStyle = computed(() => {
  const a = wideAt.value;
  return {
    ...WIDE_TINT.value,
    "--title-ratio": String(titleCut.value?.ratio ?? 900 / 352),
    ...(a ? { left: `${a.s + TITLE_AT.clear}px`, top: `${a.y - a.d + TITLE_AT.top}px`, maxWidth: `${Math.max(0, a.r)}px` } : {}),
  };
});
const wideStyle = computed(() => {
  const a = wideAt.value;
  if (!a) return undefined;
  // It comes in over its top edge, and fades out over the last part of its height above `f`.
  const fade = { "--fade-in": `${Math.round(a.h * 0.08)}px`, "--fade-solid": `${a.f - Math.round(a.h * 0.36)}px`, "--fade-half": `${a.f - Math.round(a.h * 0.15)}px`, "--fade-end": `${a.f}px` };
  return {
    left: `${a.x}px`, top: `${a.y}px`, width: `${a.w}px`, aspectRatio: String(wideFit.value.pic), "--drop": `${a.d}px`, ...fade,
    "--cut-top": `${wholeCut.value.top * 100}%`, "--sky-art": wideArt.value ? `url("${wideArt.value}")` : "none",
    "--wx": `${a.wx}px`, "--wy": `${a.wy}px`, "--wk": a.wk,
  };
});
const washStyle = computed(() => ({ ...WIDE_TINT.value, left: `${wideAt.value?.s ?? 0}px` }));
/** Stars over the night above the picture's top edge, in parts of .wide-sky. */
const SKY_STARS = [[14, 34, 7, 1.6], [41, 22, 6, 0.3], [58, 48, 8, 2.4], [77, 28, 6, 1.1], [90, 52, 7, 2.9]]
  .map(([x, y, size, at]) => ({ left: `${x}%`, top: `${y}%`, "--star": `${size}px`, "--at": `${at}s` }));
/** The title on the key visual while it is seen by itself, as the photocards' (photo/PhotoStage.vue): how wide, in what
 *  part of the panel at least, how far from its sides, and how far up from its bottom. */
const TITLE = { wide: 580, part: 0.42, clear: 22, below: 44 / 700 };
const titleSlot = ref<HTMLElement>();
/** Where the title goes from its place, and how large, while the key visual is seen by itself. */
const titleAway = ref({ x: 0, y: 0, k: 1 });
function placeTitle() {
  const slot = titleSlot.value, floor = stageEl.value?.closest(".main")?.querySelector<HTMLElement>(".page-ground");
  if (!slot || !floor) return;
  const r = slot.getBoundingClientRect(), g = floor.getBoundingClientRect();
  if (!r.width || !g.width) return;
  const on = titleCut.value?.whole;
  if (on) {
    // Over its own lettering in the cut, where placeWide lays it: the PV ends on that picture.
    const { cw, ch, cx, cy } = cutOn(g, wholeCut.value);
    titleAway.value = { x: g.left + cx + on[0] * cw - r.left, y: g.top + cy + on[1] * ch - r.top, k: (on[2] * cw) / r.width };
    return;
  }
  const w = Math.min(Math.max(TITLE.wide, g.width * TITLE.part), g.width - 2 * TITLE.clear), k = w / r.width;
  titleAway.value = { x: g.left + (g.width - w) / 2 - r.left, y: g.bottom - g.height * TITLE.below - r.height * k - r.top, k };
}
/** Stars of its night sky, in parts of the picture (x, y in %), their size and when they twinkle. */
const STARS = [
  [7, 11, 9, 0], [26, 15, 6, 1.3], [33, 5, 8, 2.6], [46, 9, 6, 0.7], [61, 4, 9, 1.9], [72, 13, 7, 3.1], [87, 8, 8, 2.2], [95, 27, 6, 0.4],
].map(([x, y, size, at]) => ({ left: `${x}%`, top: `${y}%`, "--star": `${size}px`, "--at": `${at}s` }));

// The first time the pool is seen after the app starts it opens on its key visual (see the top): the window's keys
// over it, the rest out of the way. It waits while a dialog or a draw covers the stage; a key or a press anywhere brings
// the page back at once. Cut short by anything else (a dialog coming up, the page hidden or left), it has not been seen,
// and opens again the next time. OPENING: when the title lights up, when the picture has come clear, and when the page
// comes back, from the start.
const OPENING = { title: 1150, clear: 1500, over: 2750 };
const developReady = computed(() => playing.value && !panelCovered.value);
/** The key visual is seen by itself: the pool opens on it. */
const whole = ref(false);
/** It is coming up out of the paper. */
const developing = ref(false);
/** The title, its light off; its light coming on. */
const titleUnlit = ref(false);
const titleLighting = ref(false);
let cues: number[] = [];
const cue = (ms: number, fn: () => void) => { cues.push(window.setTimeout(fn, ms)); };
/** The page is coming back from the key visual seen by itself (the dark around a whole cut clears: `.leaving`). */
const leaving = ref(false);
let leaveTimer = 0;
/** The pool whose opening of this app start is under way, until it is over or the player cuts it short. */
let opening = "";
/** `cut`: something other than the player took the stage away. */
function toPage(cut = false) {
  if (cut && opening) developed.delete(opening);
  opening = "";
  for (const t of cues) window.clearTimeout(t);
  cues = [];
  if (whole.value) {
    leaving.value = true;
    window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => (leaving.value = false), LEAVE_MS);
  }
  window.removeEventListener("keydown", onOpeningKey, true);
  window.removeEventListener("pointerdown", onOpeningPress, true);
  // Taken away, the PV's sound goes with it; the page coming back after it lets that sound play out.
  if (cut || !filmTail.value) filmOff();
  developing.value = titleUnlit.value = titleLighting.value = whole.value = false;
}
function onOpeningKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Shift") return;
  if (wideFilming.value && !filmUnlocked()) {
    // Not to be cut short yet: Escape meant for the film does not close the panel under it.
    if (e.key === "Escape") e.stopImmediatePropagation();
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
  onOpeningPress();
}
function onOpeningPress() {
  if (!wideFilming.value) toPage();
  else if (filmUnlocked()) filmDone();
}

// A series with a PV (characters.ts `wideFilm`) opens on it instead, where the cut lies over the whole panel, with its
// sound: the first time ever (settings.openingsSeen) it may be cut short only from FILM_SKIP_S into it, which counts as
// seeing it, later at once.
// It ends on the cut itself, its lettering drawn in, so the title comes up over that lettering, and the page comes back
// FILM_HOLD_MS later as it does after the picture develops, the picture and the title flying home over TITLE_HOME_MS.
// Its file runs FILM_TAIL_S past that end, the last frame held under its music, which stays up until the title is home
// and then fades out over FILM_FADE_S: from the picture's end the player is hidden and the music plays out under the
// page coming back. Cut short, its sound does the same, faded here. If it does not start playing within FILM_STALL_MS,
// or will not play, the picture is there under it. With motion reduced, or the stage muted (settings.stageMuted, the Aulos
// pool's key), the picture develops instead; hiding the page cuts it short as it does the picture's opening.
const FILM_SKIP_S = 10;
const FILM_HOLD_MS = 300;
const FILM_STALL_MS = 10_000;
/** How long the picture and the title take to fly home from the whole cut to their places (.wide-art, .title-fly). */
const TITLE_HOME_MS = 920;
const FILM_FADE_S = 1.5;
/** 82 frames at 30 fps: the music at full level for FILM_HOLD_MS + TITLE_HOME_MS, then its FILM_FADE_S fade. */
const FILM_TAIL_S = 82 / 30;
/** How long the dark around a whole cut takes to clear as the page comes back. */
const LEAVE_MS = 1200;
/** Before a 好戏开场 PV the panel goes dark, the tent's, until the PV plays; then the PV comes up out of it over `up` ms. */
const CURTAIN = { up: 420 };
/** The dark over the panel: down, lifting, or gone. */
const curtain = ref<"" | "shut" | "open">("");
/** The PV has been let start. */
const filmRolling = ref(false);
/** The PV is up, and where it plays from (videoSource.ts). */
const wideFilming = ref(false);
const wideFilmSrc = ref("");
const filmEl = ref<HTMLVideoElement>();
let releaseFilm: (() => void) | undefined;
let filmStall = 0;
/** The PV's picture is over and its sound plays out, the player hidden (`.tail`). */
const filmTail = ref(false);
/** The moment the picture ends, set close to it; the fade of a sound cut short, and when it starts. */
let filmEndTimer = 0;
let filmFade = 0;
let filmFadeAt = 0;
let filmSkip = false;
/** Counts the PV's runs: what a run asked for that comes after it is over is dropped. */
let filmRun = 0;
/** Keys the player to its run: played again while the last run's sound plays out, the same file gets a new player
 *  rather than the one still playing out (where the shell serves the file itself, the source is the same). */
const filmKey = ref(0);
/** How far the dark around the PV has gone white with its picture (characters.ts WideLayout `flash`): up from the
 *  first time to the second, all white to the third, down by the fourth, read off the player each frame it plays. */
const filmFlash = ref(0);
let flashFrame = 0;
const flashGround = computed(() => {
  const f = filmFlash.value;
  // From the tent's dark to the white the PV's picture decodes to.
  return f > 0 ? `rgb(${20 + 231 * f} ${5 + 248 * f} ${8 + 244 * f})` : undefined;
});
function flashFollow() {
  flashStop();
  const at = wideLayout.value?.flash;
  if (!at) return;
  const [up, full, clear, gone] = at;
  const step = () => {
    const film = filmEl.value;
    if (!film || !wideFilming.value) return flashStop();
    const t = film.currentTime, down = Math.min(1, Math.max(0, (t - clear) / (gone - clear)));
    filmFlash.value = t < up || t >= gone ? 0 : t < full ? (t - up) / (full - up) : t < clear ? 1 : 1 - down * down * (3 - 2 * down);
    flashFrame = requestAnimationFrame(step);
  };
  flashFrame = requestAnimationFrame(step);
}
function flashStop() {
  cancelAnimationFrame(flashFrame);
  flashFrame = 0;
  filmFlash.value = 0;
}
function filmStart(): boolean {
  const src = wideFilmArt.value, skin = wideSkin.value?.name;
  if (!src || !skin || reducedMotion.value || settings.stageMuted) return false;
  if (wideFilming.value) return true;
  if (filmTail.value) filmOff();
  filmKey.value++;
  const run = ++filmRun;
  whole.value = titleUnlit.value = wideFilming.value = true;
  filmSkip = settings.openingsSeen.includes(skin);
  if (wideLayout.value?.look === "circus") curtain.value = "shut";
  filmRolling.value = true;
  const { url: from, release } = holdStageSource(src);
  releaseFilm = release;
  if (typeof from === "string") wideFilmSrc.value = from;
  else void from.then((url) => { if (run === filmRun) wideFilmSrc.value = url; }, () => { if (run === filmRun) filmDone(); });
  filmStall = window.setTimeout(filmDone, FILM_STALL_MS);
  window.addEventListener("keydown", onOpeningKey, true);
  window.addEventListener("pointerdown", onOpeningPress, true);
  return true;
}
/** An event of the player of this run, not of one taken away before it (still loading off the page). */
const ofFilm = (e: Event) => e.target === filmEl.value;
function filmPlaying(e: Event) {
  if (!ofFilm(e)) return;
  window.clearTimeout(filmStall);
  filmStall = 0;
  flashFollow();
  if (curtain.value === "shut") {
    curtain.value = "open";
    cue(CURTAIN.up, () => { if (curtain.value === "open") curtain.value = ""; });
  }
}
function filmTime(e: Event) {
  if (!ofFilm(e)) return;
  filmUnlocked();
  // The time updates come a quarter of a second apart: the picture's end is met on a timer set when it is near.
  const film = e.target as HTMLVideoElement;
  const left = film.duration - FILM_TAIL_S - film.currentTime;
  if (filmEndTimer || !wideFilming.value || !(left < 0.5)) return;
  filmEndTimer = window.setTimeout(() => {
    filmEndTimer = 0;
    if (!wideFilming.value) return;
    wideFilmSeen();
    filmDone(false);
  }, Math.max(0, left) * 1000);
}
/** It may be cut short: seen before, or played FILM_SKIP_S into now (read off the player, not its last time update). */
function filmUnlocked(): boolean {
  if (!filmSkip && (filmEl.value?.currentTime ?? 0) >= FILM_SKIP_S) {
    filmSkip = true;
    wideFilmSeen();
  }
  return filmSkip;
}
/** It has played as far as it must the first time: from now on it may be cut short at once. */
function wideFilmSeen() {
  const skin = wideSkin.value?.name;
  if (skin && !settings.openingsSeen.includes(skin)) settings.openingsSeen = [...settings.openingsSeen, skin];
}
function filmEnded(e: Event) {
  if (!ofFilm(e)) return;
  wideFilmSeen();
  if (filmTail.value) filmOff();
  else filmDone();
}
function filmFailed(e: Event) {
  if (ofFilm(e)) filmDone();
}
/** The PV's picture is over, played through or cut short: the cut under it is the same picture. Its sound plays out:
 *  `fade`, faded here (cut short); otherwise the file's own fade (played through). */
function filmDone(fade = true) {
  if (!wideFilming.value) return;
  opening = "";
  const film = filmEl.value;
  if (film && filmRolling.value && !film.paused && !film.ended) filmPlayOut(film, fade);
  else filmOff();
  titleUnlit.value = false;
  cue(FILM_HOLD_MS, toPage);
}
function filmPlayOut(film: HTMLVideoElement, fade: boolean) {
  wideFilming.value = false;
  filmTail.value = true;
  window.clearTimeout(filmStall);
  // Taken over by the file's own fade, or by this one once the title is home, where the player's volume follows the
  // settings' (cardSound.ts).
  filmStall = window.setTimeout(filmOff, FILM_TAIL_S * 1000 + 600);
  if (!fade) return;
  filmFadeAt = window.setTimeout(() => {
    filmFadeAt = 0;
    const from = film.volume, start = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / (FILM_FADE_S * 1000));
      film.volume = from * 0.5 * (1 + Math.cos(k * Math.PI));
      if (k < 1) filmFade = requestAnimationFrame(step);
      else filmOff();
    };
    filmFade = requestAnimationFrame(step);
  }, FILM_HOLD_MS + TITLE_HOME_MS);
}
function filmOff() {
  filmRun++;
  window.clearTimeout(filmStall);
  filmStall = 0;
  window.clearTimeout(filmEndTimer);
  filmEndTimer = 0;
  window.clearTimeout(filmFadeAt);
  filmFadeAt = 0;
  cancelAnimationFrame(filmFade);
  filmFade = 0;
  flashStop();
  filmTail.value = false;
  releaseFilm?.();
  releaseFilm = undefined;
  wideFilming.value = filmRolling.value = false;
  wideFilmSrc.value = "";
  curtain.value = "";
}
// The stage muted while the PV's sound plays out ends it there.
watch(() => settings.stageMuted, (muted) => { if (muted && filmTail.value) filmOff(); });
/** A press on the stage where nothing else is plays the PV again, out of the dark, once the page is back. */
function onStagePress(e: MouseEvent) {
  if (gone || !wideFilmArt.value || !developReady.value || whole.value || leaving.value) return;
  const t = e.target as Element;
  if (t !== e.currentTarget && !t.classList.contains("feature-hand") && !t.classList.contains("info")) return;
  filmStart();
}
function openStart() {
  if (!wide.value || !developReady.value || developed.has(props.banner.id)) return;
  developed.add(props.banner.id);
  opening = props.banner.id;
  // Cut short a moment ago, the dark it left in may still be clearing.
  window.clearTimeout(leaveTimer);
  leaving.value = false;
  if (filmStart()) return;
  whole.value = developing.value = titleUnlit.value = true;
  cue(OPENING.title, () => {
    titleUnlit.value = false;
    titleLighting.value = true;
  });
  cue(OPENING.clear, () => (developing.value = false));
  cue(OPENING.over, toPage);
  window.addEventListener("keydown", onOpeningKey, true);
  window.addEventListener("pointerdown", onOpeningPress, true);
}
watch([developReady, wide], ([ready, w]) => { if (ready && w) openStart(); else toPage(true); }, { immediate: true });
// The sidebar, the balance and the action bar go out of the way meanwhile (MainPanel.vue, ResonancePage.vue).
watch([whole, filming, there], ([w, f, t]) => { ground.whole = ground.opening = (w || f) && t; }, { immediate: true });
// The film is up at once: the page is gone in the same frame, and comes back as the film pushes into the stage.
watch([filming, there], ([f, t]) => { ground.film = f && t; }, { immediate: true });

// While a member sings alone in the stage video (characters.ts `solos`) her skin is on show: it comes to the front as
// her solo starts, and the turn waits until the solos are over. A skin picked meanwhile stays until the next one.
const clipAt = ref(-1);
const solo = computed(() => (stageOn.value
  ? stageClip.value?.solos.find((s) => clipAt.value >= s.from && clipAt.value < s.to)
  : undefined));
watch(solo, (s) => {
  if (!s || props.busy) return;
  const i = items.value.findIndex((item) => item.kind === "character" && item.ref === s.skin);
  if (i < 0 || i === at.value) return;
  pinned.value = null;
  at.value = i;
});
// On the Aulos pool (the one series with a stage clip) the sidebar takes the stage's night and the series' name.
watch([staged, there], ([n, t]) => { ground.aulos = n && t; }, { immediate: true });
// On the 好戏开场 pool the sidebar is the tent's velvet, and the window wears the circus look (its keys, its draw) whether
// or not the look is unlocked, as long as the pool is shown.
const circusLook = computed(() => wideLayout.value?.look === "circus");
watch([circusLook, there], ([c, t], [wasC]) => {
  ground.circus = c && t;
  // Only the 好戏开场 stage writes the look, so another pool's stage fading in or out beside it leaves it be.
  if (c || wasC) poolLook.value = c && t ? "circus" : null;
}, { immediate: true });
// The window's keys turn light over it, once it has come out of the paper.
watch([wide, night, there, developing], ([w, n, t, d]) => { ground.banner = (w || n) && t && !d; }, { immediate: true });
onBeforeUnmount(() => {
  if (whole.value || filming.value) ground.whole = ground.opening = false;
  if (filming.value) ground.film = false;
  if (staged.value) ground.aulos = false;
  if (circusLook.value) {
    ground.circus = false;
    poolLook.value = null;
  }
  if (wide.value || night.value) ground.banner = false;
});
// The stage leaving fades out a moment under the next one (ResonancePage.vue): a press on it then plays nothing.
let gone = false;
onBeforeUnmount(() => {
  gone = true;
  toPage(true);
});
onBeforeUnmount(() => window.clearTimeout(leaveTimer));

// A title drawn for a digital jitter jolts with one now and then once it is lit and in its place: not while the pool
// opens on the key visual, nor with motion reduced; it holds still while the stage does.
const titleJitters = computed(() =>
  !!titleCut.value?.jitter && (wideTitle.value || showcased.value) && !whole.value && !reducedMotion.value);
const titleFly = ref<HTMLElement>();
const posterTitleEl = ref<HTMLElement>();
const titleHost = computed(() => titleFly.value ?? posterTitleEl.value);
let jolts: Animation[] = [];
function stopJolts() {
  for (const a of jolts) a.cancel();
  jolts = [];
}
watch([titleHost, titleJitters], ([el, on]) => {
  stopJolts();
  if (!el || !on || typeof el.animate !== "function") return;
  const k = jitterKeyframes(), options = { duration: JITTER_MS, iterations: Infinity };
  const run = (target: Element | null, frames: Keyframe[]) => { if (target) jolts.push(target.animate(frames, options)); };
  run(el.querySelector(":scope > img.word"), k.word);
  run(el.querySelector(":scope > img.flame"), k.word);
  run(el.querySelector(".jolt-ghost.cyan"), k.cyan);
  run(el.querySelector(".jolt-ghost.magenta"), k.magenta);
  el.querySelectorAll(".jolt-slice").forEach((slice, i) => run(slice, k.slices[i]!));
  if (!playing.value) for (const a of jolts) a.pause();
}, { flush: "post" });
watch(playing, (on) => { for (const a of jolts) if (on) a.play(); else a.pause(); });
onBeforeUnmount(stopJolts);

const spreadEl = ref<HTMLElement>();
// Going to another pool unmounts the stage at once while its section fades out (ResonancePage.vue), and what lies on
// the ground would go at once: a copy of it fades out with the section instead.
onBeforeUnmount(() => {
  const el = spreadEl.value, ground = el?.parentElement;
  if (!el || !ground || !(grounded.value || wide.value) || reducedMotion.value || typeof el.animate !== "function") return;
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const video of ghost.querySelectorAll("video")) video.remove();
  ground.insertBefore(ghost, el.nextSibling);
  const fade = ghost.animate([{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], { duration: 120, easing: "ease-in", fill: "forwards" });
  void fade.finished.catch(() => {}).finally(() => ghost.remove());
});

// The showcase width sets the pet's canvas size. The card fan reserves room for the second-form wing.
const plateEl = ref<HTMLElement>();
const plateW = ref(0);
const frontScale = computed(() => Math.max(0.5, plateW.value * (raised.value ? 1 : 0.96) / PET_BASE.width));
const backScale = computed(() => frontScale.value * 0.58);
/** The paper's middle, where a showcased pool's item sits: the pet fills it, clear of its sides and of headwear that
 *  reaches above the canvas (a head anchor above 0). */
const showEl = ref<HTMLElement>();
const showBox = ref({ w: 0, h: 0 });
const showScale = computed(() => {
  const { w, h } = showBox.value;
  if (!w || !h) return 1;
  const item = front.value?.item;
  const headroom = item?.kind === "character" ? Math.max(0, 4 - headAnchor(item.ref).y) : 0;
  // Beside a standee the item takes the left of the stage, its right end over the standee's feet.
  const room = standee.value ? w * 0.8 : w;
  return Math.max(0.6, Math.min(2.2, (room - 24) / (PET_BASE.width * petReach.value), (h - 16) / (PET_BASE.height + headroom)));
});
let resize: ResizeObserver | undefined;
let measureFrame = 0;
let observing = false;
function measure() {
  measureFrame = 0;
  const w = plateEl.value?.offsetWidth || (heroEl.value ? heroEl.value.clientWidth / 1.3 : 0);
  if (w > 0) plateW.value = w;
  if (showEl.value) showBox.value = { w: showEl.value.clientWidth, h: showEl.value.clientHeight };
  placeGround();
  placeWide();
  placeTitle();
}
function scheduleMeasure() {
  if (!measureFrame) measureFrame = requestAnimationFrame(measure);
}
function connectResize() {
  observing = true;
  resize?.disconnect();
  for (const el of [plateEl.value, heroEl.value, showEl.value, stageEl.value, handEl.value, infoEl.value]) if (el) resize?.observe(el);
  scroller?.removeEventListener("scroll", scheduleMeasure);
  scroller = stageEl.value?.closest<HTMLElement>(".ui-scroll") ?? null;
  scroller?.addEventListener("scroll", scheduleMeasure, { passive: true });
  scheduleMeasure();
}
function disconnectResize() {
  observing = false;
  resize?.disconnect();
  scroller?.removeEventListener("scroll", scheduleMeasure);
  scroller = null;
  cancelAnimationFrame(measureFrame);
  measureFrame = 0;
}
onMounted(() => {
  measure();
  resize = new ResizeObserver(scheduleMeasure);
  connectResize();
});
onActivated(connectResize);
onDeactivated(disconnectResize);
// Another pool may stand the item on another plate or swap between the hand and the hero.
watch([plateEl, heroEl, showEl, handEl, infoEl, titleSlot, showcased, wide], () => { if (observing) connectResize(); }, { flush: "post" });
onBeforeUnmount(() => {
  disconnectResize();
  cancelAnimationFrame(leanFrame);
  stopTurn();
  clearTimeout(pvStall);
});
</script>

<template>
  <section
    ref="stageEl" class="banner-stage" :class="{ hold, calm: reducedMotion, pv: pvOn, wide, opening: whole || filming, night, soloing: !!solo, circus: circusLook }"
    @click="onStagePress"
    @pointerleave="unpoint"
  >
    <div v-if="!(showcased && posterArt) && !wide" class="wash" aria-hidden="true">
      <Transition name="wash" :css="!reducedMotion">
        <span v-if="active" :key="active.id" class="wash-blob">
          <img v-if="washArt" :src="washArt" alt="" draggable="false" />
        </span>
      </Transition>
    </div>

    <CardHand
      v-if="raised && !wide" class="card-hand" bare :items="DEALT" :busy="busy" :paused="paused" :hold="pointing" crest="LIMITED"
      :style="{ '--pet-reach': petReach }"
      @inspect="emit('inspect', $event)" @pointerenter="pointing = true"
    >
      <template #foreground>
        <div v-if="front" ref="plateEl" class="hand-foreground">
          <i v-if="formPulse && !reducedMotion" :key="formPulse" class="form-ring" aria-hidden="true"></i>
          <TransitionGroup name="pile" :css="!reducedMotion">
            <button
              v-for="f in pile" :key="f.item.id" type="button" class="figure s0" :class="{ card: !f.skin }"
              :disabled="busy" :title="f.item.name" :aria-label="`查看${f.item.name}`" @click="emit('inspect', f.item)"
            >
              <PetView v-if="f.skin" class="pet-sticker" :character="f.item.ref" :scale="frontScale" :key-down="keyDown" :form="formShown" />
              <span v-else class="card-face frame-pearl"><img :src="f.art" alt="" draggable="false" /></span>
            </button>
          </TransitionGroup>
        </div>
      </template>
    </CardHand>
    <div v-else ref="handEl" class="feature-hand" :class="{ lined, spread: showcased, wide }" :inert="whole">
      <Teleport v-if="showcased" defer to=".page-ground" :disabled="!grounded">
        <Transition name="ground" appear :css="!reducedMotion && !filming">
          <div
            v-if="there" ref="spreadEl" class="poster-spread" :class="{ grounded: !!grounded, calm: reducedMotion, night, staged }"
            :style="groundBox" aria-hidden="true"
          >
            <i v-if="night" class="night-ground"></i>
            <div class="poster-art">
              <Transition name="wash" :css="!reducedMotion">
                <img v-if="posterArt" :key="posterArt" :class="{ veiled: pvOn || stageOn }" :src="posterArt" alt="" draggable="false" />
              </Transition>
              <Transition name="pv">
                <video
                  v-if="pvSrc" :key="pvRun" v-card-sound v-release-video :src="pvSrc" playsinline disablepictureinpicture
                  @playing="pvPlaying" @ended="pvEnd" @error="pvEnd" @pause="playOn($event, pvOn && playing)"
                ></video>
              </Transition>
            </div>
            <StageFilm
              v-if="stageOn && stageClip && filmBoxes" :src="stageClip.src" :camera="stageClip.camera" :art="filmBoxes.art"
              :ground="filmBoxes.ground" :follow="FOLLOW_MEMBERS" :film="filming" :skip="skip" :warn="warn" :until="FILM_END_S"
              :on="stagePlaying" @land="filmLand" @landed="filmLanded" @seen="filmSeen" @broken="stageFailed" @clock="clipAt = $event"
            />
            <div
              v-if="titleArt" ref="posterTitleEl" class="poster-title" :class="{ veiled: pvOn || filming || landing || ground.drawNight, burning: !!titleFlame }"
              :style="{ '--art': `url(${titleArt})` }"
            >
              <img v-if="titleFlame" class="flame" :src="titleFlame" alt="" draggable="false" />
              <span v-if="titleJitters" class="jolt" aria-hidden="true"><i class="jolt-ghost cyan"></i><i class="jolt-ghost magenta"></i></span>
              <img class="word" :src="titleArt" alt="" draggable="false" />
              <span v-if="titleJitters" class="jolt" aria-hidden="true">
                <i v-for="n in JITTER_SLICES" :key="n" class="jolt-slice"><i class="cy"></i><i class="mg"></i><i class="art"></i></i>
              </span>
            </div>
          </div>
        </Transition>
      </Teleport>
      <template v-else-if="wide">
        <Teleport defer to=".page-ground">
          <Transition name="ground" appear :css="!reducedMotion">
            <div
              v-if="there" ref="spreadEl" class="wide-ground"
              :class="[{ whole, leaving, halt: !playing, calm: reducedMotion }, wideLayout?.look ? `look-${wideLayout.look}` : '']"
              :style="{ '--home-ms': `${TITLE_HOME_MS}ms`, backgroundColor: flashGround }"
              aria-hidden="true"
            >
              <div class="wide-art" :style="wideStyle">
                <div class="wide-move">
                  <span class="wide-sky">
                    <i v-for="(star, i) in SKY_STARS" :key="i" class="star" :style="star"></i>
                  </span>
                  <div class="wide-page">
                    <img class="wide-pic" :src="wideArt" alt="" draggable="false" />
                    <CircusLayers v-if="circusLook && !reducedMotion" :active="playing && !whole && !leaving" />
                    <i v-for="(star, i) in STARS" :key="i" class="star" :style="star"></i>
                    <i class="leak violet"></i>
                    <i class="leak milk"></i>
                  </div>
                  <div v-if="wholeArt" class="whole-art" :style="wholeBox">
                    <img :src="wholeArt" alt="" draggable="false" />
                    <video
                      v-if="wideFilmSrc && filmRolling" :key="filmKey" ref="filmEl" v-card-sound v-release-video class="whole-film" :class="{ tail: filmTail }" :src="wideFilmSrc" playsinline
                      disablepictureinpicture @playing="filmPlaying" @timeupdate="filmTime" @ended="filmEnded" @error="filmFailed"
                    ></video>
                    <i class="leak violet"></i>
                    <i class="leak milk"></i>
                  </div>
                </div>
              </div>
              <i class="wide-wash" :style="washStyle"></i>
              <i v-if="developing" class="develop" :style="{ '--develop-ms': `${OPENING.clear}ms` }"></i>
              <span v-if="curtain" class="curtain" :class="curtain" :style="{ '--up-ms': `${CURTAIN.up}ms` }"></span>
              <div v-if="wideTitle && titleArt" ref="titleSlot" class="title-slot" :style="titleStyle">
                <span
                  ref="titleFly" class="title-fly" :class="{ unlit: titleUnlit, lighting: titleLighting }"
                  :style="{ '--tx': `${titleAway.x}px`, '--ty': `${titleAway.y}px`, '--tk': titleAway.k, '--art': `url(${titleArt})` }"
                >
                  <span v-if="titleJitters" class="jolt" aria-hidden="true"><i class="jolt-ghost cyan"></i><i class="jolt-ghost magenta"></i></span>
                  <img
                    v-if="titleMotion" class="word motion" :src="playing ? titleMotion.src : titleMotion.still" :style="titleMotionStyle"
                    alt="" draggable="false"
                  />
                  <img v-else class="word" :src="titleArt" alt="" draggable="false" />
                  <span v-if="titleJitters" class="jolt" aria-hidden="true">
                    <i v-for="n in JITTER_SLICES" :key="n" class="jolt-slice"><i class="cy"></i><i class="mg"></i><i class="art"></i></i>
                  </span>
                  <i class="gleam"></i>
                </span>
              </div>
            </div>
          </Transition>
        </Teleport>
        <div ref="plateEl" class="wide-hero">
          <button
            v-if="front" type="button" class="wide-figure" :class="{ card: !front.skin }" :disabled="busy" :title="front.item.name"
            :aria-label="`查看${front.item.name}`" @click="emit('inspect', front.item)" @pointerenter="pointing = true"
          >
            <Transition name="show" mode="out-in" :css="!reducedMotion">
              <PetView
                v-if="front.skin" :key="front.item.id" class="pet-sticker" :character="front.item.ref" :scale="frontScale"
                :key-down="keyDown" :form="formShown"
              />
              <span v-else :key="front.item.id" class="card-face frame-pearl"><img :src="front.art" alt="" draggable="false" /></span>
            </Transition>
          </button>
        </div>
      </template>
      <div
        v-else ref="heroEl" class="hero" :style="{ '--lean': `${LEAN_DEG}deg` }"
        @pointerenter="leanStart" @pointermove="leanMove" @pointerleave="leanEnd"
      >
        <span ref="plateEl" class="plate frame-pearl" aria-hidden="true">
          <span class="plate-face">
            <i class="rays"><i></i></i>
            <i class="glare"></i>
          </span>
          <b class="crest">LIMITED</b>
        </span>
        <i v-if="formPulse && !reducedMotion" :key="formPulse" class="form-ring" aria-hidden="true"></i>
        <TransitionGroup name="pile" :css="!reducedMotion">
          <button
            v-for="f in pile" :key="f.item.id" type="button" class="figure" :class="[`s${f.step}`, { card: !f.skin }]"
            :disabled="busy" :title="f.item.name" :tabindex="f.step ? -1 : undefined"
            :aria-label="f.step ? `换到${f.item.name}` : `查看${f.item.name}`"
            @click="f.step ? go(f.step) : emit('inspect', f.item)"
          >
            <PetView
              v-if="f.skin" class="pet-sticker" :character="f.item.ref" :scale="f.step ? backScale : frontScale"
              :key-down="!f.step && keyDown" :form="f.step ? false : formShown"
            />
            <span v-else class="card-face frame-pearl"><img :src="f.art" alt="" draggable="false" /></span>
          </button>
        </TransitionGroup>
        <span class="inspect-pill" aria-hidden="true"><Icon name="search" :size="11" />查看</span>
        <Icon name="spark" :size="24" class="twinkle top" />
        <Icon name="spark" :size="13" class="twinkle side" />
      </div>
      <div v-if="lined" class="lineup" @pointerenter="pointing = true">
        <button type="button" class="flip ui-btn ghost" aria-label="上一个" :disabled="busy" @click="go(-1)"><Icon name="back" :size="18" /></button>
        <div class="row" @keydown="arrowSelect($event, $event.currentTarget as HTMLElement)">
          <button
            v-for="(item, i) in items" :key="item.id" type="button" class="mini" :class="{ on: i === at, got: owns(item) }"
            :disabled="busy" :title="item.name" :aria-pressed="i === at" @click="go(i - at)"
          >
            <span class="mini-art">
              <SkinPortrait v-if="item.kind === 'character'" :name="item.ref" />
              <img v-else :src="assetUrl(item.art)" :alt="item.name" draggable="false" />
            </span>
            <i v-if="i === at && !reducedMotion" class="tick" aria-hidden="true" @animationend="go(1)"></i>
          </button>
        </div>
        <button type="button" class="flip next ui-btn ghost" aria-label="下一个" :disabled="busy" @click="go(1)"><Icon name="back" :size="18" /></button>
      </div>
    </div>

    <div ref="infoEl" class="info" :inert="whole">
      <header class="title" :style="wideTitle ? WIDE_TINT : night ? NIGHT_TINT : undefined">
        <div class="switch"><slot name="switch" :ground="keysGround"><span class="ui-eyebrow">RESONANCE</span></slot></div>
        <h3 :class="{ sr: !!titleArt }">{{ banner.name }}</h3>
      </header>

      <div class="sheet" :class="{ 'has-forms': !!forms, 'has-show': showcased, roomy: wide && !raised }">
        <div v-if="peek" class="peek" aria-hidden="true">
          <Transition name="peek" mode="out-in" :css="!reducedMotion">
            <PetBust :key="peek.key" class="peek-bust" :src="peek.src" />
          </Transition>
        </div>
        <div v-if="!showcased" class="feature-slot">
          <Transition name="feature" mode="out-in" :css="!reducedMotion">
            <div v-if="feature" :key="active?.id" class="feature">
              <p class="tags">
                <span class="ui-tag up"><em>UP</em>限定{{ feature.kind }}</span>
                <span class="who"><i :style="{ background: feature.color }"></i>{{ feature.who }}</span>
                <span class="series">{{ feature.series }}</span>
              </p>
              <h4>{{ feature.title }}</h4>
              <p class="owned" :class="{ yes: feature.owned }">
                <template v-if="feature.owned"><Icon name="check" :size="14" />已拥有</template>
                <template v-else><Icon name="lock" :size="13" />未获得</template>
              </p>
            </div>
          </Transition>
          <span v-if="left" class="time-left"><Icon name="clock" :size="11" /><span class="sr">剩余</span>{{ left }}</span>
        </div>

        <div
          v-if="showcased && front" ref="showEl" class="show-stage" :class="{ standing: !!standee }"
          :style="standee ? { '--member': standee.color } : undefined"
        >
          <div v-if="memories.length" class="memories" :class="{ halt: !playing, hold }" aria-hidden="true">
            <span v-for="(m, i) in memories" :key="i" class="memory" :class="m.kind" :style="m.style">
              <img :src="m.src" alt="" draggable="false" />
            </span>
          </div>
          <Standee v-if="standee" class="show-standee" :src="standee.src" :color="standee.color" />
          <button
            type="button" class="showcase" :class="{ card: !front.skin }" :disabled="busy" :title="front.item.name"
            :aria-label="`查看${front.item.name}`" @click="emit('inspect', front.item)" @pointerenter="pointing = true"
          >
            <i v-if="formPulse && !reducedMotion" :key="formPulse" class="form-ring" aria-hidden="true"></i>
            <Transition name="show" mode="out-in" :css="!reducedMotion">
              <span v-if="front.skin" :key="front.item.id" class="show-floor">
                <PetView class="showcase-pet" :character="front.item.ref" :scale="showScale" :key-down="keyDown" :form="formShown" />
              </span>
              <span v-else :key="front.item.id" class="card-face frame-pearl"><img :src="front.art" alt="" draggable="false" /></span>
            </Transition>
          </button>
        </div>

        <div v-if="forms" class="forms" role="group" aria-label="形态" @keydown="arrowSelect($event, $event.currentTarget as HTMLElement)">
          <template v-for="(f, i) in forms" :key="i">
            <span v-if="i" class="form-bridge" aria-hidden="true">
              <Icon name="forward" :size="14" class="form-arrow" :class="{ on: formShown }" />
              <span class="form-timer" :class="{ run: playing && pinned === null && !typed, full: formShown }">
                <i :key="front?.item.id" :style="{ '--type-ms': `${TYPE_MS}ms` }"></i>
              </span>
            </span>
            <button type="button" class="form-key" :class="{ on: formShown === !!i }" :aria-pressed="formShown === !!i" :disabled="busy" @click="pin(!!i)">
              <span class="form-art"><img :src="f" alt="" draggable="false" /></span>
              <b>{{ i ? '二形态' : '一形态' }}</b>
            </button>
          </template>
        </div>

        <div class="meter">
          <div class="lead">
            <p class="l-head" :class="{ line: showcased }">
              <template v-if="showcased">
                <span v-if="feature" class="ui-tag up"><em>UP</em><span class="up-word">限定{{ feature.kind }}</span></span>
                <span v-if="left" class="time-left"><Icon name="clock" :size="11" /><span class="sr">剩余</span>{{ left }}</span>
              </template>
              <em>{{ featuredWord }}</em><b>{{ got }}</b><i>/{{ items.length }}</i>
              <span v-if="featuredOdds" class="odds">{{ featuredOdds }}</span>
              <span v-if="banner.pity" class="odds">{{ banner.pity }} 次保底</span>
            </p>
            <div v-if="!soleShow" class="stands" @keydown="onFeaturedKey" @pointerenter="pointing = true">
              <button
                v-for="(item, i) in items" :key="item.id" type="button" class="stand-key" :class="{ on: i === at, done: owns(item) }"
                :disabled="busy" :title="item.name" :aria-label="i === at ? `查看${item.name}` : `换到${item.name}`"
                :aria-pressed="i === at" @click="i === at ? emit('inspect', item) : go(i - at)"
              >
                <span class="stand" aria-hidden="true">
                  <SkinPortrait v-if="item.kind === 'character'" class="stand-bust" :name="item.ref" />
                  <span v-else class="stand-card frame-pearl"><img :src="assetUrl(item.art)" alt="" draggable="false" /></span>
                </span>
                <b class="stand-name"><Icon :name="owns(item) ? 'check' : 'lock'" :size="11" /><span>{{ item.name }}</span></b>
                <i v-if="i === at && !lined && items.length > 1 && !reducedMotion" class="tick" aria-hidden="true" @animationend="go(1)"></i>
              </button>
            </div>
          </div>
          <CollectionRows :closet="raised" :busy="busy" :hold="hold" @plate="emit('plate', $event)">
            <template #closet><span v-if="odds('limited')" class="odds">{{ odds("limited") }}</span></template>
          </CollectionRows>
        </div>
      </div>

      <div
        v-if="strip.length" class="closet-strip" :class="{ keyed: stripKeyed, covered: stripCovered }" role="region" aria-label="衣橱卡牌"
        :style="{ '--marquee': `${strip.length * 2.1}s` }"
        @pointerdown="stripKeyed = false" @keydown="onStripKey"
        @focusin="stripKeyed = ($event.target as HTMLElement).matches(':focus-visible')"
        @focusout="stripKeyed = false"
      >
        <div class="strip-track">
          <div v-for="copy in reducedMotion ? 1 : 2" :key="copy" class="strip-group" :aria-hidden="copy === 2 ? true : undefined">
            <button
              v-for="(c, i) in strip" :key="c.item.id" type="button" class="strip-card"
              :tabindex="copy === 1 && i === 0 ? undefined : -1"
              :disabled="busy" :title="c.item.name" :aria-label="`查看${c.item.name}`" @click="emit('inspect', c.item)"
            >
              <span class="card-face frame-pearl"><img :src="c.art" alt="" draggable="false" /></span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.banner-stage {
  /* The same hero as the standing pool's, so switching pools moves nothing but the content. */
  --hero-h: max(196px, min(0.66 * (100cqh - 46px), 100cqh - 296px, 42cqw));
  --card-w: calc(var(--hero-h) * 0.7);
  --stage-gap: 28px;
  position: relative;
  isolation: isolate;
  flex: 1 0 auto;
  display: flex;
  align-items: stretch;
  gap: var(--stage-gap);
  padding: 18px 26px 10px 34px;
  box-sizing: border-box;
}

/* Pearl-infused wash behind the hand, masked well clear of the sidebar tab seam and the paper sheet. */
.wash {
  position: absolute;
  left: 24px;
  top: 0;
  bottom: 0;
  width: calc(var(--card-w) * 1.3 + 90px);
  overflow: hidden;
  pointer-events: none;
  -webkit-mask: radial-gradient(closest-side, #000 25%, transparent 100%);
  mask: radial-gradient(closest-side, #000 25%, transparent 100%);
}
.wash::before {
  content: "";
  position: absolute;
  inset: 14% 8%;
  background: var(--grad-pearl);
  --paper: 0;
  filter: blur(28px);
  opacity: 0.42;
}
.wash-blob {
  position: absolute;
  left: 50%;
  top: 46%;
  width: 72px;
  height: 72px;
  transform: translate(-50%, -50%) scale(7);
}
.wash-blob img {
  display: block;
  width: 72px;
  height: 72px;
  object-fit: cover;
  filter: blur(5px) saturate(1.4) brightness(1.1);
  opacity: 0.45;
}
.wash-enter-active,
.wash-leave-active {
  transition: opacity 900ms var(--ease-in-out);
}
.wash-enter-from,
.wash-leave-to {
  opacity: 0;
}

.feature-hand {
  position: relative;
  z-index: 1;
  flex: none;
  width: calc(var(--card-w) * 1.3);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
}
.hero {
  --lx: 0;
  --ly: 0;
  position: relative;
  flex: none;
  height: var(--hero-h);
}
/* Without a lineup the hero has its room: the cards stand clear over the item on show. */
.feature-hand:not(.lined) {
  justify-content: center;
}
.feature-hand:not(.lined) .hero {
  height: calc(var(--hero-h) + 54px);
}
/* No card: the poster spreads over the left of the panel. It comes in from the sidebar's seam, and goes out toward the
 * action bar and, before the pool keys, under the paper. The room keeps the hero's. In the stage it starts a little
 * above the stage; on the page's ground (`.grounded`, placed by placeGround) at the panel's top edge, under the window
 * keys. */
.feature-hand.spread {
  min-height: calc(var(--hero-h) + 54px);
}
.poster-spread {
  position: absolute;
  top: -18px;
  bottom: -10px;
  left: -34px;
  right: -140px;
  pointer-events: none;
}
.poster-spread.grounded {
  right: auto;
  bottom: auto;
}
.poster-art {
  position: absolute;
  inset: 0;
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 32px, #000 50%, transparent 80%);
  mask-image: linear-gradient(90deg, transparent, #000 32px, #000 50%, transparent 80%);
}
.poster-art img,
.poster-art video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 18%;
  -webkit-mask-image: linear-gradient(180deg, transparent, #000 6%, #000 80%, transparent);
  mask-image: linear-gradient(180deg, transparent, #000 6%, #000 80%, transparent);
}
.grounded .poster-art img,
.grounded .poster-art video {
  -webkit-mask-image: linear-gradient(180deg, #000 80%, transparent);
  mask-image: linear-gradient(180deg, #000 80%, transparent);
}
/* The clip has the poster's shape with 心宜 left of its middle: a narrower stage gives up its right first. */
.poster-art video {
  object-position: 30% 50%;
}
/* The poster waits under the PV and comes in as the clip goes. */
.poster-art img {
  transition: opacity 900ms var(--ease-in-out);
}
.poster-art img.veiled {
  opacity: 0;
}
/* On the ground it comes and goes with the stage. */
.ground-enter-active {
  transition: opacity 320ms var(--ease-out);
}
.ground-leave-active {
  transition: opacity 120ms var(--ease-in);
}
.ground-enter-from,
.ground-leave-to {
  opacity: 0;
}
/* The night the stage is shot on, over the whole ground: the clip's own black, so it melts in with no seam, a little
 * lighter where the standee stands. The clip melts into it further across than a poster into the paper. */
.night-ground {
  position: absolute;
  top: 0;
  left: var(--ground-left, 0);
  width: var(--ground-w, 100%);
  height: var(--ground-h, 100%);
  background:
    radial-gradient(34% 58% at 80% 46%, rgb(255 255 255 / 0.035), transparent 72%),
    #0a0a0b;
}
.night .poster-art {
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 24px, #000 58%, transparent 92%);
  mask-image: linear-gradient(90deg, transparent, #000 24px, #000 58%, transparent 92%);
}
/* Over a stage clip the title's mist is the stage's dark. */
.staged .poster-title {
  --mist: 10 10 11;
  --edge: 4 4 5;
}
/* A title drawn burning is its own light: no shadow on its lines, and on the stage's night no mist under it either (over a
 * clip fading into the paper it keeps the stage's dark). Its burning is the whole title, played in place of the still
 * word, which shows with motion reduced and is what the jitter's copies are cut from. */
.night .poster-title.burning::before {
  content: none;
}
.poster-title.burning img {
  filter: none;
}
.poster-title .flame {
  position: absolute;
  z-index: 1;
  inset: 0;
  height: 100%;
  mix-blend-mode: screen;
}
.poster-title.burning .word {
  opacity: 0;
}
.calm .poster-title .flame {
  display: none;
}
.calm .poster-title.burning .word {
  opacity: 1;
}
/* The skin on show's full-length picture, standing on the right as tall as the stage and the pool keys' row, the item
 * on show in front of it at its feet, both on a pool of its member's light. */
.show-standee {
  position: absolute;
  z-index: 1;
  right: 0;
  bottom: 2px;
  width: 54%;
  height: calc(100% + 12px);
  pointer-events: none;
}
.has-show .showcase {
  z-index: 2;
}
.show-stage.standing {
  justify-content: flex-start;
}
.show-stage.standing::before {
  content: "";
  position: absolute;
  right: -6%;
  bottom: -10px;
  width: 72%;
  height: 40px;
  border-radius: 50%;
  background: radial-gradient(closest-side, color-mix(in srgb, var(--member) 26%, transparent), transparent);
  pointer-events: none;
}
.banner-stage.night .title {
  position: relative;
  z-index: 3;
}
/* The pool's line on the night: its tags as dark glass lettered in silver, the odds in the title's fire. */
.banner-stage.night .up {
  --tag-bg: rgb(255 255 255 / 0.1);
  --tag-fg: var(--ink);
}
.banner-stage.night .up em {
  background: #ff9646;
  color: #0a0a0b;
}
.banner-stage.night .time-left {
  background: rgb(255 255 255 / 0.1);
  color: var(--ink);
}
.banner-stage.night .time-left svg {
  color: var(--ink-2);
}
.banner-stage.night .odds {
  background: none;
  box-shadow: inset 0 0 0 1px rgb(255 150 70 / 0.55);
  color: #ffb27a;
}
.banner-stage.night .show-floor::before {
  background: radial-gradient(closest-side, rgb(255 255 255 / 0.07), transparent);
}
/* What lies on the right is set in the stage's silver on the night; the pool keys above it keep their own. */
.banner-stage.night .sheet {
  --ink: #ececef;
  --ink-2: #b9b8c0;
  --ink-3: #8b8a93;
  color: var(--ink);
}
/* The poster's title as printed, on its lower left, clear of the action bar. Its pale lines are drawn for the poster's
 * dark cloth: a mist of the cloth's red under it, and a dark edge on its lines as the cloth's shadow, carry them off
 * whatever the poster has there and off the paper the poster fades into. It goes with the PV and comes in after it, a
 * little after the poster. */
.poster-title {
  --mist: 108 20 34;
  --edge: 70 8 20;
  position: absolute;
  left: 34px;
  bottom: 36px;
  width: min(340px, 62%);
  transition: opacity 900ms var(--ease-in-out) 300ms, translate 900ms var(--ease-out) 300ms;
}
.poster-title::before {
  content: "";
  position: absolute;
  inset: -46% -30% -44% -26%;
  background: radial-gradient(closest-side, rgb(var(--mist) / 0.88), rgb(var(--mist) / 0.66) 46%, rgb(var(--mist) / 0.28) 74%,
    rgb(var(--mist) / 0) 100%);
}
.poster-title img {
  position: relative;
  display: block;
  width: 100%;
  height: auto;
  filter: drop-shadow(0 0 1px rgb(var(--edge) / 0.9)) drop-shadow(0 2px 6px rgb(var(--edge) / 0.45));
}
.poster-title.veiled {
  opacity: 0;
  translate: 0 8px;
  transition-duration: 300ms;
  transition-delay: 0ms;
}
.calm .poster-title {
  transition: none;
}
.pv-enter-active {
  transition: opacity 600ms var(--ease-out);
}
.pv-leave-active {
  transition: opacity 900ms var(--ease-in-out);
}
.pv-enter-from,
.pv-leave-to {
  opacity: 0;
}
.feature-hand.spread .lineup {
  position: relative;
  margin-top: auto;
}
/* A series' key visual over the whole panel, on the page's ground under the sidebar and the paper: from the panel's top
 * edge down past its members, then into the paper. It drifts slowly toward its members while the stage plays. */
.wide-ground {
  position: absolute;
  inset: 0;
  overflow: hidden;
  isolation: isolate;
  pointer-events: none;
}
.wide-art {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  aspect-ratio: 2000 / 911;
}
.wide-page {
  position: absolute;
  inset: 0;
  --fade: linear-gradient(180deg, transparent, #000 var(--fade-in, 7%), #000 var(--fade-solid, 56%), rgb(0 0 0 / 0.5)
    var(--fade-half, 74%), transparent var(--fade-end, 86%));
  -webkit-mask-image: var(--fade);
  mask-image: var(--fade);
}
/* As the photocards' poster (photo/PhotoBackdrop.vue), paler toward the sidebar in its own mist: rising from the paper
 * at the bottom left, broad there and narrowing up the sidebar's edge, so the night at the top stays clear. Out of the
 * way while the key visual is seen by itself. */
.wide-wash {
  --pale: color-mix(in srgb, var(--poster-mist) 50%, color-mix(in srgb, var(--c-50) 90%, transparent));
  --haze: color-mix(in srgb, var(--poster-mist) 34%, transparent);
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  background:
    radial-gradient(ellipse 26% 88% at 0% 100%, var(--pale), var(--haze) 42%, transparent 78%),
    radial-gradient(ellipse 9% 78% at 0% 34%, color-mix(in srgb, var(--pale) 55%, transparent), transparent);
  transition: opacity 420ms var(--ease-out) 620ms;
}
.wide-ground.whole .wide-wash {
  opacity: 0;
  transition: none;
}
/* The night above the picture's top edge, which comes in over it: its top edge's colours across its width (sampled from
 * posterWide.webp), darkening upward. */
.wide-sky {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(-1 * var(--drop, 0px) - 48px);
  height: calc(var(--drop, 0px) + 48px + 10%);
  background:
    linear-gradient(180deg, rgb(12 11 32 / 0.6), rgb(12 11 32 / 0) 75%),
    linear-gradient(90deg, rgb(14 11 31) 0%, rgb(14 11 31) 14%, rgb(30 27 66) 22%, rgb(40 36 77) 31%, rgb(34 34 72) 44%,
      rgb(30 30 65) 55%, rgb(18 19 43) 65%, rgb(20 21 46) 75%, rgb(15 15 35) 81%, rgb(30 28 46) 90%, rgb(76 78 102) 96%,
      rgb(85 95 140) 100%);
}
.wide-move {
  position: absolute;
  inset: 0;
  transform-origin: 38% 30%;
  animation: wide-drift 26s ease-in-out infinite alternate;
}
/* While the cut is seen by itself, the picture above its top (`--cut-top`) stays off the panel; it comes down as the
 * picture goes back to its place. */
.wide-page {
  transition: clip-path 700ms var(--ease-out) 200ms;
}
.wide-ground.whole .wide-page {
  clip-path: inset(var(--cut-top, 0%) 0 0 0);
  transition: none;
}
.calm .wide-page {
  transition: none;
}
.wide-pic {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
@keyframes wide-drift {
  to { scale: 1.05; translate: -0.6% 0.5%; }
}
/* Four-pointed stars over its night, each twinkling in its turn. */
.star {
  position: absolute;
  width: var(--star);
  height: var(--star);
  translate: -50% -50%;
  background: radial-gradient(closest-side, #fff, rgb(224 212 255 / 0.7) 45%, transparent);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  clip-path: polygon(50% 0, 60% 40%, 100% 50%, 60% 60%, 50% 100%, 40% 60%, 0 50%, 40% 40%);
  opacity: 0;
  animation: star 3.6s ease-in-out var(--at) infinite;
}
@keyframes star {
  0%, 100% { opacity: 0; scale: 0.4; }
  50% { opacity: 1; scale: 1.3; }
}
/* Its own light leaking in, as off film: its violet from the left, a milk white from the top. */
.leak {
  position: absolute;
  border-radius: 50%;
  mix-blend-mode: screen;
}
.leak.violet {
  left: -14%;
  top: -34%;
  width: 56%;
  height: 120%;
  background: radial-gradient(closest-side, rgb(168 128 255 / 0.5), rgb(150 120 240 / 0.2) 55%, transparent);
  animation: leak-violet 13s ease-in-out infinite alternate;
}
.leak.milk {
  right: 6%;
  top: -52%;
  width: 44%;
  height: 112%;
  background: radial-gradient(closest-side, rgb(255 247 236 / 0.42), rgb(236 222 255 / 0.16) 60%, transparent);
  animation: leak-milk 17s ease-in-out infinite alternate;
}
@keyframes leak-violet {
  from { opacity: 0.55; }
  to { opacity: 1; translate: 8% 6%; }
}
@keyframes leak-milk {
  from { opacity: 0.85; }
  to { opacity: 0.4; translate: -10% 4%; }
}
/* Seen by itself its cut fills the whole panel, sharp to the edges, a little darker at its foot under the title; going
 * back to the page the picture draws back to its place, the cut on it fading as it goes. */
.whole-art {
  position: absolute;
  top: 0;
  aspect-ratio: 2400 / 1515;
  overflow: hidden;
  opacity: 0;
  /* Gone while the picture has hardly begun to move, its edges still off the panel. */
  transition: opacity 300ms var(--ease-out);
}
.whole-art > img {
  display: block;
  width: 100%;
  height: 100%;
}
.whole-art::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, transparent 52%, rgb(14 12 40 / 0.42));
  pointer-events: none;
}
.wide-ground.whole .whole-art {
  opacity: 1;
  transition: none;
}
/* The series' PV, over the cut and the same size: it ends on that picture. */
.whole-film {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
}
.whole-film.tail {
  visibility: hidden;
}
/* 好戏开场's circus: over the picture's top edge, instead of 锚定黎明's night, the picture itself out of focus, mirrored
 * at its top edge (::before) and going on under the edge's fade (::after), over its top edge's colours (sampled from
 * posterWide.webp) where the two blurs meet; and none of that night's stars and violet light. The cut is the PV's last
 * picture, so nothing lies over it, and it holds still while it is seen by itself, the title on its lettering. */
.look-circus .star,
.look-circus .leak {
  display: none;
}
.look-circus .wide-sky {
  overflow: hidden;
  background: linear-gradient(90deg, rgb(60 3 3) 0%, rgb(76 8 7) 10%, rgb(39 9 8) 20%, rgb(176 74 45) 30%,
    rgb(197 86 49) 40%, rgb(184 93 40) 50%, rgb(215 145 99) 60%, rgb(249 189 138) 70%, rgb(109 48 33) 80%,
    rgb(98 25 15) 90%, rgb(78 6 7) 100%);
}
/* Both are 48px wider than the sky on each side and run 48px past the picture's top edge, so the blur's soft rim falls
 * outside; the picture's top row lies at that edge, `--drop` + 48px down the sky. */
.look-circus .wide-sky::before,
.look-circus .wide-sky::after {
  content: "";
  position: absolute;
  left: -48px;
  right: -48px;
  background: var(--sky-art) 50% 48px / calc(100% - 96px) auto no-repeat;
  filter: blur(18px);
}
.look-circus .wide-sky::before {
  top: -48px;
  height: calc(var(--drop, 0px) + 144px);
  transform: scaleY(-1);
}
.look-circus .wide-sky::after {
  top: var(--drop, 0px);
  bottom: -48px;
}
.look-circus .whole-art::after {
  content: none;
}
.look-circus.whole .wide-move {
  animation: none;
}
/* Its PV and the cut lie whole on the panel (posterWide.json `fit`), in the dark of the tent above and below. Going
 * back to its place the picture grows over that dark while the sidebar and the action bar come in over its edges, so
 * the dark only clears once it is mostly covered, and the picture's out-of-focus top comes back with it from the start.
 * The cut goes at once as before: its own lettering is the title that flies off. */
.look-circus.whole {
  background-color: rgb(20 5 8);
}
.look-circus.leaving {
  animation: curtain-out 1100ms var(--ease-out) both;
}
@keyframes curtain-out {
  0%, 30% { background-color: rgb(20 5 8); }
  100% { background-color: rgb(20 5 8 / 0); }
}
.look-circus .wide-sky {
  transition: opacity 520ms var(--ease-out);
}
.look-circus.whole .wide-sky {
  opacity: 0;
  transition: none;
}
/* Before its PV the panel goes dark at once, the tent's dark around a whole cut, so the cut under the PV is not seen
 * while it loads; the PV comes up out of it as it plays. */
.curtain {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: rgb(20 5 8);
  transition: opacity var(--up-ms) var(--ease-out);
}
.curtain.open {
  opacity: 0;
}
/* With the stage muted it develops instead, out of warm paper rather than 锚定黎明's violet. */
.look-circus .develop {
  background: radial-gradient(120% 90% at 40% 24%, rgb(255 228 204), var(--c-50) 72%);
}
.wide-art {
  transform-origin: 0 0;
  transition: transform var(--home-ms) cubic-bezier(0.58, 0.02, 0.16, 1);
}
.wide-ground.whole .wide-art {
  transform: translate(var(--wx), var(--wy)) scale(var(--wk));
  transition: none;
}
/* Developing: out of the paper, with a violet blush that clears last, while the leaks flare and settle. */
.develop {
  position: absolute;
  inset: 0;
  background: radial-gradient(120% 90% at 40% 24%, rgb(228 216 255), var(--c-50) 72%);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  animation: develop var(--develop-ms) cubic-bezier(0.5, 0, 0.75, 1) both;
}
@keyframes develop {
  0% { opacity: 1; }
  30% { opacity: 0.92; }
  100% { opacity: 0; }
}
.whole .leak.violet {
  animation: leak-flare 1500ms var(--ease-out) both;
}
.whole .leak.milk {
  animation: leak-flare 1500ms var(--ease-out) 160ms both;
}
@keyframes leak-flare {
  0% { opacity: 0; scale: 0.8; }
  45% { opacity: 1; scale: 1.25; }
  100% { opacity: 0.6; scale: 1; }
}
.halt .wide-move,
.halt .star,
.halt .leak {
  animation-play-state: paused;
}
.calm .wide-move,
.calm .star,
.calm .leak {
  animation: none;
}
/* The item on show stands at the key visual's foot, where it has faded into the paper, as high as the other pools stand
 * theirs. */
.feature-hand.wide {
  align-self: flex-start;
  height: calc(var(--hero-h) + 133px);
  justify-content: flex-end;
}
.wide-hero {
  position: relative;
  width: 84%;
}
.wide-figure {
  display: block;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  transition: translate var(--dur-base) var(--ease-out);
}
.wide-figure:hover:not(:disabled) {
  translate: 0 -4px;
}
.wide-figure :deep(.still) {
  filter: var(--sticker-lg);
}
.wide-figure.card .card-face {
  display: block;
  width: 62%;
}
/* The series' title cut from the key visual, in the name's place: on the picture's night, a shade of it under its lines.
 * While the key visual is seen by itself it lies large at the panel's foot, lights up from its left as the photocards'
 * does (photo/PhotoStage.vue), then goes up to its place. */
/* On the key visual's ground, placed by titleStyle. */
.title-slot {
  position: absolute;
  z-index: 2;
  width: calc(clamp(220px, 36cqw, 350px) * var(--title-scale, 1));
  aspect-ratio: var(--title-ratio);
}
/* 好戏开场's key visual lies higher, its three's heads nearer the top: its title is smaller and a little up and left. */
.look-circus .title-slot {
  --title-scale: 0.74;
  translate: -16px -8px;
}
.title-fly {
  position: absolute;
  inset: 0;
  transform-origin: 0 0;
  filter: drop-shadow(0 0 1px color-mix(in srgb, var(--poster-dark) 90%, transparent))
    drop-shadow(0 2px 12px color-mix(in srgb, var(--poster-dark) 70%, transparent));
  transition: transform var(--home-ms) cubic-bezier(0.58, 0.02, 0.16, 1);
}
.title-fly img {
  display: block;
  width: 100%;
  height: 100%;
}
/* A title the PV animates: its canvas, placed by titleMotionStyle, runs past the box. */
.title-fly img.motion {
  position: absolute;
  max-width: none;
}
/* Its jitter (titleJitter.ts): cyan and magenta copies of the word behind it, and slices of it that slip over copies of
 * their own, out of sight but while a burst plays. */
.jolt,
.jolt i {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.jolt-ghost,
.jolt-slice .cy,
.jolt-slice .mg {
  -webkit-mask: var(--art) 0 0 / 100% 100% no-repeat;
  mask: var(--art) 0 0 / 100% 100% no-repeat;
}
.jolt-ghost.cyan,
.jolt-slice .cy {
  background: #40ecff;
}
.jolt-ghost.magenta,
.jolt-slice .mg {
  background: #ff34c4;
}
.jolt-ghost,
.jolt-slice {
  opacity: 0;
}
.jolt-slice .cy {
  opacity: 0.9;
  transform: translateX(-0.9%);
}
.jolt-slice .mg {
  opacity: 0.9;
  transform: translateX(0.9%);
}
.jolt-slice .art {
  background: var(--art) 0 0 / 100% 100% no-repeat;
}
.wide-ground.whole .title-fly {
  transform: translate(var(--tx), var(--ty)) scale(var(--tk));
  transition: transform 760ms cubic-bezier(0.5, 0, 0.14, 1);
}
.title-fly.unlit {
  opacity: 0;
  transition: none;
}
.gleam {
  position: absolute;
  inset: 0;
  background: linear-gradient(100deg, transparent 42%, rgba(255, 255, 255, 0.95) 50%, transparent 58%) 130% 0 / 260% 100% no-repeat;
  -webkit-mask: var(--art) center / 100% 100% no-repeat;
  mask: var(--art) center / 100% 100% no-repeat;
  pointer-events: none;
}
.lighting img {
  -webkit-mask: linear-gradient(100deg, #000 46%, transparent 54%) 0 0 / 230% 100% no-repeat;
  mask: linear-gradient(100deg, #000 46%, transparent 54%) 0 0 / 230% 100% no-repeat;
  animation: title-on 1000ms var(--ease-in-out) backwards;
}
.lighting .gleam {
  animation: title-gleam 1080ms var(--ease-in-out);
}
@keyframes title-on {
  from {
    -webkit-mask-position: 100% 0;
    mask-position: 100% 0;
  }
}
@keyframes title-gleam {
  from { background-position: 130% 0; }
  to { background-position: -30% 0; }
}
/* While the key visual is seen by itself what lies on it is out of the way; then it comes back, the paper first. */
.wide .switch,
.wide .sheet,
.wide .closet-strip,
.feature-hand.wide {
  transition: opacity 420ms var(--ease-out) 620ms, transform 680ms var(--ease-out) 580ms;
}
.wide .closet-strip,
.feature-hand.wide {
  transition-delay: 740ms, 700ms;
}
.opening .switch,
.opening .sheet,
.opening .closet-strip,
.opening .feature-hand.wide {
  opacity: 0;
  transition: opacity 240ms var(--ease-out), transform 340ms var(--ease-in);
}
.opening .sheet {
  transform: translateX(30px);
}
.opening .closet-strip,
.opening .feature-hand.wide {
  transform: translateY(18px);
}
.calm .title-fly,
.calm .wide-art,
.calm .whole-art {
  transition: none;
}
/* The pearl card the stickers are piled on: leans toward the pointer with sliding pearl metal and specular glare. */
.plate {
  position: absolute;
  left: 0;
  bottom: 0;
  width: var(--card-w);
  height: var(--hero-h);
  padding: calc(var(--card-w) * 0.015);
  box-sizing: border-box;
  border-radius: var(--radius-m);
  background: var(--frame-fill) var(--frame-at) / var(--frame-size);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 3px #fff, 0 16px 28px -16px rgba(var(--shadow-rgb), 0.6);
  transform: rotate(-3deg) perspective(900px) rotateX(calc(var(--ly) * -1 * var(--lean))) rotateY(calc(var(--lx) * var(--lean)));
  transform-origin: 50% 100%;
  transition: transform 180ms var(--ease-out), box-shadow var(--dur-base);
}
.hero:hover .plate {
  transform: translateY(-5px) rotate(0deg) perspective(900px) rotateX(calc(var(--ly) * -1 * var(--lean))) rotateY(calc(var(--lx) * var(--lean)));
  box-shadow:
    0 0 0 3px #fff,
    0 0 26px 4px color-mix(in srgb, var(--holo-lilac) 52%, transparent),
    0 24px 32px -16px rgba(var(--shadow-rgb), 0.6);
}
.calm .plate,
.calm .hero:hover .plate {
  --lean: 0deg;
}
.plate-face {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  border-radius: calc(var(--radius-m) - 2px);
  overflow: hidden;
  background: linear-gradient(160deg, #fff 10%, color-mix(in srgb, var(--holo-lilac) 26%, #fff) 52%,
    color-mix(in srgb, var(--holo-pink) 30%, #fff) 82%, color-mix(in srgb, var(--holo-mint) 22%, #fff));
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.rays {
  position: absolute;
  left: 50%;
  top: 58%;
  width: 190%;
  aspect-ratio: 1;
  translate: -50% -50%;
  border-radius: 50%;
  overflow: hidden;
  -webkit-mask: radial-gradient(circle, #000 12%, transparent 62%);
  mask: radial-gradient(circle, #000 12%, transparent 62%);
  opacity: 0.82;
}
.rays i {
  position: absolute;
  inset: -20%;
  background: repeating-conic-gradient(#fff 0 5deg, transparent 5deg 20deg);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  animation: rays-turn 96s linear infinite;
}
.hold .rays i,
.calm .rays i {
  animation-play-state: paused;
}
@keyframes rays-turn {
  to { rotate: 360deg; }
}
.glare {
  position: absolute;
  left: -50%;
  top: -50%;
  width: 200%;
  height: 200%;
  background: radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.56), transparent 34%);
  opacity: 0;
  pointer-events: none;
  transform: translate(calc(var(--lx) * 22%), calc(var(--ly) * 22%));
  transition: opacity var(--dur-base), transform 160ms var(--ease-out);
}
.hero:hover .glare {
  opacity: 1;
}
.calm .glare {
  display: none;
}
.crest {
  position: absolute;
  top: 2px;
  left: 50%;
  translate: -50% 0;
  padding: 3px 18px 4px;
  border-radius: 0 0 var(--radius-l) var(--radius-l);
  background: var(--night);
  --paper: 0;
  box-shadow: 0 0 0 1px var(--pearl);
  color: var(--holo-cream);
  font: 800 var(--fs-caption)/1 var(--font-latin);
  letter-spacing: 0.18em;
  white-space: nowrap;
}
/* The figure occupies space below the cards, with only its head overlapping the fan. */
.card-hand {
  --pet-overlap: calc(var(--card-w) * 0.16);
  --pill-bottom: calc(var(--pet-overlap) + 8px);
  align-self: flex-start;
  gap: 0;
}
.hand-foreground {
  position: relative;
  z-index: 5;
  display: grid;
  justify-items: start;
  width: calc(var(--card-w) * 1.09);
  max-width: calc((100% - 20px) / var(--pet-reach));
  margin-top: calc(0px - var(--pet-overlap));
}
.hand-foreground .form-ring {
  left: 50%;
  top: 50%;
  width: 80%;
}
/* Pearl shockwave behind the active skin when it transforms into its second form. */
.form-ring {
  position: absolute;
  z-index: 2;
  left: calc(var(--card-w) * 0.5);
  top: 66%;
  width: calc(var(--card-w) * 0.82);
  aspect-ratio: 1;
  translate: -50% -50%;
  border-radius: 50%;
  box-shadow:
    0 0 0 3px #fff,
    0 0 24px 5px color-mix(in srgb, var(--holo-lilac) 80%, transparent),
    inset 0 0 20px 4px color-mix(in srgb, var(--holo-pink) 65%, transparent);
  pointer-events: none;
  animation: form-ring 560ms var(--ease-out) both;
}
@keyframes form-ring {
  from { opacity: 0.95; scale: 0.45; }
  to { opacity: 0; scale: 1.35; }
}

/* A sticker of the pile. The one on show sits low and large; the next ones lean out behind it, at the top. */
.figure {
  position: absolute;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  transform-origin: 50% 100%;
  transition: left var(--dur-stage) var(--ease-out), top var(--dur-stage) var(--ease-out), rotate var(--dur-stage) var(--ease-out),
    translate var(--dur-base) var(--ease-out), opacity var(--dur-base);
}
.figure :deep(.still) {
  filter: var(--sticker-lg);
}
/* Opaque dimming on back stickers so overlapping silhouettes never bleed through one another. */
.figure:not(.s0) :deep(.still) {
  filter: var(--sticker) brightness(0.93);
  transition: filter var(--dur-base);
}
.figure:not(.s0):hover:not(:disabled) :deep(.still) {
  filter: var(--sticker);
}
.pet-sticker {
  display: block;
  pointer-events: none;
}
.s0 {
  z-index: 3;
  left: 1.5%;
  top: 53%;
}
.s1 {
  z-index: 2;
  left: -2%;
  top: 9%;
  rotate: -7deg;
}
.s2 {
  z-index: 1;
  left: 33%;
  top: 16%;
  rotate: 6deg;
}
.hero:hover .s1:not(:disabled) {
  translate: -4px -3px;
  rotate: -9deg;
}
.hero:hover .s2:not(:disabled) {
  translate: 4px -2px;
  rotate: 8deg;
}
.figure:not(.s0):hover:not(:disabled) {
  rotate: 0deg;
  translate: 0 -5px;
}
.s0:hover:not(:disabled) {
  translate: 0 -3px;
}
/* A card among the featured items stands in the pile inside its pearl metal frame. */
.figure.card.s0 { left: 10%; top: 21%; width: 56%; }
.figure.card:not(.s0) { width: 30%; }
.hand-foreground .figure.s0 {
  position: relative;
  inset: auto;
  grid-area: 1 / 1;
}
.hand-foreground .figure.card.s0 {
  width: 40%;
  justify-self: center;
}
.hand-foreground .figure.pile-leave-active {
  position: absolute;
  bottom: 0;
  pointer-events: none;
}
.card-face {
  display: block;
  aspect-ratio: 2 / 3;
  padding: 3%;
  box-sizing: border-box;
  border-radius: var(--radius-m);
  background: var(--frame-fill) var(--frame-at) / var(--frame-size);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 3px #fff, 0 12px 20px -14px rgba(var(--shadow-rgb), 0.6);
  transition: filter var(--dur-base);
}
.figure.card:not(.s0) .card-face {
  filter: brightness(0.92);
}
.figure.card:not(.s0):hover:not(:disabled) .card-face {
  filter: none;
}
.card-face img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: calc(var(--radius-m) - 3px);
}
.pile-enter-active,
.pile-leave-active {
  transition: opacity 320ms, translate 420ms var(--ease-out);
}
.pile-leave-active {
  z-index: 4;
}
.pile-enter-from {
  opacity: 0;
  translate: 12% -6%;
}
.pile-leave-to {
  opacity: 0;
  translate: -30% 6%;
}
.inspect-pill {
  position: absolute;
  z-index: 4;
  left: calc(var(--card-w) * 0.5);
  bottom: 10px;
  translate: -50% 4px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 10px 3px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.92);
  --paper: 0;
  box-shadow: 0 0 0 1.5px var(--pearl), 0 6px 14px -6px rgba(var(--shadow-rgb), 0.35);
  color: var(--night-ink);
  font: 800 var(--fs-caption)/1.2 var(--font);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-base), translate var(--dur-base) var(--ease-out);
}
.hero:hover .inspect-pill,
.hero:has(.s0:focus-visible) .inspect-pill {
  opacity: 1;
  translate: -50% 0;
}
.twinkle {
  position: absolute;
  z-index: 4;
  color: var(--pearl-ink);
  fill: var(--surface);
  stroke-width: 1.2;
  pointer-events: none;
}
.twinkle.top { top: -14px; left: -16px; }
.twinkle.side { top: 12px; left: 14px; }

/* As wide as the card: the sheet lies over the rest of the hand. */
.lineup {
  width: var(--card-w);
  display: flex;
  align-items: center;
  gap: 2px;
  padding-bottom: 8px;
}
.flip {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
}
.flip.next svg {
  rotate: 180deg;
}
.row {
  flex: 1;
  min-width: 0;
  display: flex;
  justify-content: center;
  gap: clamp(4px, 1.2cqw, 10px);
}
.mini {
  position: relative;
  flex: 0 1 46px;
  min-width: 0;
  width: auto;
  height: auto;
  aspect-ratio: 1;
  padding: 2px;
  box-sizing: border-box;
  border: 0;
  border-radius: var(--radius-s);
  background: var(--surface);
  --paper: 1;
  box-shadow: var(--shadow-paper);
  cursor: pointer;
  transition: transform var(--dur-base) var(--ease-out), box-shadow var(--dur-base);
}
.mini:hover:not(:disabled):not(.on) {
  transform: translateY(-2px);
}
.mini-art {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: calc(var(--radius-s) - 2px);
  background: var(--c-50);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  overflow: hidden;
}
.mini-art > * {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mini:not(.got) .mini-art {
  filter: var(--dim);
}
.mini.on {
  transform: translateY(-3px);
  box-shadow: 0 0 0 2px var(--pearl-deep), 0 6px 12px -6px rgba(var(--shadow-rgb), 0.5);
}
.mini.on .mini-art {
  filter: none;
  background: color-mix(in srgb, var(--holo-lilac) 18%, var(--surface));
  --paper: 1;
}
/* The turn of the item on show: when the bar is full the next one comes forward. */
.tick {
  position: absolute;
  left: 4px;
  right: 4px;
  bottom: -7px;
  height: 3px;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--pearl-deep), var(--holo-lilac));
  --paper: 0;
  color: var(--ground-ink, currentColor);
  transform-origin: 0 50%;
  animation: tick 7s linear both;
}
.hold .tick,
.pv .tick,
.soloing .tick,
.lineup:has(:focus-visible) .tick {
  animation-play-state: paused;
}
@keyframes tick {
  from { transform: scaleX(0); }
}

.info {
  position: relative;
  z-index: 2;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 0;
}
.title .ui-eyebrow {
  margin-bottom: 8px;
  font-size: 13px;
  letter-spacing: 0.22em;
}
h3 {
  margin: 0;
  font: 800 clamp(36px, 5.2cqw, 48px)/1.04 var(--font);
  letter-spacing: 0.03em;
}
/* Read out, not shown: the pool's name where its title lies on the poster, and the word before the time left. */
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.sheet {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  margin-left: calc(var(--stage-gap) * -1 - 18px);
  padding: 13px 18px 12px;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}
.meter :deep(.c-row:last-child) {
  padding-bottom: 2px;
}
/* Under the sheet, on the page itself: the limited cards this pool rates pass by as small pearl cards. */
.closet-strip {
  flex: none;
  min-width: 0;
  margin-left: calc(var(--stage-gap) * -1 - 18px);
  padding: 5px 0;
  overflow: hidden;
  scrollbar-width: none;
  /* The row dissolves at the two ends it passes off. */
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 28px, #000 calc(100% - 28px), transparent);
  mask-image: linear-gradient(90deg, transparent, #000 28px, #000 calc(100% - 28px), transparent);
}
.closet-strip::-webkit-scrollbar { display: none; }
.closet-strip.keyed,
.calm .closet-strip {
  overflow-x: auto;
}
.strip-track {
  display: flex;
  width: max-content;
  animation: strip-pass var(--marquee, 80s) linear infinite;
}
/* It keeps passing under the pointer and while the stage holds; only the keyboard walking it stops it. */
.keyed .strip-track,
.calm .strip-track {
  animation: none;
}
/* Covered or off screen it waits where it is, and goes on from there. */
.covered .strip-track {
  animation-play-state: paused;
}
.strip-group {
  flex: none;
  display: flex;
  gap: 9px;
  padding-right: 9px;
}
.strip-card {
  flex: none;
  width: 36px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  rotate: -2deg;
  transition: translate var(--dur-base) var(--ease-out), rotate var(--dur-base) var(--ease-out);
}
.strip-card:nth-child(even) {
  rotate: 2deg;
}
.strip-card .card-face {
  width: 100%;
  padding: 2px;
  border-radius: 7px;
  box-shadow: 0 0 0 2px #fff, 0 6px 10px -7px rgba(var(--shadow-rgb), 0.6);
}
.strip-card .card-face img {
  border-radius: 5px;
}
.strip-card:hover:not(:disabled),
.strip-card:focus-visible {
  translate: 0 -3px;
  rotate: 0deg;
}
.strip-card:focus-visible {
  outline: none;
}
.strip-card:focus-visible .card-face {
  box-shadow: 0 0 0 2px #fff, 0 0 0 4px var(--pearl-deep);
}
@keyframes strip-pass {
  to { transform: translateX(-50%); }
}
/* Behind the sheet, so only what rises over its top edge shows. */
.peek {
  --peek-w: clamp(64px, 11cqw, 92px);
  position: absolute;
  z-index: -1;
  right: 10px;
  bottom: calc(100% - var(--peek-w) * 0.08);
  width: var(--peek-w);
  height: calc(var(--peek-w) * 1.04);
  pointer-events: none;
}
.peek-bust {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  rotate: 7deg;
  filter: var(--contour) drop-shadow(0 2px 3px rgba(var(--shadow-rgb), 0.18));
}
.peek-enter-active {
  transition: translate 520ms var(--ease-pop);
}
.peek-leave-active {
  transition: translate 200ms var(--ease-in);
}
.peek-enter-from,
.peek-leave-to {
  translate: 0 100%;
}
.feature-slot {
  min-height: 70px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.feature {
  flex: 1;
  min-width: 0;
}
/* What is left of the pool's time, at the right end of the tags row, in the limited pools' pearl; it stays while the
 * featured items take turns. */
.time-left {
  flex: none;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  padding: 0 7px 0 5px;
  box-sizing: border-box;
  border-radius: 5px;
  background: color-mix(in srgb, var(--holo-lilac) 24%, var(--c-50));
  --paper: 1;
  color: var(--night-ink);
  font: 800 var(--fs-caption)/1 var(--font);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.time-left svg {
  color: var(--pearl-ink);
}
.tags {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  min-width: 0;
  white-space: nowrap;
}
.up {
  --tag-bg: var(--grad-pearl);
  --paper: 0;
  --tag-fg: var(--night);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px 2px 3px;
  line-height: 16px;
  font-size: var(--fs-label);
}
.up em {
  padding: 0 5px;
  border-radius: 4px;
  background: var(--night);
  --paper: 0;
  color: var(--holo-cream);
  font: 800 var(--fs-caption)/16px var(--font-latin);
  font-style: normal;
  letter-spacing: 0.08em;
}
.who {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-label);
  font-weight: 800;
}
.who i {
  width: 4px;
  height: 12px;
}
.series {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--fs-label);
  font-weight: 500;
  color: var(--ink-3);
}
.feature h4 {
  margin: 4px 0 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 clamp(20px, 2.8cqw, 26px)/1.22 var(--font);
  letter-spacing: 0.02em;
}
.owned {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-3);
}
.owned.yes {
  color: var(--coral-ink);
}
.feature-enter-active {
  transition: opacity 260ms, transform 360ms var(--ease-out);
}
.feature-leave-active {
  transition: opacity 140ms var(--ease-in), transform 140ms var(--ease-in);
}
.feature-enter-from {
  opacity: 0;
  transform: translateX(14px);
}
.feature-leave-to {
  opacity: 0;
  transform: translateX(-8px);
}

/* A showcased pool has no sheet: its scrapbook lies on the page with the item on show in front of it, and one line of
 * the pool under them. */
.sheet.has-show {
  padding: 0 0 0 18px;
  background: none;
  box-shadow: none;
}
.show-stage {
  position: relative;
  flex: 1 1 0;
  min-height: 110px;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
/* The item on show, at the scrapbook's foot, as large as the room holds, its desk on a soft shadow. */
.showcase {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 0 8px;
  box-sizing: border-box;
  border: 0;
  background: none;
  cursor: pointer;
}
.showcase.card {
  align-self: stretch;
}
/* The scrapbook: the member's cards as prints in a white border and her emotes as die-cut stickers. As the pool comes
 * on screen they come in one by one, each with a flash, while the PV plays; then now and then one catches the light. */
.memories {
  position: absolute;
  inset: 0;
  container-type: size;
  pointer-events: none;
}
.memory {
  position: absolute;
  rotate: var(--rot);
  opacity: 0;
}
.memory img {
  display: block;
  width: 100%;
}
.photo {
  width: min(25cqw, 31cqh);
  aspect-ratio: 2 / 3;
  padding: 4px;
  box-sizing: border-box;
  border-radius: 3px;
  background: #fff;
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 7px 14px -9px rgba(var(--shadow-rgb), 0.5), 0 0 0 0.5px rgba(var(--shadow-rgb), 0.08);
}
.photo img {
  height: 100%;
  object-fit: cover;
  border-radius: 1.5px;
}
/* The flash: white over the print as it comes, going off it. A sticker flashes by its own light (memory-in). */
.photo::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: #fff;
  --paper: 0;
  opacity: 0;
}
.sticker {
  width: min(14.5cqw, 18cqh);
}
.sticker img {
  height: auto;
  filter: var(--sticker);
}
.memories .memory {
  animation:
    memory-in 520ms var(--ease-out) var(--at) both,
    memory-glint var(--round) linear calc(var(--at) + 2.4s + var(--glint)) infinite;
}
.memories .photo::after {
  animation: memory-flash 560ms var(--ease-out) var(--at) both;
}
/* The light waits while the pointer is on the stage; all of it waits while the stage stops. */
.memories.hold .memory {
  animation-play-state: running, paused;
}
.memories.halt .memory,
.memories.halt .photo::after {
  animation-play-state: paused;
}
.calm .memories .memory {
  opacity: 1;
  animation: none;
}
.calm .memories .photo::after {
  animation: none;
}
@keyframes memory-in {
  from { opacity: 0; scale: 1.12; translate: 0 -6px; filter: brightness(1.8); }
  40% { opacity: 1; }
  to { opacity: 1; scale: 1; translate: 0 0; filter: brightness(1); }
}
@keyframes memory-flash {
  from { opacity: 0.92; }
  to { opacity: 0; }
}
@keyframes memory-glint {
  0%, 2.6%, 100% { filter: brightness(1); }
  1.1% { filter: brightness(1.28); }
}
.show-floor {
  position: relative;
  z-index: 1;
  flex: none;
  display: block;
}
.show-floor::before {
  content: "";
  position: absolute;
  left: 16%;
  right: 16%;
  bottom: -8px;
  height: 16px;
  border-radius: 50%;
  background: radial-gradient(closest-side, rgba(var(--shadow-rgb), 0.2), transparent);
}
.showcase:focus-visible {
  outline: 2px solid var(--c-500);
  outline-offset: 2px;
  border-radius: var(--radius-m);
}
.showcase-pet,
.showcase .card-face {
  z-index: 1;
  flex: none;
  transition: translate var(--dur-base) var(--ease-out);
}
.showcase-pet {
  pointer-events: none;
}
.showcase-pet :deep(.still) {
  filter: var(--sticker-lg);
}
.showcase .card-face {
  position: relative;
  height: 100%;
}
.showcase:hover:not(:disabled) .showcase-pet,
.showcase:hover:not(:disabled) .card-face {
  translate: 0 -3px;
}
.showcase .form-ring {
  z-index: 0;
  left: 50%;
  top: 55%;
  width: min(64%, 220px);
}
.show-enter-active {
  transition: opacity 260ms, translate 360ms var(--ease-out);
}
.show-leave-active {
  transition: opacity 140ms var(--ease-in);
}
.show-enter-from {
  opacity: 0;
  translate: 0 8px;
}
.show-leave-to {
  opacity: 0;
}

/* The two forms of the skin on show, as tactile rounded keys: the lit one is latched in pearl, a press holds the other. */
.forms {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
}
.form-key {
  --face: linear-gradient(180deg, #fff, var(--key-white-shade));
  --paper: 1;
  --lip: var(--c-200);
  --key-lip-h: 3px;
  --key-y: 0px;
  --lip-shadow: 0 4px 8px -3px rgba(var(--c-900-rgb), 0.22);
  position: relative;
  isolation: isolate;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 3px;
  padding: 6px 6px 5px;
  box-sizing: border-box;
  border: 0;
  border-radius: var(--radius-key);
  background: none;
  color: var(--ink-2);
  font: 800 var(--fs-label)/1.1 var(--font);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transform: translateY(var(--key-y));
  transition:
    transform var(--dur-release) var(--ease-spring),
    color var(--dur-base);
}
.form-key::before,
.form-key::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}
.form-key::before {
  z-index: -2;
  background: var(--lip);
  box-shadow: var(--lip-shadow);
  transform: translateY(var(--key-lip-h));
  transition:
    transform var(--dur-release) var(--ease-spring),
    box-shadow var(--dur-release) var(--ease-spring);
}
.form-key::after {
  z-index: -1;
  background: var(--face);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8);
}
.form-key:hover:not(:disabled):not(.on) {
  --face: #fff;
  --paper: 0;
  --key-y: -1px;
  color: var(--ink);
}
.form-key.on {
  --face: linear-gradient(180deg, #fff 35%, color-mix(in srgb, var(--holo-lilac) 16%, #fff));
  --paper: 0;
  --lip: var(--pearl-deep);
  --key-y: 2px;
  --key-lip-h: 1px;
  --lip-shadow: 0 2px 5px -2px rgba(var(--c-900-rgb), 0.2);
  color: var(--night-ink);
}
.form-key:active:not(:disabled) {
  --key-y: 3px;
  --key-lip-h: 0px;
  --lip-shadow: 0 1px 2px -1px rgba(var(--c-900-rgb), 0.2);
  transition-duration: var(--dur-press);
  transition-timing-function: ease-out;
}
.form-key:active:not(:disabled)::before {
  transition-duration: var(--dur-press);
  transition-timing-function: ease-out;
}
.form-key:disabled {
  --face: var(--c-100);
  --paper: 1;
  --lip: transparent;
  --key-y: 0px;
  --key-lip-h: 0px;
  --lip-shadow: none;
  color: var(--ink-3);
  cursor: default;
}
/* Fitted by height with bottom alignment so taller headwear and dragon horns are never cropped. */
.form-art {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  height: clamp(36px, 5.6cqh, 48px);
  padding: 4px 6px 0;
  box-sizing: border-box;
  border-radius: var(--radius-s);
  background: var(--c-50);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  overflow: hidden;
  transition: background var(--dur-base);
}
.form-art img {
  display: block;
  width: auto;
  height: 100%;
  max-width: 100%;
  object-fit: contain;
  object-position: 50% 100%;
  filter: var(--contour);
  transition: transform var(--dur-base) var(--ease-out);
}
.form-key:hover:not(:disabled) .form-art img {
  transform: translateY(-2px);
}
.form-key.on .form-art {
  background: linear-gradient(115deg, color-mix(in srgb, var(--holo-pink) 48%, #fff), color-mix(in srgb, var(--holo-lilac) 56%, #fff) 45%,
    color-mix(in srgb, var(--holo-mint) 48%, #fff) 80%, color-mix(in srgb, var(--holo-cream) 54%, #fff));
  --paper: 0;
}
.form-bridge {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.form-arrow {
  color: var(--ink-3);
  transition: color var(--dur-base), transform var(--dur-base) var(--ease-out);
}
.form-arrow.on {
  color: var(--pearl-ink);
  transform: translateX(2px);
}
.form-timer {
  display: block;
  width: 20px;
  height: 3px;
  border-radius: 2px;
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  overflow: hidden;
}
.form-timer i {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  background: var(--grad-pearl);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  transform: scaleX(0);
  transform-origin: 0 50%;
}
.form-timer.run i {
  animation: form-type var(--type-ms, 1900ms) linear forwards;
}
.hold .form-timer.run i,
.calm .form-timer.run i {
  animation-play-state: paused;
}
.form-timer.full i {
  transform: scaleX(1);
}
@keyframes form-type {
  to { transform: scaleX(1); }
}
/* On the night the form keys are as the pool keys on a key visual (.ui-tab.on-poster): a faint light over the dark,
 * lettered in white; the lit one white, lettered in the dark, on a lip of the title's fire. */
.banner-stage.night .form-key {
  --face: linear-gradient(180deg, rgb(255 255 255 / 0.16), rgb(255 255 255 / 0.07));
  --lip: rgb(0 0 0 / 0.55);
  --lip-shadow: 0 4px 10px -3px rgb(0 0 0 / 0.5);
  color: rgb(255 255 255 / 0.8);
}
.banner-stage.night .form-key::after {
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.22);
}
.banner-stage.night .form-key:hover:not(:disabled):not(.on) {
  --face: linear-gradient(180deg, rgb(255 255 255 / 0.22), rgb(255 255 255 / 0.1));
  color: #fff;
}
.banner-stage.night .form-key.on {
  --face: linear-gradient(180deg, #fff, #fff3ea);
  --paper: 0;
  --lip: color-mix(in srgb, #ff9646 60%, #fff);
  --lip-shadow: 0 2px 6px -2px rgb(0 0 0 / 0.6);
  color: #0a0a0b;
}
.banner-stage.night .form-art {
  background: rgb(255 255 255 / 0.07);
}
.banner-stage.night .form-key.on .form-art {
  background: linear-gradient(180deg, #f3f3f5, #dedde3);
}
.banner-stage.night .form-arrow {
  color: rgb(255 255 255 / 0.4);
}
.banner-stage.night .form-arrow.on {
  color: #ff9646;
}
.banner-stage.night .form-timer {
  background: rgb(255 255 255 / 0.12);
}
.banner-stage.night .form-timer i {
  background: linear-gradient(90deg, #ff7a2a, #ffc46e);
}

.meter {
  flex: 0 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.sheet:not(.has-forms):not(.has-show) .meter {
  flex: 1;
  justify-content: flex-end;
}
/* The featured items: how many are found, the pool's odds for them, and each one a standee on the paper. */
.lead {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-bottom: 8px;
}
.l-head {
  display: flex;
  align-items: baseline;
  gap: 3px;
  margin: 0;
  min-width: 0;
  white-space: nowrap;
}
.l-head > em {
  margin-right: 5px;
  font: 800 var(--fs-body)/1 var(--font);
  font-style: normal;
  color: var(--ink);
}
.l-head > b {
  font: 800 18px/1 var(--font-latin);
  color: var(--ink);
}
.l-head > i {
  font: 800 var(--fs-label)/1 var(--font-latin);
  font-style: normal;
  color: var(--ink-3);
}
/* A showcased pool's one line: its UP tag and the time left, how many of its items are found, and its odds. Short of
 * room the odds go first (the odds sheet has them), then the words of the UP tag, then the word before the count. */
.sheet.has-show .lead {
  container: line / inline-size;
}
.l-head.line {
  align-items: center;
}
.l-head.line .up,
.l-head.line .time-left {
  margin: 0 8px 0 0;
}
@container line (max-width: 360px) {
  .l-head.line .odds {
    display: none;
  }
}
@container line (max-width: 290px) {
  .l-head.line .up {
    padding-right: 3px;
  }
  .l-head.line .up-word {
    display: none;
  }
}
@container line (max-width: 235px) {
  .l-head.line > em {
    display: none;
  }
}
/* The pool's own odds for a row, a quiet tag at its right end. */
.odds {
  align-self: center;
  margin-left: auto;
  padding: 3px 7px;
  border-radius: var(--radius-s);
  background: var(--c-50);
  --paper: 1;
  color: var(--coral-ink);
  font: 800 var(--fs-caption)/1 var(--font);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.odds + .odds {
  margin-left: 4px;
}
.stands {
  display: flex;
  justify-content: space-between;
  gap: 6px;
}
.stand-key {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 0 0 6px;
  border: 0;
  background: none;
  color: var(--ink-2);
  font: inherit;
  cursor: pointer;
}
.stand-key:focus-visible {
  outline: 2px solid var(--c-500);
  outline-offset: 2px;
  border-radius: var(--radius-s);
}
.stand {
  position: relative;
  display: block;
  width: 62px;
  height: 62px;
}
.stand::before {
  content: "";
  position: absolute;
  left: 4%;
  right: 4%;
  bottom: 0;
  height: 12px;
  border-radius: 50%;
  background: var(--c-100);
  --paper: 1;
  box-shadow: 0 2px 0 var(--c-200), 0 3px 6px -2px rgba(var(--shadow-rgb), 0.22);
  transition: background var(--dur-base), box-shadow var(--dur-base);
}
.stand-bust,
.stand-card {
  position: relative;
  z-index: 1;
  display: block;
  width: 100%;
  height: calc(100% - 3px);
  transition: transform var(--dur-base) var(--ease-out);
}
.stand-bust {
  filter: var(--contour) drop-shadow(0 2px 2px rgba(var(--shadow-rgb), 0.18));
}
.stand-card {
  width: 36px;
  margin: 0 auto;
  padding: 2px;
  box-sizing: border-box;
  border-radius: 5px;
  overflow: hidden;
}
.stand-card img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 3px;
}
.stand-key:hover:not(:disabled) .stand-bust,
.stand-key:hover:not(:disabled) .stand-card,
.stand-key.on .stand-bust,
.stand-key.on .stand-card {
  transform: translateY(-4px);
}
.stand-key.on .stand::before {
  background: var(--c-400);
  --paper: 0;
  box-shadow: 0 2px 0 var(--c-500), 0 5px 10px -2px rgba(var(--c-500-rgb), 0.45);
}
.stand-name {
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 3px;
  font: 700 var(--fs-label)/1.3 var(--font);
  white-space: nowrap;
}
.stand-name > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.stand-name svg {
  flex: none;
  color: var(--ink-3);
}
.stand-key.done .stand-name svg {
  color: var(--c-600, var(--c-700));
}
.stand-key.on .stand-name {
  color: var(--ink);
  font-weight: 800;
}
/* The turn of the standee on show, under its name. */
.stand-key .tick {
  left: 22%;
  right: 22%;
  bottom: 0;
  background: var(--c-500);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.stands:has(:focus-visible) .tick {
  animation-play-state: paused;
}

@container panel (max-width: 820px) {
  .series {
    display: none;
  }
  .banner-stage {
    --stage-gap: 18px;
    padding-right: 18px;
  }
  .feature-hand {
    width: calc(var(--card-w) * 1.22);
  }
  .stand {
    width: 50px;
    height: 50px;
  }
  .peek {
    display: none;
  }
}
@container panel (max-width: 660px) {
  .banner-stage {
    flex-direction: column;
    align-items: center;
    gap: 18px;
    padding: 18px 16px 12px;
  }
  .feature-hand,
  .card-hand {
    --hero-h: 214px;
    --card-w: 150px;
  }
  .card-hand {
    align-self: center;
  }
  /* Over the full width, above the name: only its sides and its foot fade. */
  .feature-hand.spread {
    align-self: stretch;
    width: auto;
    min-height: 0;
    height: 250px;
  }
  .poster-spread {
    top: -18px;
    bottom: 0;
    left: -16px;
    right: -16px;
  }
  .poster-art {
    -webkit-mask-image: linear-gradient(90deg, transparent, #000 24px, #000 calc(100% - 24px), transparent);
    mask-image: linear-gradient(90deg, transparent, #000 24px, #000 calc(100% - 24px), transparent);
  }
  .poster-art img,
  .poster-art video {
    object-position: 50% 22%;
    -webkit-mask-image: linear-gradient(180deg, #000 70%, transparent);
    mask-image: linear-gradient(180deg, #000 70%, transparent);
  }
  .poster-art video {
    object-position: 50% 30%;
  }
  .feature-hand.wide {
    align-self: stretch;
    width: auto;
    height: auto;
    align-items: center;
    padding-top: 110px;
  }
  .wide-hero {
    width: min(300px, 80%);
  }
  /* A smaller title, in the middle of the band's foot. */
  .poster-title {
    left: 50%;
    bottom: 8px;
    width: min(230px, 64%);
    translate: -50% 0;
  }
  .poster-title.veiled {
    translate: -50% 8px;
  }
  .wash {
    left: 50%;
    transform: translateX(-50%);
    height: 300px;
    bottom: auto;
  }
  .info {
    width: 100%;
  }
  .sheet {
    margin-left: 0;
  }
  .show-stage {
    flex: none;
    height: 150px;
  }
  .memories {
    display: none;
  }
}
/* A key visual's pool with no 衣橱 row under its own items: a low paper at the column's foot, so the picture shows above
 * it; the two forms side by side, the standees under them. What is owned the standees tell. */
.sheet.roomy {
  flex: none;
  margin-top: auto;
  justify-content: flex-start;
  gap: 10px;
  padding-bottom: 10px;
  /* Frosted over the key visual, which shows through it. */
  background: color-mix(in srgb, var(--surface) 72%, transparent);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  backdrop-filter: blur(16px) saturate(1.15);
}
/* Over 锚定黎明's key visual the paper takes the picture's violet for the coral (it is drawn from its mist,
 * --poster-mist), and on the light paper a cooler ink: the two do not mix. 好戏开场's red keeps the coral. */
.banner-stage.wide:not(.circus) .sheet {
  --c-50: #F6F3FF;
  --c-100: #ECE7FF;
  --c-200: #DCD3FC;
  --c-300: #C7BAF7;
  --c-400: #AE9CF0;
  --c-500: #9682E6;
  --c-600: #7F69D8;
  --c-700: #6550BD;
  --c-800: #4E3C99;
  --c-900: #2B2459;
  --c-500-rgb: 150, 130, 230;
  --c-900-rgb: 43, 36, 89;
  --key-white-shade: #F8F6FF;
}
:root:not([data-theme]) .banner-stage.wide:not(.circus) .sheet {
  --ink: #29223F;
  --ink-2: #574F73;
  --ink-3: #6F688C;
  color: var(--ink);
}
.sheet.roomy .feature-slot {
  min-height: 0;
}
.sheet.roomy .owned {
  display: none;
}
.sheet.roomy .form-art {
  height: clamp(40px, 8cqh, 58px);
  padding: 5px 8px 0;
}
.sheet.roomy .lead {
  padding-bottom: 0;
}
.sheet.roomy .stand {
  width: 50px;
  height: 50px;
}
/* A shorter panel: the forms and the standees give way before the last row slips under the action bar. */
@container panel (max-height: 700px) {
  .form-art {
    height: 36px;
  }
  .stand {
    width: 48px;
    height: 48px;
  }
  .feature-slot {
    min-height: 64px;
  }
}
@container panel (max-height: 600px) {
  .form-art {
    height: 38px;
  }
  .sheet.roomy {
    gap: 6px;
  }
  .sheet.roomy .form-art {
    height: 38px;
    padding-top: 4px;
  }
  .sheet.roomy .stand {
    width: 40px;
    height: 40px;
  }
  .stand {
    width: 38px;
    height: 38px;
  }
  .lead {
    padding-bottom: 8px;
  }
}
</style>
