#!/usr/bin/env python3
"""Asset pipeline: raw 装扮/表情/卡牌 downloads -> compressed, de-duplicated,
manifest-described files in the repository.

    python scripts/build_assets.py --src /workspace/asoul-assets [--force]

Outputs
  client/public/assets/...        bundled in the desktop client, including card videos
  assets-packs/...                full card artwork and theme packs served by the room server
  assets-packs/manifest.json      canonical asset metadata (read by the server)
  assets-packs/index.json         pack list with per-file size + sha256
  client/src/data/manifest.json   copy of manifest.json used by the client build

Requires Pillow (WebP) and ffmpeg (libx264); card audio is copied from the source untouched.  Everything is selected from
scripts/asset_catalog.py (allowlists); unlisted source files are never touched.
"""
from __future__ import annotations

import argparse
import colorsys
import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageSequence

sys.path.insert(0, str(Path(__file__).resolve().parent))
import asset_catalog as cat  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BUNDLE = ROOT / "client" / "public" / "assets"
PACKS = ROOT / "assets-packs"
CLIENT_MANIFEST = ROOT / "client" / "src" / "data" / "manifest.json"
CLIENT_PACK_HASHES = ROOT / "client" / "src" / "data" / "pack-hashes.json"

# compression recipe (see ASSETS.md)
EMOTE_PX = 320
CARD_FULL_W = 1080
CARD_THUMB = (414, 621)
THEME_BG_W = 720
THEME_BANNER_W = 720
THEME_HEAD_W = 828
THEME_TAB_W = 828
FRAME_PX = 240
FIGURE_PX = 200
ANIM_PX = 200
WEBP_Q = 82
ICON_Q = 90
THUMBUP_Q = 70
VIDEO_CRF = "28"
# veryslow keeps CRF 28's picture (VMAF a little higher) in about a fifth less space than slow.
VIDEO_PRESET = "veryslow"
VIDEO_AUDIO_KBPS = 192
VIDEO_W = 640
VIDEO_FPS = 30
ICON_KEYS = ["main", "channel", "dynamic", "myself"]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sha_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


class Ctx:
    def __init__(self, src: Path, force: bool):
        self.src = src
        self.force = force

    def todo(self, out: Path) -> bool:
        return self.force or not out.exists()


# ------------------------------------------------------------------ images
def resize_w(im: Image.Image, w: int) -> Image.Image:
    if im.width <= w:
        return im
    return im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)


def save_webp(im: Image.Image, out: Path, q: int = WEBP_Q, lossless: bool = False) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA" if "A" in im.getbands() or im.mode == "P" else "RGB")
    im.save(out, "WEBP", quality=q, method=6, lossless=lossless, alpha_quality=100)


def load_rgba(path: Path | bytes) -> Image.Image:
    im = Image.open(io.BytesIO(path) if isinstance(path, bytes) else path)
    im.load()
    if im.mode == "P":
        im = im.convert("RGBA")
    return im


def square_fit(im: Image.Image, px: int) -> Image.Image:
    im = im.convert("RGBA")
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    scale = px / max(im.size)
    if scale < 1:
        im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
    return im


# ------------------------------------------------------------------ emotes
STEM_RE = re.compile(r"^(?P<stem>.*)-0_sticker_static\.png$")
BRACKET_RE = re.compile(r"^\[\s*[^\]_]*_(?P<n>.*)\]$")


def emote_name(stem: str) -> str:
    m = BRACKET_RE.match(stem)
    return (m.group("n") if m else stem).strip()


def has_hd(ctx: Ctx, dirname: str) -> bool:
    hd = ctx.src / "表情包" / dirname / "AI高清"
    return hd.is_dir() and any(STEM_RE.match(p.name) for p in hd.iterdir())


def emote_files(ctx: Ctx, dirname: str) -> list[tuple[str, Path]]:
    base = ctx.src / "表情包" / dirname
    folder = base / "AI高清" if has_hd(ctx, dirname) else base / "原图"
    out = []
    for p in sorted(folder.iterdir()):
        m = STEM_RE.match(p.name)
        if m:
            out.append((m.group("stem"), p))
    return out


def build_emotes(ctx: Ctx) -> list[dict]:
    sets: list[dict] = []
    seen: dict[str, str] = {}  # source sha -> output rel path (dedupe)

    def make_set(set_id, title, character, files, lossless):
        emotes = []
        for i, (stem, p) in enumerate(files, 1):
            rel = f"emotes/{set_id}/{i:02d}.webp"
            digest = sha256(p)
            if digest in seen:
                rel = seen[digest]
            else:
                seen[digest] = rel
                out = BUNDLE / rel
                if ctx.todo(out):
                    im = load_rgba(p)
                    im = square_fit(im, EMOTE_PX) if im.width > EMOTE_PX else im.convert("RGBA")
                    save_webp(im, out, q=85, lossless=lossless)
            emotes.append({"key": f"{set_id}.{i:02d}", "name": emote_name(stem), "img": f"bundle:{rel}"})
        sets.append({"id": set_id, "name": title, "character": character, "emotes": emotes})

    for set_id, title, character, dirname in cat.EMOTE_SETS:
        files = emote_files(ctx, dirname)
        make_set(set_id, title, character, files, not has_hd(ctx, dirname))
    for dirname, groups in cat.MIXED_EMOTE_SETS:
        files = {s: p for s, p in emote_files(ctx, dirname)}
        lossless = not has_hd(ctx, dirname)
        for set_id, title, character, stems in groups:
            make_set(set_id, title, character, [(s, files[s]) for s in stems], lossless)
    return sets


# ------------------------------------------------------ collection emotes
def build_collection_emotes(ctx: Ctx) -> list[dict]:
    sets = []
    for sid, title, member, album, folder in cat.COLLECTION_EMOTE_SETS:
        source = ctx.src / member / album / folder
        animated = folder == "动态表情包"
        suffix = "-0_sticker_gif.gif" if animated else "-0_sticker_static-AI高清.png"
        files = sorted(p for p in source.iterdir() if p.name.endswith(suffix))
        if not files:
            raise ValueError(f"No emotes in {source}")
        emotes = []
        for i, path in enumerate(files, 1):
            rel = f"emotes/{sid}/{i:02d}.webp"
            out = BUNDLE / rel
            if ctx.todo(out):
                with Image.open(path) as image:
                    if animated:
                        size = image.size
                        scale = min(1, EMOTE_PX / max(size))
                        target = tuple(max(1, round(n * scale)) for n in size)
                        frames, durations = [], []
                        for frame in ImageSequence.Iterator(image):
                            frames.append(frame.convert("RGBA").resize(target, Image.Resampling.LANCZOS))
                            durations.append(frame.info.get("duration", 100))
                        out.parent.mkdir(parents=True, exist_ok=True)
                        frames[0].save(out, "WEBP", save_all=True, append_images=frames[1:],
                                       duration=durations, loop=image.info.get("loop", 0), quality=85, method=6)
                    else:
                        save_webp(square_fit(image, EMOTE_PX), out, q=85)
            emotes.append({"key": f"{sid}.{i:02d}", "name": emote_name(path.name.removesuffix(suffix)),
                           "img": f"bundle:{rel}"})
        sets.append({"id": sid, "name": title, "character": member, "rarity": "common", "emotes": emotes})
    return sets


# ------------------------------------------------------------------- themes
def find_part(dirs: list[Path], prefix: str) -> Path | None:
    for d in dirs:
        for p in sorted(d.glob(prefix + "-0_other.*")):
            if p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".bin"):
                return p
    return None


def find_backgrounds(dirs: list[Path], kind: str, limit: int) -> list[Path]:
    found: dict[int, Path] = {}
    for d in dirs:
        for p in d.glob(f"background_{kind}_*-0_other.*"):
            m = re.search(rf"background_{kind}_(\d+)-", p.name)
            if m:
                found.setdefault(int(m.group(1)), p)
    return [found[k] for k in sorted(found)][:limit]


def decode_bin_first_frame(p: Path) -> Image.Image | None:
    """`tail_icon_selected_*.bin` is a zlib'd container with PNG frames."""
    try:
        data = zlib.decompress(p.read_bytes())
    except zlib.error:
        return None
    sig = b"\x89PNG\r\n\x1a\n"
    i = data.find(sig)
    if i < 0:
        return None
    j = data.find(sig, i + 8)
    chunk = data[i : j if j > 0 else len(data)]
    try:
        im = Image.open(io.BytesIO(chunk))
        im.load()
        return im
    except Exception:
        return None


def apng_to_webp(src: Path, out: Path) -> None:
    im = Image.open(src)
    frames, durations = [], []
    for fr in ImageSequence.Iterator(im):
        f = fr.convert("RGBA")
        f = f.resize((max(1, f.width // 2), max(1, f.height // 2)), Image.LANCZOS)
        frames.append(f)
        durations.append(fr.info.get("duration", im.info.get("duration", 33)) or 33)
    out.parent.mkdir(parents=True, exist_ok=True)
    frames[0].save(out, "WEBP", save_all=True, append_images=frames[1:], duration=durations,
                   loop=0, quality=THUMBUP_Q, method=4, alpha_quality=90)


def palette_from_cover(cover: Image.Image, fallback: str) -> dict:
    sm = cover.convert("RGB").resize((96, 128))
    q = sm.quantize(8, method=Image.MEDIANCUT)
    pal = q.getpalette()[:24]
    counts = sorted(q.getcolors(), reverse=True)
    best, best_score = None, -1.0
    for cnt, idx in counts:
        r, g, b = pal[idx * 3 : idx * 3 + 3]
        h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
        if not 0.32 < l < 0.72:
            continue
        score = s * (cnt ** 0.35)
        if score > best_score:
            best, best_score = (r, g, b), score
    accent = "#%02x%02x%02x" % best if best and best_score > 0.25 else fallback
    r, g, b = (int(accent[i : i + 2], 16) for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    tr, tg, tb = colorsys.hls_to_rgb(h, 0.94, min(s, 0.6))
    return {"accent": accent, "tint": "#%02x%02x%02x" % (round(tr * 255), round(tg * 255), round(tb * 255))}


def fg_for(im: Image.Image) -> str:
    """Readable text color (white or near-black) for the average luminance of an image."""
    raw = im.convert("RGBA").resize((32, 32)).tobytes()
    tot = n = 0.0
    for i in range(0, len(raw), 4):
        r, g, b, a = raw[i : i + 4]
        if a > 128:
            tot += 0.299 * r + 0.587 * g + 0.114 * b
            n += 1
    return "#ffffff" if n and tot / n < 140 else "#2b2020"


def build_themes(ctx: Ctx) -> list[dict]:
    themes = []
    for tid, title, chars, dirnames in cat.THEMES:
        is_default = tid == cat.DEFAULT_THEME
        dirs = [ctx.src / "主题" / d for d in dirnames if (ctx.src / "主题" / d).is_dir()]
        base = f"themes/{tid}"
        heavy_root, heavy_scheme = (BUNDLE, "bundle") if is_default else (PACKS, "pack")
        heavy_pack_files: list[str] = []

        def put_img(part: str, name: str, im: Image.Image, root: Path, scheme: str, q=WEBP_Q) -> str:
            rel = f"{base}/{name}.webp"
            out = root / rel
            if ctx.todo(out):
                save_webp(im, out, q=q)
            return f"{scheme}:{rel}"

        t: dict = {"id": tid, "name": title, "characters": chars, "default": is_default,
                   "pack": None if is_default else f"theme-{tid}", "parts": {}}
        # cover / preview (bundled)
        cover_p = find_part(dirs, "image_cover")
        cover_im = load_rgba(cover_p).convert("RGB")
        t["cover"] = put_img("cover", "cover", resize_w(cover_im, 300), BUNDLE, "bundle")
        prev_p = find_part(dirs, "image_preview")
        if prev_p:
            t["preview"] = put_img("preview", "preview", resize_w(load_rgba(prev_p).convert("RGB"), 300), BUNDLE, "bundle")
        t["colors"] = palette_from_cover(cover_im, cat.CHAR_BY_NAME[chars[0]]["color"])
        # tab icons (bundled)
        icons = {}
        for key in ICON_KEYS:
            n = find_part(dirs, f"tail_icon_{key}")
            if not n:
                continue
            ent = {"n": put_img("icon", f"icons/{key}", square_fit(load_rgba(n), 120), BUNDLE, "bundle", q=ICON_Q)}
            s = find_part(dirs, f"tail_icon_selected_{key}")
            sim = None
            if s:
                sim = decode_bin_first_frame(s) if s.suffix == ".bin" else load_rgba(s)
            if sim is not None:
                ent["s"] = put_img("icon", f"icons/{key}_sel", square_fit(sim, 120), BUNDLE, "bundle", q=ICON_Q)
            icons[key] = ent
        t["icons"] = icons
        # skin parts (default theme bundled, others in the theme pack)
        parts = t["parts"]
        p = find_part(dirs, "head_bg")
        if p:
            head_im = resize_w(load_rgba(p).convert("RGB"), THEME_HEAD_W)
            parts["headBg"] = put_img("head", "head_bg", head_im, heavy_root, heavy_scheme, q=80)
            t["colors"]["headFg"] = fg_for(head_im)
        p = find_part(dirs, "tail_bg")
        if p:
            tab_im = resize_w(load_rgba(p), THEME_TAB_W)
            parts["tabBg"] = put_img("tab", "tab_bg", tab_im, heavy_root, heavy_scheme, q=85)
            t["colors"]["tabFg"] = fg_for(tab_im)
        p = find_part(dirs, "head_myself_squared_bg")
        if p:
            parts["banner"] = put_img("banner", "banner", resize_w(load_rgba(p).convert("RGB"), THEME_BANNER_W), heavy_root, heavy_scheme, q=78)
        bgs = []
        for i, bp in enumerate(find_backgrounds(dirs, "portrait", 3), 1):
            bgs.append(put_img("bg", f"bg{i}", resize_w(load_rgba(bp).convert("RGB"), THEME_BG_W), heavy_root, heavy_scheme, q=78))
        if bgs:
            parts["backgrounds"] = bgs
        for d in dirs:
            tu = d / "thumbup" / "thumbup-0_thumbup.png"
            if tu.exists() and "thumbup" not in parts:
                rel = f"{base}/thumbup.webp"
                if ctx.todo(heavy_root / rel):
                    apng_to_webp(tu, heavy_root / rel)
                parts["thumbup"] = f"{heavy_scheme}:{rel}"
            ld = d / "loading" / "loading-0_loading.webp"
            if ld.exists() and "loading" not in parts:
                rel = f"{base}/loading.webp"
                (heavy_root / rel).parent.mkdir(parents=True, exist_ok=True)
                if ctx.todo(heavy_root / rel):
                    shutil.copyfile(ld, heavy_root / rel)
                parts["loading"] = f"{heavy_scheme}:{rel}"
        themes.append(t)
    return themes


# -------------------------------------------------------------------- cards
def find_card_files(ctx: Ctx, series: str, card_id: str) -> tuple[Path | None, Path | None]:
    d = ctx.src / "收藏集卡牌" / cat.CARD_SERIES[series][1]
    if not d.is_dir():
        d = ctx.src / cat.CARD_SOURCE_DIRS[series]
    img = vid = None
    for p in d.rglob(f"*-{card_id}_*"):
        if p.name.endswith("_card.png") or p.name.endswith("_card.jpg"):
            img = p
        elif p.name.endswith("_video.mp4"):
            vid = p
    return img, vid


def audio_kbps(src: Path) -> int:
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=bit_rate",
                        "-of", "csv=p=0", str(src)], capture_output=True, text=True).stdout.strip()
    return int(r) // 1000 if r.isdigit() else 0


def ffmpeg_video(src: Path, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    # Sound above the cap is re-encoded to it; the rest is copied untouched.
    audio = (["-c:a", "copy"] if audio_kbps(src) <= VIDEO_AUDIO_KBPS
             else ["-c:a", "aac", "-b:a", f"{VIDEO_AUDIO_KBPS}k"])
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
           "-vf", f"scale={VIDEO_W}:-2:flags=lanczos,fps={VIDEO_FPS}",
           "-c:v", "libx264", "-crf", VIDEO_CRF, "-preset", VIDEO_PRESET,
           "-pix_fmt", "yuv420p", *audio, "-movflags", "+faststart", "-threads", "2", str(out)]
    subprocess.run(cmd, check=True)


def first_frame(src: Path) -> Image.Image:
    r = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", "0.5", "-i", str(src), "-frames:v", "1",
                        "-f", "image2pipe", "-vcodec", "png", "-"], check=True, capture_output=True)
    return load_rgba(r.stdout)


def build_cards(ctx: Ctx, series_ids: set[str] | None = None) -> list[dict]:
    cards, video_jobs = [], []
    for series, card_id, name, chars in cat.CARDS:
        if series_ids is not None and series not in series_ids:
            continue
        img, vid = find_card_files(ctx, series, card_id)
        cid = f"c{card_id}"
        thumb_rel = f"cards/thumb/{cid}.webp"
        full_rel = f"cards/{series}/{cid}.webp"
        if img is None and vid is None:
            raise SystemExit(f"missing source for card {card_id} ({name})")
        need = ctx.todo(BUNDLE / thumb_rel) or ctx.todo(PACKS / full_rel)
        if need:
            im = load_rgba(img).convert("RGB") if img else first_frame(vid).convert("RGB")
            full = resize_w(im, CARD_FULL_W)
            save_webp(full, PACKS / full_rel, q=WEBP_Q)
            save_webp(im.resize(CARD_THUMB, Image.LANCZOS), BUNDLE / thumb_rel, q=80)
        card = {
            "id": cid, "name": name, "series": series,
            "sub": cat.card_subseries(series, name), "characters": chars,
            "rarity": cat.card_rarity(card_id, name, vid is not None),
            "tier": cat.card_tier(card_id),
            "thumb": f"bundle:{thumb_rel}", "full": f"pack:{full_rel}", "video": None,
            "still": cat.card_still(card_id),
        }
        if vid is not None:
            vrel = f"cards/{series}/{cid}.mp4"
            card["video"] = f"bundle:{vrel}"
            if ctx.todo(BUNDLE / vrel):
                video_jobs.append((vid, BUNDLE / vrel))
        cards.append(card)
    if video_jobs:
        print(f"encoding {len(video_jobs)} videos ...", flush=True)
        with ThreadPoolExecutor(4) as ex:
            list(ex.map(lambda j: ffmpeg_video(*j), video_jobs))
    return cards


# The space-background portraits are 1242 x 1988: the same trim off the top and the bottom makes them 2:3.
PORTRAIT_SIZE = (1242, 1988)
PLATE_VIDEO_W = 540


def build_wardrobe(src: Path, force: bool) -> list[dict]:
    """The wardrobe cards from <src>/space-bg/<suit>_sp_image<n>.jpg: thumbnail bundled, full size in the packs."""
    cards = []
    for series, num, name, member, k in cat.wardrobe_cards():
        img = src / "space-bg" / f"{num[:-2]}_sp_image{k}.jpg"
        if not img.is_file():
            raise SystemExit(f"missing source for wardrobe card {num} ({img})")
        cid = f"c{num}"
        thumb_rel = f"cards/thumb/{cid}.webp"
        full_rel = f"cards/{series}/{cid}.webp"
        if force or not (BUNDLE / thumb_rel).exists() or not (PACKS / full_rel).exists():
            im = load_rgba(img).convert("RGB")
            if im.size != PORTRAIT_SIZE:
                raise SystemExit(f"{img}: {im.size}, expected {PORTRAIT_SIZE}")
            h = im.width * 3 // 2
            top = (im.height - h) // 2
            im = im.crop((0, top, im.width, top + h))
            save_webp(resize_w(im, CARD_FULL_W), PACKS / full_rel, q=WEBP_Q)
            save_webp(im.resize(CARD_THUMB, Image.LANCZOS), BUNDLE / thumb_rel, q=80)
        cards.append({
            "id": cid, "name": name, "series": series, "sub": None, "characters": [member],
            "rarity": cat.WARDROBE_RARITY, "tier": "normal",
            "thumb": f"bundle:{thumb_rel}", "full": f"pack:{full_rel}", "video": None, "still": False,
            "since": cat.WARDROBE_SINCE,
        })
    return cards


def build_wardrobe_plates(src: Path, force: bool) -> dict[str, dict]:
    """Each wardrobe plate's head video from <src>/head-video: silent and PLATE_VIDEO_W wide with a poster of its first
    frame, both bundled, and that frame at full size in the packs for the profile namecard. Returns plate id ->
    {video, poster, still, aspect} for the manifest."""
    out = {}
    for plate, vid in cat.WARDROBE_PLATE_VIDEOS.items():
        source = src / "head-video" / f"{vid}_head_myself_mp4_bg.mp4"
        if not source.is_file():
            raise SystemExit(f"missing head video for {plate} ({source})")
        video, poster = BUNDLE / "plates" / f"{plate}.mp4", BUNDLE / "plates" / f"{plate}.webp"
        still = PACKS / "plates" / f"{plate}.webp"
        if force or not video.exists():
            video.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(source), "-an",
                            "-vf", f"scale={PLATE_VIDEO_W}:-2:flags=lanczos,fps={VIDEO_FPS}",
                            "-c:v", "libx264", "-crf", VIDEO_CRF, "-preset", VIDEO_PRESET, "-pix_fmt", "yuv420p",
                            "-movflags", "+faststart", str(video)], check=True)
        if force or not poster.exists() or not still.exists():
            frame = first_frame_at(source, 0).convert("RGB")
            save_webp(resize_w(frame, PLATE_VIDEO_W), poster, q=80)
            save_webp(frame, still, q=WEBP_Q)
        with Image.open(still) as im:
            aspect = round(im.height / im.width, 4)
        out[plate] = {"video": f"bundle:plates/{plate}.mp4", "poster": f"bundle:plates/{plate}.webp",
                      "still": f"pack:plates/{plate}.webp", "aspect": aspect}
    return out


def first_frame_at(src: Path, seconds: float) -> Image.Image:
    r = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(seconds), "-i", str(src), "-frames:v", "1",
                        "-f", "image2pipe", "-vcodec", "png", "-"], check=True, capture_output=True)
    return load_rgba(r.stdout)


# Holo masks are black and white and only steer the foil, so a smaller lossy copy does: 720 wide is about the largest
# the card is ever drawn at, and the 21 come to about 0.3 MB.
HOLO_MASK_W = 720
HOLO_MASK_Q = 60


def build_holo_masks(src: Path, force: bool) -> int:
    """The official holo masks from <src>/<numeric id>.(webp|png|jpg) into the packs (holo/c<id>.webp), grey."""
    built = 0
    for card_id in cat.HOLO_CARDS:
        out = PACKS / "holo" / f"c{card_id}.webp"
        if not force and out.exists():
            continue
        img = next((src / f"{card_id}{ext}" for ext in (".webp", ".png", ".jpg") if (src / f"{card_id}{ext}").is_file()),
                   None)
        if img is None:
            raise SystemExit(f"missing holo mask for card {card_id} under {src}")
        with Image.open(img) as im:
            mask = im.convert("L")
        # Same 2:3 as the card art (1242 x 1863 from the API, or the art's own 1080 x 1620).
        mask = mask.resize((HOLO_MASK_W, HOLO_MASK_W * 3 // 2), Image.LANCZOS)
        save_webp(mask, out, q=HOLO_MASK_Q)
        built += 1
    return built


def attach_holo(cards: list[dict]) -> list[dict]:
    """Every card as the catalog has it for holo: `holo` set on the cards with a holo version, gone elsewhere."""
    out = []
    for c in cards:
        c = {k: v for k, v in c.items() if k != "holo"}
        holo = cat.card_holo(c["id"][1:])
        if holo:
            c["holo"] = holo
        out.append(c)
    return out


def build_posters(src: Path, force: bool) -> int:
    """The posters' pictures from <src>/<poster id>.jpg into the packs: `image` at POSTER_SIZE and `thumb` at
    POSTER_THUMB, both cut to 16:9 about the middle first."""
    built = 0
    for poster in cat.POSTERS:
        image, thumb = (PACKS / poster[key].split(":", 1)[1] for key in ("image", "thumb"))
        if not force and image.exists() and thumb.exists():
            continue
        path = src / f"{poster['id']}.jpg"
        if not path.is_file():
            raise SystemExit(f"missing poster {path}")
        with Image.open(path) as im:
            im = im.convert("RGB")
        w, h = cat.POSTER_SIZE
        # The largest 16:9 box about the middle, in fractions of a pixel so nothing is shifted by rounding.
        cut_w, cut_h = min(im.width, im.height * w / h), min(im.height, im.width * h / w)
        box = ((im.width - cut_w) / 2, (im.height - cut_h) / 2, (im.width + cut_w) / 2, (im.height + cut_h) / 2)
        save_webp(im.resize(cat.POSTER_SIZE, Image.LANCZOS, box=box), image, q=cat.POSTER_Q)
        save_webp(im.resize(cat.POSTER_THUMB, Image.LANCZOS, box=box), thumb, q=cat.POSTER_Q)
        built += 1
    return built


def manifest_plates(motion: dict[str, dict]) -> list[dict]:
    """The catalog's plates, a wardrobe plate with its video when it has been built."""
    return [{**p, **motion.get(p["id"], {})} for p in cat.PLATES]


def series_name(series: str) -> str:
    return cat.CARD_SERIES[series][0] if series in cat.CARD_SERIES else cat.WARDROBE_SERIES[series][0]


def starter_items(emotes: list[dict]) -> dict:
    first_set: dict[str, dict] = {}
    for s in emotes:
        first_set.setdefault(s["character"], s)
    keys = [e["key"] for c in cat.CHARACTERS if c["name"] in first_set
            for e in first_set[c["name"]]["emotes"][: cat.STARTER_EMOTES]]
    return {"emotes": keys, "theme": cat.DEFAULT_THEME}


def scratch_emote_set() -> dict:
    """阿草's stickers as an emote set of their own; `source` keeps them out of resonance and crafting."""
    sid, title, owner, names = cat.SCRATCH_EMOTE_SET
    return {"id": sid, "name": title, "character": owner, "source": "scratch",
            "emotes": [{"key": f"{sid}.{n:02d}", "name": name, "img": f"bundle:emotes/{sid}/{n:02d}.webp"}
                       for n, name in enumerate(names, 1)]}


def live_emote_sets() -> list[dict]:
    """The live-room emote sets (cat.LIVE_EMOTE_SETS), from their pictures in the bundle; `since` keeps them out of
    older clients' pools."""
    return [{"id": sid, "name": title, "character": member, "since": since,
             "emotes": [{"key": f"{sid}.{n:02d}", "name": name, "img": f"bundle:emotes/{sid}/{n:02d}.webp"}
                        for n, name in enumerate(names, 1)]}
            for sid, title, member, since, names in cat.LIVE_EMOTE_SETS]


def build_live_emotes(src: Path, force: bool) -> int:
    """Trims and scales the live-room emotes' PNGs (<set id>/<nn>.png under [src]) into the bundle, as the HD 装扮
    emotes are; returns how many pictures it wrote."""
    built = 0
    for sid, _, _, _, names in cat.LIVE_EMOTE_SETS:
        for n in range(1, len(names) + 1):
            out = BUNDLE / f"emotes/{sid}/{n:02d}.webp"
            if force or not out.exists():
                save_webp(square_fit(load_rgba(src / sid / f"{n:02d}.png"), EMOTE_PX), out, q=85)
                built += 1
    return built


def listed_last(emotes: list[dict]) -> list[dict]:
    """[emotes] with the sets the catalog lists by name put last (the live-room sets, then 阿草's), whatever the
    others came from, and every set's rarity taken from the catalog."""
    listed = live_emote_sets() + [scratch_emote_set()]
    ids = {s["id"] for s in listed}
    out = [s for s in emotes if s["id"] not in ids] + listed
    for es in out:
        es["rarity"] = ("rare" if es["id"] in cat.RARE_EMOTE_SETS else
                        "uncommon" if es["id"] in cat.UNCOMMON_EMOTE_SETS else "common")
    return out


# ---------------------------------------------------------------- manifest
def write_json(path: Path, data) -> None:
    """UTF-8 with LF line ends on every system: the client and the CDN path carry the SHA-256 of index.json's bytes."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=False) + "\n", encoding="utf-8",
                    newline="\n")


def collect_pack_files(manifest: dict) -> dict[str, list[str]]:
    packs: dict[str, list[str]] = {}
    for t in manifest["themes"]:
        if not t["pack"]:
            continue
        paths = []
        for v in t["parts"].values():
            for item in (v if isinstance(v, list) else [v]):
                scheme, rel = item.split(":", 1)
                assert scheme == "pack"
                paths.append(rel)
        packs[t["pack"]] = sorted(paths)
    for c in manifest["cards"]:
        packs.setdefault(f"cards-{c['series']}", []).append(c["full"].split(":", 1)[1])
    for p in manifest.get("plates", []):
        if p.get("still"):
            packs.setdefault("plates", []).append(p["still"].split(":", 1)[1])
    for c in manifest["cards"]:
        if c.get("holo"):
            packs.setdefault("holo", []).append(c["holo"]["mask"].split(":", 1)[1])
    for p in manifest.get("posters", []):
        packs.setdefault("posters", []).extend(p[key].split(":", 1)[1] for key in ("image", "thumb"))
    return {k: sorted(v) for k, v in packs.items()}


def build_index(manifest: dict) -> dict:
    out = []
    for pid, paths in sorted(collect_pack_files(manifest).items()):
        files = []
        for rel in paths:
            f = PACKS / rel
            files.append({"path": rel, "size": f.stat().st_size, "sha256": sha256(f)})
        title = pid
        if pid.startswith("theme-"):
            title = next(t["name"] for t in manifest["themes"] if t["pack"] == pid)
        elif pid.startswith("cards-"):
            title = series_name(pid[6:]) + " · 卡面"
        elif pid == "plates":
            title = "铭牌"
        elif pid == "holo":
            title = "镭射遮罩"
        elif pid == "posters":
            title = "海报"
        out.append({"id": pid, "title": title, "size": sum(x["size"] for x in files), "files": files})
    return {"version": 1, "packs": out}


RARITIES = {
    "common": {"name": "普通"},
    "uncommon": {"name": "罕见"},
    "rare": {"name": "稀有"},
    "epic": {"name": "史诗"},
    "legendary": {"name": "传说"},
    "limited": {"name": "限定"},
}


def series_list(cards: list[dict]) -> list[dict]:
    names = {**{k: v[0] for k, v in cat.CARD_SERIES.items()}, **{k: v[0] for k, v in cat.WARDROBE_SERIES.items()}}
    return [{"id": k, "name": name, "total": sum(1 for c in cards if c["series"] == k)} for k, name in names.items()]


def write_manifests(manifest: dict) -> None:
    index = build_index(manifest)
    pack_hashes = {f["path"]: f["sha256"][:8] for p in index["packs"] for f in p["files"]}
    write_json(PACKS / "manifest.json", manifest)
    write_json(CLIENT_MANIFEST, manifest)
    write_json(PACKS / "index.json", index)
    # The client finds this set of packs on the CDN at packs/<this>/index.json (scripts/publish_cdn.py).
    pack_hashes["index.json"] = hashlib.sha256((PACKS / "index.json").read_bytes()).hexdigest()[:8]
    write_json(CLIENT_PACK_HASHES, dict(sorted(pack_hashes.items())))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="/workspace/asoul-assets")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--cards-only", action="store_true", help="Update cards while retaining existing themes and emotes")
    ap.add_argument("--emotes-only", action="store_true", help="Add collection emotes from the member/collection layout")
    ap.add_argument("--collection-src", help="Additional member/collection source when rebuilding all assets")
    ap.add_argument("--series", nargs="+", choices=cat.CARD_SERIES, help="Series to update with --cards-only")
    ap.add_argument("--wardrobe-src", help="Wardrobe sources (space-bg/, head-video/); without it the wardrobe cards "
                                           "and plates are kept from the current manifest")
    ap.add_argument("--wardrobe-only", action="store_true",
                    help="Update the wardrobe cards and plates only, leaving every other asset as it is")
    ap.add_argument("--holo-src", help="Official holo masks (<numeric card id>.webp); without it the masks in the "
                                       "packs are kept")
    ap.add_argument("--holo-only", action="store_true",
                    help="Update the holo masks and the cards' holo entries only, leaving every other asset as it is")
    ap.add_argument("--photocards-only", action="store_true",
                    help="Update the manifest's photocard list only, leaving every asset as it is")
    ap.add_argument("--poster-src", help="The posters' source pictures (<poster id>.jpg); without it the pictures in the "
                                         "packs are kept")
    ap.add_argument("--posters-only", action="store_true",
                    help="Update the manifest's poster list only, leaving every other asset as it is")
    ap.add_argument("--live-src", help="The live-room emotes' 648px PNGs (<set id>/<nn>.png); without it the pictures "
                                       "in the bundle are kept")
    ap.add_argument("--live-only", action="store_true",
                    help="Update the live-room emote sets only, leaving every other asset as it is")
    args = ap.parse_args()
    ctx = Ctx(Path(args.src), args.force)

    if args.emotes_only and args.cards_only:
        ap.error("--emotes-only and --cards-only are mutually exclusive")
    if args.wardrobe_only and not args.wardrobe_src:
        ap.error("--wardrobe-only requires --wardrobe-src")
    if args.wardrobe_only and (args.cards_only or args.emotes_only):
        ap.error("--wardrobe-only is a mode of its own")
    if args.holo_only and (args.cards_only or args.emotes_only or args.wardrobe_only):
        ap.error("--holo-only is a mode of its own")
    if args.photocards_only and (args.cards_only or args.emotes_only or args.wardrobe_only or args.holo_only):
        ap.error("--photocards-only is a mode of its own")
    if args.live_only and (args.cards_only or args.emotes_only or args.wardrobe_only or args.holo_only
                           or args.photocards_only):
        ap.error("--live-only is a mode of its own")
    if args.posters_only and (args.cards_only or args.emotes_only or args.wardrobe_only or args.holo_only
                              or args.photocards_only or args.live_only):
        ap.error("--posters-only is a mode of its own")
    previous = json.loads((PACKS / "manifest.json").read_text(encoding="utf-8"))
    if args.photocards_only:
        manifest = {**previous, "photocards": cat.PHOTOCARDS}
        write_manifests(manifest)
        print(f"{sum(len(s['cards']) for s in cat.PHOTOCARDS)} photocards")
        return
    if args.poster_src:
        print(f"{build_posters(Path(args.poster_src), args.force)} posters built")
    if args.posters_only:
        manifest = {**previous, "posters": cat.POSTERS}
        write_manifests(manifest)
        print(f"{len(cat.POSTERS)} posters")
        return
    if args.live_src:
        print(f"{build_live_emotes(Path(args.live_src), args.force)} live-room emote pictures built")
    if args.live_only:
        manifest = {**previous, "emoteSets": listed_last(previous["emoteSets"])}
        write_manifests(manifest)
        print(f"{sum(len(s['emotes']) for s in live_emote_sets())} live-room emotes")
        return
    if args.holo_src:
        print(f"{build_holo_masks(Path(args.holo_src), args.force)} holo masks built")
    if args.holo_only:
        manifest = {**previous, "cards": attach_holo(previous["cards"])}
        write_manifests(manifest)
        print(f"{sum(1 for c in manifest['cards'] if c.get('holo'))} holo cards")
        return
    wardrobe_ids = set(cat.WARDROBE_SERIES)
    if args.wardrobe_src:
        wardrobe = build_wardrobe(Path(args.wardrobe_src), args.force)
        motion = build_wardrobe_plates(Path(args.wardrobe_src), args.force)
    else:
        wardrobe = [c for c in previous["cards"] if c["series"] in wardrobe_ids]
        motion = {p["id"]: {k: p[k] for k in ("video", "poster", "still", "aspect")}
                  for p in previous.get("plates", []) if "video" in p}
    if args.wardrobe_only:
        manifest = {**previous, "rarities": RARITIES, "plates": manifest_plates(motion)}
        manifest["cards"] = attach_holo([c for c in previous["cards"] if c["series"] not in wardrobe_ids] + wardrobe)
        manifest["series"] = series_list(manifest["cards"])
        write_manifests(manifest)
        print(f"{len(wardrobe)} wardrobe cards, {len(motion)} plate videos")
        return

    if args.series and not args.cards_only:
        ap.error("--series requires --cards-only")
    if args.cards_only or args.emotes_only:
        manifest = previous
        selected = set(args.series or cat.CARD_SERIES)
        cards = ([c for c in manifest["cards"] if c["series"] not in selected] + build_cards(ctx, selected)
                 if args.cards_only else manifest["cards"])
        emotes, themes = manifest["emoteSets"], manifest["themes"]
        decor, accessories = manifest["decor"], manifest["accessories"]
    else:
        emotes = build_emotes(ctx)
        themes = build_themes(ctx)
        cards = build_cards(ctx)
        decor = []
        accessories = []
    if args.emotes_only or args.collection_src:
        additions = build_collection_emotes(Ctx(Path(args.collection_src or args.src), args.force))
        replaced = {s["id"] for s in additions}
        emotes = [s for s in emotes if s["id"] not in replaced] + additions
    elif not args.cards_only:
        collection_ids = {s[0] for s in cat.COLLECTION_EMOTE_SETS}
        emotes += [s for s in previous["emoteSets"] if s["id"] in collection_ids]
    # Listed last and in every mode, whatever the emote sets came from.
    emotes = listed_last(emotes)
    for t in themes:
        t["rarity"] = None if t["default"] else cat.THEME_RARITY

    cards = attach_holo([c for c in cards if c["series"] not in wardrobe_ids] + wardrobe)
    manifest = {
        "version": 4,
        "characters": cat.CHARACTERS,
        "rarities": RARITIES,
        "defaultTheme": cat.DEFAULT_THEME,
        "themes": themes,
        "series": series_list(cards),
        "cards": cards,
        "emoteSets": emotes,
        "decor": decor,
        "accessories": accessories,
        "starter": starter_items(emotes),
        "skins": cat.SKINS,
        "plates": manifest_plates(motion),
        "photocards": cat.PHOTOCARDS,
        "posters": cat.POSTERS,
    }
    from build_previews import build_emote_covers, build_pet_previews
    build_emote_covers(manifest)
    build_pet_previews()
    write_manifests(manifest)

    def tree_size(p: Path) -> int:
        return sum(f.stat().st_size for f in p.rglob("*") if f.is_file())

    biggest = max((f for r in (BUNDLE, PACKS) for f in r.rglob("*") if f.is_file()), key=lambda f: f.stat().st_size)
    print(f"bundled assets : {tree_size(BUNDLE) / 1e6:7.1f} MB")
    print(f"assets-packs   : {tree_size(PACKS) / 1e6:7.1f} MB")
    print(f"largest file   : {biggest.relative_to(ROOT)} {biggest.stat().st_size / 1e6:.1f} MB")
    print(f"{len(cards)} cards, {sum(len(s['emotes']) for s in emotes)} emotes, {len(themes)} themes, "
          f"{len(decor)} frames/badges, {len(accessories)} accessories")


if __name__ == "__main__":
    main()
