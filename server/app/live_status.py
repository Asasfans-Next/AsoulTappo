"""Live room status from Bilibili, and the broadcast times it gives the calendar's lives.

The upstream calendar gives every live one hour (DURATION:PT1H). The server polls the members' rooms instead and keeps
each broadcast it sees in live_sessions: it starts at the room's live_time and ends when a poll finds the room off.
Only live_status 1 is a broadcast; 2 is the room's replay loop, 0 is off. Bilibili never gives an end, so an end is
as late as the poll that saw the room go off, up to POLL_SECONDS.

How a broadcast meets the calendar (live_times):
- A tracked event is a timed, not cancelled live of at least one member of LIVE_MEMBERS. Its rooms are its members'
  rooms and the A-SOUL room, so a joint live counts in whichever room it is on.
- A broadcast belongs to the tracked event of its room whose scheduled start is closest, from MATCH_EARLY before to
  MATCH_LATE after it. With none in reach, it belongs to the event whose broadcast ended within RESUME_GAP of its start
  (a stream that broke and came back). It belongs to one event only.
- An event with broadcasts starts at the earlier of its schedule and its first broadcast, so progress counted for its
  ticket keeps its start. While one of them is on, it ends on the next half hour at least HOLD_AHEAD away (clients read
  the calendar every 15 minutes) and never before the scheduled end; once all are off, at the last one's end. When
  the polls missed that end, the event keeps at least its scheduled end.
- An event without one waits for a late start: until MATCH_LATE after its start it runs as if on air, then it keeps its
  schedule.
- When no poll has worked for STALE_SECONDS, no end is trusted: an event on now runs FALLBACK_SECONDS from its start,
  and a broadcast last seen on stays on that long.
Broadcasts the calendar does not have are kept but not shown.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import Callable, Iterable
from http.client import HTTPException as HTTPClientError
from typing import TYPE_CHECKING
from urllib.request import Request, urlopen

from starlette.concurrency import run_in_threadpool

if TYPE_CHECKING:
    from .store import Store

log = logging.getLogger(__name__)

STATUS_URL = "https://api.live.bilibili.com/room/v1/Room/get_status_info_by_uids"
USER_AGENT = "Mozilla/5.0 (compatible; AsoulTappo-Server)"
MAX_RESPONSE_SIZE = 1024 * 1024
LIVE_MEMBERS = ("diana", "eileen", "bella", "fiona", "gladys", "asoul")
POLL_SECONDS = 60
MAX_BACKOFF_SECONDS = 600
STALE_SECONDS = 300
MATCH_EARLY = 30 * 60
MATCH_LATE = 60 * 60
RESUME_GAP = 20 * 60
HOLD_AHEAD = 16 * 60
HOLD_STEP = 30 * 60
FALLBACK_SECONDS = 3 * 3600
# How long before a window a broadcast still on in it may have started, so its event is read with the window.
LOOKBACK_SECONDS = 24 * 3600
KEEP_SECONDS = 90 * 86400

Seen = dict[str, tuple[int, str] | None]


def fetch_live_status(uids: list[str]) -> dict[str, dict]:
    """The rooms of [uids] by uid, as Bilibili's batch status gives them. Raises OSError or ValueError on failure."""
    body = json.dumps({"uids": [int(uid) for uid in uids]}).encode()
    request = Request(STATUS_URL, data=body, headers={"Content-Type": "application/json", "User-Agent": USER_AGENT})
    with urlopen(request, timeout=10) as response:
        raw = response.read(MAX_RESPONSE_SIZE + 1)
    if len(raw) > MAX_RESPONSE_SIZE:
        raise ValueError("live status exceeds 1 MiB")
    payload = json.loads(raw)
    if not isinstance(payload, dict) or payload.get("code") != 0:
        code = payload.get("code") if isinstance(payload, dict) else None
        raise ValueError(f"live status code {code}")
    data = payload.get("data")
    if data is None or data == []:
        return {}
    if not isinstance(data, dict):
        raise ValueError("live status data is not an object")
    return data


def _observe(entry: object, now: int) -> tuple[int, str] | None:
    """(start, title) of a room on air, None for a room off. The start is now when live_time is missing or odd."""
    if not isinstance(entry, dict) or entry.get("live_status") != 1:
        return None
    started = entry.get("live_time")
    if type(started) is not int or not now - 7 * 86400 < started <= now + STALE_SECONDS:
        started = now
    title = entry.get("title")
    return min(started, now), title[:120] if isinstance(title, str) else ""


class LiveTracker:
    def __init__(self, store: Store, members: dict[str, dict], *,
                 fetcher: Callable[[list[str]], dict] = fetch_live_status,
                 now: Callable[[], float] = time.time) -> None:
        self.store = store
        self.uids = {key: str(members[key]["uid"]) for key in LIVE_MEMBERS
                     if key in members and re.fullmatch(r"[0-9]{1,20}", str(members[key].get("uid") or ""))}
        self._fetcher = fetcher
        self._now = now
        self.last_poll_at = 0
        self.last_ok_at = 0
        self.last_error = ""
        self.failures = 0
        self.started = False

    @property
    def active(self) -> bool:
        """Whether the tracker runs or has polled. Until then the calendar keeps its schedule. It is on before its
        first poll, so that after a restart the broadcasts stored keep the times tickets count by."""
        return self.started or self.last_poll_at > 0

    def fresh(self, now: int) -> bool:
        return self.last_ok_at > 0 and now - self.last_ok_at <= STALE_SECONDS

    def view(self) -> dict:
        now = int(self._now())
        return {"members": list(self.uids), "lastPollAt": self.last_poll_at, "lastOkAt": self.last_ok_at,
                "lastError": self.last_error, "stale": not self.fresh(now)}

    def poll(self) -> None:
        now = int(self._now())
        try:
            data = self._fetcher(list(self.uids.values())) if self.uids else {}
            # A room missing from the answer is not known this time: its broadcast stays as it was.
            seen: Seen = {member: _observe(data[uid], now) for member, uid in self.uids.items() if uid in data}
        except (OSError, ValueError, HTTPClientError) as exc:
            self.last_poll_at = now
            self.last_error = str(exc) or type(exc).__name__
            self.failures += 1
            return
        self.store.live_seen(now, seen, STALE_SECONDS, KEEP_SECONDS)
        self.last_poll_at = self.last_ok_at = now
        self.last_error = ""
        self.failures = 0

    def delay(self) -> int:
        return POLL_SECONDS if not self.failures else min(POLL_SECONDS << min(self.failures, 4), MAX_BACKOFF_SECONDS)

    async def run(self) -> None:
        self.started = True
        while True:
            try:
                await run_in_threadpool(self.poll)
            except Exception:
                log.exception("could not record the live status")
                self.failures += 1
            await asyncio.sleep(self.delay())

    def sessions(self, lower: int, upper: int) -> list[dict]:
        return self.store.live_sessions(lower, upper)


def _tracked(event: dict) -> bool:
    return (event["kind"] == "live" and event["status"] != "cancelled" and not event["allDay"]
            and event["startAt"] is not None and any(member in LIVE_MEMBERS for member in event["memberIds"]))


def _rooms(event: dict) -> set[str]:
    return {member for member in event["memberIds"] if member in LIVE_MEMBERS} | {"asoul"}


def _last_seen(session: dict) -> int:
    return session["ended_at"] if session["ended_at"] is not None else session["last_seen_at"]


def hold_end(now: int) -> int:
    """The end an event on air shows: the next half hour at least HOLD_AHEAD away."""
    return -(-(now + HOLD_AHEAD) // HOLD_STEP) * HOLD_STEP


def _times(event: dict, sessions: list[dict], now: int, fresh: bool) -> tuple[int, int]:
    start = event["startAt"]
    end = event["endAt"] if event["endAt"] is not None else start + 3600
    if sessions:
        first = min(session["started_at"] for session in sessions)
        begin = min(start, first)
        if any(s["ended_at"] is None and now - s["last_seen_at"] <= STALE_SECONDS for s in sessions):
            return begin, max(end, hold_end(now))
        latest = max(sessions, key=_last_seen)
        last = _last_seen(latest)
        if latest["ended_at"] is None or latest["ended_at"] == latest["last_seen_at"]:
            last = max(last, end)  # No poll saw it go off.
        if any(s["ended_at"] is None for s in sessions) and now < start + FALLBACK_SECONDS:
            last = max(last, start + FALLBACK_SECONDS)  # Last seen on, and no poll since: it may still be on.
        return begin, max(last, first + 60)
    if start <= now:
        if fresh and now < start + MATCH_LATE:
            return start, max(end, hold_end(now))
        if not fresh and now < start + FALLBACK_SECONDS:
            return start, max(end, start + FALLBACK_SECONDS)
    return start, end


def live_times(events: Iterable[dict], sessions: Iterable[dict], now: int, fresh: bool) -> dict[str, tuple[int, int]]:
    """(start, end) of each tracked event of [events] by id, by the broadcasts of [sessions] (see the module)."""
    tracked = sorted((event for event in events if _tracked(event)), key=lambda event: (event["startAt"], event["id"]))
    rooms = {event["id"]: _rooms(event) for event in tracked}
    matched: dict[str, list[dict]] = {event["id"]: [] for event in tracked}
    for session in sorted(sessions, key=lambda s: (s["started_at"], s["member"])):
        best = None
        for event in tracked:
            if session["member"] not in rooms[event["id"]]:
                continue
            had = matched[event["id"]]
            if event["startAt"] - MATCH_EARLY <= session["started_at"] <= event["startAt"] + MATCH_LATE:
                key = (0, abs(session["started_at"] - event["startAt"]), event["startAt"], event["id"])
            elif had and (gap := abs(session["started_at"] - max(_last_seen(s) for s in had))) <= RESUME_GAP:
                key = (1, gap, event["startAt"], event["id"])
            else:
                continue
            if best is None or key < best:
                best = key
        if best is not None:
            matched[best[3]].append(session)
    return {event["id"]: _times(event, matched[event["id"]], now, fresh) for event in tracked}
