"""SQLite attendance, earned ticket faces and notification acknowledgements."""
from __future__ import annotations

import json
import sqlite3
from contextlib import AbstractContextManager
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .tickets import TicketEvent


def _ticket(row: sqlite3.Row) -> dict:
    from .store import day_of

    return {"eventId": row["event_id"], "date": day_of(row["event_start"]), "memberIds": json.loads(row["member_ids"]),
            "type": row["kind"], "title": row["title"], "watchedSeconds": row["watched_seconds"],
            "earnedAt": row["earned_at"], "makeup": bool(row["makeup"]), "startAt": row["event_start"]}


class TicketStore:
    _db: sqlite3.Connection
    _unread_ticket_players: set[str]

    def _reading(self) -> AbstractContextManager[sqlite3.Connection]: ...

    def transaction(self, *, immediate: bool = False) -> AbstractContextManager: ...

    def _set_ticket_unread(self, pid: str, unread: bool) -> None: ...

    def count_ticket(self, pid: str, event: TicketEvent, now: int, seconds: int, threshold: int) -> None:
        """Within the presence transaction, carry progress for the same start (tickets.same_start) and preserve earned
        faces."""
        from .tickets import MOVED_START_SECONDS

        row = self._db.execute("""
            INSERT INTO live_tickets (player_id, event_id, watched_seconds, earned_at, event_start,
                                      member_ids, kind, title)
            VALUES (:pid, :event, :seconds, CASE WHEN :seconds >= :threshold THEN :now END, :start,
                    CASE WHEN :seconds >= :threshold THEN :members END,
                    CASE WHEN :seconds >= :threshold THEN :kind END,
                    CASE WHEN :seconds >= :threshold THEN :title END)
            ON CONFLICT (player_id, event_id) DO UPDATE SET
                (watched_seconds, earned_at, event_start, member_ids, kind, title) = (
                    SELECT total, COALESCE(live_tickets.earned_at, CASE WHEN total >= :threshold THEN :now END),
                           CASE WHEN live_tickets.earned_at IS NULL THEN :start ELSE live_tickets.event_start END,
                           CASE WHEN live_tickets.earned_at IS NOT NULL THEN live_tickets.member_ids
                                WHEN total >= :threshold THEN :members END,
                           CASE WHEN live_tickets.earned_at IS NOT NULL THEN live_tickets.kind
                                WHEN total >= :threshold THEN :kind END,
                           CASE WHEN live_tickets.earned_at IS NOT NULL THEN live_tickets.title
                                WHEN total >= :threshold THEN :title END
                    FROM (SELECT :seconds + CASE
                              WHEN live_tickets.earned_at IS NOT NULL
                                   OR live_tickets.event_start BETWEEN :start AND :start + :moved
                              THEN live_tickets.watched_seconds ELSE 0 END AS total)
                )
            RETURNING earned_at = :now AND seen_at IS NULL
            """, {"pid": pid, "event": event.id, "seconds": seconds, "threshold": threshold, "now": now,
                  "start": event.start, "moved": MOVED_START_SECONDS, "members": json.dumps(event.members),
                  "kind": event.kind, "title": event.title}
        ).fetchone()
        if row[0]:
            self._set_ticket_unread(pid, True)

    def earned_tickets(self, pid: str) -> list[dict]:
        with self._reading() as db:
            rows = db.execute("SELECT * FROM live_tickets WHERE player_id = ? AND earned_at IS NOT NULL "
                              "ORDER BY event_start DESC, earned_at DESC, event_id", (pid,)).fetchall()
        return [_ticket(row) for row in rows]

    def ticket_progress(self, pid: str, event_ids: list[str]) -> dict[str, tuple[int, int]]:
        """Attendance not yet earned for [event_ids]: event id to (watched seconds, the start they were counted for)."""
        if not event_ids:
            return {}
        marks = ",".join("?" * len(event_ids))
        with self._reading() as db:
            rows = db.execute(f"SELECT event_id, watched_seconds, event_start FROM live_tickets WHERE player_id = ? "
                              f"AND earned_at IS NULL AND event_id IN ({marks})", (pid, *event_ids)).fetchall()
        return {row["event_id"]: (row["watched_seconds"], row["event_start"]) for row in rows}

    def unseen_tickets(self, pid: str) -> list[dict]:
        if pid not in self._unread_ticket_players:
            return []
        with self._reading() as db:
            rows = db.execute("SELECT * FROM live_tickets WHERE player_id = ? AND earned_at IS NOT NULL "
                              "AND seen_at IS NULL ORDER BY earned_at, event_id LIMIT 5", (pid,)).fetchall()
        return [_ticket(row) for row in rows]

    def see_ticket(self, pid: str, event_id: str, now: int) -> None:
        with self.transaction():
            changed = self._db.execute("UPDATE live_tickets SET seen_at = ? WHERE player_id = ? AND event_id = ? "
                                       "AND earned_at IS NOT NULL AND seen_at IS NULL", (now, pid, event_id)).rowcount
            if changed and self._db.execute("SELECT 1 FROM live_tickets WHERE player_id = ? AND earned_at IS NOT NULL "
                                            "AND seen_at IS NULL LIMIT 1", (pid,)).fetchone() is None:
                self._set_ticket_unread(pid, False)

    def issue_makeup_ticket(self, pid: str, event: TicketEvent, now: int) -> dict | None:
        """Called inside the purchase transaction. Keep any attendance the save already logged."""
        result = self._db.execute("""
            INSERT INTO live_tickets (player_id, event_id, watched_seconds, earned_at, seen_at, event_start,
                                      member_ids, kind, title, makeup)
            VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 1)
            ON CONFLICT (player_id, event_id) DO UPDATE SET earned_at=excluded.earned_at, seen_at=excluded.seen_at,
                watched_seconds=CASE WHEN live_tickets.event_start = excluded.event_start THEN watched_seconds ELSE 0 END,
                event_start=excluded.event_start, member_ids=excluded.member_ids, kind=excluded.kind,
                title=excluded.title, makeup=1
            WHERE live_tickets.earned_at IS NULL
            """, (pid, event.id, now, now, event.start, json.dumps(event.members), event.kind, event.title))
        if not result.rowcount:
            return None
        return _ticket(self._db.execute("SELECT * FROM live_tickets WHERE player_id = ? AND event_id = ?",
                                        (pid, event.id)).fetchone())
