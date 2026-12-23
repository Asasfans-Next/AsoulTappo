import { expect, it } from "vitest";
import type { PerformanceDTO, WorkDetailDTO } from "../fm/asfm";
import { versionTypes, workFacts, workVersions } from "./works-state";

const a = { id: "a", date: "2025-01-02", versionType: "live_clip", durationMs: 2000, popularityScore: 8 } as PerformanceDTO;
const b = { ...a, id: "b", durationMs: 3000, popularityScore: 1 };
const c = { ...a, id: "c", date: "2026-01-01", popularityScore: 8 };
const studio = { ...b, id: "d", date: "", versionType: "studio_remix" } as PerformanceDTO;
const versions = [studio, a, c, b];

it("shows just the available version types in catalog order", () => {
  expect(versionTypes(versions)).toEqual([
    { id: "", label: "全部" }, { id: "live_clip", label: "直播切片" }, { id: "studio_remix", label: "录音室精修" },
  ]);
});

it("orders versions by date and ID and breaks score and duration ties with the more recent first", () => {
  expect(workVersions(versions)).toEqual([c, b, a, studio]);
  expect(workVersions(versions, "", "oldest")).toEqual([studio, a, b, c]);
  expect(workVersions(versions, "live_clip", "hot")).toEqual([c, a, b]);
  expect(workVersions(versions, "", "duration")).toEqual([b, studio, c, a]);
  expect(workVersions(versions, "studio_remix")).toEqual([studio]);
  expect(versions).toEqual([studio, a, c, b]);
});

it("formats the artist, translation, date range and aliases", () => {
  const work = {
    canonicalTitle: "Moon", chineseTitle: "月亮", originalArtist: "甲", adaptedFromArtist: "乙",
    language: "英语", performanceCount: 4, firstDate: a.date, lastDate: c.date, aliases: ["月", "Luna"],
    members: ["乃琳"], performances: versions,
  } as WorkDetailDTO;
  expect(workFacts(work)).toEqual([
    "月亮", "原唱 甲", "改编自 乙", "英语", "4 个版本", "2025-01-02 至 2026-01-01", "别名 月、Luna",
  ]);
  expect(workFacts({
    ...work, originalArtist: null, chineseTitle: "Moon", adaptedFromArtist: null, language: "未知", lastDate: a.date, aliases: [],
  })).toEqual(["原唱 未登记", "4 个版本", "2025-01-02"]);
});

it("credits A-SOUL for a release on QQ 音乐 that lists no members", () => {
  const release = { ...a, sources: ["qq_music"] } as PerformanceDTO;
  const work = {
    canonicalTitle: "泼天的富贵", originalArtist: "A-SOUL", language: "国语", performanceCount: 1, firstDate: "2026-01-31",
    lastDate: "2026-01-31", aliases: [], members: [], performances: [release],
  } as unknown as WorkDetailDTO;
  expect(workFacts(work)).toEqual(["A-SOUL", "原唱 A-SOUL", "国语", "1 个版本", "2026-01-31"]);
});
