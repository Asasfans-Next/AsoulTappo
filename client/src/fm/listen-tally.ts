export const LISTEN_THRESHOLD_SEC = 10;

export const SEGMENT_END_SLACK_SEC = 0.15;

export function atSegmentEnd(currentTime: number, endSec: number | null): boolean {
  return endSec !== null && currentTime >= endSec - SEGMENT_END_SLACK_SEC;
}

export function segmentPlayedSec(currentTime: number, startSec: number, endSec: number | null): number {
  const mediaSec = endSec !== null && currentTime >= endSec - SEGMENT_END_SLACK_SEC ? endSec : currentTime;
  return Math.max(0, mediaSec - startSec);
}

// Count forward progress across segments for one account and track.
// A seek breaks the interval, a new round clears the accumulated time.
export class ListenTally {
  private key: string | null = null;
  private lastSec: number | null = null;
  private playedSec = 0;
  private recorded = false;
  private advanced = false;

  progress(key: string, timeSec: number): boolean {
    if (key !== this.key) this.startRound(key);
    const last = this.lastSec;
    this.lastSec = timeSec;
    if (last === null || timeSec === last) return false;
    if (timeSec < last) {
      this.advanced = false;
      return false;
    }
    this.advanced = true;
    this.playedSec += timeSec - last;
    return this.settle(this.playedSec >= LISTEN_THRESHOLD_SEC);
  }

  jump(): void {
    this.lastSec = null;
    this.advanced = false;
  }

  pause(key: string, timeSec: number): boolean {
    const reached = this.progress(key, timeSec);
    this.lastSec = null;
    return reached;
  }

  finish(key: string, timeSec: number, durationSec: number): boolean {
    const reached = this.progress(key, timeSec);
    const short = this.settle(this.advanced && durationSec < LISTEN_THRESHOLD_SEC);
    this.startRound(key);
    return reached || short;
  }

  reset(): void {
    this.startRound(null);
  }

  private settle(reached: boolean): boolean {
    if (!reached || this.recorded) return false;
    this.recorded = true;
    return true;
  }

  private startRound(key: string | null): void {
    this.key = key;
    this.lastSec = null;
    this.playedSec = 0;
    this.recorded = false;
    this.advanced = false;
  }
}
