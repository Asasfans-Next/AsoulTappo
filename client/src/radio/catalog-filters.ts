import {
  SONG_GENRES, SONG_LANGUAGES, SONG_MOODS, type MemberName, type SongsFacetsResponse,
} from "../fm/asfm";
import { ORDERED_MEMBERS, FILTER_VERSION_TYPES, DEFAULT_SONGS_FILTER, songYears, type SongsFilterState } from "../fm/songs-state";
import type { SongsPreset } from "./nav";
import { VERSION_TYPE_LABELS } from "./trackText";

export function presetFilters(preset: SongsPreset | null): SongsFilterState {
  return {
    ...DEFAULT_SONGS_FILTER,
    q: preset?.q?.trim() ?? "",
    scope: preset?.scope ?? "all",
    sort: preset?.sort ?? "newest",
    playableOnly: preset?.playable ?? false,
    mood: SONG_MOODS.find((value) => value === preset?.mood) ?? null,
    genre: SONG_GENRES.find((value) => value === preset?.genre) ?? null,
  };
}

export function toggleMember(members: readonly MemberName[], name: MemberName): MemberName[] {
  return ORDERED_MEMBERS.filter((member) => member === name ? !members.includes(member) : members.includes(member));
}

export function rankByCount<T extends string>(values: readonly T[], counts?: Record<string, number>, last?: T) {
  return values.map((value) => ({ value, count: counts ? counts[value] ?? 0 : undefined }))
    .sort((a, b) => Number(a.value === last) - Number(b.value === last) || (b.count ?? 0) - (a.count ?? 0));
}

export const moodOptions = (facets?: SongsFacetsResponse) => rankByCount(SONG_MOODS, facets?.byMood);
export const genreOptions = (facets?: SongsFacetsResponse) => rankByCount(SONG_GENRES, facets?.byGenre, "其他");

export const PANEL_FILTER_DEFAULTS = {
  year: null, language: null, versionType: null, source: null, singing: "any", hideGraduated: false,
  memberMode: "any", studioOnly: false, hasBiliOnly: false, hasLyricsOnly: false,
} satisfies Partial<SongsFilterState>;

export function countPanelFilters(state: SongsFilterState): number {
  return [state.year, state.language, state.versionType, state.source].filter((value) => value !== null).length
    + Number(state.singing !== "any") + Number(state.hideGraduated)
    + Number(state.members.length > 1 && state.memberMode === "all")
    + Number(state.studioOnly) + Number(state.hasBiliOnly) + Number(state.hasLyricsOnly);
}

interface PanelChoice {
  label: string;
  selected: boolean;
  patch: Partial<SongsFilterState>;
}

const ONLY = [
  { key: "studioOnly", label: "录音室版", total: "studioTotal" },
  { key: "hasBiliOnly", label: "有视频", total: "biliLinkedTotal" },
  { key: "hasLyricsOnly", label: "有歌词", total: "lyricsTotal" },
] as const;

// Keep selected chips visible even if the other filters reduce their count to zero.
export function panelChoices(f: SongsFilterState, facets: SongsFacetsResponse | undefined, currentYear: number) {
  const years = facets ? facets.byYear.filter(({ count }) => count > 0).map(({ year }) => year).sort((a, b) => b - a)
    : songYears(currentYear);
  if (f.year !== null && !years.includes(f.year)) years.unshift(f.year);

  const singing: PanelChoice[] = [
    { label: "独唱", selected: f.singing === "solo", patch: { singing: f.singing === "solo" ? "any" : "solo" } },
    { label: "合唱", selected: f.singing === "chorus", patch: { singing: f.singing === "chorus" ? "any" : "chorus" } },
  ];
  if (f.members.length > 1) {
    singing.push({
      label: "选中的成员同时参与", selected: f.memberMode === "all",
      patch: { memberMode: f.memberMode === "all" ? "any" : "all" },
    });
  }
  singing.push({ label: "不含毕业成员", selected: f.hideGraduated, patch: { hideGraduated: !f.hideGraduated } });

  return [
    { label: "年份", options: years.map((year) => ({
      label: String(year), selected: f.year === year, patch: { year: f.year === year ? null : year },
    })) },
    { label: "语种", options: SONG_LANGUAGES.filter((lang) => !facets || lang === f.language || facets.byLanguage[lang] > 0)
      .map((lang) => ({ label: lang, selected: lang === f.language, patch: { language: lang === f.language ? null : lang } })) },
    { label: "演唱", options: singing },
    { label: "版本", options: FILTER_VERSION_TYPES.filter((type) => !facets || type === f.versionType || facets.byVersionType[type] > 0)
      .map((type) => ({
        label: VERSION_TYPE_LABELS[type], selected: type === f.versionType, patch: { versionType: type === f.versionType ? null : type },
      })) },
    { label: "只看", options: ONLY.filter(({ key, total }) => !facets || f[key] || facets[total] > 0)
      .map(({ key, label }) => ({ label, selected: f[key], patch: { [key]: !f[key] } })) },
  ] satisfies { label: string; options: PanelChoice[] }[];
}
