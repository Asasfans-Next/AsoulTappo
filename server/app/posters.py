"""Poster puzzles (海报拼图): each poster of the economy's ``posters`` is a pool of its own, open from its ``start``
on and never closing. A pull costs ``price`` shards and gives one piece of the poster, a missing one or a repeat by
the rules of poster_deal.py; a repeat only counts towards the pity. Ten pulls are pulled one by one and stop when the
poster is whole, and only the pulls made are paid for. The whole poster is the item ``poster:<id>``, given once.

The pieces are kept apart from the items (poster_saves); see poster_deal.py for what the whole poster counts in."""
from __future__ import annotations

from typing import Any, Callable

from .economy import poster_start
from .game import Game, GameError, player_id_for
from .poster_deal import Poster, Progress, chance, empty_bits, encode, most_pulls, sure_count, sure_in
from .store import Store, day_of

# Shard ledger source and drop source of the pulls and of the whole poster.
SOURCE = "poster"
# The drops log's rarity of a whole poster.
RARITY = "poster"
PULLS = (1, 10)


class Posters:
    def __init__(self, game: Callable[[], Game]) -> None:
        # The game may be replaced (tests), so it is looked up on every call, as in Photocards.
        self._game = game

    @property
    def game(self) -> Game:
        return self._game()

    def _open(self, now: float) -> dict[str, tuple[Poster, dict[str, Any]]]:
        """The posters open at [now], in the economy's order, with their settings."""
        posters = self.game.manifest.posters
        return {pid: (posters[pid], cfg) for pid, cfg in self.game.manifest.poster_shelf.items()
                if pid in posters and poster_start(cfg["start"]) <= now}

    # ------------------------------------------------------------------ views
    @staticmethod
    def _progress(row: dict[str, Any] | None, poster: Poster) -> tuple[Progress, float]:
        if row is None:
            return Progress(empty_bits(poster.pieces), 0, 0, 0), 0.0
        return Progress(bytearray(row["bits"]), row["have"], row["dry"], row["pulls"]), row["done"]

    @staticmethod
    def _poster_view(poster: Poster, cfg: dict[str, Any], mine: Progress) -> dict[str, Any]:
        n, sure = poster.pieces, sure_count(poster.pieces, cfg["sure"])
        return {"have": mine.have, "bits": encode(mine.bits), "dry": mine.dry, "pulls": mine.pulls,
                "done": mine.have >= n,
                "chance": chance(n, sure, cfg["pity"], mine.have, mine.dry),
                "sureIn": sure_in(n, sure, cfg["pity"], mine.have, mine.dry)}

    def _view(self, st: Store, pid: str, now: float) -> dict[str, Any]:
        rows = st.poster_saves(pid)
        return {sid: self._poster_view(poster, cfg, self._progress(rows.get(sid), poster)[0])
                for sid, (poster, cfg) in self._open(now).items()}

    # ------------------------------------------------------------------ calls
    def state(self, token: str) -> dict[str, Any]:
        """The status and the save's progress on every open poster (`posters`), as they are at one moment."""
        g = self.game
        with g.store.lock:
            return {**g.status(token), "posters": self._view(g.store, player_id_for(token), g.now())}

    def pull(self, token: str, poster_id: str, n: int, price: int) -> dict[str, Any]:
        """[n] (1 or 10) pulls on the open poster [poster_id] at the price the client showed ([price]): another price
        is refused, as is a poster already whole. Stops when the poster is whole; only the pulls made are paid."""
        if n not in PULLS:
            raise GameError("bad_count", "一次只能抽一张或十张")
        g = self.game
        pid = player_id_for(token)
        with g.store.transaction() as st:
            now = g.now()
            found = self._open(now).get(poster_id)
            if found is None:
                raise GameError("no_poster", "没有这张海报")
            poster, cfg = found
            if price != cfg["price"]:
                raise GameError("price_changed", "价格已更新")
            pieces, sure, pity = poster.pieces, sure_count(poster.pieces, cfg["sure"]), cfg["pity"]
            mine, done_at = self._progress(st.poster_save(pid, poster_id), poster)
            if mine.have >= pieces:
                raise GameError("poster_done", "这张海报已经拼好了")
            p = st.get_player(pid, now)
            # A ten-pull needs no more than the pulls the poster can still take.
            if p["shards"] < cfg["price"] * min(n, most_pulls(pieces, sure, pity, mine.have, mine.dry)):
                raise GameError("no_shards", "碎片不足")
            pulls = []
            while len(pulls) < n and mine.have < pieces:
                piece, fresh = mine.pull(pieces, sure, pity, g.rng)
                pulls.append({"piece": piece, "fresh": fresh})
            cost = cfg["price"] * len(pulls)
            whole = mine.have >= pieces
            st.update_player(pid, shards=p["shards"] - cost)
            st.add_ledger(pid, day_of(now), SOURCE, -cost, len(pulls))
            st.set_poster_save(pid, poster_id, mine.bits, mine.have, mine.dry, mine.pulls, now if whole else done_at)
            if whole:
                held = poster.item in st.owned(pid)
                if not held:
                    st.add_item(pid, poster.item, now)
                st.log_drop(pid, poster.item, RARITY, not held, now, SOURCE)
            view = self._poster_view(poster, cfg, mine)
        out = {**g.status(token), "poster": view, "pulls": pulls, "done": whole}
        if whole:
            out["item"] = poster.item
        return out
