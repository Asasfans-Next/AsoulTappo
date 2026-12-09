"""The 排行 page's boards besides the collection board (Game.board), one row a save:

- link: the save's best 连连看 game settled this China week (from Monday 00:00 China time), by the prize it paid;
- ddz: dou dizhu games won among those settled this China week, fewer games first on a tie;
- posters: the hall of fame, the saves that finished each open poster puzzle, in the order they finished;
- checkin: the save's run of check-ins on days one after another, while it goes on (its last day today or yesterday,
  in the save's check-in time zone).

They follow the collection board's rules: a save whose loadout has board false is on none of them, and a server with
main-site accounts lists linked saves only; the caller masks the nicks. All of them are worked out together, from
reads on the statistics connection, at most every BOARD_SECONDS and again once the China day turns, so a week starts
on time. Only the asking save's own figures are read on each request."""
from __future__ import annotations

from concurrent.futures import Future
from datetime import date
from threading import Lock
from typing import TYPE_CHECKING, Any

from .economy import poster_start
from .game import BOARD_SECONDS, BOARD_SIZE, CHECKIN_TZ_MIN, GameError, _loadout_json, player_id_for
from .store import DAY_OFFSET, day_of, local_day

if TYPE_CHECKING:
    from .game import Game

# In the order the page shows them.
KINDS = ("link", "ddz", "posters", "checkin")
# Boards that start again every China week.
WEEKLY = frozenset({"link", "ddz"})
DAY = 86400


def week_start(now: float) -> float:
    """Monday 00:00 China time of the China week [now] falls in, as a Unix time. Day 0 (1970-01-01) was a Thursday."""
    days = int((now + DAY_OFFSET) // DAY)
    return (days - (days + 3) % 7) * DAY - DAY_OFFSET


def streak(checkins: list[tuple[str, float, int | None]], today: str) -> int:
    """The run of check-ins on days one after another at the start of [checkins] ((day, ts, tz), newest first), when it
    reaches [today] or yesterday. A check-in goes on from the one before when its day is that one's or the next; the
    first in a time zone after the China days (tz None) also when its day is next to the date the one before fell on in
    its zone (as RanksStore.checkin_streaks counts)."""
    if not checkins or (date.fromisoformat(today) - date.fromisoformat(checkins[0][0])).days > 1:
        return 0
    n = 1
    for (day, ts, tz), (after, _, after_tz) in zip(checkins[1:], checkins):
        gap = (date.fromisoformat(after) - date.fromisoformat(day)).days
        if gap > 1 and tz is None and after_tz is not None:
            gap = (date.fromisoformat(after) - date.fromisoformat(local_day(ts, after_tz))).days
        if gap > 1:
            break
        n += 1
    return n


def live_streaks(runs: list[tuple[str, int, float, str, int]], now: float) -> list[tuple[str, int, float]]:
    """(player id, days, when its first day was checked in) of each save's run among [runs] (RanksStore.checkin_streaks)
    that goes on at [now]: its last day is the save's own today or yesterday in its check-in time zone, or later (a
    day taken in a zone ahead of the one it keeps now). The latest, when two of a save's runs reach that far."""
    latest: dict[str, tuple[str, int, float, str, int]] = {}
    for run in runs:
        pid, last, zone = run[0], run[3], run[4]
        if last >= local_day(now - DAY, zone) and (pid not in latest or last > latest[pid][3]):
            latest[pid] = run
    return [run[:3] for run in latest.values()]


class Ranks:
    def __init__(self, game: Game) -> None:
        self.game = game
        self._data: dict[bool, dict[str, Any]] = {}
        self._lock = Lock()
        self._pending: dict[bool, Future[dict[str, Any]]] = {}

    def kinds(self) -> list[str]:
        """The boards this server has: the link and dou dizhu while the economy has them, posters while one is open."""
        m = self.game.manifest
        on = {"link": bool((m.park or {}).get("link")), "ddz": bool(m.ddz),
              "posters": bool(self._posters(self.game.now())), "checkin": True}
        return [k for k in KINDS if on[k]]

    def _posters(self, now: float) -> list[str]:
        """The posters open at [now], in the economy's order."""
        m = self.game.manifest
        return [pid for pid, cfg in m.poster_shelf.items() if pid in m.posters and poster_start(cfg["start"]) <= now]

    # --------------------------------------------------------------- working out
    def _work_out(self, require_account: bool) -> dict[str, Any]:
        """Every board, worked out at most every BOARD_SECONDS and again on a new China day. Requests that come while
        they are being worked out wait for that one, as Game._work_out_board does."""
        now = self.game.now()
        today = day_of(now)
        with self._lock:
            cached = self._data.get(require_account)
            if cached and cached["day"] == today and now - cached["at"] < BOARD_SECONDS:
                return cached
            pending = self._pending.get(require_account)
            refresh = pending is None
            if pending is None:
                pending = self._pending[require_account] = Future()
        if refresh:
            try:
                data = self._calculate(require_account, now)
            except Exception as exc:
                pending.set_exception(exc)
            else:
                with self._lock:
                    self._data[require_account] = data
                pending.set_result(data)
            finally:
                with self._lock:
                    del self._pending[require_account]
        return pending.result()

    def _calculate(self, require_account: bool, now: float) -> dict[str, Any]:
        g = self.game
        st = g.store
        since = week_start(now)
        hidden = st.hidden_board_saves(lambda raw: _loadout_json(raw).get("board") is False)
        # Linked saves only are read on a server with accounts (the store's [linked]); hidden ones are left out here.
        ranked: dict[str, list[tuple]] = {
            # The best prize, then who had it first.
            "link": sorted((r for r in st.link_bests(since, require_account) if r[0] not in hidden),
                           key=lambda r: (-r[1], r[3])),
            # Wins, then fewer games, then who had the last of those wins first.
            "ddz": sorted((r for r in st.ddz_records(since, require_account) if r[0] not in hidden),
                          key=lambda r: (-r[1], r[2], r[3])),
            # Days, then the run that started first. The read reaches back to the westmost zone's yesterday; each save's
            # run is then kept when it goes on in its own zone.
            "checkin": sorted((r for r in live_streaks(st.checkin_streaks(local_day(now - DAY, CHECKIN_TZ_MIN),
                                                                          require_account), now)
                               if r[0] not in hidden), key=lambda r: (-r[1], r[2])),
        }
        open_posters = self._posters(now)
        finished: dict[str, list[tuple[str, float]]] = {p: [] for p in open_posters}
        for poster, pid, done in st.poster_finishers(require_account):
            if poster in finished and pid not in hidden:
                finished[poster].append((pid, done))
        pids = list(dict.fromkeys([r[0] for rows in ranked.values() for r in rows[:BOARD_SIZE]]
                                  + [pid for rows in finished.values() for pid, _ in rows[:BOARD_SIZE]]))
        loadouts = {pid: _loadout_json(raw) for pid, raw in st.loadouts(pids).items()}
        room_nicks = st.room_nicks(pids)
        shown = {pid: g._shown_row(pid, loadouts.get(pid, {}), room_nicks) for pid in pids}
        top = {kind: list(enumerate(rows[:BOARD_SIZE], 1)) for kind, rows in ranked.items()}
        return {
            "at": now, "day": day_of(now), "since": since,
            "rows": {
                "link": [{**shown[r[0]], "rank": i, "value": r[1], "level": r[2]} for i, r in top["link"]],
                "ddz": [{**shown[r[0]], "rank": i, "value": r[1], "games": r[2]} for i, r in top["ddz"]],
                "checkin": [{**shown[r[0]], "rank": i, "value": r[1]} for i, r in top["checkin"]],
            },
            "hall": [{"id": poster, "count": len(rows), "rows": [{**shown[pid], "rank": i, "at": int(done)}
                                                                for i, (pid, done) in enumerate(rows[:BOARD_SIZE], 1)]}
                     for poster, rows in finished.items()],
            "rank": {kind: {r[0]: i for i, r in enumerate(rows, 1)} for kind, rows in ranked.items()},
            "places": {poster: {pid: i for i, (pid, _) in enumerate(rows, 1)} for poster, rows in finished.items()},
            "ids": {row["id"]: pid for pid, row in shown.items()},
        }

    # ------------------------------------------------------------------- calls
    def board(self, token: str, require_account: bool, kind: str) -> dict[str, Any]:
        """The top rows of board [kind] and the asking save's own figure and place; the place may lag a few minutes,
        as on the collection board. `since` is when a weekly board's week started (Unix seconds)."""
        if kind not in self.kinds():
            raise GameError("no_board", "这个服务器没有这个排行")
        data = self._work_out(require_account)
        g = self.game
        pid = player_id_for(token)
        # Only this save's own link matters here, as in Game.board; reading the loadout makes no save.
        linked = ({pid} if g.store.account_for_player(pid) else set()) if require_account else None
        off = g._listed(pid, _loadout_json(g.store.loadouts([pid]).get(pid, "")), linked)
        if kind == "posters":
            mine = g.store.poster_saves(pid)
            done = {poster: {"rank": places.get(pid), "at": int(mine[poster]["done"])}
                    for poster, places in data["places"].items() if mine.get(poster, {}).get("done")}
            return {"kind": kind, "posters": data["hall"], "me": {"off": off, "done": done}}
        me: dict[str, Any] = {"rank": data["rank"][kind].get(pid), "off": off}
        if kind == "link":
            best = g.store.link_best(pid, data["since"])
            me.update(value=best["prize"] if best else 0, level=best["level"] if best else None)
        elif kind == "ddz":
            wins, games = g.store.ddz_record(pid, data["since"], day_of(data["since"] - DAY))
            me.update(value=wins, games=games)
        else:
            history, zone = g.store.checkin_history(pid)
            me.update(value=streak(history, local_day(g.now(), zone)))
        return {"kind": kind, "since": int(data["since"]) if kind in WEEKLY else None,
                "rows": data["rows"][kind], "me": me}

    def find(self, bid: str, require_account: bool) -> str | None:
        """The save behind board id [bid] when it is on the top rows of one of these boards."""
        return self._work_out(require_account)["ids"].get(bid)
