import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("../../composables/tauri");
});

async function load(panel: { isPanelWindow: boolean; answer?: (on: boolean) => Promise<boolean> }) {
  const asks: boolean[] = [];
  let shellBack: ((on: boolean) => void) | undefined;
  vi.doMock("../../composables/tauri", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../composables/tauri")>()),
    isPanelWindow: panel.isPanelWindow,
    setPanelFullscreen: (on: boolean) => {
      asks.push(on);
      return panel.answer ? panel.answer(on) : Promise.resolve(on);
    },
    listenPanelFullscreen: (cb: (on: boolean) => void) => {
      shellBack = cb;
      return Promise.resolve(() => {});
    },
  }));
  const { fullScreen, ui } = await import("../../stores/ui");
  const { parkTab } = await import("./band");
  const { setLinkFull } = await import("./linkFull");
  ui.page = "park";
  parkTab.value = "link";
  fullScreen.value = false;
  await nextTick();
  return { fullScreen, ui, parkTab, setLinkFull, asks, shellBack: () => shellBack };
}

describe("tile matching over the whole screen", () => {
  it("spreads over the page in the browser preview and back, without asking the shell", async () => {
    const { fullScreen, setLinkFull, asks } = await load({ isPanelWindow: false });
    await setLinkFull(true);
    expect(fullScreen.value).toBe(true);
    await setLinkFull(false);
    expect(fullScreen.value).toBe(false);
    expect(asks).toEqual([]);
  });

  it("goes back as the park's tab or the page changes", async () => {
    const { fullScreen, ui, parkTab, setLinkFull } = await load({ isPanelWindow: false });
    await setLinkFull(true);
    parkTab.value = "coin";
    await nextTick();
    expect(fullScreen.value).toBe(false);
    parkTab.value = "link";
    await setLinkFull(true);
    ui.page = "resonance";
    await nextTick();
    expect(fullScreen.value).toBe(false);
  });

  it("goes full only once the window does, and stays put when the shell refuses", async () => {
    let settle: (v: boolean) => void = () => {};
    const { fullScreen, setLinkFull, asks } = await load({
      isPanelWindow: true,
      answer: () => new Promise<boolean>((r) => (settle = r)),
    });
    const going = setLinkFull(true);
    expect(fullScreen.value).toBe(false);
    settle(false);
    await going;
    expect(fullScreen.value).toBe(false);
    expect(asks).toEqual([true]);
  });

  it("goes back at once, and the last ask wins over an answer still on its way", async () => {
    const answers: ((v: boolean) => void)[] = [];
    const { fullScreen, setLinkFull } = await load({
      isPanelWindow: true,
      answer: () => new Promise<boolean>((r) => answers.push(r)),
    });
    const on = setLinkFull(true);
    const off = setLinkFull(false);
    expect(fullScreen.value).toBe(false);
    answers[1](false);
    await off;
    answers[0](true);
    await on;
    expect(fullScreen.value).toBe(false);
  });

  it("follows the shell putting the panel back as it hides it", async () => {
    const { fullScreen, setLinkFull, shellBack } = await load({ isPanelWindow: true });
    await setLinkFull(true);
    expect(fullScreen.value).toBe(true);
    shellBack()?.(false);
    expect(fullScreen.value).toBe(false);
  });
});
