import { VERSION_TYPES, type PerformanceDTO, type SongSort, type VersionType, type WorkDetailDTO } from "../fm/asfm";
import { VERSION_TYPE_LABELS } from "./trackText";

export const VERSION_SORT_OPTIONS = [
  { id: "newest", label: "最近在前" },
  { id: "oldest", label: "最早" },
  { id: "hot", label: "最热" },
  { id: "duration", label: "最长" },
] as const;

export function versionTypes(tracks: readonly PerformanceDTO[]) {
  const types = new Set(tracks.map(track => track.versionType));
  return [
    { id: "" as const, label: "全部" },
    ...VERSION_TYPES.filter(id => types.has(id)).map(id => ({ id, label: VERSION_TYPE_LABELS[id] })),
  ];
}

function chronological(a: PerformanceDTO, b: PerformanceDTO) {
  return a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
}

export function workVersions(tracks: readonly PerformanceDTO[], type: VersionType | "" = "", sort: SongSort = "newest") {
  const versions = tracks.filter(track => !type || track.versionType === type);
  return versions.sort((a, b) => {
    switch (sort) {
      case "oldest": return chronological(a, b);
      case "hot": return b.popularityScore - a.popularityScore || chronological(b, a);
      case "duration": return b.durationMs - a.durationMs || chronological(b, a);
      case "newest": return chronological(b, a);
    }
  });
}

export function workFacts(work: WorkDetailDTO): string[] {
  const facts = [];
  if (work.chineseTitle && work.chineseTitle !== work.canonicalTitle) facts.push(work.chineseTitle);
  const pending = work.originalArtist && work.artistConfidence !== "verified" && work.artistConfidence !== "confirmed";
  facts.push(`原唱 ${work.originalArtist || "未登记"}${pending ? "（待确认）" : ""}`);
  if (work.adaptedFromArtist) facts.push(`改编自 ${work.adaptedFromArtist}`);
  if (work.language !== "未知") facts.push(work.language);
  facts.push(`${work.performanceCount} 个版本`);
  if (work.firstDate) {
    facts.push(work.lastDate && work.lastDate !== work.firstDate ? `${work.firstDate} 至 ${work.lastDate}` : work.firstDate);
  }
  if (work.aliases.length) facts.push(`别名 ${work.aliases.join("、")}`);
  return facts;
}
