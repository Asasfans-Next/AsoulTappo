// Interface sounds. The draw uses Kenney's CC0 card recordings, a skin's spotlight a phrase cut from the Quiet backing
// track, the tomato timer two CC0 tones from akx/Notifications (see assets/sfx/LICENSE.md); the alpaca's noises are
// synthesized.
// settings.sfx turns them all off except the timer's, which has its own switch.
import { watch } from "vue";
import { duckRadioFor } from "../radio/hush";
import { settings } from "../stores/settings";

type Wave = OscillatorType;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
/** Everything passes through here on its way out; its gain is settings.volume. */
let output: GainNode | null = null;

/** One context for every sound. It starts suspended when created before a click and resumes on the next sound. */
function context(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  if (!ctx) {
    ctx = new AudioContext();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    master = ctx.createGain();
    master.gain.value = 0.5;
    output = ctx.createGain();
    output.gain.value = settings.volume;
    master.connect(limiter).connect(output).connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** The shared context and the node sounds go into; null while settings.sfx is off. */
export function audio(): { ac: AudioContext; out: GainNode } | null {
  if (!settings.sfx) return null;
  const ac = context();
  return ac ? { ac, out: master! } : null;
}

watch(() => settings.volume, (v) => { if (output) output.gain.value = v; });

/** Holds the radio down (radio/hush.ts duckRadioFor) until [end] on [ac]'s clock. A first press can schedule a sound
 *  before the context has finished waking up: the hold starts once it is running. */
export function duckUntil(ac: BaseAudioContext, end: number): ReturnType<typeof duckRadioFor> {
  const start = () => {
    const ms = (end - ac.currentTime) * 1000;
    if (ac.state === "running" && settings.volume > 0 && ms > 0) return duckRadioFor(ms);
  };
  if (ac.state !== "suspended") return start();
  let finish: ReturnType<typeof duckRadioFor>;
  const awake = () => { finish = start(); };
  ac.addEventListener("statechange", awake, { once: true });
  return (remainingMs) => {
    ac.removeEventListener("statechange", awake);
    finish?.(remainingMs);
  };
}

/** How to fade each boosted element, for fadeBoost. */
const fades = new WeakMap<HTMLMediaElement, (to: number, ms: number) => void>();

/**
 * Plays [media] [gain] times louder than its own full volume, which an element cannot do alone, coming up from silence
 * over [fadeInMs] when given. Returns a cleanup callback that disconnects the WebAudio nodes when [media] unmounts, or
 * null on fallback.
 */
export function boost(media: HTMLMediaElement, gain: number, fadeInMs = 0): (() => void) | null {
  const ac = context();
  if (!ac || !output) return null;
  try {
    const level = ac.createGain();
    level.gain.setValueAtTime(fadeInMs > 0 ? 0 : gain, ac.currentTime);
    if (fadeInMs > 0) level.gain.linearRampToValueAtTime(gain, ac.currentTime + fadeInMs / 1000);
    const source = ac.createMediaElementSource(media);
    source.connect(level).connect(output);
    // Routing usually happens before play. Follow the audible part of each pass, including a fade out.
    let quietAt = gain > 0 ? Infinity : 0;
    let finish: ReturnType<typeof duckRadioFor>;
    const sync = () => {
      finish?.();
      finish = undefined;
      if (media.paused || media.ended || media.muted || !media.volume || !media.playbackRate) return;
      const left = (media.duration - media.currentTime) / media.playbackRate;
      finish = duckUntil(ac, Math.min(ac.currentTime + left, quietAt));
    };
    const events = ["playing", "pause", "ended", "emptied", "volumechange", "seeked", "ratechange"];
    for (const event of events) media.addEventListener(event, sync);
    sync();
    fades.set(media, (to, ms) => {
      const now = ac.currentTime;
      level.gain.cancelScheduledValues(now);
      level.gain.setValueAtTime(level.gain.value, now);
      level.gain.linearRampToValueAtTime(to, now + ms / 1000);
      if (to > 0) quietAt = Infinity;
      else if (quietAt > now) quietAt = now + ms / 1000;
      sync();
    });
    return () => {
      for (const event of events) media.removeEventListener(event, sync);
      finish?.();
      fades.delete(media);
      source.disconnect();
      level.disconnect();
    };
  } catch { return null; /* already routed, or the browser refuses: it plays at its own volume */ }
}

/** Turns a boosted [media] (boost) to [to] times its own volume over [ms]; false where it was not boosted. */
export function fadeBoost(media: HTMLMediaElement, to: number, ms: number): boolean {
  const fade = fades.get(media);
  if (!fade) return false;
  fade(to, ms);
  return true;
}

/** Gain envelope: quick attack, exponential tail. */
function envelope(ac: AudioContext, at: number, dur: number, peak: number, attack = 0.005): GainNode {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  return g;
}

interface ToneOptions { wave?: Wave; gain?: number; to?: number; attack?: number; vibrato?: [rate: number, depth: number] }

function tone(a: { ac: AudioContext; out: AudioNode }, freq: number, at: number, dur: number, o: ToneOptions = {}): void {
  const { ac, out } = a;
  const osc = ac.createOscillator();
  osc.type = o.wave ?? "sine";
  osc.frequency.setValueAtTime(freq, at);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, at + dur);
  if (o.vibrato) {
    const lfo = ac.createOscillator();
    const depth = ac.createGain();
    lfo.frequency.value = o.vibrato[0];
    depth.gain.value = o.vibrato[1];
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(at);
    lfo.stop(at + dur);
  }
  osc.connect(envelope(ac, at, dur, o.gain ?? 0.3, o.attack)).connect(out);
  osc.start(at);
  const end = at + dur + 0.02;
  osc.stop(end);
  duckUntil(ac, end);
}

const jitter = (value: number, spread = 0.06) => value * (1 + (Math.random() * 2 - 1) * spread);

const files = import.meta.glob<string>("../assets/sfx/*.m4a", { eager: true, query: "?url", import: "default" });
const URLS = Object.fromEntries(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -4), url]));
const buffers = new Map<string, Promise<AudioBuffer | null>>();
/** A sound that decodes later than this after its moment is dropped instead of playing out of step. */
const LATE_S = 0.25;

/** A recording of assets/sfx, by its file name; null when it cannot be had. */
export function decoded(ac: AudioContext, name: string): Promise<AudioBuffer | null> {
  let buffer = buffers.get(name);
  if (!buffer) {
    const url = URLS[name];
    if (!url) return Promise.resolve(null);
    buffer = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`sfx ${name}: ${r.status}`);
        return r.arrayBuffer();
      })
      .then((b) => ac.decodeAudioData(b))
      .catch(() => {
        if (buffers.get(name) === buffer) buffers.delete(name);
        return null;
      });
    buffers.set(name, buffer);
  }
  return buffer;
}

/** Decodes every recording ahead of the draw. Decoding works while the context waits for its first click. */
export function prime(): void {
  const a = audio();
  if (a) for (const name of Object.keys(URLS)) void decoded(a.ac, name);
}

/** A later note in a cue and a retuned recording both change when the radio can come back. */
function startRecording(src: AudioBufferSourceNode, at = src.context.currentTime) {
  src.start(at);
  return duckUntil(src.context, at + src.buffer!.duration / src.playbackRate.value);
}

function sample(name: string, gain: number, rate = 1): void {
  const a = audio();
  if (!a || !URLS[name]) return;
  const asked = a.ac.currentTime;
  void decoded(a.ac, name).then((buffer) => {
    if (!settings.sfx || !buffer || a.ac.currentTime - asked > LATE_S) return;
    const src = a.ac.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const level = a.ac.createGain();
    level.gain.value = gain;
    src.connect(level).connect(a.out);
    startRecording(src);
  });
}

const anyOf = (prefix: string, count: number) => `${prefix}-${1 + Math.floor(Math.random() * count)}`;

/** Bands sweep over the page as a pack tears open. */
export function pageTurn(): void {
  sample("pack-open", 1.12);
}

/** A card turned face up and set down; one of four takes, slightly retuned. `soft` for the quick ripple. */
export function flip(soft = false): void {
  sample(anyOf("flip", 4), soft ? 0.56 : 0.98, jitter(1, 0.04));
}

let theme: { ac: AudioContext; src: AudioBufferSourceNode; level: GainNode; finish: ReturnType<typeof duckRadioFor> } | null = null;
let themeRound = 0;

/** A skin brings no sound of its own to the spotlight, so it gets the closing phrase of Quiet. */
export function startTheme(): void {
  stopTheme(0.1);
  const a = audio();
  if (!a) return;
  const mine = ++themeRound;
  const asked = a.ac.currentTime;
  void decoded(a.ac, "skin-theme").then((buffer) => {
    if (!settings.sfx || !buffer || mine !== themeRound || a.ac.currentTime - asked > LATE_S) return;
    const src = a.ac.createBufferSource();
    src.buffer = buffer;
    const level = a.ac.createGain();
    level.gain.value = 1;
    src.connect(level).connect(a.out);
    src.onended = () => { if (theme?.src === src) theme = null; };
    const finish = startRecording(src);
    theme = { ac: a.ac, src, level, finish };
  });
}

export function stopTheme(fade = 0.5): void {
  themeRound++;
  if (!theme) return;
  const { ac, src, level, finish } = theme;
  theme = null;
  const t = ac.currentTime;
  level.gain.cancelScheduledValues(t);
  level.gain.setValueAtTime(level.gain.value, t);
  level.gain.linearRampToValueAtTime(0.0001, t + fade);
  src.stop(t + fade + 0.05);
  finish?.(fade * 1000);
}

/**
 * The tomato timer's tunes: a rising bell when a rest begins, three plucks when it ends. The timer has its own switch
 * for them, so they play with settings.sfx off too, at settings.volume. Without a press in this window yet the output
 * may still be asleep; a tune then stays silent rather than coming out at the next click.
 */
const TUNES = { rest: { name: "pomodoro-rest", gain: 1 }, focus: { name: "pomodoro-focus", gain: 1 } };
export function pomodoroTune(kind: "rest" | "focus"): void {
  const ac = context();
  if (!ac || !master) return;
  const out = master;
  const tune = TUNES[kind];
  // Some webviews let the output wake without a press; a refused or slow wake leaves the tune unplayed.
  const awake = ac.state === "running" ? Promise.resolve() : Promise.race([ac.resume(), new Promise((r) => setTimeout(r, 500))]);
  void Promise.all([decoded(ac, tune.name), awake.catch(() => {})]).then(([buffer]) => {
    if (!buffer || ac.state !== "running") return;
    const src = ac.createBufferSource();
    src.buffer = buffer;
    const level = ac.createGain();
    level.gain.value = tune.gain;
    src.connect(level).connect(out);
    startRecording(src);
  });
}

/** Wakes the sound output on a press (the timer's start key), so the tunes can play later without one. */
export function wakeAudio(): void {
  context();
}

/** A card slides off its tile into the spotlight. */
export function lift(): void {
  sample(anyOf("slide", 3), 0.84);
}

/** A card dealt or laid on the dou dizhu table: the same slide, quiet, never quite the same twice. */
export function cardSlide(): void {
  sample(anyOf("slide", 3), 0.46, jitter(1, 0.06));
}

/**
 * A game starts at a dou dizhu table this save sat waiting at, its window out of sight: two card slides, as a deal.
 * Played in the desk window, whose output may still be asleep without a press there; it then stays silent rather than
 * coming out at the next click.
 */
export function tableCue(): void {
  const a = audio();
  if (!a) return;
  const { ac, out } = a;
  const takes = [anyOf("slide", 3), anyOf("slide", 3)];
  const awake = ac.state === "running" ? Promise.resolve() : Promise.race([ac.resume(), new Promise((r) => setTimeout(r, 500))]);
  void Promise.all([...takes.map((name) => decoded(ac, name)), awake.catch(() => {})]).then((got) => {
    if (!settings.sfx || ac.state !== "running") return;
    const at = ac.currentTime;
    takes.forEach((_, i) => {
      const buffer = got[i] as AudioBuffer | null;
      if (!buffer) return;
      const src = ac.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = jitter(1, 0.04);
      const level = ac.createGain();
      level.gain.value = 0.9;
      src.connect(level).connect(out);
      startRecording(src, at + i * 0.14);
    });
  });
}

/** Poking the alpaca: one of a few silly noises, never the same twice in a row. */
const SILLY = [
  // a nasal, wobbling bleat
  (a: { ac: AudioContext; out: AudioNode }, t: number) => {
    const formant = a.ac.createBiquadFilter();
    formant.type = "bandpass";
    formant.frequency.value = 1100;
    formant.Q.value = 3;
    formant.connect(a.out);
    const voice = { ac: a.ac, out: formant };
    tone(voice, jitter(380), t, 0.55, { wave: "sawtooth", to: jitter(300), gain: 0.9, attack: 0.04, vibrato: [11, 30] });
  },
  // a spring boing
  (a: { ac: AudioContext; out: AudioNode }, t: number) => {
    tone(a, jitter(160), t, 0.5, { to: 520, gain: 0.32, vibrato: [18, 60] });
  },
  // a rubber squeak, twice
  (a: { ac: AudioContext; out: AudioNode }, t: number) => {
    tone(a, jitter(900), t, 0.12, { wave: "square", to: 1500, gain: 0.07 });
    tone(a, jitter(1100), t + 0.15, 0.16, { wave: "square", to: 700, gain: 0.07 });
  },
  // a slide whistle falling over
  (a: { ac: AudioContext; out: AudioNode }, t: number) => {
    tone(a, 1400, t, 0.45, { to: 260, gain: 0.2, vibrato: [7, 25] });
  },
];
let lastSilly = -1;
export function silly(): void {
  const a = audio();
  if (!a) return;
  const first = lastSilly < 0;
  let i = Math.floor(Math.random() * (SILLY.length - (first ? 0 : 1)));
  if (!first && i >= lastSilly) i++;
  lastSilly = i;
  SILLY[i]!(a, a.ac.currentTime);
}
