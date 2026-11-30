"""Newest desk pet release, read from the main site's release list for the panel's update check.

Many players cannot reach GitHub, and the main site's API does not answer the desk pet's webview
on this path, so the panel asks its room server. The main site lists AsoulTappo's GitHub releases
newest first, pre-releases included (`<main api>/tappo/release`).
"""
from __future__ import annotations

import json
import re
import threading
import time
import urllib.request
from typing import Any, Callable

FRESH_SECONDS = 600
RETRY_SECONDS = 60
# A last good answer keeps being served this long while the main site fails.
STALE_SECONDS = 24 * 3600
NOTES_LIMIT = 4000
# Same forms the client accepts (`client/src/semver.ts`): a leading `v` and `+build` are dropped.
VERSION = re.compile(r"^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+[0-9A-Za-z.-]+)?$")

Fetch = Callable[[str], Any]


def http_json(url: str) -> Any:
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "AsoulTappoServer"})
    with urllib.request.urlopen(req, timeout=8) as res:
        return json.loads(res.read())


def newest(feed: Any) -> dict[str, str] | None:
    """The first shell release in the main site's list, which may also contain web bundles."""
    releases = feed.get("releases") if isinstance(feed, dict) else None
    if isinstance(releases, list):
        for release in releases:
            raw = release.get("version") if isinstance(release, dict) else None
            version = raw.strip() if isinstance(raw, str) else ""
            if version.startswith("web-v"):
                continue
            match = VERSION.match(version)
            if not match:
                break
            notes = release.get("notes")
            return {"version": match.group(1), "notes": notes[:NOTES_LIMIT] if isinstance(notes, str) else ""}
    return None


class ReleaseFeed:
    """Asks the main site at most every ten minutes, and a minute after a failure."""

    def __init__(self, url: str, fetch: Fetch = http_json, now: Callable[[], float] = time.monotonic) -> None:
        self.url = url
        self.fetch = fetch
        self.now = now
        self._lock = threading.Lock()
        self._latest: dict[str, str] | None = None
        self._got = float("-inf")
        self._next = float("-inf")
        self._fetching = False

    def latest(self) -> dict[str, str] | None:
        """The cached release; refreshes it when due. The main site is asked outside the lock and by
        one caller at a time, so a slow main site never holds up other requests or worker threads."""
        with self._lock:
            now = self.now()
            due = now >= self._next and not self._fetching
            if due:
                self._fetching = True
            else:
                return self._fresh(now)
        found = None
        try:
            found = newest(self.fetch(self.url))
        except Exception:
            # Any failure counts, not only OSError: http.client.IncompleteRead and BadStatusLine are not.
            pass
        finally:
            # Always clears the flag, or no caller would ever refresh again.
            with self._lock:
                self._fetching = False
                done = self.now()
                if found:
                    self._latest, self._got, self._next = found, done, done + FRESH_SECONDS
                else:
                    self._next = done + RETRY_SECONDS
                answer = self._fresh(done)
        return answer

    def _fresh(self, now: float) -> dict[str, str] | None:
        return self._latest if now - self._got <= STALE_SECONDS else None
