// The posters' page: which poster is on show, the pieces it shows, and the way from a key to the pieces on the board.
// The board (PosterBoard.vue) and the bar (PosterConsole.vue) stand in different places of the resonance page, so they
// meet here. While pieces fly the page shows the poster as far as they got, not as the server already has it.
import { computed, markRaw, reactive, ref, shallowRef, watch } from "vue";
import { decodeBits, getPoster, pieceCount } from "../../posters";
import { posterState, pullPoster, type PosterPull, type PosterResult } from "../../stores/posters";

/** Its place among the pools (ui.pool). */
export const POSTER_POOL = "posters";

const picked = ref("");
/** The poster on show among [shelf]: the one picked, the only one, or none (the list) when there are several. */
export function currentPoster(shelf: readonly string[]): string {
  if (shelf.includes(picked.value)) return picked.value;
  return shelf.length === 1 ? shelf[0]! : "";
}
export function pickPoster(id: string): void {
  if (!posterBusy.value) picked.value = id;
}

/** Pieces are on their way: the poster and the pools stay as they are. */
export const posterBusy = ref(false);

/** The poster as the page shows it. `rev` counts changes to `held`, which is changed in place. */
export const shown = reactive({ id: "", have: 0, dry: 0, held: markRaw(new Uint8Array(0)) as Uint8Array, rev: 0 });
/** Shows the poster [id] as the server has it. */
export function showPoster(id: string): void {
  const poster = getPoster(id);
  const save = id ? posterState.value?.[id] : undefined;
  const n = poster ? pieceCount(poster) : 0;
  shown.id = id;
  shown.held = markRaw(decodeBits(save?.bits ?? "", n));
  shown.have = save?.have ?? shown.held.reduce((a, b) => a + b, 0);
  shown.dry = save?.dry ?? 0;
  shown.rev++;
}
watch(posterState, () => { if (!posterBusy.value && shown.id) showPoster(shown.id); });

/** A pull as the board shows it: the piece, and the poster once it is in. */
export interface Step extends PosterPull {
  have: number;
  dry: number;
  /** It fills another quarter of the poster (not the last, which is the whole). */
  quarter: boolean;
  /** It makes the poster whole. */
  whole: boolean;
}
/** The pulls of an answer step by step, from [have] of [n] pieces and [dry] repeats in a row. */
export function stepsOf(n: number, have: number, dry: number, pulls: readonly PosterPull[]): Step[] {
  const marks = [1, 2, 3].map((q) => Math.ceil((n * q) / 4));
  return pulls.map((p) => {
    const was = have;
    if (p.fresh) {
      have += 1;
      dry = 0;
    } else dry += 1;
    return { ...p, have, dry, quarter: p.fresh && marks.some((m) => was < m && have >= m), whole: p.fresh && have >= n };
  });
}

/** The board on the page: shows what a pull brought, piece by piece, and runs to its end at once when skipped. */
export interface BoardStage {
  play(steps: Step[], land: (step: Step) => void): Promise<void>;
  skip(): void;
}
export const boardStage = shallowRef<BoardStage | null>(null);
/** Where repeats go: the pity's cells on the bar. */
export const pityCells = shallowRef<HTMLElement | null>(null);
/** Where pieces come from: the keys on the bar. */
export const pullKeys = shallowRef<HTMLElement | null>(null);
/** The board is playing a pull: the skip key shows. */
export const playing = ref(false);

/** Pulls [n] of the poster [id] and shows them on the board. */
export async function pullOnBoard(id: string, n: 1 | 10): Promise<PosterResult | null> {
  if (posterBusy.value || !id) return null;
  posterBusy.value = true;
  try {
    if (shown.id !== id) showPoster(id);
    const result = await pullPoster(id, n);
    if (!result) return null;
    const poster = getPoster(id);
    const stage = boardStage.value;
    if (poster && stage && shown.id === id) {
      const steps = stepsOf(pieceCount(poster), shown.have, shown.dry, result.pulls);
      playing.value = true;
      await stage.play(steps, (step) => {
        if (shown.id !== id) return;
        if (step.fresh) shown.held[step.piece] = 1;
        shown.have = step.have;
        shown.dry = step.dry;
        shown.rev++;
      });
    }
    return result;
  } finally {
    playing.value = false;
    posterBusy.value = false;
    if (shown.id) showPoster(shown.id);
  }
}

/** The page goes away: what is flying lands at once. */
export function leavePosters(): void {
  boardStage.value?.skip();
}

/** The share of the poster held, 0 to 1. */
export const shownShare = computed(() => {
  const poster = getPoster(shown.id);
  return poster ? shown.have / pieceCount(poster) : 0;
});
