// Linked stereo gain. Read the input before levelling so a previous boost
// cannot feed back into the next estimate. All time constants are in seconds.
// Levelling follows a 3 s average, so the gain moves between passages and not
// within a phrase. Output that would go more than CEILING_DB over the target
// in the last 50 ms is pulled down at once, to that ceiling.
const TARGET_DB = -16;
const CEILING_DB = 8;

export class StereoLevel {
  private power = 0;
  private short = 0;
  private gain = 1;
  private limit = 1;
  private readonly decay: number;
  private readonly shortDecay: number;
  private readonly attack: number;
  private readonly settle: number;
  private readonly release: number;
  private readonly recover: number;

  constructor(readonly rate: number) {
    this.decay = Math.exp(-1 / (rate * 3));
    this.shortDecay = Math.exp(-1 / (rate * 0.05));
    this.settle = Math.exp(-1 / (rate * 1.5));
    this.attack = Math.exp(-1 / (rate * 0.008));
    this.release = Math.exp(-1 / (rate * 3));
    this.recover = Math.exp(-1 / (rate * 0.15));
  }

  reset(): void {
    this.power = 0;
    this.short = 0;
    this.gain = 1;
    this.limit = 1;
  }

  get gainDb(): number { return 20 * Math.log10(this.gain); }
  get measuredDb(): number | null {
    return this.power ? 10 * Math.log10(this.power) + this.gainDb : null;
  }

  // A zero range disables levelling, but leaves peak protection in place.
  process(left: Float32Array, right: Float32Array, outL: Float32Array, outR: Float32Array, range: number): void {
    for (let start = 0; start < left.length; start += 128) {
      const end = Math.min(left.length, start + 128);
      const count = end - start;
      let sum = 0;
      for (let i = start; i < end; i++) sum += left[i] ** 2 + right[i] ** 2;
      const power = sum / (2 * count);
      const from = this.gain;
      if (!range) {
        this.power = 0;
        this.short = 0;
        this.gain = 1;
      } else if (power >= 10 ** (-45 / 10)) {
        this.power = power + ((this.power || power) - power) * this.decay ** count;
        this.short = power + ((this.short || power) - power) * this.shortDecay ** count;
        const level = 10 ** (Math.max(-range, Math.min(range, TARGET_DB - 10 * Math.log10(this.power))) / 20);
        const top = 10 ** (Math.max(-range, TARGET_DB + CEILING_DB - 10 * Math.log10(this.short)) / 20);
        const next = level + (from - level) * (level < from ? this.settle : this.release) ** count;
        this.gain = Math.min(next, top < from ? top + (from - top) * this.attack ** count : top);
      }
      const step = (this.gain - from) / count;
      for (let i = start; i < end; i++) {
        const gain = from + (i - start + 1) * step;
        const peak = Math.max(Math.abs(left[i]), Math.abs(right[i])) * gain;
        // Instant linked attack, gradual recovery. Never clamp L and R independently.
        const next = 1 + (this.limit - 1) * this.recover;
        this.limit = peak * next > 0.841395 ? 0.841395 / peak : next;
        outL[i] = left[i] * gain * this.limit;
        outR[i] = right[i] * gain * this.limit;
      }
    }
  }
}
