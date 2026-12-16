"""SQLite snapshots, history and administrator edits for the broadcast calendar."""
from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Callable
from contextlib import AbstractContextManager, contextmanager
from typing import Any

from .calendar import TIMING_FIELDS, ParsedCalendarEvent, _canonical

SOURCE_KEY = "default"

_EVENT_ROWS = """
    SELECT e.*, o.patch, o.hidden, o.pinned, o.revision AS override_revision
    FROM calendar_events e LEFT JOIN calendar_overrides o ON e.id = o.event_id
"""
_UPSERT_EVENT = """
    INSERT INTO calendar_events (id, source_key, fields, start_bound, end_bound) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET fields = excluded.fields, start_bound = excluded.start_bound,
      end_bound = excluded.end_bound, gone_at = NULL,
      revision = calendar_events.revision + (calendar_events.fields <> excluded.fields)
"""


def _decode(row: sqlite3.Row) -> dict:
    event = dict(row)
    event["fields"] = json.loads(event["fields"])
    patch = event.pop("patch")
    override = {"hidden": bool(event.pop("hidden")), "pinned": bool(event.pop("pinned")),
                "revision": event.pop("override_revision")}
    event["override"] = {**override, "patch": json.loads(patch)} if patch is not None else None
    return event


class _StoreState:
    _db: sqlite3.Connection
    _lock: threading.RLock

    def _reading(self) -> AbstractContextManager[sqlite3.Connection]: ...

    def transaction(self, *, immediate: bool = False) -> AbstractContextManager: ...


class CalendarStore(_StoreState):
    calendar_version = 0

    @contextmanager
    def _calendar_write(self, *, immediate: bool = False):
        with self._lock:
            before = self._db.total_changes
            with self.transaction(immediate=immediate):
                yield
            if self._db.total_changes != before:
                self.calendar_version += 1

    @staticmethod
    def _calendar_source(db: sqlite3.Connection, source_url: str) -> dict:
        row = db.execute("SELECT * FROM calendar_source WHERE source_key = ? AND source_url = ?",
                         (SOURCE_KEY, source_url)).fetchone()
        return dict(row) if row else {"source_key": SOURCE_KEY, "source_url": source_url, "etag": "",
                                     "last_modified": "", "last_sync_at": 0, "last_ok_at": 0, "last_error": ""}

    def calendar_source(self, source_url: str) -> dict:
        with self._reading() as db:
            return self._calendar_source(db, source_url)

    def calendar_snapshot(self, source_url: str, start: int, end: int) -> tuple[dict, list[dict]]:
        # A time edit can bring a raw event from outside the requested window into it.
        timing = " OR ".join(f"json_type(patch, '$.{key}') IS NOT NULL" for key in TIMING_FIELDS)
        with self._reading() as db:
            source = self._calendar_source(db, source_url)
            rows = db.execute(_EVENT_ROWS + "WHERE e.id IN ("
                              "SELECT id FROM calendar_events WHERE end_bound > ? AND start_bound < ? "
                              f"UNION SELECT event_id FROM calendar_overrides WHERE {timing})", (start, end)).fetchall()
        return source, [_decode(row) for row in rows]

    def live_sessions(self, lower: int, upper: int) -> list[dict]:
        """The broadcasts on at some time in [lower, upper)."""
        with self._reading() as db:
            rows = db.execute("SELECT member, started_at, ended_at, last_seen_at, title FROM live_sessions "
                              "WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?) ORDER BY started_at, member",
                              (upper, lower)).fetchall()
        return [dict(row) for row in rows]

    def live_seen(self, now: int, seen: dict[str, tuple[int, str] | None], stale: int, keep: int) -> None:
        """Record one poll: [seen] has (start, title) for each room on air and None for each room off. A broadcast
        ends at the poll that finds its room off, or when the room is on with another start, at its last sighting
        when the polls before were missed."""
        with self._lock:
            changed = False
            with self.transaction(immediate=True):
                rows = self._db.execute("SELECT member, started_at, last_seen_at FROM live_sessions "
                                        "WHERE ended_at IS NULL").fetchall()
                current = {row["member"]: row for row in rows}
                for member, state in seen.items():
                    on = current.get(member)
                    if on is not None and state is not None and on["started_at"] == state[0]:
                        self._db.execute("UPDATE live_sessions SET last_seen_at = ?, title = ? "
                                         "WHERE member = ? AND started_at = ?", (now, state[1], member, state[0]))
                        continue
                    if on is not None:
                        ended = now if state is None and now - on["last_seen_at"] <= stale else on["last_seen_at"]
                        self._db.execute("UPDATE live_sessions SET ended_at = ? WHERE member = ? AND started_at = ?",
                                         (ended, member, on["started_at"]))
                        changed = True
                    if state is not None:
                        # The room can drop off for a poll and come back with the same start: it is the same one.
                        self._db.execute("""
                            INSERT INTO live_sessions (member, started_at, ended_at, last_seen_at, title)
                            VALUES (?, ?, NULL, ?, ?)
                            ON CONFLICT (member, started_at) DO UPDATE SET ended_at = NULL,
                              last_seen_at = excluded.last_seen_at, title = excluded.title
                        """, (member, state[0], now, state[1]))
                        changed = True
                if changed:
                    self._db.execute("DELETE FROM live_sessions WHERE ended_at < ?", (now - keep,))
            if changed:
                self.calendar_version += 1

    def calendar_event_snapshot(self, source_url: str, event_id: str) -> tuple[dict, dict | None]:
        with self._reading() as db:
            source = self._calendar_source(db, source_url)
            row = db.execute(_EVENT_ROWS + "WHERE e.id = ?", (event_id,)).fetchone()
        return source, _decode(row) if row else None

    def calendar_sync_result(self, source_url: str, now: int, *, etag: str | None = None,
                             last_modified: str | None = None, error: str = "",
                             events: list[ParsedCalendarEvent] | None = None) -> dict:
        if events is not None:
            ids = json.dumps([event.id for event in events])
            records = [(e.id, SOURCE_KEY, _canonical(e.fields), e.start_bound, e.end_bound) for e in events]
        with self._calendar_write(immediate=True):
            if events is not None:
                self._db.execute("UPDATE calendar_events SET gone_at = ? WHERE source_key <> 'manual' "
                                 "AND end_bound > ? AND gone_at IS NULL AND id NOT IN (SELECT value FROM json_each(?))",
                                 (now, now, ids))
                self._db.executemany(_UPSERT_EVENT, records)
                self._db.execute("DELETE FROM calendar_events WHERE end_bound < ? "
                                 "AND id NOT IN (SELECT event_id FROM calendar_overrides)", (now - 90 * 86400,))

            state = self._calendar_source(self._db, source_url)
            state.update(last_sync_at=now, last_error=error)
            if not error:
                state["last_ok_at"] = now
                if etag is not None:
                    state["etag"] = etag
                if last_modified is not None:
                    state["last_modified"] = last_modified
            self._db.execute("""
                INSERT INTO calendar_source (source_key, source_url, etag, last_modified, last_sync_at, last_ok_at,
                                             last_error)
                VALUES (:source_key, :source_url, :etag, :last_modified, :last_sync_at, :last_ok_at, :last_error)
                ON CONFLICT(source_key) DO UPDATE SET source_url=excluded.source_url, etag=excluded.etag,
                  last_modified=excluded.last_modified, last_sync_at=excluded.last_sync_at,
                  last_ok_at=excluded.last_ok_at, last_error=excluded.last_error
            """, state)
        return state

    def _calendar_event(self, event_id: str) -> dict | None:
        row = self._db.execute(_EVENT_ROWS + "WHERE e.id = ?", (event_id,)).fetchone()
        return _decode(row) if row else None

    def calendar_put_override(self, event_id: str, patch: dict, hidden: bool, pinned: bool,
                              validate: Callable[[dict[str, Any]], object]) -> dict | None:
        with self._calendar_write(immediate=True):
            event = self._calendar_event(event_id)
            if event is None:
                return None
            merged = {**event["fields"], **patch}
            validate(merged)
            if any(key in patch for key in TIMING_FIELDS):
                patch = {**patch, **{key: merged[key] for key in TIMING_FIELDS}}
            self._db.execute("""
                INSERT INTO calendar_overrides (event_id, patch, hidden, pinned) VALUES (?, ?, ?, ?)
                ON CONFLICT(event_id) DO UPDATE SET patch=excluded.patch, hidden=excluded.hidden,
                  pinned=excluded.pinned, revision=calendar_overrides.revision + 1
            """, (event_id, _canonical(patch), hidden, pinned))
            return self._calendar_event(event_id)

    def calendar_delete_override(self, event_id: str) -> bool:
        with self._calendar_write():
            return bool(self._db.execute("DELETE FROM calendar_overrides WHERE event_id = ?", (event_id,)).rowcount)

    def calendar_put_manual(self, event_id: str, fields: dict, start_bound: int, end_bound: int) -> dict:
        with self._calendar_write():
            self._db.execute(_UPSERT_EVENT, (event_id, "manual", _canonical(fields), start_bound, end_bound))
            return self._calendar_event(event_id)

    def calendar_delete_manual(self, event_id: str) -> bool:
        with self._calendar_write(immediate=True):
            if self._db.execute("SELECT 1 FROM calendar_events WHERE source_key = 'manual' AND id = ?",
                                (event_id,)).fetchone() is None:
                return False
            self._db.execute("DELETE FROM calendar_overrides WHERE event_id = ?", (event_id,))
            self._db.execute("DELETE FROM calendar_events WHERE id = ?", (event_id,))
            return True
