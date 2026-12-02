"""Newest desk pet release, read from the main site's release list for the panel's update check.

Many players cannot reach GitHub, and the main site's API does not answer the desk pet's webview
on this path, so the panel asks its room server. The main site lists AsoulTappo's GitHub releases
newest first, pre-releases included (`<main api>/tappo/release`).
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.request
from pathlib import Path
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


# What the panel's update dialog says of a release can differ from the release page: a file in the config directory,
# next to the economy file, holds the version it is for and the words. The dialog shows notes as plain text.
GAME_NOTES_ENV = "ASOULTAPPO_GAME_NOTES"
GAME_NOTES_NAME = "release-notes.json"
HEADING = re.compile(r"^ {0,3}#{1,6}(?:[ \t]+|$)")


def game_notes_path() -> Path | None:
    """``ASOULTAPPO_GAME_NOTES``, else ``release-notes.json`` beside the economy file (``ASOULTAPPO_ECONOMY``)."""
    named = os.environ.get(GAME_NOTES_ENV, "").strip()
    if named:
        return Path(named)
    economy = os.environ.get("ASOULTAPPO_ECONOMY", "").strip()
    return Path(economy).parent / GAME_NOTES_NAME if economy else None


def plain(notes: str) -> str:
    """Release notes as the dialog shows them: Markdown headings without their marks."""
    return "\n".join(HEADING.sub("", line) for line in notes.split("\n"))


def _version(raw: Any) -> str | None:
    match = VERSION.match(raw.strip()) if isinstance(raw, str) else None
    return match.group(1) if match else None


class GameNotes:
    """The update dialog's words for a release. The file ``{"version": "1.3.1", "notes": "..."}`` replaces the
    release's notes for that version only; it is read again when its modification time changes, so editing it needs
    no restart. A missing or broken file leaves the release's notes, without their heading marks."""

    def __init__(self, path: Callable[[], Path | None] = game_notes_path) -> None:
        self.path = path
        self._lock = threading.Lock()
        self._key: tuple[str, float] | None = None
        self._words: tuple[str, str] | None = None

    def _read(self) -> tuple[str, str] | None:
        path = self.path()
        try:
            key = (str(path), path.stat().st_mtime) if path else None
        except OSError:
            key = None
        with self._lock:
            if key == self._key:
                return self._words
        words = None
        if key:
            try:
                data = json.loads(Path(key[0]).read_text(encoding="utf-8"))
                version, notes = _version(data.get("version")), data.get("notes")
                if version and isinstance(notes, str) and notes.strip():
                    words = (version, notes.strip()[:NOTES_LIMIT])
            except (OSError, ValueError, AttributeError):
                words = None
        with self._lock:
            self._key, self._words = key, words
        return words

    def apply(self, latest: dict[str, str]) -> dict[str, str]:
        """[latest] with the notes the dialog shows; the feed's own answer is not changed."""
        words = self._read()
        if words and words[0] == _version(latest.get("version")):
            return {**latest, "notes": words[1]}
        return {**latest, "notes": plain(latest.get("notes") or "")}
