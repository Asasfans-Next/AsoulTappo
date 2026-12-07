"""Private live attendance and ticket faces."""
from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING

from .calendar import DEFAULT_LIVE_DURATION_SECONDS, CalendarService
from .economy import DEFAULT_TICKET_MAKEUP_DAYS, DEFAULT_TICKET_MINUTES
from .game import GameError
from .store import day_of

if TYPE_CHECKING:
    from .game import Game

log = logging.getLogger(__name__)
TICKET_MEMBERS = ("diana", "eileen", "bella", "fiona", "gladys", "asoul")
MAX_HEARTBEAT_SECONDS = 60
RESUME_SECONDS = 5
#: The live broadcasts on now are read from the calendar once in this many seconds, not on every heartbeat.
ACTIVE_CACHE_SECONDS = 30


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
        # (the calendar, the first second of the span, the broadcasts that overlap it)
        self._active: tuple[object, int, list[TicketEvent]] | None = None

    @property
    def config(self) -> dict | None:
        return self._game().manifest.economy.get("tickets")

    def _scheduled(self, lower: int, upper: int) -> list[TicketEvent]:
        try:
            return [event for raw in self._calendar().ticket_events(lower, upper) if (event := ticket_event(raw))]
        except Exception:
            log.exception("could not read the live calendar for tickets")
            return []

    def active(self, now: int) -> list[TicketEvent]:
        """The broadcasts on at [now]: read for a span of ACTIVE_CACHE_SECONDS at a time, as heartbeats come often."""
        span, calendar = now - now % ACTIVE_CACHE_SECONDS, self._calendar()
        cached = self._active
        if cached is None or cached[0] is not calendar or cached[1] != span:
            cached = self._active = (calendar, span, self._scheduled(span, span + ACTIVE_CACHE_SECONDS))
        return [event for event in cached[2] if event.start <= now < event.end]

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
            return {"tickets": [], "yearCounts": {}, "makeupOffers": []}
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
        if (makeup := config.get("makeup")) is not None:
            held = {ticket["eventId"] for ticket in tickets}
            available = self._makeup_events(now, makeup)
            offers = [{"eventId": event.id, "date": day_of(event.start), "memberIds": event.members,
                       "type": event.kind, "title": event.title, "price": makeup["price"]}
                      for event in sorted(available, key=lambda event: (-event.start, event.id))
                      if event.id not in held]
        return {"tickets": tickets, "yearCounts": counts, "makeupOffers": offers}

    def _makeup_events(self, now: int, config: dict) -> list[TicketEvent]:
        lower = now - config.get("days", DEFAULT_TICKET_MAKEUP_DAYS) * 86400
        return [event for event in self._scheduled(lower, now + 1) if lower < event.end <= now]

    def makeup(self, pid: str, event_id: str, shown_price: int | None) -> dict:
        config = (self.config or {}).get("makeup")
        if config is None:
            raise GameError("ticket_unavailable", "补票未开放")
        price = config["price"]
        if shown_price is not None and shown_price != price:
            raise GameError("price_changed", "价格已更新")
        game = self._game()
        with game.store.transaction(immediate=True) as store:
            now = int(game.now())
            event = next((event for event in self._makeup_events(now, config) if event.id == event_id), None)
            if event is None:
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
