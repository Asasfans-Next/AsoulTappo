import { StereoLevel } from "./loudness-dsp";
import levelUrl from "./loudness-worklet.ts?worker&url";
import { computeNormalizedVolume } from "./player-store";

export type LoudnessSourceMode = "netease" | "bilibili";

export interface LoudnessTelemetry {
  active: boolean;
  measuredDb: number | null;
  appliedGainDb: number;
  targetRmsDb: number;
  contextSuspended: boolean;
}

export interface LoudnessTrackConfig {
  mode: LoudnessSourceMode;
  gainDb?: number;
}

type TelemetryListener = (telemetry: LoudnessTelemetry) => void;

const TARGET_RMS_DB = -16;
const RESUME_PROBE_TIMEOUT_MS = 280;

const PRE_GAIN_MIN_DB = -14;
const PRE_GAIN_MAX_DB = 10;

const MASTER_RAMP_SEC = 0.02;
const PRE_GAIN_RAMP_SEC = 0.03;
const TELEMETRY_EPSILON_DB = 0.2;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0.8;
  return Math.max(0, Math.min(1, volume));
}

function dbToLinear(db: number): number {
  return 10 ** (db / 20);
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function getAudioContextCtor(): (typeof AudioContext) | null {
  if (typeof window === "undefined") return null;
  const g = globalThis as typeof globalThis & {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function safeDisconnect(node: AudioNode | null): void {
  if (!node) return;
  try {
    node.disconnect();
  } catch {
    // Ignore disconnect errors if already disconnected.
  }
}

function isContextRunning(ctx: AudioContext | null): boolean {
  return ctx !== null && ctx.state === "running";
}

// Source -> track gain -> linked stereo levelling and peak protection -> volume.
export class LoudnessEngine {
  private ctx: AudioContext | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private sourceNodeCache = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();

  private preGainNode: GainNode | null = null;
  private levelNode: AudioWorkletNode | ScriptProcessorNode | null = null;
  private loadModule: Promise<boolean> | null = null;
  private legacyDsp: StereoLevel | null = null;
  private masterGainNode: GainNode | null = null;

  private readonly cancelResumeProbes = new Set<() => void>();

  private webAudioFailed = false;
  private contextSuspended = false;
  private gestureListenersBound = false;
  private onContextStateChange: (() => void) | null = null;
  private onUserGestureRetry: (() => void) | null = null;

  private enabled = true;
  private volume = 0.8;
  private muted = false;
  private sourceMode: LoudnessSourceMode = "netease";
  private trackGainDb = 0;

  private currentPreGainDb = 0;
  private currentAgcGainDb = 0;

  private readonly listeners = new Set<TelemetryListener>();
  private lastTelemetry: LoudnessTelemetry = {
    active: false,
    measuredDb: null,
    appliedGainDb: 0,
    targetRmsDb: TARGET_RMS_DB,
    contextSuspended: false,
  };

  isMediaElementBound(): boolean {
    return Boolean(this.ctx && this.sourceNode && this.masterGainNode && !this.webAudioFailed);
  }

  isWebAudioActive(): boolean {
    return this.isMediaElementBound() && this.ctx?.state === "running";
  }

  isContextSuspended(): boolean {
    return this.contextSuspended;
  }

  async attach(audioEl: HTMLAudioElement): Promise<boolean> {
    if (this.audioEl === audioEl && this.isWebAudioActive()) {
      this.contextSuspended = false;
      this.syncEnabledNodes();
      this.syncMasterGain();
      return true;
    }

    this.audioEl = audioEl;

    if (this.webAudioFailed) {
      this.contextSuspended = false;
      this.applyFallbackVolume();
      this.emitTelemetry(false, null, this.computeFallbackGainDb(), false, true);
      return false;
    }

    const ctx = this.ensureContext();
    if (!ctx) {
      this.contextSuspended = false;
      this.applyFallbackVolume();
      this.emitTelemetry(false, null, this.computeFallbackGainDb(), false, true);
      return false;
    }

    if (!isContextRunning(ctx)) {
      if (!this.isMediaElementBound()) {
        this.applyFallbackVolume();
      }
      const resumed = await this.tryResumeContext(ctx);
      if (this.ctx !== ctx || this.audioEl !== audioEl) {
        return false;
      }
      if (!resumed || !isContextRunning(ctx)) {
        this.handleContextUnavailable(ctx);
        return false;
      }
    }

    return this.bindMediaElementGraph(audioEl);
  }

  async resume(): Promise<boolean> {
    if (this.webAudioFailed) return false;
    if (!this.ctx) {
      if (this.audioEl) {
        return this.attach(this.audioEl);
      }
      return false;
    }

    const ctx = this.ctx;
    if (ctx.state === "closed") {
      this.handleContextUnavailable(ctx);
      return false;
    }

    if (!isContextRunning(ctx)) {
      const resumed = await this.tryResumeContext(ctx);
      if (this.ctx !== ctx) return false;
      if (!resumed || !isContextRunning(ctx)) {
        this.handleContextUnavailable(ctx);
        return false;
      }
    }

    this.contextSuspended = false;
    this.removeGestureRetryListeners();

    if (this.audioEl && !this.sourceNode) {
      return this.bindMediaElementGraph(this.audioEl);
    }

    if (this.isMediaElementBound()) {
      if (this.audioEl) {
        this.audioEl.muted = false;
        this.audioEl.volume = 1;
      }
      this.syncEnabledNodes();
      this.syncMasterGain(true);
      this.emitTelemetry(
        this.enabled,
        this.enabled ? this.lastTelemetry.measuredDb : null,
        this.enabled ? this.currentPreGainDb + this.currentAgcGainDb : 0,
        false,
        true,
      );
      return true;
    }

    return false;
  }

  setEnabled(enabled: boolean): void {
    const changed = this.enabled !== enabled;
    this.enabled = enabled;
    if (this.isMediaElementBound()) {
      if (changed) this.syncEnabledNodes();
    } else {
      this.applyFallbackVolume();
    }
    if (changed) {
      if (!enabled) {
        this.emitTelemetry(false, null, 0, this.contextSuspended, true);
      } else if (this.isWebAudioActive()) {
        this.emitTelemetry(
          true,
          this.lastTelemetry.measuredDb,
          this.currentPreGainDb + this.currentAgcGainDb,
          false,
          true,
        );
      } else {
        this.emitTelemetry(
          false,
          null,
          this.contextSuspended ? 0 : this.computeFallbackGainDb(),
          this.contextSuspended,
          true,
        );
      }
    }
  }

  setTrackConfig(config: LoudnessTrackConfig): void {
    const nextGain =
      config.mode === "netease" && typeof config.gainDb === "number" && Number.isFinite(config.gainDb)
        ? clamp(config.gainDb, PRE_GAIN_MIN_DB, PRE_GAIN_MAX_DB)
        : 0;
    const modeChanged = this.sourceMode !== config.mode;
    const gainChanged = Math.abs(this.trackGainDb - nextGain) > 1e-4;

    this.sourceMode = config.mode;
    this.trackGainDb = nextGain;

    if (this.isMediaElementBound()) {
      if (this.enabled && (modeChanged || gainChanged)) {
        this.applyPreGain(nextGain);
        if (modeChanged) this.configureLevel(true);
      }
      if (modeChanged || gainChanged) {
        const active = this.isWebAudioActive() && this.enabled;
        this.emitTelemetry(
          active,
          active ? this.lastTelemetry.measuredDb : null,
          active ? this.currentPreGainDb + this.currentAgcGainDb : 0,
          this.contextSuspended,
          true,
        );
      }
    } else {
      this.applyFallbackVolume();
      if (modeChanged || gainChanged) {
        this.emitTelemetry(false, null, this.computeFallbackGainDb(), false, true);
      }
    }
  }

  setVolume(volume: number, muted: boolean): void {
    this.volume = clampVolume(volume);
    this.muted = muted;
    if (this.isMediaElementBound()) {
      this.syncMasterGain();
    } else {
      this.applyFallbackVolume();
    }
  }

  resetTrack(): void {
    this.currentAgcGainDb = 0;
    this.configureLevel(true);
    this.emitTelemetry(this.isWebAudioActive() && this.enabled, null,
      this.enabled ? this.currentPreGainDb : 0, this.contextSuspended, true);
  }

  getTelemetry(): LoudnessTelemetry {
    return { ...this.lastTelemetry };
  }

  subscribeTelemetry(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    listener({ ...this.lastTelemetry });
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    for (const cancel of this.cancelResumeProbes) cancel();
    this.cancelResumeProbes.clear();
    this.removeGestureRetryListeners();
    this.listeners.clear();

    if (this.ctx && this.onContextStateChange) {
      this.ctx.removeEventListener("statechange", this.onContextStateChange);
    }
    this.onContextStateChange = null;

    safeDisconnect(this.sourceNode);
    safeDisconnect(this.preGainNode);
    if (this.levelNode && "port" in this.levelNode) this.levelNode.port.close();
    else if (this.levelNode) this.levelNode.onaudioprocess = null;
    safeDisconnect(this.levelNode);
    safeDisconnect(this.masterGainNode);

    const ctxToClose = this.ctx;
    this.ctx = null;
    if (ctxToClose && ctxToClose.state !== "closed") {
      try {
        void ctxToClose.close().catch(() => {
          // Ignore close errors on already-closing contexts.
        });
      } catch {
        // Ignore synchronous close errors.
      }
    }

    this.audioEl = null;
    this.sourceNode = null;
    this.sourceNodeCache = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();
    this.preGainNode = null;
    this.levelNode = null;
    this.masterGainNode = null;
    this.loadModule = null;
    this.legacyDsp = null;
    this.webAudioFailed = false;
    this.contextSuspended = false;
    this.currentPreGainDb = 0;
    this.currentAgcGainDb = 0;
    this.lastTelemetry = {
      active: false,
      measuredDb: null,
      appliedGainDb: 0,
      targetRmsDb: TARGET_RMS_DB,
      contextSuspended: false,
    };
  }

  destroy(): void {
    this.dispose();
  }

  private ensureContext(): AudioContext | null {
    if (this.webAudioFailed) return null;
    if (this.ctx && this.ctx.state !== "closed") return this.ctx;

    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) {
      this.webAudioFailed = true;
      return null;
    }

    try {
      const ctx = new AudioCtx();
      this.onContextStateChange = () => {
        if (this.ctx === ctx) {
          this.handleContextStateChange(ctx);
        }
      };
      ctx.addEventListener("statechange", this.onContextStateChange);
      this.ctx = ctx;
      this.loadModule = ctx.audioWorklet
        ? ctx.audioWorklet.addModule(levelUrl).then(() => true, () => false)
        : Promise.resolve(false);
      return ctx;
    } catch {
      this.webAudioFailed = true;
      return null;
    }
  }

  private async tryResumeContext(ctx: AudioContext): Promise<boolean> {
    if (ctx.state === "running") return true;
    if (ctx.state === "closed") return false;

    let cancel: (() => void) | undefined;
    try {
      const resumePromise = ctx.resume().then(
        () => ctx.state === "running",
        () => false,
      );
      const timeoutPromise = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(ctx.state === "running"), RESUME_PROBE_TIMEOUT_MS);
        cancel = () => {
          clearTimeout(timer);
          resolve(false);
        };
        this.cancelResumeProbes.add(cancel);
      });
      return await Promise.race([resumePromise, timeoutPromise]);
    } catch {
      return false;
    } finally {
      if (cancel) {
        cancel();
        this.cancelResumeProbes.delete(cancel);
      }
    }
  }

  private handleContextUnavailable(ctx: AudioContext): void {
    const suspendedWhileBound = Boolean(this.sourceNode);
    this.contextSuspended = suspendedWhileBound;

    if (ctx.state !== "closed") {
      this.installGestureRetryListeners();
    } else {
      this.removeGestureRetryListeners();
    }

    if (!this.isMediaElementBound()) {
      this.applyFallbackVolume();
    }

    this.emitTelemetry(
      false,
      null,
      suspendedWhileBound ? 0 : this.computeFallbackGainDb(),
      suspendedWhileBound,
      true,
    );
  }

  private handleContextStateChange(ctx: AudioContext): void {
    if (ctx.state === "running") {
      this.contextSuspended = false;
      this.removeGestureRetryListeners();
      if (this.audioEl && !this.sourceNode && !this.webAudioFailed) {
        this.bindMediaElementGraph(this.audioEl);
        return;
      }
      if (this.isMediaElementBound()) {
        if (this.audioEl) {
          this.audioEl.muted = false;
          this.audioEl.volume = 1;
        }
        this.syncEnabledNodes();
        this.syncMasterGain(true);
        this.emitTelemetry(
          this.enabled,
          this.enabled ? this.lastTelemetry.measuredDb : null,
          this.enabled ? this.currentPreGainDb + this.currentAgcGainDb : 0,
          false,
          true,
        );
      }
      return;
    }

    this.handleContextUnavailable(ctx);
  }

  private async bindMediaElementGraph(audioEl: HTMLAudioElement): Promise<boolean> {
    const ctx = this.ctx;
    const ready = await this.loadModule;
    if (!ctx || ctx !== this.ctx || ctx.state !== "running" || this.audioEl !== audioEl || this.webAudioFailed) {
      return false;
    }
    try {
      if (!this.levelNode) {
        this.preGainNode = ctx.createGain();
        this.masterGainNode = ctx.createGain();
        if (ready) {
          const node = new AudioWorkletNode(ctx, "fm-level", {
            processorOptions: { range: this.range },
            channelCount: 2, channelCountMode: "explicit", outputChannelCount: [2],
          });
          node.port.onmessage = ({ data }) => this.reportLevel(data.measured, data.gain);
          this.levelNode = node;
        } else {
          // Older WebViews lack AudioWorklet. Use the same kernel and stereo layout.
          const node = ctx.createScriptProcessor(1024, 2, 2);
          const dsp = this.legacyDsp = new StereoLevel(ctx.sampleRate);
          let frames = 0;
          node.onaudioprocess = ({ inputBuffer, outputBuffer }) => {
            dsp.process(inputBuffer.getChannelData(0), inputBuffer.getChannelData(1),
              outputBuffer.getChannelData(0), outputBuffer.getChannelData(1), this.range);
            frames += inputBuffer.length;
            if (frames >= ctx.sampleRate / 6) {
              frames = 0;
              this.reportLevel(dsp.measuredDb, dsp.gainDb);
            }
          };
          this.levelNode = node;
        }
        this.preGainNode.connect(this.levelNode);
        this.levelNode.connect(this.masterGainNode);
        this.masterGainNode.connect(ctx.destination);
      }

      let mediaSource = this.sourceNodeCache.get(audioEl);
      if (!mediaSource) {
        mediaSource = this.ctx.createMediaElementSource(audioEl);
        this.sourceNodeCache.set(audioEl, mediaSource);
      }

      if (this.sourceNode !== mediaSource) {
        safeDisconnect(this.sourceNode);
        safeDisconnect(mediaSource);
        mediaSource.connect(this.preGainNode!);
        this.sourceNode = mediaSource;
      }

      audioEl.muted = false;
      audioEl.volume = 1;

      this.contextSuspended = false;
      this.removeGestureRetryListeners();
      this.syncEnabledNodes();
      this.syncMasterGain(true);
      this.emitTelemetry(
        this.enabled,
        null,
        this.enabled ? this.currentPreGainDb + this.currentAgcGainDb : 0,
        false,
        true,
      );
      return true;
    } catch {
      this.webAudioFailed = true;
      this.contextSuspended = false;
      this.removeGestureRetryListeners();
      this.applyFallbackVolume();
      this.emitTelemetry(false, null, this.computeFallbackGainDb(), false, true);
      return false;
    }
  }

  private installGestureRetryListeners(): void {
    if (this.gestureListenersBound || typeof window === "undefined") return;
    this.gestureListenersBound = true;
    this.onUserGestureRetry = () => {
      if (!this.ctx || this.ctx.state === "running" || this.ctx.state === "closed") {
        this.removeGestureRetryListeners();
        return;
      }
      void this.resume();
    };
    const opts: AddEventListenerOptions = { capture: true, passive: true };
    window.addEventListener("pointerdown", this.onUserGestureRetry, opts);
    window.addEventListener("keydown", this.onUserGestureRetry, opts);
    window.addEventListener("touchend", this.onUserGestureRetry, opts);
  }

  private removeGestureRetryListeners(): void {
    if (!this.gestureListenersBound || typeof window === "undefined") return;
    this.gestureListenersBound = false;
    if (this.onUserGestureRetry) {
      window.removeEventListener("pointerdown", this.onUserGestureRetry, true);
      window.removeEventListener("keydown", this.onUserGestureRetry, true);
      window.removeEventListener("touchend", this.onUserGestureRetry, true);
      this.onUserGestureRetry = null;
    }
  }

  private computeFallbackGainDb(): number {
    if (!this.enabled || this.sourceMode !== "netease") return 0;
    return this.trackGainDb;
  }

  private applyFallbackVolume(): void {
    if (!this.audioEl || this.isMediaElementBound()) return;
    this.audioEl.muted = this.muted;
    this.audioEl.volume = this.enabled
      ? computeNormalizedVolume(this.volume, this.sourceMode === "netease" ? this.trackGainDb : 0)
      : clampVolume(this.volume);
  }

  private syncMasterGain(immediate = false): void {
    if (!this.ctx || !this.masterGainNode) return;
    const target = this.muted ? 0 : this.volume;
    const now = this.ctx.currentTime;
    const param = this.masterGainNode.gain;
    param.cancelScheduledValues(now);
    if (immediate) {
      param.setValueAtTime(target, now);
      return;
    }
    const current = Number.isFinite(param.value) ? param.value : target;
    param.setValueAtTime(current, now);
    param.linearRampToValueAtTime(target, now + MASTER_RAMP_SEC);
  }

  private applyPreGain(gainDb: number, immediate = false): void {
    this.currentPreGainDb = gainDb;
    if (!this.ctx || !this.preGainNode) return;
    const targetLinear = dbToLinear(gainDb);
    const now = this.ctx.currentTime;
    const param = this.preGainNode.gain;
    param.cancelScheduledValues(now);
    if (immediate) {
      param.setValueAtTime(targetLinear, now);
      return;
    }
    const current = Number.isFinite(param.value) ? param.value : 1;
    param.setValueAtTime(current, now);
    param.linearRampToValueAtTime(targetLinear, now + PRE_GAIN_RAMP_SEC);
  }

  private get range(): number {
    return this.enabled ? (this.sourceMode === "netease" ? 4 : 10) : 0;
  }

  private configureLevel(reset: boolean): void {
    if (reset) this.legacyDsp?.reset();
    if (this.levelNode && "port" in this.levelNode) {
      this.levelNode.port.postMessage({ range: this.range, reset });
    }
  }

  private syncEnabledNodes(): void {
    if (!this.isMediaElementBound()) return;
    this.applyPreGain(this.enabled ? this.trackGainDb : 0);
    if (!this.enabled) this.currentAgcGainDb = 0;
    this.configureLevel(false);
  }

  private reportLevel(measured: number | null, gain: number): void {
    if (!this.enabled || !this.isWebAudioActive()) return;
    this.currentAgcGainDb = gain;
    this.emitTelemetry(true, measured, this.currentPreGainDb + gain, false, false);
  }

  private emitTelemetry(
    active: boolean,
    measuredDb: number | null,
    appliedGainDb: number,
    contextSuspended: boolean,
    force: boolean,
  ): void {
    const next: LoudnessTelemetry = {
      active,
      measuredDb: measuredDb !== null && Number.isFinite(measuredDb) ? roundTenth(measuredDb) : null,
      appliedGainDb: Number.isFinite(appliedGainDb) ? roundTenth(appliedGainDb) : 0,
      targetRmsDb: TARGET_RMS_DB,
      contextSuspended,
    };

    const prev = this.lastTelemetry;
    const activeChanged = prev.active !== next.active;
    const suspendedChanged = prev.contextSuspended !== next.contextSuspended;
    const gainChanged = Math.abs(prev.appliedGainDb - next.appliedGainDb) >= TELEMETRY_EPSILON_DB;
    const measuredChanged =
      (prev.measuredDb === null) !== (next.measuredDb === null) ||
      (prev.measuredDb !== null &&
        next.measuredDb !== null &&
        Math.abs(prev.measuredDb - next.measuredDb) >= TELEMETRY_EPSILON_DB);

    if (!force && !activeChanged && !suspendedChanged && !gainChanged && !measuredChanged) {
      return;
    }

    this.lastTelemetry = next;
    for (const listener of this.listeners) {
      listener({ ...next });
    }
  }
}

export const loudnessEngine = new LoudnessEngine();
