// What the photocards of a series look like: the pictures and finishes of every card, its colours, the members'
// signatures. The list of cards is the manifest's; templates, places and signatures are the series' cards.json
// (card/workflow, local notes). Nothing here draws.
import { STANDALONE } from "../edition";
import { manifest, type PhotoKind } from "../manifest";
import type { Vec2, Vec3, Vec4 } from "./gl";

interface Tint { dark: Vec3; lit: Vec3 }
/** What the cards of a member, a pair or the group have in common. */
interface Template {
  look?: "gift" | "embossed";
  matEach?: boolean;
  /** In texels; the short side is 1080. */
  size: Vec2;
  /** The name of its back: several templates share one. */
  back: string;
  /** Set when the signer and the back have different names. */
  signer?: string;
  /** The front's deep foil, and the back's lettering. */
  foil: Tint;
  print: Tint;
}
/** The stage of a series' key visual. Places are parts of the picture, colours 0 to 1. */
export interface StageLook {
  /** What it is shaded with. */
  dark: Vec3;
  /** What it whitens through on its way into the page's paper: its own light, so no other colour comes between. */
  mist: Vec3;
  /** The ground it stands on, from top to bottom. */
  ground: readonly [Vec3, Vec3];
  /** The colour of its light, and where its lamps are. */
  light: Vec3;
  lamps: readonly Vec2[];
  /** The members from left to right as they stand in it; Bella, Eileen and Diana where it does not say. */
  members?: readonly string[];
  /** The table a box of the series is opened on, where it is not the first series' violet (TABLE): the hue of its glow
   *  and shade (largest channel 1), its lamps' beams, and the light a card is looked at under. */
  table?: TableLook;
}
export interface TableLook { tint: Vec3; ray: Vec3; pale: Vec3 }
/** The first series' table, and what one says nothing of has. */
export const TABLE: TableLook = { tint: [0.74, 0.62, 1], ray: [0.6, 0.54, 1], pale: [0.86, 0.84, 0.94] };
/** What a series looks like as a whole. */
export interface SeriesLook {
  /** The colour of its box's board, and of the same board where it is rubbed. */
  box: Vec3;
  /** Depth of the physical carton, in millimetres. Defaults to 38. */
  boxDepthMm?: number;
  rub: Vec3;
  /** The light behind it on the page, as CSS has it. */
  wash: string;
  /** Set for a series with a key visual. */
  stage?: StageLook;
}
interface Sheet {
  look: SeriesLook;
  templates: Record<string, Template>;
  /** Who stands where on a card of several, from left to right. */
  stand: Record<string, string[]>;
  /** By member: its place on the card in texels, the milliseconds it takes to write, the pen's path. */
  signs: Record<string, { box: Vec4; ms: number; tip: (Vec2 | null)[] }>;
}

/** A side of a card: what is printed on it, and its finishes. */
export type SideArt = readonly [base: string, mat: string];
export interface SignArt {
  member: string;
  url: string;
  /** Its place on the card in texels: left, top, width, height. */
  box: Vec4;
  /** The same, as parts of the card. */
  uv: Vec4;
  /** How long it takes to write. */
  ms: number;
  /** Where the pen is, in texels, at even steps of that time. A lift is null. */
  tip: readonly (Vec2 | null)[];
}
export interface CardInfo extends Template {
  series: string;
  id: string;
  kind: PhotoKind;
  characters: readonly string[];
  /** Who is on it, from left to right. */
  stand: readonly string[];
  /** It lies on its side. */
  land: boolean;
  /** The colours lie the way the members stand. */
  tones: readonly Vec3[];
  /** The colours of the light its bag holds. */
  light: readonly Vec3[];
  front: SideArt;
  behind: SideArt;
  /** Set on a signed card. */
  signed?: SignArt;
}
/** A series' key visual (card/workflow/stage.py): the page stands on it. */
export interface StageArt {
  id: string;
  look: StageLook;
  /** The key visual from sharp to the blur it has behind the box, as it is while nothing moves. */
  focus: readonly string[];
  /** The stage alone in each of those. */
  stages: readonly string[];
  /** In each, the pieces that stand on the stage, cut out and laid side by side: their colour multiplied by how much
   *  of each place they cover. */
  sheets: readonly string[];
  /** How much they cover, on the same sheets. */
  covers: readonly string[];
  /** How near the stage (red), the members beside Diana (green) and Diana (blue) are. */
  depth: string;
  pieces: StagePieces;
  /** The event's title. */
  title: string;
}
/** Where a key visual's pieces lie (card/workflow/stage.py), from the back. */
export interface StagePieces {
  /** How large the sheet is, in sizes of the picture. */
  sheet: Vec2;
  cuts: readonly {
    name: string;
    /** Where it is cut out of the picture, and where it lies on the sheet: left, top, width, height, in parts of each. */
    in: Vec4;
    on: Vec4;
    /** How near it is: how much of each of the depth's channels, and how much besides. */
    near: Vec4;
  }[];
}
export interface SeriesArt {
  id: string;
  look: SeriesLook;
  /** null for a series without a key visual: its page is paper. */
  stage: StageArt | null;
  /** What is printed on its box. */
  boxInk: string;
  /** The colours its box is printed in, laid out as [boxInk]; a box without one is all `look.box`. */
  boxGround?: string;
  /** In the manifest's order. */
  cards: readonly CardInfo[];
  signs: Readonly<Record<string, SignArt>>;
  card(id: string): CardInfo | undefined;
  /** The signed version of a solo card. */
  signed(id: string): CardInfo | undefined;
}

const files: Record<string, string> = STANDALONE ? {} : import.meta.glob<string>("../assets/photocards/*/{front,back,mat,sign,thumb,shop}/*.webp",
  { eager: true, query: "?url", import: "default" });
const inks: Record<string, string> = STANDALONE ? {} : import.meta.glob<string>("../assets/photocards/*/box.webp",
  { eager: true, query: "?url", import: "default" });
const grounds: Record<string, string> = STANDALONE ? {} : import.meta.glob<string>("../assets/photocards/*/box-ground.webp",
  { eager: true, query: "?url", import: "default" });
const sheets: Record<string, Sheet> = STANDALONE ? {} : import.meta.glob<Sheet>("../assets/photocards/*/cards.json", { eager: true, import: "default" });
const stages: Record<string, string> = STANDALONE ? {} : import.meta.glob<string>("../assets/photocards/*/{stage/*,title}.webp",
  { eager: true, query: "?url", import: "default" });
const layouts: Record<string, StagePieces> = STANDALONE ? {} : import.meta.glob<StagePieces>("../assets/photocards/*/stage/layout.json", { eager: true, import: "default" });
const opening: Record<string, string> = STANDALONE ? {} : import.meta.glob<string>("../assets/photocards/open/*.webp",
  { eager: true, query: "?url", import: "default" });

/** The pictures every series shares: the room foil mirrors, a soft shadow. */
export const OPEN_ART = {
  room: opening["../assets/photocards/open/room.webp"],
  shadow: opening["../assets/photocards/open/shadow.webp"],
};

const fileOf = (id: string, path: string): string | undefined => files[`../assets/photocards/${id}/${path}.webp`];
/** The shelf as it stands, and the box alone (card/workflow/poster.cjs). */
export const seriesPoster = (id: string): string | undefined => fileOf(id, "shop/poster");
export const seriesMini = (id: string): string | undefined => fileOf(id, "shop/mini");
/** A card's small picture, for the spread. */
export const cardThumb = (info: { series: string; id: string }): string | undefined => fileOf(info.series, `thumb/${info.id}`);

/** Members, as the art names them. */
const MEMBERS: Record<string, string> = { 嘉然: "diana", 贝拉: "bella", 乃琳: "eileen", 心宜: "fiona", 思诺: "gladys" };
const TONES: Record<string, Vec3> = {
  fiona: [0.98, 0.59, 0.77], gladys: [0.69, 0.55, 0.91],
  diana: [0.98, 0.66, 0.77], bella: [0.98, 0.58, 0.52], eileen: [0.55, 0.68, 0.98],
};
const GOLD_TONE: Vec3 = [1.0, 0.84, 0.5];
// As light the colours are deeper, or over silver they would all be nearly white. A signed card's is gold alone.
const deep = (t: Vec3): Vec3 => {
  const most = Math.max(...t);
  return [(t[0] / most) ** 1.8, (t[1] / most) ** 1.8, (t[2] / most) ** 1.8];
};
const STANDING = ["bella", "eileen", "diana"];
/** What the stage's lamps do for a kind of card: the colours of the members of [look] from left to right as they stand
 *  there, one lamp at a time, two, or all; gold for the signed. */
export function memberLight(kind: PhotoKind | "sign", look?: StageLook): { tones: readonly Vec3[]; turns: 1 | 2 | 3 } {
  if (kind === "sign") return { tones: [deep(GOLD_TONE)], turns: 3 };
  const tones = (look?.members ?? STANDING).flatMap((m) => (TONES[m] ? [deep(TONES[m])] : []));
  const all = tones.length ? tones : STANDING.map((m) => deep(TONES[m]!));
  // Two of two members are all of them.
  return { tones: all, turns: kind === "solo" ? 1 : kind === "duo" && all.length > 2 ? 2 : 3 };
}
const templateOf = (card: string) => card.replace(/-\d+$/, "");

/** Further apart than this, in texels, the pen was lifted and set down somewhere else. */
export const LIFT = 90;
/** The pen's path is measured at this many even steps of its time, as the first series' signatures have it: a path
 *  given at finer steps would count every small turn and come out longer than it looks. */
const PATH_STEPS = 120;
/** Texels a millisecond: no signature is written slower than this. The first series' slowest writes about it. */
export const PEN_PACE = 2;
/** How far the pen goes on the card while it writes, in texels, the way into the air left out. */
export function penPath(tip: readonly (Vec2 | null)[]): number {
  const last = tip.length - 1, steps = Math.min(PATH_STEPS, last);
  let sum = 0;
  for (let i = 1; i <= steps; i++) {
    const a = tip[Math.round(((i - 1) * last) / steps)], b = tip[Math.round((i * last) / steps)];
    const d = a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : LIFT;
    if (d < LIFT) sum += d;
  }
  return sum;
}
/** How long a signature takes to write: its own time, but at least [PEN_PACE]. A signature recorded at the pace of its
 *  original drawing is sped up to it, so one member's is written about as fast as another's. */
export const writeMs = (ms: number, tip: readonly (Vec2 | null)[]): number => Math.min(ms, Math.ceil(penPath(tip) / PEN_PACE));

function stageOf(id: string, look: StageLook | undefined): StageArt | null {
  const url = (path: string): string | undefined => stages[`../assets/photocards/${id}/${path}.webp`];
  const focus: string[] = [];
  for (let i = 0, f = url("stage/0"); f; f = url(`stage/${++i}`)) focus.push(f);
  const each = (name: string) => focus.map((_, i) => url(`stage/${name}-${i}`)).filter((u): u is string => !!u);
  const alone = each("stage"), sheets = each("layers"), covers = each("cover");
  const depth = url("stage/depth"), title = url("title"), pieces = layouts[`../assets/photocards/${id}/stage/layout.json`];
  const whole = [alone, sheets, covers].every((l) => l.length === focus.length);
  return look && focus.length > 1 && whole && depth && pieces && title
    ? { id, look, focus, stages: alone, sheets, covers, depth, pieces, title } : null;
}

function build(id: string): SeriesArt | null {
  const series = manifest.photocards.find((s) => s.id === id);
  const sheet = sheets[`../assets/photocards/${id}/cards.json`];
  if (!series || !sheet) return null;
  const url = (path: string) => fileOf(id, path)!;
  const signs: Record<string, SignArt> = {};
  for (const [member, s] of Object.entries(sheet.signs)) {
    const uv: Vec4 = [s.box[0] / 1080, s.box[1] / 1720, s.box[2] / 1080, s.box[3] / 1720];
    signs[member] = { member, url: url(`sign/${member}`), box: s.box, uv, ms: writeMs(s.ms, s.tip), tip: s.tip };
  }
  const cards: CardInfo[] = [];
  for (const { id: card, kind, characters } of series.cards) {
    const name = sheet.templates[card] ? card : templateOf(card);
    const t = sheet.templates[name];
    if (!t) continue;
    const stand = sheet.stand[card] ?? characters.map((c) => MEMBERS[c]);
    const tones = stand.map((k) => TONES[k]);
    cards.push({
      series: id, id: card, kind, characters, stand, ...t, land: t.size[0] > t.size[1], tones, light: tones.map(deep),
      front: [url(`front/${card}`), url(`mat/front-${t.matEach ? card : name}`)],
      behind: [url(`back/${t.back}`), url(`mat/back-${t.back}`)],
    });
  }
  const signedCards = new Map<string, CardInfo>();
  if (series.signed !== false) {
    for (const c of cards) {
      const sign = signs[c.signer ?? c.back];
      if (c.kind === "solo" && sign) signedCards.set(c.id,
        { ...c, signed: sign, tones: [GOLD_TONE, ...c.tones], light: [deep(GOLD_TONE)] });
    }
  }
  const plain = new Map(cards.map((c) => [c.id, c]));
  return {
    id, look: sheet.look, stage: stageOf(id, sheet.look.stage), boxInk: inks[`../assets/photocards/${id}/box.webp`]!,
    boxGround: grounds[`../assets/photocards/${id}/box-ground.webp`], cards, signs,
    card: (card) => plain.get(card), signed: (card) => signedCards.get(card),
  };
}

const built = new Map<string, SeriesArt | null>();
/** A series' art; null in a build that lacks it. */
export function seriesArt(id: string): SeriesArt | null {
  let art = built.get(id);
  if (art === undefined) built.set(id, art = build(id));
  return art;
}
