"""Store methods of the 排行 page's boards besides the collection board (ranks.py). The whole-table reads run on the
statistics connection (_reading), so player requests do not wait for them; the reads of one save run under _lock."""
from __future__ import annotations

from typing import Any

from .store_photo import _StoreState

# Only saves bound to a main-site account, for a board on a server with accounts.
_LINKED = " AND {col} IN (SELECT player_id FROM account_links)"


def _only(linked: bool, col: str) -> str:
    return _LINKED.format(col=col) if linked else ""


class RanksStore(_StoreState):
    # ------------------------------------------------------------ every save
    def link_bests(self, since: float, linked: bool = False) -> list[tuple[str, int, int, float]]:
        """(player id, prize, level, when it was settled) of each save's best 连连看 game settled since [since] that
        paid: the highest prize, the earliest of those. Read on the park_link_paid index alone."""
        with self._reading() as db:
            cursor = db.execute(
                "SELECT player_id, prize, level, settled_at FROM ("
                "SELECT player_id, prize, level, settled_at, ROW_NUMBER() OVER ("
                "PARTITION BY player_id ORDER BY prize DESC, settled_at) AS n "
                f"FROM park_link WHERE settled_at >= ? AND prize > 0{_only(linked, 'player_id')}) WHERE n = 1",
                (since,))
            cursor.row_factory = None
            return cursor.fetchall()

    def ddz_records(self, since: float, linked: bool = False) -> list[tuple[str, int, int, float]]:
        """(player id, wins, games, when its last win was settled) of each save with a win among the dou dizhu games
        settled since [since]. Refunded and open games count nothing."""
        with self._reading() as db:
            cursor = db.execute(
                "SELECT s.player_id, SUM(s.delta > 0) AS wins, COUNT(*), MAX(CASE WHEN s.delta > 0 THEN g.settled END) "
                "FROM ddz_games g JOIN ddz_seats s ON s.game_id = g.id "
                f"WHERE g.state = 'settled' AND g.settled >= ?{_only(linked, 's.player_id')} "
                "GROUP BY s.player_id HAVING wins > 0", (since,))
            cursor.row_factory = None
            return cursor.fetchall()

    def checkin_streaks(self, since_day: str, linked: bool = False) -> list[tuple[str, int, float, str, int]]:
        """(player id, days, when its first day was checked in, its last day, the save's check-in time zone) of each
        save's run of check-ins on days one after another that reaches [since_day] or later (Ranks keeps the run that
        goes on in the save's own zone). As ranks.streak counts, a check-in goes on from the one before when its day is
        that one's or the next: a date west of China may hold the last China day's check-in and the first in a zone,
        each a day of its own there, and both count. The first in a zone after the China days also goes on when its
        day is the one after the date the check-in before fell on in its zone, as checkin_due in game.py compares
        them."""
        with self._reading() as db:
            cursor = db.execute(
                "SELECT r.player_id, COUNT(*), MIN(r.ts), MAX(r.day), p.checkin_tz FROM ("
                "SELECT player_id, day, ts, SUM(brk) OVER (PARTITION BY player_id ORDER BY day, ts) AS run FROM ("
                "SELECT player_id, day, ts, CASE "
                "WHEN julianday(day) - julianday(LAG(day) OVER w) <= 1 THEN 0 "
                "WHEN tz IS NOT NULL AND LAG(tz) OVER w IS NULL "
                "AND julianday(day) - julianday(date(LAG(ts) OVER w, 'unixepoch', tz || ' minutes')) <= 1 THEN 0 "
                "ELSE 1 END AS brk FROM checkins "
                f"WHERE player_id IN (SELECT player_id FROM checkins WHERE day >= ?){_only(linked, 'player_id')} "
                "WINDOW w AS (PARTITION BY player_id ORDER BY day, ts))) r "
                "JOIN players p ON p.id = r.player_id "
                "GROUP BY r.player_id, r.run HAVING MAX(r.day) >= ?", (since_day, since_day))
            cursor.row_factory = None
            return cursor.fetchall()

    def poster_finishers(self, linked: bool = False) -> list[tuple[str, str, float]]:
        """(poster, player id, when it was whole) of every whole poster, by poster, then in the order they were done."""
        with self._reading() as db:
            cursor = db.execute(
                f"SELECT poster, player_id, done FROM poster_saves WHERE done > 0{_only(linked, 'player_id')} "
                "ORDER BY poster, done")
            cursor.row_factory = None
            return cursor.fetchall()

    # -------------------------------------------------------------- one save
    def link_best(self, pid: str, since: float) -> dict[str, Any] | None:
        """{prize, level} of the save's best 连连看 game settled since [since] that paid, as link_bests picks it."""
        with self._lock:
            row = self._db.execute(
                "SELECT prize, level FROM park_link WHERE player_id = ? AND settled_at >= ? AND prize > 0 "
                "ORDER BY prize DESC, settled_at LIMIT 1", (pid, since)).fetchone()
        return dict(row) if row else None

    def ddz_record(self, pid: str, since: float, since_day: str) -> tuple[int, int]:
        """(wins, games) of the save in dou dizhu games settled since [since]. [since_day]: a China day no later than
        the one [since] falls on, which keeps the read to the save's seats from then on (a seat's day is the day its
        deposit was taken)."""
        with self._lock:
            row = self._db.execute(
                "SELECT COALESCE(SUM(s.delta > 0), 0), COUNT(*) FROM ddz_seats s JOIN ddz_games g ON g.id = s.game_id "
                "WHERE s.player_id = ? AND s.day >= ? AND g.state = 'settled' AND g.settled >= ?",
                (pid, since_day, since)).fetchone()
        return row[0], row[1]

    def checkin_history(self, pid: str) -> tuple[list[tuple[str, float, int | None]], int]:
        """The save's check-ins, (day, ts, tz) newest first, and its check-in time zone (480 for no save)."""
        with self._lock:
            rows = self._db.execute("SELECT day, ts, tz FROM checkins WHERE player_id = ? ORDER BY day DESC, ts DESC",
                                    (pid,)).fetchall()
            zone = self._db.execute("SELECT checkin_tz FROM players WHERE id = ?", (pid,)).fetchone()
        return [tuple(r) for r in rows], zone[0] if zone else 480
