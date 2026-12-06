"""Poster puzzles (海报拼图): the posters of the manifest and the rules of a pull, without storage (posters.py).

A poster is cut into cols × rows pieces, numbered row by row from the top left. Each pull gives one piece: for the
first ``sure_count`` = ceil(N × sure) pieces always one the save lacks; after ``pity`` repeats in a row the next one
too; otherwise a missing piece at (N − have) / (N − sure_count). A missing piece is any of them evenly; a repeat is any
held piece evenly. The pieces a save holds are a string of N bits: piece i is bit i % 8 of byte i // 8.

The whole poster is the item ``poster:<id>``. It is kept with the other items of a save but is not in Manifest.items:
it is in no resonance pool, no album total, and is not crafted; the collection board counts it (Game.board_points) at
the pulls a poster takes on average (expected_pulls).
"""
from __future__ import annotations

import base64
import math
import re
from dataclasses import dataclass
from typing import Any

from .cards import Rng

PREFIX = "poster:"
#: A poster's id, as the contract has it: small letters, digits, - and _, starting with a letter or a digit.
ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,27}")
SIGN_KEYS = ("series", "member", "box")


@dataclass(frozen=True)
class Poster:
    id: str
    cols: int
    rows: int

    @property
    def pieces(self) -> int:
        return self.cols * self.rows

    @property
    def item(self) -> str:
        return PREFIX + self.id


def _whole(value: Any) -> bool:
    return not isinstance(value, bool) and isinstance(value, int) and value > 0


def load(raw: Any) -> dict[str, Poster]:
    """The manifest's posters by id; refuses one that could not be pieced together or signed."""
    out: dict[str, Poster] = {}
    for entry in raw or []:
        pid = entry.get("id") if isinstance(entry, dict) else None
        if not isinstance(pid, str) or not ID.fullmatch(pid):
            raise ValueError(f"posters: {pid!r} is not an id of small letters, digits, - and _")
        if pid in out:
            raise ValueError(f"posters: {pid} is listed twice")
        for key in ("cols", "rows", "width", "height"):
            if not _whole(entry.get(key)):
                raise ValueError(f"posters: {pid}.{key} must be a whole number of 1 or more, not {entry.get(key)!r}")
        for key in ("image", "thumb"):
            if not isinstance(entry.get(key), str) or not entry[key]:
                raise ValueError(f"posters: {pid}.{key} must name a file")
        signs = entry.get("signs")
        if not isinstance(signs, list):
            raise ValueError(f"posters: {pid}.signs must be a list")
        for i, sign in enumerate(signs):
            if not isinstance(sign, dict) or any(k not in sign for k in SIGN_KEYS):
                raise ValueError(f"posters: {pid}.signs[{i}] must have {', '.join(SIGN_KEYS)}")
            if not all(isinstance(sign[k], str) and sign[k] for k in ("series", "member")):
                raise ValueError(f"posters: {pid}.signs[{i}] must name a series and a member")
            box = sign["box"]
            if (not isinstance(box, list) or len(box) != 4
                    or not all(not isinstance(v, bool) and isinstance(v, (int, float)) for v in box)
                    or box[2] <= 0 or box[3] <= 0):
                raise ValueError(f"posters: {pid}.signs[{i}].box must be [left, top, width, height] with a size")
        out[pid] = Poster(pid, entry["cols"], entry["rows"])
    return out


# ------------------------------------------------------------------ rules
def sure_count(pieces: int, sure: float) -> int:
    """The pieces every pull of which is a missing one."""
    return math.ceil(pieces * sure)


def chance(pieces: int, sure: int, pity: int, have: int, dry: int) -> float:
    """The chance that the next pull gives a missing piece, [sure] being sure_count; 0 once the poster is whole."""
    if have >= pieces:
        return 0.0
    if have < sure or dry >= pity:
        return 1.0
    return (pieces - have) / (pieces - sure)


def sure_in(pieces: int, sure: int, pity: int, have: int, dry: int) -> int:
    """How many pulls from now one gives a missing piece for certain; 0 once the poster is whole. At [sure] pieces the
    chance is (N − sure) / (N − sure), so the next pull is certain too."""
    if have >= pieces:
        return 0
    if have <= sure:
        return 1
    return pity + 1 - dry


def most_pulls(pieces: int, sure: int, pity: int, have: int, dry: int) -> int:
    """The most pulls the poster can still take to be whole."""
    if have >= pieces:
        return 0
    # The pieces up to and with the [sure]-th one come one a pull: at [sure] pieces held the chance is 1 too.
    certain = max(0, min(pieces - have, sure + 1 - have))
    left = pieces - have - certain
    if not left:
        return certain
    # Each piece after the certain ones takes pity + 1 pulls at worst; the next one fewer by the repeats so far.
    return certain + left * (pity + 1) - (dry if not certain else 0)


def expected_pulls(pieces: int, sure: float, pity: int) -> float:
    """The pulls a whole poster takes on average: one each for the certain pieces, and for each piece after them
    the sum over k = 0..pity of (1 − p)^k, the chance that the k + 1-th pull since the last piece is needed."""
    certain = sure_count(pieces, sure)
    total = float(certain)
    for have in range(certain, pieces):
        miss = 1 - (pieces - have) / (pieces - certain)
        total += sum(miss ** k for k in range(pity + 1))
    return total


def board_points(pieces: int, sure: float, pity: int) -> int:
    """A whole poster's collection-score points: its expected pulls, rounded half up (1 point is about 1 draw)."""
    return math.floor(expected_pulls(pieces, sure, pity) + 0.5)


# ------------------------------------------------------------------ the pieces a save holds
def empty_bits(pieces: int) -> bytearray:
    return bytearray((pieces + 7) // 8)


def has(bits: bytes | bytearray, piece: int) -> bool:
    return bool(bits[piece // 8] >> (piece % 8) & 1)


def encode(bits: bytes | bytearray) -> str:
    return base64.b64encode(bytes(bits)).decode("ascii")


def _pick(choices: list[int], rng: Rng) -> int:
    return choices[min(int(rng.random() * len(choices)), len(choices) - 1)]


@dataclass
class Progress:
    """A save's progress on one poster; pull() changes it in place."""
    bits: bytearray
    have: int
    dry: int
    pulls: int

    def pull(self, pieces: int, sure: int, pity: int, rng: Rng) -> tuple[int, bool]:
        """One pull on a poster that is not whole yet: (piece, fresh)."""
        if self.have >= pieces:
            raise ValueError("the poster is whole")
        if self.have < sure or self.dry >= pity:
            fresh = True
        else:
            fresh = rng.random() < (pieces - self.have) / (pieces - sure)
        piece = _pick([i for i in range(pieces) if has(self.bits, i) != fresh], rng)
        if fresh:
            self.bits[piece // 8] |= 1 << (piece % 8)
            self.have += 1
            self.dry = 0
        else:
            self.dry += 1
        self.pulls += 1
        return piece, fresh
