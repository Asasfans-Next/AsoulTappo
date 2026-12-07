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
            "earnedAt": row["earned_at"], "makeup": bool(row["makeup"])}


class TicketStore:
    _db: sqlite3.Connection

    def _reading(self) -> AbstractContextManager[sqlite3.Connection]: ...

    def transaction(self, *, immediate: bool = False) -> AbstractContextManager: ...

    def count_ticket(self, pid: str, event: TicketEvent, now: int, threshold: int) -> None:
        """Called within the presence transaction."""
        from .tickets import heartbeat_seconds

        row = self._db.execute("SELECT * FROM live_tickets WHERE player_id = ? AND event_id = ?",
                               (pid, event.id)).fetchone()
        last = row["last_counted_at"] if row else None
        if last is not None and now <= last:
            return
        watched = (row["watched_seconds"] if row else 0) + heartbeat_seconds(last, now, event.start)
        if (row is None or row["earned_at"] is None) and watched >= threshold:
            self._db.execute("""
                INSERT INTO live_tickets (player_id, event_id, watched_seconds, last_counted_at,
                                          earned_at, event_start, member_ids, kind, title)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (player_id, event_id) DO UPDATE SET watched_seconds=excluded.watched_seconds,
                    last_counted_at=excluded.last_counted_at, earned_at=excluded.earned_at,
                    event_start=excluded.event_start, member_ids=excluded.member_ids,
                    kind=excluded.kind, title=excluded.title
                """, (pid, event.id, watched, now, now, event.start, json.dumps(event.members), event.kind, event.title))
        else:
            self._db.execute("""
                INSERT INTO live_tickets (player_id, event_id, watched_seconds, last_counted_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (player_id, event_id) DO UPDATE SET watched_seconds=excluded.watched_seconds,
                    last_counted_at=excluded.last_counted_at
                """, (pid, event.id, watched, now))

    def earned_tickets(self, pid: str) -> list[dict]:
        with self._reading() as db:
            rows = db.execute("SELECT * FROM live_tickets WHERE player_id = ? AND earned_at IS NOT NULL "
                              "ORDER BY event_start DESC, earned_at DESC, event_id", (pid,)).fetchall()
        return [_ticket(row) for row in rows]

    def unseen_tickets(self, pid: str) -> list[dict]:
        with self._reading() as db:
            rows = db.execute("SELECT * FROM live_tickets WHERE player_id = ? AND earned_at IS NOT NULL "
                              "AND seen_at IS NULL ORDER BY earned_at, event_id", (pid,)).fetchall()
        return [_ticket(row) for row in rows]

    def see_ticket(self, pid: str, event_id: str, now: int) -> None:
        with self.transaction():
            self._db.execute("UPDATE live_tickets SET seen_at = ? WHERE player_id = ? AND event_id = ? "
                             "AND earned_at IS NOT NULL AND seen_at IS NULL", (now, pid, event_id))

    def issue_makeup_ticket(self, pid: str, event: TicketEvent, now: int) -> dict | None:
        """Called inside the purchase transaction. Keep any attendance the save already logged."""
        result = self._db.execute("""
            INSERT INTO live_tickets (player_id, event_id, watched_seconds, earned_at, seen_at, event_start,
                                      member_ids, kind, title, makeup)
            VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 1)
            ON CONFLICT (player_id, event_id) DO UPDATE SET earned_at=excluded.earned_at, seen_at=excluded.seen_at,
                event_start=excluded.event_start, member_ids=excluded.member_ids, kind=excluded.kind,
                title=excluded.title, makeup=1
            WHERE live_tickets.earned_at IS NULL
            """, (pid, event.id, now, now, event.start, json.dumps(event.members), event.kind, event.title))
        if not result.rowcount:
            return None
        return _ticket(self._db.execute("SELECT * FROM live_tickets WHERE player_id = ? AND event_id = ?",
                                        (pid, event.id)).fetchone())
