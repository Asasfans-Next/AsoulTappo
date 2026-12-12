import asyncio
import hashlib
import json
import threading
from datetime import datetime
from io import BytesIO

import pytest
from fastapi.testclient import TestClient

import app.calendar as calendar
import app.main as main
from app.calendar import CalendarConfig, CalendarFetch, CalendarService, DEFAULT_MEMBERS, parse_ics
from app.game import Game
from app.store import Store

NOW = int(datetime.fromisoformat("2026-11-29T12:00:00+08:00").timestamp())
SOURCE = "https://calendar.example.test/asoul.ics"
ADMIN = {"X-Admin-Key": "calendar-test", "X-Admin-Actor": "%E5%80%BC%E7%8F%AD"}


def ics(*events: str) -> str:
    return "\r\n".join(("BEGIN:VCALENDAR", "VERSION:2.0", *events, "END:VCALENDAR", ""))


def event(uid: str, start: str, title: str, *properties: str) -> str:
    return "\r\n".join(("BEGIN:VEVENT", f"UID:{uid}", f"DTSTART{start}", f"SUMMARY:{title}",
                        *properties, "END:VEVENT"))


def ok(*events: str, headers: dict | None = None) -> CalendarFetch:
    return CalendarFetch(200, headers or {}, ics(*events).encode())


def test_config_merges_members_and_url_override(tmp_path, monkeypatch):
    path = tmp_path / "calendar.json"
    path.write_text(json.dumps({"enabled": False, "sourceUrl": "https://feed.example.test",
                                "syncIntervalSec": 4, "members": {"diana": {"roomId": "44"}}}))
    monkeypatch.setenv("ASOULTAPPO_CALENDAR_CONFIG", str(path))
    monkeypatch.setenv("ASOULTAPPO_CALENDAR_URL", SOURCE)
    config = CalendarConfig.load()
    assert not config.enabled and config.source_url == SOURCE and config.sync_interval_sec == 60
    assert config.members["diana"] == {**DEFAULT_MEMBERS["diana"], "roomId": "44"}
    assert config.members["asoul"] == DEFAULT_MEMBERS["asoul"]
    monkeypatch.setenv("ASOULTAPPO_CALENDAR_URL", "")
    assert CalendarConfig.load().source_url == "https://feed.example.test"
    path.write_text('{"syncIntervalSec": 100000}')
    assert CalendarConfig.load().sync_interval_sec == 86400


@pytest.mark.parametrize("url", ["http://example.test", "https://", "https://a@feed.example.test",
                                  "https://feed.example.test:443", "https://feed.example.test:",
                                  "https://feed.example.test/#", "https://feed.example.test/\tfeed"])
def test_config_rejects_invalid_sources(url, monkeypatch):
    monkeypatch.delenv("ASOULTAPPO_CALENDAR_CONFIG", raising=False)
    monkeypatch.setenv("ASOULTAPPO_CALENDAR_URL", url)
    with pytest.raises(ValueError, match="sourceUrl"):
        CalendarConfig.load()


def test_parse_folds_text_uses_time_zones_and_ignores_alarms():
    raw = "\ufeff" + ics(
        event("  a雪  ", ';TZID="America/New_York":20261129T073000', "【 歌会 / 嘉宾】嘉\r\n 然",
              r"DESCRIPTION:a\Nb\nc\,d\;e\\f" + "\n\t续", r"CATEGORIES:直播,嘉\,宾,联动",
              "DURATION:P1DT1H2M3S", "STATUS:TENTATIVE", "BEGIN:VALARM", "SUMMARY:ignored",
              "DTSTART:broken", "RRULE:FREQ=DAILY", "END:VALARM"),
        event("date", ";VALUE=DATE:20261129", "向晚生日会", "DTEND;VALUE=DATE:20261201"),
        event("floating", ":20261129T200000", "B站投稿", "URL:https://feed.example.test:443/story"),
        event("utc", ":20261129T120000Z", "开售", "URL:https://live.bilibili.com/h5/123?from=test"),
        event("oneday", ":20261130", "壁纸", "DTEND:20261130"),
        event("multiday", ";VALUE=DATE:20261201", "纪念周", "DURATION:P3D"),
        event("week", ";VALUE=DATE:20261205", "活动周", "DURATION:P1W"),
    )
    live, all_day, floating, utc, one_day, multiday, week = parse_ics(raw, DEFAULT_MEMBERS)
    identity = hashlib.sha256('["default","a雪",""]'.encode()).hexdigest()[:24]
    assert live.id == f"ics_{identity}"
    assert (live.title, live.label, live.description) == ("【 歌会 / 嘉宾】嘉然", "歌会", "a\nb\nc,d;e\\f续")
    assert (live.categories, live.kind, live.status, live.member_ids) == (["直播", "嘉,宾", "联动"], "live",
                                                                          "tentative", ["diana"])
    assert live.start_at == int(datetime.fromisoformat("2026-11-29T12:30:00+00:00").timestamp())
    assert live.end_at - live.start_at == 86400 + 3600 + 120 + 3
    assert all_day.all_day and all_day.start_at is None and all_day.end_at is None
    assert (all_day.start_date, all_day.end_date, all_day.kind) == ("2026-11-29", "2026-12-01", "other")
    assert all_day.start_bound == int(datetime.fromisoformat("2026-11-29T00:00:00+08:00").timestamp())
    assert all_day.end_bound == int(datetime.fromisoformat("2026-12-01T00:00:00+08:00").timestamp())
    assert floating.start_at == utc.start_at and floating.end_at - floating.start_at == 3600
    assert (floating.kind, floating.original_url, utc.kind) == ("other", None, "live")
    assert one_day.end_date == "2026-12-01"
    assert (multiday.end_date, week.end_date) == ("2026-12-04", "2026-12-12")


@pytest.mark.parametrize(("properties", "minutes"), [
    (("DURATION:PT1H10M",), 70),
    (("DURATION:PT2H",), 120),
    (("DTEND:20261129T133000Z",), 90),
    (("DTEND:20261129T110000Z",), 60),
    ((), 60),
])
def test_parse_timed_event_duration(properties, minutes):
    stream, = parse_ics(ics(event("stream", ":20261129T120000Z", "嘉然直播", *properties)), DEFAULT_MEMBERS)
    assert stream.end_at - stream.start_at == minutes * 60
    assert stream.fields["endAt"] - stream.fields["startAt"] == minutes * 60


def test_parse_takes_the_post_from_the_description_and_the_room_from_the_url():
    room = "URL:https://live.bilibili.com/22632424"
    post, bare, none, page = parse_ics(ics(
        event("post", ":20261205T120000", "【突击】贝拉突击", room,
              r"DESCRIPTION:突击 | 贝拉\n\n直播间：https://live.bilibili.com/22632424\n\n"
              r"动态: https://www.bilibili.com/opus/1277160035040886784"),
        event("bare", ":20261205T130000", "嘉然直播", room,
              r"DESCRIPTION:见 https://t.bilibili.com/1277228419538485249。"),
        event("none", ":20261205T140000", "乃琳直播", room, r"DESCRIPTION:直播间：https://live.bilibili.com/22625027"),
        event("page", ":20261205T150000", "B站投稿", "URL:https://www.bilibili.com/video/BV1xx411c7mD"),
    ), DEFAULT_MEMBERS)
    assert (post.original_url, post.live_url, post.kind) == (
        "https://www.bilibili.com/opus/1277160035040886784", "https://live.bilibili.com/22632424", "live")
    assert bare.original_url == "https://t.bilibili.com/1277228419538485249"
    assert (none.original_url, none.live_url) == (None, "https://live.bilibili.com/22632424")
    assert (page.original_url, page.live_url, page.kind) == ("https://www.bilibili.com/video/BV1xx411c7mD", None,
                                                             "other")


def test_parse_identity_recurrence_ids_and_sequence_ties():
    start = ":20261129T200000"
    records = parse_ics(ics(
        event("same", start, "old", "SEQUENCE:2", "RECURRENCE-ID;TZID=Asia/Shanghai:20261129T200000"),
        event("same", start, "lower", "SEQUENCE:invalid", "RECURRENCE-ID:20261129T120000Z"),
        event("same", start, "winner", "SEQUENCE:2", "RECURRENCE-ID:20261129T120000Z"),
        event("same", start, "different", "RECURRENCE-ID;VALUE=DATE:20261129"),
        event("  ", start, "no uid"),
    ), DEFAULT_MEMBERS, "other-source")
    winner, different, fallback = records
    assert (winner.title, winner.sequence, winner.recurrence_id) == ("winner", 2, "20261129T120000Z")
    assert different.recurrence_id == "20261129" and different.id != winner.id
    assert fallback.uid == "20261129T200000|no uid"
    key = json.dumps(["other-source", winner.uid, winner.recurrence_id], separators=(",", ":")).encode()
    assert winner.id == f"ics_{hashlib.sha256(key).hexdigest()[:24]}"


@pytest.mark.parametrize("raw", ["BEGIN:VCALENDAR", "END:VCALENDAR", ics("BEGIN:VEVENT\nEND:VEVENT"),
                                 ics("TRUNCATED_GARBAGE_WITHOUT_COLON"),
                                 ics(event("bad", ":20261131T200000", "bad date")),
                                 ics(event("bad", ";TZID=bad:20261130T200000", "bad zone")),
                                 ics(event("bad", ":20261130T200000", "repeat", "RRULE:FREQ=WEEKLY")),
                                 ics(event("bad", ":20261130T200000", "repeat", "RDATE:20261130T200000")),
                                 ics(event("bad", ":20261130T200000", "repeat", "EXDATE:20261130T200000"))])
def test_reject_incomplete_or_unsupported_snapshots(raw):
    with pytest.raises(ValueError):
        parse_ics(raw, DEFAULT_MEMBERS)


def test_ics_character_limit():
    with pytest.raises(ValueError, match="4 MiB"):
        parse_ics("雪" * (calendar.MAX_ICS_SIZE + 1), DEFAULT_MEMBERS)


@pytest.fixture
def setup(monkeypatch):
    store = Store()
    clock = [NOW]
    game = Game(store, main.manifest, now=lambda: clock[0])
    pending, calls = [], []

    def fetcher(url, headers):
        calls.append((url, headers))
        result = pending.pop(0)
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(main, "game", game)
    monkeypatch.setattr(main, "ADMIN_KEY", ADMIN["X-Admin-Key"])

    def connect(source_url=SOURCE, enabled=True):
        service = CalendarService(store, CalendarConfig(enabled, source_url), fetcher=fetcher, now=game.now)
        monkeypatch.setattr(main, "calendar_service", service)
        return TestClient(main.app)

    return connect, store, clock, pending, calls


def sync(client, pending, response):
    pending.append(response)
    result = client.post("/admin/calendar/sync", headers=ADMIN)
    assert result.status_code == 200
    return result.json()


def test_sync_validators_stale_recovery_and_rescheduled_revision(setup):
    connect, _, clock, pending, calls = setup
    client = connect()
    assert client.get("/api/calendar").json()["stale"]
    first = event("same", ":20261130T180000", "嘉然歌回")
    last_modified = "Sun, 29 Nov 2026 04:00:00 GMT"
    status = sync(client, pending, ok(first, headers={"ETag": '"a"', "Last-Modified": last_modified}))
    assert status["lastOkAt"] == NOW and not status["stale"]
    before, = client.get("/api/calendar").json()["events"]
    assert before["revision"] == 1
    clock[0] += 10
    status = sync(client, pending, CalendarFetch(429, {"Retry-After": "4"}))
    assert status["stale"] and status["retryAfter"] == 60 and status["lastError"] == "HTTP 429"
    assert status["lastOkAt"] == NOW and status["lastSyncAt"] == NOW + 10
    assert calls[-1] == (SOURCE, {"User-Agent": "AsoulTappo-Server", "If-None-Match": '"a"',
                                "If-Modified-Since": last_modified})
    clock[0] += 10
    status = sync(client, pending, CalendarFetch(200, {"ETag": '"bad"'}, b"BEGIN:VCALENDAR"))
    payload = client.get("/api/calendar").json()
    assert payload["stale"] and payload["events"] == [before] and status["etag"] == '"a"'
    status = sync(client, pending, OSError("test offline"))
    assert status["status"] is None and status["lastError"] == "test offline"
    status = sync(client, pending, CalendarFetch(429, {"Retry-After": "8400"}))
    assert status["retryAfter"] == 3600
    clock[0] += 10
    status = sync(client, pending, CalendarFetch(304, {"eTAG": '"b"', "Last-Modified": "ignored"}))
    assert status["etag"] == '"b"' and status["lastModified"] == last_modified
    assert status["lastSyncAt"] == status["lastOkAt"] == NOW + 30 and not status["stale"]
    assert client.get("/api/calendar").json()["events"] == [before]
    assert sync(client, pending, CalendarFetch(304))["etag"] == '"b"'
    revised = event("same", ":20261130T190000", "嘉然歌回")
    sync(client, pending, ok(revised))
    after, = client.get("/api/calendar").json()["events"]
    assert after["id"] == before["id"] and after["revision"] == 2 and after["startAt"] == before["startAt"] + 3600
    sync(client, pending, ok(revised + "", headers={"ETag": '"c"'}))
    assert client.get("/api/calendar").json()["events"] == [after]


def test_links_and_gone_future_with_history_and_reappearance(setup):
    connect, _, clock, pending, _ = setup
    client = connect()
    future = event("future", ":20261130T200000", "A-SOUL 团播（嘉然、乃琳）")
    history = event("history", ":20261128T200000", "嘉然歌回")
    duo = event("duo", ":20261130T190000", "嘉然&乃琳")
    linked = event("linked", ":20261130T210000", "乃琳", "URL:https://live.bilibili.com/h5/123?x=1")
    raw_bytes = ics(future, history, duo, linked).encode("utf-8").replace(
        "嘉然歌回".encode("utf-8"), b"\xe5\x98\r\n \x89" + "然歌回".encode("utf-8")
    )
    sync(client, pending, CalendarFetch(200, {}, raw_bytes))
    shown = {row["title"]: row for row in client.get("/api/calendar").json()["events"]}
    assert shown["嘉然歌回"]["links"]["live"] == f'https://live.bilibili.com/{DEFAULT_MEMBERS["diana"]["roomId"]}'
    assert shown["A-SOUL 团播（嘉然、乃琳）"]["memberIds"] == ["diana", "eileen", "asoul"]
    assert shown["A-SOUL 团播（嘉然、乃琳）"]["links"]["live"] == f'https://live.bilibili.com/{DEFAULT_MEMBERS["asoul"]["roomId"]}'
    assert shown["嘉然&乃琳"]["links"]["live"] is None
    assert shown["乃琳"]["links"] == {"original": None, "live": "https://live.bilibili.com/123", "replay": None}
    clock[0] += 60
    sync(client, pending, ok())
    assert client.get("/api/calendar").json()["events"] == [shown["嘉然歌回"]]
    entries = {row["id"]: row for row in client.get("/admin/calendar", headers=ADMIN).json()["events"]}
    assert entries[shown["A-SOUL 团播（嘉然、乃琳）"]["id"]]["goneAt"] == NOW + 60
    assert entries[shown["嘉然歌回"]["id"]]["goneAt"] is None
    clock[0] += 60
    sync(client, pending, ok(future))
    assert client.get("/api/calendar").json()["events"] == [shown["嘉然歌回"], shown["A-SOUL 团播（嘉然、乃琳）"]]


def test_history_pruning_keeps_overridden_events(setup):
    connect, _, clock, pending, _ = setup
    client = connect()
    clock[0] = int(datetime.fromisoformat("2026-07-01T20:00:00+08:00").timestamp())
    sync(client, pending, ok(event("a", ":20260701T210000", "a"), event("b", ":20260701T220000", "b")))
    keep, expired = client.get("/api/calendar").json()["events"]
    assert client.put(f'/admin/calendar/overrides/{keep["id"]}', json={"pinned": True}, headers=ADMIN).status_code == 200
    clock[0] = NOW
    sync(client, pending, ok())
    items = client.get("/admin/calendar?from=2026-07-01&until=2026-07-02", headers=ADMIN).json()["events"]
    assert [row["id"] for row in items] == [keep["id"]]
    assert all(row["id"] != expired["id"] for row in items)


def test_public_cache_window_overlap_and_disabled_response(setup):
    connect, _, clock, pending, _ = setup
    client = connect()
    sync(client, pending, ok(event("before", ":20261128", "before"), event("on", ":20261129", "all day"),
                             event("after", ":20261130", "after"), event("midnight", ":20261129T000000", "timed")))
    assert client.get("/api/calendar").json()["window"] == {"from": "2026-11-22", "until": "2026-12-30"}
    url = "/api/calendar?from=2026-11-29&until=2026-11-30"
    response = client.get(url, headers={"Origin": "https://calendar.example.test"})
    payload = response.json()
    assert [e["title"] for e in payload["events"]] == ["all day", "timed"]
    assert payload["serverTime"] == NOW and payload["timezone"] == "Asia/Shanghai"
    content = {key: payload[key] for key in ("window", "stale", "members", "events")}
    canonical = json.dumps(content, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    assert payload["version"] == hashlib.sha256(canonical).hexdigest()[:16]
    assert response.headers["access-control-expose-headers"] == "ETag"
    tag = response.headers["etag"]
    assert tag == f'W/"{payload["version"]}"'
    clock[0] += 1
    for match in (tag, f'"different", {tag[2:]}', "*"):
        cached = client.get(url, headers={"If-None-Match": match})
        assert cached.status_code == 304 and cached.content == b""
        assert cached.headers["etag"] == tag and cached.headers["cache-control"] == "public, max-age=60"
    assert client.get(url, headers={"If-None-Match": '"no-match"'}).status_code == 200
    for params in ({"from": "2026-11-29"}, {"until": "2026-11-30"}, {"from": "20261129", "until": "2026-12-01"},
                   {"from": "2026-11-30", "until": "2026-11-30"}, {"from": "2026-08-01", "until": "2026-11-30"}):
        assert client.get("/api/calendar", params=params).status_code == 422
    disabled = connect(enabled=False).get("/api/calendar")
    assert disabled.status_code == 404
    assert disabled.json() == {"detail": {"code": "no_calendar", "message": "直播日历未启用"}}


def test_an_edited_description_takes_its_post_link_along(setup):
    connect, _, _, pending, _ = setup
    client = connect()
    sync(client, pending, ok(event("a", ":20261129T190000", "嘉然直播", "DESCRIPTION:见 https://t.bilibili.com/123。"),
                             event("b", ":20261129T200000", "贝拉直播", "URL:https://t.bilibili.com/900",
                                   "DESCRIPTION:晚上见")))
    view = "/api/calendar?from=2026-11-29&until=2026-11-30"
    a, b = client.get(view).json()["events"]
    assert a["links"]["original"] == "https://t.bilibili.com/123"

    def edit(row, patch):
        url = f'/admin/calendar/overrides/{row["id"]}'
        assert client.put(url, json={"patch": patch}, headers=ADMIN).status_code == 200
        return {e["id"]: e for e in client.get(view).json()["events"]}[row["id"]]["links"]["original"]

    assert edit(a, {"description": "改到 https://t.bilibili.com/456。"}) == "https://t.bilibili.com/456"
    assert edit(a, {"description": "暂无动态"}) is None
    assert edit(a, {"description": "改到 https://t.bilibili.com/456。", "originalUrl": "https://t.bilibili.com/789"}) \
        == "https://t.bilibili.com/789"
    # The feed's own URL stays when the description it was not taken from is edited.
    assert edit(b, {"description": "晚上八点见"}) == "https://t.bilibili.com/900"
    assert edit(b, {"description": "见 https://t.bilibili.com/901"}) == "https://t.bilibili.com/901"


def test_admin_overrides_survive_sync_and_can_move_events_into_window(setup):
    connect, _, _, pending, _ = setup
    client = connect()
    a = event("a", ":20261220T180000", "嘉然直播")
    b = event("b", ":20261129T190000", "贝拉直播")
    sync(client, pending, ok(a, b))
    _, first = client.get("/api/calendar").json()["events"]
    url = f'/admin/calendar/overrides/{first["id"]}'
    patch = {"title": "调整安排", "startAt": NOW + 8 * 3600, "endAt": NOW + 9 * 3600,
             "status": "cancelled", "liveUrl": "", "replayUrl": "https://www.bilibili.com/video/BV1"}
    written = client.put(url, json={"pinned": True, "patch": patch}, headers=ADMIN)
    entry = written.json()
    assert written.status_code == 200 and entry["override"]["revision"] == 1
    assert entry["raw"]["title"] == "嘉然直播" and entry["effective"]["revision"] == 2
    view = "/api/calendar?from=2026-11-29&until=2026-11-30"
    edited, other = client.get(view).json()["events"]
    assert edited == entry["effective"] and other["title"] == "贝拉直播"
    assert edited["status"] == "cancelled" and edited["pinned"] and edited["links"]["live"] is None
    assert edited["links"]["replay"] == patch["replayUrl"]

    sync(client, pending, ok(event("a", ":20261220T180000", "嘉然开播"), b))
    updated, _ = client.get(view).json()["events"]
    assert updated["title"] == "调整安排" and updated["revision"] == 3
    hidden = client.put(url, json={"hidden": True, "patch": patch}, headers=ADMIN).json()
    assert hidden["override"]["revision"] == 2 and hidden["raw"]["title"] == "嘉然开播"
    assert client.get(view).json()["events"] == [other]
    entries = client.get(view.replace("/api/", "/admin/"), headers=ADMIN).json()["events"]
    assert any(row["override"] and row["override"]["hidden"] for row in entries)
    assert client.delete(url, headers=ADMIN).json() == {"id": first["id"], "removed": True}
    assert client.delete(url, headers=ADMIN).json() == {"id": first["id"], "removed": False}
    other_url = f'/admin/calendar/overrides/{other["id"]}'
    bad_override = client.put(other_url, json={"patch": {"startAt": other["endAt"]}}, headers=ADMIN)
    assert bad_override.status_code == 409 and bad_override.json()["detail"]["code"] == "bad_calendar_time"
    half_shift = other["startAt"] + 1800
    assert client.put(other_url, json={"patch": {"startAt": half_shift}}, headers=ADMIN).status_code == 200
    sync(client, pending, ok(event("a", ":20261220T180000", "嘉然开播"),
                             event("b", ":20261129T180000", "贝拉直播", "DTEND:20261129T190000")))
    kept = {row["id"]: row for row in client.get(view).json()["events"]}[other["id"]]
    assert (kept["startAt"], kept["endAt"]) == (half_shift, other["endAt"])
    assert client.delete(other_url, headers=ADMIN).status_code == 200
    assert client.get("/admin/calendar").status_code == 404
    logs = client.get("/admin/log", headers=ADMIN).json()["entries"]
    assert [(row["actor"], row["action"]) for row in logs[:4]] == [("值班", "calendar_override_delete"),
                                                                    ("值班", "calendar_sync"),
                                                                    ("值班", "calendar_override"),
                                                                    ("值班", "calendar_override_delete")]


def test_manual_crud_and_errors(setup):
    connect, _, _, _, calls = setup
    client = connect(source_url="")
    manual = "/admin/calendar/manual/manual_test"
    override = "/admin/calendar/overrides/manual_test"
    data = {"title": "补录", "allDay": True, "startDate": "2026-11-29", "endDate": "2026-11-30",
            "originalUrl": "https://live.bilibili.com/123", "liveUrl": "https://live.bilibili.com/456"}
    entry = client.put(manual, json=data, headers=ADMIN).json()
    assert entry["sourceKey"] == "manual" and entry["effective"]["links"]["live"] == data["liveUrl"]
    assert client.put(manual, json=data, headers=ADMIN).json() == entry
    changed = client.put(manual, json={**data, "title": "改名"}, headers=ADMIN).json()
    assert changed["effective"]["revision"] == 2 and changed["effective"]["title"] == "改名"
    payload = client.get("/api/calendar").json()
    assert not payload["stale"] and payload["events"] == [changed["effective"]]
    bad_manual = client.put(manual, json={**data, "endDate": data["startDate"]}, headers=ADMIN)
    assert bad_manual.status_code == 409 and bad_manual.json()["detail"]["code"] == "bad_calendar_time"
    assert client.put(manual.replace("manual_test", "invalid"), json=data, headers=ADMIN).status_code == 422
    edit = client.put(override, json={"patch": {"liveUrl": ""}}, headers=ADMIN)
    assert edit.json()["effective"]["links"]["live"] is None
    assert client.delete(manual, headers=ADMIN).json() == {"id": "manual_test", "deleted": True}
    assert client.get("/api/calendar").json()["events"] == []
    assert not client.delete(override, headers=ADMIN).json()["removed"]
    for response in (client.delete(manual, headers=ADMIN), client.put(override, json={}, headers=ADMIN)):
        assert response.status_code == 409 and response.json()["detail"]["code"] == "no_event"
    response = client.post("/admin/calendar/sync", headers=ADMIN)
    assert response.status_code == 409 and response.json()["detail"]["code"] == "no_calendar_source"
    assert calls == []


def test_concurrent_sync_shares_one_fetch():
    loop_thread = threading.get_ident()
    started, proceed = threading.Event(), threading.Event()
    calls = []

    def fetcher(url, headers):
        assert threading.get_ident() != loop_thread
        calls.append(url)
        started.set()
        assert proceed.wait(2)
        return ok()

    service = CalendarService(Store(), CalendarConfig(source_url=SOURCE), fetcher=fetcher, now=lambda: NOW)

    async def sync_twice():
        first = asyncio.create_task(service.sync())
        assert await asyncio.to_thread(started.wait, 2)
        second = asyncio.create_task(service.sync())
        await asyncio.sleep(0)
        proceed.set()
        assert await first == await second

    asyncio.run(sync_twice())
    assert calls == [SOURCE]


def test_urllib_bounds_response_bytes_and_uses_timeout(monkeypatch):
    class Response(BytesIO):
        status = 200
        headers = {"ETag": '"raw"'}

    class Opener:
        def open(self, request, timeout):
            assert request.full_url == SOURCE and timeout == 12
            assert request.get_header("User-agent") == "AsoulTappo-Server"
            return Response(b"x" * (calendar.MAX_ICS_SIZE + 2))

    monkeypatch.setattr(calendar, "build_opener", lambda *args: Opener())
    fetched = calendar.fetch_ics(SOURCE, {"User-Agent": "AsoulTappo-Server"})
    assert fetched.status == 200 and len(fetched.body) == calendar.MAX_ICS_SIZE + 1
