import { expect, it } from "vitest";
import type { MemberWorkSummaryDTO, PerformanceDTO } from "../fm/asfm";
import { memberTopTrackIds, memberTopTracks } from "./member-tracks";

it("uses the member's latest performance of each of the first 20 works", () => {
  const works = Array.from({ length: 23 }, (_, i) => ({
    latestPerformanceId: `other-${i}`, memberLatestPerformanceId: `member-${i}`,
  } as MemberWorkSummaryDTO));
  const ids = memberTopTrackIds(works);
  expect(ids).toHaveLength(20);
  expect(ids[0]).toBe("member-0");
  expect(ids[19]).toBe("member-19");
});

it("keeps the work ranking after lookup, skipping missing songs and duplicate canonical ids", () => {
  const a = { id: "a" } as PerformanceDTO;
  const b = { id: "b" } as PerformanceDTO;
  expect(memberTopTracks(["old-b", "gone", "a", "b"], { a, b, "old-b": b })).toEqual([b, a]);
  expect(memberTopTracks([], {})).toEqual([]);
});
