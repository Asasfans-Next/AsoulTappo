"""Private live attendance and ticket faces."""
from __future__ import annotations

import logging
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import dataclass
from threading import Lock
from typing import TYPE_CHECKING

from .calendar import DEFAULT_LIVE_DURATION_SECONDS, CalendarService
from .economy import DEFAULT_TICKET_MAKEUP_DAYS, DEFAULT_TICKET_MINUTES
from .game import GameError
from .live_status import LIVE_MEMBERS, MATCH_EARLY, MATCH_LATE, RESUME_GAP
from .store import day_of

if TYPE_CHECKING:
    from .game import Game
    from .store import Store

log = logging.getLogger(__name__)
TICKET_MEMBERS = LIVE_MEMBERS
MAX_HEARTBEAT_SECONDS = 60
RESUME_SECONDS = 5
ACTIVE_CACHE_SECONDS = 30
MAKEUP_DELAY_SECONDS = 120
# The live status moves a start only earlier, by up to MATCH_EARLY (live_status.py): attendance counted for the start
# before such a move carries over. A start moved later, or further, is a rescheduled broadcast's and starts over.
MOVED_START_SECONDS = MATCH_EARLY


def live_type(title: str, categories: list[str]) -> str:
    text = " ".join([title, *categories])
    if "突击" in text:
        return "surprise"
    if "电台" in text:
        return "radio"
    if any(word in text for word in ("节目", "生日会", "纪念回", "晚会")):
        return "show"
    if any(word in text for word in ("日常", "常规", "团播", "单播", "杂谈", "歌回", "歌会", "游戏", "联动")):
        return "regular"
    return "other"


@dataclass(frozen=True)
class TicketEvent:
    id: str
    start: int
    end: int
    members: tuple[str, ...]
    kind: str
    title: str


def ticket_event(event: dict) -> TicketEvent | None:
    start = event["startAt"]
    if event["kind"] != "live" or event["status"] == "cancelled" or event["allDay"] or start is None:
        return None
    members = tuple(member for member in TICKET_MEMBERS if member in event["memberIds"])
    if not members:
        return None
    end = event["endAt"] or start + DEFAULT_LIVE_DURATION_SECONDS
    return TicketEvent(event["id"], start, end, members, live_type(event["title"], event["categories"]), event["title"])


@dataclass(frozen=True)
class AttendanceWindow:
    calendar: CalendarService
    start: int
    version: int
    events: list[TicketEvent]

    def covers(self, now: int) -> bool:
        return self.start <= now < self.start + ACTIVE_CACHE_SECONDS and self.version == self.calendar.version


@contextmanager
def _read_calendar():
    try:
        yield
    except Exception as exc:
        log.exception("could not read the live calendar for tickets")
        raise GameError("calendar_unavailable", "直播日历暂时无法读取，请稍后重试") from exc


def _makeup_bounds(now: int, config: dict) -> tuple[int, int]:
    return now - config.get("days", DEFAULT_TICKET_MAKEUP_DAYS) * 86400, now - MAKEUP_DELAY_SECONDS


def same_start(counted: int, start: int) -> bool:
    """Whether attendance counted for the start [counted] is for a broadcast now starting at [start]."""
    return start <= counted <= start + MOVED_START_SECONDS


def _may_come_back(calendar: CalendarService, event: TicketEvent, now: int) -> bool:
    """Whether the broadcast of [event] may still come back as itself, by the live status (live_status.py): a room back
    on air within RESUME_GAP of going off, or within MATCH_LATE of the scheduled start (at most MATCH_EARLY after the
    start shown), is the same broadcast. It is not made up until then, so that a make-up bought during a break is not
    overtaken by the attendance after it."""
    live = calendar.live
    return (live is not None and live.active
            and now < max(event.end + RESUME_GAP, event.start + MATCH_EARLY + MATCH_LATE))


class Tickets:
    def __init__(self, game: Callable[[], Game], calendar: Callable[[], CalendarService]) -> None:
        self._game = game
        self._calendar = calendar
        self._active: AttendanceWindow | None = None
        self._active_lock = Lock()

    @property
    def config(self) -> dict | None:
        return self._game().manifest.economy.get("tickets")

    def attendance_window(self, now: int) -> AttendanceWindow:
        """Include broadcasts that ended within reach of a heartbeat in this window."""
        calendar = self._calendar()
        cached = self._active
        if cached is not None and cached.calendar is calendar and cached.covers(now):
            return cached
        with self._active_lock:
            cached = self._active
            if cached is not None and cached.calendar is calendar and cached.covers(now):
                return cached
            start = now - now % ACTIVE_CACHE_SECONDS
            # Capture the version before the read so a concurrent edit invalidates this snapshot.
            version = calendar.version
            events = self._attendance_events(calendar, start)
            cached = self._active = AttendanceWindow(calendar, start, version, events)
            return cached

    @staticmethod
    def _attendance_events(calendar: CalendarService, start: int) -> list[TicketEvent]:
        try:
            with _read_calendar():
                rows = calendar.ticket_events(start - MAX_HEARTBEAT_SECONDS, start + ACTIVE_CACHE_SECONDS)
                return [event for raw in rows if (event := ticket_event(raw))]
        except GameError:
            return []

    @staticmethod
    def count_presence(store: Store, pid: str, now: int, window: AttendanceWindow, threshold: int) -> None:
        last = store.record_ticket_heartbeat(pid, now, MAX_HEARTBEAT_SECONDS)
        if last is None or now - last > MAX_HEARTBEAT_SECONDS:
            last = now - RESUME_SECONDS
        if last >= now:
            return
        for event in window.events:
            seconds = min(now, event.end) - max(last, event.start)
            if seconds > 0:
                store.count_ticket(pid, event, now, seconds, threshold)

    @property
    def required_seconds(self) -> int:
        config = self.config
        return 0 if config is None else config.get("minutes", DEFAULT_TICKET_MINUTES) * 60

    def pending(self, pid: str) -> list[dict]:
        return self._game().store.unseen_tickets(pid)

    def acknowledge(self, pid: str, event_id: str) -> dict:
        if self.config is not None:
            game = self._game()
            game.store.see_ticket(pid, event_id, int(game.now()))
        return {}

    def state(self, pid: str) -> dict:
        config = self.config
        if config is None:
            return {"tickets": [], "yearCounts": {}, "makeupOffers": [], "requiredSeconds": 0, "watching": []}
        game = self._game()
        now = int(game.now())
        year = day_of(now)[:4]
        tickets = game.store.earned_tickets(pid)
        counts = dict.fromkeys(TICKET_MEMBERS, 0)
        for ticket in tickets:
            if not ticket["makeup"] and ticket["date"][:4] == year:
                for member in ticket["memberIds"]:
                    counts[member] += 1
        offers = []
        terms = {}
        if (makeup := config.get("makeup")) is not None:
            terms = {"makeupPrice": makeup["price"], "makeupDays": makeup.get("days", DEFAULT_TICKET_MAKEUP_DAYS)}
            held = {ticket["eventId"] for ticket in tickets}
            available = self._makeup_events(now, makeup)
            offers = [{"eventId": event.id, "date": day_of(event.start), "startAt": event.start, "memberIds": event.members,
                       "type": event.kind, "title": event.title, "price": makeup["price"]}
                      for event in sorted(available, key=lambda event: (-event.start, event.id))
                      if event.id not in held]
        # makeupPrice and makeupDays are there only while make-up is open: the folder states the terms even with
        # nothing owed.
        return {"tickets": tickets, "yearCounts": counts, "makeupOffers": offers, **terms,
                "requiredSeconds": self.required_seconds, "watching": self._watching(pid, now, tickets)}

    def _watching(self, pid: str, now: int, tickets: list[dict]) -> list[dict]:
        """Broadcasts on now whose ticket the save has not earned, with the attendance counted so far. Progress logged
        for an earlier start of a rescheduled broadcast does not count, as in count_ticket."""
        held = {ticket["eventId"] for ticket in tickets}
        events = [event for event in self.attendance_window(now).events
                  if event.start <= now < event.end and event.id not in held]
        if not events:
            return []
        progress = self._game().store.ticket_progress(pid, [event.id for event in events])
        out = []
        for event in sorted(events, key=lambda event: (event.start, event.id)):
            watched, start = progress.get(event.id, (0, event.start))
            out.append({"eventId": event.id, "watchedSeconds": watched if same_start(start, event.start) else 0})
        return out

    def _makeup_events(self, now: int, config: dict) -> list[TicketEvent]:
        lower, upper = _makeup_bounds(now, config)
        calendar = self._calendar()
        with _read_calendar():
            rows = calendar.ticket_events(lower, upper)
            return [event for raw in rows if (event := ticket_event(raw)) and lower < event.end < upper
                    and not _may_come_back(calendar, event, now)]

    def makeup(self, pid: str, event_id: str, shown_price: int | None) -> dict:
        config = (self.config or {}).get("makeup")
        if config is None:
            raise GameError("ticket_unavailable", "补票未开放")
        price = config["price"]
        if shown_price is not None and shown_price != price:
            raise GameError("price_changed", "价格已更新")
        game = self._game()
        while True:
            calendar = self._calendar()
            version = calendar.version
            with _read_calendar():
                raw = calendar.ticket_event(event_id)
                event = ticket_event(raw) if raw is not None else None
            now = int(game.now())
            lower, upper = _makeup_bounds(now, config)
            if event is None or not lower < event.end < upper or _may_come_back(calendar, event, now):
                raise GameError("ticket_unavailable", "这场直播当前无法补票")
            with game.store.transaction(immediate=True) as store:
                if calendar.version != version:
                    continue
                now = int(game.now())
                lower, upper = _makeup_bounds(now, config)
                if not lower < event.end < upper or _may_come_back(calendar, event, now):
                    raise GameError("ticket_unavailable", "这场直播当前无法补票")
                player = store.get_player(pid, now)
                ticket = store.issue_makeup_ticket(pid, event, now)
                if ticket is None:
                    raise GameError("ticket_held", "已拥有这张票根")
                if player["shards"] < price:
                    raise GameError("no_shards", "碎片不足")
                shards = player["shards"] - price
                store.update_player(pid, shards=shards)
                store.add_ledger(pid, day_of(now), "ticket", -price)
            return {"ticket": ticket, "shards": shards}
