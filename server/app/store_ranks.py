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

    def checkin_streaks(self, since_day: str, linked: bool = False) -> list[tuple[str, int, float]]:
        """(player id, days, when its first day was checked in) of each save's run of check-ins on days one after
        another that reaches [since_day] or later. A run is the days whose date less their place in the save's
        check-ins is one number."""
        with self._reading() as db:
            cursor = db.execute(
                "SELECT player_id, COUNT(*), MIN(ts) FROM ("
                "SELECT player_id, day, ts, julianday(day) - ROW_NUMBER() OVER ("
                "PARTITION BY player_id ORDER BY day) AS run FROM checkins "
                f"WHERE player_id IN (SELECT player_id FROM checkins WHERE day >= ?){_only(linked, 'player_id')}) "
                "GROUP BY player_id, run HAVING MAX(day) >= ?", (since_day, since_day))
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

    def checkin_days(self, pid: str) -> list[str]:
        """The save's check-in days, newest first."""
        with self._lock:
            rows = self._db.execute("SELECT day FROM checkins WHERE player_id = ? ORDER BY day DESC", (pid,)).fetchall()
        return [r[0] for r in rows]
