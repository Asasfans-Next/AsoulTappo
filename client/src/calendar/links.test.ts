import { describe, expect, it } from "vitest";
import {
  ALLOWED_LIVE_HOSTS,
  buildReplaySearchUrl,
  isAllowedLiveUrl,
  memberLiveRoomsOf,
  normalizeBiliLiveRoomUrl,
  primaryLiveUrl,
} from "./links";
import { DEFAULT_CALENDAR_MEMBERS, type CalendarEventItem, type CalendarMember } from "./types";

function makeEvent(overrides: Partial<CalendarEventItem> = {}): CalendarEventItem {
  return {
    id: "evt-1",
    revision: 1,
    title: "测试直播",
    description: "",
    location: "",
    categories: [],
    label: null,
    kind: "live",
    status: "confirmed",
    memberIds: ["diana"],
    pinned: false,
    allDay: false,
    startAt: 1_730_000_000,
    endAt: 1_730_007_200,
    startDate: null,
    endDate: null,
    links: { live: null, original: null, replay: null },
    ...overrides,
  };
}

describe("isAllowedLiveUrl", () => {
  it("accepts every allowlisted host over https", () => {
    for (const host of ALLOWED_LIVE_HOSTS) {
      expect(isAllowedLiveUrl(`https://${host}/22637261?from=tappo`)).toBe(true);
    }
    expect(isAllowedLiveUrl("  HTTPS://LIVE.BILIBILI.COM/22637261  ")).toBe(true);
  });

  it("rejects non-https schemes, empty strings, and invalid urls", () => {
    for (const url of [
      "",
      "   ",
      "not a url",
      "http://live.bilibili.com/22637261",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "mailto:test@bilibili.com",
      "ftp://live.bilibili.com/22637261",
    ]) {
      expect(isAllowedLiveUrl(url), url).toBe(false);
    }
  });

  it("rejects control characters", () => {
    for (const url of [
      "https://live.bilibili.com/22637261\r\nURL=file:///C:/Windows/System32/calc.exe",
      "https://live.bilibili.com/22637261\n",
      "https://live.bilibili.com/22637261\r",
      "https://live.bilibili.com/\t22637261",
      "https://live.bilibili.com/22637261\0",
      "https://live.bilibili.com/22637261\u007f",
      "https://live.bilibili.com/22637261\u0085",
    ]) {
      expect(isAllowedLiveUrl(url), JSON.stringify(url)).toBe(false);
    }
  });

  it("rejects explicit ports and embedded credentials", () => {
    for (const url of [
      "https://live.bilibili.com:8443/22637261",
      "https://b23.tv:8080/abc",
      "https://user:pass@live.bilibili.com/22637261",
      "https://user@live.bilibili.com/22637261",
      "https://:pass@live.bilibili.com/22637261",
    ]) {
      expect(isAllowedLiveUrl(url), url).toBe(false);
    }
  });

  it("rejects unlisted and spoofed domains", () => {
    for (const url of [
      "https://evil-bilibili.com/22637261",
      "https://bilibili.com.evil.com/22637261",
      "https://live.bilibili.com.evil.com/22637261",
      "https://sub.live.bilibili.com/22637261",
      "https://b23.tv.evil.com/abc",
      "https://example.com/22637261",
    ]) {
      expect(isAllowedLiveUrl(url), url).toBe(false);
    }
  });
});

describe("normalizeBiliLiveRoomUrl", () => {
  it("normalizes desktop and h5 live room urls", () => {
    expect(normalizeBiliLiveRoomUrl("https://live.bilibili.com/22637261")).toBe("https://live.bilibili.com/22637261");
    expect(normalizeBiliLiveRoomUrl("https://live.bilibili.com/22637261/")).toBe("https://live.bilibili.com/22637261");
    expect(normalizeBiliLiveRoomUrl("https://live.bilibili.com/h5/22637261")).toBe("https://live.bilibili.com/22637261");
    expect(normalizeBiliLiveRoomUrl("https://live.bilibili.com/h5/22637261/?broadcast_type=0")).toBe("https://live.bilibili.com/22637261");
    expect(normalizeBiliLiveRoomUrl("HTTPS://LIVE.BILIBILI.COM/h5/22637261")).toBe("https://live.bilibili.com/22637261");
  });

  it("returns null for non-numeric paths, non-live hosts, and disallowed urls", () => {
    for (const url of [
      null,
      undefined,
      "",
      "https://live.bilibili.com/",
      "https://live.bilibili.com/abc",
      "https://live.bilibili.com/h5/abc",
      "https://live.bilibili.com/blanc/22637261",
      "https://live.bilibili.com/22637261/extra",
      "https://www.bilibili.com/22637261",
      "http://live.bilibili.com/22637261",
    ]) {
      expect(normalizeBiliLiveRoomUrl(url), String(url)).toBeNull();
    }
  });
});

describe("primaryLiveUrl", () => {
  it("prefers explicit allowlisted live link and normalizes live rooms", () => {
    const h5 = makeEvent({
      memberIds: ["diana", "bella"],
      links: { live: "https://live.bilibili.com/h5/22637261", original: "https://live.bilibili.com/22632424", replay: null },
    });
    expect(primaryLiveUrl(h5)).toBe("https://live.bilibili.com/22637261");

    const short = makeEvent({
      memberIds: ["diana", "bella"],
      links: { live: "https://b23.tv/live123", original: null, replay: null },
    });
    expect(primaryLiveUrl(short)).toBe("https://b23.tv/live123");
  });

  it("falls back to original link when it is a live room", () => {
    const ev = makeEvent({
      memberIds: ["diana", "bella"],
      links: { live: null, original: "https://live.bilibili.com/h5/22632424", replay: null },
    });
    expect(primaryLiveUrl(ev)).toBe("https://live.bilibili.com/22632424");

    const badLive = makeEvent({
      memberIds: ["diana", "bella"],
      links: { live: "http://evil.com/live", original: "https://live.bilibili.com/22632424", replay: null },
    });
    expect(primaryLiveUrl(badLive)).toBe("https://live.bilibili.com/22632424");
  });

  it("falls back to member room for single-member live and asoul live events", () => {
    const diana = makeEvent({
      kind: "live",
      memberIds: ["diana"],
      links: { live: null, original: "https://t.bilibili.com/123456", replay: null },
    });
    expect(primaryLiveUrl(diana)).toBe(`https://live.bilibili.com/${DEFAULT_CALENDAR_MEMBERS.diana!.roomId}`);

    const asoul = makeEvent({
      kind: "live",
      memberIds: ["asoul"],
      links: { live: null, original: null, replay: null },
    });
    expect(primaryLiveUrl(asoul)).toBe(`https://live.bilibili.com/${DEFAULT_CALENDAR_MEMBERS.asoul!.roomId}`);
  });

  it("returns null for multi-member live events without explicit live link and for other events", () => {
    const duo = makeEvent({
      kind: "live",
      memberIds: ["diana", "bella"],
      links: { live: null, original: "https://t.bilibili.com/123456", replay: null },
    });
    expect(primaryLiveUrl(duo)).toBeNull();

    const other = makeEvent({
      kind: "other",
      memberIds: ["diana"],
      links: { live: null, original: "https://t.bilibili.com/123456", replay: null },
    });
    expect(primaryLiveUrl(other)).toBeNull();
  });
});

describe("memberLiveRoomsOf", () => {
  it("returns numeric member live rooms in event.memberIds order and deduplicates repeats", () => {
    const rooms = memberLiveRoomsOf({ kind: "live", memberIds: ["bella", "diana", "asoul", "bella"] });
    expect(rooms).toEqual([
      { memberId: "bella", name: "贝拉", url: "https://live.bilibili.com/22632424" },
      { memberId: "diana", name: "嘉然", url: "https://live.bilibili.com/22637261" },
      { memberId: "asoul", name: "A-SOUL", url: "https://live.bilibili.com/22632157" },
    ]);
  });

  it("skips unknown members and members without numeric roomId", () => {
    const customMembers: Record<string, CalendarMember> = {
      ok: { name: "有效成员", characterId: null, uid: "1", roomId: "123456" },
      noRoom: { name: "无房间", characterId: null, uid: "2", roomId: null },
      badRoom: { name: "非法房间", characterId: null, uid: "3", roomId: "123/evil" },
      emptyRoom: { name: "空房间", characterId: null, uid: "4", roomId: "" },
    };
    expect(
      memberLiveRoomsOf({ kind: "live", memberIds: ["missing", "noRoom", "ok", "badRoom", "emptyRoom"] }, customMembers),
    ).toEqual([{ memberId: "ok", name: "有效成员", url: "https://live.bilibili.com/123456" }]);
  });

  it("returns empty array for non-live events or empty memberIds", () => {
    expect(memberLiveRoomsOf({ kind: "other", memberIds: ["diana", "bella"] })).toEqual([]);
    expect(memberLiveRoomsOf({ kind: "live", memberIds: [] })).toEqual([]);
  });
});

describe("buildReplaySearchUrl", () => {
  it("assembles keyword with member names and caps pubtime window at 5 days", () => {
    const startAt = 1_730_000_000;
    const within = buildReplaySearchUrl(
      { kind: "live", startAt, memberIds: ["diana", "bella"] },
      DEFAULT_CALENDAR_MEMBERS,
      startAt + 3600,
    );
    expect(within).not.toBeNull();
    expect(isAllowedLiveUrl(within!)).toBe(true);
    const uWithin = new URL(within!);
    expect(uWithin.origin + uWithin.pathname).toBe("https://search.bilibili.com/all");
    expect(uWithin.searchParams.get("keyword")).toBe("直播录像 嘉然 贝拉");
    expect(uWithin.searchParams.get("duration")).toBe("4");
    expect(uWithin.searchParams.get("pubtime_begin_s")).toBe(String(startAt));
    expect(uWithin.searchParams.get("pubtime_end_s")).toBe(String(startAt + 3600));

    const capped = buildReplaySearchUrl(
      { kind: "live", startAt, memberIds: ["diana"] },
      DEFAULT_CALENDAR_MEMBERS,
      startAt + 10 * 86400,
    );
    const uCapped = new URL(capped!);
    expect(uCapped.searchParams.get("keyword")).toBe("直播录像 嘉然");
    expect(uCapped.searchParams.get("pubtime_begin_s")).toBe(String(startAt));
    expect(uCapped.searchParams.get("pubtime_end_s")).toBe(String(startAt + 5 * 86400));

    const floored = buildReplaySearchUrl(
      { kind: "live", startAt, memberIds: ["diana"] },
      DEFAULT_CALENDAR_MEMBERS,
      startAt - 100,
    );
    const uFloored = new URL(floored!);
    expect(uFloored.searchParams.get("pubtime_end_s")).toBe(String(startAt + 60));
  });

  it("returns null for non-live events, missing startAt, or unresolved members", () => {
    expect(buildReplaySearchUrl({ kind: "other", startAt: 1_730_000_000, memberIds: ["diana"] })).toBeNull();
    expect(buildReplaySearchUrl({ kind: "live", startAt: null, memberIds: ["diana"] })).toBeNull();
    expect(buildReplaySearchUrl({ kind: "live", startAt: 1_730_000_000, memberIds: [] })).toBeNull();
    expect(buildReplaySearchUrl({ kind: "live", startAt: 1_730_000_000, memberIds: ["unknown"] })).toBeNull();
  });
});
