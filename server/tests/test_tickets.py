import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from threading import Barrier

import pytest
from fastapi.testclient import TestClient

from app import main
from app.calendar import CalendarConfig, CalendarManualBody, CalendarOverrideBody, CalendarService, parse_ics
from app.economy import check
from app.game import Game, player_id_for
from app.store import SCHEMA, Store, day_of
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
    monkeypatch.setattr(main.tickets, "_active", None)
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
                      "type": "regular", "title": "嘉然常规直播", "watchedSeconds": 60, "earnedAt": NOW + 55,
                      "makeup": False}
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
    assert folder(client) == {"tickets": [], "yearCounts": {}, "makeupOffers": []}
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


def makeup(client, event_id, token=TOKEN, **body):
    return client.post("/api/tickets/makeup", json={"eventId": event_id, **body}, headers=headers(token))


@pytest.fixture
def makeup_setup(setup):
    _, game, _, _ = setup
    game.manifest.economy["tickets"]["makeup"] = {"price": 300, "days": 7}
    return setup


def test_makeup_disabled_by_default(setup):
    client, game, calendar, _ = setup
    live(calendar, "manual_ended", start=NOW - 3600, end=NOW - 1)
    assert folder(client)["makeupOffers"] == []
    assert makeup(client, "manual_ended").json()["detail"]["code"] == "ticket_unavailable"
    assert not game.store.has_player(PID)


@pytest.mark.parametrize("config", [
    [], {}, {"price": 0}, {"price": True}, {"price": 300, "days": 0}, {"price": 300, "days": 1.5},
])
def test_makeup_config_validation(config):
    with pytest.raises(ValueError, match=r"tickets.makeup"):
        check({"tickets": {"makeup": config}})


def test_makeup_offers_only_eligible_calendar_events(makeup_setup):
    client, _, calendar, _ = makeup_setup
    live(calendar, "manual_recent", start=NOW - 3600, end=NOW)
    live(calendar, "manual_expired", start=NOW - 8 * 86400, end=NOW - 7 * 86400)
    live(calendar, "manual_active")
    live(calendar, "manual_future", start=NOW + 10)
    live(calendar, "manual_post", start=NOW - 600, end=NOW - 1, kind="other")
    live(calendar, "manual_former", start=NOW - 600, end=NOW - 1, memberIds=["carol"])
    offer, = folder(client)["makeupOffers"]
    assert offer == {"eventId": "manual_recent", "date": "2026-12-07", "memberIds": ["diana"],
                     "type": "regular", "title": "嘉然常规直播", "price": 300}
    for event_id in ("manual_expired", "manual_active", "manual_future", "manual_post", "manual_former", "missing"):
        reply = makeup(client, event_id)
        assert reply.status_code == 409 and reply.json()["detail"]["code"] == "ticket_unavailable"
    assert client.post("/api/tickets/makeup", json={"eventId": "manual_recent"}).status_code == 401


def test_makeup_preserves_partial_attendance_and_burns_shards(makeup_setup):
    client, game, calendar, clock = makeup_setup
    live(calendar, "manual_partial", end=NOW + 30)
    presence(client)
    clock.t += 20
    presence(client)
    clock.t += 10
    game.store.update_player(PID, shards=380)
    assert folder(client)["makeupOffers"][0]["eventId"] == "manual_partial"
    changed = makeup(client, "manual_partial", price=250)
    assert changed.status_code == 409 and changed.json()["detail"]["code"] == "price_changed"

    response = makeup(client, "manual_partial")
    assert response.status_code == 200
    assert response.json()["shards"] == 80
    ticket = response.json()["ticket"]
    assert ticket["makeup"] and ticket["watchedSeconds"] == 25 and ticket["earnedAt"] == clock.t
    assert game.store.ledger_amount(PID, day_of(clock.t), "ticket") == -300
    assert "ticketNew" not in presence(client)
    calendar.put_override("manual_partial", CalendarOverrideBody(patch={"title": "新标题", "memberIds": ["eileen"]}))
    mine = folder(client)
    assert mine["tickets"] == [ticket]
    assert mine["makeupOffers"] == [] and mine["yearCounts"]["diana"] == 0
    assert folder(client, OTHER)["tickets"] == []
    assert folder(client, OTHER)["makeupOffers"][0]["eventId"] == "manual_partial"
    assert makeup(client, "manual_partial").json()["detail"]["code"] == "ticket_held"


def test_makeup_refuses_a_ticket_already_earned_live(makeup_setup):
    client, game, calendar, clock = makeup_setup
    live(calendar, "manual_live", end=NOW + 60)
    presence(client)
    clock.t += 55
    assert presence(client)["ticketNew"]
    clock.t += 5
    assert folder(client)["makeupOffers"] == []
    assert makeup(client, "manual_live").json()["detail"]["code"] == "ticket_held"
    assert game.store.ledger_amount(PID, day_of(clock.t), "ticket") == 0


def test_makeup_insufficient_shards_rolls_back_ticket_and_keeps_progress(makeup_setup):
    client, game, calendar, clock = makeup_setup
    live(calendar, "manual_partial", end=NOW + 10)
    presence(client)
    clock.t += 10
    game.store.update_player(PID, shards=299)
    reply = makeup(client, "manual_partial")
    assert reply.status_code == 409 and reply.json()["detail"]["code"] == "no_shards"
    assert game.store.get_player(PID, clock.t)["shards"] == 299
    assert folder(client)["tickets"] == []
    assert progress(game.store) == {"manual_partial": 5}
    assert game.store.ledger_amount(PID, day_of(clock.t), "ticket") == 0


@pytest.mark.parametrize("same_event", [True, False])
def test_simultaneous_makeup_requests_charge_at_most_once(makeup_setup, same_event):
    client, game, calendar, clock = makeup_setup
    presence(client)
    game.store.update_player(PID, shards=600 if same_event else 300)
    live(calendar, "manual_one", start=NOW - 600, end=NOW - 1)
    live(calendar, "manual_two", start=NOW - 600, end=NOW - 1)
    start = Barrier(2)

    def buy(event_id):
        start.wait(timeout=5)
        return makeup(client, event_id)

    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(buy, ("manual_one", "manual_one" if same_event else "manual_two")))
    assert sorted(reply.status_code for reply in replies) == [200, 409]
    refused = next(reply for reply in replies if reply.status_code == 409)
    assert refused.json()["detail"]["code"] == ("ticket_held" if same_event else "no_shards")
    assert game.store.get_player(PID, clock.t)["shards"] == (300 if same_event else 0)
    assert len(folder(client)["tickets"]) == 1
    assert game.store.ledger_amount(PID, day_of(clock.t), "ticket") == -300


def test_makeup_migration_keeps_existing_tickets(tmp_path):
    path = str(tmp_path / "tickets.db")
    db = sqlite3.connect(path)
    db.executescript(SCHEMA.replace("  makeup INTEGER NOT NULL DEFAULT 0,\n", ""))
    db.execute("INSERT INTO live_tickets (player_id, event_id, watched_seconds, earned_at, event_start, member_ids, "
               "kind, title) VALUES (?, 'manual_old', 60, ?, ?, '[\"diana\"]', 'regular', '嘉然直播')", (PID, NOW, NOW))
    db.commit()
    db.close()
    store = Store(path)
    try:
        ticket, = store.earned_tickets(PID)
        assert ticket["eventId"] == "manual_old" and ticket["makeup"] is False
    finally:
        store.close()


def test_year_counts_follow_the_event_date_in_shanghai(setup):
    client, _, calendar, clock = setup
    clock.t = int(datetime.fromisoformat("2027-01-01T00:00:05+08:00").timestamp())
    live(calendar, "manual_before_midnight", start=int(clock.t) - 30, end=int(clock.t) + 100)
    live(calendar, "manual_after_midnight", start=int(clock.t) - 5, end=int(clock.t) + 100, memberIds=["eileen"])
    presence(client)
    clock.t += 55
    presence(client)
    mine = folder(client)
    assert [ticket["date"] for ticket in mine["tickets"]] == ["2027-01-01", "2026-12-31"]
    assert mine["yearCounts"]["eileen"] == 1 and mine["yearCounts"]["diana"] == 0


def test_the_broadcasts_on_are_read_once_a_span(setup, monkeypatch):
    client, game, calendar, clock = setup
    live(calendar, "manual_live")
    reads = []
    real = calendar.ticket_events
    monkeypatch.setattr(calendar, "ticket_events", lambda lower, upper: reads.append(lower) or real(lower, upper))
    clock.t = NOW - NOW % 30
    for _ in range(3):
        presence(client)
        clock.t += 9
    assert len(reads) == 1
    clock.t += 30
    presence(client)
    assert len(reads) == 2
