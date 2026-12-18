// Linked stereo gain. Read the input before levelling so a previous boost
// cannot feed back into the next estimate. All time constants are in seconds.
export class StereoLevel {
  private power = 0;
  private gain = 1;
  private limit = 1;
  private readonly decay: number;
  private readonly attack: number;
  private readonly settle: number;
  private readonly release: number;
  private readonly recover: number;

  constructor(readonly rate: number) {
    this.decay = Math.exp(-1 / (rate * 0.35));
    this.settle = Math.exp(-1 / (rate * 0.15));
    this.attack = Math.exp(-1 / (rate * 0.008));
    this.release = Math.exp(-1 / (rate * 1.2));
    this.recover = Math.exp(-1 / (rate * 0.15));
  }

  reset(): void {
    this.power = 0;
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
        this.gain = 1;
      } else if (power >= 10 ** (-45 / 10)) {
        const previous = this.power || power;
        this.power = power + (previous - power) * this.decay ** count;
        // Catch a sudden entrance before the slow average has caught up.
        // Ignore ordinary short peaks within 12 dB of the average.
        const fast = power > previous * 16;
        if (fast) this.power = Math.max(this.power, power * 0.85);
        const db = -16 - 10 * Math.log10(fast ? power : this.power);
        const wanted = 10 ** (Math.max(-range, Math.min(range, db)) / 20);
        const urgent = fast || this.power * from * from > 0.0631; // above -12 dB RMS
        const smoothing = wanted >= from ? this.release : urgent ? this.attack : this.settle;
        this.gain = wanted + (from - wanted) * smoothing ** count;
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
