"""Integrity of the committed assets: manifest <-> files <-> pack index <-> client copy."""
import hashlib
import json
from pathlib import Path

import pytest

from app.manifest import Manifest, find_packs_dir
from fixtures import real_pool_counts

REPO = Path(__file__).resolve().parents[2]
PACKS = find_packs_dir()
BUNDLE = REPO / "client" / "public" / "assets"
FIVE = {"嘉然", "乃琳", "贝拉", "心宜", "思诺"}
M = Manifest.load()


def resolve(ref: str) -> Path:
    scheme, rel = ref.split(":", 1)
    base = {"bundle": BUNDLE, "pack": PACKS}[scheme]
    return base / rel


def all_refs(m: dict):
    for t in m["themes"]:
        yield t["cover"]
        if t.get("preview"):
            yield t["preview"]
        for ent in t["icons"].values():
            yield from ent.values()
        for v in t["parts"].values():
            yield from (v if isinstance(v, list) else [v])
    for c in m["cards"]:
        yield c["thumb"]
        yield c["full"]
        if c["video"]:
            yield c["video"]
        if c.get("holo"):
            yield c["holo"]["mask"]
    for s in m["emoteSets"]:
        for e in s["emotes"]:
            yield e["img"]
            if e.get("thumb"):
                yield e["thumb"]
    for d in m["decor"]:
        yield d["img"]
    for a in m["accessories"]:
        yield a["img"]
        for pose in ("left", "right"):
            if a.get(pose):
                yield a[pose]
    for p in m.get("plates", []):
        for key in ("video", "poster", "still"):
            if p.get(key):
                yield p[key]
    for p in m.get("posters", []):
        yield p["image"]
        yield p["thumb"]


def test_every_referenced_file_exists():
    refs = list(all_refs(M.data))
    assert len(refs) > 400
    missing = [r for r in refs if not resolve(r).is_file()]
    assert not missing[:5]


def test_only_the_five_characters():
    assert {c["name"] for c in M.data["characters"]} == FIVE
    for c in M.data["cards"]:
        assert c["characters"] and set(c["characters"]) <= FIVE
    for t in M.data["themes"]:
        assert set(t["characters"]) <= FIVE
    for s in M.data["emoteSets"]:
        # 阿草's set, won from scratch cards, is the one set that belongs to no member
        assert s["character"] in FIVE or s.get("source") == "scratch"
    assert [s["id"] for s in M.data["emoteSets"] if s.get("source")] == ["achao"]
    assert {t["id"] for t in M.data["themes"]}  # sanity
    # every character has cards, themes and emotes
    for name in FIVE:
        assert any(name in c["characters"] for c in M.data["cards"])
        assert any(name in t["characters"] for t in M.data["themes"])
        assert any(s["character"] == name for s in M.data["emoteSets"])


def test_cards_rarity_rules_and_counts():
    cards = M.data["cards"]
    assert len({c["id"] for c in cards}) == len(cards)
    assert len(cards) == 121
    assert sum(c["tier"] == "big" for c in cards) == 10
    assert sum(c["tier"] == "small" for c in cards) == 10
    assert M.cards["c1748345610010"]["tier"] == "big"
    assert M.cards["c1748345610002"]["tier"] == "normal"
    for s in M.data["series"]:
        assert s["total"] == sum(1 for c in cards if c["series"] == s["id"]) > 0


def test_new_collections_have_all_nine_cards_and_confirmed_hidden_tiers():
    for series, member in (("reverie", "乃琳"), ("casket", "贝拉")):
        cards = [c for c in M.cards.values() if c["series"] == series]
        assert len(cards) == 9
        assert all(c["characters"] == [member] for c in cards)
        assert sum(c["video"] is not None for c in cards) == 2
    for cid, tier in (("c1787896765003", "big"), ("c1787896765010", "small"),
                      ("c1785126321002", "big"), ("c1785126321010", "small")):
        assert M.cards[cid]["tier"] == tier
        assert M.cards[cid]["rarity"] == ("legendary" if tier == "big" else "epic")


def test_every_card_video_is_bundled_in_the_client():
    videos = [c["video"] for c in M.cards.values() if c["video"]]
    assert len(videos) == 33
    assert all(ref.startswith("bundle:cards/") for ref in videos)
    assert not list(PACKS.rglob("*.mp4"))
    index = json.loads((PACKS / "index.json").read_text(encoding="utf-8"))
    assert not any(pack["id"].startswith("videos-") for pack in index["packs"])


def test_decor_unlock_rules_are_reachable():
    for d in M.data["decor"]:
        assert d["unlock"]["series"] in M.series_total
        assert 1 <= d["unlock"]["min"] <= M.series_total[d["unlock"]["series"]]
        assert d["kind"] in ("frame", "badge")


def test_accessories_starter_and_economy():
    assert M.data["accessories"] == M.data["decor"] == []
    acc = M.data["accessories"]
    assert len({a["id"] for a in acc}) == len(acc) and all(len(a["id"]) <= 48 for a in acc)
    for a in acc:
        assert a["slot"] in ("head", "desk") and a["rarity"] in M.data["rarities"]
        assert set(a["characters"]) <= FIVE
        assert a["kind"] in ("figure", "anim") and (a["kind"] == "figure") == (a["slot"] == "head")
    # every character can start with a few emotes of their own
    starter = M.data["starter"]["emotes"]
    by_key = {e["key"]: s["character"] for s in M.data["emoteSets"] for e in s["emotes"]}
    assert {by_key[k] for k in starter} == FIVE
    assert M.starter == {f"emote:{k}" for k in starter}
    dropped = {i["id"] for tier in M.resonance_pool.values() for i in tier}
    assert not dropped & M.starter
    assert len(dropped) == sum(real_pool_counts(M).values())
    # scratch emotes are collectible but stay out of the pool
    assert len(M.scratch_emotes) == 20 and not dropped & {f"emote:{k}" for k in M.scratch_emotes}
    # holo versions are items of their own, outside the pool
    assert len(M.holos) == 21 and not dropped & set(M.holos.values())
    assert len(M.items) == len(dropped) + len(M.starter) + len(M.scratch_emotes) + len(M.holos)
    assert M.craft_cost == {"common": 480, "uncommon": 960, "rare": 1600}


def test_pool_counts_and_card_rarities():
    assert {r: len(v) for r, v in M.resonance_pool.items()} == real_pool_counts(M)
    for c in M.cards.values():
        if c["series"].startswith("wardrobe-"):
            assert c["rarity"] == "limited"
            continue
        assert c["rarity"] == ("legendary" if c["tier"] == "big" else "epic" if c["tier"] == "small" or c["video"] else "common")
    assert all(set(r) == {"name"} for r in M.data["rarities"].values())


def test_emote_tiers_match_the_curated_sets():
    sets = {s["id"]: s["rarity"] for s in M.data["emoteSets"]}
    assert {sid for sid, rarity in sets.items() if rarity == "rare"} == {
        "jiaran-moon-motion", "nailin-reverie-motion", "beila-casket-motion"}
    assert {sid for sid, rarity in sets.items() if rarity == "uncommon"} == {
        "jiaran-naodong", "nailin-naodong", "beila-naodong",
        "bloom-jiaran", "bloom-nailin", "bloom-beila",
        "jiaran-live", "nailin-live", "beila-live"}
    for sid in ("jiaran-garden", "nailin-raccoon", "beila-rabbit", "symphony-xinyi", "symphony-sinuo"):
        assert sets[sid] == "common"
    assert M.resonance["duplicateRefund"] == {"emote": 5, "normal": 20, "small": 360, "dance": 360, "holo": 180}
    assert M.resonance["repeatTiers"] == ["epic"]
    assert M.resonance["commonKindWeights"] == {"card": 45, "emote": 41.2}
    assert M.resonance["rates"] == {"legendary": .1, "skin": .2, "epic": 4.5, "rare": 3, "uncommon": 6, "limited": 2,
                                    "common": 84.2}


def test_live_room_emotes_are_three_uncommon_sets_of_fifteen_from_1_3_0():
    live = {"jiaran-live": "嘉然", "nailin-live": "乃琳", "beila-live": "贝拉"}
    ids = [s["id"] for s in M.data["emoteSets"]]
    # Listed after every other set but 阿草's, so each member's first set (their starter emotes) stays the same.
    assert ids[-4:] == [*live, "achao"]
    assert not {k.split(".")[0] for k in M.data["starter"]["emotes"]} & set(live)
    for s in M.data["emoteSets"][-4:-1]:
        sid, member = s["id"], live[s["id"]]
        assert s["name"] == f"直播间大表情 · {member}" and s["character"] == member
        assert s["rarity"] == "uncommon" and s["since"] == "1.3.0" and "source" not in s
        assert [e["key"] for e in s["emotes"]] == [f"{sid}.{n:02d}" for n in range(1, 16)]
        assert [e["img"] for e in s["emotes"]] == [f"bundle:emotes/{sid}/{n:02d}.webp" for n in range(1, 16)]
        assert len({e["name"] for e in s["emotes"]}) == 15
    # only these sets name a release
    assert {s["id"] for s in M.data["emoteSets"] if s.get("since")} == set(live)


def test_wardrobe_cards_are_twelve_still_portraits_a_member_from_1_2_5():
    cards = [c for c in M.data["cards"] if c["rarity"] == "limited"]
    assert len(cards) == 36
    for series, member in (("wardrobe-jiaran", "嘉然"), ("wardrobe-nailin", "乃琳"), ("wardrobe-beila", "贝拉")):
        mine = [c for c in cards if c["series"] == series]
        assert len(mine) == 12 and all(c["characters"] == [member] for c in mine)
        assert all(c["name"] and not c["name"].startswith("衣橱") for c in mine)
    assert len({c["name"] for c in M.data["cards"]}) == len(M.data["cards"])
    for c in cards:
        assert c["id"][0] == "c" and c["id"][1:].isdigit()
        assert c["tier"] == "normal" and c["video"] is None and c["since"] == "1.2.4"
        assert c["thumb"].startswith("bundle:cards/thumb/") and c["full"].startswith(f"pack:cards/{c['series']}/")
    assert M.data["rarities"]["limited"] == {"name": "限定"}
    # only the wardrobe cards name a release
    assert {c["id"] for c in M.data["cards"] if c.get("since")} == {c["id"] for c in cards}


def test_wardrobe_plates_play_a_bundled_video_and_unlock_with_their_series():
    plates = {p["id"]: p for p in M.data["plates"]}
    for series in ("wardrobe-jiaran", "wardrobe-nailin", "wardrobe-beila"):
        p = plates[series]
        assert p["series"] == series
        assert p["video"] == f"bundle:plates/{series}.mp4" and p["poster"] == f"bundle:plates/{series}.webp"
        assert p["still"] == f"pack:plates/{series}.webp" and 0.8 < p["aspect"] < 0.9
        assert M.plates[series] == [f"card:{c['id']}" for c in M.data["cards"] if c["series"] == series]
        assert len(M.plates[series]) == 12


def test_skin_directories_match_manifest():
    directories = {p.name for p in (REPO / "client/src/assets/characters").iterdir() if p.is_dir()} - FIVE
    assert directories == set(M.skins)


def test_additional_collection_emotes_include_full_animated_sets():
    sets = {s['id']: s for s in M.data['emoteSets']}
    ids = ['nailin-reverie', 'beila-casket', 'jiaran-moon-motion', 'nailin-reverie-motion', 'beila-casket-motion']
    for sid in ids:
        assert len(sets[sid]['emotes']) == 20
        assert sets[sid]['rarity'] == ('rare' if sid.endswith('-motion') else 'common')
        if sid.endswith('-motion'):
            for emote in sets[sid]['emotes']:
                data = resolve(emote['img']).read_bytes()
                assert data[:4] == b'RIFF' and data[8:12] == b'WEBP'
                assert b'ANIM' in data[:64]


def test_emote_keys_unique_and_fit_wire_limit():
    keys = [e["key"] for s in M.data["emoteSets"] for e in s["emotes"]]
    assert len(keys) == len(set(keys))
    assert all(len(k) <= 32 for k in keys)


def test_default_theme_is_fully_bundled():
    t = next(t for t in M.data["themes"] if t["id"] == M.data["defaultTheme"])
    assert t["pack"] is None
    for v in t["parts"].values():
        for ref in v if isinstance(v, list) else [v]:
            assert ref.startswith("bundle:")
    for t in M.data["themes"]:
        if t["pack"]:
            for v in t["parts"].values():
                for ref in v if isinstance(v, list) else [v]:
                    assert ref.startswith("pack:")


def test_pack_index_matches_files_and_manifest():
    idx = json.loads((PACKS / "index.json").read_text(encoding="utf-8"))
    listed = set()
    for pack in idx["packs"]:
        assert pack["size"] == sum(f["size"] for f in pack["files"])
        for f in pack["files"]:
            p = PACKS / f["path"]
            assert p.stat().st_size == f["size"]
            assert hashlib.sha256(p.read_bytes()).hexdigest() == f["sha256"]
            assert f["size"] < 50_000_000
            listed.add(f["path"])
    pack_refs = {r.split(":", 1)[1] for r in all_refs(M.data) if r.startswith("pack:")}
    assert pack_refs == listed


def test_posters_are_their_size_and_carry_photocard_signatures_at_their_aspect():
    from PIL import Image

    assert M.data["posters"]
    for poster in M.data["posters"]:
        with Image.open(resolve(poster["image"])) as im:
            assert im.size == (poster["width"], poster["height"])
        with Image.open(resolve(poster["thumb"])) as im:
            assert im.width * poster["height"] == im.height * poster["width"]
        for sign in poster["signs"]:
            folder = REPO / "client" / "src" / "assets" / "photocards" / sign["series"]
            sheet = json.loads((folder / "cards.json").read_text(encoding="utf-8"))["signs"][sign["member"]]
            assert (folder / "sign" / f"{sign['member']}.webp").is_file()
            x, y, w, h = sign["box"]
            assert 0 <= x and x + w <= poster["width"] and 0 <= y and y + h <= poster["height"]
            # The signature keeps its own aspect, to the pixel.
            assert abs(h - w * sheet["box"][3] / sheet["box"][2]) < 1


def test_client_manifest_copy_is_identical():
    client_copy = json.loads((REPO / "client" / "src" / "data" / "manifest.json").read_text(encoding="utf-8"))
    assert client_copy == json.loads((PACKS / "manifest.json").read_text(encoding="utf-8"))


def test_the_committed_manifests_carry_no_economy():
    # prices and odds live in the private economy file (app/economy.py)
    assert "economy" not in json.loads((PACKS / "manifest.json").read_text(encoding="utf-8"))


def test_no_stray_files_outside_manifest():
    refs = {resolve(r).resolve() for r in all_refs(M.data)}
    for root in (BUNDLE, PACKS):
        for f in root.rglob("*"):
            if f.is_file() and f.name not in ("manifest.json", "index.json"):
                assert f.resolve() in refs, f


def test_a_repeat_dance_card_pays_the_dance_refund_and_falls_back_to_its_tier():
    from app.game import Game
    from app.store import Store
    g = Game(Store(":memory:"), Manifest.load())
    dance = next(c for c in g.manifest.data["cards"] if c["rarity"] == "epic" and c["tier"] == "normal")
    small = next(c for c in g.manifest.data["cards"] if c["tier"] == "small")
    plain = next(c for c in g.manifest.data["cards"] if c["rarity"] == "common")
    assert [g.duplicate_shards(f"card:{c['id']}") for c in (dance, small, plain)] == [360, 360, 20]
    g.manifest.resonance["duplicateRefund"].pop("dance")
    assert g.duplicate_shards(f"card:{dance['id']}") == 20
