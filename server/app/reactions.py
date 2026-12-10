"""asoul.love's emoji reactions to the calendar's events, read only.

asoul.love counts anonymous emoji reactions to each event of its calendar and serves the counts by week. Its event
id is the event's UID in its feed without the ``@asoul.love`` suffix, and this server's id is made from that UID
(calendar.event_id), so the counts are keyed by this server's ids without a table between the two. One week is
fetched at most once in FRESH_SEC; clients ask this server, never asoul.love.
"""
from __future__ import annotations

import asyncio
import json
import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from http.client import HTTPException as HTTPClientError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener

from starlette.concurrency import run_in_threadpool

from .calendar import DATE_PATTERN, SHANGHAI, _NoRedirect, event_id
from .store_calendar import SOURCE_KEY

DEFAULT_URL = "https://reactions-api.asoul.love"
UID_SUFFIX = "@asoul.love"
FRESH_SEC = 300          # a week fetched is served as it is for this long
RETRY_SEC = 60           # after a failed fetch, the week's last counts are served for this long before trying again
TIMEOUT_SEC = 8
MAX_BODY = 512 * 1024
MAX_EVENTS = 400         # events of one week taken
MAX_KINDS = 24           # emoji kept for one event
MAX_EMOJI = 16           # characters of one emoji (flags and families run long)
PAST_DAYS = 92           # how far back and ahead of today a week can be asked for
FUTURE_DAYS = 42

Reactions = dict[str, list[dict]]


def fetch_json(url: str) -> object:
    """GETs [url] and returns its JSON; raises on anything but a 200 with a body within MAX_BODY."""
    request = Request(url, headers={"User-Agent": "AsoulTappo-Server", "Accept": "application/json"})
    with build_opener(_NoRedirect()).open(request, timeout=TIMEOUT_SEC) as response:
        if response.status != 200:
            raise ValueError(f"HTTP {response.status}")
        body = response.read(MAX_BODY + 1)
    if len(body) > MAX_BODY:
        raise ValueError("reactions response too large")
    return json.loads(body)


def _emoji(value: object) -> str | None:
    if not isinstance(value, str) or not 1 <= len(value) <= MAX_EMOJI:
        return None
    if any(ord(c) < 32 or 127 <= ord(c) <= 159 or c.isspace() for c in value):
        return None
    return value


def _counts(items: object) -> list[dict]:
    if not isinstance(items, list):
        return []
    seen: dict[str, int] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        emoji, count = _emoji(item.get("emoji")), item.get("count")
        if emoji is None or type(count) is not int or count < 1 or emoji in seen:
            continue
        seen[emoji] = count
    ranked = sorted(seen.items(), key=lambda kv: (-kv[1], kv[0]))[:MAX_KINDS]
    return [{"emoji": emoji, "count": count} for emoji, count in ranked]


def keyed(payload: object) -> Reactions:
    """asoul.love's week, keyed by this server's event ids. Events without reactions keep an empty list: they are
    asoul.love's too, and can be reacted to there."""
    reactions = payload.get("reactions") if isinstance(payload, dict) else None
    if not isinstance(reactions, dict):
        raise ValueError("reactions missing")
    out: Reactions = {}
    for key, items in list(reactions.items())[:MAX_EVENTS]:
        if isinstance(key, str) and 1 <= len(key) <= 128:
            out[event_id(SOURCE_KEY, key + UID_SUFFIX)] = _counts(items)
    return out


@dataclass
class _Week:
    at: float
    ok: bool
    reactions: Reactions


@dataclass
class CalendarReactions:
    base_url: str
    fetcher: Callable[[str], object] = fetch_json
    now: Callable[[], float] = time.time
    _weeks: dict[str, _Week] = field(default_factory=dict)
    _locks: dict[str, asyncio.Lock] = field(default_factory=dict)

    @classmethod
    def load(cls, calendar_source: str, **kwargs) -> CalendarReactions:
        """ASOULTAPPO_REACTIONS_URL names the service, empty for none; unset, asoul.love's own when the calendar is
        asoul.love's."""
        url = os.environ.get("ASOULTAPPO_REACTIONS_URL")
        if url is None:
            url = DEFAULT_URL if (urlsplit(calendar_source).hostname or "").lower() == "asoul.love" else ""
        if url and urlsplit(url).scheme not in ("https", "http"):
            raise ValueError("invalid ASOULTAPPO_REACTIONS_URL")
        return cls(url.rstrip("/"), **kwargs)

    @property
    def enabled(self) -> bool:
        return bool(self.base_url)

    def monday(self, day: str) -> date:
        """The Monday of [day]'s week, a week with a day within PAST_DAYS before and FUTURE_DAYS after today."""
        if not DATE_PATTERN.fullmatch(day):
            raise ValueError("日期格式应为 YYYY-MM-DD")
        when = date.fromisoformat(day)
        monday = when - timedelta(days=when.weekday())
        today = datetime.fromtimestamp(self.now(), SHANGHAI).date()
        if not today - timedelta(days=PAST_DAYS + 6) <= monday <= today + timedelta(days=FUTURE_DAYS):
            raise ValueError("只能查看最近的日程")
        return monday

    def _fresh(self, week: _Week | None) -> bool:
        return week is not None and self.now() - week.at < (FRESH_SEC if week.ok else RETRY_SEC)

    def _fetch(self, key: str) -> Reactions | None:
        try:
            return keyed(self.fetcher(f"{self.base_url}/v1/reactions/week/{key}"))
        except (OSError, ValueError, HTTPClientError):
            return None

    async def week(self, day: str) -> dict:
        key = self.monday(day).isoformat()
        if not self._fresh(self._weeks.get(key)):
            lock = self._locks.setdefault(key, asyncio.Lock())
            async with lock:
                if not self._fresh(self._weeks.get(key)):
                    got = await run_in_threadpool(self._fetch, key)
                    last = self._weeks.get(key)
                    self._weeks[key] = _Week(self.now(), got is not None,
                                             got if got is not None else (last.reactions if last else {}))
                    self._prune()
        return {"week": key, "reactions": self._weeks[key].reactions}

    def _prune(self) -> None:
        today = datetime.fromtimestamp(self.now(), SHANGHAI).date()
        oldest = (today - timedelta(days=PAST_DAYS + 7)).isoformat()
        for key in [k for k in self._weeks if k < oldest]:
            del self._weeks[key]
            self._locks.pop(key, None)
