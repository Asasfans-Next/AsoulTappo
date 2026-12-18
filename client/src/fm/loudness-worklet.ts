import { StereoLevel } from "./loudness-dsp";

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: typeof FmLevel): void;

class FmLevel extends AudioWorkletProcessor {
  private readonly dsp = new StereoLevel(sampleRate);
  private range = 0;
  private frames = 0;

  constructor(options: { processorOptions: { range: number } }) {
    super();
    this.range = options.processorOptions.range;
    this.port.onmessage = ({ data }) => {
      if (data.reset) this.dsp.reset();
      this.range = data.range;
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0];
    if (!input?.length) return true;
    this.dsp.process(input[0], input[1] ?? input[0], outputs[0][0], outputs[0][1], this.range);
    this.frames += input[0].length;
    if (this.range && this.frames >= sampleRate / 6) {
      this.frames = 0;
      this.port.postMessage({ measured: this.dsp.measuredDb, gain: this.dsp.gainDb });
    }
    return true;
  }
}

registerProcessor("fm-level", FmLevel);
