import { describe, expect, it } from "vitest";
import { KEY_GAP, KEY_PAD, MIN_PAD, TIGHT_GAP, poolKeyPad, poolKeysWidth } from "./poolKeyFit";

/** A name of four Chinese characters at 13px, and Aulos at 13px, as the panel lays them out. */
const FOUR = 52;
const AULOS = 36;
/** The room the pool keys have on a stage in the panel at 980×700. */
const ROOM = 356;
const width = (names: number[], pad: number, gap: number) =>
  names.reduce((sum, w) => sum + w + 2 * pad, 0) + (names.length - 1) * gap;

describe("pool keys in one row", () => {
  it("leaves keys that fit as they are", () => {
    expect(poolKeyPad(ROOM, [FOUR, FOUR, FOUR, AULOS])).toBeNull();
    expect(poolKeyPad(ROOM, [FOUR, FOUR, FOUR, FOUR])).toBeNull();
    expect(poolKeyPad(ROOM, [FOUR])).toBeNull();
  });

  it("draws five keys in to fit the row, on the tighter gap", () => {
    const names = [FOUR, FOUR, FOUR, FOUR, AULOS];
    expect(width(names, KEY_PAD, KEY_GAP)).toBeGreaterThan(ROOM);
    const pad = poolKeyPad(ROOM, names)!;
    expect(pad).toBeGreaterThanOrEqual(MIN_PAD);
    expect(pad).toBeLessThan(KEY_PAD);
    expect(pad * 4).toBe(Math.round(pad * 4));
    expect(width(names, pad, TIGHT_GAP)).toBeLessThanOrEqual(ROOM);
    expect(width(names, pad + 0.25, TIGHT_GAP)).toBeGreaterThan(ROOM - 0.5);
  });

  it("fits five names of four characters", () => {
    const names = [FOUR, FOUR, FOUR, FOUR, FOUR];
    const pad = poolKeyPad(ROOM, names)!;
    expect(pad).toBe(7);
    expect(width(names, pad, TIGHT_GAP)).toBeLessThanOrEqual(ROOM);
  });

  it("lets keys that would go under the least padding wrap as they are", () => {
    expect(poolKeyPad(ROOM, [FOUR, FOUR, FOUR, FOUR, FOUR, FOUR])).toBeNull();
    expect(poolKeyPad(ROOM, [FOUR, FOUR, FOUR, FOUR, FOUR, FOUR, 20])).toBeNull();
  });

  it("does nothing with no room laid out", () => {
    expect(poolKeyPad(0, [FOUR, FOUR, FOUR, FOUR, AULOS])).toBeNull();
    expect(poolKeyPad(Number.NaN, [FOUR, FOUR])).toBeNull();
  });
});

describe("the row's own width", () => {
  it("holds the keys as they are, whatever part of a pixel their names end on", () => {
    for (let part = 0; part < 1; part += 0.0625) {
      const names = [FOUR + part, 26 + part, FOUR];
      expect(poolKeysWidth(names)).toBeGreaterThanOrEqual(width(names, KEY_PAD, KEY_GAP));
      expect(poolKeyPad(poolKeysWidth(names), names), `${part}`).toBeNull();
    }
  });

  it("does not follow from the padding, so keys drawn in leave the row the room they were fitted to", () => {
    const names = [FOUR + 0.4, 26.3, FOUR];
    const room = Math.min(215, poolKeysWidth(names));
    const pad = poolKeyPad(room, names)!;
    expect(pad).toBeGreaterThanOrEqual(MIN_PAD);
    expect(width(names, pad, TIGHT_GAP)).toBeLessThan(room);
    expect(Math.min(215, poolKeysWidth(names))).toBe(room);
  });
});
