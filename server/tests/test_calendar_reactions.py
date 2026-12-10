import asyncio
import threading
from datetime import datetime
from io import BytesIO

import pytest
from fastapi.testclient import TestClient

import app.main as main
import app.reactions as reactions
from app.calendar import CalendarConfig, CalendarService, DEFAULT_MEMBERS, parse_ics
from app.reactions import CalendarReactions
from app.store import Store

NOW = int(datetime.fromisoformat("2026-12-10T12:00:00+08:00").timestamp())
BASE = "https://reactions.example.test"


def ours(key: str) -> str:
    """This server's id of asoul.love's event [key], as the feed's parser makes it."""
    raw = "\r\n".join(("BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", f"UID:{key}@asoul.love",
                       "DTSTART:20261210T130000Z", "SUMMARY:x", "END:VEVENT", "END:VCALENDAR", ""))
    return parse_ics(raw, DEFAULT_MEMBERS)[0].id


def week(*events: tuple[str, list]) -> dict:
    return {"range": "week", "startDate": "2026-12-07", "endDate": "2026-12-13", "reactions": dict(events)}


def service(answers: list, clock: list[float]) -> tuple[CalendarReactions, list[str]]:
    calls: list[str] = []

    def fetcher(url: str) -> object:
        calls.append(url)
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    return CalendarReactions(BASE, fetcher=fetcher, now=lambda: clock[0]), calls


def test_keys_are_this_servers_ids_and_counts_are_cleaned():
    got = reactions.keyed(week(
        ("20261210-2100-diana", [{"emoji": "🤤", "count": 5}, {"emoji": "🍓", "count": 23}]),
        ("20261210-1400-gladys", []),
        ("20261211-1800-491716354", [{"emoji": "👏", "count": 2}, {"emoji": "🐮", "count": 2},
                                     {"emoji": "👏", "count": 9}, {"emoji": "x" * 17, "count": 4},
                                     {"emoji": "a\nb", "count": 4}, {"emoji": "🎉", "count": True},
                                     {"emoji": "🎉", "count": 0}, {"emoji": "🎉", "count": 1.5}, "🎉", None]),
        ("", [{"emoji": "🍓", "count": 1}]),
    ))
    assert got == {
        ours("20261210-2100-diana"): [{"emoji": "🍓", "count": 23}, {"emoji": "🤤", "count": 5}],
        ours("20261210-1400-gladys"): [],
        # Ties go by the emoji, as asoul.love sorts them; an emoji given twice keeps its first count.
        ours("20261211-1800-491716354"): [{"emoji": "🐮", "count": 2}, {"emoji": "👏", "count": 2}],
    }
    many = reactions.keyed(week(("a", [{"emoji": chr(0x1F600 + i), "count": i + 1} for i in range(40)])))
    assert len(many[ours("a")]) == reactions.MAX_KINDS and many[ours("a")][0]["count"] == 40
    for bad in ({}, {"reactions": []}, [], None):
        with pytest.raises(ValueError):
            reactions.keyed(bad)


def test_a_week_is_fetched_once_in_five_minutes_and_kept_through_failures():
    clock = [float(NOW)]
    first = week(("20261210-2100-diana", [{"emoji": "🍓", "count": 23}]))
    later = week(("20261210-2100-diana", [{"emoji": "🍓", "count": 24}]))
    svc, calls = service([first, OSError("down"), ValueError("bad json"), later], clock)
    diana = ours("20261210-2100-diana")

    async def ask(day: str) -> dict:
        return await svc.week(day)

    got = asyncio.run(ask("2026-12-10"))
    assert got == {"week": "2026-12-07", "reactions": {diana: [{"emoji": "🍓", "count": 23}]}}
    assert calls == [f"{BASE}/v1/reactions/week/2026-12-07"]
    clock[0] += reactions.FRESH_SEC - 1
    assert asyncio.run(ask("2026-12-13"))["reactions"][diana][0]["count"] == 23 and len(calls) == 1
    clock[0] += 1
    assert asyncio.run(ask("2026-12-07"))["reactions"][diana][0]["count"] == 23 and len(calls) == 2
    clock[0] += reactions.RETRY_SEC - 1
    assert asyncio.run(ask("2026-12-07"))["reactions"][diana][0]["count"] == 23 and len(calls) == 2
    clock[0] += 1
    assert asyncio.run(ask("2026-12-07"))["reactions"][diana][0]["count"] == 23 and len(calls) == 3
    clock[0] += reactions.RETRY_SEC
    assert asyncio.run(ask("2026-12-07"))["reactions"][diana][0]["count"] == 24 and len(calls) == 4


def test_a_week_never_fetched_is_empty_while_the_service_is_down():
    svc, calls = service([OSError("down")], [float(NOW)])
    assert asyncio.run(svc.week("2026-12-10")) == {"week": "2026-12-07", "reactions": {}}
    assert len(calls) == 1


def test_concurrent_asks_share_one_fetch():
    loop_thread = threading.get_ident()
    started, proceed = threading.Event(), threading.Event()
    calls = []

    def fetcher(url):
        assert threading.get_ident() != loop_thread
        calls.append(url)
        started.set()
        assert proceed.wait(2)
        return week()

    svc = CalendarReactions(BASE, fetcher=fetcher, now=lambda: NOW)

    async def ask_twice():
        first = asyncio.create_task(svc.week("2026-12-08"))
        assert await asyncio.to_thread(started.wait, 2)
        second = asyncio.create_task(svc.week("2026-12-09"))
        await asyncio.sleep(0)
        proceed.set()
        assert await first == await second == {"week": "2026-12-07", "reactions": {}}

    asyncio.run(ask_twice())
    assert calls == [f"{BASE}/v1/reactions/week/2026-12-07"]


@pytest.mark.parametrize("day", ["2026-9-10", "20261210", "2026-12-32", "2026-09-06", "2027-01-25"])
def test_only_recent_weeks_by_date(day):
    svc, _ = service([], [float(NOW)])
    with pytest.raises(ValueError):
        svc.monday(day)
    # The weeks with a day 92 days back (2026-09-09) and 42 ahead (2027-01-21), asked for by any of their days.
    assert svc.monday("2026-09-07").isoformat() == "2026-09-07"
    assert svc.monday("2026-09-08").isoformat() == "2026-09-07"
    assert svc.monday("2027-01-22").isoformat() == "2027-01-18"


def test_load_defaults_to_asoul_love_for_its_calendar(monkeypatch):
    monkeypatch.delenv("ASOULTAPPO_REACTIONS_URL", raising=False)
    assert CalendarReactions.load("https://asoul.love/calendar.ics").base_url == reactions.DEFAULT_URL
    assert not CalendarReactions.load("https://calendar.example.test/a.ics").enabled
    assert not CalendarReactions.load("").enabled
    monkeypatch.setenv("ASOULTAPPO_REACTIONS_URL", "")
    assert not CalendarReactions.load("https://asoul.love/calendar.ics").enabled
    monkeypatch.setenv("ASOULTAPPO_REACTIONS_URL", f"{BASE}/")
    assert CalendarReactions.load("").base_url == BASE
    monkeypatch.setenv("ASOULTAPPO_REACTIONS_URL", "ftp://reactions.example.test")
    with pytest.raises(ValueError):
        CalendarReactions.load("")


def test_fetch_json_bounds_the_body_and_sends_its_name(monkeypatch):
    class Response(BytesIO):
        status = 200

    class Opener:
        def __init__(self, body: bytes):
            self.body = body

        def open(self, request, timeout):
            assert request.full_url == f"{BASE}/x" and timeout == reactions.TIMEOUT_SEC
            assert request.get_header("User-agent") == "AsoulTappo-Server"
            return Response(self.body)

    monkeypatch.setattr(reactions, "build_opener", lambda *args: Opener(b'{"reactions": {}}'))
    assert reactions.fetch_json(f"{BASE}/x") == {"reactions": {}}
    monkeypatch.setattr(reactions, "build_opener", lambda *args: Opener(b" " * (reactions.MAX_BODY + 1)))
    with pytest.raises(ValueError):
        reactions.fetch_json(f"{BASE}/x")


def test_endpoint(monkeypatch):
    clock = [float(NOW)]
    svc, calls = service([week(("20261210-2100-diana", [{"emoji": "🍓", "count": 23}]))], clock)
    monkeypatch.setattr(main, "calendar_reactions", svc)
    monkeypatch.setattr(main, "calendar_service",
                        CalendarService(Store(), CalendarConfig(True, "https://asoul.love/calendar.ics")))
    client = TestClient(main.app)
    response = client.get("/api/calendar/reactions", params={"week": "2026-12-10"})
    assert response.status_code == 200 and response.headers["cache-control"] == "public, max-age=60"
    assert response.json() == {"week": "2026-12-07",
                               "reactions": {ours("20261210-2100-diana"): [{"emoji": "🍓", "count": 23}]}}
    bad = client.get("/api/calendar/reactions", params={"week": "2026-12-1"})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "bad_reactions_week"
    assert client.get("/api/calendar/reactions").status_code == 422
    monkeypatch.setattr(main, "calendar_reactions", CalendarReactions(""))
    off = client.get("/api/calendar/reactions", params={"week": "2026-12-10"})
    assert off.status_code == 404 and off.json()["detail"]["code"] == "no_reactions"
    assert len(calls) == 1
