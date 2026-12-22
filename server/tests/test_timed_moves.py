"""Motion version 5: a member's poses and taps come in one timed `moves`, and go out to version 5 members in one
`room_moves` per room tick; older versions hear them as they happened (app/rooms.py)."""
import asyncio
import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import parse_client_text
from app.rooms import MAX_MOVES, RoomManager
from test_room_tick import Socket, pose, settled


def room(versions, **intervals):
    manager = RoomManager(**{"motion_interval": 60, "moves_interval": 60, **intervals})
    peers = []
    for i, version in enumerate(versions):
        peer = manager.join("t", str(i), "c", Socket())
        peer.motion_version = version
        peers.append(peer)
    for peer in peers:
        if peer.motion_version >= 2:
            manager.subscribe_motion("t", peer, [p.id for p in peers])
    return manager, peers


async def clear(*peers):
    await settled()
    for peer in peers:
        peer.ws.messages.clear()


def moves(manager, peer, poses, taps=0):
    peer.taps += taps
    manager.moves("t", peer, poses, taps)


def test_a_tick_carries_every_members_moves_on_one_timeline():
    async def run():
        manager, (a, b, watcher) = room([5, 5, 5])
        await clear(a, b, watcher)
        moves(manager, a, [(0, 0, 0, 1), (80, 0, 0, 0)], 2)
        await asyncio.sleep(.03)
        moves(manager, b, [(0, 5, -12, 0)])
        await settled()
        assert watcher.ws.messages == []
        manager._flush_moves(manager.rooms["t"])
        await settled()
        [message] = watcher.ws.messages
        assert message["type"] == "room_moves"
        first, second = message["moves"]
        assert first == {"id": a.id, "poses": [[0, 0, 0, 1], [80, 0, 0, 0]], "taps": 2, "total": 2}
        assert second["id"] == b.id and "taps" not in second
        [[since, *where]] = second["poses"]
        assert 25 <= since <= 200 and where == [5, -12, 0]
        # A member is not sent its own poses, only its taps.
        assert a.ws.messages == [{"type": "room_moves", "moves": [{"id": a.id, "taps": 2, "total": 2}, second]}]
        assert b.ws.messages == [{"type": "room_moves", "moves": [first]}]
    asyncio.run(run())


def test_poses_go_to_those_subscribed_and_taps_to_all():
    async def run():
        manager, (sender, watcher) = room([5, 5])
        manager.subscribe_motion("t", watcher, [])
        await clear(watcher)
        moves(manager, sender, [(0, 4, 0, 0)])
        manager._flush_moves(manager.rooms["t"])
        await settled()
        assert watcher.ws.messages == []
        moves(manager, sender, [(0, 8, 0, 0)], 3)
        manager._flush_moves(manager.rooms["t"])
        await settled()
        assert watcher.ws.messages == [{"type": "room_moves", "moves": [{"id": sender.id, "taps": 3, "total": 3}]}]
        # Subscribing again starts from the pose held now.
        watcher.ws.messages.clear()
        manager.subscribe_motion("t", watcher, [sender.id])
        await settled()
        assert watcher.ws.messages == [{"type": "motion_snapshot", "motions": [{"id": sender.id, "x": 8, "y": 0, "b": 0}]}]
    asyncio.run(run())


def test_older_versions_hear_timed_moves_as_they_happened():
    async def run():
        manager, (sender, v2, v4) = room([5, 2, 4], motion_interval=.02)
        await clear(v2, v4)
        began = asyncio.get_running_loop().time()
        moves(manager, sender, [(0, 0, 0, 1), (60, 8, 0, 1), (120, 8, 0, 0)], 1)
        await settled()
        assert v2.ws.messages == [{"type": "motion_edge", "id": sender.id, "b": 1}]
        while len(v2.ws.messages) < 4:
            assert asyncio.get_running_loop().time() - began < 2
            await asyncio.sleep(.005)
        assert asyncio.get_running_loop().time() - began >= .119
        assert v2.ws.messages == [
            {"type": "motion_edge", "id": sender.id, "b": 1}, {"type": "tap", "id": sender.id, "count": 1, "total": 1},
            {"type": "motion_delta", "motions": [{"id": sender.id, "x": 8}]},
            {"type": "motion_edge", "id": sender.id, "b": 0}]
        await asyncio.sleep(.05)
        assert v4.ws.messages == [
            {"type": "room_tick", "motions": [{"id": sender.id, "b": 1}], "taps": [{"id": sender.id, "count": 1, "total": 1}]},
            {"type": "room_tick", "motions": [{"id": sender.id, "x": 8}], "taps": []},
            {"type": "room_tick", "motions": [{"id": sender.id, "b": 0}], "taps": []}]
    asyncio.run(run())


def test_messages_that_arrive_together_keep_their_order_for_older_versions():
    async def run():
        manager, (sender, v2) = room([5, 2])
        await clear(v2)
        moves(manager, sender, [(0, 0, 0, 1), (40, 0, 0, 0)])
        moves(manager, sender, [(0, 0, 0, 2), (10, 0, 0, 4)])
        await asyncio.sleep(.1)
        assert [m["b"] for m in v2.ws.messages] == [1, 0, 2, 4]
        assert not sender.relay and sender.relay_timer is None
        # A member who leaves takes along what was still to be relayed.
        moves(manager, sender, [(0, 0, 0, 1), (20, 0, 0, 0)])
        manager.leave("t", sender.id)
        await clear(v2)
        await asyncio.sleep(.04)
        assert v2.ws.messages == []
    asyncio.run(run())


def test_version_5_hears_older_members_with_the_times_they_came():
    async def run():
        manager, (sender, watcher) = room([4, 5])
        await clear(watcher)
        await manager.motion("t", sender, pose(keyDown=True))
        await asyncio.sleep(.03)
        await manager.motion("t", sender, pose(dx=2.0))
        sender.taps = 1
        manager.tap("t", sender, 1)
        manager._flush_moves(manager.rooms["t"])
        await settled()
        [message] = watcher.ws.messages
        [entry] = message["moves"]
        assert entry["poses"][0] == [0, 0, 0, 1] and entry["poses"][1][1:] == [8, 0, 0]
        assert 25 <= entry["poses"][1][0] <= 200
        assert (entry["taps"], entry["total"]) == (1, 1)
    asyncio.run(run())


def test_a_room_of_version_5_members_runs_only_its_own_tick():
    async def run():
        manager, (sender, watcher) = room([5, 5], moves_interval=.02)
        await clear(watcher)
        moves(manager, sender, [(0, 0, 0, 1)], 1)
        current = manager.rooms["t"]
        assert current.motion_timer is None and not sender.relay and current.taps == {}
        await asyncio.sleep(.06)
        assert len(watcher.ws.messages) == 1 and current.moves_timer is None and current.moves == {}
        for i in range(MAX_MOVES + 5):
            moves(manager, sender, [(0, i, 0, 0)])
        assert [p[1] for p in current.moves[sender.id].poses] == list(range(5, MAX_MOVES + 5))
    asyncio.run(run())


def test_a_hidden_member_rests_and_comes_back_with_the_pose_it_holds():
    async def run():
        manager, (sender, v2, v5) = room([5, 2, 5])
        await clear(v2, v5)
        moves(manager, sender, [(0, 0, 0, 1), (40, 4, 0, 1)])
        await manager.hide("t", sender, True)
        moves(manager, sender, [(0, 12, 0, 2)])
        await asyncio.sleep(.06)
        manager._flush_moves(manager.rooms["t"])
        await settled()
        assert [m["b"] for m in v2.ws.messages] == [1, 0]
        assert [p[1:] for p in v5.ws.messages[0]["moves"][0]["poses"]] == [[0, 0, 1], [4, 0, 1], [0, 0, 0]]
        await manager.hide("t", sender, False)
        assert sender.motion == pose(dx=3.0, left=True)
    asyncio.run(run())


@pytest.mark.parametrize("poses, taps", [
    ([[0, 81, 0, 0]], 0), ([[0, 0, 0, 8]], 0), ([[-1, 0, 0, 0]], 0), ([[1001, 0, 0, 0]], 0), ([[0, 0, 0]], 0),
    ([[0, 0, 0, 0]] * (MAX_MOVES + 1), 0), ([], 501), ([[0.5, 0, 0, 0]], 0)])
def test_moves_are_bounded(poses, taps):
    with pytest.raises(ValueError):
        parse_client_text(json.dumps({"type": "moves", "poses": poses, "taps": taps}))


def test_two_version_5_clients_over_the_socket():
    with TestClient(app) as client, client.websocket_connect("/ws") as a, client.websocket_connect("/ws") as b:
        joined = []
        for ws, nick in ((a, "a"), (b, "b")):
            ws.send_json({"type": "join", "room": "timed", "nick": nick, "character": "嘉然", "motionVersion": 5})
            joined.append(ws.receive_json())
        assert [m["motionVersion"] for m in joined] == [5, 5]
        me = joined[0]["you"]
        b.send_json({"type": "motion_subscribe", "ids": [me]})
        assert b.receive_json()["type"] == "motion_snapshot"
        a.send_json({"type": "moves", "poses": [[0, 0, 0, 1], [90, 6, 0, 0]], "taps": 2})
        assert b.receive_json() == {"type": "room_moves", "moves": [
            {"id": me, "poses": [[0, 0, 0, 1], [90, 6, 0, 0]], "taps": 2, "total": 2}]}
