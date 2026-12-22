import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TERMS_VERSION } from "../legal";
import type { ShellUpdateInfo } from "../otaContract";
import { APP_VERSION } from "../version";

const makeShellInfo = (over: Partial<ShellUpdateInfo> = {}): ShellUpdateInfo => ({
  shellVersion: APP_VERSION,
  embeddedVersion: APP_VERSION,
  activeBundleVersion: null,
  baseBuildId: "build-abc",
  mode: "embedded",
  stagedShellVersion: null,
  stagedOtaVersion: null,
  blockedOtaVersions: [],
  ...over,
});

// The server's answer to the update check also carries its minimum version, OTA bundles, and announcements.
describe("minimum version, dual-track updates, and announcements", () => {
  let answer: Record<string, unknown>;
  const stored = new Map<string, string>();
  beforeEach(() => {
    vi.resetModules();
    stored.clear();
    stored.set("asoultappo.settings.v1", JSON.stringify({ termsAgreed: TERMS_VERSION, statementSeen: APP_VERSION }));
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => answer })));
  });
  afterEach(() => {
    vi.doUnmock("../composables/tauri");
    vi.doUnmock("@tauri-apps/plugin-process");
    vi.doUnmock("@tauri-apps/api/event");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps the current release when an earlier panel visit answers last", async () => {
    let finishOld!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finishOld = resolve; });
    const request = vi.fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(Response.json({ version: "99.0.0", minVersion: "99.0.0" }));
    vi.stubGlobal("fetch", request);
    const u = await import("./update");
    const stop = u.watchRelease();
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    stop();
    const close = u.watchRelease();
    try {
      await vi.waitFor(() => expect(u.updateForced.value).toBe(true));
      finishOld(Response.json({ version: APP_VERSION }));
      await new Promise((done) => setTimeout(done, 0));
      expect(u.updateOffer.value?.version).toBe("99.0.0");
      expect(u.updateForced.value).toBe(true);
    } finally {
      close();
    }
  });

  it("asks for the release at once when the server refuses this version", async () => {
    answer = { version: APP_VERSION };
    const request = vi.fn(async () => Response.json(answer));
    vi.stubGlobal("fetch", request);
    const u = await import("./update");
    const { clientOutdated } = await import("./outdated");
    const stop = u.watchRelease();
    try {
      await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(u.releaseChecked.value).toBe(true));
      expect(u.updateForced.value).toBe(false);
      // The minimum went up after the first check; the next half-hourly one is far off.
      answer = { version: "99.0.0", minVersion: "99.0.0" };
      clientOutdated.value = true;
      await vi.waitFor(() => expect(u.updateForced.value).toBe(true));
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });

  it("keeps the dialog open and blocks the notice board while below minVersion", async () => {
    answer = {
      version: "99.0.0",
      notes: "重大更新",
      minVersion: "99.0.0",
      announcements: [{ id: "a", title: "维护", body: "" }],
    };
    const u = await import("./update");
    await u.lookForUpdate();
    expect(u.updateForced.value).toBe(true);
    expect(u.updateDialogOpen.value).toBe(true);
    expect(u.noticeBoardShown.value).toBe(false);
    u.dismissUpdate();
    expect(u.updateDialogOpen.value).toBe(true);
  });

  it("forces a non-dismissable shell update when shellVersion is below minShellVersion", async () => {
    answer = {
      version: "1.3.0",
      notes: "需要更新外壳",
      minVersion: "0.0.1",
      minShellVersion: "1.3.0",
    };
    const u = await import("./update");
    u.initShellInfo(makeShellInfo({ shellVersion: "1.2.9", embeddedVersion: "1.2.9" }));
    await u.lookForUpdate();
    expect(u.updateForced.value).toBe(true);
    expect(u.updateKind.value).toBe("shell");
    expect(u.updateOffer.value?.version).toBe("1.3.0");
    expect(u.updateDialogOpen.value).toBe(true);
    u.dismissUpdate();
    expect(u.updateDialogOpen.value).toBe(true);
  });

  it("keeps normal updates quiet without blocking announcements until opened or manually checked", async () => {
    answer = {
      version: "99.0.0",
      notes: "例行更新",
      minVersion: "0.0.1",
      announcements: [{ id: "a", title: "维护", body: "" }],
    };
    const u = await import("./update");
    await u.lookForUpdate();
    expect(u.updateForced.value).toBe(false);
    expect(u.updateKind.value).toBe("shell");
    expect(u.updateOffer.value).toEqual({ version: "99.0.0", notes: "例行更新" });
    expect(u.updateDialogOpen.value).toBe(false);
    expect(u.noticeBoardShown.value).toBe(true);

    // Clicking the topbar pill opens the dialog; dismissing it stays closed on subsequent background checks.
    u.openUpdateDialog();
    expect(u.updateDialogOpen.value).toBe(true);
    expect(u.noticeBoardShown.value).toBe(false);
    u.dismissUpdate();
    expect(u.updateDialogOpen.value).toBe(false);
    await u.lookForUpdate(false, true);
    expect(u.updateDialogOpen.value).toBe(false);

    // Manual check in settings opens the dialog explicitly.
    await u.lookForUpdate(true);
    expect(u.updateDialogOpen.value).toBe(true);
  });

  it("selects the newest matching OTA bundle and marks ready when already staged", async () => {
    answer = {
      version: APP_VERSION,
      notes: "",
      otaBundles: [
        { version: "98.1.0", baseShellVersion: APP_VERSION, baseBuildId: "build-abc", notes: "旧热更" },
        { version: "98.2.0", baseShellVersion: APP_VERSION, baseBuildId: "build-abc", notes: "最新热更", urgent: true },
        { version: "99.0.0", baseShellVersion: APP_VERSION, baseBuildId: "other-build", notes: "构建不匹配" },
      ],
    };
    const u = await import("./update");
    u.initShellInfo(makeShellInfo({ stagedOtaVersion: "98.2.0" }));
    await u.lookForUpdate();
    expect(u.updateKind.value).toBe("ota");
    expect(u.updateOffer.value).toEqual({ version: "98.2.0", notes: "最新热更" });
    expect(u.updateReady.value).toBe(true);
    expect(u.updateUrgent.value).toBe(true);
    expect(u.updateDialogOpen.value).toBe(false);
  });

  it("skips OTA bundles with mismatched base, revoked versions, or blocked versions", async () => {
    answer = {
      version: APP_VERSION,
      notes: "",
      otaRevoke: ["98.3.0"],
      otaBundles: [
        { version: "98.3.0", baseShellVersion: APP_VERSION, baseBuildId: "build-abc", notes: "已撤回" },
        { version: "98.2.0", baseShellVersion: APP_VERSION, baseBuildId: "build-abc", notes: "本地拉黑" },
        { version: "98.4.0", baseShellVersion: "0.0.1", baseBuildId: "build-abc", notes: "壳版本不匹配" },
        { version: "98.5.0", baseShellVersion: APP_VERSION, baseBuildId: "wrong-build", notes: "构建不匹配" },
      ],
    };
    const u = await import("./update");
    u.initShellInfo(makeShellInfo({ blockedOtaVersions: ["98.2.0"] }));
    await u.lookForUpdate(true);
    expect(u.updateOffer.value).toBeNull();
    expect(u.checkState.value).toBe("latest");
  });

  it("prefers a newer full shell update over a matching OTA bundle for the old shell", async () => {
    answer = {
      version: "99.0.0",
      notes: "完整新壳",
      otaBundles: [
        { version: "98.9.0", baseShellVersion: APP_VERSION, baseBuildId: "build-abc", notes: "旧壳热更" },
      ],
    };
    const u = await import("./update");
    u.initShellInfo(makeShellInfo({ stagedShellVersion: "99.0.0" }));
    await u.lookForUpdate();
    expect(u.updateKind.value).toBe("shell");
    expect(u.updateOffer.value).toEqual({ version: "99.0.0", notes: "完整新壳" });
    expect(u.updateReady.value).toBe(true);
    expect(u.updateDialogOpen.value).toBe(false);
  });

  it("reports idle state accurately against active ddz, official link, and RPS duel games", async () => {
    const u = await import("./update");
    const { ddz } = await import("./ddz");
    const { linkGame, linkResult } = await import("./parkLink");
    const { duel } = await import("./room");

    expect(u.isUpdateIdle()).toBe(true);

    ddz.value = { phase: "play", closed: false } as unknown as typeof ddz.value;
    expect(u.isUpdateIdle()).toBe(false);
    ddz.value = null;
    expect(u.isUpdateIdle()).toBe(true);

    linkGame.value = { id: 1 } as unknown as typeof linkGame.value;
    linkResult.value = null;
    expect(u.isUpdateIdle()).toBe(false);
    linkResult.value = { id: 1, level: 1, cleared: 1, total: 1, prize: 0, reason: "clear", ms: 100 };
    expect(u.isUpdateIdle()).toBe(true);
    linkGame.value = null;
    linkResult.value = null;

    duel.value = { phase: "throw" } as unknown as typeof duel.value;
    expect(u.isUpdateIdle()).toBe(false);
    duel.value = { phase: "result" } as unknown as typeof duel.value;
    expect(u.isUpdateIdle()).toBe(true);
  });

  it("silently pre-downloads OTA when idle, keeps silent failures quiet, and relaunches on install", async () => {
    vi.useFakeTimers();
    const prepareOtaUpdate = vi.fn(async () => true);
    const prepareShellUpdate = vi.fn(async () => true);
    const applyShellUpdate = vi.fn(async () => true);
    const openAboutLink = vi.fn();
    const relaunch = vi.fn(async () => {});
    const emit = vi.fn(async () => {});
    const info = makeShellInfo();

    vi.doMock("../composables/tauri", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../composables/tauri")>()),
      isTauri: true,
      isPanelWindow: false,
      isMirrorWindow: false,
      isRaceWindow: false,
      windowLabel: "main",
      openAboutLink,
      writeLog: vi.fn(),
      getShellUpdateInfo: vi.fn(async () => info),
      prepareShellUpdate,
      applyShellUpdate,
      prepareOtaUpdate,
      revokeOtaVersions: vi.fn(async () => false),
    }));
    vi.doMock("@tauri-apps/plugin-process", () => ({ relaunch }));
    vi.doMock("@tauri-apps/api/event", () => ({ emit, emitTo: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

    answer = {
      version: APP_VERSION,
      notes: "",
      otaBundles: [
        { version: "98.5.0", baseShellVersion: APP_VERSION, baseBuildId: "build-abc", notes: "静默热更" },
      ],
    };

    const u = await import("./update");
    const { duel } = await import("./room");
    duel.value = { phase: "throw" } as unknown as typeof duel.value;

    await u.lookForUpdate();
    expect(u.updateKind.value).toBe("ota");
    expect(u.updateReady.value).toBe(false);
    expect(prepareOtaUpdate).not.toHaveBeenCalled();

    // Still busy after 15s -> still waiting.
    await vi.advanceTimersByTimeAsync(15000);
    expect(prepareOtaUpdate).not.toHaveBeenCalled();

    // Becomes idle -> next 15s tick triggers background prepare and flips updateReady.
    duel.value = null;
    await vi.advanceTimersByTimeAsync(15000);
    expect(prepareOtaUpdate).toHaveBeenCalledTimes(1);
    expect(u.updateReady.value).toBe(true);
    expect(u.updateFailed.value).toBe(false);

    // Already ready -> installUpdate relaunches directly without re-downloading.
    await u.installUpdate();
    expect(prepareOtaUpdate).toHaveBeenCalledTimes(1);
    expect(relaunch).toHaveBeenCalledTimes(1);
    expect(openAboutLink).not.toHaveBeenCalled();
  });

  it("does not set updateFailed on background prepare failure, and handles OTA vs shell install failures", async () => {
    const prepareOtaUpdate = vi.fn(async () => false);
    const applyShellUpdate = vi.fn(async () => false);
    const prepareShellUpdate = vi.fn(async () => false);
    const openAboutLink = vi.fn();
    const relaunch = vi.fn(async () => {});
    const info = makeShellInfo();

    vi.doMock("../composables/tauri", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../composables/tauri")>()),
      isTauri: true,
      isPanelWindow: false,
      isMirrorWindow: false,
      isRaceWindow: false,
      windowLabel: "main",
      openAboutLink,
      writeLog: vi.fn(),
      getShellUpdateInfo: vi.fn(async () => info),
      prepareShellUpdate,
      applyShellUpdate,
      prepareOtaUpdate,
      revokeOtaVersions: vi.fn(async () => false),
    }));
    vi.doMock("@tauri-apps/plugin-process", () => ({ relaunch }));
    vi.doMock("@tauri-apps/api/event", () => ({ emit: vi.fn(async () => {}), emitTo: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

    answer = {
      version: APP_VERSION,
      notes: "",
      otaBundles: [
        { version: "98.6.0", baseShellVersion: APP_VERSION, baseBuildId: "build-abc", notes: "热更测试" },
      ],
    };

    const u = await import("./update");
    await u.lookForUpdate();
    await vi.waitFor(() => expect(prepareOtaUpdate).toHaveBeenCalledTimes(1));
    // Silent background failure stays quiet.
    expect(u.updateReady.value).toBe(false);
    expect(u.updateFailed.value).toBe(false);

    // Manual install retries OTA and sets updateFailed without opening DOWNLOAD_PAGE.
    await u.installUpdate();
    expect(prepareOtaUpdate).toHaveBeenCalledTimes(2);
    expect(u.updateFailed.value).toBe(true);
    expect(openAboutLink).not.toHaveBeenCalled();

    // Shell failure falls back to DOWNLOAD_PAGE on the subsequent click.
    answer = { version: "99.0.0", notes: "新壳" };
    await u.lookForUpdate(false, true);
    expect(u.updateKind.value).toBe("shell");
    await u.installUpdate();
    expect(applyShellUpdate).toHaveBeenCalledWith("99.0.0", expect.any(Function));
    expect(u.updateFailed.value).toBe(true);
    expect(openAboutLink).not.toHaveBeenCalled();
    await u.installUpdate();
    expect(openAboutLink).toHaveBeenCalledWith(u.DOWNLOAD_PAGE);
  });

  it("marks a ready rollback prompt when revokeOtaVersions revokes the active OTA", async () => {
    const revokeOtaVersions = vi.fn(async () => true);
    const info = makeShellInfo({ activeBundleVersion: APP_VERSION, mode: "confirmed" });
    vi.doMock("../composables/tauri", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../composables/tauri")>()),
      isTauri: true,
      isPanelWindow: false,
      isMirrorWindow: false,
      isRaceWindow: false,
      windowLabel: "main",
      openAboutLink: vi.fn(),
      writeLog: vi.fn(),
      getShellUpdateInfo: vi.fn(async () => info),
      prepareShellUpdate: vi.fn(async () => false),
      applyShellUpdate: vi.fn(async () => false),
      prepareOtaUpdate: vi.fn(async () => false),
      revokeOtaVersions,
    }));

    answer = { version: APP_VERSION, notes: "", otaRevoke: [APP_VERSION] };
    const u = await import("./update");
    const { settings } = await import("./settings");
    const official = settings.serverUrl;
    settings.serverUrl = "https://custom.test";
    await u.lookForUpdate(false, true);
    expect(revokeOtaVersions).not.toHaveBeenCalled();
    settings.serverUrl = official;
    await u.lookForUpdate(false, true);
    expect(revokeOtaVersions).toHaveBeenCalledWith([APP_VERSION]);
    expect(u.otaRevoked.value).toBe(true);
    expect(u.updateKind.value).toBe("ota");
    expect(u.updateReady.value).toBe(true);
    expect(u.updateOffer.value?.version).toBe(APP_VERSION);
    expect(u.updateDialogOpen.value).toBe(false);
  });

  it("offers full shell update when running same-version OTA on an older native shell", async () => {
    const prepareShellUpdate = vi.fn(async () => true);
    const info = makeShellInfo({ shellVersion: "0.0.1", embeddedVersion: "0.0.1", activeBundleVersion: APP_VERSION, mode: "confirmed" });
    vi.doMock("../composables/tauri", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../composables/tauri")>()),
      isTauri: true,
      isPanelWindow: false,
      isMirrorWindow: false,
      isRaceWindow: false,
      windowLabel: "main",
      openAboutLink: vi.fn(),
      writeLog: vi.fn(),
      getShellUpdateInfo: vi.fn(async () => info),
      prepareShellUpdate,
      applyShellUpdate: vi.fn(async () => true),
      prepareOtaUpdate: vi.fn(async () => false),
      revokeOtaVersions: vi.fn(async () => false),
    }));
    vi.doMock("@tauri-apps/api/event", () => ({ emit: vi.fn(async () => {}), emitTo: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

    answer = { version: APP_VERSION, notes: "同版本号完整壳修复" };
    const u = await import("./update");
    await u.lookForUpdate();
    expect(u.updateKind.value).toBe("shell");
    expect(u.updateOffer.value?.version).toBe(APP_VERSION);
  });

  it("lists announcements newest first and opens the board while one is due", async () => {
    answer = { version: "0.0.1", notes: "", announcements: [
      { id: "a", title: "维护", body: "今晚", since: 100 }, { id: "b", title: "二" }, { id: "c", title: "新", since: 200 }, { title: "no id" },
    ] };
    let u = await import("./update");
    await u.lookForUpdate();
    expect(u.notices.value.map((a) => a.id)).toEqual(["c", "a", "b"]);
    expect(u.dueNotices.value.map((a) => a.id)).toEqual(["c", "a", "b"]);
    expect(u.noticeBoardShown.value).toBe(true);
    // Closing the board closes all of them, also after a restart.
    u.closeNoticeBoard();
    expect(u.dueNotices.value).toEqual([]);
    expect(u.noticeBoardShown.value).toBe(false);
    vi.resetModules();
    u = await import("./update");
    await u.lookForUpdate();
    expect(u.dueNotices.value).toEqual([]);
    expect(u.noticeBoardShown.value).toBe(false);
    // The top bar opens it again; closing it changes nothing more.
    u.openNoticeBoard();
    expect(u.noticeBoardShown.value).toBe(true);
    u.closeNoticeBoard();
    expect(u.noticeBoardShown.value).toBe(false);
  });

  it("stays shut when there are no announcements to show", async () => {
    answer = { version: "0.0.1", notes: "", announcements: [] };
    const u = await import("./update");
    await u.lookForUpdate();
    u.openNoticeBoard();
    expect(u.noticeBoardShown.value).toBe(false);
  });

  it("brings a daily announcement back the next China day until it is turned off", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 23:00 on 11-14 in China.
    vi.setSystemTime(Date.UTC(2026, 10, 14, 15, 0));
    answer = { version: "0.0.1", notes: "", announcements: [{ id: "d", title: "每天", body: "", daily: true }] };
    let u = await import("./update");
    await u.lookForUpdate();
    expect(u.dueNotices.value.map((a) => a.id)).toEqual(["d"]);
    u.closeNoticeBoard();
    expect(u.dueNotices.value).toEqual([]);
    expect(u.noticeSeen("d")).toBe(false);
    // The list comes again after midnight: due again, also after a restart.
    vi.setSystemTime(Date.UTC(2026, 10, 14, 16, 30));
    vi.resetModules();
    u = await import("./update");
    await u.lookForUpdate();
    expect(u.dueNotices.value.map((a) => a.id)).toEqual(["d"]);
    u.readNotice("d");
    expect(u.dueNotices.value).toEqual([]);
    vi.setSystemTime(Date.UTC(2026, 10, 16, 1, 0));
    await u.lookForUpdate(false, true);
    expect(u.dueNotices.value).toEqual([]);
    vi.useRealTimers();
  });

  it("keeps a notice's picture, button label and link only when they are well formed", async () => {
    const image = { url: "https://example.com/a.png", width: 640, height: 360 };
    answer = { version: "0.0.1", notes: "", announcements: [
      { id: "full", title: "全", body: "", since: 5, image, buttonLabel: "去看看", url: "https://www.bilibili.com/video/BV1xx411c7mD" },
      { id: "http-image", title: "图", body: "", since: 4, image: { ...image, url: "http://example.com/a.png" } },
      { id: "zero-width", title: "宽", body: "", since: 3, image: { ...image, width: 0 } },
      { id: "http-link", title: "链", body: "", since: 2, url: "http://www.bilibili.com/video/BV1xx411c7mD" },
      { id: "old", title: "旧", body: "旧公告", since: 1 },
    ] };
    const u = await import("./update");
    await u.lookForUpdate();
    const byId = new Map(u.notices.value.map((a) => [a.id, a]));
    expect([...byId.keys()]).toEqual(["full", "http-image", "zero-width", "http-link", "old"]);
    expect(byId.get("full")).toMatchObject({ image, buttonLabel: "去看看", url: "https://www.bilibili.com/video/BV1xx411c7mD" });
    expect(byId.get("http-image")?.image).toBeNull();
    expect(byId.get("zero-width")?.image).toBeNull();
    expect(byId.get("http-link")?.url).toBeNull();
    expect(byId.get("old")).toMatchObject({ body: "旧公告", image: null, buttonLabel: "", url: null });
  });

  it("dates announcements by the China day, with the year only when it is not this one", async () => {
    const u = await import("./update");
    const now = Date.UTC(2026, 10, 15, 4, 0);
    // 16:30 UTC on 11-14 is 00:30 on 11-15 in China.
    expect(u.noticeDate(Date.UTC(2026, 10, 14, 16, 30) / 1000, now)).toBe("11月15日");
    expect(u.noticeDate(Date.UTC(2025, 11, 31, 3, 0) / 1000, now)).toBe("2025年12月31日");
  });
});

describe("before the terms are agreed", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks nothing until the player agrees, then checks at once", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ version: "0.0.1", notes: "" }) }));
    vi.stubGlobal("fetch", fetch);
    const { settings } = await import("./settings");
    const u = await import("./update");
    const stop = u.watchRelease();
    await u.lookForUpdate();
    expect(fetch).not.toHaveBeenCalled();
    settings.termsAgreed = TERMS_VERSION;
    settings.statementSeen = APP_VERSION;
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    stop();
  });
});
