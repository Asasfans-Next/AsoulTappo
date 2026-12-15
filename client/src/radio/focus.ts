// The radio making way for the app's other sounds, on the desk where it plays. While a pool's film or a card's video
// plays with its sound in the panel (audio/cardSound.ts asks through `hush`), the radio pauses and plays on once the
// last one is over, unless it was already paused or was played or paused by hand in between. While listening together
// (radio/listen.ts) it keeps playing under them at a seventh of its volume instead, so it stays in step with the room.
import { reactive, watch } from "vue";
import { setFmOutputScale } from "../fm/output-level";
import { getCurrentTrack, pause, playerState, togglePlay } from "../fm/player-store";

const DUCKED = 0.15;
const DUCK_LEVEL = 0.35;
const DUCK_DOWN_MS = 80;
const DUCK_HOLD_MS = 120;
const DUCK_UP_MS = 450;

export const radioFocus = reactive({
  /** Another sound has the floor. */
  hushed: false,
  /** Listening together: duck instead of pausing. */
  together: false,
  /** The panel shows the lyrics (now playing), so the desk keeps them loaded. */
  panelLyrics: false,
});

let resumeAfter = false;
let soundLevel = 1;
let ramp: ReturnType<typeof setTimeout> | undefined;
const sounds = new Map<string, ReturnType<typeof setTimeout>>();

function applyLevel(): void {
  setFmOutputScale(radioFocus.hushed && radioFocus.together ? Math.min(DUCKED, soundLevel) : soundLevel);
}

function fadeTo(target: number, ms: number): void {
  clearTimeout(ramp);
  const from = soundLevel;
  const start = performance.now();
  const step = () => {
    const left = ms - (performance.now() - start);
    soundLevel = left > 0 ? target + (from - target) * left / ms : target;
    applyLevel();
    if (left > 0) ramp = setTimeout(step, Math.min(10, left));
  };
  step();
}

/** Each sound holds the level through its tail. Only the last one to finish starts the rise. */
export function setRadioDuck(id: string, endsAt: number): void {
  const ms = endsAt - Date.now();
  const previous = sounds.get(id);
  if (!previous && (ms <= 0 || (!playerState.isPlaying && !resumeAfter))) return;
  if (!sounds.size) fadeTo(DUCK_LEVEL, DUCK_DOWN_MS);
  clearTimeout(previous);
  sounds.set(id, setTimeout(() => {
    sounds.delete(id);
    if (!sounds.size) fadeTo(1, DUCK_UP_MS);
  }, ms + DUCK_HOLD_MS));
}

function clearSounds(): void {
  clearTimeout(ramp);
  for (const timer of sounds.values()) clearTimeout(timer);
  sounds.clear();
  soundLevel = 1;
  setFmOutputScale(1);
}

/** Another sound starts (`true`) or the last one stops (`false`). */
export function setRadioHush(on: boolean): void {
  if (on === radioFocus.hushed) return;
  radioFocus.hushed = on;
  if (on) {
    if (!radioFocus.together && playerState.isPlaying) {
      pause();
      resumeAfter = true;
    }
  } else {
    if (resumeAfter && !playerState.isPlaying && getCurrentTrack()) togglePlay();
    resumeAfter = false;
  }
}

export function setPanelLyrics(open: boolean): void {
  radioFocus.panelLyrics = !!open;
}

/** The boss key hid the pet: the radio stops and does not play on by itself. */
export function radioBossHidden(): void {
  resumeAfter = false;
  if (playerState.isPlaying) pause();
}

/** Starts following the player on the desk; the returned function stops it. */
export function startRadioFocus(): () => void {
  // Played or paused by hand while hushed: that choice stands when the other sound ends.
  const stopHand = watch(() => playerState.isPlaying, (playing) => {
    if (radioFocus.hushed && playing) resumeAfter = false;
    if (!radioFocus.hushed && !playing) clearSounds();
  }, { flush: "sync" });
  const stopDuck = watch(() => radioFocus.hushed && radioFocus.together, applyLevel, { immediate: true });
  return () => {
    stopHand();
    stopDuck();
    clearSounds();
  };
}
