from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app import main
from app.calendar import CalendarConfig, CalendarManualBody, CalendarOverrideBody, CalendarService, parse_ics
from app.economy import check
from app.game import Game, player_id_for
from app.store import Store
from app.tickets import live_type
from fixtures import Clock, tiny_manifest

NOW = int(datetime.fromisoformat("2026-12-07T20:00:00+08:00").timestamp())
TOKEN = "live-tickets-save-1"
OTHER = "live-tickets-save-2"
PID = player_id_for(TOKEN)


@pytest.fixture
def setup(monkeypatch):
    clock = Clock(NOW)
    store = Store()
    manifest = tiny_manifest()
    manifest.economy["tickets"] = {"minutes": 1}
    game = Game(store, manifest, now=clock)
    calendar = CalendarService(store, CalendarConfig(), now=clock)
    monkeypatch.setattr(main, "game", game)
    monkeypatch.setattr(main, "manifest", manifest)
    monkeypatch.setattr(main, "calendar_service", calendar)
    with TestClient(main.app) as client:
        yield client, game, calendar, clock
    store.close()


def headers(token=TOKEN):
    return {"X-Player-Token": token}


def presence(client, token=TOKEN):
    response = client.post("/api/presence", json={"session": token}, headers=headers(token))
    assert response.status_code == 200
    return response.json()


def folder(client, token=TOKEN):
    response = client.get("/api/tickets", headers=headers(token))
    assert response.status_code == 200
    return response.json()


def live(calendar, event_id, start=NOW - 30, end=NOW + 3600, **extra):
    fields = {"title": "嘉然常规直播", "memberIds": ["diana"], "startAt": start, "endAt": end, **extra}
    return calendar.put_manual(event_id, CalendarManualBody(**fields))


def progress(store):
    with store._reading() as db:
        rows = db.execute("SELECT event_id, watched_seconds FROM live_tickets WHERE player_id = ?", (PID,)).fetchall()
    return {row["event_id"]: row["watched_seconds"] for row in rows}


def test_presence_accumulates_awards_and_keeps_counting(setup):
    client, game, calendar, clock = setup
    live(calendar, "manual_live", end=NOW + 90)
    first = presence(client)
    assert "ticketNew" not in first
    assert progress(game.store) == {"manual_live": 5}
    for elapsed in (20, 40, 54):
        clock.t = NOW + elapsed
        assert "ticketNew" not in presence(client)
    assert folder(client)["tickets"] == []

    clock.t = NOW + 55
    status = presence(client)
    assert status["shards"] == first["shards"]
    assert status["totals"] == first["totals"]
    ticket, = status["ticketNew"]
    assert ticket == {"eventId": "manual_live", "date": "2026-12-07", "memberIds": ["diana"],
                      "type": "regular", "title": "嘉然常规直播", "watchedSeconds": 60, "earnedAt": NOW + 55}
    assert presence(client)["ticketNew"] == [ticket]
    assert client.post("/api/tickets/seen", json={"eventId": "manual_live"}, headers=headers()).status_code == 200
    clock.t = NOW + 75
    assert "ticketNew" not in presence(client)
    clock.t = NOW + 90
    assert "ticketNew" not in presence(client)
    mine = folder(client)
    assert mine["tickets"] == [{**ticket, "watchedSeconds": 80}]
    assert mine["yearCounts"] == {"diana": 1, "eileen": 0, "bella": 0, "fiona": 0, "gladys": 0, "asoul": 0}


def test_concurrent_lives_and_calendar_filters(setup):
    client, game, calendar, clock = setup
    live(calendar, "manual_duo", memberIds=["diana", "ava", "eileen", "diana"], categories=["电台"])
    live(calendar, "manual_group", start=NOW - 10, memberIds=["asoul"])
    live(calendar, "manual_former", memberIds=["ava", "carol"])
    live(calendar, "manual_post", kind="other", title="嘉然投稿")
    live(calendar, "manual_cancelled", status="cancelled")
    live(calendar, "manual_hidden")
    calendar.put_override("manual_hidden", CalendarOverrideBody(hidden=True))
    live(calendar, "manual_future", start=NOW + 90)
    presence(client)
    assert progress(game.store) == {"manual_duo": 5, "manual_group": 5}
    clock.t += 55
    assert len(presence(client)["ticketNew"]) == 2
    mine = folder(client)
    assert [ticket["eventId"] for ticket in mine["tickets"]] == ["manual_group", "manual_duo"]
    assert mine["tickets"][1]["memberIds"] == ["diana", "eileen"]
    assert mine["tickets"][1]["type"] == "radio"
    assert mine["yearCounts"]["diana"] == mine["yearCounts"]["eileen"] == mine["yearCounts"]["asoul"] == 1


def test_long_gap_and_event_start_limit_credit(setup):
    client, game, calendar, clock = setup
    live(calendar, "manual_live", start=NOW - 2)
    presence(client)
    assert progress(game.store) == {"manual_live": 2}
    clock.t += 61
    presence(client)
    assert progress(game.store) == {"manual_live": 7}
    clock.t += 60
    assert presence(client)["ticketNew"][0]["watchedSeconds"] == 67


def test_ics_default_duration(setup):
    client, game, calendar, clock = setup
    ics = ("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:test\nDTSTART;TZID=Asia/Shanghai:20261207T195900\n"
           "SUMMARY:心宜突击\nEND:VEVENT\nEND:VCALENDAR")
    event, = parse_ics(ics, calendar.config.members)
    game.store.calendar_sync_result("", NOW, events=[event])
    presence(client)
    clock.t = event.start_at + 3599
    presence(client)
    clock.t += 1
    presence(client)
    assert progress(game.store) == {event.id: 10}


def test_off_disables_storage_and_public_view(setup, monkeypatch):
    client, game, calendar, clock = setup
    live(calendar, "manual_live")
    assert client.get("/api/economy").json()["tickets"] == {"enabled": True, "minutes": 1}
    presence(client)
    clock.t += 55
    assert presence(client)["ticketNew"]
    monkeypatch.delitem(game.manifest.economy, "tickets")
    clock.t += 20
    assert "ticketNew" not in presence(client)
    assert progress(game.store) == {"manual_live": 60}
    assert folder(client) == {"tickets": [], "yearCounts": {}}
    assert client.get("/api/economy").json()["tickets"] == {"enabled": False}


def test_unavailable_calendar_does_not_interrupt_presence(setup, monkeypatch):
    client, game, calendar, clock = setup
    live(calendar, "manual_live")
    stale = CalendarService(game.store, CalendarConfig(source_url="https://calendar.example.test/feed"), now=clock)
    monkeypatch.setattr(main, "calendar_service", stale)
    assert "ticketNew" not in presence(client)
    assert progress(game.store) == {}

    def unavailable(*args):
        raise RuntimeError("calendar unavailable")

    monkeypatch.setattr(stale, "ticket_events", unavailable)
    assert "ticketNew" not in presence(client)
    assert progress(game.store) == {}


def test_earned_face_is_frozen_and_only_its_save_can_read_or_ack(setup):
    client, game, calendar, clock = setup
    live(calendar, "manual_live")
    assert client.get("/api/tickets").status_code == 401
    presence(client)
    clock.t += 55
    ticket, = presence(client)["ticketNew"]
    calendar.put_override("manual_live", CalendarOverrideBody(patch={
        "title": "乃琳电台", "memberIds": ["eileen"], "startAt": NOW - 86400,
    }))
    assert client.post("/api/tickets/seen", json={"eventId": "manual_live"}, headers=headers(OTHER)).status_code == 200
    clock.t += 20
    assert presence(client)["ticketNew"] == [{**ticket, "watchedSeconds": 80}]
    assert "ticketNew" not in presence(client, OTHER)
    assert folder(client, OTHER)["tickets"] == []
    assert game.store.calendar_delete_manual("manual_live")
    mine = folder(client)
    assert mine["tickets"] == [{**ticket, "watchedSeconds": 80}]
    assert mine["yearCounts"]["diana"] == 1 and mine["yearCounts"]["eileen"] == 0


@pytest.mark.parametrize(("title", "categories", "expected"), [
    ("嘉然突击电台", [], "surprise"),
    ("晚间聊天", ["电台"], "radio"),
    ("贝拉生日会", ["日常"], "show"),
    ("思诺游戏直播", [], "regular"),
    ("乃琳直播", ["日常"], "regular"),
    ("乃琳直播", [], "other"),
])
def test_live_type(title, categories, expected):
    assert live_type(title, categories) == expected


@pytest.mark.parametrize("config", [None, [], {"minutes": 0}, {"minutes": True}, {"minutes": 1.5}])
def test_config_validates_ticket_minutes(config):
    with pytest.raises(ValueError, match="tickets"):
        check({"tickets": config})


def test_config_defaults_to_fifteen_minutes(setup):
    client, game, _, _ = setup
    game.manifest.economy["tickets"] = {}
    assert main.tickets.required_seconds == 900
    assert client.get("/api/economy").json()["tickets"] == {"enabled": True, "minutes": 15}
