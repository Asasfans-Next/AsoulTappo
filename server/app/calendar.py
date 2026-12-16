"""Live broadcast calendar contract: upstream ICS sync, admin overrides, and public schedule view."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime, time as midnight, timedelta, timezone
from http.client import HTTPException as HTTPClientError
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, field_validator
from starlette.concurrency import run_in_threadpool

from .live_status import LOOKBACK_SECONDS, MATCH_EARLY, LiveTracker, live_times

if TYPE_CHECKING:
    from .store import Store

TIMEZONE = "Asia/Shanghai"
DEFAULT_PAST_DAYS = 7
DEFAULT_FUTURE_DAYS = 31
MAX_WINDOW_DAYS = 90
DEFAULT_LIVE_DURATION_SECONDS = 3600

DEFAULT_MEMBERS: dict[str, dict[str, Any]] = {
    "diana": {"name": "嘉然", "characterId": "嘉然", "uid": "672328094", "roomId": "22637261"},
    "eileen": {"name": "乃琳", "characterId": "乃琳", "uid": "672342685", "roomId": "22625027"},
    "bella": {"name": "贝拉", "characterId": "贝拉", "uid": "672353429", "roomId": "22632424"},
    "fiona": {"name": "心宜", "characterId": "心宜", "uid": "3537115310721181", "roomId": "30849777"},
    "gladys": {"name": "思诺", "characterId": "思诺", "uid": "3537115310721781", "roomId": "30858592"},
    "asoul": {"name": "A-SOUL", "characterId": None, "uid": "703007996", "roomId": "22632157"},
    "ava": {"name": "向晚", "characterId": None, "uid": "672346917", "roomId": "22625025"},
    "carol": {"name": "珈乐", "characterId": None, "uid": "351609538", "roomId": "22634198"},
}

SHANGHAI = ZoneInfo(TIMEZONE)
MAX_ICS_SIZE = 4 * 1024 * 1024
MEMBER_ALIASES = {
    "diana": ("嘉然", "diana"), "eileen": ("乃琳", "eileen"), "bella": ("贝拉", "bella"),
    "fiona": ("心宜", "fiona"), "gladys": ("思诺", "gladys"),
    "asoul": ("a-soul", "asoul", "一个魂", "团播"), "ava": ("向晚", "ava"), "carol": ("珈乐", "carol"),
}
LIVE_WORDS = ("直播", "开播", "突击", "歌回", "歌会", "杂谈", "联动", "游戏", "团播", "单播", "电台", "耐久", "纪念回", "生日会")
OTHER_WORDS = ("投稿", "视频", "周边", "开售", "发售", "通贩", "杂志", "商务", "线下", "展会", "公示", "壁纸")
DATE_PATTERN = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
TIMING_FIELDS = ("allDay", "startAt", "endAt", "startDate", "endDate")
# The feed's URL is the live room; the announcement post is a line of the description ("动态: https://…").
POST_LINE = re.compile(r"动态\s*[:：]\s*(https://[^\s<>\"']+)")
POST_URL = re.compile(r"https://(?:(?:www|m)\.bilibili\.com/opus/|t\.bilibili\.com/)[0-9]+[^\s<>\"']*")
LIVE_ROOM = re.compile(r"/(?:h5/)?([0-9]+)")


def _https_url(value: str, *, source: bool = False) -> bool:
    if (not value.startswith("https://") or any(c.isspace() or ord(c) < 32 or 127 <= ord(c) <= 159 for c in value)
            or "\\" in value or re.search(r"%(?![0-9a-fA-F]{2})", value) or (source and "#" in value)):
        return False
    try:
        parts = urlsplit(value)
    except ValueError:
        return False
    host = parts.hostname
    if not host:
        return False
    if parts.netloc.lower() == f"[{host}]":
        return True  # urlsplit has already validated the bracketed address.
    return parts.netloc.lower() == host and bool(re.fullmatch(r"[\w.!$&'()*+,;=~%-]+", host))


def _live_room(url: str | None) -> str | None:
    """https://live.bilibili.com/<room> for a link to a Bilibili live room, else None."""
    if not url:
        return None
    parsed = urlsplit(url)
    room = LIVE_ROOM.fullmatch(parsed.path) if parsed.hostname == "live.bilibili.com" else None
    return f"https://live.bilibili.com/{room[1]}" if room else None


def _post_link(description: str) -> str | None:
    """The announcement post the description links to: its 动态 line, else the first Bilibili post link in it."""
    line, bare = POST_LINE.search(description), POST_URL.search(description)
    for found in (line and line[1], bare and bare[0]):
        link = found and found.rstrip("。，,.;；)）")
        if link and _https_url(link) and not _live_room(link):
            return link
    return None


@dataclass(frozen=True)
class CalendarConfig:
    enabled: bool = True
    source_url: str = ""
    sync_interval_sec: int = 1800
    members: dict[str, dict] = field(default_factory=lambda: {k: v.copy() for k, v in DEFAULT_MEMBERS.items()})

    @classmethod
    def load(cls) -> CalendarConfig:
        path = os.environ.get("ASOULTAPPO_CALENDAR_CONFIG")
        data = json.loads(Path(path).read_text(encoding="utf-8")) if path else {}
        if not isinstance(data, dict):
            raise ValueError("calendar config must be an object")
        url = os.environ.get("ASOULTAPPO_CALENDAR_URL") or data.get("sourceUrl", "")
        if not isinstance(url, str) or (url and not _https_url(url, source=True)):
            raise ValueError("invalid calendar sourceUrl")
        enabled = data.get("enabled", True)
        interval = data.get("syncIntervalSec", 1800)
        custom = data.get("members", {})
        if type(enabled) is not bool or type(interval) is not int or not isinstance(custom, dict):
            raise ValueError("invalid calendar enabled, syncIntervalSec or members")
        members = {k: v.copy() for k, v in DEFAULT_MEMBERS.items()}
        for key, member in custom.items():
            if not isinstance(member, dict):
                raise ValueError(f"invalid calendar member: {key}")
            members.setdefault(key, {"name": key, "characterId": None, "uid": "", "roomId": None}).update(member)
        return cls(enabled, url, max(60, min(interval, 86400)), members)


def _canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def event_id(source_key: str, uid: str, recurrence_id: str = "") -> str:
    """The id of a feed's event: the same UID and occurrence always get the same one."""
    return "ics_" + hashlib.sha256(_canonical([source_key, uid, recurrence_id]).encode("utf-8")).hexdigest()[:24]


def _iso_date(value: str) -> date:
    if not DATE_PATTERN.fullmatch(value):
        raise ValueError("日期格式应为 YYYY-MM-DD")
    return date.fromisoformat(value)


def _date_bound(day: date) -> int:
    return int(datetime.combine(day, midnight.min, SHANGHAI).timestamp())


def calendar_window(start: str | None, until: str | None, now: int) -> tuple[dict[str, str], int, int]:
    if start is None and until is None:
        today = datetime.fromtimestamp(now, SHANGHAI).date()
        first, last = today - timedelta(days=DEFAULT_PAST_DAYS), today + timedelta(days=DEFAULT_FUTURE_DAYS)
    else:
        if start is None or until is None:
            raise ValueError("from 与 until 必须同时提供")
        first, last = _iso_date(start), _iso_date(until)
        if not 1 <= (last - first).days <= MAX_WINDOW_DAYS:
            raise ValueError("from 必须早于 until，查询跨度最多 90 天")
    return {"from": first.isoformat(), "until": last.isoformat()}, _date_bound(first), _date_bound(last)


@dataclass(frozen=True)
class _Property:
    value: str
    params: dict[str, str]


def _property(line: str) -> tuple[str, _Property] | None:
    head, colon, value = line.partition(":")
    if head.count('"') % 2:
        # Quoted parameters can contain colons and semicolons.
        quoted_head = re.match(r'^(?:[^:"]|"[^"]*")*:', line)
        if quoted_head is None:
            return None
        head, value = line[:quoted_head.end() - 1], line[quoted_head.end():]
    if not colon:
        return None
    name, _, param_text = head.partition(";")
    params = {key.upper(): val.strip('"') for key, val in re.findall(r'(?:^|;)([^=;]+)=("[^"]*"|[^;]*)', param_text)}
    return name.upper(), _Property(value, params)


def _unescape(value: str) -> str:
    return re.sub(r"\\([nN,;\\])", lambda m: "\n" if m[1] in "nN" else m[1], value)


def _ics_time(prop: _Property) -> date | datetime:
    value = prop.value.strip()
    if prop.params.get("VALUE", "").upper() == "DATE" or re.fullmatch(r"[0-9]{8}", value):
        if re.fullmatch(r"[0-9]{8}", value):
            return datetime.strptime(value, "%Y%m%d").date()
    elif re.fullmatch(r"[0-9]{8}T[0-9]{6}Z?", value):
        try:
            zone = timezone.utc if value.endswith("Z") else ZoneInfo(prop.params.get("TZID", TIMEZONE))
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"invalid ICS time zone: {prop.params['TZID']}") from exc
        return datetime.strptime(value.removesuffix("Z"), "%Y%m%dT%H%M%S").replace(tzinfo=zone)
    raise ValueError(f"invalid ICS date or time: {value}")


def _duration(value: str) -> int:
    value = value.strip()
    week = re.fullmatch(r"P([0-9]+)W", value)
    if week is not None:
        return int(week[1]) * 7 * 86400
    match = re.fullmatch(r"P(?:([0-9]+)D)?(?:T(?:([0-9]+)H)?(?:([0-9]+)M)?(?:([0-9]+)S)?)?", value)
    if match is None or not any(match.groups()):
        return 0
    return sum(int(count) * unit for count, unit in zip(match.groups("0"), (86400, 3600, 60, 1)))


@dataclass(frozen=True)
class ParsedCalendarEvent:
    id: str
    uid: str
    recurrence_id: str
    sequence: int
    start_bound: int
    end_bound: int
    title: str
    description: str
    location: str
    categories: list[str]
    label: str | None
    kind: str
    status: str
    member_ids: list[str]
    all_day: bool
    start_at: int | None
    end_at: int | None
    start_date: str | None
    end_date: str | None
    original_url: str | None
    # The live room the feed's URL names, which the event's live link is made from.
    live_url: str | None = None

    @property
    def fields(self) -> dict[str, Any]:
        return {"title": self.title, "description": self.description, "location": self.location,
                "categories": self.categories, "label": self.label, "kind": self.kind, "status": self.status,
                "memberIds": self.member_ids, "allDay": self.all_day, "startAt": self.start_at,
                "endAt": self.end_at, "startDate": self.start_date, "endDate": self.end_date,
                "originalUrl": self.original_url, "liveUrl": self.live_url, "replayUrl": None}


def _event(properties: dict[str, _Property], categories: list[str], members: dict[str, dict],
           source_key: str) -> ParsedCalendarEvent:
    def value(name: str) -> str:
        return properties[name].value if name in properties else ""

    if "DTSTART" not in properties:
        raise ValueError("VEVENT requires DTSTART")
    start = _ics_time(properties["DTSTART"])
    end = _ics_time(properties["DTEND"]) if "DTEND" in properties else None
    if end is not None and type(start) is not type(end):
        raise ValueError("DTSTART and DTEND must use the same value type")
    all_day = not isinstance(start, datetime)
    if all_day:
        dur_days = max(1, _duration(value("DURATION")) // 86400)
        end = end if end is not None and end > start else start + timedelta(days=dur_days)
        start_bound, end_bound = _date_bound(start), _date_bound(end)
        start_at = end_at = None
        start_date, end_date = start.isoformat(), end.isoformat()
    else:
        start_bound = int(start.timestamp())
        end_bound = int(end.timestamp()) if end is not None else start_bound + _duration(value("DURATION"))
        if end_bound <= start_bound:
            end_bound = start_bound + DEFAULT_LIVE_DURATION_SECONDS
        # Ensure a supplied duration fits the same time range as an explicit date-time.
        datetime.fromtimestamp(end_bound, timezone.utc)
        start_at, end_at = start_bound, end_bound
        start_date = end_date = None

    title, description, location = (_unescape(value(key)) for key in ("SUMMARY", "DESCRIPTION", "LOCATION"))
    uid = _unescape(value("UID")).strip() or f"{value('DTSTART')}|{title}"
    recurrence_id = ""
    if "RECURRENCE-ID" in properties:
        recurrence = _ics_time(properties["RECURRENCE-ID"])
        if isinstance(recurrence, datetime):
            utc = recurrence.astimezone(timezone.utc)
            recurrence_id = f"{utc.isoformat()[:10].replace('-', '')}T{utc:%H%M%S}Z"
        else:
            recurrence_id = recurrence.isoformat().replace("-", "")
    sequence_text = value("SEQUENCE").strip()
    sequence = int(sequence_text) if re.fullmatch(r"[+-]?[0-9]+", sequence_text) else 0

    url = value("URL")
    url = url if _https_url(url) else None
    room = _live_room(url)
    original = _post_link(description) or (None if room else url)
    category_text = " ".join(categories)
    kind_text = f"{title} {location} {category_text}".lower()
    if all_day:
        kind = "other"
    elif room or any(word in kind_text for word in LIVE_WORDS):
        kind = "live"
    else:
        kind = "other" if any(word in kind_text for word in OTHER_WORDS) else "live"
    label = re.search(r"【([^】]*)】", title)
    member_text = f"{title} {location} {description} {category_text}".lower()
    member_ids = [key for key in members if any(alias in member_text for alias in MEMBER_ALIASES.get(key, ()))]
    status = {"CANCELLED": "cancelled", "TENTATIVE": "tentative"}.get(value("STATUS").strip().upper(), "confirmed")
    return ParsedCalendarEvent(id=event_id(source_key, uid, recurrence_id), uid=uid, recurrence_id=recurrence_id, sequence=sequence,
                               start_bound=start_bound, end_bound=end_bound, title=title, description=description,
                               location=location, categories=categories, label=label[1].split("/", 1)[0].strip()[:16]
                               if label else None, kind=kind, status=status, member_ids=member_ids, all_day=all_day,
                               start_at=start_at, end_at=end_at, start_date=start_date, end_date=end_date,
                               original_url=original, live_url=room)


def parse_ics(raw: str, members: dict[str, dict], source_key: str = "default") -> list[ParsedCalendarEvent]:
    if len(raw) > MAX_ICS_SIZE:
        raise ValueError("ICS exceeds 4 MiB")
    lines = re.sub(r"\r?\n[ \t]", "", raw.removeprefix("\ufeff")).split("\n")
    events: dict[str, ParsedCalendarEvent] = {}
    components: list[str] = []
    closed = False
    properties: dict[str, _Property] = {}
    categories: list[str] = []
    for line in lines:
        if not line.strip():
            continue
        item = _property(line.removesuffix("\r"))
        if not components:
            if closed or item is None or (item[0], item[1].value.upper()) != ("BEGIN", "VCALENDAR"):
                raise ValueError("expected BEGIN:VCALENDAR")
        if item is None:
            raise ValueError("malformed ICS property line")
        name, prop = item
        if name == "BEGIN":
            component = prop.value.upper()
            if component == "VCALENDAR" and components:
                raise ValueError("nested VCALENDAR")
            components.append(component)
            continue
        in_event = components == ["VCALENDAR", "VEVENT"]
        if name == "END":
            if components.pop() != prop.value.upper():
                raise ValueError("mismatched ICS component")
            if in_event:
                try:
                    event = _event(properties, categories, members, source_key)
                except (OverflowError, OSError) as exc:
                    raise ValueError("ICS event time out of range") from exc
                previous = events.get(event.id)
                if previous is None or event.sequence >= previous.sequence:
                    events[event.id] = event
                properties, categories = {}, []
            closed = not components
        elif in_event:
            if name in ("RRULE", "RDATE", "EXDATE"):
                raise ValueError(f"unsupported ICS recurrence property: {name}")
            if name == "CATEGORIES":
                categories.extend(_unescape(item) for item in re.findall(r"(?:\\.|[^\\,]|\\(?=$))+", prop.value))
            else:
                properties[name] = prop
    if not closed:
        raise ValueError("expected END:VCALENDAR")
    return list(events.values())


class CalendarFields(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str = ""
    description: str = ""
    location: str = ""
    categories: list[str] = []
    label: str | None = None
    kind: Literal["live", "other"] = "live"
    status: Literal["confirmed", "tentative", "cancelled"] = "confirmed"
    memberIds: list[str] = []
    allDay: bool = False
    startAt: int | None = None
    endAt: int | None = None
    startDate: str | None = None
    endDate: str | None = None
    liveUrl: str | None = None
    originalUrl: str | None = None
    replayUrl: str | None = None

    @field_validator("liveUrl", "originalUrl", "replayUrl")
    @classmethod
    def _link(cls, value: str | None) -> str | None:
        if value and not _https_url(value):
            raise ValueError("链接应为合法的 HTTPS URL")
        return value

    @field_validator("startDate", "endDate")
    @classmethod
    def _valid_date(cls, value: str | None) -> str | None:
        if value is not None:
            _iso_date(value)
        return value


class CalendarManualBody(CalendarFields):
    title: str


class CalendarOverrideBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    patch: CalendarFields = CalendarFields()
    hidden: bool = False
    pinned: bool = False


def _bounds(fields: dict) -> tuple[int, int]:
    if fields["allDay"]:
        start, end = fields["startDate"], fields["endDate"]
        if start is None or end is None or start >= end:
            raise ValueError("全天场次需要 startDate 和更晚的排他 endDate")
        return _date_bound(_iso_date(start)), _date_bound(_iso_date(end))
    start, end = fields["startAt"], fields["endAt"]
    if start is None or end is None or start >= end:
        raise ValueError("定时场次需要 startAt 和更晚的 endAt")
    try:
        datetime.fromtimestamp(start, timezone.utc)
        datetime.fromtimestamp(end, timezone.utc)
    except (ValueError, OverflowError, OSError) as exc:
        raise ValueError("场次时间超出范围") from exc
    return start, end


def _clear_unused_times(fields: dict) -> None:
    if fields["allDay"]:
        fields.update(startAt=None, endAt=None)
    else:
        fields.update(startDate=None, endDate=None)


def _live_link(fields: dict, patch: dict, manual: bool, members: dict[str, dict]) -> str | None:
    override = patch.get("liveUrl")
    if override is not None:
        return override or None
    if manual and fields["liveUrl"]:
        return fields["liveUrl"]
    # The feed's room, or an original link that is itself a live room (events stored before the post was split out).
    room = _live_room(fields["liveUrl"]) or _live_room(fields["originalUrl"])
    if room:
        return room
    if fields["kind"] == "live":
        if "asoul" in fields["memberIds"]:
            room_id = members.get("asoul", {}).get("roomId")
            if room_id:
                return f"https://live.bilibili.com/{room_id}"
        if len(fields["memberIds"]) == 1:
            room_id = members.get(fields["memberIds"][0], {}).get("roomId")
            if room_id:
                return f"https://live.bilibili.com/{room_id}"
    return None


def _project(event: dict, members: dict[str, dict]) -> tuple[dict, int, int]:
    raw, override = event["fields"], event["override"]
    patch = override["patch"] if override else {}
    fields = {**raw, **patch}
    start, end = event["start_bound"], event["end_bound"]
    if any(key in patch for key in TIMING_FIELDS):
        try:
            start, end = _bounds(fields)
        except ValueError:
            # A partial time edit can become invalid after the upstream changes the other endpoint.
            fields.update((key, raw[key]) for key in TIMING_FIELDS)
    _clear_unused_times(fields)
    manual = event["source_key"] == "manual"
    live = _live_link({**fields, "liveUrl": raw["liveUrl"]}, patch, manual, members)
    original = fields.pop("originalUrl") or None
    if original and not manual and "originalUrl" not in patch and _live_room(original):
        original = None  # Stored before the post was split out: the feed's URL is the room, not a post.
    if not manual and "originalUrl" not in patch and "description" in patch:
        # The post follows the description as edited, as parse_event takes it from the feed's: a post linked from the
        # feed's description goes with it, the feed's URL stays when the edit links none.
        linked = _post_link(fields["description"])
        if linked or original == _post_link(raw["description"]):
            original = linked
    links = {"live": live, "original": original, "replay": fields.pop("replayUrl") or None}
    fields.pop("liveUrl")
    return {**fields, "id": event["id"], "links": links, "pinned": bool(override and override["pinned"]),
            "revision": event["revision"] + (override["revision"] if override else 0)}, start, end


def _visible(row: dict) -> bool:
    return (row["source_key"] == "manual" or row["gone_at"] is None) and not (
        row["override"] and row["override"]["hidden"])


def _admin_entry(event: dict, effective: dict) -> dict:
    return {"id": event["id"], "sourceKey": event["source_key"], "goneAt": event["gone_at"],
            "raw": {**event["fields"], "revision": event["revision"]}, "override": event["override"],
            "effective": effective}


@dataclass(frozen=True)
class CalendarFetch:
    status: int
    headers: Mapping[str, str] = field(default_factory=dict)
    body: bytes = b""


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_ics(url: str, headers: dict[str, str]) -> CalendarFetch:
    request = Request(url, headers=headers)
    try:
        with build_opener(_NoRedirect()).open(request, timeout=12) as response:
            body = response.read(MAX_ICS_SIZE + 1) if response.status == 200 else b""
            return CalendarFetch(response.status, dict(response.headers), body)
    except HTTPError as exc:
        with exc:
            return CalendarFetch(exc.code, dict(exc.headers))


def _retry_after(value: str) -> int | None:
    value = value.strip()
    if not re.fullmatch(r"[0-9]+", value):
        return None
    seconds = value.lstrip("0")
    return 3600 if len(seconds) > 4 else max(60, min(int(seconds or "0"), 3600))


class CalendarService:
    def __init__(self, store: Store, config: CalendarConfig, *,
                 fetcher: Callable[[str, dict[str, str]], CalendarFetch] = fetch_ics,
                 now: Callable[[], float] = time.time, live: LiveTracker | None = None) -> None:
        self.store = store
        self.config = config
        self._fetcher = fetcher
        self._now = now
        self.live = live
        self._sync_lock = asyncio.Lock()
        self._last_sync: dict | None = None

    @property
    def enabled(self) -> bool:
        return self.config.enabled

    @property
    def version(self) -> int:
        return self.store.calendar_version

    @property
    def source_url(self) -> str:
        return self.config.source_url

    def _source_view(self, source: dict) -> dict:
        return {"sourceUrl": self.source_url, "etag": source["etag"], "lastModified": source["last_modified"],
                "lastSyncAt": source["last_sync_at"], "lastOkAt": source["last_ok_at"],
                "lastError": source["last_error"],
                "stale": bool(self.source_url) and (source["last_ok_at"] == 0 or bool(source["last_error"]))}

    async def run(self) -> None:
        while True:
            result = await self.sync()
            await asyncio.sleep(result["retryAfter"] or self.config.sync_interval_sec)

    def _fetch_snapshot(self, source: dict) -> tuple[int | None, int | None, dict]:
        headers = {"User-Agent": "AsoulTappo-Server"}
        if source["etag"]:
            headers["If-None-Match"] = source["etag"]
        if source["last_modified"]:
            headers["If-Modified-Since"] = source["last_modified"]
        status = retry_after = None
        try:
            response = self._fetcher(self.source_url, headers)
            status = response.status
            incoming = {key.lower(): value for key, value in response.headers.items()}
            retry_after = _retry_after(incoming.get("retry-after", ""))
            if status == 304:
                result = {"etag": incoming.get("etag")}
            elif status == 200:
                if len(response.body) > MAX_ICS_SIZE:
                    raise ValueError("ICS exceeds 4 MiB")
                unfolded = re.sub(rb"\r?\n[ \t]", b"", response.body)
                events = parse_ics(unfolded.decode("utf-8"), self.config.members, source["source_key"])
                result = {"etag": incoming.get("etag", ""), "last_modified": incoming.get("last-modified", ""),
                          "events": events}
            else:
                result = {"error": f"HTTP {status}"}
        except (OSError, ValueError, HTTPClientError) as exc:
            result = {"error": str(exc) or type(exc).__name__}
        return status, retry_after, result

    async def sync(self) -> dict:
        if not self.source_url:
            raise ValueError("calendar sourceUrl is empty")
        observed = self._last_sync
        async with self._sync_lock:
            if observed is self._last_sync:
                source = await run_in_threadpool(self.store.calendar_source, self.source_url)
                status, retry_after, result = await run_in_threadpool(self._fetch_snapshot, source)
                state = await run_in_threadpool(self.store.calendar_sync_result, self.source_url, int(self._now()),
                                                **result)
                self._last_sync = {**self._source_view(state), "status": status, "retryAfter": retry_after}
            return self._last_sync

    def _events_between(self, lower: int, upper: int, *, admin: bool = False) -> tuple[dict, list[dict]]:
        live = self.live if self.live is not None and self.live.active else None
        now = int(self._now())
        # A broadcast can run long past the hour the calendar gives it, or start before its time. Everything that can
        # match a broadcast on the window is read, so that the window does not change which event a broadcast is of.
        first, last = (lower, upper) if live is None else (lower - LOOKBACK_SECONDS, max(upper, now) + MATCH_EARLY)
        source, rows = self.store.calendar_snapshot(self.source_url, first, last)
        projected = []
        for row in rows:
            if not admin and not _visible(row):
                continue
            projected.append((row, *_project(row, self.config.members)))
        if live is not None:
            sessions = live.sessions(first, last)
            times = live_times((event for row, event, _, _ in projected if _visible(row)), sessions, now,
                               live.fresh(now))
            for index, (row, event, start, end) in enumerate(projected):
                if event["id"] in times and _visible(row):
                    start, end = times[event["id"]]
                    event.update(startAt=start, endAt=end)
                    projected[index] = (row, event, start, end)
        items = []
        for row, event, start, end in projected:
            overlaps = end > lower and start < upper
            raw_overlaps = row["end_bound"] > lower and row["start_bound"] < upper
            if overlaps or (admin and raw_overlaps):
                key = (not event["pinned"], start, not event["allDay"], event["id"])
                items.append((key, _admin_entry(row, event) if admin else event))
        return self._source_view(source), [item for _, item in sorted(items)]

    def ticket_events(self, lower: int, upper: int) -> list[dict]:
        if not self.enabled:
            return []
        source, events = self._events_between(lower, upper)
        return [] if source["stale"] else events

    def ticket_event(self, event_id: str) -> dict | None:
        if not self.enabled:
            return None
        source, row = self.store.calendar_event_snapshot(self.source_url, event_id)
        if row is None or self._source_view(source)["stale"] or not _visible(row):
            return None
        event = _project(row, self.config.members)[0]
        if self.live is not None and self.live.active and event["startAt"] is not None:
            # Its broadcasts, matched as the schedule matches them. One that started early may also have ended before
            # the scheduled start.
            _, events = self._events_between(event["startAt"] - MATCH_EARLY - 1, event["startAt"] + 1)
            event = next((item for item in events if item["id"] == event_id), event)
        return event

    def _view(self, first: str | None, until: str | None, now: int, *, admin: bool) -> tuple[dict, dict, list[dict]]:
        window, lower, upper = calendar_window(first, until, now)
        source, events = self._events_between(lower, upper, admin=admin)
        return window, source, events

    def public_view(self, first: str | None, until: str | None) -> dict:
        now = int(self._now())
        window, source, events = self._view(first, until, now, admin=False)
        payload = {"window": window, "stale": source["stale"], "members": self.config.members, "events": events}
        version = hashlib.sha256(_canonical(payload).encode("utf-8")).hexdigest()[:16]
        return {**payload, "version": version, "serverTime": now, "timezone": TIMEZONE}

    def admin_view(self, first: str | None, until: str | None) -> dict:
        _, source, events = self._view(first, until, int(self._now()), admin=True)
        return {"enabled": self.enabled, "source": source, "live": self.live.view() if self.live else None,
                "members": self.config.members, "events": events}

    def put_override(self, event_id: str, body: CalendarOverrideBody) -> dict | None:
        patch = body.patch.model_dump(exclude_unset=True)
        row = self.store.calendar_put_override(event_id, patch, body.hidden, body.pinned, _bounds)
        return _admin_entry(row, _project(row, self.config.members)[0]) if row else None

    def put_manual(self, event_id: str, body: CalendarManualBody) -> dict:
        fields = body.model_dump()
        start, end = _bounds(fields)
        _clear_unused_times(fields)
        row = self.store.calendar_put_manual(event_id, fields, start, end)
        return _admin_entry(row, _project(row, self.config.members)[0])
