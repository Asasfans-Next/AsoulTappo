import time

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.cards import DropConfig
from app.game import Game, player_id_for
from app.guard import Guard
from app.store import Store

from fixtures import Clock, SeqRng, tiny_manifest

TOKEN = "t" * 32
H = {"X-Player-Token": TOKEN}
BATCH = {"session": "test-session-0001", "sequence": 1}


@pytest.fixture()
def client(monkeypatch):
    g = Game(Store(":memory:"), tiny_manifest(), DropConfig(max_taps_per_sec=10**5),
             SeqRng(0.0), Clock())
    g.status(TOKEN)
    g.now.t += 1
    monkeypatch.setattr(main, "game", g)
    main.manager.rooms.clear()
    main.manager.by_save.clear()
    with TestClient(main.app) as c:  # one portal/event loop shared by all sockets
        yield c


def test_token_required(client):
    assert client.get("/api/me").status_code == 401
    assert client.post("/api/activity", json={**BATCH, "taps": 1}).status_code == 401
    assert client.get("/api/me", headers={"X-Player-Token": "short"}).status_code == 401


class _Seen(Guard):
    def __init__(self):
        self.batches = []

    def judge(self, batch, notes):
        self.batches.append(batch)
        return 0.0


def test_a_batch_reaches_the_guard_with_its_headers_less_credentials_and_addresses(client):
    seen = _Seen()
    main.game.guard = seen
    client.post("/api/activity", json={**BATCH, "taps": 3},
                headers={**H, "Origin": "tauri://localhost", "X-Forwarded-For": "203.0.113.9", "Cookie": "a=b"})
    got = seen.batches[0].headers
    assert got["origin"] == "tauri://localhost"
    assert not {"x-player-token", "x-forwarded-for", "cookie"} & set(got)


def test_a_batch_names_its_save_session_and_sequence(client):
    seen = _Seen()
    main.game.guard = seen
    client.post("/api/activity", json={**BATCH, "taps": 3}, headers=H)
    batch = seen.batches[0]
    assert (batch.save, batch.session, batch.sequence) == (player_id_for(TOKEN), BATCH["session"], 1)


def test_the_guard_is_told_of_every_request_made_for_a_save(client):
    guard, calls = Guard(), []
    guard.seen = lambda *call: calls.append(call)
    main.game.guard = guard
    client.get("/api/me", headers={**H, "Origin": "tauri://localhost", "X-Forwarded-For": "203.0.113.9"})
    client.post("/api/presence", json={"session": BATCH["session"]}, headers=H)
    assert client.get("/api/me").status_code == 401
    assert [(save, method, path) for save, method, path, _, _ in calls] == [
        (player_id_for(TOKEN), "GET", "/api/me"), (player_id_for(TOKEN), "POST", "/api/presence")]
    assert calls[0][3]["origin"] == "tauri://localhost" and not {"x-player-token", "x-forwarded-for"} & set(calls[0][3])
    assert calls[0][4] == main.game.now()


def test_a_rule_failing_on_a_request_does_not_fail_the_request(client):
    guard = Guard()
    guard.seen = lambda *call: 1 / 0
    main.game.guard = guard
    assert client.get("/api/me", headers=H).status_code == 200


def test_activity_resonance_collection_flow(client):
    r = client.post("/api/activity", json={**BATCH, "taps": 25}, headers=H).json()
    assert r["credited"] == r["totals"]["taps"] == 25
    # 2800 * ln(1.025) = 69.1
    assert r["shards"] == 1639 and r["income"]["taps"] == 25
    r = client.post("/api/resonance/draw", json={"count": 10}, headers=H).json()
    assert len(r["drops"]) == 10 and r["resonance"]["total"] == 10
    assert client.get("/api/collection", headers=H).json()["owned"]
    assert client.get("/api/me", headers=H).json()["totals"]["owned"] > 0
    main.game.store.update_player(r["player"], shards=0)
    assert client.post("/api/resonance/draw", json={}, headers=H).status_code == 409
    assert client.post("/api/cards/draw", json={}, headers=H).status_code == 404
    assert client.post("/api/boxes/open", json={}, headers=H).status_code == 404
    assert client.post("/api/resonance/draw", json={"count": 101}, headers=H).status_code == 422
    assert client.post("/api/resonance/draw", json={"count": 0}, headers=H).status_code == 422
    assert client.post("/api/resonance/draw", json={}).status_code == 401
    assert client.post("/api/presence", json={"session": "test-session-0001"}, headers=H).status_code == 200


def test_resonance_draw_uses_the_server_pool(client, monkeypatch):
    seen = []
    real = main.game.manifest.resonance_pool_for
    monkeypatch.setattr(main.game.manifest, "resonance_pool_for", lambda v, now=None: seen.append(v) or real(v, now))
    client.post("/api/resonance/draw", json={}, headers={**H, "X-Client-Version": "1.1.4"})
    client.post("/api/resonance/draw", json={}, headers=H)
    assert seen == [None, None]


def test_daily_taps_sync_through_activity_presence_and_me(client):
    report = {**BATCH, "taps": 200}
    result = client.post("/api/activity", json=report, headers=H).json()
    daily = {"day": result["income"]["day"], "count": 200}
    assert result["dailyTaps"] == daily
    assert result["income"]["taps"] == 120
    assert client.get("/api/me", headers=H).json()["dailyTaps"] == daily
    presence = client.post("/api/presence", json={"session": "other-device-session-0001"}, headers=H)
    assert presence.status_code == 200 and presence.json()["dailyTaps"] == daily
    replay = client.post("/api/activity", json=report, headers=H).json()
    assert replay["credited"] == 0 and replay["dailyTaps"] == daily


def test_craft_and_loadout_routes(client):
    assert client.post("/api/craft", json={"item": "emote:e.03"}, headers=H).json()["shards"] == 1120
    assert client.post("/api/craft", json={"item": "nope"}, headers=H).status_code == 400
    lo = client.post("/api/loadout", json={"character": "嘉然", "favorites": ["e.01"]}, headers=H).json()
    assert lo == {"character": "嘉然", "favorites": ["e.01"], "plate": None, "showcase": [], "nick": "", "board": True}
    assert client.get("/api/loadout", headers=H).json() == lo
    assert client.post("/api/craft", json={"item": "card:c1"}, headers=H).status_code == 200
    assert client.post("/api/loadout", json={"character": "嘉然山海经"}, headers=H).status_code == 400


def test_checkin_routes_once_a_day(client):
    assert client.get("/api/me", headers=H).json()["checkin"] == {"available": True}
    month = client.get("/api/checkin", headers=H).json()
    assert month["available"] and month["days"] == []
    r = client.post("/api/checkin", headers=H).json()
    assert r["prize"] == {"index": 0, "shards": 80, "day": month["today"]} and r["shards"] == 1680
    again = client.post("/api/checkin", headers=H)
    assert again.status_code == 409 and again.json()["detail"]["code"] == "checked_in"
    assert client.get("/api/checkin", headers=H).json()["days"] == [{"day": month["today"], "prize": 0, "shards": 80}]
    assert client.post("/api/checkin").status_code == 401


def test_checkin_routes_count_days_in_the_zone_sent(client):
    # The clock is 08:00 UTC on 2027-01-15: 20:00 on the 14th at UTC-12, 16:00 on the 15th in China.
    pid = player_id_for(TOKEN)
    month = client.get("/api/checkin?tz=-720", headers=H).json()
    assert month["today"] == "2027-01-14" and month["available"]
    assert main.game.store.get_player(pid, 0)["checkin_tz"] == -720
    r = client.post("/api/checkin?tz=-99999", headers=H).json()
    assert r["prize"]["day"] == "2027-01-14" and r["checkin"] == {"available": False}
    # An older client sends no zone: China is on the 15th already. The save keeps UTC-12.
    assert client.get("/api/checkin", headers=H).json()["today"] == "2027-01-15"
    assert client.post("/api/checkin", headers=H).json()["prize"]["day"] == "2027-01-15"
    assert main.game.store.get_player(pid, 0)["checkin_tz"] == -720
    assert client.get("/api/checkin?tz=abc", headers=H).status_code == 422
    assert client.post("/api/checkin?tz=1.5", headers=H).status_code == 422


def test_ws_emotes_need_ownership_and_are_rate_limited(client):
    with client.websocket_connect("/ws") as ws:
        ws.send_json({"type": "join", "room": "r", "nick": "a", "token": TOKEN})
        joined = ws.receive_json()
        assert joined["members"][0]["uid"]
        ws.send_json({"type": "emote", "emote": "e.02"})
        assert ws.receive_json()["code"] == "locked"
        ws.send_json({"type": "emote", "emote": "e.02"})
        assert ws.receive_json()["code"] == "rate_limited"
        time.sleep(main.EMOTE_INTERVAL)
        ws.send_json({"type": "emote", "emote": "e.01"})          # starter
        assert ws.receive_json() == {"type": "emote", "id": joined["you"], "emote": "e.01"}
        ws.send_json({"type": "emote", "emote": "e.01"})          # too soon
        assert ws.receive_json()["code"] == "rate_limited"


def test_ws_plates_are_checked_against_the_save(client):
    for cid in ("c4", "c5"):
        main.game.store.add_item(player_id_for(TOKEN), f"card:{cid}", 0)
    with client.websocket_connect("/ws") as a, client.websocket_connect("/ws") as b:
        a.send_json({"type": "join", "room": "r", "nick": "a", "token": TOKEN, "plate": "c5"})
        ja = a.receive_json()
        assert ja["members"][0]["plate"] == "c5"
        b.send_json({"type": "join", "room": "r", "nick": "b", "token": "u" * 32, "plate": "c5"})
        jb = b.receive_json()
        assert [m["plate"] for m in jb["members"] if m["id"] == jb["you"]] == [None]  # not owned: dropped
        a.receive_json()  # member_joined(b)
        b.send_json({"type": "state", "plate": "c5"})
        assert b.receive_json()["code"] == "locked"
        a.send_json({"type": "state", "plate": ""})
        # join without a character: the default "default" is not a character, so the first member shows
        off = {"type": "state", "id": ja["you"], "character": "嘉然", "nick": "a", "plate": None, "status": None}
        assert a.receive_json() == off and b.receive_json() == off
        a.send_json({"type": "state", "plate": "c5"})
        assert b.receive_json()["plate"] == "c5"


def test_activity_validation(client):
    assert client.post("/api/activity", json={**BATCH, "taps": -1}, headers=H).status_code == 422
    assert client.post("/api/activity", json={}, headers=H).status_code == 422
    assert client.post("/api/activity", json={**BATCH, "taps": 1, "cooldown": -1}, headers=H).status_code == 422


def test_activity_takes_the_client_cooldown(client):
    r = client.post("/api/activity", json={**BATCH, "taps": 30, "cooldown": 45}, headers=H).json()
    assert r["credited"] == 0 and r["tapCooldown"] == 45
    assert client.get("/api/me", headers=H).json()["tapCooldown"] == 45


def test_manifest_and_packs_routes():
    c = TestClient(main.app)
    m = c.get("/api/manifest").json()
    assert len(m["cards"]) > 0
    idx = c.get("/packs/index.json").json()
    assert idx["packs"]
    first = idx["packs"][0]["files"][0]
    r = c.get("/packs/" + first["path"])
    assert r.status_code == 200 and len(r.content) == first["size"]


def test_pack_files_share_one_cache_entry_for_plain_and_cors_requests():
    c = TestClient(main.app)
    path = "/packs/" + c.get("/packs/index.json").json()["packs"][0]["files"][0]["path"]
    plain = c.get(path)
    cors = c.get(path, headers={"Origin": "http://tauri.localhost"})
    again = c.get(path, headers={"If-None-Match": plain.headers["etag"]})
    assert again.status_code == 304
    for r in (plain, cors, again):
        assert r.headers["access-control-allow-origin"] == "*"
        assert r.headers["vary"] == "Accept-Encoding"
    api = c.get("/api/manifest", headers={"Origin": "http://tauri.localhost"})
    assert "Origin" in api.headers["vary"]


def test_pack_files_asked_by_hash_are_kept_only_when_the_hash_matches():
    c = TestClient(main.app)
    first = c.get("/packs/index.json").json()["packs"][0]["files"][0]
    path, right = "/packs/" + first["path"], first["sha256"][:8]
    assert "cache-control" not in c.get(path).headers
    kept = c.get(f"{path}?v={right}")
    assert kept.status_code == 200 and kept.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert kept.headers["access-control-allow-origin"] == "*"
    # a client newer than this server's packs: the old file, but not kept under the new URL
    newer = c.get(f"{path}?v=00000000")
    assert newer.status_code == 200 and newer.headers["cache-control"] == "no-store"
    assert c.get(f"{path}?v={right}", headers={"If-None-Match": kept.headers["etag"]}).headers["cache-control"] == \
        "public, max-age=31536000, immutable"
    # files the index does not list are left as they were
    assert "cache-control" not in c.get("/packs/index.json?v=00000000").headers


def test_a_listed_pack_file_that_is_missing_is_not_kept(monkeypatch):
    monkeypatch.setitem(main.PACK_IDS, "pending.webp", "12345678")
    r = TestClient(main.app).get("/packs/pending.webp?v=12345678")
    assert r.status_code == 404 and r.headers["cache-control"] == "no-store"


def test_socket_limits_release_capacity(client, monkeypatch):
    from starlette.websockets import WebSocketDisconnect
    monkeypatch.setattr(main, "MAX_CONNECTIONS", 1)
    with client.websocket_connect("/ws"):
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/ws"):
                pytest.fail("second connection admitted")
    with client.websocket_connect("/ws") as ws:
        monkeypatch.setattr(main, "MAX_ROOMS", 0)
        ws.send_json({"type": "join", "room": "r", "nick": "a"})
        assert ws.receive_json()["code"] == "room_full"


def test_unknown_saves_do_not_displace_saved_rooms(client):
    with client.websocket_connect("/ws") as ws:
        ws.send_json({"type": "join", "room": "new", "nick": "a", "token": "u" * 32})
        assert ws.receive_json()["type"] == "joined"
        ws.send_json({"type": "set_name", "name": "study"})
        assert ws.receive_json()["type"] == "room_info"
        assert not main.manager.snapshot()
    assert "new" not in main.manager.restoring
