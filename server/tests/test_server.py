import pytest
from fastapi.testclient import TestClient

from app.main import app, manager
from app.rooms import MAX_ROOM_SIZE, RoomManager, new_room_id
from fixtures import assert_pong


@pytest.fixture(autouse=True)
def _clean():
    manager.rooms.clear()
    manager.by_save.clear()
    yield
    manager.rooms.clear()
    manager.by_save.clear()


def join(ws, room="r1", nick="a"):
    ws.send_json({"type": "join", "room": room, "nick": nick, "character": "嘉然"})
    return ws.receive_json()


def test_healthz():
    r = TestClient(app).get("/healthz")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_room_id_is_long_and_random():
    ids = {new_room_id() for _ in range(100)}
    assert len(ids) == 100
    assert all(len(i) >= 20 for i in ids)


def test_room_manager_max_20():
    class Dummy:
        async def send_json(self, data): ...

    m = RoomManager()
    for i in range(MAX_ROOM_SIZE):
        m.join("x", f"n{i}", "c", Dummy())
    with pytest.raises(Exception):
        m.join("x", "extra", "c", Dummy())


def test_join_tap_emote_leave_broadcast():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    with c.websocket_connect("/ws") as a, c.websocket_connect("/ws") as b:
        ja = join(a, nick="alice")
        assert ja["type"] == "joined" and len(ja["members"]) == 1
        jb = join(b, nick="bob")
        assert len(jb["members"]) == 2
        assert a.receive_json()["type"] == "member_joined"

        b.send_json({"type": "tap", "count": 7})
        ta = a.receive_json()
        assert ta["type"] == "tap" and ta["count"] == 7 and ta["total"] == 7 and ta["id"] == jb["you"]
        assert b.receive_json()["type"] == "tap"

        a.send_json({"type": "emote", "emote": "thumbup"})
        assert b.receive_json() == {"type": "emote", "id": ja["you"], "emote": "thumbup"}
        a.receive_json()

        b.send_json({"type": "leave"})
        assert a.receive_json() == {"type": "member_left", "id": jb["you"]}


def test_not_joined_and_bad_message():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    with c.websocket_connect("/ws") as ws:
        ws.send_json({"type": "tap", "count": 1})
        assert ws.receive_json()["code"] == "not_joined"
        ws.send_json({"type": "nope"})
        assert ws.receive_json()["code"] == "bad_message"
        ws.send_json({"type": "tap", "count": 0})
        assert ws.receive_json()["code"] == "bad_message"


def test_malformed_frames_get_bad_message_and_keep_the_connection():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    with c.websocket_connect("/ws") as ws:
        ws.send_text("hello")
        assert ws.receive_json()["code"] == "bad_message"
        ws.send_bytes(b"x")
        assert ws.receive_json()["code"] == "bad_message"
        ws.send_json({"type": "ping"})
        assert_pong(ws.receive_json())


def test_room_full_over_websocket():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    socks = []
    try:
        for i in range(MAX_ROOM_SIZE):
            ws = c.websocket_connect("/ws").__enter__()
            socks.append(ws)
            assert join(ws, room="full", nick=f"n{i}")["type"] == "joined"
        extra = c.websocket_connect("/ws").__enter__()
        socks.append(extra)
        extra.send_json({"type": "join", "room": "full", "nick": "x"})
        assert extra.receive_json()["code"] == "room_full"
    finally:
        for s in reversed(socks):
            s.__exit__(None, None, None)


def test_cors_preflight_and_create_room():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    r = c.options(
        "/rooms",
        headers={"Origin": "http://tauri.localhost", "Access-Control-Request-Method": "POST"},
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] in ("*", "http://tauri.localhost")
    r = c.post("/rooms", headers={"Origin": "http://tauri.localhost"})
    assert r.status_code == 200 and len(r.json()["room"]) >= 20
    assert "access-control-allow-origin" in r.headers


def test_created_room_can_be_joined():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    room = c.post("/rooms").json()["room"]
    with c.websocket_connect("/ws") as ws:
        assert join(ws, room=room)["room"] == room


def test_room_open_tells_whether_a_room_has_members_without_making_it():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    assert c.get("/rooms/gone").json() == {"room": "gone", "open": False}
    assert "gone" not in manager.rooms
    with c.websocket_connect("/ws") as ws:
        join(ws, room="here")
        assert c.get("/rooms/here").json() == {"room": "here", "open": True}
    # The last member left: the room is gone with it.
    assert c.get("/rooms/here").json()["open"] is False
    assert c.get("/rooms/" + "x" * 65).json()["open"] is False


def test_state_updates_character_and_nick():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    with c.websocket_connect("/ws") as a, c.websocket_connect("/ws") as b:
        ja = join(a, nick="alice")
        join(b, nick="bob")
        a.receive_json()  # member_joined(bob)
        a.send_json({"type": "state", "character": "贝拉", "nick": "alice2"})
        expected = {"type": "state", "id": ja["you"], "character": "贝拉", "nick": "alice2", "plate": None, "status": None}
        assert b.receive_json() == expected
        assert a.receive_json() == expected
        # nick only keeps the previous character
        a.send_json({"type": "state", "nick": "alice3"})
        msg = b.receive_json()
        assert msg["character"] == "贝拉" and msg["nick"] == "alice3"
        a.receive_json()
        # empty state is rejected
        a.send_json({"type": "state"})
        assert a.receive_json()["code"] == "bad_message"


def test_ping_pong_even_before_join():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    with c.websocket_connect("/ws") as ws:
        ws.send_json({"type": "ping"})
        assert_pong(ws.receive_json())


def test_tap_totals_accumulate_and_oversized_batch_rejected():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    with c.websocket_connect("/ws") as ws:
        me = join(ws)["you"]
        ws.send_json({"type": "tap", "count": 3})
        ws.send_json({"type": "tap", "count": 4})
        # Both came within one room tick: they go out added up.
        assert ws.receive_json() == {"type": "tap", "id": me, "count": 7, "total": 7}
        ws.send_json({"type": "tap", "count": 2})
        assert ws.receive_json()["total"] == 9
        ws.send_json({"type": "tap", "count": 100000})
        assert ws.receive_json()["code"] == "bad_message"


def test_member_left_on_disconnect():
    c = TestClient(app).__enter__()  # single portal/loop for every socket
    with c.websocket_connect("/ws") as a:
        join(a, nick="a")
        with c.websocket_connect("/ws") as b:
            jb = join(b, nick="b")
            assert a.receive_json()["type"] == "member_joined"
        assert a.receive_json() == {"type": "member_left", "id": jb["you"]}


def test_room_taps_are_rate_limited():
    c = TestClient(app).__enter__()
    with c.websocket_connect("/ws") as ws:
        join(ws)
        ws.send_json({"type": "tap", "count": 500})
        first = ws.receive_json()
        assert first["type"] == "tap" and first["count"] == 75 and first["total"] == 75
        ws.send_json({"type": "tap", "count": 500})  # budget spent: dropped silently
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "pong"


def test_room_tap_limit_is_per_connection_and_resets_on_reconnect():
    # Display-only: each socket has its own bucket. Rewards use the per-save budget instead.
    c = TestClient(app).__enter__()
    for nick in ("a", "a-again"):
        with c.websocket_connect("/ws") as ws:
            join(ws, room="r2", nick=nick)
            ws.send_json({"type": "tap", "count": 500})
            assert ws.receive_json()["count"] == 75
