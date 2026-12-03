import { createRenderer, createSSRApp, h, ssrContextKey, type Component } from "vue";
import { renderToString } from "vue/server-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GripMenu, { canSwitchMonitor, nextMonitorShown } from "./GripMenu.vue";

const render = (props: { plate: boolean; shardPop: boolean; docked?: boolean }) =>
  renderToString(createSSRApp({ render: () => h(GripMenu, props) }));

it("folds only a strip that stays: a docked pet's strip has nothing to fold", async () => {
  const pinned = await render({ plate: false, shardPop: true });
  expect(pinned).toContain("收起任务栏");
  expect(pinned).toContain("换成铭牌");
  const docked = await render({ plate: false, shardPop: true, docked: true });
  expect(docked).not.toContain("收起任务栏");
  expect(docked).toContain("换成铭牌");
  expect(docked).toContain("番茄钟");
  expect(docked).toContain("待办");
});

it("offers the strip back on a docked pet's plate without a fold entry", async () => {
  const html = await render({ plate: true, shardPop: false, docked: true });
  expect(html).toContain("换回任务栏");
  expect(html).not.toContain("换成铭牌");
  expect(html).not.toContain("收起任务栏");
});

describe("the next monitor in the menu", () => {
  const env = vi.hoisted(() => ({ shell: null as string | null, monitors: 1, fails: false }));
  vi.mock("@tauri-apps/api/window", () => ({
    availableMonitors: async () => {
      if (env.fails) throw new Error("not in the app");
      return Array.from({ length: env.monitors }, (_, i) => ({ name: `m${i}` }));
    },
  }));
  vi.mock("../stores/update", () => ({
    ensureShellInfo: async () => (env.shell === null ? null : { shellVersion: env.shell }),
  }));
  vi.mock("../version", () => ({ APP_VERSION: "1.3.1" }));

  beforeEach(() => {
    env.shell = null;
    env.monitors = 1;
    env.fails = false;
  });

  it("is offered on a shell newer than 1.3.1 with two monitors or more", () => {
    expect(nextMonitorShown("1.3.2", 2)).toBe(true);
    expect(nextMonitorShown("1.4.0", 3)).toBe(true);
    expect(nextMonitorShown("1.3.2-beta.1", 2)).toBe(true);
    // The command is not in 1.3.1's shell, which runs the update bundles after it.
    expect(nextMonitorShown("1.3.1", 2)).toBe(false);
    expect(nextMonitorShown("1.3.0", 2)).toBe(false);
    expect(nextMonitorShown("1.3.2", 1)).toBe(false);
    expect(nextMonitorShown("1.3.2", 0)).toBe(false);
    expect(nextMonitorShown("not a version", 2)).toBe(false);
  });

  it("falls back on the app's own version where the shell's is not known", () => {
    // APP_VERSION is 1.3.1 here.
    expect(nextMonitorShown(null, 2)).toBe(false);
    expect(nextMonitorShown("", 2)).toBe(false);
  });

  it("asks the shell's version and the monitors as the menu opens", async () => {
    env.shell = "1.3.2";
    env.monitors = 2;
    expect(await canSwitchMonitor()).toBe(true);
    env.monitors = 1;
    expect(await canSwitchMonitor()).toBe(false);
    env.monitors = 2;
    env.shell = "1.3.1";
    expect(await canSwitchMonitor()).toBe(false);
    env.shell = null;
    expect(await canSwitchMonitor()).toBe(false);
    env.shell = "1.3.2";
    env.fails = true;
    expect(await canSwitchMonitor()).toBe(false);
  });

  it("is not in the menu as it is first drawn", async () => {
    env.shell = "1.3.2";
    env.monitors = 2;
    expect(await render({ plate: false, shardPop: true })).not.toContain("换到下一个显示器");
  });

  /** Whether the menu, mounted and left to ask what it asks as it opens, offers the next monitor. */
  async function offered(): Promise<boolean> {
    let state: { monitors?: boolean } | undefined;
    const app = createRenderer<object, object>({
      createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: () => {},
      setElementText: () => {}, insert: () => {}, remove: () => {}, parentNode: () => null, nextSibling: () => null,
      patchProp: () => {},
    }).createApp({ render: () => h({ ...GripMenu, render: () => null } as Component, { plate: false, shardPop: true }) });
    // The tests compile the menu for the server, whose setup asks for this.
    app.provide(ssrContextKey, { modules: new Set() });
    app.mixin({
      created() {
        const inst = this.$ as unknown as { type?: { __name?: string }; setupState?: { monitors?: boolean } };
        if (inst?.type?.__name === "GripMenu") state = inst.setupState;
      },
    });
    app.mount({});
    for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0));
    const shown = !!state?.monitors;
    app.unmount();
    return shown;
  }

  it("comes into the open menu with two monitors on a newer shell", async () => {
    env.shell = "1.3.2";
    env.monitors = 2;
    expect(await offered()).toBe(true);
  });

  it("stays out of the open menu with one monitor, on the 1.3.1 shell, or outside the app", async () => {
    for (const [shell, monitors, fails] of [["1.3.2", 1, false], ["1.3.1", 2, false], [null, 2, false], ["1.3.2", 2, true]] as const) {
      Object.assign(env, { shell, monitors, fails });
      expect(await offered()).toBe(false);
    }
  });
});
