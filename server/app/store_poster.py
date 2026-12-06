"""Store methods for poster puzzles (posters.py)."""
from __future__ import annotations

from typing import Any

from .store_photo import _StoreState


class PosterStore(_StoreState):
    def poster_saves(self, pid: str) -> dict[str, dict[str, Any]]:
        """The save's progress by poster, of those it pulled from: {bits, have, dry, pulls, done} each, bits as bytes
        and done the time it was whole (0 until then)."""
        with self._lock:
            rows = self._db.execute("SELECT poster, bits, have, dry, pulls, done FROM poster_saves WHERE player_id = ?",
                                    (pid,)).fetchall()
        return {r["poster"]: {k: r[k] for k in ("bits", "have", "dry", "pulls", "done")} for r in rows}

    def poster_save(self, pid: str, poster: str) -> dict[str, Any] | None:
        """The save's progress on [poster] (as in poster_saves); None before its first pull."""
        with self._lock:
            row = self._db.execute("SELECT bits, have, dry, pulls, done FROM poster_saves "
                                   "WHERE player_id = ? AND poster = ?", (pid, poster)).fetchone()
        return dict(row) if row else None

    def set_poster_save(self, pid: str, poster: str, bits: bytes, have: int, dry: int, pulls: int,
                        done: float) -> None:
        """In the caller's transaction, which takes the shards for the pulls."""
        with self._lock:
            self._db.execute(
                "INSERT INTO poster_saves (player_id, poster, bits, have, dry, pulls, done) "
                "VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(player_id, poster) DO UPDATE SET bits = excluded.bits, "
                "have = excluded.have, dry = excluded.dry, pulls = excluded.pulls, done = excluded.done",
                (pid, poster, bytes(bits), have, dry, pulls, done))
            self._commit()
