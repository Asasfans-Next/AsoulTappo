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
