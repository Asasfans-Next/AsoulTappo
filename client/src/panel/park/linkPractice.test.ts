import { describe, expect, it } from "vitest";
import { manifest } from "../../manifest";
import { EMPTY, applyShift, connect, findPair, removePair, type Shift } from "./link";
import {
  DEFAULT_PRACTICE_LEVELS, generatePracticeBoard, linkPracticePending, linkPracticing, openLinkPractice,
  pickPracticeEmotes, practiceLevels, removePracticePair, shufflePracticeBoard,
} from "./linkPractice";

/** A seeded generator (mulberry32), so a failure can be replayed. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function counts(board: readonly number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const t of board) if (t !== EMPTY) out.set(t, (out.get(t) ?? 0) + 1);
  return out;
}

/** Greedy play to the end (the first pair findPair gives each time); the board it leaves. */
function greedy(board: readonly number[], rows: number, cols: number, shift: Shift): number[] {
  let cur = board.slice();
  for (let p = findPair(cur, rows, cols); p; p = findPair(cur, rows, cols)) cur = removePair(cur, rows, cols, shift, p[0], p[1]);
  return cur;
}

describe("practice levels", () => {
  it("falls back to the defaults without dealable economy levels", () => {
    expect(practiceLevels(undefined)).toEqual(DEFAULT_PRACTICE_LEVELS);
    expect(practiceLevels([])).toEqual(DEFAULT_PRACTICE_LEVELS);
    expect(practiceLevels([{ rows: 5, cols: 5, kinds: 6, shift: "none" }])).toEqual(DEFAULT_PRACTICE_LEVELS);
  });

  it("takes the economy's boards and only their shape", () => {
    const levels = [
      { rows: 4, cols: 6, kinds: 6, seconds: 60, shift: "none" as const, max: 60, hints: 3 },
      { rows: 6, cols: 10, kinds: 15, seconds: 120, shift: "center" as const, max: 120, hints: 1 },
    ];
    expect(practiceLevels(levels)).toEqual([
      { rows: 4, cols: 6, kinds: 6, shift: "none" },
      { rows: 6, cols: 10, kinds: 15, shift: "center" },
    ]);
  });
});

describe("generatePracticeBoard", () => {
  it("deals every default level full, four of each kind, with a pair to start", () => {
    for (const [n, l] of DEFAULT_PRACTICE_LEVELS.entries()) {
      for (let seed = 1; seed <= 6; seed++) {
        const board = generatePracticeBoard(l.rows, l.cols, l.kinds, l.shift, seeded(seed * 97 + n));
        const name = `level ${n + 1} seed ${seed}`;
        expect(board, name).toHaveLength(l.rows * l.cols);
        expect(board.every((t) => t !== EMPTY), name).toBe(true);
        const c = counts(board);
        expect(c.size, name).toBe(l.kinds);
        for (const [k, v] of c) {
          expect(k >= 0 && k < l.kinds, name).toBe(true);
          expect(v, name).toBe(4);
        }
        expect(board.length / 2, name).toBe((l.rows * l.cols) / 2);
        expect(findPair(board, l.rows, l.cols), name).not.toBeNull();
      }
    }
  });

  it("places shift none boards so they clear", () => {
    for (const l of DEFAULT_PRACTICE_LEVELS.filter((x) => x.shift === "none")) {
      for (let seed = 1; seed <= 4; seed++) {
        const board = generatePracticeBoard(l.rows, l.cols, l.kinds, l.shift, seeded(seed));
        expect(greedy(board, l.rows, l.cols, l.shift).every((t) => t === EMPTY)).toBe(true);
      }
    }
  });

  it("refuses a board the rules cannot deal", () => {
    expect(() => generatePracticeBoard(5, 5, 6, "none")).toThrow();
    expect(() => generatePracticeBoard(4, 6, 6, "up" as Shift)).toThrow();
  });
});

describe("removePracticePair", () => {
  /** A 4 by 4 board with a hole pattern that every shift moves. */
  const rows = 4;
  const cols = 4;
  const board = [
    0, 1, 2, 3,
    4, 0, 5, 6,
    7, 8, 1, 9,
    2, 3, 4, 5,
  ];
  const tiles = board.map((_, i) => 100 + i);

  for (const shift of ["none", "down", "left", "center"] as const) {
    it(`moves tile ids with their tiles under shift ${shift}`, () => {
      const out = removePracticePair(board, tiles, rows, cols, shift, 0, 5);
      expect(out.board).toEqual(removePair(board, rows, cols, shift, 0, 5));
      const holes = tiles.slice();
      holes[0] = EMPTY;
      holes[5] = EMPTY;
      expect(out.tiles).toEqual(applyShift(holes, rows, cols, shift));
      // Every tile id stands where its kind stands, so a tile keeps its face while it slides.
      const kindOf = new Map(tiles.map((id, i) => [id, board[i]!]));
      out.tiles.forEach((id, i) => {
        if (id === EMPTY) expect(out.board[i]).toBe(EMPTY);
        else expect(out.board[i]).toBe(kindOf.get(id));
      });
      // The inputs are left as they were.
      expect(tiles[0]).toBe(100);
      expect(board[0]).toBe(0);
    });
  }

  it("keeps ids on their tiles through a whole game", () => {
    for (const l of DEFAULT_PRACTICE_LEVELS) {
      let b = generatePracticeBoard(l.rows, l.cols, l.kinds, l.shift, seeded(l.cols));
      let t = b.map((_, i) => i + 1);
      const kindOf = new Map(t.map((id, i) => [id, b[i]!]));
      for (let p = findPair(b, l.rows, l.cols); p; p = findPair(b, l.rows, l.cols)) {
        ({ board: b, tiles: t } = removePracticePair(b, t, l.rows, l.cols, l.shift, p[0], p[1]));
        t.forEach((id, i) => expect(id === EMPTY ? EMPTY : kindOf.get(id)).toBe(b[i]));
      }
    }
  });
});

describe("shufflePracticeBoard", () => {
  it("leaves a stuck board with a pair, same kinds, same cells, same ids", () => {
    // Each kind's two tiles are walled apart: no pair links.
    const rows = 2;
    const cols = 4;
    const stuck = [0, 1, 2, 3, 2, 3, 0, 1];
    expect(findPair(stuck, rows, cols)).toBeNull();
    const ids = stuck.map((_, i) => i + 10);
    for (let seed = 1; seed <= 20; seed++) {
      const out = shufflePracticeBoard(stuck, ids, rows, cols, seeded(seed));
      expect(findPair(out.board, rows, cols)).not.toBeNull();
      expect(counts(out.board)).toEqual(counts(stuck));
      expect(out.tiles).toEqual(ids);
    }
    // A board with holes keeps them where they are.
    const holed = [0, 1, EMPTY, 1, 2, 0, EMPTY, 2, EMPTY];
    const out = shufflePracticeBoard(holed, holed.map((t, i) => (t === EMPTY ? EMPTY : i)), 3, 3, seeded(3));
    out.board.forEach((t, i) => expect(t === EMPTY).toBe(holed[i] === EMPTY));
    expect(counts(out.board)).toEqual(counts(holed));
  });

  it("makes a pair when random tries all miss", () => {
    const rows = 2;
    const cols = 4;
    // A generator that always answers 0 keeps a deal that has no pair; the fallback swaps one in.
    const walled = [0, 1, 2, 3, 2, 3, 0, 1];
    expect(findPair(walled, rows, cols)).toBeNull();
    const out = shufflePracticeBoard(walled, walled.map((_, i) => i), rows, cols, () => 0.999999);
    const pair = findPair(out.board, rows, cols);
    expect(pair).not.toBeNull();
    expect(connect(out.board, rows, cols, pair![0], pair![1])).not.toBeNull();
    expect(counts(out.board)).toEqual(counts(walled));
  });

  it("leaves a board with fewer than two tiles alone", () => {
    const out = shufflePracticeBoard([EMPTY, 3, EMPTY, EMPTY], [EMPTY, 7, EMPTY, EMPTY], 2, 2);
    expect(out).toEqual({ board: [EMPTY, 3, EMPTY, EMPTY], tiles: [EMPTY, 7, EMPTY, EMPTY] });
  });
});

describe("pickPracticeEmotes", () => {
  const statics = new Set(manifest.emoteSets.flatMap((s) => s.emotes.filter((e) => !e.animated).map((e) => e.key)));
  const animated = new Set(manifest.emoteSets.flatMap((s) => s.emotes.filter((e) => e.animated).map((e) => e.key)));

  it("picks distinct static emotes from every set without a preference", () => {
    for (const l of DEFAULT_PRACTICE_LEVELS) {
      const keys = pickPracticeEmotes(l.kinds, undefined, seeded(l.kinds));
      expect(keys).toHaveLength(l.kinds);
      expect(new Set(keys).size).toBe(l.kinds);
      for (const k of keys) {
        expect(statics.has(k)).toBe(true);
        expect(animated.has(k) && !statics.has(k)).toBe(false);
      }
    }
  });

  it("takes the preferred sets first and fills from the rest", () => {
    const set = manifest.emoteSets.find((s) => s.emotes.filter((e) => !e.animated).length >= 10)!;
    const own = new Set(set.emotes.filter((e) => !e.animated).map((e) => e.key));
    const few = pickPracticeEmotes(6, [set.id], seeded(1));
    expect(few.every((k) => own.has(k))).toBe(true);
    const many = pickPracticeEmotes(own.size + 8, [set.id], seeded(2));
    expect(new Set(many).size).toBe(own.size + 8);
    expect(many.filter((k) => own.has(k))).toHaveLength(own.size);
    expect(many.every((k) => statics.has(k))).toBe(true);
  });
});

describe("openLinkPractice", () => {
  it("marks practice open and pending for offline ParkPage entry", () => {
    linkPracticing.value = false;
    linkPracticePending.value = false;
    openLinkPractice();
    expect(linkPracticing.value).toBe(true);
    expect(linkPracticePending.value).toBe(true);
    linkPracticing.value = false;
    linkPracticePending.value = false;
  });

  it("offers offline practice on ParkPage without economy cache and suppresses polling while practicing", async () => {
    const { createSSRApp, h } = await import("vue");
    const { renderToString } = await import("vue/server-renderer");
    const { economy } = await import("../../stores/economy");
    const { default: ParkPage } = await import("../ParkPage.vue");

    economy.value = null;
    linkPracticing.value = false;
    linkPracticePending.value = false;

    const offlineHtml = await renderToString(createSSRApp({ render: () => h(ParkPage) }));
    expect(offlineHtml).toContain("连接服务器后开放");
    expect(offlineHtml).toContain("连连看自由练习");

    let parkBindings!: {
      startOfflinePractice: () => void;
      inOfflinePractice: { value: boolean };
      linkReads: () => boolean;
      enter: () => Promise<void>;
    };
    await renderToString(createSSRApp({
      setup() {
        parkBindings = ParkPage.setup!({} as never, { emit() {}, expose() {}, attrs: {}, slots: {} } as never) as never;
        return () => null;
      },
    }));
    parkBindings.startOfflinePractice();
    expect(parkBindings.inOfflinePractice.value).toBe(true);
    expect(parkBindings.linkReads()).toBe(false);

    linkPracticing.value = false;
    linkPracticePending.value = false;
  });
});
