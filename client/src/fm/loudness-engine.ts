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
const SILENCE_GATE_DB = -45;
const SAMPLE_INTERVAL_MS = 166; // ~6 Hz
const ANALYSER_FFT_SIZE = 2048;
const RESUME_PROBE_TIMEOUT_MS = 280;

const PRE_GAIN_MIN_DB = -14;
const PRE_GAIN_MAX_DB = 10;

const NETEASE_AGC_MIN_DB = -4;
const NETEASE_AGC_MAX_DB = 4;

const BILI_AGC_MIN_DB = -10;
const BILI_AGC_MAX_DB = 10;

const AGC_ATTACK_SEC = 0.45;
const AGC_RELEASE_SEC = 1.2;
const MASTER_RAMP_SEC = 0.02;
const PRE_GAIN_RAMP_SEC = 0.03;
const RESET_AGC_RAMP_SEC = 0.04;
const TELEMETRY_EPSILON_DB = 0.2;

const RMS_EMA_ALPHA = 0.38;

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

function linearToDb(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 1e-6) return -120;
  return 20 * Math.log10(linear);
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

// Measure both channels after AGC, ahead of the limiter and master volume.
// Bind the media element only after the audio context starts running.
export class LoudnessEngine {
  private ctx: AudioContext | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private sourceNodeCache = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();

  private preGainNode: GainNode | null = null;
  private agcGainNode: GainNode | null = null;
  private splitterNode: ChannelSplitterNode | null = null;
  private analyserLeft: AnalyserNode | null = null;
  private analyserRight: AnalyserNode | null = null;
  private silentSinkNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private masterGainNode: GainNode | null = null;

  private leftBuffer: Float32Array<ArrayBuffer> | null = null;
  private rightBuffer: Float32Array<ArrayBuffer> | null = null;
  private readonly cancelResumeProbes = new Set<() => void>();
  private sampleTimer: ReturnType<typeof setInterval> | null = null;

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
  private agcLastLinear = 1;
  private agcTargetLinear = 1;
  private agcLastTime = 0;
  private agcTimeConstant = 0;
  private smoothedMeanSq: number | null = null;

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
      this.syncEnabledNodes();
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
      if (this.enabled) {
        this.applyPreGain(nextGain);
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
    this.smoothedMeanSq = null;
    this.currentAgcGainDb = 0;

    if (this.ctx && this.agcGainNode && this.isMediaElementBound()) {
      const now = this.ctx.currentTime;
      const current = this.resolveCurrentAgcLinear(now);
      const param = this.agcGainNode.gain;
      param.cancelScheduledValues(now);
      param.setValueAtTime(current, now);
      param.linearRampToValueAtTime(1, now + RESET_AGC_RAMP_SEC);
      this.agcLastLinear = 1;
      this.agcTargetLinear = 1;
      this.agcLastTime = now + RESET_AGC_RAMP_SEC;
      this.agcTimeConstant = 0;
    } else {
      this.agcLastLinear = 1;
      this.agcTargetLinear = 1;
      this.agcLastTime = 0;
      this.agcTimeConstant = 0;
    }

    const active = this.isWebAudioActive() && this.enabled;
    const applied = active
      ? this.currentPreGainDb
      : this.contextSuspended
        ? 0
        : this.computeFallbackGainDb();
    this.emitTelemetry(active, null, applied, this.contextSuspended, true);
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

  stopSampler(): void {
    if (this.sampleTimer !== null) {
      clearInterval(this.sampleTimer);
      this.sampleTimer = null;
    }
  }

  dispose(): void {
    this.stopSampler();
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
    safeDisconnect(this.agcGainNode);
    safeDisconnect(this.splitterNode);
    safeDisconnect(this.analyserLeft);
    safeDisconnect(this.analyserRight);
    safeDisconnect(this.silentSinkNode);
    safeDisconnect(this.limiterNode);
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
    this.agcGainNode = null;
    this.splitterNode = null;
    this.analyserLeft = null;
    this.analyserRight = null;
    this.silentSinkNode = null;
    this.limiterNode = null;
    this.masterGainNode = null;
    this.leftBuffer = null;
    this.rightBuffer = null;

    this.webAudioFailed = false;
    this.contextSuspended = false;
    this.smoothedMeanSq = null;
    this.currentPreGainDb = 0;
    this.currentAgcGainDb = 0;
    this.agcLastLinear = 1;
    this.agcTargetLinear = 1;
    this.agcLastTime = 0;
    this.agcTimeConstant = 0;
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
    this.stopSampler();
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

  private bindMediaElementGraph(audioEl: HTMLAudioElement): boolean {
    if (!this.ctx || this.ctx.state !== "running" || this.webAudioFailed) {
      return false;
    }

    try {
      if (
        !this.preGainNode ||
        !this.agcGainNode ||
        !this.splitterNode ||
        !this.analyserLeft ||
        !this.analyserRight ||
        !this.silentSinkNode ||
        !this.limiterNode ||
        !this.masterGainNode
      ) {
        this.preGainNode = this.ctx.createGain();
        this.agcGainNode = this.ctx.createGain();
        this.agcGainNode.channelCount = 2;
        this.agcGainNode.channelCountMode = "explicit";
        this.agcGainNode.channelInterpretation = "speakers";

        this.splitterNode = this.ctx.createChannelSplitter(2);

        this.analyserLeft = this.ctx.createAnalyser();
        this.analyserLeft.fftSize = ANALYSER_FFT_SIZE;
        this.analyserLeft.smoothingTimeConstant = 0.2;

        this.analyserRight = this.ctx.createAnalyser();
        this.analyserRight.fftSize = ANALYSER_FFT_SIZE;
        this.analyserRight.smoothingTimeConstant = 0.2;

        // Keep both analyser channels connected so WebKit pulls samples.
        this.silentSinkNode = this.ctx.createGain();
        this.silentSinkNode.gain.value = 0;

        this.limiterNode = this.ctx.createDynamicsCompressor();
        this.limiterNode.threshold.value = -1.5;
        this.limiterNode.knee.value = 6;
        this.limiterNode.ratio.value = 12;
        this.limiterNode.attack.value = 0.003;
        this.limiterNode.release.value = 0.15;

        this.masterGainNode = this.ctx.createGain();

        this.preGainNode.connect(this.agcGainNode);
        this.agcGainNode.connect(this.limiterNode);
        this.limiterNode.connect(this.masterGainNode);
        this.masterGainNode.connect(this.ctx.destination);

        this.agcGainNode.connect(this.splitterNode);
        this.splitterNode.connect(this.analyserLeft, 0);
        this.splitterNode.connect(this.analyserRight, 1);
        this.analyserLeft.connect(this.silentSinkNode);
        this.analyserRight.connect(this.silentSinkNode);
        this.silentSinkNode.connect(this.ctx.destination);

        this.leftBuffer = new Float32Array(new ArrayBuffer(ANALYSER_FFT_SIZE * 4));
        this.rightBuffer = new Float32Array(new ArrayBuffer(ANALYSER_FFT_SIZE * 4));
      }

      let mediaSource = this.sourceNodeCache.get(audioEl);
      if (!mediaSource) {
        mediaSource = this.ctx.createMediaElementSource(audioEl);
        this.sourceNodeCache.set(audioEl, mediaSource);
      }

      if (this.sourceNode !== mediaSource) {
        safeDisconnect(this.sourceNode);
        safeDisconnect(mediaSource);
        mediaSource.connect(this.preGainNode);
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
      this.stopSampler();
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

  private syncEnabledNodes(): void {
    if (!this.isMediaElementBound() || !this.ctx || !this.agcGainNode) return;

    if (!this.enabled) {
      this.stopSampler();
      this.smoothedMeanSq = null;
      this.currentAgcGainDb = 0;
      this.applyPreGain(0);

      const now = this.ctx.currentTime;
      const current = this.resolveCurrentAgcLinear(now);
      const agcParam = this.agcGainNode.gain;
      agcParam.cancelScheduledValues(now);
      agcParam.setValueAtTime(current, now);
      agcParam.linearRampToValueAtTime(1, now + PRE_GAIN_RAMP_SEC);
      this.agcLastLinear = 1;
      this.agcTargetLinear = 1;
      this.agcLastTime = now + PRE_GAIN_RAMP_SEC;
      this.agcTimeConstant = 0;
      return;
    }

    const preDb = this.sourceMode === "netease" ? this.trackGainDb : 0;
    this.applyPreGain(preDb);
    if (this.ctx.state === "running") {
      this.startSampler();
    } else {
      this.stopSampler();
    }
  }

  private startSampler(): void {
    if (this.sampleTimer !== null || typeof window === "undefined") return;
    this.sampleTimer = setInterval(() => {
      this.sampleTick();
    }, SAMPLE_INTERVAL_MS);
  }

  // Evaluate the gain ramp directly because WebKit can report a stale AudioParam.value.
  private resolveCurrentAgcLinear(now: number): number {
    if (this.agcTimeConstant > 0 && now > this.agcLastTime) {
      const dt = now - this.agcLastTime;
      const value =
        this.agcTargetLinear +
        (this.agcLastLinear - this.agcTargetLinear) * Math.exp(-dt / this.agcTimeConstant);
      return clamp(value, 0.05, 4);
    }
    return clamp(this.agcLastLinear, 0.05, 4);
  }

  private sampleTick(): void {
    if (
      !this.enabled ||
      !this.ctx ||
      !this.analyserLeft ||
      !this.analyserRight ||
      !this.agcGainNode ||
      !this.leftBuffer ||
      !this.rightBuffer ||
      !this.audioEl
    ) {
      return;
    }

    if (this.ctx.state !== "running") {
      this.handleContextUnavailable(this.ctx);
      return;
    }

    if (this.audioEl.paused || this.audioEl.ended) {
      return;
    }

    this.analyserLeft.getFloatTimeDomainData(this.leftBuffer);
    this.analyserRight.getFloatTimeDomainData(this.rightBuffer);

    let sumSqL = 0;
    let sumSqR = 0;
    const len = this.leftBuffer.length;
    for (let i = 0; i < len; i += 1) {
      const l = this.leftBuffer[i] ?? 0;
      const r = this.rightBuffer[i] ?? 0;
      sumSqL += l * l;
      sumSqR += r * r;
    }
    const meanSqL = sumSqL / len;
    const meanSqR = sumSqR / len;
    // Measure channel power separately to avoid phase cancellation.
    const instantMeanSq = (meanSqL + meanSqR) / 2;
    const instantPostDb = linearToDb(Math.sqrt(Math.max(0, instantMeanSq)));

    const now = this.ctx.currentTime;
    const agcParam = this.agcGainNode.gain;
    const liveAgcLinear = this.resolveCurrentAgcLinear(now);
    const liveAgcDb = linearToDb(liveAgcLinear);
    this.currentAgcGainDb = liveAgcDb;

    const instantPreAgcDb = instantPostDb - liveAgcDb;

    if (instantPostDb < SILENCE_GATE_DB || instantPreAgcDb < SILENCE_GATE_DB) {
      agcParam.cancelScheduledValues(now);
      agcParam.setValueAtTime(liveAgcLinear, now);
      this.agcLastLinear = liveAgcLinear;
      this.agcTargetLinear = liveAgcLinear;
      this.agcLastTime = now;
      this.agcTimeConstant = 0;
      this.emitTelemetry(true, null, this.currentPreGainDb + liveAgcDb, false, false);
      return;
    }

    if (this.smoothedMeanSq === null) {
      this.smoothedMeanSq = instantMeanSq;
    } else {
      this.smoothedMeanSq =
        this.smoothedMeanSq * (1 - RMS_EMA_ALPHA) + instantMeanSq * RMS_EMA_ALPHA;
    }

    const rms = Math.sqrt(Math.max(0, this.smoothedMeanSq));
    const postRmsDb = linearToDb(rms);
    const preAgcDb = postRmsDb - liveAgcDb;

    if (postRmsDb < SILENCE_GATE_DB || preAgcDb < SILENCE_GATE_DB) {
      agcParam.cancelScheduledValues(now);
      agcParam.setValueAtTime(liveAgcLinear, now);
      this.agcLastLinear = liveAgcLinear;
      this.agcTargetLinear = liveAgcLinear;
      this.agcLastTime = now;
      this.agcTimeConstant = 0;
      this.emitTelemetry(true, null, this.currentPreGainDb + liveAgcDb, false, false);
      return;
    }

    const minAgcDb = this.sourceMode === "netease" ? NETEASE_AGC_MIN_DB : BILI_AGC_MIN_DB;
    const maxAgcDb = this.sourceMode === "netease" ? NETEASE_AGC_MAX_DB : BILI_AGC_MAX_DB;

    const desiredAgcDb = clamp(TARGET_RMS_DB - preAgcDb, minAgcDb, maxAgcDb);
    const desiredAgcLinear = dbToLinear(desiredAgcDb);
    const timeConstant = desiredAgcDb < liveAgcDb ? AGC_ATTACK_SEC : AGC_RELEASE_SEC;

    agcParam.setTargetAtTime(desiredAgcLinear, now, timeConstant);
    this.agcLastLinear = liveAgcLinear;
    this.agcTargetLinear = desiredAgcLinear;
    this.agcLastTime = now;
    this.agcTimeConstant = timeConstant;

    this.emitTelemetry(true, postRmsDb, this.currentPreGainDb + liveAgcDb, false, false);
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
