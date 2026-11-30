// 连连看's free practice: boards dealt and played on this device alone, with no time limit, no entry and no prize.
// The rules are server/app/link.py's, ported here: reverse placement and the greedy solvability check for a new
// board, the same shifts after a pair, and the shuffle of a stuck board that always leaves a linked pair. Tile ids
// (one per tile, EMPTY where there is none) move with the tiles as stores/parkLink.ts moves linkTiles, so LinkBoard
// slides each tile to its new cell. Nothing here asks a server.
import { ref } from "vue";
import { manifest } from "../../manifest";
import { EMPTY, applyShift, connect, findPair, removePair, type Shift } from "./link";

export type PracticeShift = Shift;
export interface PracticeLevel { rows: number; cols: number; kinds: number; shift: PracticeShift }

/** True while LinkSection's free-practice board is open, so ParkPage skips polling and allows offline practice. */
export const linkPracticing = ref(false);
export const linkPracticePending = ref(false);
export function openLinkPractice(): void {
  linkPracticing.value = true;
  linkPracticePending.value = true;
}

/** The boards practice offers when the economy has no link levels (offline, or not loaded yet). */
export const DEFAULT_PRACTICE_LEVELS: readonly PracticeLevel[] = [
  { rows: 6, cols: 8, kinds: 12, shift: "none" },
  { rows: 6, cols: 10, kinds: 15, shift: "none" },
  { rows: 7, cols: 12, kinds: 21, shift: "down" },
  { rows: 8, cols: 12, kinds: 24, shift: "left" },
  { rows: 8, cols: 14, kinds: 28, shift: "center" },
];

const SHIFTS: readonly string[] = ["none", "down", "left", "center"];

// Generation limits, as server/app/link.py.
const REVERSE_TRIES = 40;
const REVERSE_RESTARTS = 50;
const SOLVE_TRIES = 60;
const BUDGET_MS = 150;
const SHUFFLE_TRIES = 30;

/** A board the rules can deal: four tiles of each kind filling it, an even width for shift center. */
function dealable(l: PracticeLevel): boolean {
  return Number.isInteger(l.rows) && Number.isInteger(l.cols) && Number.isInteger(l.kinds) && l.rows > 0 && l.cols > 0
    && l.kinds > 0 && l.rows * l.cols === l.kinds * 4 && SHIFTS.includes(l.shift) && (l.shift !== "center" || l.cols % 2 === 0);
}

/** The practice boards: the economy's link levels when it has them and every one can be dealt, else the defaults. */
export function practiceLevels(levels: readonly PracticeLevel[] | null | undefined): PracticeLevel[] {
  const own = (levels ?? []).map(({ rows, cols, kinds, shift }) => ({ rows, cols, kinds, shift }));
  return own.length && own.every(dealable) ? own : DEFAULT_PRACTICE_LEVELS.map((l) => ({ ...l }));
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** An integer in [0, n) from a generator of [0, 1). */
function below(rng: () => number, n: number): number {
  return Math.min(Math.floor(rng() * n), n - 1);
}

function shuffleInPlace<T>(list: T[], rng: () => number): void {
  for (let i = list.length - 1; i > 0; i--) {
    const j = below(rng, i + 1);
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
}

/**
 * Cells [a] and [b] emptied, then the tiles shifted; [tiles] (the tile ids, by cell) moved the same way, so each id
 * stays with its tile. It does not check the pair; the inputs are not changed.
 */
export function removePracticePair(
  board: readonly number[], tiles: readonly number[], rows: number, cols: number, shift: PracticeShift, a: number, b: number,
): { board: number[]; tiles: number[] } {
  const ids = tiles.slice();
  ids[a] = EMPTY;
  ids[b] = EMPTY;
  return { board: removePair(board, rows, cols, shift, a, b), tiles: applyShift(ids, rows, cols, shift) };
}

/**
 * The kinds of the tiles left permuted over the same cells, holding at least one linked pair when two or more tiles
 * are left (server/app/link.py shuffle). After a few random tries it makes one: two cells a line joins (neighbours
 * first) get the same kind by a swap. Tiles stay in their cells and turn over, so [tiles] comes back as it was.
 */
export function shufflePracticeBoard(
  board: readonly number[], tiles: readonly number[], rows: number, cols: number, rng: () => number = Math.random,
): { board: number[]; tiles: number[] } {
  const out = board.slice();
  const cells: number[] = [];
  out.forEach((t, i) => { if (t !== EMPTY) cells.push(i); });
  if (cells.length < 2) return { board: out, tiles: tiles.slice() };
  for (let n = 0; n < SHUFFLE_TRIES; n++) {
    const kinds = cells.map((i) => out[i]!);
    shuffleInPlace(kinds, rng);
    cells.forEach((i, k) => (out[i] = kinds[k]!));
    if (findPair(out, rows, cols) !== null) return { board: out, tiles: tiles.slice() };
  }
  const pair = neighbours(out, rows, cols, cells) ?? anyLine(out, rows, cols, cells);
  if (pair) {
    const [a, b] = pair;
    if (out[a] !== out[b]) {
      const mate = cells.find((i) => i !== a && out[i] === out[a]);
      if (mate !== undefined) [out[b], out[mate]] = [out[mate]!, out[b]!];
    }
  }
  return { board: out, tiles: tiles.slice() };
}

function neighbours(board: readonly number[], rows: number, cols: number, cells: readonly number[]): [number, number] | null {
  for (const a of cells) {
    const r = Math.floor(a / cols);
    const c = a % cols;
    if (c + 1 < cols && board[a + 1] !== EMPTY) return [a, a + 1];
    if (r + 1 < rows && board[a + cols] !== EMPTY) return [a, a + cols];
  }
  return null;
}

/** Two cells a line joins, whatever they hold. */
function anyLine(board: readonly number[], rows: number, cols: number, cells: readonly number[]): [number, number] | null {
  for (let x = 0; x < cells.length; x++) {
    for (let y = x + 1; y < cells.length; y++) {
      if (links(board, rows, cols, cells[x]!, cells[y]!)) return [cells[x]!, cells[y]!];
    }
  }
  return null;
}

/** Whether some group of empty cells, joined side by side and away from the board's edge, has an odd size. */
function oddPocket(board: readonly number[], rows: number, cols: number): boolean {
  const seen = new Array<boolean>(board.length).fill(false);
  for (let s = 0; s < board.length; s++) {
    if (board[s] !== EMPTY || seen[s]) continue;
    seen[s] = true;
    const stack = [s];
    let size = 0;
    let edge = false;
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const r = Math.floor(i / cols);
      const c = i % cols;
      if (r === 0 || c === 0 || r === rows - 1 || c === cols - 1) edge = true;
      const next: [number, boolean][] = [[i - cols, r > 0], [i + cols, r < rows - 1], [i - 1, c > 0], [i + 1, c < cols - 1]];
      for (const [j, ok] of next) {
        if (ok && !seen[j] && board[j] === EMPTY) {
          seen[j] = true;
          stack.push(j);
        }
      }
    }
    if (!edge && size % 2) return true;
  }
  return false;
}

/** Whether a line of the rules joins cells [a] and [b], whatever they hold (a line never depends on its own ends). */
function links(board: readonly number[], rows: number, cols: number, a: number, b: number): boolean {
  if (board[a] === EMPTY) return false;
  const probe = board.slice();
  probe[b] = probe[a]!;
  return connect(probe, rows, cols, a, b) !== null;
}

/**
 * A full board placed pair by pair from an empty one, each pair linked when it is placed, so removing the pairs in
 * the reverse order clears it under shift none (server/app/link.py _reverse). null past the restarts or [until].
 */
function reverse(rows: number, cols: number, kinds: number, rng: () => number, until: number): number[] | null {
  const n = rows * cols;
  for (let restart = 0; restart <= REVERSE_RESTARTS; restart++) {
    const order: number[] = [];
    for (let k = 0; k < kinds; k++) order.push(k, k);
    shuffleInPlace(order, rng);
    const board = new Array<number>(n).fill(EMPTY);
    let complete = true;
    for (const k of order) {
      const empty: number[] = [];
      board.forEach((t, i) => { if (t === EMPTY) empty.push(i); });
      let placed = false;
      for (let tries = 0; tries < REVERSE_TRIES && !placed; tries++) {
        const a = empty[below(rng, empty.length)]!;
        board[a] = k;
        const others = empty.filter((b) => b !== a);
        for (let i = others.length - 1; i >= 0; i--) {
          const j = below(rng, i + 1);
          [others[i], others[j]] = [others[j]!, others[i]!];
          const b = others[i]!;
          board[b] = k;
          if (connect(board, rows, cols, a, b) === null) {
            board[b] = EMPTY;
            continue;
          }
          if (!oddPocket(board, rows, cols)) {
            placed = true;
            break;
          }
          board[b] = EMPTY;
        }
        if (!placed) board[a] = EMPTY;
      }
      if (!placed || now() > until) {
        complete = false;
        break;
      }
    }
    if (complete) return board;
    if (now() > until) return null;
  }
  return null;
}

/** Greedy play over a board of tile ids: the ids greedy play leaves (EMPTY elsewhere); null past [until]. */
function greedyIds(board: readonly number[], rows: number, cols: number, shift: PracticeShift, until: number): number[] | null {
  let ids = board.map((t, i) => (t !== EMPTY ? i : EMPTY));
  let kind = board.slice();
  for (;;) {
    const p = findPair(kind, rows, cols);
    if (!p) return ids;
    kind = removePair(kind, rows, cols, shift, p[0], p[1]);
    ids = removePair(ids, rows, cols, shift, p[0], p[1]);
    if (now() > until) return null;
  }
}

/**
 * A full board of [kinds] kinds, four tiles each (server/app/link.py generate). Under shift none it is placed in
 * reverse and always solvable. Otherwise, or when reverse placement runs out, it is dealt at random and the tiles
 * greedy play leaves are redistributed over their own cells until greedy play clears it; past the attempt cap or the
 * time budget the last deal is kept, made to hold at least one linked pair.
 */
export function generatePracticeBoard(
  rows: number, cols: number, kinds: number, shift: PracticeShift, rng: () => number = Math.random,
): number[] {
  if (!SHIFTS.includes(shift)) throw new Error(`unknown shift ${shift}`);
  if (rows * cols !== kinds * 4) throw new Error("rows * cols must be kinds * 4");
  const until = now() + BUDGET_MS;
  if (shift === "none") {
    const placed = reverse(rows, cols, kinds, rng, until);
    if (placed) return placed;
  }
  const board: number[] = [];
  for (let k = 0; k < kinds; k++) board.push(k, k, k, k);
  shuffleInPlace(board, rng);
  for (let attempt = 0; attempt < SOLVE_TRIES; attempt++) {
    const ids = greedyIds(board, rows, cols, shift, until);
    if (!ids) break;
    const left = ids.filter((t) => t !== EMPTY);
    if (!left.length) return board;
    if (now() > until) break;
    const kindsLeft = left.map((i) => board[i]!);
    shuffleInPlace(kindsLeft, rng);
    left.forEach((i, x) => (board[i] = kindsLeft[x]!));
  }
  if (findPair(board, rows, cols) === null) {
    return shufflePracticeBoard(board, board.map((_, i) => i), rows, cols, rng).board;
  }
  return board;
}

/** Keys of the static emotes of [sets] (every set when none is given), in manifest order, each once. */
function staticEmotes(sets?: readonly string[]): string[] {
  const keys = manifest.emoteSets
    .filter((s) => !sets || sets.includes(s.id))
    .flatMap((s) => s.emotes.filter((e) => !e.animated).map((e) => e.key));
  return [...new Set(keys)];
}

/**
 * [count] distinct static emote keys in random order: from [preferredSets] first, the rest from every static emote
 * when those run short or none are given. Fewer only when the manifest holds fewer.
 */
export function pickPracticeEmotes(count: number, preferredSets?: readonly string[], rng: () => number = Math.random): string[] {
  const first = preferredSets?.length ? staticEmotes(preferredSets) : [];
  shuffleInPlace(first, rng);
  const out = first.slice(0, count);
  if (out.length < count) {
    const taken = new Set(out);
    const rest = staticEmotes().filter((k) => !taken.has(k));
    shuffleInPlace(rest, rng);
    out.push(...rest.slice(0, count - out.length));
  }
  return out;
}
