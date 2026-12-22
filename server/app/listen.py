"""One room's in-memory playlist. All changes and broadcasts run on the room's event loop."""
from __future__ import annotations

import asyncio
import re
import secrets
import time
from typing import Callable

PER_MEMBER = 5
MAX_ENTRIES = 100  # Everyone in a full room (MAX_ROOM_SIZE) can have PER_MEMBER songs in.
REQUEST_INTERVAL_MS = 3_000


def server_ms() -> int:
    return time.time_ns() // 1_000_000


def _later(seconds: float, callback: Callable[[], None]) -> asyncio.TimerHandle:
    return asyncio.get_running_loop().call_later(seconds, callback)


class Listen:
    """The first entry is playing. The rest wait in request order. Times on the wire are Unix milliseconds."""

    def __init__(self, broadcast: Callable[[dict], None], clock: Callable[[], int] = server_ms,
                 later: Callable[[float, Callable[[], None]], asyncio.TimerHandle] = _later) -> None:
        self.broadcast = broadcast
        self.clock = clock
        self.later = later
        self.listeners: dict[str, None] = {}  # in join order
        self._last_request: dict[str, int] = {}
        self._entries: list[dict] = []
        self._started_at: int | None = None
        self._timer: asyncio.TimerHandle | None = None

    def state(self) -> dict:
        current = {"entry": self._entries[0], "startedAt": self._started_at} if self._entries else None
        return {"type": "listen_state", "listeners": list(self.listeners), "current": current,
                "queue": self._entries[1:], "perMember": PER_MEMBER, "serverMs": self.clock()}

    def join(self, member: str) -> None:
        if member not in self.listeners:
            self.listeners[member] = None
            self.broadcast(self.state())

    def leave(self, member: str, *, departed: bool = False) -> None:
        """Leaving the room also takes back pending requests. The playing track lasts while anyone listens."""
        if not departed and member not in self.listeners:
            return
        self.listeners.pop(member, None)
        if departed:
            self._last_request.pop(member, None)
            self._entries[1:] = [e for e in self._entries[1:] if e["by"] != member]
        if not self.listeners:
            self._entries.clear()
            self._start(None)
        self.broadcast(self.state())

    def request(self, member: str, performance_id: object, duration_ms: object) -> str | None:
        if member not in self.listeners:
            return "not_listener"
        if (not isinstance(performance_id, str) or not re.fullmatch(r"[A-Za-z0-9_:.-]{1,128}", performance_id)
                or type(duration_ms) is not int or not 1_000 <= duration_ms <= 1_200_000):
            return "bad_request"
        if len(self._entries) >= MAX_ENTRIES or sum(e["by"] == member for e in self._entries) >= PER_MEMBER:
            return "full"
        now = self.clock()
        last = self._last_request.get(member)
        if last is not None and now - last < REQUEST_INTERVAL_MS:
            return "too_fast"
        self._last_request[member] = now
        self._entries.append({"id": secrets.token_hex(8), "by": member, "performanceId": performance_id,
                              "durationMs": duration_ms, "at": now})
        if len(self._entries) == 1:
            self._start(now)
        self.broadcast(self.state())
        return None

    def withdraw(self, member: str, entry_id: object) -> str | None:
        """Takes back the member's own request. The one playing gives way to the next song for the whole room."""
        for i, entry in enumerate(self._entries):
            if entry["id"] == entry_id and entry["by"] == member:
                self._entries.pop(i)
                if i == 0:
                    self._start(self.clock())
                self.broadcast(self.state())
                return None
        return "not_yours"

    def _start(self, now: int | None) -> None:
        if self._timer is not None:
            self._timer.cancel()
            self._timer = None
        self._started_at = now if self._entries else None
        if self._entries:
            self._timer = self.later(self._entries[0]["durationMs"] / 1000, self._finish)

    def _finish(self) -> None:
        self._timer = None
        now = self.clock()
        remaining = self._started_at + self._entries[0]["durationMs"] - now
        if remaining > 0:  # The loop may wake just before the deadline.
            self._timer = self.later(remaining / 1000, self._finish)
            return
        self._entries.pop(0)
        self._start(now)
        self.broadcast(self.state())
