// Character assets live in src/assets/characters/<name>/{bgImage,keyboardImage,mouseImage,leftClickImage,rightClickImage}.webp
// Pet images under assets/characters (copyright: assets/characters/COPYRIGHT.md).
// A skin is a folder whose name starts with its member, such as 贝拉山海经: only bgImage.webp
// is required, the other layers come from the member. A two-form skin also has formImage.webp, its second picture
// on the same canvas (pet/SkinForm.ts says when it shows), and may have formLoop.webp: frames of one part of the
// second picture, side by side, that play over it while it shows (formLoop.json says where; scripts/make_form_loop.py).
// A skin may also have poster.webp, its official poster cut to spread over the left of a limited pool's stage,
// posterTitle.webp, the poster's title cut out (its lettering with the domes, rings and English line around it), with
// posterTitle.json saying what the lettering reads (and whether it jolts with a digital jitter now and then), with
// posterFlame.webp, the flames off its lines (an animation under it) where it is drawn burning, posterTitleMotion.webp
// and posterTitleMotionStill.webp, the title as its series' PV animates it (a loop) and one quiet frame of that, on a
// larger canvas than posterTitle.webp (posterTitle.json `motion` says where), and pv.mp4, a clip
// of its official PV cut to the poster's shape, played there before the poster comes in (panel/BannerStage.vue).
// stage.mp4 is a whole stage video of its series, played over the whole panel as its pool opens and then on the left of
// the stage with its sound, cut there by the camera in stage.json (panel/stageCamera.ts), and standee.webp is the
// skin's full-length picture, standing on the stage while the skin is on show.
// posterWide.webp is a series' landscape key visual instead, spread over the whole stage of a limited pool featuring the
// skin, behind the paper, and posterWhole.webp a cut of it that fills the whole panel while the pool opens on it; a
// series keeps them in one of its skins' folders. posterWide.json lays out a key visual other than 锚定黎明's
// (WideLayout), and wideFilm.mp4 is the series' PV, played where posterWhole lies as the pool opens and ending on that
// picture, which it then holds under its music until the title is home and the music has faded out (panel/BannerStage.vue, FILM_TAIL_S).
import { memberNameOf } from "./characterMeta";
import type { StageCamera } from "./panel/stageCamera";

const files = import.meta.glob("./assets/characters/*/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

/** Where the frames of a form loop go, in pixels of the second picture (`width` x `height`). */
export interface FormLoopSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  frames: number;
  /** frames per row in formLoop.webp; omitted means all frames sit in one row */
  cols?: number;
  /** cell content width and height (px) in formLoop.webp before the 4px gap; omitted for one-row strips */
  cell?: readonly [number, number];
  /** each frame shows this long */
  ms: number;
  width: number;
  height: number;
  /** Drawn behind the second picture instead of over it: wings that grow from the back under the long hair, an instrument floating behind the head. */
  behind?: boolean;
  /** How the loop comes and goes with the second form. Without it, a fade; `summon`: it spins up out of a flash of
   *  light and folds back into one. */
  entrance?: "summon";
}
const loops = import.meta.glob("./assets/characters/*/formLoop.json", { eager: true, import: "default" }) as Record<string, FormLoopSpec>;
/** What the lettering of the title cut out of a skin's poster (posterTitle.webp) reads, its width over its height, and
 *  whether it jitters. */
const posterTitles = import.meta.glob("./assets/characters/*/posterTitle.json", { eager: true, import: "default" }) as
  Record<string, { text: string; ratio?: number; jitter?: boolean; whole?: [number, number, number]; motion?: [number, number, number, number] }>;

/** How a series' key visual lies on its pool's stage, where it is not 锚定黎明's (panel/BannerStage.vue's WIDE and
 *  WHOLE_CUT say what each number is). `look` names the light laid over it: without it, 锚定黎明's violet night. */
export interface WideLayout {
  wide?: { ratio?: number; pic?: number; first?: number; clear?: number; tall?: number; deep?: number; foot?: number };
  whole?: { left?: number; width?: number; top?: number; ratio?: number; above?: number; fit?: "cover" | "contain" };
  look?: "circus";
  /** Where the PV's picture goes all white, in seconds into wideFilm.mp4: the dark around a cut lying whole on the panel
   *  starts to go white with it, is all white, starts to clear and is clear again. */
  flash?: [number, number, number, number];
}
const pvs = import.meta.glob("./assets/characters/*/pv.mp4", { eager: true, query: "?url", import: "default" }) as
  Record<string, string>;
const wideFilms = import.meta.glob("./assets/characters/*/wideFilm.mp4", { eager: true, query: "?url", import: "default" }) as
  Record<string, string>;
const wideLayouts = import.meta.glob("./assets/characters/*/posterWide.json", { eager: true, import: "default" }) as
  Record<string, WideLayout>;
const stages = import.meta.glob("./assets/characters/*/stage.mp4", { eager: true, query: "?url", import: "default" }) as
  Record<string, string>;
/** The cameras load when a stage first plays: each is a number per frame of its clip. */
const stageCameras = import.meta.glob("./assets/characters/*/stage.json", { import: "default" }) as
  Record<string, () => Promise<StageCamera>>;

const previews = import.meta.glob("./assets/previews/characters/*/*.webp", {
  eager: true, query: "?url", import: "default",
}) as Record<string, string>;
const preview = (name: string, kind: string) => previews[`./assets/previews/characters/${name}/${kind}.webp`];

export interface CharacterAssets {
  name: string;
  bg: string;
  bgSmall: string;
  bgMedium: string;
  portrait: string;
  keyboard: string;
  mouse: string;
  leftClick: string;
  rightClick: string;
  /** Optional backpack-only outfit. Kept separate from forms triggered by typing. */
  withoutCape?: string;
  /** The second picture of a two-form skin, in the same three sizes as `bg`. */
  form?: { bg: string; bgSmall: string; bgMedium: string; loop?: FormLoopSpec & { src: string }; glitch?: boolean };
  /** The skin's official poster, spread over the left of a limited pool's stage. Only the skin's own folder counts: a
   *  member never lends its poster to its skins. */
  poster?: string;
  /** The title cut out of that poster, and what its lettering reads: a limited pool of that name shows it as its title.
   *  `jitter`: drawn for a digital jitter, it jolts with one now and then (panel/titleJitter.ts). `flame`: an animation
   *  of the flames off its lines, the same size, played under it. `whole`: where the lettering lies on posterWhole.webp
   *  (left, top and width in parts of it), drawn into that picture as its series' PV ends on it. `motion`: the title as
   *  its series' PV animates it, a loop (`src`) and one quiet frame of it (`still`), and where their canvas lies around
   *  the lettering's (left, top, width and height in parts of the lettering's width and height). */
  posterTitle?: {
    src: string; text: string; ratio?: number; jitter?: boolean; flame?: string; whole?: readonly [number, number, number];
    motion?: { src: string; still: string; box: readonly [number, number, number, number] };
  };
  /** A clip of the skin's official PV, played where its poster spreads before the poster comes in. Its own folder only. */
  pv?: string;
  /** A whole stage video of its series: over the whole panel as its pool opens, then where its poster spreads, cut by
   *  `camera`. Its own folder only. */
  stage?: { src: string; camera: () => Promise<StageCamera>; solos: readonly StageSolo[] };
  /** The skin's full-length picture, standing on a showcased pool's stage while it is on show. Its own folder only. */
  standee?: string;
  /** Its series' landscape key visual, spread over the whole stage of a limited pool featuring it. Its own folder only. */
  posterWide?: string;
  /** A cut of that key visual filling the whole panel while the pool opens on it. Its own folder only. */
  posterWhole?: string;
  /** How that key visual lies on the stage, where it is not 锚定黎明's. Its own folder only. */
  wideLayout?: WideLayout;
  /** The series' PV, played where the cut lies as the pool opens, with its sound, ending on the cut. Its own folder only. */
  wideFilm?: string;
}

/** A member singing alone in a stage video, `from` to `to` seconds into it: the skin of hers whose standee is on show
 *  meanwhile (panel/BannerStage.vue). */
export interface StageSolo {
  from: number;
  to: number;
  skin: string;
}
/** The solos of each stage video, by the folder it is in. The Aulos stage opens on 贝拉, 乃琳 and 嘉然 one after
 *  another, the camera on each (read off the clip). */
const STAGE_SOLOS: Record<string, readonly StageSolo[]> = {
  嘉然Aulos: [
    { from: 6.57, to: 14.7, skin: "贝拉Aulos" },
    { from: 14.7, to: 21.2, skin: "乃琳Aulos" },
    { from: 21.2, to: 30, skin: "嘉然Aulos" },
  ],
};

/** Two-form skins that change form with a digital tear rather than a fade (pet/PetView.vue): the Aulos series. */
const GLITCH_FORMS = new Set(["嘉然Aulos", "乃琳Aulos", "贝拉Aulos"]);

function build(): Record<string, CharacterAssets> {
  const tmp: Record<string, Record<string, string>> = {};
  for (const [path, url] of Object.entries(files)) {
    const m = path.match(/characters\/([^/]+)\/([^/]+)\.webp$/);
    if (!m) continue;
    (tmp[m[1]] ??= {})[m[2]] = url;
  }
  const out: Record<string, CharacterAssets> = {};
  for (const [name, own] of Object.entries(tmp)) {
    const f = { ...tmp[memberNameOf(name)], ...own };
    const loop = loops[`./assets/characters/${name}/formLoop.json`];
    const title = posterTitles[`./assets/characters/${name}/posterTitle.json`];
    const pv = pvs[`./assets/characters/${name}/pv.mp4`];
    const wideFilm = wideFilms[`./assets/characters/${name}/wideFilm.mp4`];
    const wideLayout = wideLayouts[`./assets/characters/${name}/posterWide.json`];
    const stage = stages[`./assets/characters/${name}/stage.mp4`];
    const stageCamera = stageCameras[`./assets/characters/${name}/stage.json`];
    if (!f.bgImage || !f.keyboardImage || !f.mouseImage) continue;
    out[name] = {
      name,
      bg: f.bgImage,
      bgSmall: preview(name, "bg-480") ?? f.bgImage,
      bgMedium: preview(name, "bg-960") ?? f.bgImage,
      portrait: preview(name, "face") ?? "",
      keyboard: f.keyboardImage,
      mouse: f.mouseImage,
      leftClick: f.leftClickImage ?? f.mouseImage,
      rightClick: f.rightClickImage ?? f.mouseImage,
      ...(own.withoutCape ? { withoutCape: own.withoutCape } : {}),
      ...(own.poster ? { poster: own.poster } : {}),
      ...(own.posterTitle && title ? { posterTitle: { src: own.posterTitle, text: title.text, ...(title.ratio ? { ratio: title.ratio } : {}), ...(title.jitter ? { jitter: true } : {}), ...(own.posterFlame ? { flame: own.posterFlame } : {}), ...(title.whole ? { whole: title.whole } : {}), ...(own.posterTitleMotion && own.posterTitleMotionStill && title.motion ? { motion: { src: own.posterTitleMotion, still: own.posterTitleMotionStill, box: title.motion } } : {}) } } : {}),
      ...(pv ? { pv } : {}),
      ...(stage && stageCamera ? { stage: { src: stage, camera: stageCamera, solos: STAGE_SOLOS[name] ?? [] } } : {}),
      ...(own.standee ? { standee: own.standee } : {}),
      ...(own.posterWide ? { posterWide: own.posterWide } : {}),
      ...(own.posterWhole ? { posterWhole: own.posterWhole } : {}),
      ...(own.posterWide && wideLayout ? { wideLayout } : {}),
      ...(own.posterWhole && wideFilm ? { wideFilm } : {}),
      ...(own.formImage ? {
        form: {
          bg: own.formImage,
          bgSmall: preview(name, "form-480") ?? own.formImage,
          bgMedium: preview(name, "form-960") ?? own.formImage,
          ...(own.formLoop && loop ? { loop: { ...loop, src: own.formLoop } } : {}),
          ...(GLITCH_FORMS.has(name) ? { glitch: true } : {}),
        },
      } : {}),
    };
  }
  return out;
}

export const characters = build();
const portraits = new Map(Object.values(characters).map((c) => [c.bg, c.portrait]));
export const portraitFor = (src: string) => portraits.get(src);
export const characterNames = Object.keys(characters);
export const defaultCharacter = characterNames[0] ?? "";

/** Resolve a (possibly unknown, e.g. from a remote client) name to assets. */
export function getCharacter(name: string): CharacterAssets | undefined {
  return characters[name] ?? characters[memberNameOf(name)] ?? characters[defaultCharacter];
}

/** How far, in base canvas px, the second form's loop draws past the right edge of the picture (嘉然然龙's open wing). */
export function formReach(name: string): number {
  const l = getCharacter(name)?.form?.loop;
  return l ? Math.max(0, ((l.x + l.w) / l.width - 1) * PET_BASE.width) : 0;
}

// Layout of the layers on the 240x135 base canvas.
export const PET_BASE = {
  width: 240,
  height: 135,
  keyboard: { x: 94, y: 84, size: 25, pressOffset: 5 },
  mouse: { x: 190, y: 90, size: 25, maxOffset: 20 },
  /** top centre of the monitor in the background image: desk accessories stand here */
  monitor: { x: 50, y: 46 },
};

// Top of each character's head on the base canvas (measured from bgImage.webp).
// Head accessories sit here and emote bubbles grow from its upper right.
// Negative when the picture is taller than the canvas and the headwear reaches above it.
const HEADS: Record<string, { x: number; y: number }> = {
  嘉然: { x: 152, y: -4 },
  乃琳: { x: 150, y: 18 },
  贝拉: { x: 146, y: 10 },
  心宜: { x: 152, y: 10 },
  思诺: { x: 142, y: 9 },
  // Skins drawn on the member's layout whose head top differs from the member's.
  乃琳山海经: { x: 150, y: -11 },
  乃琳睡衣派对: { x: 150, y: 0 },
  嘉然山海经: { x: 152, y: 10 },
  嘉然睡衣派对: { x: 152, y: 10 },
  嘉然2025生日: { x: 152, y: -2 },
  贝拉2025生日: { x: 146, y: -10 },
  贝拉睡衣派对: { x: 146, y: -9 },
  嘉然冬日奇迹: { x: 152, y: 0 },
  贝拉冬日奇迹: { x: 146, y: -1 },
  乃琳冬日奇迹: { x: 150, y: 3 },
  // Two-form skins use the first form's head position.
  嘉然然龙: { x: 152, y: 7 },
  乃琳法师: { x: 150, y: 14 },
  贝拉炎头队长: { x: 146, y: 5 },
  嘉然Aulos: { x: 152, y: 2 },
  乃琳Aulos: { x: 150, y: 14 },
  贝拉Aulos: { x: 146, y: 4 },
  // 好戏开场: the drum and the top hat stand above the canvas; 乃琳's carousel hat sits off to the left of her head top.
  嘉然好戏开场: { x: 152, y: -16 },
  乃琳好戏开场: { x: 150, y: 15 },
  贝拉好戏开场: { x: 146, y: -15 },
};
export function headAnchor(name: string): { x: number; y: number } {
  return HEADS[name] ?? HEADS[memberNameOf(name)] ?? { x: 150, y: 10 };
}

/**
 * Bounding region of the character alone on the 240x135 base canvas:
 * - Monitor ends at x = 86 (so x >= 90 has zero monitor)
 * - Desk bar starts at y = 113 (so y <= 112 has zero desk)
 * - Character spans x = 92..220, y = 0..112.
 */
export const FACE_CROP = { x: 90, y: 0, w: 132, h: 112, size: 122 };
