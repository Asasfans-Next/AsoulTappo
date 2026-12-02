import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearHoloCache, loadImage } from "./renderer";

const requests: TestImage[] = [];

class TestImage {
  src = "";
  naturalWidth = 0;
  naturalHeight = 0;
  onload?: () => void;
  onerror?: () => void;

  constructor() {
    requests.push(this);
  }

  finish(width: number, height: number) {
    this.naturalWidth = width;
    this.naturalHeight = height;
    this.onload?.();
  }

  fail() {
    this.onerror?.();
  }
}

beforeEach(() => vi.stubGlobal("Image", TestImage));
afterEach(() => {
  clearHoloCache();
  requests.length = 0;
  vi.unstubAllGlobals();
});

describe("the holo images", () => {
  it("shares pending requests and evicts decoded images that exceed the pixel budget", async () => {
    const art = loadImage("/art.webp");
    expect(loadImage("/art.webp")).toBe(art);
    requests[0]!.finish(4096, 3072);
    await art;

    const mask = loadImage("/mask.webp");
    requests[1]!.finish(4096, 3072);
    await mask;

    expect(loadImage("/mask.webp")).toBe(mask);
    const artAgain = loadImage("/art.webp");
    expect(artAgain).not.toBe(art);
    requests[2]!.finish(4096, 3072);
    await artAgain;
  });

  it("lets a panel reopen while an image from its previous view is still loading", async () => {
    const old = loadImage("/card.webp?size=full");
    clearHoloCache();

    const current = loadImage("/card.webp?size=full");
    expect(current).not.toBe(old);
    requests[0]!.fail();
    await Promise.resolve();
    expect(requests[2]!.src).toBe("/card.webp?size=full&cors=1");
    requests[2]!.fail();
    await expect(old).rejects.toThrow("image /card.webp");

    requests[1]!.finish(1024, 1024);
    await current;
    expect(loadImage("/card.webp?size=full")).toBe(current);
  });
});

it("starts with the whole pixel budget after idle reclaim, even when an evicted request finishes late", async () => {
  vi.useFakeTimers();
  try {
    const full = loadImage("/full");
    requests.at(-1)!.finish(4096, 4096);
    await full;
    const old = loadImage("/late");
    const late = requests.at(-1)!;
    await vi.advanceTimersByTimeAsync(45_000);

    const current = loadImage("/late");
    expect(current).not.toBe(old);
    requests.at(-1)!.finish(4096, 4096);
    await current;
    late.finish(8192, 8192);
    await old;
    expect(loadImage("/late")).toBe(current);
    expect(loadImage("/full")).not.toBe(full);
  } finally {
    clearHoloCache();
    vi.useRealTimers();
  }
});

it("shares an in-flight image even while more than 24 distinct images are requested", async () => {
  const first = loadImage("/0");
  const rest = Array.from({ length: 24 }, (_, i) => loadImage("/" + (i + 1)));
  const again = loadImage("/0");
  for (const image of requests) image.finish(1, 1);
  await Promise.all([first, ...rest, again]);
  expect(again).toBe(first);
});

it("serves an oversized image without displacing smaller reusable images", async () => {
  const icon = loadImage("/icon");
  requests.at(-1)!.finish(16, 16);
  await icon;
  const huge = loadImage("/poster");
  requests.at(-1)!.finish(4097, 4096);
  await huge;
  expect(loadImage("/icon")).toBe(icon);
});

it("disposes idle contexts on close, leaves a checked-out context usable and discards a lost spare", async () => {
  const { acquire, release } = await import("./renderer");
  const loseContext = vi.fn();
  const remove = vi.fn();
  const gl = new Proxy({
    getShaderParameter: () => true, getProgramParameter: () => true,
    getExtension: () => ({ loseContext }),
  }, { get: (target, key) => key in target ? target[key as keyof typeof target] : () => ({}) });
  vi.stubGlobal("document", { createElement: () => Object.assign(new EventTarget(), { getContext: () => gl, remove }) });
  const first = acquire()!;
  const second = acquire()!;
  release(first);
  clearHoloCache();
  expect([first.lost, second.lost, loseContext.mock.calls.length]).toEqual([true, false, 1]);
  release(second);
  second.canvas.dispatchEvent(new Event("webglcontextlost"));
  const next = acquire()!;
  expect(next).not.toBe(second);
  expect(next.lost).toBe(false);
  release(next);
  clearHoloCache();
  clearHoloCache();
  expect(loseContext).toHaveBeenCalledTimes(2);
});
