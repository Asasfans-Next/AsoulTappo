import { describe, expect, it } from "vitest";
import type { LiveSessionSummaryDTO, SessionReplaySourceDTO } from "../fm/asfm";
import {
  defaultSessionFilters, groupSessionsByMonth, listSessionYears, sessionInfo, sessionMonthLabel, sessionQuery, sessionReplayUrl,
} from "./session-list-state";

function session(id: string, date: string) {
  return { id, date, title: id, previewSongs: [] } as unknown as LiveSessionSummaryDTO;
}

describe("session filters", () => {
  it("requests 18 sessions with songs by default and keeps the cursor and every filter on later pages", () => {
    expect(sessionQuery(defaultSessionFilters(), null)).toEqual({
      q: "", members: [], year: null, hasSongs: true, sort: "newest", cursor: null, limit: 18,
    });
    expect(sessionQuery({
      q: "  夏日  ", members: ["嘉然", "乃琳"], year: "2023", hasSongs: false, sort: "songs",
    }, "page2")).toEqual({
      q: "夏日", members: ["嘉然", "乃琳"], year: 2023, hasSongs: false, sort: "songs", cursor: "page2", limit: 18,
    });
  });

  it("lists the current year back to 2020", () => {
    expect(listSessionYears(2022).map(year => year.id)).toEqual(["", "2022", "2021", "2020"]);
  });

  it("keeps input order across page boundaries, including the end of the year", () => {
    const items = [session("a", "2026-01-01"), session("b", "2025-12-31"), session("c", "2025-12-01")];
    const groups = groupSessionsByMonth(items);
    expect([...groups.keys()].map(month => sessionMonthLabel(month, 2026))).toEqual(["1月", "2025年12月"]);
    expect(groups.get("2025-12")).toEqual(items.slice(1));
    expect([...groupSessionsByMonth([...items].reverse()).keys()]).toEqual(["2025-12", "2026-01"]);
  });

  it("separates the title, hour and tags and previews only four songs", () => {
    const item = session("a", "2025-06-01");
    item.title = "【直播回放】【嘉然】【歌回】夏天 2025年6月1日9点场";
    item.replayDurationSec = 3664;
    item.previewSongs = ["甲", "乙", "丙", "丁", "戊"].map(title => ({
      title, id: title, members: [], hasAudio: true, durationMs: 1234,
    }));
    expect(sessionInfo(item)).toEqual({
      name: "夏天", tags: ["歌回"], when: "2025-06-01 09:00", duration: "1:01:04", preview: "甲、乙、丙、丁",
    });
    expect(sessionInfo(session("春天", "2025-03-08"))).toMatchObject({ when: "2025-03-08", duration: "", tags: [] });
  });
});

describe("session replay links", () => {
  const empty = { replayBvid: null, replayUrl: null };
  const part = {
    bvid: "BV1", page: 3, url: "https://www.bilibili.com/video/BV1?t=30", startMs: 10250, durationSec: 60,
    endMs: null, isPrimary: true,
  } as SessionReplaySourceDTO;

  it("uses the primary part, replacing an old timestamp", () => {
    const replaySources = [{ ...part, isPrimary: false, page: 1 }, part];
    const link = new URL(sessionReplayUrl({ ...empty, replaySources })!);
    expect(link.searchParams.get("p")).toBe("3");
    expect(link.searchParams.get("t")).toBe("11");
    expect(sessionReplayUrl({ ...empty, replaySources: [{ ...part, startMs: 0 }] })).toBe("https://www.bilibili.com/video/BV1?p=3");
  });

  it("builds a link for an unlinked part and keeps a short interval in range", () => {
    expect(sessionReplayUrl({ ...empty, replaySources: [{ ...part, url: "", endMs: 10999 }] }))
      .toBe("https://www.bilibili.com/video/BV1?p=3&t=10");
  });

  it("uses the session link or video id when there is no part", () => {
    expect(sessionReplayUrl({ ...empty, replayUrl: part.url })).toBe(part.url);
    expect(sessionReplayUrl({ ...empty, replayBvid: part.bvid })).toBe("https://www.bilibili.com/video/BV1");
    expect(sessionReplayUrl(empty)).toBeNull();
  });
});
