"""Private live attendance and ticket faces."""
from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING

from .calendar import DEFAULT_LIVE_DURATION_SECONDS, CalendarService
from .economy import DEFAULT_TICKET_MINUTES
from .store import day_of

if TYPE_CHECKING:
    from .game import Game

log = logging.getLogger(__name__)
TICKET_MEMBERS = ("diana", "eileen", "bella", "fiona", "gladys", "asoul")
MAX_HEARTBEAT_SECONDS = 60
RESUME_SECONDS = 5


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


def heartbeat_seconds(last: int | None, now: int, start: int) -> int:
    elapsed = now - last if last is not None else RESUME_SECONDS
    if elapsed > MAX_HEARTBEAT_SECONDS:
        elapsed = RESUME_SECONDS
    return max(0, min(elapsed, now - start))


class Tickets:
    def __init__(self, game: Callable[[], Game], calendar: Callable[[], CalendarService]) -> None:
        self._game = game
        self._calendar = calendar

    @property
    def config(self) -> dict | None:
        return self._game().manifest.economy.get("tickets")

    def active(self, now: int) -> list[TicketEvent]:
        try:
            events = self._calendar().ticket_events(now, now + 1)
            return [event for raw in events if (event := ticket_event(raw)) and event.start <= now < event.end]
        except Exception:
            log.exception("could not read the live calendar for tickets")
            return []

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
        if self.config is None:
            return {"tickets": [], "yearCounts": {}}
        game = self._game()
        year = day_of(game.now())[:4]
        tickets = game.store.earned_tickets(pid)
        counts = dict.fromkeys(TICKET_MEMBERS, 0)
        for ticket in tickets:
            if ticket["date"][:4] == year:
                for member in ticket["memberIds"]:
                    counts[member] += 1
        return {"tickets": tickets, "yearCounts": counts}
