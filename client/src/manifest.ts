// Typed access to the generated asset manifest (scripts/build_assets.py -> src/data/manifest.json)
// plus the resolver for its two asset reference schemes:
//   bundle:<path>  shipped inside the client (public/assets/<path>)
//   pack:<path>    downloaded on demand from the CDN or the room server; bundled under /packs in the standalone edition
import raw from "./data/manifest.json";
import packHashes from "./data/pack-hashes.json";
import { STANDALONE } from "./edition";

/** `limited` is the 衣橱 cards' tier: static portraits in a tier of their own, with no pity. */
export type Rarity = "common" | "uncommon" | "rare" | "limited" | "epic" | "skin" | "legendary";
export const RARITY_ORDER: Rarity[] = ["common", "uncommon", "rare", "limited", "epic", "skin", "legendary"];

export interface ManifestCharacter { id: string; name: string; color: string }
export interface ManifestCard {
  id: string;
  name: string;
  series: string;
  sub: string | null;
  characters: string[];
  rarity: Rarity;
  tier: "big" | "small" | "normal";
  thumb: string;
  full: string;
  video: string | null;
  /** The video is one still picture over the card's sound. */
  still: boolean;
  /** The release that ships the card, for cards newer than the first ones. */
  since?: string;
  /** Set on a card with a holo version (镭射款), an item of its own: holo:<card id>. */
  holo?: ManifestHolo;
}
/** Shading of a holo version, from the official shine_effect_config (see src/holo/shader.ts). */
export interface HoloShine {
  laserIntensity: number;
  skinProtection: number;
  clothBoost: number;
  hueStart: number;
  hueRange: number;
}
/** `mask` is white where the foil goes; `since` is the release that ships the holo versions. */
export interface ManifestHolo { mask: string; shine: HoloShine; since: string }
export interface ThemeIcon { n: string; s: string }
export interface ManifestTheme {
  id: string;
  name: string;
  characters: string[];
  default: boolean;
  pack: string | null;
  cover: string;
  preview: string | null;
  /** null for the default (starter) theme */
  rarity: Rarity | null;
  colors: { accent: string; tint: string; headFg?: string; tabFg?: string };
  icons: Record<string, ThemeIcon>;
  parts: {
    headBg?: string;
    tabBg?: string;
    banner?: string;
    backgrounds?: string[];
    thumbup?: string;
    loading?: string;
  };
}
export interface ManifestEmote { key: string; name: string; img: string; thumb?: string; animated?: boolean }
export interface ManifestEmoteSet {
  id: string;
  name: string;
  /** A member, or 阿草 for the scratch card set. */
  character: string;
  rarity: Rarity;
  /** Set on a set won elsewhere than resonance: never in the pool, never crafted. */
  source?: "scratch";
  /** The release that ships the set, for sets newer than the first ones: the server keeps them from older clients. */
  since?: string;
  emotes: ManifestEmote[];
}
export interface ManifestAccessory {
  id: string;
  name: string;
  /** figure: static; anim: animated loop */
  kind: "figure" | "anim";
  slot: "head" | "desk";
  characters: string[];
  rarity: Rarity;
  img: string;
}
export interface ManifestDecor {
  id: string;
  kind: "frame" | "badge";
  name: string;
  img: string;
  unlock: { series: string; min: number };
}
export interface ManifestSeries { id: string; name: string; total: number }
/**
 * A name plate besides the big hidden cards: worn once every emote of `emoteSet`, or every card of `series`, is
 * owned. A series plate plays its own `video` (`poster` is its first frame, `still` that frame at full size;
 * `aspect` is height over width).
 */
export type ManifestPlate = { id: string; name: string } & (
  | { emoteSet: string; series?: undefined }
  | { series: string; emoteSet?: undefined; video: string; poster: string; still: string; aspect: number }
);
export type PhotoKind = "solo" | "duo" | "group";
/** A photocard (官周小卡). A solo card also comes signed, an item of its own (src/photocards.ts). */
export interface ManifestPhotocard { id: string; kind: PhotoKind; characters: string[]; wide?: boolean; hidden?: boolean }
/** Photocards sold together; card ids are unique within a series. `event` is what the cards were made for. */
export interface ManifestPhotoSeries { id: string; name: string; event: string; signed?: boolean; cards: ManifestPhotocard[] }
/**
 * A poster put together piece by piece (海报拼图): `cols × rows` pieces, numbered row by row from the top left. `width` and
 * `height` are the pixels of `image`. Each of `signs` is a photocard signature of the series' art laid over it, `box`
 * in poster pixels: left, top, width, height. Completing it grants the item poster:<id>.
 */
export interface ManifestPoster {
  id: string;
  name: string;
  members: string[];
  image: string;
  thumb: string;
  width: number;
  height: number;
  cols: number;
  rows: number;
  signs: ManifestPosterSign[];
}
export interface ManifestPosterSign { series: string; member: string; box: [number, number, number, number] }
export interface Manifest {
  version: number;
  characters: ManifestCharacter[];
  rarities: Record<Exclude<Rarity, "skin">, { name: string }>;
  defaultTheme: string;
  themes: ManifestTheme[];
  series: ManifestSeries[];
  cards: ManifestCard[];
  emoteSets: ManifestEmoteSet[];
  decor: ManifestDecor[];
  accessories: ManifestAccessory[];
  starter: { emotes: string[]; theme: string };
  /** `name` is the id (folder, save item, room field); `title` replaces it on screen; `series` overrides the folder's series; `since` is the release that ships it. */
  skins: { name: string; member: string; title?: string; series?: string; since?: string }[];
  plates: ManifestPlate[];
  photocards: ManifestPhotoSeries[];
  /** Missing from manifests before posters. */
  posters?: ManifestPoster[];
}

// The standalone installation has neither the online card shelf nor the poster pool and their artwork.
const bundled = raw as unknown as Manifest;
export const manifest: Manifest = STANDALONE ? { ...bundled, photocards: [], posters: [] } : bundled;

const cardIndex = new Map(manifest.cards.map((c) => [c.id, c]));
const emoteIndex = new Map(manifest.emoteSets.flatMap((s) => s.emotes.map((e) => [e.key, e] as const)));
const decorIndex = new Map(manifest.decor.map((d) => [d.id, d]));
const emoteSetIndex = new Map(manifest.emoteSets.flatMap((s) => s.emotes.map((e) => [e.key, s] as const)));

export const getCard = (id: string) => cardIndex.get(id);
export const getEmote = (key: string) => emoteIndex.get(key);
export const emoteCover = (key: string) => { const emote = getEmote(key); return emote?.thumb ?? emote?.img; };
export const getDecor = (id: string | null | undefined) => (id ? decorIndex.get(id) : undefined);
/** The emote set an emote key belongs to. */
export const getEmoteSet = (key: string) => emoteSetIndex.get(key);
export const getTheme = (id: string) =>
  manifest.themes.find((t) => t.id === id) ?? manifest.themes.find((t) => t.id === manifest.defaultTheme)!;
/** Member a character or skin name belongs to: 贝拉山海经 -> 贝拉. */
export const memberOf = (name: string) =>
  manifest.characters.find((c) => name.startsWith(c.name))?.name ?? name;

const skinIndex = new Map(manifest.skins.map((s) => [s.name, s]));
/** What the screen calls a character or skin: a skin's title when it has one, else its name. */
export const skinTitle = (name: string) => skinIndex.get(name)?.title ?? name;
/** Collection a skin belongs to: `series` when overridden in the manifest, else the folder name past the member. */
export const skinSeries = (name: string) => skinIndex.get(name)?.series ?? name.slice(memberOf(name).length);

export const characterColor = (name: string) =>
  manifest.characters.find((c) => c.name === memberOf(name))?.color ?? "#ff6b9d";

export function packHash(path: string): string | undefined {
  // Not Object.hasOwn: WebKit before Safari 15.4 (macOS 10.15 and 11) lacks it, and asset.ts asks at load time.
  return Object.prototype.hasOwnProperty.call(packHashes, path) ? (packHashes as Record<string, string>)[path] : undefined;
}

/** Resolve a `bundle:` / `pack:` reference to a URL. */
export function resolveAsset(ref: string | null | undefined, serverBase: string, appBase = "/", packBase = ""): string {
  if (!ref) return "";
  const i = ref.indexOf(":");
  const scheme = ref.slice(0, i);
  const path = ref.slice(i + 1);
  if (scheme === "bundle") return `${appBase.replace(/\/?$/, "/")}assets/${path}`;
  if (scheme === "pack") {
    if (STANDALONE) return `${appBase.replace(/\/?$/, "/")}packs/${path}`;
    // On the CDN each file sits under the start of its SHA-256 (scripts/publish_cdn.py), so a changed file has a
    // new URL; the room server gets the hash as ?v= for the same reason. A file this build has no hash for comes
    // from the room server under its plain path.
    const hash = packHash(path);
    if (hash && packBase) return `${packBase.replace(/\/+$/, "")}/${hash}/${path}`;
    return serverBase ? `${serverBase.replace(/\/+$/, "")}/packs/${path}${hash ? `?v=${hash}` : ""}` : "";
  }
  return ref;
}
