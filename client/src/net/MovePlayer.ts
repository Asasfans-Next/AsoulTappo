/** Moves are played on the multiples of this many ms: those of several members within one step are painted together. */
const STEP_MS = 50;

/**
 * Plays the moves of a `room_moves` at the times they happened within it (RoomClient). A member's moves stay in order:
 * one due before that member's last one (the message before came late) is played along with that one.
 */
export class MovePlayer {
  /** By time, the ones due first in front. */
  private queue: { at: number; id: string; play: () => void }[] = [];
  private last = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private now = () => performance.now()) {}

  add(id: string, at: number, play: () => void): void {
    const due = Math.max(Math.ceil(at / STEP_MS) * STEP_MS, this.last.get(id) ?? 0);
    this.last.set(id, due);
    const after = this.queue.findIndex((move) => move.at > due);
    this.queue.splice(after < 0 ? this.queue.length : after, 0, { at: due, id, play });
    if (this.queue[0].at === due) this.wait();
  }

  drop(id: string): void {
    this.queue = this.queue.filter((move) => move.id !== id);
    this.last.delete(id);
  }

  clear(): void {
    clearTimeout(this.timer);
    this.queue = [];
    this.last.clear();
  }

  private wait(): void {
    clearTimeout(this.timer);
    if (this.queue.length) this.timer = setTimeout(this.playDue, Math.max(0, this.queue[0].at - this.now()));
  }

  private playDue = () => {
    const now = this.now();
    while (this.queue.length && this.queue[0].at <= now) this.queue.shift()!.play();
    this.wait();
  };
}
