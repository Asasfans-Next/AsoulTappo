#!/usr/bin/env python3
"""Generate the panel's bundled fonts and halftone pattern.

Usage:
    python scripts/build_ui_assets.py --noto <NotoSansSC[wght].ttf>

The font step needs `pip install fonttools brotli`. It splits the whole of Noto Sans SC (weights 400 to 800) into
slices that the web view loads by `unicode-range` as text needs them: first the characters of the UI, then the rest
of GB2312, then everything else in blocks. Every character the font has is covered, so text from outside (broadcast
titles, nicknames) never falls back to the system font. Re-running after adding UI text is optional: it only moves
the new characters into the first slice, which every window loads anyway.
"""
from __future__ import annotations

import argparse
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLIENT = ROOT / "client"
FONT_DIR = CLIENT / "src/assets/fonts"
SLICE_DIR = FONT_DIR / "noto-sc"
SLICE_CSS = FONT_DIR / "noto-sc.css"
# Characters a slice of the rest holds at most, by code point: a few hundred KB each.
BLOCK = 2400
HALFTONE_OUT = CLIENT / "src/assets/patterns/halftone.svg"

NON_ASCII = re.compile(r"[^\x00-\x7f]")
TEXT_WEIGHTS = (400, 400, 800)


def ui_text() -> str:
    """Printable ASCII plus every non-ASCII character in the client source and catalog, in the server source,
    whose refusal messages the client shows as they come, and in the example economy file."""
    chars = {chr(c) for c in range(0x20, 0x7f)}
    for path in (CLIENT / "src").rglob("*"):
        if path.suffix in {".vue", ".ts", ".json", ".md"} and not path.name.endswith(".test.ts"):
            chars.update(NON_ASCII.findall(path.read_text(encoding="utf-8")))
    for path in (ROOT / "server" / "app").rglob("*.py"):
        chars.update(NON_ASCII.findall(path.read_text(encoding="utf-8")))
    # Names the client shows as the server gives them: the example economy's maps and pools.
    chars.update(NON_ASCII.findall((ROOT / "server" / "economy.example.json").read_text(encoding="utf-8")))
    return "".join(sorted(chars))


def gb2312() -> set[str]:
    """The 6763 hanzi of GB2312, the common ones in titles and names."""
    rows = [(r, c) for r in range(0xB0, 0xF8) for c in range(0xA1, 0xFF) if not (r == 0xD7 and c > 0xF9)]
    return {bytes(rc).decode("gb2312") for rc in rows}


# Punctuation and symbols CJK text runs with: Latin-1, general punctuation, arrows, enclosed numbers, shapes, CJK
# symbols, full width forms.
COMMON = [(0xA0, 0xFF), (0x2000, 0x206F), (0x2190, 0x21FF), (0x2460, 0x24FF), (0x25A0, 0x26FF), (0x3000, 0x303F),
          (0xFF00, 0xFFEF)]


def ranges(codes: list[int]) -> str:
    """`codes` as a CSS unicode-range, consecutive code points joined."""
    out: list[str] = []
    codes = sorted(codes)
    start = prev = codes[0]
    for c in codes[1:] + [None]:
        if c is not None and c == prev + 1:
            prev = c
            continue
        out.append(f"U+{start:X}" if start == prev else f"U+{start:X}-{prev:X}")
        if c is not None:
            start = prev = c
    return ", ".join(out)


def write_font(font, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(out)


def build_fonts(src: Path) -> None:
    import io

    from fontTools.subset import Options, Subsetter
    from fontTools.ttLib import TTFont
    from fontTools.varLib.instancer import instantiateVariableFont

    whole = instantiateVariableFont(TTFont(src), {"wght": TEXT_WEIGHTS})
    raw = io.BytesIO()
    whole.save(raw)
    have = set(whole.getBestCmap())

    ui = {ord(c) for c in ui_text()} & have
    common = ({ord(c) for c in gb2312()} | {c for lo, hi in COMMON for c in range(lo, hi + 1)}) & have - ui
    rest = sorted(have - ui - common)
    slices = [("ui", sorted(ui)), ("common", sorted(common))]
    slices += [(f"{n + 1:02d}", rest[i:i + BLOCK]) for n, i in enumerate(range(0, len(rest), BLOCK))]

    for old in SLICE_DIR.glob("*.woff2"):
        old.unlink()
    (FONT_DIR / "NotoSansSC-subset.woff2").unlink(missing_ok=True)
    faces = []
    total = 0
    for name, codes in slices:
        font = TTFont(io.BytesIO(raw.getvalue()))
        subsetter = Subsetter(Options(hinting=False, layout_features=["*"]))
        subsetter.populate(unicodes=codes)
        subsetter.subset(font)
        out = SLICE_DIR / f"NotoSansSC-{name}.woff2"
        write_font(font, out)
        total += out.stat().st_size
        print(f"{out.relative_to(ROOT)}: {len(codes)} characters, {out.stat().st_size / 1024:.0f} KB")
        faces.append(
            "@font-face {\n"
            '  font-family: "Noto Sans SC";\n'
            "  font-weight: 400 800;\n"
            f'  src: url("./noto-sc/{out.name}") format("woff2");\n'
            "  font-display: swap;\n"
            f"  unicode-range: {ranges(codes)};\n"
            "}\n")
    head = ("/* Noto Sans SC in slices, loaded as text needs them (scripts/build_ui_assets.py writes this file). "
            "OFL-1.1, see LICENSE-NotoSansSC.txt. */\n")
    SLICE_CSS.write_text(head + "".join(faces), encoding="utf-8")
    print(f"{len(slices)} slices, {total / 1024 / 1024:.1f} MB; {SLICE_CSS.relative_to(ROOT)}")


def halftone(cols: int = 20, rows: int = 10, pitch: float = 14.0, max_r: float = 2.4) -> None:
    """Sparse staggered dots growing toward the bottom edge; used as a CSS mask, so any color works.

    Keep the gaps around three dot diameters: tight clusters of round dots read as trypophobic.
    """
    HALFTONE_OUT.parent.mkdir(parents=True, exist_ok=True)
    width, height = cols * pitch, rows * pitch
    parts = []
    for row in range(rows):
        radius = round(max_r * ((row + 1) / rows) ** 1.2, 2)
        if radius < 0.25:
            continue
        y = (row + 0.5) * pitch
        offset = pitch / 2 if row % 2 else 0
        for col in range(cols + 1):
            x = col * pitch + offset
            parts.append(f"M{x - radius:g} {y:g}a{radius:g} {radius:g} 0 1 0 {radius * 2:g} 0a{radius:g} {radius:g} 0 1 0 {-radius * 2:g} 0")
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:g} {height:g}" '
        f'width="{width:g}" height="{height:g}"><path d="{"".join(parts)}"/></svg>\n'
    )
    HALFTONE_OUT.write_text(svg, encoding="utf-8")
    print(f"{HALFTONE_OUT.relative_to(ROOT)}: {len(svg) / 1024:.0f} KB")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--noto", type=Path, help="path to the NotoSansSC[wght].ttf variable font; omit to skip the font step")
    args = parser.parse_args()
    if args.noto:
        build_fonts(args.noto)
    halftone()


if __name__ == "__main__":
    main()
