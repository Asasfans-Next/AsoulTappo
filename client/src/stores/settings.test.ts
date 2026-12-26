import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { DEFAULT_SETTINGS, loadSettings, panelPage, partnerNames, setPartnerNames } from "./settings";
import { FEEDBACK_CONTACT_MAX, FEEDBACK_TEXT_MAX } from "./feedback";

const store = (v: string | null) => ({ getItem: () => v });

describe("loadSettings", () => {
  it("moves devices on the old server address to the current one and keeps custom servers", () => {
    expect(loadSettings(store(JSON.stringify({ serverUrl: "http://121.36.224.230:8000" }))).serverUrl).toBe("https://len5010.top/tappo");
    expect(loadSettings(store(JSON.stringify({ serverUrl: "http://127.0.0.1:8010" }))).serverUrl).toBe("http://127.0.0.1:8010");
  });
  it("returns defaults when nothing is stored or JSON is corrupt", () => {
    expect(loadSettings(store(null))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(store("{oops"))).toEqual(DEFAULT_SETTINGS);
  });
  it("defaults the macOS icons on for older settings and keeps saved choices", () => {
    expect(loadSettings(store(JSON.stringify({ clickThrough: true })))).toMatchObject({
      showDockIcon: true,
      showTrayIcon: true,
    });
    expect(loadSettings(store(JSON.stringify({ showDockIcon: false, showTrayIcon: false })))).toMatchObject({
      showDockIcon: false,
      showTrayIcon: false,
    });
  });
  it("drops the ticket folder's old demo mark and keeps the rest", () => {
    const s = loadSettings(store(JSON.stringify({ ticketsDemoSeen: true, nick: "bun" })));
    expect("ticketsDemoSeen" in s).toBe(false);
    expect(s.nick).toBe("bun");
  });
  it("merges valid stored values, ignores wrong types, clamps ranges", () => {
    const s = loadSettings(store(JSON.stringify({ nick: "bun", scale: 99, batchMs: 5, serverUrl: 42, extra: 1 })));
    expect(s.nick).toBe("bun");
    expect(s.scale).toBe(3);
    expect(s.batchMs).toBe(100);
    expect(s.serverUrl).toBe(DEFAULT_SETTINGS.serverUrl);
    expect("extra" in s).toBe(false);
  });
  it("keeps the radio playing through the hide shortcut unless the player's save says otherwise", () => {
    expect(loadSettings(store(null)).hidePausesRadio).toBe(false);
    // A save from before the switch.
    expect(loadSettings(store(JSON.stringify({ bossKey: "Control+Alt+KeyH" }))).hidePausesRadio).toBe(false);
    for (const hidePausesRadio of [true, false]) {
      expect(loadSettings(store(JSON.stringify({ hidePausesRadio }))).hidePausesRadio).toBe(hidePausesRadio);
    }
  });
  it("lets the strip follow the pet unless a size is set for it, within what the settings page offers", () => {
    expect(loadSettings(store(null))).toMatchObject({ barFollow: true, barScale: 1 });
    expect(loadSettings(store(JSON.stringify({ barFollow: false, barScale: 0.1 })))).toMatchObject({ barFollow: false, barScale: 0.6 });
    expect(loadSettings(store(JSON.stringify({ barScale: 9 }))).barScale).toBe(1.5);
    expect(loadSettings(store(JSON.stringify({ barScale: "x" }))).barScale).toBe(1);
  });
  it("shows the pets solid unless set otherwise, and never fainter than the settings page goes", () => {
    expect(loadSettings(store(null)).petOpacity).toBe(1);
    expect(loadSettings(store(JSON.stringify({ petOpacity: 0.55 }))).petOpacity).toBe(0.55);
    expect(loadSettings(store(JSON.stringify({ petOpacity: 0 }))).petOpacity).toBe(0.3);
    expect(loadSettings(store(JSON.stringify({ petOpacity: 4 }))).petOpacity).toBe(1);
    expect(loadSettings(store(JSON.stringify({ petOpacity: "x" }))).petOpacity).toBe(1);
  });
  it("keeps the panel at size 1 unless one is set, within what the settings page offers", () => {
    expect(loadSettings(store(null)).panelSize).toBe(1);
    expect(loadSettings(store(JSON.stringify({ panelSize: 0.5 }))).panelSize).toBe(0.8);
    expect(loadSettings(store(JSON.stringify({ panelSize: 3 }))).panelSize).toBe(1.4);
    expect(loadSettings(store(JSON.stringify({ panelSize: "x" }))).panelSize).toBe(1);
    expect(loadSettings(store(JSON.stringify({ panelSize: 1.2 }))).panelSize).toBe(1.2);
  });
  it("keeps the panel's proportions locked and a stretched page within its limits", () => {
    const fresh = loadSettings(store(null));
    expect([fresh.panelFree, fresh.panelPageW, fresh.panelPageH]).toEqual([false, 1000, 720]);
    const page = (panelPageW: unknown, panelPageH: unknown) => {
      const s = loadSettings(store(JSON.stringify({ panelFree: true, panelPageW, panelPageH })));
      return [s.panelPageW, s.panelPageH];
    };
    expect(page(1400.4, 760)).toEqual([1400, 760]);
    expect(page(200, 100)).toEqual([800, 540]);
    expect(page(9000, 9000)).toEqual([3200, 2000]);
    expect(page("x", null)).toEqual([1000, 720]);
    expect(panelPage(Number.NaN, 900)).toEqual([1000, 900]);
  });
  it("takes a drawn size from up to 1.3.0 over: the old default grows to the new one, a picked one keeps about its size", () => {
    const from = (panelScale: unknown) => loadSettings(store(JSON.stringify({ panelScale }))).panelSize;
    expect(from(1)).toBe(1);
    expect(from(1.1)).toBe(1);
    expect(from(1.2)).toBe(1.1);
    expect(from(1.5)).toBe(1.4);
    expect(from(0.9)).toBe(0.8);
    expect(from("x")).toBe(1);
    // Saved once by this version, the old key no longer counts.
    expect(loadSettings(store(JSON.stringify({ panelScale: 1.5, panelSize: 1 }))).panelSize).toBe(1);
  });
  it("keeps only string favorites (at most 8) and never shares the default array", () => {
    const s = loadSettings(store(JSON.stringify({ favorites: ["a", 3, "b", ...Array(10).fill("c")], tapView: "x" })));
    expect(s.favorites).toEqual(["a", "b", "c", "c", "c", "c", "c", "c"]);
    expect(s.tapView).toBe("today");
    loadSettings(store(null)).favorites.push("x");
    expect(DEFAULT_SETTINGS.favorites).toEqual([]);
  });
  it("keeps the name plate up only where the old handle setting let it show", () => {
    expect(loadSettings(store(JSON.stringify({ gripPlate: true, barPlate: true }))).barPlate).toBe(true);
    expect(loadSettings(store(JSON.stringify({ gripPlate: false, barPlate: true }))).barPlate).toBe(false);
    expect(loadSettings(store(JSON.stringify({ barPlate: true }))).barPlate).toBe(true);
    expect("gripPlate" in loadSettings(store(JSON.stringify({ gripPlate: true })))).toBe(false);
  });
  it("reads partner names as nickname, member name or none, and no names wins over member names", () => {
    expect(partnerNames(loadSettings(store(null)))).toBe("nick");
    expect(partnerNames(loadSettings(store(JSON.stringify({ hideNicks: true }))))).toBe("member");
    const off = loadSettings(store(JSON.stringify({ showNames: false, hideNicks: true })));
    expect(partnerNames(off)).toBe("off");
    expect(off.hideNicks).toBe(false);
  });
  it("sets partner names through both switches", () => {
    const s = loadSettings(store(null));
    setPartnerNames(s, "member");
    expect(s).toMatchObject({ showNames: true, hideNicks: true });
    setPartnerNames(s, "off");
    expect(s).toMatchObject({ showNames: false, hideNicks: false });
    setPartnerNames(s, "nick");
    expect(s).toMatchObject({ showNames: true, hideNicks: false });
  });
  it("keeps a room status only when it is one of the list", () => {
    expect(loadSettings(store(JSON.stringify({ status: "fish" }))).status).toBe("fish");
    expect(loadSettings(store(JSON.stringify({ status: "chat" }))).status).toBe("");
  });
  it("keeps the partner layout only as a known mode and the formation columns within 1 to 10", () => {
    expect(loadSettings(store(JSON.stringify({ partnerLayout: "formation", formationCols: 3.6 })))).toMatchObject({
      partnerLayout: "formation", formationCols: 4,
    });
    expect(loadSettings(store(JSON.stringify({ partnerLayout: "grid", formationCols: 40 })))).toMatchObject({
      partnerLayout: "free", formationCols: 10,
    });
    expect(loadSettings(store(JSON.stringify({ formationCols: 0, formationX: -30, formationY: 12.4 })))).toMatchObject({
      formationCols: 1, formationX: -1, formationY: 12,
    });
  });
  it("keeps the row on the bottom edge as a layout, its place a whole pixel or -1", () => {
    expect(loadSettings(store(JSON.stringify({ partnerLayout: "row", partnerRowX: 300.6 })))).toMatchObject({
      partnerLayout: "row", partnerRowX: 301,
    });
    expect(loadSettings(store(JSON.stringify({ partnerRowX: -40 }))).partnerRowX).toBe(-40);
    expect(loadSettings(store("{}")).partnerRowX).toBe(-1);
  });
  it("keeps a capture background only as a six-digit hex colour and the capture size within limits", () => {
    expect(loadSettings(store(JSON.stringify({ captureBg: "#0000FF" }))).captureBg).toBe("#0000FF");
    expect(loadSettings(store(JSON.stringify({ captureBg: "url(x)" }))).captureBg).toBe("#00ff00");
    expect(loadSettings(store(JSON.stringify({ captureW: 9000, captureH: 12.4 })))).toMatchObject({ captureW: 1600, captureH: 160 });
  });
  it("keeps an unsent feedback draft as text, no longer than the server takes", () => {
    expect(loadSettings(store(null))).toMatchObject({ feedbackText: "", feedbackContact: "" });
    expect(loadSettings(store(JSON.stringify({ feedbackText: "卡住了", feedbackContact: "qq 1" })))).toMatchObject({
      feedbackText: "卡住了", feedbackContact: "qq 1",
    });
    const long = loadSettings(store(JSON.stringify({ feedbackText: "a".repeat(5000), feedbackContact: "b".repeat(500) })));
    expect(long.feedbackText).toHaveLength(FEEDBACK_TEXT_MAX);
    expect(long.feedbackContact).toHaveLength(FEEDBACK_CONTACT_MAX);
    expect(loadSettings(store(JSON.stringify({ feedbackText: 3 }))).feedbackText).toBe("");
  });
  it("defaults to local schedule time and shows the live badge for existing saves", () => {
    expect(loadSettings(store(null))).toMatchObject({ scheduleZone: "local", scheduleLiveBadge: true });
    expect(loadSettings(store(JSON.stringify({ liveRemind: false })))).toMatchObject({
      scheduleZone: "local", scheduleLiveBadge: true,
    });
  });
  it("keeps valid schedule preferences and falls back for invalid values", () => {
    expect(loadSettings(store(JSON.stringify({ scheduleZone: "beijing", scheduleLiveBadge: false }))))
      .toMatchObject({ scheduleZone: "beijing", scheduleLiveBadge: false });
    expect(loadSettings(store(JSON.stringify({ scheduleZone: "local", scheduleLiveBadge: true }))))
      .toMatchObject({ scheduleZone: "local", scheduleLiveBadge: true });
    expect(loadSettings(store(JSON.stringify({ scheduleZone: "utc", scheduleLiveBadge: "false" }))))
      .toMatchObject({ scheduleZone: "local", scheduleLiveBadge: true });
    expect(loadSettings(store(JSON.stringify({ scheduleZone: 8, scheduleLiveBadge: 0 }))))
      .toMatchObject({ scheduleZone: "local", scheduleLiveBadge: true });
  });
  it("normalizes live calendar reminder settings, followed members and starred events", () => {
    expect(loadSettings(store(null))).toMatchObject({
      liveRemind: true,
      liveRemindMin: 5,
      liveSound: true,
      liveNotify: false,
      liveFollowMembers: [],
      liveStarred: [],
    });
    expect(loadSettings(store(JSON.stringify({ liveRemindMin: 15 }))).liveRemindMin).toBe(15);
    expect(loadSettings(store(JSON.stringify({ liveRemindMin: 0 }))).liveRemindMin).toBe(0);
    expect(loadSettings(store(JSON.stringify({ liveRemindMin: 12 }))).liveRemindMin).toBe(5);
    expect(loadSettings(store(JSON.stringify({ liveRemindMin: "30" }))).liveRemindMin).toBe(5);

    const manyMembers = Array.from({ length: 20 }, (_, i) => `m${i}`);
    const cleanedMembers = loadSettings(store(JSON.stringify({
      liveFollowMembers: [" diana ", "diana", "", 42, "x".repeat(25), ...manyMembers],
    }))).liveFollowMembers;
    expect(cleanedMembers).toHaveLength(16);
    expect(cleanedMembers[0]).toBe("diana");
    expect(cleanedMembers).not.toContain("");
    expect(cleanedMembers).not.toContain("x".repeat(25));

    const manyStars = Array.from({ length: 105 }, (_, i) => ({ id: `ev-${i}`, endAt: 1000 + i }));
    const cleanedStars = loadSettings(store(JSON.stringify({
      liveStarred: [
        null,
        { id: "", endAt: 100 },
        { id: "bad-end", endAt: 0 },
        { id: "bad-nan", endAt: "100" },
        { id: "x".repeat(129), endAt: 100 },
        { id: " ev-0 ", endAt: 500.4 },
        ...manyStars,
      ],
    }))).liveStarred;
    expect(cleanedStars).toHaveLength(100);
    expect(cleanedStars[0]).toEqual({ id: "ev-5", endAt: 1005 });
    expect(cleanedStars.at(-1)).toEqual({ id: "ev-104", endAt: 1104 });
    const deduped = loadSettings(store(JSON.stringify({
      liveStarred: [{ id: " a ", endAt: 100.2 }, { id: "a", endAt: 200.7 }],
    }))).liveStarred;
    expect(deduped).toEqual([{ id: "a", endAt: 201 }]);
  });
});

describe("desk settings persistence", () => {
  const key = "asoultappo.settings.v1";
  let page: EventTarget;
  let stored: Map<string, string>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    page = new EventTarget();
    vi.stubGlobal("window", Object.assign(page, { __TAURI_INTERNALS__: {}, location: { search: "" } }));
    stored = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, value: string) => stored.set(k, value),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("persists normalized placement, scales, opacity, draft, showcase order and taskbar settings", async () => {
    stored.set(key, JSON.stringify({
      petX: -52, petY: 28, partnerRowX: -80.7, panelSize: 1.3, petOpacity: 0.53,
      feedbackText: "留给明天", feedbackContact: "房主", showcase: ["c", "a", "c", "b"],
      barFolded: true, barFollow: false, barScale: 1.2, rejoinRoom: "last-room",
    }));
    const { settings, loadSettings } = await import("./settings");
    const normalized = {
      petX: -52, petY: 28, partnerRowX: -81, panelSize: 1.3, petOpacity: 0.53,
      feedbackText: "留给明天", feedbackContact: "房主", showcase: ["c", "a", "b"],
      barFolded: true, barFollow: false, barScale: 1.2, rejoinRoom: "last-room",
    };
    expect(settings).toMatchObject(normalized);
    settings.showcase.reverse();
    await vi.advanceTimersByTimeAsync(200);
    const reordered = { ...normalized, showcase: ["b", "a", "c"] };
    expect(JSON.parse(stored.get(key)!)).toMatchObject(reordered);
    expect(loadSettings()).toMatchObject(reordered);
  });

  it("keeps the last of several desk edits when the page is hidden", async () => {
    const { settings } = await import("./settings");
    settings.feedbackText = "草";
    await nextTick();
    settings.feedbackText = "草稿";
    await nextTick();
    settings.feedbackText = "草稿已改";
    await nextTick();
    page.dispatchEvent(new Event("pagehide"));
    expect(JSON.parse(stored.get(key)!).feedbackText).toBe("草稿已改");
  });

  it("writes 200 ms after the last edit and flushes pending edits on hide or close", async () => {
    const doc = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", doc);
    const { settings } = await import("./settings");
    const write = vi.spyOn(stored, "set");
    settings.petX = -20;
    await vi.advanceTimersByTimeAsync(100);
    settings.petX = -35;
    await vi.advanceTimersByTimeAsync(199);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(stored.get(key)!).petX).toBe(-35);

    settings.petX = -40;
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(JSON.parse(stored.get(key)!).petX).toBe(-40);
    settings.petX = -45;
    page.dispatchEvent(new Event("beforeunload"));
    expect(JSON.parse(stored.get(key)!).petX).toBe(-45);
    page.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(200);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it("writes pending edits at once when flushed before a restart, and only once", async () => {
    const { settings, flushSettings } = await import("./settings");
    const write = vi.spyOn(stored, "set");
    settings.petX = -20;
    flushSettings();
    expect(write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(stored.get(key)!).petX).toBe(-20);
    await vi.advanceTimersByTimeAsync(200);
    flushSettings();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("normalizes hiddenPartners and randomSkins and picks owned random skins uniformly", async () => {
    stored.set(key, JSON.stringify({
      hiddenPartners: [" u1 ", "", "u1", "nick:阿草", 42, "x".repeat(65)],
      randomSkins: [" 嘉然 ", "乃琳法师", "嘉然", "", "y".repeat(33)],
    }));
    const { settings, isPartnerHidden, togglePartnerHidden, isRandomSkin, toggleRandomSkin, pickRandomSkin } = await import("./settings");
    expect(settings.hiddenPartners).toEqual(["u1", "nick:阿草"]);
    expect(settings.randomSkins).toEqual(["嘉然", "乃琳法师"]);
    expect(isPartnerHidden("u1")).toBe(true);
    expect(togglePartnerHidden("u1")).toBe(false);
    expect(isPartnerHidden("u1")).toBe(false);
    expect(togglePartnerHidden("u2")).toBe(true);
    expect(settings.hiddenPartners).toEqual(["nick:阿草", "u2"]);
    settings.hiddenPartners = [];
    for (let i = 0; i < 70; i++) expect(togglePartnerHidden(`p-${i}`)).toBe(true);
    expect(settings.hiddenPartners).toHaveLength(70);
    expect(isPartnerHidden("p-0")).toBe(true);
    expect(isPartnerHidden("p-69")).toBe(true);

    expect(isRandomSkin("乃琳法师")).toBe(true);
    expect(toggleRandomSkin("乃琳法师")).toBe(false);
    expect(toggleRandomSkin("贝拉")).toBe(true);
    expect(settings.randomSkins).toEqual(["嘉然", "贝拉"]);

    expect(pickRandomSkin(["乃琳法师", "嘉然", "贝拉"], (n) => n !== "乃琳法师", () => 0)).toBe("嘉然");
    expect(pickRandomSkin(["乃琳法师", "嘉然", "贝拉"], (n) => n !== "乃琳法师", () => 0.99)).toBe("贝拉");
    expect(pickRandomSkin(["乃琳法师"], () => false)).toBeNull();
  });
});
