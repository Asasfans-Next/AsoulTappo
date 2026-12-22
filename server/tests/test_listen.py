"""The room playlist, its clock, and the negotiated WebSocket messages."""
import time

import pytest
from fastapi.testclient import TestClient

from app import main
from app.listen import MAX_ENTRIES, PER_MEMBER, Listen
from app.rooms import MAX_ROOM_SIZE


class Clock:
    """A room has at most one scheduled song ending. Moving the clock runs it without sleeping."""

    def __init__(self):
        self.now = 1_800_000_000_000
        self.pending = None

    def __call__(self):
        return self.now

    def later(self, seconds, callback):
        assert self.pending is None
        self.due = self.now + round(seconds * 1000)
        self.pending = callback
        return self

    def cancel(self):
        self.pending = None

    def advance(self, ms):
        self.now += ms
        if self.pending and self.now >= self.due:
            callback, self.pending = self.pending, None
            callback()


@pytest.fixture
def playlist():
    clock = Clock()
    states = []
    return Listen(states.append, clock, clock.later), clock, states


def test_play_in_order_and_broadcast_each_change(playlist):
    songs, clock, states = playlist
    start = clock()
    assert songs.state() == {"type": "listen_state", "listeners": [], "current": None, "queue": [], "perMember": PER_MEMBER, "serverMs": start}
    songs.join("a")
    songs.join("b")
    songs.join("b")
    assert [s["listeners"] for s in states] == [["a"], ["a", "b"]]
    assert songs.request("a", "A_1-abc", 4_000) is None
    first = states[-1]["current"]["entry"]
    assert isinstance(first["id"], str) and first["id"]
    assert first == {"id": first["id"], "by": "a", "performanceId": "A_1-abc", "durationMs": 4_000, "at": start}
    clock.advance(100)
    assert songs.request("b", "b", 1_000) is None
    clock.advance(2_900)
    assert songs.request("a", "c" * 64, 1_200_000) is None
    second, third = states[-1]["queue"]
    assert [e["performanceId"] for e in (second, third)] == ["b", "c" * 64]
    assert second["at"] == start + 100 and third["at"] == start + 3_000
    assert len({e["id"] for e in (first, second, third)}) == 3
    clock.advance(999)
    assert len(states) == 5 and states[-1]["current"] == {"entry": first, "startedAt": start}
    clock.advance(1)
    assert states[-1] == {"type": "listen_state", "listeners": ["a", "b"], "queue": [third],
                          "current": {"entry": second, "startedAt": clock()}, "perMember": PER_MEMBER, "serverMs": clock()}
    clock.advance(1_005)  # A late callback starts the next song when it actually runs.
    assert states[-1]["current"] == {"entry": third, "startedAt": clock()}
    assert states[-1]["queue"] == []
    clock.advance(1_200_000)
    assert len(states) == 8 and states[-1]["current"] is None and clock.pending is None
    assert states[2]["queue"] == [] and states[4]["queue"] == [second, third]


def test_listener_limits_and_finished_song_frees_a_slot(playlist):
    songs, clock, states = playlist
    assert songs.request("a", "x", 6_000) == "not_listener"
    assert not states
    songs.join("a")
    assert songs.request("a", "0", 15_000) is None
    clock.advance(2_999)
    assert songs.request("a", "1", 15_000) == "too_fast"
    clock.advance(1)
    assert songs.request("a", "1", 15_000) is None
    for n in range(2, PER_MEMBER):
        clock.advance(3_000)
        assert songs.request("a", str(n), 15_000) is None
    assert songs.request("a", "more", 15_000) == "full"
    assert len(states) == 1 + PER_MEMBER == 6
    clock.advance(3_000)
    assert songs.request("a", "more", 15_000) is None
    assert states[-1]["current"]["entry"]["performanceId"] == "1"
    assert [e["performanceId"] for e in states[-1]["queue"]] == ["2", "3", "4", "more"]


def test_room_limit_counts_the_playing_song(playlist):
    songs, clock, states = playlist
    assert MAX_ENTRIES == MAX_ROOM_SIZE * PER_MEMBER
    for n in range(MAX_ENTRIES + 1):
        songs.join(str(n))
    for n in range(MAX_ENTRIES):
        assert songs.request(str(n), "song", 6_000) is None
    last = str(MAX_ENTRIES)
    assert songs.request(last, "song", 6_000) == "full"
    assert len(states[-1]["queue"]) == MAX_ENTRIES - 1
    clock.advance(6_000)
    assert songs.request(last, "song", 6_000) is None


def test_withdraw_by_entry_and_replace_the_timer(playlist):
    songs, clock, states = playlist
    for member in "abc":
        songs.join(member)
        assert songs.request(member, "same-song", 10_000) is None
    first = states[-1]["current"]["entry"]
    second, third = states[-1]["queue"]
    assert songs.withdraw("a", second["id"]) == "not_yours"
    assert songs.withdraw("b", first["id"]) == "not_yours"
    assert songs.withdraw("a", "missing") == "not_yours"
    assert len(states) == 6
    clock.advance(2_000)
    assert songs.withdraw("b", second["id"]) is None
    assert states[-1]["queue"] == [third]
    assert songs.withdraw("a", first["id"]) is None
    assert states[-1]["current"] == {"entry": third, "startedAt": clock()}
    assert states[-1]["queue"] == []
    clock.advance(8_000)
    assert len(states) == 8
    clock.advance(2_000)
    assert states[-1]["current"] is None and clock.pending is None


def test_stop_listening_and_depart_are_distinct(playlist):
    songs, clock, states = playlist
    songs.join("a")
    songs.join("b")
    songs.request("a", "current", 10_000)
    first = states[-1]["current"]
    clock.advance(3_000)
    songs.request("a", "queued", 10_000)
    songs.leave("a")
    assert states[-1]["listeners"] == ["b"] and len(states[-1]["queue"]) == 1
    songs.leave("a", departed=True)
    assert states[-1]["queue"] == [] and states[-1]["current"] == first
    clock.advance(7_000)
    assert states[-1]["current"] is None


def test_last_listener_clears_playlist_and_rejoining_keeps_request_interval(playlist):
    songs, clock, states = playlist
    songs.join("a")
    songs.request("a", "current", 10_000)
    clock.advance(3_000)
    songs.request("a", "queued", 10_000)
    songs.leave("a")
    assert states[-1] == {"type": "listen_state", "listeners": [], "current": None, "queue": [], "perMember": PER_MEMBER, "serverMs": clock()}
    assert clock.pending is None
    songs.join("a")
    assert songs.request("a", "x", 1_000) == "too_fast"


def join(ws, nick, **extra):
    ws.send_json({"type": "join", "room": "listen-test", "nick": nick, **extra})
    joined = ws.receive_json()
    assert joined["type"] == "joined"
    return joined


def test_negotiation_initial_snapshot_spectators_and_private_errors():
    with TestClient(main.app) as client, client.websocket_connect("/ws") as old, client.websocket_connect("/ws") as a:
        assert "listen" not in join(old, "old", motionVersion=4)["features"]
        old.send_json({"type": "listen_join"})
        old.send_json({"type": "listen_request"})
        old.send_json({"type": "listen_withdraw", "entryId": "unknown"})
        old.send_json({"type": "ping"})
        assert old.receive_json()["type"] == "pong"
        joined = join(a, "a", listen=True)
        assert "listen" in joined["features"]
        assert old.receive_json()["type"] == "member_joined"
        initial = a.receive_json()
        assert initial["type"] == "listen_state" and initial["listeners"] == []
        request = {"type": "listen_request", "performanceId": "song", "durationMs": 60_000}
        a.send_json(request)
        assert a.receive_json() == {"type": "listen_error", "code": "not_listener"}
        a.send_json({"type": "listen_join"})
        assert a.receive_json()["listeners"] == [joined["you"]]
        a.send_json(request)
        current = a.receive_json()["current"]
        with client.websocket_connect("/ws") as b:
            other = join(b, "b", listen=True, motionVersion=4)
            assert "listen" in other["features"] and "poke" in other["features"]
            assert b.receive_json()["current"] == current
            assert a.receive_json()["type"] == old.receive_json()["type"] == "member_joined"
            withdraw = {"type": "listen_withdraw", "entryId": current["entry"]["id"]}
            b.send_json(withdraw)
            assert b.receive_json() == {"type": "listen_error", "code": "not_yours"}
            a.send_json(request)
            assert a.receive_json() == {"type": "listen_error", "code": "too_fast"}
            a.send_json(withdraw)
            state = a.receive_json()
            assert state == b.receive_json() and state["current"] is None
            a.send_json({"type": "listen_leave"})
            state = a.receive_json()
            assert state == b.receive_json() and state["listeners"] == []
            old.send_json({"type": "ping"})
            assert old.receive_json()["type"] == "pong"


def test_bad_requests_are_listen_errors_and_do_not_consume_a_slot():
    with TestClient(main.app) as client, client.websocket_connect("/ws") as ws:
        join(ws, "a", listen=True)
        ws.receive_json()
        ws.send_json({"type": "listen_join"})
        ws.receive_json()
        request = {"type": "listen_request", "performanceId": "song", "durationMs": 1_000}
        invalid = [{"type": "listen_request"}]
        invalid.extend({**request, "performanceId": value} for value in ("", "a" * 129, "a/b", "a b", "a\n", "歌", 123, None))
        invalid.extend({**request, "durationMs": value} for value in (999, 1_200_001, 1000.0, "1000", True, None))
        for message in invalid:
            ws.send_json(message)
            assert ws.receive_json() == {"type": "listen_error", "code": "bad_request"}, message
        ws.send_json(request)
        assert ws.receive_json()["current"]["entry"]["durationMs"] == 1_000


def test_catalog_ids_with_colons_and_dots_are_requested():
    with TestClient(main.app) as client, client.websocket_connect("/ws") as ws:
        join(ws, "a", listen=True)
        ws.receive_json()
        ws.send_json({"type": "listen_join"})
        ws.receive_json()
        performance = "sweep:BV1na1gzcEj4:p1:1848000"
        ws.send_json({"type": "listen_request", "performanceId": performance, "durationMs": 60_000})
        assert ws.receive_json()["current"]["entry"]["performanceId"] == performance


def test_disconnect_removes_pending_tracks_and_room_close_cancels_timer(monkeypatch):
    clock = Clock()
    monkeypatch.setattr(main, "Listen", lambda broadcast: Listen(broadcast, clock, clock.later))
    with TestClient(main.app) as client, client.websocket_connect("/ws") as a:
        me = join(a, "a", listen=True)["you"]
        a.receive_json()
        a.send_json({"type": "listen_join"})
        a.receive_json()
        with client.websocket_connect("/ws") as b:
            other = join(b, "b", listen=True)["you"]
            b.receive_json()
            a.receive_json()
            b.send_json({"type": "listen_join"})
            assert a.receive_json() == b.receive_json()
            for song in ("first", "second"):
                b.send_json({"type": "listen_request", "performanceId": song, "durationMs": 30_000})
                state = a.receive_json()
                assert state == b.receive_json()
                clock.advance(3_000)
            assert len(state["queue"]) == 1
        left = a.receive_json()
        assert left["listeners"] == [me] and left["current"] == state["current"] and left["queue"] == []
        assert a.receive_json() == {"type": "member_left", "id": other}
        assert clock.pending is not None
    assert clock.pending is None and "listen-test" not in main.manager.rooms


def test_info_omits_empty_fm_api_and_trims_the_url(monkeypatch):
    client = TestClient(main.app)
    monkeypatch.delenv("ASOULTAPPO_FM_API", raising=False)
    assert "fmApi" not in client.get("/api/info").json()
    for value in ("", " \t ", " /// "):
        monkeypatch.setenv("ASOULTAPPO_FM_API", value)
        assert "fmApi" not in client.get("/api/info").json()
    monkeypatch.setenv("ASOULTAPPO_FM_API", "  https://example.org/fm/api/// \n")
    assert client.get("/api/info").json()["fmApi"] == "https://example.org/fm/api"


def test_pong_has_server_time():
    with TestClient(main.app) as client, client.websocket_connect("/ws") as ws:
        join(ws, "a", listen=True)
        ws.receive_json()
        before = time.time_ns() // 1_000_000
        ws.send_json({"type": "ping"})
        pong = ws.receive_json()
        assert pong["type"] == "pong" and type(pong["serverMs"]) is int
        assert before <= pong["serverMs"] <= time.time_ns() // 1_000_000


def test_playlist_messages_after_leaving_the_room_are_ignored():
    with TestClient(main.app) as client, client.websocket_connect("/ws") as ws:
        join(ws, "a", listen=True)
        assert ws.receive_json()["type"] == "listen_state"
        ws.send_json({"type": "leave"})
        for message in ({"type": "listen_join"}, {"type": "listen_request", "performanceId": "song", "durationMs": 60_000},
                        {"type": "listen_withdraw", "entryId": "x"}, {"type": "listen_leave"}):
            ws.send_json(message)
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "pong"
