import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { TERMS_VERSION } from "../legal";
import { manifest } from "../manifest";
import { withEconomy } from "../test/economy";
import { APP_VERSION } from "../version";

const response = (data: unknown) => ({ ok: true, json: async () => data }) as Response;
const [SKIN_A, SKIN_B] = manifest.skins.map((s) => s.name);

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.doUnmock("../edition");
  vi.stubGlobal("localStorage", { getItem: withEconomy(() => null, "http://a"), setItem: () => {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(1000);
  vi.useRealTimers();
  vi.doUnmock("../edition");
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("rollStartupCharacter", () => {
  it("picks immediately when the pool contains only starter members", async () => {
    const { settings } = await import("../stores/settings");
    const { rollStartupCharacter } = await import("../stores/player");
    settings.character = "心宜";
    settings.randomSkins = ["嘉然", "贝拉", "乃琳"];

    rollStartupCharacter(() => 0.4);
    expect(settings.character).toBe("贝拉");

    rollStartupCharacter(() => 0.99);
    expect(settings.character).toBe("乃琳");
  });

  it("waits for first refresh when pool has unlockable skins and filters out unowned ones", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/collection")) return response({ owned: { [`char:${SKIN_A}`]: 1 }, recent: [] });
      return response({ player: "p1", shards: 0 });
    });

    const { settings } = await import("../stores/settings");
    settings.serverUrl = "http://a";
    settings.termsAgreed = TERMS_VERSION;
    settings.statementSeen = APP_VERSION;
    settings.character = "心宜";
    settings.randomSkins = [SKIN_B!, SKIN_A!, "嘉然"];

    const { refresh, rollStartupCharacter } = await import("../stores/player");
    // Before collection arrives, locked skins defer selection instead of rolling unowned entries.
    rollStartupCharacter(() => 0);
    expect(settings.character).toBe("心宜");

    await refresh();
    // SKIN_B is unowned and must be filtered out; only owned SKIN_A or starter 嘉然 can be picked.
    expect([SKIN_A, "嘉然"]).toContain(settings.character);
    expect(settings.character).not.toBe(SKIN_B);
  });

  it("keeps the current character when refresh finds none of the pooled skins owned", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/collection")) return response({ owned: {}, recent: [] });
      return response({ player: "p1", shards: 0 });
    });

    const { settings } = await import("../stores/settings");
    settings.serverUrl = "http://a";
    settings.termsAgreed = TERMS_VERSION;
    settings.statementSeen = APP_VERSION;
    settings.character = "贝拉";
    settings.randomSkins = [SKIN_A!, SKIN_B!];

    const { refresh, rollStartupCharacter } = await import("../stores/player");
    rollStartupCharacter(() => 0);
    expect(settings.character).toBe("贝拉");

    await refresh();
    expect(settings.character).toBe("贝拉");
  });

  it("rolls immediately when pooled skins are already owned in collection", async () => {
    const { settings } = await import("../stores/settings");
    const { collection, rollStartupCharacter } = await import("../stores/player");
    collection.owned = { [`char:${SKIN_A}`]: 1, [`char:${SKIN_B}`]: 1 };
    settings.character = "嘉然";
    settings.randomSkins = [SKIN_A!, SKIN_B!];

    rollStartupCharacter(() => 0);
    expect(settings.character).toBe(SKIN_A);

    rollStartupCharacter(() => 0.99);
    expect(settings.character).toBe(SKIN_B);
  });

  it("rolls skins immediately in standalone edition where every skin is owned", async () => {
    vi.doMock("../edition", async (orig) => ({
      ...(await orig<typeof import("../edition")>()),
      STANDALONE: true,
    }));

    const { settings } = await import("../stores/settings");
    const { rollStartupCharacter } = await import("../stores/player");
    settings.character = "嘉然";
    settings.randomSkins = [SKIN_A!, SKIN_B!];

    rollStartupCharacter(() => 0.99);
    expect(settings.character).toBe(SKIN_B);
  });

  it("preserves startup random roll and syncs it when an expired account falls back to guest save", async () => {
    const store = new Map<string, string>([
      ["asoultappo.account.v1", JSON.stringify({
        server: "https://len5010.top/tappo",
        token: "expired-jwt",
        user: { id: 1, username: "u", email: "u@example.com" },
      })],
      ["asoultappo.loadoutOwner.v1", "https://len5010.top/tappo|acct-player"],
    ]);
    vi.stubGlobal("localStorage", {
      getItem: withEconomy((k: string) => store.get(k) ?? null, "https://len5010.top/tappo"),
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    const pushed: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("Authorization") ?? "";
      if (auth === "Bearer expired-jwt") {
        return {
          ok: false,
          status: 401,
          json: async () => ({ detail: { code: "account_expired", message: "登录已过期" } }),
        } as Response;
      }
      if (url.endsWith("/collection")) return response({ owned: {}, recent: [] });
      if (url.endsWith("/loadout?photos=1") && init?.method === "POST") {
        pushed.push(JSON.parse(String(init.body)));
        return response({ ok: true });
      }
      if (url.endsWith("/loadout?photos=1")) return response({ character: "贝拉", favorites: [], plate: null, showcase: [] });
      return response({ player: "guest-player", shards: 0 });
    });

    const { settings } = await import("../stores/settings");
    settings.serverUrl = "https://len5010.top/tappo";
    settings.termsAgreed = TERMS_VERSION;
    settings.statementSeen = APP_VERSION;
    settings.character = "心宜";
    settings.randomSkins = ["嘉然"];

    const { refresh, rollStartupCharacter } = await import("../stores/player");
    rollStartupCharacter(() => 0);
    expect(settings.character).toBe("嘉然");

    // First refresh sees account_expired and signs out to guest save; second refresh loads guest loadout ("贝拉")
    // and must re-apply the startup roll ("嘉然") and push it to the guest save.
    await refresh();
    await refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(settings.character).toBe("嘉然");
    expect(pushed).toEqual([expect.objectContaining({ character: "嘉然" })]);
  });
});

describe("SkinDetail random pool toggle", () => {
  async function renderDetail(name: string): Promise<string> {
    const { default: SkinDetail } = await import("./SkinDetail.vue");
    const ctx: { teleports?: Record<string, string> } = {};
    const html = await renderToString(createSSRApp({ render: () => h(SkinDetail, { name }) }), ctx);
    return html + (ctx.teleports?.[".panel-overlay"] ?? "");
  }

  it("renders toggle state changes for an owned skin and hides the toggle when unowned", async () => {
    const { settings, toggleRandomSkin } = await import("../stores/settings");
    const { collection } = await import("../stores/player");
    collection.owned = { [`char:${SKIN_A}`]: 1 };
    settings.randomSkins = [];

    const offHtml = await renderDetail(SKIN_A!);
    expect(offHtml).toContain("equip-row");
    const offBtn = offHtml.match(/<button[^>]*\brandom-btn\b[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(offBtn).toContain("开机随机");
    expect(offBtn).not.toContain("已在随机池");
    expect(offBtn).not.toMatch(/\bactive\b/);
    expect(offBtn).toContain('aria-pressed="false"');

    expect(toggleRandomSkin(SKIN_A!)).toBe(true);
    const onHtml = await renderDetail(SKIN_A!);
    const onBtn = onHtml.match(/<button[^>]*\brandom-btn\b[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(onBtn).toMatch(/\bactive\b/);
    expect(onBtn).toContain("已在随机池");
    expect(onBtn).toContain('aria-pressed="true"');

    expect(toggleRandomSkin(SKIN_A!)).toBe(false);
    const toggledOffHtml = await renderDetail(SKIN_A!);
    const toggledOffBtn = toggledOffHtml.match(/<button[^>]*\brandom-btn\b[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(toggledOffBtn).toContain("开机随机");
    expect(toggledOffBtn).not.toContain("已在随机池");
    expect(toggledOffBtn).toContain('aria-pressed="false"');

    const lockedHtml = await renderDetail(SKIN_B!);
    expect(lockedHtml).not.toContain("random-btn");
    expect(lockedHtml).toContain("去共鸣获取");
  });
});

describe("SkinAlbum random pool filter, counter, and badges", () => {
  it("shows online filters, counts owned pool entries including base members, and marks owned pooled skins", async () => {
    const { settings, toggleRandomSkin } = await import("../stores/settings");
    const { collection } = await import("../stores/player");
    const { default: SkinAlbum } = await import("./SkinAlbum.vue");
    collection.owned = { [`char:${SKIN_A}`]: 1 };
    settings.randomSkins = [];

    const initialHtml = await renderToString(createSSRApp({ render: () => h(SkinAlbum) }));
    expect(initialHtml).toContain("全部");
    expect(initialHtml).toContain("已拥有");
    expect(initialHtml).toContain("未拥有");
    expect(initialHtml).toContain("开机随机");
    expect(initialHtml).not.toContain("random-stat");
    expect(initialHtml).not.toContain("rand-mark");

    // Base member + owned skin + unowned skin -> ownedRandomCount must be 2, and only owned skin gets a badge.
    toggleRandomSkin("嘉然");
    toggleRandomSkin(SKIN_A!);
    toggleRandomSkin(SKIN_B!);
    const pooledHtml = await renderToString(createSSRApp({ render: () => h(SkinAlbum) }));
    expect(pooledHtml).toMatch(/class="random-stat"[\s\S]*开机随机\s*<b[^>]*>2<\/b>/);
    expect(pooledHtml.match(/class="rand-mark ui-tag on-art"/g)).toHaveLength(1);
    expect(pooledHtml).toContain('title="已在开机随机池"');

    // Verify random filter behavior via component setup bindings.
    let setupState!: { filter: Ref<string>; skins: Ref<{ name: string }[]>; ownedRandomCount: Ref<number> };
    await renderToString(createSSRApp({
      setup() {
        setupState = SkinAlbum.setup!({} as never, { emit() {}, expose() {}, attrs: {}, slots: {} } as never) as unknown as typeof setupState;
        return () => null;
      },
    }));
    expect(setupState.ownedRandomCount.value).toBe(2);
    setupState.filter.value = "random";
    expect(setupState.skins.value.map((s) => s.name)).toEqual(["嘉然", SKIN_A]);

    // When only a base member is in the pool, random filter still displays it to match ownedRandomCount = 1.
    settings.randomSkins = ["嘉然"];
    expect(setupState.ownedRandomCount.value).toBe(1);
    expect(setupState.skins.value.map((s) => s.name)).toEqual(["嘉然"]);

    settings.randomSkins = [SKIN_B!];
    expect(setupState.ownedRandomCount.value).toBe(0);
    expect(setupState.skins.value).toEqual([]);
  });

  it("shows only all and random filters in standalone edition", async () => {
    vi.doMock("../edition", async (orig) => ({
      ...(await orig<typeof import("../edition")>()),
      STANDALONE: true,
    }));

    const { settings, toggleRandomSkin } = await import("../stores/settings");
    const { default: SkinAlbum } = await import("./SkinAlbum.vue");
    settings.randomSkins = [];
    toggleRandomSkin(SKIN_A!);

    const html = await renderToString(createSSRApp({ render: () => h(SkinAlbum) }));
    expect(html).toContain("全部");
    expect(html).toContain("开机随机");
    expect(html).not.toContain("未拥有");
    expect(html).toMatch(/class="random-stat"[\s\S]*开机随机\s*<b[^>]*>1<\/b>/);
    expect(html.match(/class="rand-mark ui-tag on-art"/g)).toHaveLength(1);
  });
});

describe("EmotesPage pet shelf random toggles", () => {
  it("renders dice toggles on owned pets, highlights selected entries, and shows clear control", async () => {
    const { settings, toggleRandomSkin } = await import("../stores/settings");
    const { collection } = await import("../stores/player");
    const { default: EmotesPage } = await import("./EmotesPage.vue");
    collection.owned = { [`char:${SKIN_A}`]: 1 };
    settings.randomSkins = [];

    const beforeHtml = await renderToString(createSSRApp({ render: () => h(EmotesPage) }));
    expect(beforeHtml).toContain('aria-label="嘉然 加入开机随机"');
    expect(beforeHtml).toContain(`aria-label="${SKIN_A} 加入开机随机"`);
    expect(beforeHtml).not.toContain(`aria-label="${SKIN_B} `);
    expect(beforeHtml).not.toContain("rand-clear");

    toggleRandomSkin("嘉然");
    toggleRandomSkin(SKIN_A!);
    const afterHtml = await renderToString(createSSRApp({ render: () => h(EmotesPage) }));
    expect(afterHtml).toContain("开机随机 2");
    expect(afterHtml).toContain("rand-clear");
    expect(afterHtml).toContain("清空");
    const jiaranBtn = afterHtml.match(/<button[^>]*aria-label="嘉然 移出开机随机"[^>]*>/)?.[0] ?? "";
    expect(jiaranBtn).toMatch(/\brand-mini\b/);
    expect(jiaranBtn).toMatch(/\bon\b/);
    expect(jiaranBtn).toContain('aria-pressed="true"');
    const skinBtn = afterHtml.match(new RegExp(`<button[^>]*aria-label="${SKIN_A} 移出开机随机"[^>]*>`))?.[0] ?? "";
    expect(skinBtn).toMatch(/\brand-mini\b/);
    expect(skinBtn).toMatch(/\bon\b/);
    expect(skinBtn).toContain('aria-pressed="true"');

    settings.randomSkins = [];
    const clearedHtml = await renderToString(createSSRApp({ render: () => h(EmotesPage) }));
    expect(clearedHtml).not.toContain("rand-clear");
    expect(clearedHtml).not.toContain("开机随机 2");
  });
});
