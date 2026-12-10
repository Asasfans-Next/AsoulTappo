"""Profiles room members open: up to five showcase cards from the loadout, and collection progress."""
import json
import time

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.game import MAX_SHOWCASE, Game, GameError, player_id_for
from app.manifest import Manifest
from app.rooms import PROFILE_INTERVAL
from app.store import Store
from fixtures import Clock

TOKEN = "profile-player-token-01"
OTHER = "profile-player-token-02"
M = Manifest.load()
CARDS = list(M.cards)
PHOTOS = next(iter(M.photo_series.values()))


def game():
    g = Game(Store(":memory:"), M, now=Clock())
    g.status(TOKEN)
    return g, player_id_for(TOKEN)


def give(g, pid, items):
    for item in items:
        g.store.add_item(pid, item, 0)


def test_the_showcase_takes_up_to_five_owned_cards():
    g, pid = game()
    give(g, pid, [f"card:{c}" for c in CARDS[:5]])
    assert MAX_SHOWCASE == 5
    assert g.get_loadout(TOKEN)["showcase"] == []
    assert g.set_loadout(TOKEN, {"showcase": CARDS[:5]})["showcase"] == CARDS[:5]
    # A profile is cut to what its asker lays out: three for a client that does not say, never more than five.
    assert g.member_profile(TOKEN)["showcase"] == CARDS[:3]
    assert g.member_profile(TOKEN, 5)["showcase"] == CARDS[:5]
    assert g.member_profile(TOKEN, 9)["showcase"] == CARDS[:5]
    assert g.set_loadout(TOKEN, {"showcase": CARDS[:3]})["showcase"] == CARDS[:3]
    # repeats count once
    assert g.set_loadout(TOKEN, {"showcase": [CARDS[1], CARDS[1]]})["showcase"] == [CARDS[1]]
    with pytest.raises(GameError) as e:
        g.set_loadout(TOKEN, {"showcase": CARDS[:MAX_SHOWCASE + 1]})
    assert e.value.code == "bad_item"
    with pytest.raises(GameError) as e:
        g.set_loadout(TOKEN, {"showcase": ["no-such-card"]})
    assert e.value.code == "bad_item"
    with pytest.raises(GameError) as e:
        g.set_loadout(TOKEN, {"showcase": [CARDS[5]]})
    assert e.value.code == "locked"
    assert g.set_loadout(TOKEN, {"showcase": []})["showcase"] == []


def test_the_showcase_validates_and_keeps_owned_photocards():
    g, pid = game()
    photo = PHOTOS.solo[0]
    signed = PHOTOS.sign[0]
    unowned = PHOTOS.sign[1]
    unknown = PHOTOS.duo[0].replace("photo:", "sign:")
    give(g, pid, [*(f"card:{c}" for c in CARDS[:4]), photo, signed, unknown])
    g.store.add_items(pid, {unowned: 0}, g.now())

    mixed = [CARDS[0], photo, signed, *CARDS[1:3]]
    assert g.set_loadout(TOKEN, {"showcase": mixed}, photos=True)["showcase"] == mixed
    for entries, code in (([unowned], "locked"), ([unknown], "bad_item"), (mixed + [CARDS[3]], "bad_item")):
        with pytest.raises(GameError) as e:
            g.set_loadout(TOKEN, {"showcase": entries}, photos=True)
        assert e.value.code == code

    g.store.add_items(pid, {photo: -1, f"card:{CARDS[1]}": -1}, g.now())
    assert g.get_loadout(TOKEN, photos=True)["showcase"] == [CARDS[0], signed, CARDS[2]]


def test_loadout_hides_and_preserves_photocards_for_clients_without_photos(monkeypatch):
    g, pid = game()
    photo = PHOTOS.solo[0]
    a, b, c = CARDS[:3]
    give(g, pid, [f"card:{a}", f"card:{b}", f"card:{c}", photo])
    monkeypatch.setattr(main, "game", g)
    headers = {"X-Player-Token": TOKEN}
    path = "/api/loadout"
    with TestClient(main.app) as client:
        mixed = [a, photo, b]
        assert client.post(f"{path}?photos=1", headers=headers, json={"showcase": mixed}).json()["showcase"] == mixed
        assert client.get(f"{path}?photos=1", headers=headers).json()["showcase"] == mixed
        assert client.get(path, headers=headers).json()["showcase"] == [a, b]
        assert client.get(f"{path}?photos=0", headers=headers).json()["showcase"] == [a, b]
        assert client.post(path, headers=headers, json={"showcase": [b, c]}).json()["showcase"] == [b, c]
        assert client.get(f"{path}?photos=1", headers=headers).json()["showcase"] == [b, c, photo]
        assert client.post(f"{path}?photos=1", headers=headers, json={"showcase": [c]}).json()["showcase"] == [c]
        assert client.get(f"{path}?photos=1", headers=headers).json()["showcase"] == [c]


def test_three_slot_loadout_writes_keep_the_card_tail_and_photocards():
    g, pid = game()
    photo = PHOTOS.solo[0]
    give(g, pid, [*(f"card:{c}" for c in CARDS[:4]), photo])
    mixed = [photo, *CARDS[:4]]
    assert g.set_loadout(TOKEN, {"showcase": mixed}, shown=3, photos=True)["showcase"] == mixed
    assert g.get_loadout(TOKEN, shown=3)["showcase"] == CARDS[:3]
    assert g.set_loadout(TOKEN, {"showcase": CARDS[:1]}, shown=3)["showcase"] == CARDS[:1]
    assert g.get_loadout(TOKEN, photos=True)["showcase"] == [CARDS[0], CARDS[3], photo]
    assert g.set_loadout(TOKEN, {"showcase": []}, shown=3)["showcase"] == []
    assert g.get_loadout(TOKEN, photos=True)["showcase"] == [CARDS[3], photo]


def test_a_client_without_photos_cannot_fill_the_slots_photocards_hold():
    g, pid = game()
    photo = PHOTOS.solo[0]
    give(g, pid, [*(f"card:{c}" for c in CARDS[:5]), photo])
    assert g.set_loadout(TOKEN, {"showcase": [photo, *CARDS[:4]]}, photos=True)["showcase"] == [photo, *CARDS[:4]]
    with pytest.raises(GameError) as e:
        g.set_loadout(TOKEN, {"showcase": CARDS[:5]})
    assert e.value.code == "bad_item"
    assert g.get_loadout(TOKEN, photos=True)["showcase"] == [photo, *CARDS[:4]]
    assert g.set_loadout(TOKEN, {"showcase": CARDS[1:5]})["showcase"] == CARDS[1:5]
    assert g.get_loadout(TOKEN, photos=True)["showcase"] == [*CARDS[1:5], photo]
    # A three-slot client keeps the stored tail and the photocard.
    assert g.set_loadout(TOKEN, {"showcase": CARDS[:3]}, shown=3)["showcase"] == CARDS[:3]
    assert g.get_loadout(TOKEN, photos=True)["showcase"] == [*CARDS[:3], CARDS[4], photo]


def test_other_loadout_writes_keep_the_showcase():
    g, pid = game()
    give(g, pid, [f"card:{CARDS[0]}"])
    g.set_loadout(TOKEN, {"showcase": [CARDS[0]]})
    g.set_loadout(TOKEN, {"character": "嘉然"})
    assert g.get_loadout(TOKEN)["showcase"] == [CARDS[0]]


def test_legacy_loadout_writes_preserve_later_showcase_slots(monkeypatch):
    g, pid = game()
    give(g, pid, [f"card:{c}" for c in CARDS[:5]])
    monkeypatch.setattr(main, "game", g)
    client = TestClient(main.app)
    old = {"X-Player-Token": TOKEN, "X-Client-Version": "1.2.4"}
    new = {**old, "X-Client-Version": "1.2.5"}
    assert client.post("/api/loadout", headers=new, json={"showcase": CARDS[:5]}).json()["showcase"] == CARDS[:5]
    assert client.get("/api/loadout", headers=old).json()["showcase"] == CARDS[:3]
    assert client.post("/api/loadout", headers=old, json={"showcase": CARDS[:3], "nick": "旧版"}).status_code == 200
    assert client.post("/api/loadout", headers=old, json={"showcase": CARDS[:2]}).json()["showcase"] == CARDS[:2]
    assert client.post("/api/loadout", headers=old, json={"showcase": CARDS[:2], "nick": "再次保存"}).status_code == 200
    assert client.get("/api/loadout", headers=new).json()["showcase"] == CARDS[:2] + CARDS[3:5]
    assert client.post("/api/loadout", headers=old, json={"showcase": []}).json()["showcase"] == []
    assert client.get("/api/loadout", headers=old).json()["showcase"] == []
    assert client.post("/api/loadout", headers=old, json={"showcase": [], "nick": "更新昵称"}).status_code == 200
    assert client.get("/api/loadout", headers=new).json()["showcase"] == CARDS[3:5]
    assert client.post("/api/loadout", headers=new, json={"showcase": CARDS[:2]}).json()["showcase"] == CARDS[:2]


def test_a_stored_card_the_save_does_not_hold_leaves_only_its_slot():
    g, pid = game()
    give(g, pid, [f"card:{CARDS[0]}", f"card:{CARDS[2]}"])
    g.store.update_player(pid, loadout=json.dumps({"showcase": [CARDS[0], CARDS[1], CARDS[2]]}))
    assert g.get_loadout(TOKEN)["showcase"] == [CARDS[0], CARDS[2]]


def test_progress_counts_as_the_album_does():
    g, pid = game()
    owned = g.store.owned(pid)
    progress = g.collection_progress(owned)
    emotes = [e["key"] for s in M.data["emoteSets"] for e in s["emotes"]]
    # holo versions count as cards, as the album counts them
    assert progress == {"cards": [0, len(M.cards) + len(M.holos)], "emotes": [len(M.starter), len(emotes)],
                        "skins": [0, len(M.skins)]}
    give(g, pid, [f"card:{CARDS[0]}", f"char:{next(iter(M.skins))}", next(iter(M.starter))])
    progress = g.collection_progress(g.store.owned(pid))
    # an owned starter emote is not counted twice
    assert progress["cards"][0] == 1 and progress["skins"][0] == 1 and progress["emotes"][0] == len(M.starter)


def test_a_member_without_a_save_has_no_progress():
    g, _ = game()
    assert g.member_profile(None) == {"showcase": [], "progress": None}


def test_a_token_without_a_save_shows_nothing_and_makes_no_save():
    g, _ = game()
    assert g.member_profile(OTHER) == {"showcase": [], "progress": None}
    assert not g.store.has_player(player_id_for(OTHER))


def test_room_members_ask_for_each_others_profiles(monkeypatch):
    g, pid = game()
    give(g, pid, [f"card:{c}" for c in CARDS[:2]])
    g.set_loadout(TOKEN, {"showcase": [CARDS[1], CARDS[0]]})
    monkeypatch.setattr(main, "game", g)
    main.manager.rooms.clear()
    main.manager.by_save.clear()
    with TestClient(main.app) as c, c.websocket_connect("/ws") as a, c.websocket_connect("/ws") as b:
        a.send_json({"type": "join", "room": "profiles", "nick": "a", "token": TOKEN, "motionVersion": 3})
        ja = a.receive_json()
        assert ja["features"] == ["poke", "profile", "cheer", "status", "drink", "name"]
        b.send_json({"type": "join", "room": "profiles", "nick": "b", "motionVersion": 3})
        jb = b.receive_json()
        a.receive_json()  # b joined
        b.send_json({"type": "profile", "id": ja["you"]})
        reply = b.receive_json()
        assert reply["type"] == "profile" and reply["id"] == ja["you"]
        assert reply["showcase"] == [CARDS[1], CARDS[0]]
        assert reply["progress"]["cards"] == [2, len(M.cards) + len(M.holos)]
        # b joined without a save
        time.sleep(PROFILE_INTERVAL)
        a.send_json({"type": "profile", "id": jb["you"]})
        assert a.receive_json() == {"type": "profile", "id": jb["you"], "showcase": [], "progress": None}
        # too soon after the last one, then a member not in the room
        a.send_json({"type": "profile", "id": jb["you"]})
        assert a.receive_json()["code"] == "rate_limited"
        time.sleep(PROFILE_INTERVAL)
        a.send_json({"type": "profile", "id": "nobody"})
        assert a.receive_json()["code"] == "no_member"


def test_a_room_profile_includes_photocards_when_the_asker_supports_them(monkeypatch):
    g, pid = game()
    photo = PHOTOS.sign[0]
    give(g, pid, [f"card:{CARDS[0]}", photo])
    g.set_loadout(TOKEN, {"showcase": [photo, CARDS[0]]}, photos=True)
    monkeypatch.setattr(main, "game", g)
    monkeypatch.setattr(main, "PROFILE_INTERVAL", 0)
    with TestClient(main.app) as client, client.websocket_connect("/ws") as a, client.websocket_connect("/ws") as b:
        a.send_json({"type": "join", "room": "photo-profiles", "nick": "a", "token": TOKEN, "motionVersion": 3})
        member = a.receive_json()["you"]
        b.send_json({"type": "join", "room": "photo-profiles", "nick": "b", "motionVersion": 3})
        b.receive_json()

        ask = {"type": "profile", "id": member, "showcase": 5}
        b.send_json(ask)
        legacy = b.receive_json()
        assert legacy["type"] == "profile" and legacy["showcase"] == [CARDS[0]]

        b.send_json({**ask, "photos": True})
        assert b.receive_json() == {**legacy, "showcase": [photo, CARDS[0]]}
