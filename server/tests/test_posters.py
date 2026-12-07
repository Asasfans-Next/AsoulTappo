"""Poster puzzles (app/posters.py, app/poster_deal.py): the rules of a pull, pulling, the whole poster, the economy
and manifest checks and the calls."""
import base64
import json
import math
import random

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app import economy, poster_deal
from app.game import BOARD_POINTS, Game, GameError, board_points
from app.manifest import Manifest
from app.poster_deal import Progress, chance, empty_bits, encode, expected_pulls, most_pulls, sure_count, sure_in
from app.posters import RARITY, SOURCE, Posters
from app.store import Store, day_of
from fixtures import Clock, SeqRng

TOKEN = "poster-player-token-000001"
M = Manifest.load()
CFG = M.economy["posters"][0]
PID = CFG["id"]
POSTER = M.posters[PID]
N = POSTER.pieces
PRICE, PITY = CFG["price"], CFG["pity"]
SURE = sure_count(N, CFG["sure"])
SHARDS = 1_000_000
# Always a repeat where there is a choice, and the last piece of those it picks from.
REPEAT = 0.999


def with_posters(shelf, posters=None):
    """The manifest with these posters in the economy (None: an economy without them) and in the manifest."""
    data = {**M.data, "economy": {k: v for k, v in M.economy.items() if k != "posters"}}
    if posters is not None:
        data["posters"] = posters
    if shelf is not None:
        data["economy"]["posters"] = shelf
    return Manifest(data)


def small(cols=4, rows=3, **cfg):
    """A manifest whose only poster has cols × rows pieces, open with [cfg] over the example's settings."""
    entry = {**M.data["posters"][0], "id": "small", "cols": cols, "rows": rows}
    return with_posters([{**CFG, "id": "small", **cfg}], [entry])


#: The example's first poster alone on the shelf; the example opens the others as well (test_every_poster_of_the_example_opens).
ONE = with_posters([CFG])


def setup(manifest=None, rng=None, shards=SHARDS):
    clock = Clock()
    g = Game(Store(":memory:"), manifest or ONE, rng=rng or random.Random(7), now=clock)
    pid = g.status(TOKEN)["player"]
    g.store.update_player(pid, shards=shards)
    return g, Posters(lambda: g), clock, pid


def shards(g, pid):
    return g.store.get_player(pid, g.now())["shards"]


def ledger(g, pid):
    return g.store._db.execute("SELECT amount, count FROM shard_ledger WHERE player_id = ? AND source = ?",
                               (pid, SOURCE)).fetchone()


def bits_of(view, pieces):
    raw = base64.b64decode(view["bits"])
    assert len(raw) == (pieces + 7) // 8
    return {i for i in range(pieces) if raw[i // 8] >> (i % 8) & 1}


def set_have(g, pid, poster, pieces, held, dry=0, pulls=None):
    bits = empty_bits(pieces)
    for i in held:
        bits[i // 8] |= 1 << (i % 8)
    g.store.set_poster_save(pid, poster, bits, len(held), dry, len(held) if pulls is None else pulls, 0)


# ------------------------------------------------------------------ rules
def test_the_certain_pieces_are_the_share_rounded_up():
    assert sure_count(252, 0.5) == 126 and sure_count(252, 0.4) == 101 and sure_count(10, 0.25) == 3
    assert sure_count(252, 0) == 0 and SURE == math.ceil(N * CFG["sure"])


def test_the_chance_and_how_soon_a_new_piece_is_certain():
    n, sure, pity = 252, 126, 9
    assert chance(n, sure, pity, 0, 0) == 1 and sure_in(n, sure, pity, 0, 0) == 1
    assert chance(n, sure, pity, 125, 0) == 1 and sure_in(n, sure, pity, 125, 0) == 1
    # Half way the chance starts at 1 and falls with every new piece: (N − have) / (N − sure).
    assert chance(n, sure, pity, 126, 0) == 1 and sure_in(n, sure, pity, 126, 0) == 1
    assert chance(n, sure, pity, 151, 0) == pytest.approx(101 / 126)
    assert chance(n, sure, pity, 226, 3) == pytest.approx(26 / 126) and sure_in(n, sure, pity, 226, 3) == 7
    assert chance(n, sure, pity, 251, 8) == pytest.approx(1 / 126) and sure_in(n, sure, pity, 251, 8) == 2
    # After pity repeats the next one is certain.
    assert chance(n, sure, pity, 251, 9) == 1 and sure_in(n, sure, pity, 251, 9) == 1
    assert chance(n, sure, pity, 252, 0) == 0 and sure_in(n, sure, pity, 252, 0) == 0


def test_the_most_pulls_left():
    # Up to and with the 5th piece one a pull each: at 5 held the chance is 1.
    assert most_pulls(12, 5, 3, 0, 0) == 6 + 6 * 4 and most_pulls(12, 5, 3, 5, 0) == 1 + 6 * 4
    assert most_pulls(12, 5, 3, 11, 0) == 4 and most_pulls(12, 5, 3, 11, 2) == 2
    assert most_pulls(12, 5, 3, 10, 3) == 1 + 4 and most_pulls(12, 5, 3, 12, 0) == 0
    assert most_pulls(4, 4, 3, 2, 0) == 2


def test_the_expected_pulls_in_closed_form_and_for_the_planned_poster():
    # Two pieces, one certain, pity 1: the second comes at chance 1.
    assert expected_pulls(2, 0.5, 1) == 2
    # Three pieces, none certain, pity 1: 1, then 1 + 1/3, then 1 + 2/3.
    assert expected_pulls(3, 0, 1) == pytest.approx(4)
    # Every piece certain.
    assert expected_pulls(5, 0.99, 3) == 5
    # The plan's 252 pieces, half certain, pity 9: the median of its simulation was 490.
    assert expected_pulls(252, 0.5, 9) == pytest.approx(490.579, abs=1e-3)
    assert poster_deal.board_points(252, 0.5, 9) == 491


def test_the_expected_pulls_match_a_simulation():
    rng = random.Random(3)
    runs = []
    for _ in range(400):
        mine = Progress(empty_bits(40), 0, 0, 0)
        while mine.have < 40:
            mine.pull(40, 16, 5, rng)
        runs.append(mine.pulls)
    assert sum(runs) / len(runs) == pytest.approx(expected_pulls(40, 0.4, 5), rel=0.02)


def test_the_first_pulls_are_all_new_pieces_then_the_pity_keeps_its_word():
    mine = Progress(empty_bits(N), 0, 0, 0)
    rng = SeqRng(REPEAT)
    for _ in range(SURE):
        _, fresh = mine.pull(N, SURE, PITY, rng)
        assert fresh
    assert mine.have == SURE and mine.dry == 0
    # Right after them the chance is still 1; then a draw at or above it is a repeat, PITY of them in a row at most.
    assert mine.pull(N, SURE, PITY, rng)[1] and mine.have == SURE + 1
    for i in range(PITY):
        piece, fresh = mine.pull(N, SURE, PITY, rng)
        assert not fresh and mine.dry == i + 1 and poster_deal.has(mine.bits, piece)
    piece, fresh = mine.pull(N, SURE, PITY, rng)
    assert fresh and mine.dry == 0 and mine.have == SURE + 2 and mine.pulls == SURE + PITY + 2


def test_a_draw_below_the_chance_is_a_new_piece_and_any_missing_one_evenly():
    held = set(range(SURE + 10))
    bits = empty_bits(N)
    for i in held:
        bits[i // 8] |= 1 << (i % 8)
    p = (N - len(held)) / (N - SURE)
    below = Progress(bytearray(bits), len(held), 2, 0)
    piece, fresh = below.pull(N, SURE, PITY, SeqRng(p - 1e-9, 0.0))
    assert fresh and piece == min(set(range(N)) - held) and below.dry == 0
    above = Progress(bytearray(bits), len(held), 2, 0)
    piece, fresh = above.pull(N, SURE, PITY, SeqRng(p, 0.0))
    assert not fresh and piece == 0 and above.dry == 3 and above.have == len(held)
    # The last of the repeats to pick from.
    piece, _ = above.pull(N, SURE, PITY, SeqRng(REPEAT))
    assert piece == max(held)


def test_a_seeded_run_is_the_same_every_time():
    def run(seed):
        mine, rng, out = Progress(empty_bits(N), 0, 0, 0), random.Random(seed), []
        while mine.have < N:
            out.append(mine.pull(N, SURE, PITY, rng))
        return out

    first = run(11)
    assert first == run(11) and first != run(12)
    assert sorted(piece for piece, fresh in first if fresh) == list(range(N))
    assert all(fresh for _, fresh in first[:SURE])
    longest = max(len(s) for s in "".join("x" if fresh else "." for _, fresh in first).split("x"))
    assert longest <= PITY


def test_the_bits_are_low_bit_first():
    bits = empty_bits(12)
    assert len(bits) == 2
    for i in (0, 3, 8, 11):
        bits[i // 8] |= 1 << (i % 8)
    assert bytes(bits) == bytes([0b00001001, 0b00001001])
    assert encode(bits) == base64.b64encode(bytes([9, 9])).decode()
    assert [poster_deal.has(bits, i) for i in range(12)] == [i in (0, 3, 8, 11) for i in range(12)]


# ------------------------------------------------------------------ pulling
def test_the_state_lists_the_open_posters_only():
    g, posters, clock, pid = setup()
    state = posters.state(TOKEN)
    assert state["player"] == pid and state["shards"] == SHARDS
    assert state["posters"] == {PID: {"have": 0, "bits": encode(empty_bits(N)), "dry": 0, "pulls": 0, "done": False,
                                      "chance": 1.0, "sureIn": 1}}
    later = economy.poster_start(CFG["start"])
    clock.t = later - 1
    assert posters.state(TOKEN)["posters"] == {}
    with pytest.raises(GameError) as e:
        posters.pull(TOKEN, PID, 1, PRICE)
    assert e.value.code == "no_poster"
    clock.t = later
    assert list(posters.state(TOKEN)["posters"]) == [PID]
    # A poster of the manifest the economy does not list is not open; nor is any without the economy's posters.
    g2, posters2, *_ = setup(with_posters(None))
    assert posters2.state(TOKEN)["posters"] == {}
    with pytest.raises(GameError) as e:
        posters2.pull(TOKEN, PID, 1, PRICE)
    assert e.value.code == "no_poster"
    with pytest.raises(GameError) as e:
        posters.pull(TOKEN, "nope", 1, PRICE)
    assert e.value.code == "no_poster"


def test_one_pull_takes_its_price_and_gives_a_piece():
    g, posters, _, pid = setup()
    out = posters.pull(TOKEN, PID, 1, PRICE)
    [pull] = out["pulls"]
    assert pull["fresh"] and 0 <= pull["piece"] < N and out["done"] is False and "item" not in out
    assert out["shards"] == SHARDS - PRICE == shards(g, pid) and out["player"] == pid
    assert out["poster"]["have"] == 1 and out["poster"]["pulls"] == 1
    assert bits_of(out["poster"], N) == {pull["piece"]}
    assert tuple(ledger(g, pid)) == (-PRICE, 1)
    assert posters.state(TOKEN)["posters"][PID] == out["poster"]


def test_ten_pulls_while_certain_are_ten_new_pieces():
    g, posters, _, pid = setup()
    seen = set()
    for _ in range(SURE // 10):
        out = posters.pull(TOKEN, PID, 10, PRICE)
        assert len(out["pulls"]) == 10 and all(p["fresh"] for p in out["pulls"])
        seen |= {p["piece"] for p in out["pulls"]}
    assert len(seen) == out["poster"]["have"] == SURE // 10 * 10
    assert bits_of(out["poster"], N) == seen
    assert shards(g, pid) == SHARDS - PRICE * len(seen)
    assert tuple(ledger(g, pid)) == (-PRICE * len(seen), len(seen))


def test_the_view_carries_the_chance_and_the_pity():
    g, posters, _, pid = setup(rng=SeqRng(REPEAT))
    set_have(g, pid, PID, N, range(SURE + 30))
    out = posters.pull(TOKEN, PID, 1, PRICE)
    assert out["pulls"][0]["fresh"] is False
    assert out["poster"]["dry"] == 1 and out["poster"]["sureIn"] == PITY
    assert out["poster"]["chance"] == pytest.approx((N - SURE - 30) / (N - SURE))
    out = posters.pull(TOKEN, PID, 10, PRICE)
    # PITY − 1 more repeats, then the certain new piece, then repeats again.
    assert [p["fresh"] for p in out["pulls"]] == [False] * (PITY - 1) + [True] + [False] * (10 - PITY)
    assert out["poster"]["dry"] == 10 - PITY and out["poster"]["have"] == SURE + 31


def test_ten_pulls_stop_when_the_poster_is_whole_and_only_those_are_paid():
    g, posters, _, pid = setup(rng=SeqRng(REPEAT))
    set_have(g, pid, PID, N, range(N - 1), dry=0, pulls=400)
    out = posters.pull(TOKEN, PID, 10, PRICE)
    assert [p["fresh"] for p in out["pulls"]] == [False] * PITY + [True]
    assert out["pulls"][-1]["piece"] == N - 1
    assert out["done"] is True and out["item"] == POSTER.item
    assert out["poster"] == {"have": N, "bits": out["poster"]["bits"], "dry": 0, "pulls": 400 + PITY + 1,
                             "done": True, "chance": 0, "sureIn": 0}
    assert bits_of(out["poster"], N) == set(range(N))
    assert shards(g, pid) == SHARDS - PRICE * (PITY + 1)
    assert tuple(ledger(g, pid)) == (-PRICE * (PITY + 1), PITY + 1)
    assert g.store.owned(pid)[POSTER.item] == 1
    [drop] = g.store.drops_page(pid, None, 10)
    assert (drop["item"], drop["rarity"], drop["new"], drop["source"]) == (POSTER.item, RARITY, True, SOURCE)
    assert g.store.poster_save(pid, PID)["done"] == g.now()
    # Whole: nothing more to pull, and nothing taken for trying.
    with pytest.raises(GameError) as e:
        posters.pull(TOKEN, PID, 1, PRICE)
    assert e.value.code == "poster_done" and shards(g, pid) == SHARDS - PRICE * (PITY + 1)
    assert posters.state(TOKEN)["posters"][PID]["done"] is True


def test_a_whole_run_gives_every_piece_and_the_poster_once():
    m = small(sure=0.25, pity=3)
    g, posters, _, pid = setup(m, rng=random.Random(5))
    pulls = []
    while True:
        out = posters.pull(TOKEN, "small", 10, PRICE)
        pulls += out["pulls"]
        if out["done"]:
            break
        assert "item" not in out
    assert sorted(p["piece"] for p in pulls if p["fresh"]) == list(range(12))
    assert all(p["fresh"] for p in pulls[:3])
    assert shards(g, pid) == SHARDS - PRICE * len(pulls) and out["poster"]["pulls"] == len(pulls)
    assert g.store.owned(pid) == {"poster:small": 1}
    assert [d["source"] for d in g.store.drops_page(pid, None, 10)] == [SOURCE]


def test_a_poster_already_held_is_not_given_again():
    g, posters, _, pid = setup(rng=SeqRng(0.0))
    g.store.add_item(pid, POSTER.item, g.now())
    set_have(g, pid, PID, N, range(N - 1), dry=PITY)
    out = posters.pull(TOKEN, PID, 1, PRICE)
    assert out["done"] and out["item"] == POSTER.item
    assert g.store.owned(pid)[POSTER.item] == 1
    assert g.store.drops_page(pid, None, 10)[0]["new"] is False


def test_another_price_takes_nothing():
    g, posters, _, pid = setup()
    for price in (PRICE - 1, PRICE + 1):
        with pytest.raises(GameError) as e:
            posters.pull(TOKEN, PID, 10, price)
        assert e.value.code == "price_changed"
    assert shards(g, pid) == SHARDS and g.store.poster_save(pid, PID) is None and ledger(g, pid) is None


def test_shards_short_of_the_pulls_take_nothing():
    g, posters, _, pid = setup(shards=PRICE * 10 - 1)
    with pytest.raises(GameError) as e:
        posters.pull(TOKEN, PID, 10, PRICE)
    assert e.value.code == "no_shards" and shards(g, pid) == PRICE * 10 - 1
    assert g.store.poster_save(pid, PID) is None
    posters.pull(TOKEN, PID, 1, PRICE)
    g.store.update_player(pid, shards=PRICE - 1)
    with pytest.raises(GameError) as e:
        posters.pull(TOKEN, PID, 1, PRICE)
    assert e.value.code == "no_shards" and g.store.poster_save(pid, PID)["pulls"] == 1


def test_ten_pulls_near_the_end_need_only_the_shards_of_the_pulls_left():
    g, posters, _, pid = setup(rng=SeqRng(REPEAT), shards=PRICE * 3)
    set_have(g, pid, PID, N, range(N - 1), dry=PITY - 2)
    out = posters.pull(TOKEN, PID, 10, PRICE)
    assert len(out["pulls"]) == 3 and out["done"] and shards(g, pid) == 0
    g, posters, _, pid = setup(rng=SeqRng(REPEAT), shards=PRICE * 3 - 1)
    set_have(g, pid, PID, N, range(N - 1), dry=PITY - 2)
    with pytest.raises(GameError) as e:
        posters.pull(TOKEN, PID, 10, PRICE)
    assert e.value.code == "no_shards"


def test_only_one_or_ten_pulls():
    _, posters, *_ = setup()
    for n in (0, 2, 11):
        with pytest.raises(GameError) as e:
            posters.pull(TOKEN, PID, n, PRICE)
        assert e.value.code == "bad_count"


# ------------------------------------------------------------------ what the whole poster counts in
def test_the_whole_poster_counts_on_the_board_only():
    g, posters, _, pid = setup(rng=SeqRng(0.0))
    points = board_points(M)
    assert points[POSTER.item] == poster_deal.board_points(N, CFG["sure"], PITY) == round(expected_pulls(N, 0.4, 7))
    before = g.status(TOKEN)["totals"]
    progress = g.collection_progress(g.store.owned(pid))
    board = g.board(TOKEN, False, "score")["me"]
    # Pieces are not items: nothing counts them.
    set_have(g, pid, PID, N, range(N - 1), dry=PITY)
    assert g.status(TOKEN)["totals"] == before and g.board(TOKEN, False, "score")["me"] == board
    posters.pull(TOKEN, PID, 1, PRICE)
    assert g.status(TOKEN)["totals"] == before
    assert g.collection_progress(g.store.owned(pid)) == progress
    after = g.board(TOKEN, False, "score")["me"]
    assert after["score"] == board["score"] + points[POSTER.item]
    assert (after["cards"], after["skins"], after["big"]) == (board["cards"], board["skins"], board["big"])
    assert g.board(TOKEN, False, "score")["points"] == BOARD_POINTS
    assert g._calculate_board(False)["rows"]["score"][0]["score"] == after["score"]
    # Never drawn, crafted or a holo version.
    assert POSTER.item not in M.items and POSTER.item not in g.collectible_ids
    assert not any(i["id"].startswith(poster_deal.PREFIX) for tier in M.resonance_catalog.values() for i in tier)
    with pytest.raises(GameError) as e:
        g.craft(TOKEN, POSTER.item)
    assert e.value.code == "bad_item"
    # A poster the economy does not list scores nothing, nor one the economy lists that the manifest lacks.
    assert POSTER.item not in board_points(with_posters(None))
    assert "poster:nope" not in board_points(with_posters([{**CFG, "id": "nope"}]))


def test_a_reset_save_starts_its_posters_over():
    g, posters, _, pid = setup(rng=SeqRng(0.0))
    set_have(g, pid, PID, N, range(N - 1), dry=PITY)
    posters.pull(TOKEN, PID, 1, PRICE)
    with g.store.transaction() as st:
        st.reset_collection(pid)
    assert posters.state(TOKEN)["posters"][PID]["have"] == 0
    assert POSTER.item not in g.store.owned(pid)


# ------------------------------------------------------------------ the economy and the manifest
GOOD = {"id": "kv", "price": 100, "sure": 0.4, "pity": 7, "start": "2026-01-01T00:00:00+08:00"}


@pytest.mark.parametrize("shelf", [
    {}, "x", [1], [{**GOOD, "id": "Kv"}], [{**GOOD, "id": "-kv"}], [{**GOOD, "id": "k" * 29}], [GOOD, GOOD],
    [{**GOOD, "price": 0}], [{**GOOD, "price": 1.5}], [{**GOOD, "price": True}], [{**GOOD, "pity": 0}],
    [{**GOOD, "sure": 1}], [{**GOOD, "sure": -0.1}], [{**GOOD, "sure": "0.4"}], [{**GOOD, "sure": float("nan")}],
    [{**GOOD, "start": "2026-01-01T00:00:00"}], [{**GOOD, "start": 1767196800}], [{**GOOD, "start": "soon"}],
    [{k: v for k, v in GOOD.items() if k != "start"}], [{k: v for k, v in GOOD.items() if k != "sure"}],
])
def test_the_economy_refuses_posters_that_could_not_be_pulled_from(shelf):
    with pytest.raises(ValueError):
        economy.check_posters(shelf)


def test_the_economy_takes_good_posters():
    economy.check_posters([])
    economy.check_posters([GOOD, {**GOOD, "id": "k" * 28, "sure": 0, "pity": 1, "start": "2026-12-20T20:00:00Z"}])
    assert economy.poster_start(GOOD["start"]) == 1767196800


def test_an_economy_poster_must_be_in_the_manifest(tmp_path):
    raw = json.loads(economy.EXAMPLE.read_text(encoding="utf-8"))
    raw["posters"] = [{**GOOD, "id": "nope"}]
    path = tmp_path / "economy.json"
    path.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="no poster 'nope'"):
        Manifest.load(economy=path)
    raw["posters"] = [{**GOOD, "id": PID, "sure": 1}]
    path.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="sure"):
        Manifest.load(economy=path)


ENTRY = M.data["posters"][0]


@pytest.mark.parametrize("entry", [
    {**ENTRY, "id": "Bad"}, {**ENTRY, "id": ""}, {**ENTRY, "cols": 0}, {**ENTRY, "rows": -1}, {**ENTRY, "rows": 1.5},
    {**ENTRY, "width": 0}, {**ENTRY, "image": ""}, {k: v for k, v in ENTRY.items() if k != "thumb"},
    {**ENTRY, "signs": None}, {**ENTRY, "signs": [{"series": "asoul2026", "member": "diana"}]},
    {**ENTRY, "signs": [{"series": "", "member": "diana", "box": [0, 0, 1, 1]}]},
    {**ENTRY, "signs": [{"series": "asoul2026", "member": "diana", "box": [0, 0, 1]}]},
    {**ENTRY, "signs": [{"series": "asoul2026", "member": "diana", "box": [0, 0, 0, 1]}]},
])
def test_the_manifest_refuses_a_poster_that_could_not_be_pieced_together(entry):
    with pytest.raises(ValueError):
        poster_deal.load([entry])


def test_the_manifest_refuses_a_poster_listed_twice_and_reads_the_rest():
    with pytest.raises(ValueError):
        poster_deal.load([ENTRY, ENTRY])
    assert poster_deal.load(None) == {}
    assert M.posters[PID] == poster_deal.Poster(PID, 21, 12) and N == 252 and POSTER.item == f"poster:{PID}"
    assert M.poster_shelf == {c["id"]: c for c in M.economy["posters"]} and M.poster_shelf[PID] == CFG


# ------------------------------------------------------------------ HTTP
def test_the_api(monkeypatch):
    g, _, _, pid = setup(rng=SeqRng(REPEAT))
    monkeypatch.setattr(main, "game", g)
    client = TestClient(main.app)
    h = {"X-Player-Token": TOKEN, "X-Client-Version": "9.9.9"}
    pull = lambda body: client.post("/api/posters/pull", headers=h, json=body)

    def refused(r):
        return r.status_code, r.json()["detail"]["code"]

    state = client.get("/api/posters", headers=h).json()
    assert state["player"] == pid and list(state["posters"]) == [PID]
    out = pull({"poster": PID, "n": 10, "price": PRICE}).json()
    assert len(out["pulls"]) == 10 and out["poster"]["have"] == 10 and out["done"] is False
    assert out["shards"] == shards(g, pid) == SHARDS - 10 * PRICE
    for body in (None, {}, {"poster": PID, "n": 10}, {"poster": PID, "n": 5, "price": PRICE},
                 {"poster": "", "n": 1, "price": PRICE}, {"poster": "x" * 65, "n": 1, "price": PRICE},
                 {"poster": PID, "n": 1, "price": 0}, {"poster": PID, "n": 1, "price": 2**70}):
        assert pull(body).status_code == 422
    assert refused(pull({"poster": "nope", "n": 1, "price": PRICE})) == (404, "no_poster")
    assert refused(pull({"poster": PID, "n": 1, "price": PRICE + 1})) == (409, "price_changed")
    set_have(g, pid, PID, N, range(N - 1), dry=PITY)
    done = pull({"poster": PID, "n": 10, "price": PRICE}).json()
    assert done["done"] is True and done["item"] == POSTER.item and len(done["pulls"]) == 1
    assert refused(pull({"poster": PID, "n": 1, "price": PRICE})) == (409, "poster_done")
    g.store.update_player(pid, shards=0)
    g.store._db.execute("DELETE FROM poster_saves")
    assert refused(pull({"poster": PID, "n": 1, "price": PRICE})) == (409, "no_shards")
    assert client.get("/api/collection", headers=h).json()["owned"][POSTER.item] == 1
    history = client.get("/api/resonance/history", headers=h).json()["drops"]
    assert (history[0]["item"], history[0]["source"]) == (POSTER.item, SOURCE)


def test_the_client_gets_the_posters_of_the_economy_as_they_are():
    got = TestClient(main.app).get("/api/economy").json()
    assert got["posters"] == M.economy["posters"] and got["posters"][0] == CFG
    assert day_of(economy.poster_start(CFG["start"])) == "2026-01-01"


def test_every_poster_of_the_example_opens():
    g, posters, clock, pid = setup(M)
    state = posters.state(TOKEN)["posters"]
    assert list(state) == [c["id"] for c in M.economy["posters"]] == ["asoul2026-kv", "dreamy2025-kv", "shining2025-kv"]
    for poster_id, view in state.items():
        assert view["have"] == 0 and view["chance"] == 1.0
        out = posters.pull(TOKEN, poster_id, 1, M.poster_shelf[poster_id]["price"])
        assert out["poster"]["have"] == 1
