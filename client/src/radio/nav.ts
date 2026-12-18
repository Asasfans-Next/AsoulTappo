// Where the radio page is (panel/radio/RadioPage.vue): one of its five tabs, and over it the detail pages opened from
// there, one on top of the other. It stays while the panel shows other pages. Also the panel's own layers over the
// page (now playing, the queue, the settings), which the desk never hears of.
import { reactive } from "vue";

export type RadioTab = "home" | "songs" | "sessions" | "playlists" | "mine";
export type RadioDetailKind = "session" | "work" | "playlist" | "personal" | "shared" | "member";
export interface RadioDetail { kind: RadioDetailKind; id: string }

/** What the catalog tab starts from when another page sends it there (a search, a genre, a mood). */
export interface SongsPreset {
  q?: string;
  scope?: "all" | "title" | "artist" | "stream";
  genre?: string;
  mood?: string;
  playable?: boolean;
  sort?: "newest" | "oldest" | "hot" | "duration";
}

export const radioNav = reactive({
  tab: "home" as RadioTab,
  stack: [] as RadioDetail[],
  /** Set with a new `presetId` each time; the catalog tab applies it once. */
  songsPreset: null as SongsPreset | null,
  presetId: 0,
  mineView: "favorites" as "favorites" | "recent",
});

export const radioLayers = reactive({ nowPlaying: false, queue: false, settings: false });

export const TABS: readonly { id: RadioTab; label: string }[] = [
  { id: "home", label: "推荐" },
  { id: "songs", label: "曲库" },
  { id: "sessions", label: "场次" },
  { id: "playlists", label: "歌单" },
  { id: "mine", label: "我的" },
];

/** The key of what the page shows now, under which it keeps its scroll position. */
export function radioViewKey(): string {
  const top = radioNav.stack.at(-1);
  return top ? `${radioNav.stack.length}:${top.kind}:${top.id}` : radioNav.tab;
}

export function openRadioTab(tab: RadioTab, preset?: SongsPreset): void {
  radioNav.stack = [];
  radioNav.tab = tab;
  if (tab === "songs" && preset) {
    radioNav.songsPreset = preset;
    radioNav.presetId++;
  }
  radioLayers.nowPlaying = false;
  radioLayers.queue = false;
}

export function openRadioMine(view: "favorites" | "recent"): void {
  radioNav.mineView = view;
  openRadioTab("mine");
}

/** A detail page over what is shown; the same one again on top is not stacked twice. */
export function openRadioDetail(kind: RadioDetailKind, id: string): void {
  const top = radioNav.stack.at(-1);
  if (!(top?.kind === kind && top.id === id)) radioNav.stack.push({ kind, id });
  radioLayers.nowPlaying = false;
  radioLayers.queue = false;
}

export function radioBack(): void {
  radioNav.stack.pop();
}
