import { assert } from "./api-core";
import { fmEndHold, fmOutputLevel } from "./output-level";
import { formatPerformanceMembers, optimizeCoverUrl, type PerformanceDTO } from "./asfm";
import { computed, effectScope, onScopeDispose, ref, shallowRef, watch } from "vue";
import {
  biliAudioProxyUrl,
  resolveFmApiBase,
  fetchBiliAudioStream,
  fetchNetEaseStream,
  fmCoverUrl,
  neteaseAudioProxyUrl,
  neteaseCdnUrl,
} from "./api";
import { loudnessEngine } from "./loudness-engine";
import { recentPlays } from "./recent-store";
import { settings } from "./settings-store";
import { refreshStoredSnapshots } from "./snapshot-refresh";
import { ensureLyricsSourceDecision, isSourceDecisionPending } from "./source-preference";
import {
  isSeeking,
  cancelSeek,
  currentTrack,
  availableSources,
  hasPlayableSource,
  registerEngineActions,
  setAudioOutputSuspended,
  setAudioResumeFailed,
  setActiveSegmentIndex,
} from "./playback";
import {
  audioCdnFor,
  cdnMediaTarget,
  clearFailedAudioTargets,
  computeNormalizedVolume,
  getAvailableAudioSources,
  getCurrentTrack,
  markAudioTargetFailed,
  catalogHasMore,
  moveOn,
  nextTrack,
  pause,
  persistPlayerState,
  playerState,
  fmClock,
  seekRequest,
  prevTrack,
  rememberPlayedTrack,
  resolveCurrentAudioTarget,
  seekTo,
  setPlayerState,
  toggleNowPlaying,
  toggleMute,
  togglePlay,
  type AudioPlaybackTarget,
  type BilibiliPlaybackSegment,
} from "./player-store";
import { atSegmentEnd, ListenTally, segmentPlayedSec } from "./listen-tally";

const DIRECT_STALL_MS = 6000;
const DIRECT_LIMIT_MS = 18_000;
const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const SPACE_INTERACTIVE_TAGS = new Set(["BUTTON", "A", "SUMMARY"]);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (EDITABLE_TAGS.has(target.tagName)) return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable]:not([contenteditable='false'])"));
}

function isSpaceInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (SPACE_INTERACTIVE_TAGS.has(target.tagName)) return true;
  const role = target.getAttribute("role");
  return role === "button" || role === "link" || role === "slider" || role === "menuitem";
}

function isBlockedByExternalModal(): boolean {
  if (playerState.biliModal) return true;
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector('[role="dialog"][aria-modal="true"]:not([data-fm-player-panel])'),
  );
}

function getTargetSegment(
  target: AudioPlaybackTarget | null,
  segIndex: number,
): BilibiliPlaybackSegment | null {
  if (!target) return null;
  if (target.kind !== "bilibili") {
    if (target.startSec <= 0 && target.endSec === null) return null;
    return { bvid: "", page: 1, startSec: target.startSec, endSec: target.endSec, targetKey: target.targetKey };
  }
  if (target.segments.length === 0) return null;
  const clamped = Math.max(0, Math.min(segIndex, target.segments.length - 1));
  return target.segments[clamped] ?? null;
}

function getTargetFailureKey(target: AudioPlaybackTarget, segIndex: number): string {
  if (target.kind === "bilibili") {
    return getTargetSegment(target, segIndex)?.targetKey ?? target.targetKey;
  }
  return target.targetKey;
}

function buildTargetIdentity(trackId: string, target: AudioPlaybackTarget, nonce: number): string {
  return `${trackId}:${target.targetKey}:${nonce}`;
}

function buildMediaKey(
  trackId: string,
  target: AudioPlaybackTarget,
  segIndex: number,
  nonce: number,
): string {
  if (target.targetKey === "cdn") return `${trackId}:cdn:${nonce}`;
  if (target.kind === "bilibili") {
    const seg = getTargetSegment(target, segIndex);
    const bvid = seg?.bvid ?? target.bvid;
    const page = seg?.page ?? target.page;
    return `${trackId}:bilibili:${bvid}:p${page}:${nonce}`;
  }
  return `${trackId}:${target.kind}:${target.songId}:${nonce}`;
}

function buildSourceKey(
  trackId: string,
  target: AudioPlaybackTarget,
  segIndex: number,
  nonce: number,
): string {
  if (target.targetKey === "cdn") return `${trackId}:cdn:${nonce}`;
  if (target.kind === "bilibili") {
    const seg = getTargetSegment(target, segIndex);
    const bvid = seg?.bvid ?? target.bvid;
    const page = seg?.page ?? target.page;
    const startSec = seg?.startSec ?? target.startSec;
    const endSec = seg?.endSec ?? target.endSec;
    return `${trackId}:bilibili:${bvid}:p${page}:s${segIndex}:${startSec}-${endSec ?? "end"}:${nonce}`;
  }
  return `${trackId}:${target.kind}:${target.songId}:${target.startSec}-${target.endSec ?? "end"}:${nonce}`;
}

function getBiliSegmentEnd(seg: BilibiliPlaybackSegment | null, rawDuration: number): number | null {
  if (!seg) return null;
  const start = seg.startSec > 0 ? seg.startSec : 0;
  if (seg.endSec !== null && seg.endSec > start) {
    if (Number.isFinite(rawDuration) && rawDuration > start) {
      return Math.min(seg.endSec, rawDuration);
    }
    return seg.endSec;
  }
  return null;
}

function getBiliSegmentDuration(seg: BilibiliPlaybackSegment | null, rawDuration: number): number {
  if (!seg) return 0;
  const start = seg.startSec > 0 ? seg.startSec : 0;
  const explicitEnd = getBiliSegmentEnd(seg, rawDuration);
  if (explicitEnd !== null) {
    return Math.max(0, explicitEnd - start);
  }
  if (Number.isFinite(rawDuration) && rawDuration > start) {
    return rawDuration - start;
  }
  return 0;
}

function getSegmentTrackOffset(target: AudioPlaybackTarget | null, segIndex: number): number {
  if (!target || target.kind !== "bilibili" || segIndex <= 0) return 0;
  let acc = 0;
  const limit = Math.min(segIndex, target.segments.length);
  for (let i = 0; i < limit; i += 1) {
    acc += getBiliSegmentDuration(target.segments[i] ?? null, 0);
  }
  return acc;
}

function getTotalTargetDuration(
  target: AudioPlaybackTarget | null,
  loadedSegIndex: number,
  rawDuration: number,
): number {
  if (!target) return 0;
  if (target.kind !== "bilibili") {
    const segment = getTargetSegment(target, 0);
    if (segment) return getBiliSegmentDuration(segment, rawDuration);
    return Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
  }
  let total = 0;
  for (let i = 0; i < target.segments.length; i += 1) {
    const seg = target.segments[i] ?? null;
    total += getBiliSegmentDuration(seg, i === loadedSegIndex ? rawDuration : 0);
  }
  return total;
}

function locateTrackTimeInTarget(
  target: AudioPlaybackTarget,
  trackTimeSec: number,
  loadedSegIndex: number,
  rawDuration: number,
): { segmentIndex: number; localOffsetSec: number } {
  if (target.kind !== "bilibili" || target.segments.length <= 1) {
    return { segmentIndex: 0, localOffsetSec: Math.max(0, trackTimeSec) };
  }
  const safeTime = Math.max(0, trackTimeSec);
  let acc = 0;
  for (let i = 0; i < target.segments.length; i += 1) {
    const seg = target.segments[i] ?? null;
    const segDur = getBiliSegmentDuration(seg, i === loadedSegIndex ? rawDuration : 0);
    const isLast = i === target.segments.length - 1;
    if (isLast || safeTime < acc + segDur) {
      const local = Math.max(0, segDur > 0 ? Math.min(safeTime - acc, Math.max(0, segDur - 0.1)) : 0);
      return { segmentIndex: i, localOffsetSec: local };
    }
    acc += segDur;
  }
  return { segmentIndex: 0, localOffsetSec: 0 };
}

export function startFmEngine(createAudio: () => HTMLAudioElement = () => document.createElement("audio")): () => void {
  const scope = effectScope(true);
  scope.run(() => installEngine(createAudio()));
  return () => scope.stop();
}

function installEngine(audioEl: HTMLAudioElement): void {
  audioEl.preload = "metadata";
  audioEl.crossOrigin = "anonymous";
  const session = globalThis.navigator?.mediaSession;
  const lifetime = new AbortController();
  let loadedSourceKey: string | null = null;
  let loadedMediaKey: string | null = null;
  let activeLoadedTarget: AudioPlaybackTarget | null = null;
  let activeLoadedSegmentIndex = 0;
  let isSwitchingSource = false;
  let suppressNextPause = false;
  let endedHandledKey: string | null = null;
  let segmentStartCorrected = false;
  let pendingSeekSec: number | null = null;
  let pendingSeekGeneration = -1;
  let pendingSegmentSeek: { targetIdentity: string; segmentIndex: number; localSec: number } | null = null;
  let loadGeneration = 0;
  let loadedGeneration = -1;
  const listenTally = new ListenTally();

  const retryNonce = ref(0);
  const segmentCursor = shallowRef({ targetIdentity: "", index: 0 });
  const failedTargets = computed(() => new Set(playerState.failedAudioTargets));
  const audioTarget = computed<AudioPlaybackTarget | null>(() => {
    const track = currentTrack.value;
    return track ? resolveCurrentAudioTarget(track, failedTargets.value) : null;
  });
  const activeSegmentIndex = computed<number>(() => {
    const track = currentTrack.value;
    const target = audioTarget.value;
    if (!track || !target || target.kind !== "bilibili" || target.segments.length <= 1) {
      return 0;
    }
    const identity = buildTargetIdentity(track.id, target, retryNonce.value);
    const cursor = segmentCursor.value;
    if (cursor.targetIdentity !== identity) return 0;
    return Math.max(0, Math.min(cursor.index, target.segments.length - 1));
  });
  watch(activeSegmentIndex, setActiveSegmentIndex, { immediate: true });
  const effectiveDuration = computed(() => {
    if (playerState.durationSec > 0) return playerState.durationSec;
    const track = currentTrack.value;
    if (!track) return 0;
    if (track.durationMs > 0) return track.durationMs / 1000;
    const target = audioTarget.value;
    if (target?.kind === "bilibili") {
      return getTotalTargetDuration(target, activeSegmentIndex.value, 0);
    }
    return 0;
  });
  function getExpectedSourceKey(): string | null {
    const track = currentTrack.value;
    const target = audioTarget.value;
    return track && target ? buildSourceKey(track.id, target, activeSegmentIndex.value, retryNonce.value) : null;
  }

  function isCurrentLoadedMedia(): boolean {
    if (isSwitchingSource) return false;
    const expectedKey = getExpectedSourceKey();
    return Boolean(
      loadedGeneration >= 0 &&
        loadedGeneration === loadGeneration &&
        expectedKey &&
        loadedSourceKey === expectedKey,
    );
  }

  function applyAudioVolume(): void {
    const source = playerState.activeAudioSource ?? audioTarget.value?.kind ?? null;
    const mode = source === "bilibili" ? "bilibili" : "netease";
    const trackGain = mode === "bilibili" ? 0 : playerState.gainDb;

    loudnessEngine.setEnabled(playerState.loudnessEnabled);
    loudnessEngine.setTrackConfig({ mode, gainDb: trackGain });
    const volume = playerState.volume * fmOutputLevel.scale;
    loudnessEngine.setVolume(volume, playerState.muted);

    if (!loudnessEngine.isMediaElementBound()) {
      audioEl.muted = playerState.muted;
      audioEl.volume = fmOutputLevel.scale * (playerState.loudnessEnabled
        ? computeNormalizedVolume(playerState.volume, trackGain)
        : Math.max(0, Math.min(1, playerState.volume)));
    }
  }

  function updateMediaPositionState(): void {
    if (!session?.setPositionState) return;
    const target = activeLoadedTarget ?? audioTarget.value;
    const segIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;
    const seg = getTargetSegment(target, segIndex);
    const startSec = seg ? seg.startSec : 0;
    const duration = getTotalTargetDuration(target, segIndex, audioEl.duration);
    const rawPos = audioEl.currentTime;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(rawPos)) {
      return;
    }
    const segOffset = getSegmentTrackOffset(target, segIndex);
    const position = Math.max(0, Math.min(duration, segOffset + Math.max(0, rawPos - startSec)));
    try {
      session.setPositionState({
        duration,
        playbackRate: audioEl.playbackRate || 1,
        position,
      });
    } catch {
      // Some media sessions reject position changes during a seek.
    }
  }

  let proxyRetry: string | null = null;
  /** The NetEase stream loading has an AS CDN copy: it moves on to that, not to the main site's proxy. */
  let copyNext = false;
  let directTimer: ReturnType<typeof setTimeout> | undefined;
  let directReceiving = false;

  function stopDirectTimer(): void {
    clearTimeout(directTimer);
    directTimer = undefined;
  }

  /** The main site's proxy is paced and starts the file over, so a direct load that still receives data keeps going,
   *  up to DIRECT_LIMIT_MS. */
  function watchDirectLoad(waitedMs = 0): void {
    if (!(proxyRetry || copyNext) || directTimer !== undefined || !playerState.isPlaying) return;
    directReceiving = false;
    directTimer = setTimeout(() => {
      directTimer = undefined;
      if (!playerState.isPlaying || audioEl.readyState >= 3) return;
      const waited = waitedMs + DIRECT_STALL_MS;
      if (directReceiving && waited < DIRECT_LIMIT_MS) watchDirectLoad(waited);
      else if (copyNext) handleAudioError();
      else retryViaProxy();
    }, DIRECT_STALL_MS);
  }

  function retryViaProxy(): boolean {
    if (!proxyRetry || !isCurrentLoadedMedia()) return false;
    const url = proxyRetry;
    activeLoadedTarget = audioTarget.value;
    proxyRetry = null;
    stopDirectTimer();
    // A rejected play() from the old URL can arrive after the media error.
    loadedGeneration = ++loadGeneration;
    pendingSeekSec ??= fmClock.currentTimeSec;
    pendingSeekGeneration = loadedGeneration;
    segmentStartCorrected = false;
    fmClock.bufferedSec = 0;
    setPlayerState({ isLoading: playerState.isPlaying });
    isSwitchingSource = true;
    try {
      audioEl.src = url;
      audioEl.load();
    } finally {
      isSwitchingSource = false;
    }
    if (playerState.isPlaying) startPlayback(loadedGeneration);
    return true;
  }

  function resetAudioElement(): void {
    stopDirectTimer();
    proxyRetry = null;
    copyNext = false;
    loadedGeneration = -1;
    loadedSourceKey = null;
    loadedMediaKey = null;
    activeLoadedTarget = null;
    activeLoadedSegmentIndex = 0;
    endedHandledKey = null;
    segmentStartCorrected = false;
    pendingSeekSec = null;
    pendingSeekGeneration = -1;
    fmClock.bufferedSec = 0;
    isSwitchingSource = true;
    if (!audioEl.paused) suppressNextPause = true;
    try {
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load();
    } finally {
      isSwitchingSource = false;
    }
  }

  function handleSourceFailure(
    track: PerformanceDTO,
    failedTargetKey: string,
    errorMessage: string,
  ): void {
    const nextFailed = new Set(playerState.failedAudioTargets);
    nextFailed.add(failedTargetKey);
    const fallbackTarget = resolveCurrentAudioTarget(track, nextFailed);
    resetAudioElement();
    pendingSegmentSeek = null;
    markAudioTargetFailed(failedTargetKey);
    if (fallbackTarget) return;
    setPlayerState({
      isLoading: false,
      isPlaying: false,
      error: errorMessage,
    });
  }

  function startPlayback(gen: number): void {
    if (
      !audioEl.getAttribute("src") ||
      gen !== loadGeneration ||
      loadedGeneration !== gen
    ) {
      return;
    }
    void loudnessEngine.attach(audioEl);
    applyAudioVolume();

    watchDirectLoad();
    const playPromise = audioEl.play();
    if (!playPromise) return;
    void playPromise.catch((err: unknown) => {
      if (gen !== loadGeneration || loadedGeneration !== gen) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setPlayerState({ isPlaying: false, isLoading: false });
        return;
      }
      if (retryViaProxy()) return;
      const track = currentTrack.value;
      const failedTarget = activeLoadedTarget ?? audioTarget.value;
      const failedSegIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;
      if (track && failedTarget) {
        handleSourceFailure(
          track,
          getTargetFailureKey(failedTarget, failedSegIndex),
          "无法播放当前音频，请点击重试或切换下一首",
        );
        return;
      }
      setPlayerState({
        isPlaying: false,
        isLoading: false,
        error: "无法播放当前音频，请点击重试或切换下一首",
      });
    });
  }

  async function handleResumeAudioOutput(): Promise<void> {
    setAudioResumeFailed(false);
    const resumed = await loudnessEngine.resume();
    if (lifetime.signal.aborted) return;
    if (resumed) {
      setAudioOutputSuspended(false);
      setAudioResumeFailed(false);
      if (playerState.isPlaying && audioEl.paused && isCurrentLoadedMedia()) {
        startPlayback(loadGeneration);
      }
      return;
    }
    setAudioResumeFailed(true);
  }

  watch(() => currentTrack.value?.id ?? null, () => {
    pendingSeekSec = null;
    pendingSeekGeneration = -1;
    pendingSegmentSeek = null;
    endedHandledKey = null;
    segmentStartCorrected = false;
    segmentCursor.value = { targetIdentity: "", index: 0 };
    clearFailedAudioTargets();
    loudnessEngine.resetTrack();
    listenTally.reset();
  }, { immediate: true });

  // Resolve lyrics for the current track and the next item in list mode.
  watch([currentTrack, () => playerState.queue[playerState.currentIndex + 1], () => playerState.playMode,
    () => settings.sourcePreference, resolveFmApiBase], () => {
    if (!resolveFmApiBase() || settings.sourcePreference !== "lyrics") return;
    const track = currentTrack.value;
    if (!track) return;
    ensureLyricsSourceDecision(track, availableSources.value, lifetime.signal);
    const upcoming = playerState.queue[playerState.currentIndex + 1];
    if (upcoming && playerState.playMode === "list") {
      ensureLyricsSourceDecision(upcoming, getAvailableAudioSources(upcoming), lifetime.signal);
    }
  }, { immediate: true });

  watch(() => [playerState.volume, playerState.muted, playerState.gainDb, playerState.loudnessEnabled,
    playerState.activeAudioSource, fmOutputLevel.scale], applyAudioVolume, { immediate: true });

  watch(resolveFmApiBase, () => {
    if (loadedSourceKey !== null) resetAudioElement();
  });

  // Use explicit dependencies so clock and telemetry updates never reload a stream.
  watch([currentTrack, audioTarget, activeSegmentIndex, () => playerState.isPlaying, retryNonce, resolveFmApiBase],
    (_, __, onCleanup) => syncSource(onCleanup), { immediate: true });

  function syncSource(onCleanup: (fn: () => void) => void): void {
    const track = currentTrack.value;
    const target = audioTarget.value;
    const segIndex = activeSegmentIndex.value;
    const shouldPlay = playerState.isPlaying;
    const nonce = retryNonce.value;

    if (!track || !resolveFmApiBase()) {
      loadGeneration += 1;
      resetAudioElement();
      pendingSegmentSeek = null;
      setPlayerState({ activeAudioSource: null, isLoading: false, isPlaying: false });
      return;
    }

    if (!target) {
      if (shouldPlay && hasPlayableSource.value && failedTargets.value.size > 0) {
        clearFailedAudioTargets();
        return;
      }
      loadGeneration += 1;
      resetAudioElement();
      pendingSegmentSeek = null;
      if (hasPlayableSource.value) {
        setPlayerState({
          isLoading: false,
          isPlaying: false,
        });
      } else {
        setPlayerState({
          isLoading: false,
          isPlaying: false,
          activeAudioSource: null,
          currentTimeSec: 0,
          durationSec: track.durationMs > 0 ? track.durationMs / 1000 : 0,
          gainDb: 0,
          bitrate: null,
          error: null,
        });
      }
      return;
    }

    const targetIdentity = buildTargetIdentity(track.id, target, nonce);
    const sourceKey = buildSourceKey(track.id, target, segIndex, nonce);
    const mediaKey = buildMediaKey(track.id, target, segIndex, nonce);

    if (loadedSourceKey === sourceKey && loadedGeneration === loadGeneration) {
      if (shouldPlay && audioEl.paused) {
        endedHandledKey = null;
        startPlayback(loadGeneration);
      } else if (!shouldPlay) {
        if (!audioEl.paused) audioEl.pause();
        setPlayerState({ isLoading: false });
      }
      return;
    }

    // Reuse the media element for consecutive ranges on the same replay page.
    if (
      target.kind === "bilibili" &&
      loadedMediaKey === mediaKey &&
      loadedGeneration === loadGeneration
    ) {
      const seg = getTargetSegment(target, segIndex);
      if (seg) {
        const segOffset = getSegmentTrackOffset(target, segIndex);
        let localSec = Math.max(0, fmClock.currentTimeSec - segOffset);
        if (
          pendingSegmentSeek &&
          pendingSegmentSeek.targetIdentity === targetIdentity &&
          pendingSegmentSeek.segmentIndex === segIndex
        ) {
          localSec = pendingSegmentSeek.localSec;
          pendingSegmentSeek = null;
        }
        const rawDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
        const segDur = getBiliSegmentDuration(seg, rawDur);
        const clampedLocal = Math.max(0, segDur > 0 ? Math.min(localSec, Math.max(0, segDur - 0.1)) : localSec);
        const absTarget = seg.startSec + clampedLocal;
        const maxAbs = rawDur > 0 ? Math.min(absTarget, rawDur) : absTarget;

        activeLoadedTarget = target;
        activeLoadedSegmentIndex = segIndex;
        loadedSourceKey = sourceKey;
        endedHandledKey = null;
        pendingSeekSec = null;
        pendingSeekGeneration = -1;

        const totalDur = getTotalTargetDuration(target, segIndex, rawDur);
        const nextTrackTime = segOffset + clampedLocal;
        setPlayerState({
          currentTimeSec: nextTrackTime,
          ...(totalDur > 0 ? { durationSec: totalDur } : {}),
        });

        if (audioEl.readyState >= 1) {
          try {
            audioEl.currentTime = Math.max(0, maxAbs);
            segmentStartCorrected = true;
          } catch {
            segmentStartCorrected = false;
            pendingSeekSec = clampedLocal;
            pendingSeekGeneration = loadGeneration;
          }
        } else {
          segmentStartCorrected = false;
          pendingSeekSec = clampedLocal;
          pendingSeekGeneration = loadGeneration;
        }
        updateMediaPositionState();

        if (shouldPlay && audioEl.paused) {
          startPlayback(loadGeneration);
        } else if (!shouldPlay) {
          if (!audioEl.paused) audioEl.pause();
          setPlayerState({ isLoading: false });
        }
        return;
      }
    }

    // Restored and paused queues do not fetch audio until playback starts.
    if (!shouldPlay) {
      loadGeneration += 1;
      if (loadedSourceKey !== null || loadedGeneration >= 0) resetAudioElement();
      setPlayerState({
        isLoading: false,
        activeAudioSource: target.kind,
      });
      return;
    }

    void loudnessEngine.attach(audioEl);

    const useLyricsPreference = target.targetKey !== "cdn" && playerState.preferredAudioSource === "auto" &&
      !playerState.preferredAudioTargetKey && playerState.playFrom === "auto";
    if (useLyricsPreference && settings.sourcePreference === "lyrics") {
      ensureLyricsSourceDecision(track, availableSources.value, lifetime.signal);
    }
    if (useLyricsPreference && isSourceDecisionPending(track.id)) {
      loadGeneration += 1;
      if (loadedSourceKey !== null || loadedGeneration >= 0) resetAudioElement();
      setPlayerState({ isLoading: true, error: null });
      return;
    }

    const gen = ++loadGeneration;
    fmClock.bufferedSec = 0;
    const controller = new AbortController();
    onCleanup(() => controller.abort());

    let initialLocalSeek: number | null = null;
    if (
      pendingSegmentSeek &&
      pendingSegmentSeek.targetIdentity === targetIdentity &&
      pendingSegmentSeek.segmentIndex === segIndex
    ) {
      initialLocalSeek = pendingSegmentSeek.localSec;
      pendingSegmentSeek = null;
    }

    stopDirectTimer();
    proxyRetry = null;
    copyNext = false;
    // Ignore events from the old media until the new stream is ready.
    loadedGeneration = -1;
    loadedSourceKey = null;
    loadedMediaKey = null;
    const sameRecording = activeLoadedTarget?.kind === "bilibili" &&
      activeLoadedTarget.targetKey === target.targetKey && activeLoadedSegmentIndex !== segIndex;
    activeLoadedTarget = null;
    activeLoadedSegmentIndex = segIndex;
    endedHandledKey = null;
    segmentStartCorrected = false;
    pendingSeekSec = initialLocalSeek;
    pendingSeekGeneration = initialLocalSeek !== null ? gen : -1;

    if (!audioEl.paused) {
      isSwitchingSource = true;
      suppressNextPause = true;
      audioEl.pause();
      isSwitchingSource = false;
    }
    if (!sameRecording) loudnessEngine.resetTrack();

    setPlayerState({
      isLoading: true,
      activeAudioSource: target.kind,
      error: null,
      gainDb: 0,
      bitrate: null,
    });

    const cdn = target.targetKey === "cdn" ? audioCdnFor(track, target) : undefined;
    // The routing table matches the complete URI. An explicit origin request skips CDN redirects.
    const originUrl = (url: string) => track.audioCdn ? url + (url.includes("?") ? "&" : "?") + "origin=1" : url;
    const loadMedia = (url: string, mediaTarget: AudioPlaybackTarget) => {
      activeLoadedTarget = mediaTarget;
      activeLoadedSegmentIndex = segIndex;
      // 独立切片不复用原录播的媒体缓存。
      loadedMediaKey = cdn ? null : mediaKey;
      loadedSourceKey = sourceKey;
      loadedGeneration = gen;
      endedHandledKey = null;
      segmentStartCorrected = false;
      suppressNextPause = false;
      isSwitchingSource = true;
      try {
        audioEl.src = url;
        audioEl.load();
      } finally {
        isSwitchingSource = false;
      }
      if (playerState.isPlaying) startPlayback(gen);
      else setPlayerState({ isLoading: false });
    };

    if (cdn) {
      if (target.kind !== "cdn") {
        proxyRetry = originUrl(target.kind === "bilibili"
          ? biliAudioProxyUrl(target.bvid, target.page)
          : neteaseAudioProxyUrl(target.songId));
      }
      setPlayerState({ bitrate: cdn.bitrate });
      loadMedia("https://dl.len5010.top/fm/audio/" + cdn.file, cdnMediaTarget(target));
    } else if (target.kind === "bilibili") {
      const seg = getTargetSegment(target, segIndex);
      const bvid = seg?.bvid ?? target.bvid;
      const page = seg?.page ?? target.page;
      const failKey = getTargetFailureKey(target, segIndex);

      void fetchBiliAudioStream(bvid, page, { signal: controller.signal })
        .then((stream) => {
          if (controller.signal.aborted || gen !== loadGeneration) return;

          const bitrate =
            Number.isFinite(stream.bandwidth) && stream.bandwidth > 0 ? stream.bandwidth : null;
          const totalDur = getTotalTargetDuration(target, segIndex, stream.durationSec);

          setPlayerState({
            gainDb: 0,
            bitrate,
            activeAudioSource: "bilibili",
            ...(totalDur > 0 ? { durationSec: totalDur } : {}),
          });
          applyAudioVolume();

          loadMedia(originUrl(biliAudioProxyUrl(bvid, page)), target);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || gen !== loadGeneration) return;
          if (err instanceof DOMException && err.name === "AbortError") return;
          const message = err instanceof Error && err.message ? err.message : "音频流加载失败";
          handleSourceFailure(track, failKey, `B 站音频加载失败（${message}）`);
        });
    } else {
      void fetchNetEaseStream(target.songId, { signal: controller.signal })
        .then((stream) => {
          if (controller.signal.aborted || gen !== loadGeneration) return;

          setPlayerState({
            gainDb: Number.isFinite(stream.gain) ? stream.gain : 0,
            bitrate: Number.isFinite(stream.br) ? stream.br : null,
            activeAudioSource: target.kind,
          });
          applyAudioVolume();

          const direct = neteaseCdnUrl(stream.url);
          const hasCopy = !!audioCdnFor(track, target) && !playerState.failedAudioTargets.includes("cdn");
          if (!direct && hasCopy) {
            handleSourceFailure(track, target.targetKey, "音频加载失败，请重试或切换下一首");
            return;
          }
          const proxy = originUrl(neteaseAudioProxyUrl(target.songId));
          copyNext = hasCopy;
          proxyRetry = direct && !hasCopy ? proxy : null;
          loadMedia(direct ?? proxy, target);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || gen !== loadGeneration) return;
          if (err instanceof DOMException && err.name === "AbortError") return;
          const message = err instanceof Error && err.message ? err.message : "音频流加载失败";
          handleSourceFailure(track, target.targetKey, `音频加载失败（${message}）`);
        });
    }

  }

  watch(() => playerState.isPlaying, (playing) => {
    if (!playing) {
      stopDirectTimer();
      persistPlayerState();
    }
  }, { immediate: true });

  watch([currentTrack, resolveFmApiBase], () => {
    if (!session) return;
    const track = currentTrack.value;
    if (!track || !resolveFmApiBase()) {
      session.metadata = null;
      return;
    }
    if (typeof MediaMetadata !== "undefined") {
      const cover = optimizeCoverUrl(fmCoverUrl(track), "cover-md");
      session.metadata = new MediaMetadata({
        title: track.title,
        artist: formatPerformanceMembers(track),
        album: track.date ? `A-SOUL FM · ${track.date}` : "A-SOUL FM",
        artwork: cover ? [{ src: cover, sizes: "400x400" }] : [],
      });
    }
  }, { immediate: true });

  watch(() => !currentTrack.value || !resolveFmApiBase() ? "none" : playerState.isPlaying ? "playing" : "paused", (state) => {
    if (session) session.playbackState = state;
  }, { immediate: true });

  watch(resolveFmApiBase, (base) => {
    if (base) void refreshStoredSnapshots(lifetime.signal);
  }, { immediate: true });
  const timer = setInterval(() => {
    if (playerState.isPlaying) persistPlayerState();
  }, 5_000);
  if (typeof window !== "undefined") window.addEventListener("pagehide", persistPlayerState);

  registerEngineActions({ retry: handleRetry, resumeOutput: handleResumeAudioOutput });

  const unsubscribeTelemetry = loudnessEngine.subscribeTelemetry((telemetry) => {
    setAudioOutputSuspended(telemetry.contextSuspended);
    if (!telemetry.contextSuspended) {
      setAudioResumeFailed(false);
    }
    setPlayerState({
      liveLoudnessGainDb: telemetry.appliedGainDb,
      measuredLoudnessDb: telemetry.measuredDb,
    });
  });

  watch(seekRequest, (request) => {
    if (!request) return;
    const detail = request.seconds;
    const track = currentTrack.value;
    const target = isCurrentLoadedMedia() ? activeLoadedTarget : audioTarget.value;
    const loadedSegIdx = isCurrentLoadedMedia() ? activeLoadedSegmentIndex : activeSegmentIndex.value;
    const rawDur =
      isCurrentLoadedMedia() && Number.isFinite(audioEl.duration) && audioEl.duration > 0
        ? audioEl.duration
        : 0;
    const totalDur = getTotalTargetDuration(target, loadedSegIdx, rawDur) || effectiveDuration.value;
    const clampedTrackRel = Math.max(0, totalDur > 0 ? Math.min(detail, totalDur) : detail);

    if (track && target && target.kind === "bilibili" && target.segments.length > 1) {
      const located = locateTrackTimeInTarget(target, clampedTrackRel, loadedSegIdx, rawDur);
      // A paused seek can select a new part before it loads. A second seek into that part
      // must replace its pending offset too, otherwise resuming plays from the first one.
      if (located.segmentIndex !== loadedSegIdx || pendingSegmentSeek?.segmentIndex === located.segmentIndex) {
        const targetIdentity = buildTargetIdentity(track.id, target, retryNonce.value);
        pendingSegmentSeek = {
          targetIdentity,
          segmentIndex: located.segmentIndex,
          localSec: located.localOffsetSec,
        };
        segmentCursor.value = { targetIdentity, index: located.segmentIndex };
        return;
      }
      const seg = getTargetSegment(target, located.segmentIndex);
      const startSec = seg ? seg.startSec : 0;
      const absTarget = startSec + located.localOffsetSec;
      const maxAbs = rawDur > 0 ? Math.min(absTarget, rawDur) : absTarget;
      const endSec = getBiliSegmentEnd(seg, rawDur);

      if (isCurrentLoadedMedia() && audioEl.readyState >= 1) {
        if (!atSegmentEnd(maxAbs, endSec)) {
          endedHandledKey = null;
        }
        try {
          audioEl.currentTime = Math.max(0, maxAbs);
          pendingSeekSec = null;
          pendingSeekGeneration = -1;
          updateMediaPositionState();
        } catch {
          pendingSeekSec = located.localOffsetSec;
          pendingSeekGeneration = loadGeneration;
        }
      } else {
        pendingSeekSec = located.localOffsetSec;
        pendingSeekGeneration = loadGeneration;
      }
      return;
    }

    const seg = getTargetSegment(target, 0);
    const startSec = seg ? seg.startSec : 0;
    const absTarget = startSec + clampedTrackRel;
    const maxAbs = rawDur > 0 ? Math.min(absTarget, rawDur) : absTarget;
    const endSec = getBiliSegmentEnd(seg, rawDur);

    if (isCurrentLoadedMedia() && audioEl.readyState >= 1) {
      if (!atSegmentEnd(maxAbs, endSec)) {
        endedHandledKey = null;
      }
      try {
        audioEl.currentTime = Math.max(0, maxAbs);
        pendingSeekSec = null;
        pendingSeekGeneration = -1;
        updateMediaPositionState();
      } catch {
        pendingSeekSec = clampedTrackRel;
        pendingSeekGeneration = loadGeneration;
      }
    } else {
      pendingSeekSec = clampedTrackRel;
      pendingSeekGeneration = loadGeneration;
    }
  }, { flush: "sync" });

  const mediaSessionActions: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
    [
      "play",
      () => {
        if (getCurrentTrack() && hasPlayableSource.value) {
          setPlayerState({ isPlaying: true, error: null });
        }
      },
    ],
    ["pause", () => pause()],
    ["previoustrack", () => { if (!fmEndHold.on) prevTrack(); }],
    ["nexttrack", () => { if (!fmEndHold.on) nextTrack(); }],
    [
      "seekto",
      (details) => {
        if (!fmEndHold.on && typeof details.seekTime === "number" && Number.isFinite(details.seekTime)) {
          seekTo(details.seekTime);
        }
      },
    ],
  ];
  if (session?.setActionHandler) {
    for (const [action, handler] of mediaSessionActions) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Supported actions vary by platform.
      }
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!getCurrentTrack()) return;
    if (event.defaultPrevented || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableElement(event.target)) return;
    if (isBlockedByExternalModal()) return;

    if (!fmEndHold.on && event.shiftKey && event.key === "ArrowLeft") {
      event.preventDefault();
      prevTrack();
      return;
    }
    if (!fmEndHold.on && event.shiftKey && event.key === "ArrowRight") {
      event.preventDefault();
      nextTrack();
      return;
    }
    if (event.shiftKey || event.repeat) return;

    if (event.code === "Space" || event.key === " ") {
      if (isSpaceInteractiveElement(event.target)) return;
      event.preventDefault();
      togglePlay();
      return;
    }
    if (event.key === "m" || event.key === "M") {
      event.preventDefault();
      toggleMute();
      return;
    }
    if (event.key === "l" || event.key === "L") {
      if (document.querySelector('[data-fm-player-panel]:not([data-fm-player-panel="now"]), .fm-menu')) return;
      event.preventDefault();
      toggleNowPlaying();
    }
  };
  if (typeof window !== "undefined") window.addEventListener("keydown", onKeyDown);

  function listenPosition(): number {
    const target = activeLoadedTarget ?? audioTarget.value;
    const segIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;
    const seg = getTargetSegment(target, segIndex);
    const startSec = seg ? seg.startSec : 0;
    const rawDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
    const endSec = getBiliSegmentEnd(seg, rawDur);
    return getSegmentTrackOffset(target, segIndex) + segmentPlayedSec(audioEl.currentTime, startSec, endSec);
  }

  function currentListen(): { key: string; trackId: string } {
    const track = currentTrack.value;
    assert(track, "已加载的音频没有对应曲目");
    recentPlays.syncAccount();
    return { key: `${recentPlays.accountEpoch.value}:${track.id}`, trackId: track.id };
  }

  function trackListen(timeSec: number): void {
    if (audioEl.paused) return;
    const { key, trackId } = currentListen();
    if (listenTally.progress(key, timeSec)) recordListen(trackId);
  }

  function recordListen(performanceId: string): void {
    recentPlays.record(performanceId).catch((error: unknown) => console.warn("记录最近播放失败", error));
  }

  function handleRetry(): void {
    loadGeneration += 1;
    resetAudioElement();
    pendingSegmentSeek = null;
    clearFailedAudioTargets();
    segmentCursor.value = { targetIdentity: "", index: 0 };
    setPlayerState({ error: null, isPlaying: true });
    retryNonce.value++;
  }

  function handleLoadedMetadata(): void {
    if (!isCurrentLoadedMedia()) return;
    const track = currentTrack.value;
    const target = activeLoadedTarget ?? audioTarget.value;
    const segIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;
    const seg = getTargetSegment(target, segIndex);
    const startSec = seg ? seg.startSec : 0;
    const rawDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
    const totalDur = getTotalTargetDuration(target, segIndex, rawDur);
    if (totalDur > 0) {
      setPlayerState({ durationSec: totalDur });
    }

    const validPendingSeek =
      pendingSeekSec !== null && pendingSeekGeneration === loadGeneration ? pendingSeekSec : null;
    pendingSeekSec = null;
    pendingSeekGeneration = -1;

    if (
      validPendingSeek === null &&
      track &&
      target &&
      target.kind === "bilibili" &&
      target.segments.length > 1 &&
      fmClock.currentTimeSec > 0
    ) {
      const located = locateTrackTimeInTarget(target, fmClock.currentTimeSec, segIndex, rawDur);
      if (located.segmentIndex !== segIndex) {
        const targetIdentity = buildTargetIdentity(track.id, target, retryNonce.value);
        pendingSegmentSeek = {
          targetIdentity,
          segmentIndex: located.segmentIndex,
          localSec: located.localOffsetSec,
        };
        segmentCursor.value = { targetIdentity, index: located.segmentIndex };
        return;
      }
    }

    const segOffset = getSegmentTrackOffset(target, segIndex);
    const segDur = target?.kind === "bilibili" ? getBiliSegmentDuration(seg, rawDur) : totalDur;
    const localFromTrack =
      fmClock.currentTimeSec > segOffset ? fmClock.currentTimeSec - segOffset : null;
    const relativeSeek = validPendingSeek ?? localFromTrack;

    const clampedRel =
      relativeSeek !== null
        ? Math.max(0, segDur > 0 ? Math.min(relativeSeek, Math.max(0, segDur - 0.1)) : relativeSeek)
        : 0;
    const absoluteTarget = startSec + clampedRel;

    if (absoluteTarget > 0 && (relativeSeek !== null || startSec > 0)) {
      const maxAbs = rawDur > 0 ? Math.min(absoluteTarget, rawDur) : absoluteTarget;
      try {
        audioEl.currentTime = Math.max(0, maxAbs);
        segmentStartCorrected = true;
      } catch {
        // Correct the start position on a later time update.
      }
    }
    updateMediaPositionState();
  }

  function handleDurationChange(): void {
    if (!isCurrentLoadedMedia()) return;
    const target = activeLoadedTarget ?? audioTarget.value;
    const segIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;
    const totalDur = getTotalTargetDuration(target, segIndex, audioEl.duration);
    if (totalDur > 0) {
      setPlayerState({ durationSec: totalDur });
      updateMediaPositionState();
    }
  }

  function handleTimeUpdate(): void {
    if (isSeeking.value || !isCurrentLoadedMedia()) return;
    if (!Number.isFinite(audioEl.currentTime)) return;
    handleProgress();

    const target = activeLoadedTarget ?? audioTarget.value;
    const segIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;
    const seg = getTargetSegment(target, segIndex);
    const startSec = seg ? seg.startSec : 0;
    const rawDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;

    if (
      startSec > 0 &&
      !segmentStartCorrected &&
      audioEl.currentTime < startSec - 0.5 &&
      !audioEl.seeking &&
      audioEl.readyState >= 1 &&
      (rawDur <= 0 || startSec < rawDur)
    ) {
      segmentStartCorrected = true;
      try {
        audioEl.currentTime = startSec;
      } catch {
        // Wait for the next media event.
      }
      return;
    }

    const segOffset = getSegmentTrackOffset(target, segIndex);
    const endSec = getBiliSegmentEnd(seg, rawDur);
    const relTime = segOffset + segmentPlayedSec(audioEl.currentTime, startSec, endSec);
    if (atSegmentEnd(audioEl.currentTime, endSec)) {
      trackListen(relTime);
      fmClock.currentTimeSec = relTime;
      updateMediaPositionState();
      if (playerState.isPlaying && !audioEl.paused && endedHandledKey !== loadedSourceKey) {
        handleEnded();
      }
      return;
    }

    if (endedHandledKey === loadedSourceKey) {
      endedHandledKey = null;
    }
    trackListen(relTime);
    fmClock.currentTimeSec = relTime;
  }

  function handleEnded(): void {
    if (!isCurrentLoadedMedia()) return;
    const currentKey = loadedSourceKey;
    if (!currentKey || endedHandledKey === currentKey) return;
    endedHandledKey = currentKey;

    const track = currentTrack.value;
    const target = activeLoadedTarget ?? audioTarget.value;
    const segIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;

    if (track && target && target.kind === "bilibili" && segIndex + 1 < target.segments.length) {
      const nextIndex = segIndex + 1;
      const nextOffsetSec = getSegmentTrackOffset(target, nextIndex);
      const targetIdentity = buildTargetIdentity(track.id, target, retryNonce.value);
      pendingSegmentSeek = null;
      setPlayerState({ currentTimeSec: nextOffsetSec });
      segmentCursor.value = { targetIdentity, index: nextIndex };
      return;
    }

    if (track) {
      const { key, trackId } = currentListen();
      if (listenTally.finish(key, listenPosition(), effectiveDuration.value)) recordListen(trackId);
    }

    if (fmEndHold.on) {
      fmEndHold.ended = true;
      setPlayerState({ isPlaying: false });
      return;
    }

    const gen = loadGeneration;
    if (
      playerState.playMode === "list" &&
      settings.queueEnd === "stop" &&
      !catalogHasMore() && playerState.currentIndex >= playerState.queue.length - 1
    ) {
      if (track && target && target.kind === "bilibili" && segIndex > 0) {
        const targetIdentity = buildTargetIdentity(track.id, target, retryNonce.value);
        pendingSegmentSeek = null;
        setPlayerState({ currentTimeSec: 0, isPlaying: false });
        segmentCursor.value = { targetIdentity, index: 0 };
        return;
      }
      const seg = getTargetSegment(target, 0);
      try {
        audioEl.currentTime = seg ? seg.startSec : 0;
      } catch {
        pendingSeekSec = 0;
        pendingSeekGeneration = gen;
      }
      setPlayerState({ currentTimeSec: 0, isPlaying: false });
      return;
    }
    if (playerState.playMode === "repeat-one" || (!catalogHasMore(true) && playerState.queue.length <= 1)) {
      if (track && target && target.kind === "bilibili" && segIndex > 0) {
        const targetIdentity = buildTargetIdentity(track.id, target, retryNonce.value);
        pendingSegmentSeek = null;
        setPlayerState({ currentTimeSec: 0 });
        segmentCursor.value = { targetIdentity, index: 0 };
        return;
      }
      const seg = getTargetSegment(target, 0);
      const startSec = seg ? seg.startSec : 0;
      try {
        audioEl.currentTime = startSec;
      } catch {
        pendingSeekSec = 0;
        pendingSeekGeneration = gen;
      }
      setPlayerState({ currentTimeSec: 0 });
      startPlayback(gen);
      return;
    }
    const waiting = moveOn();
    if (!waiting) return;
    // The catalog's next songs are still on their way. This one is over: it does not play on past its end meanwhile.
    stopDirectTimer();
    if (!audioEl.paused) {
      suppressNextPause = true;
      audioEl.pause();
    }
    setPlayerState({ isLoading: true });
    void waiting.then((moved) => {
      if (!moved && gen === loadGeneration) setPlayerState({ isPlaying: false, isLoading: false });
    });
  }

  function handleAudioError(): void {
    if (!isCurrentLoadedMedia() || !audioEl.getAttribute("src")) return;
    const track = currentTrack.value;
    const failedTarget = activeLoadedTarget ?? audioTarget.value;
    if (retryViaProxy()) return;
    const failedSegIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;
    if (track && failedTarget) {
      handleSourceFailure(
        track,
        getTargetFailureKey(failedTarget, failedSegIndex),
        failedTarget.kind === "bilibili"
          ? "B 站音频加载失败，请重试或打开 B 站视频"
          : "音频加载失败，请重试或切换下一首",
      );
      return;
    }
    resetAudioElement();
    setPlayerState({
      isLoading: false,
      isPlaying: false,
      error: "音频加载失败，请重试或切换下一首",
    });
  }

  // Expose the end of the buffered range containing the playhead in track seconds.
  function handleProgress(): void {
    if (!isCurrentLoadedMedia()) return;
    directReceiving = true;
    const ranges = audioEl.buffered;
    const seg = getTargetSegment(activeLoadedTarget, activeLoadedSegmentIndex);
    const start = seg?.startSec ?? 0;
    const end = getBiliSegmentEnd(seg, audioEl.duration);
    const position = Math.max(start, audioEl.currentTime);
    let buffered = 0;
    for (let i = 0; i < ranges?.length; i++) {
      if (ranges.start(i) <= position && position <= ranges.end(i)) {
        buffered = getSegmentTrackOffset(activeLoadedTarget, activeLoadedSegmentIndex)
          + Math.max(0, Math.min(ranges.end(i), end ?? Infinity) - start);
        break;
      }
    }
    fmClock.bufferedSec = buffered;
  }

  const events: Record<string, () => void> = {
    loadedmetadata: handleLoadedMetadata,
    durationchange: handleDurationChange,
    timeupdate: handleTimeUpdate,
    progress: handleProgress,
    waiting() {
      if (!isCurrentLoadedMedia()) return;
      watchDirectLoad();
      setPlayerState({ isLoading: true });
    },
    canplay() {
      if (!isCurrentLoadedMedia()) return;
      stopDirectTimer();
      handleProgress();
      setPlayerState({ isLoading: false });
    },
    playing() {
      if (!isCurrentLoadedMedia()) return;
      stopDirectTimer();
      suppressNextPause = false;
      const target = activeLoadedTarget ?? audioTarget.value;
      const segIndex = activeLoadedTarget ? activeLoadedSegmentIndex : activeSegmentIndex.value;
      const seg = getTargetSegment(target, segIndex);
      const rawDur =
        Number.isFinite(audioEl.duration) && audioEl.duration > 0
          ? audioEl.duration
          : 0;
      const endSec = getBiliSegmentEnd(seg, rawDur);
      if (!atSegmentEnd(audioEl.currentTime, endSec)) {
        endedHandledKey = null;
      }
      const track = currentTrack.value;
      if (track) rememberPlayedTrack(track.id);
      trackListen(listenPosition());
      // The OS advances its own clock between playback events, including after a stall.
      updateMediaPositionState();
      setPlayerState({ isLoading: false, isPlaying: true, error: null });
    },
    play() {
      if (!isCurrentLoadedMedia()) return;
      if (!playerState.isPlaying) {
        setPlayerState({ isPlaying: true });
      }
    },
    seeked() {
      if (isCurrentLoadedMedia()) trackListen(listenPosition());
      handleProgress();
    },
    pause() {
      if (!isCurrentLoadedMedia()) {
        listenTally.jump();
        return;
      }
      const { key, trackId } = currentListen();
      if (listenTally.pause(key, listenPosition())) recordListen(trackId);
      if (suppressNextPause) {
        suppressNextPause = false;
        return;
      }
      updateMediaPositionState();
      if (!audioEl.ended && playerState.isPlaying) {
        setPlayerState({ isPlaying: false });
      }
    },
    loadstart: () => listenTally.jump(),
    seeking: () => listenTally.jump(),
    ended: handleEnded,
    error: handleAudioError,
  };
  for (const [name, handler] of Object.entries(events)) audioEl.addEventListener(name, handler);

  onScopeDispose(() => {
    lifetime.abort();
    clearInterval(timer);
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", persistPlayerState);
      window.removeEventListener("keydown", onKeyDown);
    }
    for (const [name, handler] of Object.entries(events)) audioEl.removeEventListener(name, handler);
    registerEngineActions(null);
    unsubscribeTelemetry();
    loudnessEngine.dispose();
    loadGeneration++;
    persistPlayerState();
    resetAudioElement();
    audioEl.remove?.();
    setPlayerState({ isPlaying: false, isLoading: false, liveLoudnessGainDb: 0, measuredLoudnessDb: null });
    setAudioOutputSuspended(false);
    setAudioResumeFailed(false);
    setActiveSegmentIndex(0);
    cancelSeek();
    if (session) {
      session.metadata = null;
      session.playbackState = "none";
      for (const [action] of mediaSessionActions) {
        try {
          session.setActionHandler?.(action, null);
        } catch {
          // Only registered actions need cleanup.
        }
      }
    }
  });
}
