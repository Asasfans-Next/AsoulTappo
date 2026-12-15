import { fmAccount } from "./account";
import { fmCatalog } from "./api";
import * as favorites from "./favorites-store";
import * as lyrics from "./lyrics-state";
import * as notices from "./notify";
import * as playback from "./playback";
import * as player from "./player-store";
import * as recent from "./recent-store";
import * as preferences from "./settings-store";
import { sourceDecisions } from "./source-preference";

export * from "./asfm";
export * from "./api";
export * from "./catalog-groups";
export * from "./favorites-store";
export * from "./listen-tally";
export * from "./lyric-display";
export * from "./lyrics";
export * from "./lyrics-state";
export * from "./notify";
export * from "./playback";
export * from "./player-store";
export * from "./recent-store";
export * from "./recent-tracks";
export * from "./session-title";
export * from "./settings-store";
export * from "./songs-state";
export * from "./source-preference";
export * from "./versions";
export { fmAccount, fmAuth, fmAccountId, AuthChangedError, type FmLibraryAccess } from "./account";
export { ApiError } from "./api-core";
export type { FmFavoriteDTO, FmFavoriteOp, FmRecentDTO, FmPreferencesDTO } from "./library-api";

// Mirror these objects as one snapshot. Send fmClock separately on each clock update.
export const fmMirrorState = {
  fmCatalog, // Catalog API base and availability.
  fmAccount, // Sign-in state and opaque account identity.
  playerState: player.playerState, // Queue, playback mode, stream, volume and errors.
  playbackState: playback.playbackState, // Segment, seek preview and audio output status.
  sourceDecisions, // Source order overrides chosen from timed lyrics.
  settings: preferences.settings, // Local preferences.
  favoritesState: favorites.favoritesState, // Favorite tracks, guest count and sync status.
  recentState: recent.recentState, // Play history, recording preference and account epoch.
  lyricsState: lyrics.lyricsState, // Loaded lyrics and alternative sync source.
  fmNotices: notices.fmNotices, // Pending messages and serializable actions.
};
export const fmClock = player.fmClock; // Track position and buffered position in seconds.

// Operations accept JSON arguments in both windows.
export const fmOperations = {
  playPerformance: player.playPerformance, // Play one performance or toggle the current one.
  playQueue: player.playQueue, // Replace the queue and play from an index.
  playIndex: player.playIndex, // Select or toggle a queue item.
  addToQueue: player.addToQueue, // Append a performance once.
  playNext: player.playNext, // Move a performance directly after the current one.
  removeFromQueue: player.removeFromQueue, // Remove a performance by ID.
  clearQueue: player.clearQueue, // Stop playback and empty the queue.
  moveUpcomingTrack: player.moveUpcomingTrack, // Reorder pending tracks.
  togglePlay: player.togglePlay, // Toggle playback.
  pause: player.pause, // Pause the current track.
  nextTrack: player.nextTrack, // Advance using the active mode.
  prevTrack: player.prevTrack, // Select the previous track.
  seekTo: player.seekTo, // Seek in track seconds.
  previewSeek: playback.previewSeek, // Preview a scrub position.
  commitSeek: playback.commitSeek, // Apply the scrub position.
  cancelSeek: playback.cancelSeek, // End scrubbing without seeking.
  setVolume: player.setVolume, // Set output volume.
  toggleMute: player.toggleMute, // Toggle mute.
  toggleLoudnessEnabled: player.toggleLoudnessEnabled, // Toggle loudness normalization.
  cyclePlayMode: player.cyclePlayMode, // Step through play modes.
  setPlayMode: player.setPlayMode, // Select list, repeat-one or shuffle.
  setPreferredAudioSource: player.setPreferredAudioSource, // Prefer a source kind for this track.
  cycleAudioSource: playback.cycleAudioSource, // Select the next available source.
  choosePlaybackSource: player.choosePlaybackSource, // Select an exact playback target.
  playVersionAt: player.playVersionAt, // Play another version at a matching timestamp.
  retryPlayback: playback.retryPlayback, // Retry playback with a fresh source selection.
  resumeAudioOutput: playback.resumeAudioOutput, // Resume the audio context.
  openNowPlaying: player.openNowPlaying, // Expand now playing.
  closeNowPlaying: player.closeNowPlaying, // Collapse now playing.
  toggleNowPlaying: player.toggleNowPlaying, // Toggle now playing.
  openQueuePanel: player.openQueuePanel, // Show queue state.
  closeQueuePanel: player.closeQueuePanel, // Hide queue state.
  toggleQueuePanel: player.toggleQueuePanel, // Toggle queue visibility.
  openPerformanceVideo: player.openPerformanceVideo, // Resolve a video target and pause audio.
  openBiliModal: player.openBiliModal, // Store the selected video target.
  closeBiliModal: player.closeBiliModal, // Clear the selected video target.
  updateSettings: preferences.updateSettings, // Save a settings patch.
  resetSettings: preferences.resetSettings, // Restore defaults.
  setLyricsOpen: lyrics.setLyricsOpen, // Request lyrics while the lyrics view is open.
  seekToLine: lyrics.seekToLine, // Start playback at a lyric line.
  retryLyrics: lyrics.retryLyrics, // Invalidate and reload current lyrics.
  exportSrt: lyrics.exportSrt, // Return a subtitle filename and text.
  downloadSrt: lyrics.downloadSrt, // Download the current subtitles.
  toggleFavorite: favorites.toggleFavorite, // Add or remove a favorite.
  toggleFavoriteWithNotice: favorites.toggleFavoriteWithNotice, // Include an undo action on add.
  removeFavorite: favorites.removeFavorite, // Remove a favorite and its old IDs.
  undoFavorite: favorites.undoFavorite, // Undo an add in its original account.
  mergeLocalFavorites: favorites.mergeLocalFavorites, // Merge guest favorites into the account.
  clearLocalFavorites: favorites.clearLocalFavorites, // Clear guest storage.
  retryFavorites: favorites.retryFavorites, // Retry the active favorites source.
  refreshAccount: favorites.refreshAccount, // Refresh account favorites.
  reloadLocal: favorites.reloadLocal, // Read guest storage again.
  loadRecent: recent.loadRecent, // Reload history and the recording preference.
  ensureRecentLoaded: recent.ensureRecentLoaded, // Load history once.
  removeRecent: recent.removeRecent, // Remove one track and its aliases.
  clearRecent: recent.clearRecent, // Clear history for the given account epoch.
  setHistoryEnabled: recent.setHistoryEnabled, // Save the recording preference.
  fmNotify: notices.fmNotify, // Queue a message with an optional action.
  dismissFmNotice: notices.dismissFmNotice, // Consume the first message.
};

// Host configuration and lifecycle. Each start function returns its own stop function.
export { setFmApiBase } from "./api"; // Set the server-provided catalog URL.
export { setFmLibraryAccess } from "./account"; // Register host URL and token getters.
export { syncFmLibraryAccount } from "./library-sync"; // Refresh non-reactive token getters.
export { startFmLibrarySync } from "./library-sync"; // Follow sign-in, storage and visibility changes.
export { startFmSettingsSync } from "./settings-store"; // Observe changes in local settings.
export { startFmLyrics } from "./lyrics-state"; // Load lyrics for the active track and segment.
export { startFmEngine } from "./engine"; // Own audio, media controls and listening time.

// Engine and store updates run in the host window.
export { setPlayerState } from "./player-store"; // Apply playback and clock changes.
export { persistPlayerState } from "./player-store"; // Save the current queue and position.
export { applyQueueSnapshots } from "./player-store"; // Resolve renamed performances.
export { refreshStoredSnapshots } from "./snapshot-refresh"; // Fetch updated queue metadata.
export { markAudioTargetFailed } from "./player-store"; // Exclude a failed target.
export { clearFailedAudioTargets } from "./player-store"; // Reset target exclusions.
export { rememberPlayedTrack } from "./player-store"; // Update queue playback history.
export { setActiveSegmentIndex } from "./playback"; // Publish the replay segment.
export { setAudioOutputSuspended } from "./playback"; // Publish audio context suspension.
export { setAudioResumeFailed } from "./playback"; // Publish a failed context resume.
export { ensureLyricsSourceDecision } from "./source-preference"; // Resolve a timed lyrics preference.
export { forgetLyrics } from "./lyrics"; // Evict a cached lyrics response.
export { syncAccount } from "./recent-store"; // Update the owner of recent plays.
export { recordRecent } from "./recent-store"; // Record a completed listening interval.
