import json
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

import app.live_status as live_status
from app import main
from app.calendar import CalendarConfig, CalendarManualBody, CalendarService
from app.game import Game, player_id_for
from app.live_status import (FALLBACK_SECONDS, LIVE_MEMBERS, LiveTracker, fetch_live_status, hold_end, live_times)
from app.store import Store
from app.tickets import TICKET_MEMBERS, Tickets
from fixtures import Clock, tiny_manifest

NOW = int(datetime.fromisoformat("2026-12-07T20:00:00+08:00").timestamp())
UIDS = {key: CalendarConfig().members[key]["uid"] for key in LIVE_MEMBERS}
HOUR = 3600


class Rooms:
    """A fake Bilibili batch status: every room off until set, or the error to raise."""

    def __init__(self) -> None:
        self.on: dict[str, int] = {}
        self.replay: set[str] = set()
        self.missing: set[str] = set()
        self.error: Exception | None = None
        self.calls: list[list[str]] = []

    def __call__(self, uids: list[str]) -> dict:
        self.calls.append(uids)
        if self.error is not None:
            raise self.error
        out = {}
        for member, uid in UIDS.items():
            if member in self.missing:
                continue
            status = 1 if member in self.on else 2 if member in self.replay else 0
            out[uid] = {"uid": int(uid), "live_status": status, "live_time": self.on.get(member, 0),
                        "title": f"{member} 的直播"}
        return out


@pytest.fixture
def setup():
    clock = Clock(NOW)
    store = Store()
    rooms = Rooms()
    tracker = LiveTracker(store, CalendarConfig().members, fetcher=rooms, now=clock)
    calendar = CalendarService(store, CalendarConfig(), now=clock, live=tracker)
    yield calendar, tracker, rooms, clock, store
    store.close()


def manual(calendar, event_id, start=NOW, members=("diana",), **extra):
    fields = {"title": "嘉然常规直播", "memberIds": list(members), "startAt": start, "endAt": start + HOUR,
              **extra}
    calendar.put_manual(event_id, CalendarManualBody(**fields))


def at(clock, tracker, t):
    clock.t = t
    tracker.poll()


def run(clock, tracker, t):
    """Poll once a minute up to [t], as the tracker's loop does."""
    while clock.t < t:
        clock.t = min(clock.t + 60, t)
        tracker.poll()


def times(calendar, event_id, t):
    found = [event for event in calendar.ticket_events(t - 60, t + 30) if event["id"] == event_id]
    return (found[0]["startAt"], found[0]["endAt"]) if found else None


def sessions(store):
    with store._reading() as db:
        return [dict(row) for row in db.execute("SELECT member, started_at, ended_at, last_seen_at FROM live_sessions "
                                                "ORDER BY started_at, member")]


def test_the_rooms_polled_are_the_ticket_members():
    assert TICKET_MEMBERS == LIVE_MEMBERS
    tracker = LiveTracker(Store(), CalendarConfig().members, fetcher=Rooms())
    assert list(tracker.uids) == list(LIVE_MEMBERS) and "ava" not in tracker.uids


def test_a_broadcast_opens_keeps_and_closes_its_session(setup):
    _, tracker, rooms, clock, store = setup
    rooms.on["diana"] = NOW - 120
    rooms.replay.add("bella")
    version = store.calendar_version
    at(clock, tracker, NOW)
    assert sessions(store) == [{"member": "diana", "started_at": NOW - 120, "ended_at": None, "last_seen_at": NOW}]
    assert store.calendar_version == version + 1
    at(clock, tracker, NOW + 60)
    assert sessions(store)[0]["last_seen_at"] == NOW + 60 and store.calendar_version == version + 1
    del rooms.on["diana"]
    at(clock, tracker, NOW + 120)
    assert sessions(store) == [{"member": "diana", "started_at": NOW - 120, "ended_at": NOW + 120,
                                "last_seen_at": NOW + 60}]
    assert store.calendar_version == version + 2
    assert tracker.last_ok_at == NOW + 120 and not tracker.last_error


def test_a_room_back_with_the_same_start_reopens_and_a_new_start_splits(setup):
    _, tracker, rooms, clock, store = setup
    rooms.on["diana"] = NOW
    at(clock, tracker, NOW)
    del rooms.on["diana"]
    at(clock, tracker, NOW + 60)
    rooms.on["diana"] = NOW
    at(clock, tracker, NOW + 120)
    assert sessions(store) == [{"member": "diana", "started_at": NOW, "ended_at": None, "last_seen_at": NOW + 120}]
    rooms.on["diana"] = NOW + 150
    at(clock, tracker, NOW + 180)
    assert [(s["started_at"], s["ended_at"]) for s in sessions(store)] == [(NOW, NOW + 120), (NOW + 150, None)]


def test_a_room_missing_from_the_answer_stays_as_it_was(setup):
    _, tracker, rooms, clock, store = setup
    rooms.on["diana"] = NOW
    at(clock, tracker, NOW)
    rooms.missing.add("diana")
    at(clock, tracker, NOW + 60)
    assert sessions(store)[0]["ended_at"] is None and sessions(store)[0]["last_seen_at"] == NOW


def test_an_odd_live_time_starts_at_the_poll(setup):
    _, tracker, rooms, clock, store = setup
    rooms.on["diana"] = NOW + 3 * HOUR
    at(clock, tracker, NOW)
    assert sessions(store)[0]["started_at"] == NOW


def test_failed_polls_back_off_and_change_nothing(setup):
    _, tracker, rooms, clock, store = setup
    rooms.on["diana"] = NOW
    at(clock, tracker, NOW)
    rooms.error = ValueError("live status code -412")
    at(clock, tracker, NOW + 60)
    assert tracker.last_error == "live status code -412" and tracker.last_ok_at == NOW
    assert tracker.last_poll_at == NOW + 60 and tracker.delay() == 120
    rooms.error = OSError("offline")
    for _ in range(5):
        tracker.poll()
    assert tracker.delay() == live_status.MAX_BACKOFF_SECONDS
    assert sessions(store)[0]["ended_at"] is None
    rooms.error = None
    tracker.poll()
    assert tracker.delay() == live_status.POLL_SECONDS and not tracker.last_error


def test_sessions_survive_a_restart(tmp_path):
    path = str(tmp_path / "live.db")
    clock, rooms = Clock(NOW), Rooms()
    store = Store(path)
    rooms.on["diana"] = NOW - 60
    LiveTracker(store, CalendarConfig().members, fetcher=rooms, now=clock).poll()
    store.close()
    store = Store(path)
    clock.t = NOW + 600
    tracker = LiveTracker(store, CalendarConfig().members, fetcher=rooms, now=clock)
    calendar = CalendarService(store, CalendarConfig(), now=clock, live=tracker)
    manual(calendar, "manual_live")
    tracker.poll()
    assert sessions(store) == [{"member": "diana", "started_at": NOW - 60, "ended_at": None, "last_seen_at": NOW + 600}]
    assert times(calendar, "manual_live", NOW + 600)[0] == NOW - 60
    store.close()


def test_after_a_restart_the_stored_broadcast_counts_before_the_first_poll(tmp_path):
    path = str(tmp_path / "live.db")
    clock, rooms = Clock(NOW - 10 * 60), Rooms()
    store = Store(path)
    rooms.on["diana"] = NOW - 10 * 60
    tracker = LiveTracker(store, CalendarConfig().members, fetcher=rooms, now=clock)
    run(clock, tracker, NOW + 5 * 60)
    store.close()
    store = Store(path)
    clock.t = NOW + 6 * 60
    tracker = LiveTracker(store, CalendarConfig().members, fetcher=rooms, now=clock)
    calendar = CalendarService(store, CalendarConfig(), now=clock, live=tracker)
    manual(calendar, "manual_live")
    tracker.started = True  # run() has begun, its first poll is not back yet.
    assert times(calendar, "manual_live", clock.t) == (NOW - 10 * 60, NOW + HOUR)
    store.close()


def test_without_a_poll_the_calendar_keeps_its_schedule(setup):
    calendar, _, _, clock, _ = setup
    manual(calendar, "manual_live")
    clock.t = NOW + 30 * 60
    assert times(calendar, "manual_live", clock.t) == (NOW, NOW + HOUR)


def test_a_long_broadcast_stays_on_past_its_hour_and_ends_when_the_room_goes_off(setup):
    calendar, tracker, rooms, clock, _ = setup
    manual(calendar, "manual_live")
    clock.t = NOW - 6 * 60
    rooms.on["diana"] = NOW - 5 * 60
    run(clock, tracker, NOW - 4 * 60)
    for t in (NOW + 30 * 60, NOW + 90 * 60, NOW + 150 * 60):
        run(clock, tracker, t)
        start, end = times(calendar, "manual_live", t)
        assert start == NOW - 5 * 60 and end == hold_end(t) and end >= t + 16 * 60 and end % 1800 == 0
    del rooms.on["diana"]
    run(clock, tracker, NOW + 160 * 60)
    assert times(calendar, "manual_live", NOW + 160 * 60) is None
    event, = [e for e in calendar.public_view("2026-12-07", "2026-12-08")["events"] if e["id"] == "manual_live"]
    assert (event["startAt"], event["endAt"]) == (NOW - 5 * 60, NOW + 151 * 60)
    assert calendar.ticket_event("manual_live")["endAt"] == NOW + 151 * 60


def test_a_short_broadcast_ends_before_its_hour(setup):
    calendar, tracker, rooms, clock, _ = setup
    manual(calendar, "manual_live")
    rooms.on["diana"] = NOW
    run(clock, tracker, NOW + 39 * 60)
    del rooms.on["diana"]
    run(clock, tracker, NOW + 42 * 60)
    assert times(calendar, "manual_live", NOW + 42 * 60) is None
    assert (calendar.ticket_event("manual_live")["startAt"], calendar.ticket_event("manual_live")["endAt"]) \
        == (NOW, NOW + 40 * 60)


def test_a_replay_loop_is_no_broadcast_and_a_late_start_is_waited_for(setup):
    calendar, tracker, rooms, clock, _ = setup
    manual(calendar, "manual_live")
    rooms.replay.add("diana")
    run(clock, tracker, NOW + 50 * 60)
    assert times(calendar, "manual_live", clock.t) == (NOW, hold_end(clock.t))
    run(clock, tracker, NOW + 61 * 60)
    assert times(calendar, "manual_live", clock.t) is None
    assert calendar.ticket_event("manual_live")["endAt"] == NOW + HOUR


def test_a_late_start_within_the_hour_is_the_event(setup):
    calendar, tracker, rooms, clock, _ = setup
    manual(calendar, "manual_live")
    run(clock, tracker, NOW + 44 * 60)
    rooms.on["diana"] = NOW + 45 * 60
    run(clock, tracker, NOW + 2 * HOUR)
    assert times(calendar, "manual_live", clock.t) == (NOW, hold_end(clock.t))


def test_a_broadcast_long_after_the_schedule_is_another_one(setup):
    calendar, tracker, rooms, clock, _ = setup
    manual(calendar, "manual_live")
    run(clock, tracker, NOW + 69 * 60)
    rooms.on["diana"] = NOW + 70 * 60
    run(clock, tracker, NOW + 71 * 60)
    assert times(calendar, "manual_live", clock.t) is None
    assert calendar.ticket_event("manual_live")["endAt"] == NOW + HOUR


def test_a_broken_stream_that_comes_back_is_the_same_event(setup):
    calendar, tracker, rooms, clock, _ = setup
    manual(calendar, "manual_live")
    rooms.on["diana"] = NOW
    run(clock, tracker, NOW + 89 * 60)
    del rooms.on["diana"]
    run(clock, tracker, NOW + 99 * 60)
    rooms.on["diana"] = NOW + 100 * 60
    run(clock, tracker, NOW + 3 * HOUR - 60)
    del rooms.on["diana"]
    run(clock, tracker, NOW + 3 * HOUR)
    event = calendar.ticket_event("manual_live")
    assert (event["startAt"], event["endAt"]) == (NOW, NOW + 3 * HOUR)


def test_a_joint_live_counts_in_any_of_its_rooms_and_the_group_room(setup):
    calendar, tracker, rooms, clock, _ = setup
    manual(calendar, "manual_pair", members=("eileen", "bella"))
    manual(calendar, "manual_group", start=NOW + 4 * HOUR, members=("asoul",))
    run(clock, tracker, NOW + 60)
    rooms.on["bella"] = NOW + 2 * 60
    run(clock, tracker, NOW + 4 * HOUR - 11 * 60)
    del rooms.on["bella"]
    # The group live starts right after: it is its own event, not the pair's coming back.
    rooms.on["asoul"] = NOW + 4 * HOUR - 10 * 60
    run(clock, tracker, NOW + 4 * HOUR)
    assert calendar.ticket_event("manual_pair")["endAt"] == NOW + 4 * HOUR - 10 * 60
    assert times(calendar, "manual_group", clock.t) == (NOW + 4 * HOUR - 10 * 60, NOW + 5 * HOUR)


def test_a_broadcast_goes_to_the_closest_event_only():
    events = [{"id": i, "kind": "live", "status": "confirmed", "allDay": False, "startAt": start,
               "endAt": start + HOUR, "memberIds": ["diana"]} for i, start in (("a", NOW), ("b", NOW + 40 * 60))]
    session = {"member": "diana", "started_at": NOW + 35 * 60, "ended_at": NOW + 2 * HOUR, "last_seen_at": 0}
    result = live_times(events, [session], NOW + 3 * HOUR, True)
    assert result == {"a": (NOW, NOW + HOUR), "b": (NOW + 35 * 60, NOW + 2 * HOUR)}
    other = {**events[0], "id": "c", "memberIds": ["ava"]}
    cancelled = {**events[0], "id": "d", "status": "cancelled"}
    assert live_times([other, cancelled], [session], NOW + 3 * HOUR, True) == {}


def test_without_fresh_polls_an_event_on_now_runs_the_fallback(setup):
    calendar, tracker, rooms, clock, _ = setup
    manual(calendar, "manual_live")
    manual(calendar, "manual_other", start=NOW + 10 * 60, members=("bella",))
    rooms.on["diana"] = NOW
    run(clock, tracker, NOW + 60)
    rooms.error = OSError("offline")
    run(clock, tracker, NOW + 70 * 60)
    assert times(calendar, "manual_live", clock.t) == (NOW, NOW + FALLBACK_SECONDS)
    assert times(calendar, "manual_other", clock.t) == (NOW + 10 * 60, NOW + 10 * 60 + FALLBACK_SECONDS)
    rooms.error = None
    del rooms.on["diana"]
    run(clock, tracker, NOW + 2 * HOUR)
    # No poll saw it go off: it keeps its scheduled end.
    assert calendar.ticket_event("manual_live")["endAt"] == NOW + HOUR


def test_attendance_counts_past_the_hour_while_the_room_is_on(monkeypatch, setup):
    calendar, tracker, rooms, clock, store = setup
    manifest = tiny_manifest()
    manifest.economy["tickets"] = {"minutes": 1}
    game = Game(store, manifest, now=clock)
    monkeypatch.setattr(main, "game", game)
    monkeypatch.setattr(main, "manifest", manifest)
    monkeypatch.setattr(main, "calendar_service", calendar)
    monkeypatch.setattr(main, "tickets", Tickets(lambda: game, lambda: main.calendar_service))
    manual(calendar, "manual_live")
    rooms.on["diana"] = NOW
    run(clock, tracker, NOW + 60)
    token = "live-status-save"
    with TestClient(main.app) as client:
        for t in (NOW + 90 * 60, NOW + 90 * 60 + 50):
            run(clock, tracker, t)
            assert client.post("/api/presence", json={"session": token, "tickets": True},
                               headers={"X-Player-Token": token}).status_code == 200
    with store._reading() as db:
        row = db.execute("SELECT watched_seconds, event_start FROM live_tickets WHERE player_id = ?",
                         (player_id_for(token),)).fetchone()
    assert row["watched_seconds"] == 55 and row["event_start"] == NOW


def test_the_admin_view_shows_the_poll_state(setup):
    calendar, tracker, rooms, clock, _ = setup
    rooms.error = ValueError("live status code -412")
    at(clock, tracker, NOW)
    assert calendar.admin_view(None, None)["live"] == {"members": list(LIVE_MEMBERS), "lastPollAt": NOW,
                                                       "lastOkAt": 0, "lastError": "live status code -412",
                                                       "stale": True}


class _Response:
    def __init__(self, body: bytes) -> None:
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self, size):
        return self.body[:size]


@pytest.mark.parametrize(("payload", "result"), [
    ({"code": 0, "data": {"1": {"live_status": 1}}}, {"1": {"live_status": 1}}),
    ({"code": 0, "data": []}, {}),
    ({"code": -412, "message": "请求被拦截"}, ValueError),
    ({"code": 0, "data": "x"}, ValueError),
])
def test_fetch_posts_the_uids_and_checks_the_answer(monkeypatch, payload, result):
    seen = []

    def urlopen(request, timeout):
        seen.append((request, timeout))
        return _Response(json.dumps(payload).encode())

    monkeypatch.setattr(live_status, "urlopen", urlopen)
    if result is ValueError:
        with pytest.raises(ValueError):
            fetch_live_status(["672328094"])
    else:
        assert fetch_live_status(["672328094"]) == result
    request, timeout = seen[0]
    assert request.full_url == live_status.STATUS_URL and timeout == 10 and request.get_method() == "POST"
    assert json.loads(request.data) == {"uids": [672328094]}
