// The draw's and the stage's frame loops, players and preloads, run offline: a renderer without layout or raster, a
// frame clock and media stand-ins (from the 1.3.1 performance audit).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRenderer, createSSRApp, h, markRaw, nextTick, reactive, ssrContextKey, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import StageFilm from "./StageFilm.vue";
import RevealScene from "./RevealScene.vue";
import RevealTile from "./RevealTile.vue";
import { entriesOf } from "./reveal-board";
import RevealSpotlight from "./RevealSpotlight.vue";
import { manifest } from "../manifest";
import { collectible } from "../items";
import { windowVisible } from "../stores/activity";
import { playCardVideo } from "../audio/cardSound";
import { settings } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import { ground, stageHush } from "../stores/ui";
import { setEconomy } from "../stores/economy";
import { exampleEconomy } from "../test/economy";
import type { Rect } from "./stageCamera";
import { holdStageSource } from "../videoSource";

// The clip plays from its own URL unless a test hands the player one read whole (videoSource.ts).
vi.mock("../videoSource", async (load) => ({
  ...(await load<typeof import("../videoSource")>()),
  holdStageSource: vi.fn((src: string) => ({ url: src, release() {} })),
}));

const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  setText() {}, setElementText() {}, insert() {}, remove() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null,
});
const unmounts: (() => void)[] = [];
function mountSetup(setup: () => void) {
  const app = renderer.createApp({ setup() { setup(); return () => null; } });
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount({});
  const unmount = () => app.unmount();
  unmounts.push(unmount);
  return unmount;
}

const frames = new Map<number, FrameRequestCallback>();
let id = 0;
function frameAt(ms: number) {
  vi.mocked(performance.now).mockReturnValue(ms);
  const waiting = [...frames];
  for (const [key, run] of waiting) if (frames.delete(key)) run(ms);
  return waiting.length;
}

const previous = { muted: settings.stageMuted, audio: settings.cardAudio, motion: reducedMotion.value, visible: windowVisible.value };
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(performance, "now").mockReturnValue(0);
  const events = new EventTarget();
  vi.stubGlobal("window", {
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
  });
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { frames.set(++id, run); return id; });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  settings.stageMuted = false;
  settings.cardAudio = true;
  reducedMotion.value = false;
});
afterEach(() => {
  while (unmounts.length) unmounts.pop()!();
  frames.clear();
  stageHush.value = "";
  Object.assign(ground, { drawNight: false, film: false, whole: false, banner: false, aulos: false, quake: "" });
  settings.stageMuted = previous.muted;
  settings.cardAudio = previous.audio;
  reducedMotion.value = previous.motion;
  windowVisible.value = previous.visible;
  setEconomy(exampleEconomy);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const full: Rect = { x: 0, y: 0, w: 980, h: 700 };
const cropped: Rect = { x: 0, y: 0, w: 882, h: 630 };
function film(filmUp: boolean) {
  const camera = { fps: 30, width: 1920, height: 800, at: 0.5, intro: { end: 0, x: 960, span: 1920, at: 0.5 }, x: [] };
  const props = reactive({ src: "", film: filmUp, skip: true, until: 13, on: true, follow: false, ground: full, art: full, camera: async () => camera });
  const media = markRaw({
    currentTime: 0, paused: true, ended: false, muted: false, volume: 1,
    async play() { this.paused = false; }, pause() { this.paused = true; },
    released: false, removeAttribute() { this.released = true; }, load() {},
  });
  const writes: string[] = [];
  type ElementRef = Ref<{ style: object }>;
  let state!: {
    video: Ref<typeof media>; reel: ElementRef; clip: ElementRef; fade: ElementRef; dark: ElementRef;
    kick(): void; land(): void; onTime(): void; onEnded(): void; onPause(): void; phase: Ref<string>;
  };
  const emitted: string[] = [];
  mountSetup(() => {
    state = StageFilm.setup!(props as never, {
      expose() {},
      emit(event: string) { emitted.push(event); if (event === "land") props.film = false; },
    } as never) as unknown as typeof state;
    state.video.value = media;
    for (const name of ["reel", "clip", "fade", "dark"] as const) {
      state[name].value = markRaw({ style: new Proxy({}, {
        set(_target, property) { writes.push(name + "." + String(property)); return true; },
      }) });
    }
  });
  return { state, props, media, writes, emitted };
}

it("lands the film from inside a frame with one stage loop, however many wake-ups arrive at once", async () => {
  const { state, props, media, emitted } = film(true);
  await vi.advanceTimersByTimeAsync(3000);
  state.kick(); // video 的 play 事件
  media.currentTime = props.until;
  expect(frameAt(3016)).toBe(1);
  expect(state.phase.value).toBe("push");
  state.onTime();
  state.land();
  state.onEnded();
  state.kick();
  props.art = cropped;
  await nextTick();
  expect(frames.size).toBe(1);
  // One loop through the push and the box easing in; then the fixed window rests.
  for (let i = 1; i <= 150; i++) expect(frameAt(3016 + i * 1000 / 60)).toBeLessThanOrEqual(1);
  expect(emitted.filter((event) => event === "land")).toHaveLength(1);
  expect(emitted.filter((event) => event === "landed")).toHaveLength(1);
  expect(state.phase.value).toBe("stage");
  unmounts.pop()!();
  expect(frames.size).toBe(0);
});

it("eases the stage into a new box frame by frame, then lets the loop rest while the window stays put", async () => {
  const { state, props, media, writes } = film(false);
  state.kick();
  props.art = cropped;
  await nextTick();
  for (let i = 1; i <= 42; i++) {
    media.currentTime += 1 / 60;
    writes.length = 0;
    expect(frameAt(i * 1000 / 60)).toBe(1);
    expect(writes).toContain("clip.clipPath");
  }
  for (let i = 1; i <= 60; i++) {
    media.currentTime += 1 / 60;
    frameAt(700 + i * 1000 / 60);
  }
  expect(frames.size).toBe(0);
  // A new box wakes it again.
  props.art = full;
  await nextTick();
  expect(frames.size).toBe(1);
});

it("keeps the stage stopped when it is turned off during the push", async () => {
  const { state, props, media } = film(true);
  state.land();
  await nextTick();
  expect(state.phase.value).toBe("push");
  expect(media.paused).toBe(false);
  props.on = false;
  await nextTick();
  expect(media.paused).toBe(true);
  state.onPause();
  frameAt(1200);
  expect([state.phase.value, media.paused]).toEqual(["stage", true]);
});

it("rolls the film once the clip read whole comes, holding it until then", async () => {
  let arrive!: (url: string) => void;
  vi.mocked(holdStageSource).mockReturnValueOnce({ url: new Promise<string>((done) => { arrive = done; }), release() {} });
  const { media, emitted } = film(true);
  await vi.advanceTimersByTimeAsync(3000);
  expect(media.paused).toBe(true);
  arrive("blob:clip");
  await vi.advanceTimersByTimeAsync(0);
  expect(media.paused).toBe(false);
  expect(emitted).not.toContain("broken");
});

it("gives the player up where the clip read whole fails or never comes", async () => {
  vi.mocked(holdStageSource).mockReturnValueOnce({ url: new Promise<string>(() => {}), release() {} });
  const slow = film(true);
  await vi.advanceTimersByTimeAsync(9000);
  expect(slow.emitted).not.toContain("broken");
  await vi.advanceTimersByTimeAsync(1500);
  expect(slow.emitted.filter((event) => event === "broken")).toHaveLength(1);
  expect(slow.media.paused).toBe(true);

  vi.mocked(holdStageSource).mockReturnValueOnce({ url: Promise.reject(new Error("stage clip: 500")), release() {} });
  const failed = film(true);
  await vi.advanceTimersByTimeAsync(11000);
  expect(failed.emitted.filter((event) => event === "broken")).toHaveLength(1);
  expect(failed.media.paused).toBe(true);
});

it("plays a card video on muted only where audible playback is refused, not where a pause cut it short", async () => {
  let reject!: (reason: unknown) => void;
  const cut = { muted: false, volume: 1, play: vi.fn()
    .mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail; })).mockResolvedValue(undefined) };
  playCardVideo(cut as unknown as HTMLVideoElement);
  reject(new DOMException("paused", "AbortError"));
  await Promise.resolve();
  expect([cut.play.mock.calls.length, cut.muted]).toEqual([1, false]);

  const refused = { muted: false, volume: 1, play: vi.fn()
    .mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail; })).mockResolvedValue(undefined) };
  playCardVideo(refused as unknown as HTMLVideoElement);
  reject(new DOMException("no gesture", "NotAllowedError"));
  await Promise.resolve();
  expect([refused.play.mock.calls.length, refused.muted]).toEqual([2, true]);
});

it("rests a landed holo spotlight's lean while the panel is hidden, and picks it up when shown", async () => {
  const card = manifest.cards.find((item) => item.holo)!;
  const props = { entry: { card, holo: true, item: { kind: "card" }, drop: { rarity: card.rarity } } };
  type Spot = { hero: Ref<unknown>; tilt: Ref<unknown>; pageActive: Ref<boolean>; foilTilt: Ref<{ rx: number; ry: number }> };
  let spot!: Spot;
  mountSetup(() => {
    spot = RevealSpotlight.setup!(props as never, { expose() {}, emit() {} } as never) as unknown as Spot;
    spot.hero.value = markRaw({ getBoundingClientRect: () => ({ width: 300 }), animate: () => ({ finished: Promise.resolve() }) });
    spot.tilt.value = markRaw({ style: { setProperty() {} } });
  });
  await Promise.resolve();
  windowVisible.value = false;
  await nextTick();
  expect(spot.pageActive.value).toBe(false);
  frameAt(1000 / 60);
  const held = spot.foilTilt.value;
  for (let i = 2; i <= 60; i++) expect(frameAt(i * 1000 / 60)).toBe(0);
  expect(spot.foilTilt.value).toBe(held);
  windowVisible.value = true;
  await nextTick();
  expect(frames.size).toBe(1);
  unmounts.pop()!();
  expect(frames.size).toBe(0);
});

it("shares the stage frame when the clip time finds the film's end first; the sound's fade takes a frame of its own", async () => {
  const { state, props, media } = film(true);
  await vi.advanceTimersByTimeAsync(3000);
  media.currentTime = props.until;
  state.onTime();
  state.onTime();
  state.kick();
  props.art = cropped;
  await nextTick();
  expect(frames.size).toBe(1);
  stageHush.value = "fade";
  await nextTick();
  stageHush.value = "";
  await nextTick();
  stageHush.value = "fade";
  await nextTick();
  expect(frames.size).toBe(2);
  expect(frameAt(1400)).toBe(2);
  // The push and the fade are both over by then, and the fixed window rests.
  expect(frames.size).toBe(0);
  unmounts.pop()!();
  expect(frames.size).toBe(0);
  expect(media.released).toBe(true);
});

it("rests the band of light on the backs of turned tiles, not on the sealed ones", async () => {
  const card = manifest.cards.find((c) => !c.video && c.tier === "normal")!;
  const drop = { rarity: card.rarity, item: "card:" + card.id, new: true, count: 1, shards: 0 };
  const entries = entriesOf(Array.from({ length: 10 }, () => drop));
  expect(entries.every((entry) => entry.sealed)).toBe(true);
  const board = (open: boolean) => renderToString(createSSRApp({ render: () => h("div", entries.map((entry, index) =>
    h(RevealTile, { entry, index, open, turned: open, calm: false, lifted: false, night: true }),
  )) }));
  expect((await board(true)).match(/class="back calm"/g)).toHaveLength(10);
  expect((await board(false)).match(/class="back calm"/g)).toBeNull();
});

it("makes ready only the next two spotlit cards' art, holo copies included", async () => {
  const images: HeldImage[] = [];
  class HeldImage {
    src = "";
    crossOrigin = "";
    constructor() { images.push(this); }
    decode() { return Promise.resolve(); }
    onload: (() => void) | null = null;
  }
  vi.stubGlobal("Image", HeldImage);
  const holos = manifest.cards.filter((c) => c.holo && !c.video).slice(0, 3);
  const common = collectible.find((i) => i.kind === "emote" && i.rarity === "common")!;
  const drops = [
    ...holos.map((c) => ({ item: "card:" + c.id, rarity: c.rarity, holo: true, new: true, count: 1, shards: 0 })),
    ...Array.from({ length: 7 }, () => ({ item: common.id, rarity: "common" as const, new: false, count: 1, shards: 0 })),
  ];
  const list = entriesOf(drops);
  // 保留真实稀有度、spot 和图片种类，仅把素材引用指向测试的本地路径。
  for (const entry of list) if (entry.card?.holo) {
    const c = entry.card;
    entry.card = { ...c, full: "bundle:" + c.id + ".webp", holo: { ...entry.card.holo, mask: "bundle:" + c.id + "-mask.webp" } };
  }
  let preload!: (entries: typeof list) => void;
  await renderToString(createSSRApp({ setup() {
    const state = RevealScene.setup!({} as never, { expose() {}, emit() {} } as never) as unknown as { preload: typeof preload };
    preload = state.preload;
    return () => null;
  } }));
  preload(list);
  expect(images.filter((i) => i.crossOrigin === "")).toHaveLength(2);
  expect(new Set(images.filter((i) => i.crossOrigin === "anonymous").map((i) => i.src)).size).toBe(4);
  images.forEach((i) => i.onload?.());
});
