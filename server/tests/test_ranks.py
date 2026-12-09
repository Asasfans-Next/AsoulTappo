"""The 排行 page's boards besides the collection board (app/ranks.py): this week's best 连连看 game, this week's dou dizhu
wins, the posters' hall of fame and the check-in runs."""
import calendar
import json

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.game import BOARD_DEFAULT_NICK, BOARD_SECONDS, BOARD_SIZE, Game, GameError, board_id, player_id_for
from app.manifest import Manifest
from app.ranks import KINDS, streak, week_start
from app.store import Store, day_of
from fixtures import Clock

M = Manifest.load()
POSTER = next(iter(M.poster_shelf))
# Wednesday 2026-12-09, 12:00 in China; its week started on Monday 2026-12-07.
NOW = calendar.timegm((2026, 12, 9, 4, 0, 0))
MONDAY = calendar.timegm((2026, 12, 6, 16, 0, 0))
DAY = 86400


def tok(n):
    return f"ranks-player-token-{n:04d}"


def game(manifest=M):
    return Game(Store(":memory:"), manifest, now=Clock(NOW))


def save(g, n, nick="", **loadout):
    t = tok(n)
    g.status(t)
    g.set_loadout(t, {"character": "嘉然", "nick": nick or f"玩家{n}", **loadout})
    return t, player_id_for(t)


def link_game(g, pid, prize, settled, level=3):
    """A 连连看 game of [pid] settled at [settled] that paid [prize]."""
    gid = g.store.add_park_link(pid, day_of(settled), level, 4, 6, "none", "[]", "[]", 12, 200, settled - 60,
                                settled)
    g.store.settle_park_link(gid, prize, "time", settled)


def ddz_game(g, pids, landlord_won, settled, state="settled"):
    """A dou dizhu game of three saves, the first the landlord, settled at [settled] (or refunded or left open)."""
    gid = g.store.add_ddz_game(pids, 10, 300, day_of(settled), settled - 120)
    if state == "open":
        return
    g.store.close_ddz_game(gid, state, 0 if state == "settled" else -1, 1, 0, settled)
    if state == "settled":
        sign = 1 if landlord_won else -1
        g.store.set_ddz_deltas(gid, [18 * sign, -10 * sign, -10 * sign])


def check_in(g, pid, *days_ago):
    for d in days_ago:
        at = NOW - d * DAY
        g.store.add_checkin(pid, day_of(at), 0, 10, at)


def finish(g, pid, done, poster=POSTER):
    g.store.set_poster_save(pid, poster, b"\xff", 1, 0, 1, done)


def ranks(g, t, kind, account=False):
    return g.ranks.board(t, account, kind)


def table(out, *keys):
    return [tuple(r[k] for k in ("rank", "nick", *keys)) for r in out["rows"]]


def test_a_week_starts_on_monday_at_midnight_china_time():
    assert week_start(NOW) == MONDAY
    assert week_start(MONDAY) == MONDAY
    assert week_start(MONDAY - 60) == MONDAY - 7 * DAY  # Sunday 23:59
    assert week_start(MONDAY + 60) == MONDAY
    assert week_start(MONDAY + 7 * DAY - 1) == MONDAY


def test_the_link_board_ranks_each_saves_best_game_of_the_week():
    g = game()
    t, a = save(g, 1, "甲")
    _, b = save(g, 2, "乙")
    _, c = save(g, 3, "丙")
    _, d = save(g, 4, "丁")
    link_game(g, a, 120, NOW - 3000, level=3)
    link_game(g, a, 150, NOW - 2000, level=5)
    link_game(g, b, 150, NOW - 2500, level=4)  # the same best, sooner
    link_game(g, c, 300, MONDAY - 60)  # last week
    link_game(g, c, 40, MONDAY + 60, level=1)
    link_game(g, d, 0, NOW - 100)  # paid nothing
    out = ranks(g, t, "link")
    assert out["since"] == MONDAY
    assert table(out, "value", "level") == [(1, "乙", 150, 4), (2, "甲", 150, 5), (3, "丙", 40, 1)]
    assert out["me"] == {"rank": 2, "off": None, "value": 150, "level": 5}
    none, _ = save(g, 5)
    assert ranks(g, none, "link")["me"] == {"rank": None, "off": None, "value": 0, "level": None}


def test_the_week_starts_again_on_monday_without_waiting_for_the_cache():
    g = game()
    t, a = save(g, 1)
    link_game(g, a, 100, NOW - 100)
    assert len(ranks(g, t, "link")["rows"]) == 1
    g.now.t = MONDAY + 7 * DAY + 10
    out = ranks(g, t, "link")
    assert out["rows"] == [] and out["since"] == MONDAY + 7 * DAY and out["me"]["value"] == 0


def test_the_dou_dizhu_board_counts_wins_of_the_week():
    g = game()
    t, a = save(g, 1, "甲")
    _, b = save(g, 2, "乙")
    _, c = save(g, 3, "丙")
    ddz_game(g, [a, b, c], True, NOW - 5000)  # 甲 wins
    ddz_game(g, [b, a, c], True, NOW - 4000)  # 乙 wins
    ddz_game(g, [c, a, b], False, NOW - 3000)  # 甲 and 乙 win
    ddz_game(g, [b, a, c], True, NOW - 2000)  # 乙 wins
    ddz_game(g, [c, a, b], True, NOW - 1500)  # 丙 wins
    ddz_game(g, [a, b, c], True, NOW - 1000, state="refunded")
    ddz_game(g, [a, b, c], True, NOW - 900, state="open")
    ddz_game(g, [a, b, c], True, MONDAY - 60)  # last week
    out = ranks(g, t, "ddz")
    assert out["since"] == MONDAY
    assert table(out, "value", "games") == [(1, "乙", 3, 5), (2, "甲", 2, 5), (3, "丙", 1, 5)]
    assert out["me"] == {"rank": 2, "off": None, "value": 2, "games": 5}


def test_equal_wins_go_to_fewer_games_then_to_who_got_there_first():
    g = game()
    t, a = save(g, 1, "甲")
    _, b = save(g, 2, "乙")
    _, c = save(g, 3, "丙")
    _, d = save(g, 4, "丁")
    ddz_game(g, [c, a, d], False, NOW - 5000)  # 甲 and 丁 win
    ddz_game(g, [c, a, d], True, NOW - 4500)  # 丙 wins
    ddz_game(g, [b, a, c], True, NOW - 4000)  # 乙 wins
    ddz_game(g, [d, a, c], True, NOW - 3000)  # 丁 wins
    ddz_game(g, [a, b, c], True, NOW - 2000)  # 甲 wins
    # 丁: 2 of 3; 甲: 2 of 5; 乙: 1 of 2; 丙: 1 of 5.
    assert table(ranks(g, t, "ddz"), "value", "games") == [
        (1, "丁", 2, 3), (2, "甲", 2, 5), (3, "乙", 1, 2), (4, "丙", 1, 5)]
    g.now.t += BOARD_SECONDS
    ddz_game(g, [b, a, c], True, NOW - 1000)  # 乙 wins: 2 of 3, as 丁, but later
    assert table(ranks(g, t, "ddz"), "value", "games")[:2] == [(1, "丁", 2, 3), (2, "乙", 2, 3)]


def test_the_check_in_board_ranks_runs_still_going():
    g = game()
    t, a = save(g, 1, "甲")
    _, b = save(g, 2, "乙")
    _, c = save(g, 3, "丙")
    _, d = save(g, 4, "丁")
    check_in(g, a, 0, 1, 2, 4, 5, 6, 7)  # three days, then a gap
    check_in(g, b, 1, 2, 3, 4)  # not today yet: four days, still going
    check_in(g, c, 2, 3, 4, 5, 6)  # ended the day before yesterday
    check_in(g, d, 0)
    out = ranks(g, t, "checkin")
    assert out["since"] is None
    assert table(out, "value") == [(1, "乙", 4), (2, "甲", 3), (3, "丁", 1)]
    assert out["me"] == {"rank": 2, "off": None, "value": 3}
    assert ranks(g, tok(3), "checkin")["me"]["value"] == 0


def test_equal_runs_go_to_the_one_that_started_first():
    g = game()
    t, a = save(g, 1, "甲")
    _, b = save(g, 2, "乙")
    g.store.add_checkin(b, day_of(NOW - DAY), 0, 10, NOW - DAY - 600)
    g.store.add_checkin(a, day_of(NOW - DAY), 0, 10, NOW - DAY)
    check_in(g, a, 0)
    check_in(g, b, 0)
    assert table(ranks(g, t, "checkin"), "value") == [(1, "乙", 2), (2, "甲", 2)]


def zoned(*days, tz=480):
    """Check-ins on [days] (newest first) as Store.checkin_history gives them, each at noon of its day in [tz]."""
    return [(d, calendar.timegm(tuple(map(int, d.split("-"))) + (12, 0, 0)) - tz * 60, tz) for d in days]


def test_streaks():
    assert streak([], "2026-12-09") == 0
    assert streak(zoned("2026-12-09", "2026-12-08", "2026-12-06"), "2026-12-09") == 2
    assert streak(zoned("2026-12-08", "2026-12-07"), "2026-12-09") == 2
    assert streak(zoned("2026-12-07"), "2026-12-09") == 0
    assert streak(zoned("2026-03-01", "2026-02-28", "2026-02-27"), "2026-03-01") == 3


def zoned_check_ins(g, pid, tz, *days):
    """Check-ins of [pid] on [days] in the time zone [tz], each at noon there; the save keeps [tz]."""
    for day, at, zone in zoned(*days, tz=tz):
        g.store.add_checkin(pid, day, 0, 10, at, zone)
    g.store.remember_checkin_tz(pid, tz)


def test_a_run_goes_on_until_the_end_of_yesterday_in_the_saves_own_zone():
    # NOW is 12:00 on the 9th in China: 20:00 on the 8th in Los Angeles, 16:00 on the 8th at UTC-12, 13:00 on the 9th
    # in Tokyo. In China days only 丁 would still be going.
    g = game()
    t, a = save(g, 1, "甲")
    _, b = save(g, 2, "乙")
    _, c = save(g, 3, "丙")
    _, d = save(g, 4, "丁")
    _, e = save(g, 5, "戊")
    zoned_check_ins(g, a, -480, "2026-12-07", "2026-12-06")  # yesterday in Los Angeles
    zoned_check_ins(g, b, 540, "2026-12-07", "2026-12-06")  # the day before yesterday in Tokyo
    zoned_check_ins(g, c, -720, "2026-12-07", "2026-12-06", "2026-12-05")  # yesterday at UTC-12
    check_in(g, d, 1)  # China's yesterday, before time zones
    # The 9th taken at UTC+14, ahead of Los Angeles, which the save keeps: that run is the one going on.
    zoned_check_ins(g, e, 840, "2026-12-09")
    zoned_check_ins(g, e, -480, "2026-12-07", "2026-12-06")
    out = ranks(g, t, "checkin")
    assert table(out, "value") == [(1, "丙", 3), (2, "甲", 2), (3, "丁", 1), (4, "戊", 1)]
    assert [ranks(g, tok(n), "checkin")["me"]["value"] for n in range(1, 6)] == [2, 0, 3, 1, 1]


def test_a_run_goes_on_across_the_switch_from_china_days():
    g = game()
    t, a = save(g, 1, "甲")
    _, b = save(g, 2, "乙")
    _, c = save(g, 3, "丙")
    # Los Angeles: China days checked in at 10:00 there, 02:00 of the day after in China; then its own days, the first
    # on the date of the last China day (checkin_due in game.py).
    for day in (5, 6, 7):
        g.store.add_checkin(a, f"2026-12-{day:02d}", 0, 10, calendar.timegm((2026, 12, day - 1, 18, 0, 0)))
    zoned_check_ins(g, a, -480, "2026-12-08", "2026-12-07")
    # Tokyo: China days checked in at 23:30 in China, 00:30 of the day after in Tokyo; then its own days, the first two
    # days after the last China day.
    for day in (5, 6):
        g.store.add_checkin(b, f"2026-12-{day:02d}", 0, 10, calendar.timegm((2026, 12, day, 15, 30, 0)))
    zoned_check_ins(g, b, 540, "2026-12-09", "2026-12-08")
    # Los Angeles with a day missed across the switch.
    g.store.add_checkin(c, "2026-12-05", 0, 10, calendar.timegm((2026, 12, 4, 18, 0, 0)))
    zoned_check_ins(g, c, -480, "2026-12-08", "2026-12-07")
    out = ranks(g, t, "checkin")
    assert table(out, "value") == [(1, "甲", 5), (2, "乙", 4), (3, "丙", 2)]
    assert [ranks(g, tok(n), "checkin")["me"]["value"] for n in (1, 2, 3)] == [5, 4, 2]


def test_the_hall_of_fame_lists_who_finished_each_poster_in_order():
    g = game()
    t, a = save(g, 1, "甲")
    _, b = save(g, 2, "乙")
    _, c = save(g, 3, "丙")
    finish(g, b, NOW - 3000)
    finish(g, a, NOW - 2000)
    g.store.set_poster_save(c, POSTER, b"\x01", 1, 0, 1, 0)  # not whole
    out = ranks(g, t, "posters")
    hall = {p["id"]: p for p in out["posters"]}
    assert hall[POSTER]["count"] == 2
    # Every other open poster of the example economy has nobody yet.
    assert all(p["count"] == 0 and not p["rows"] for k, p in hall.items() if k != POSTER)
    assert [(r["rank"], r["nick"], r["at"]) for r in hall[POSTER]["rows"]] == [
        (1, "乙", NOW - 3000), (2, "甲", NOW - 2000)]
    assert out["me"] == {"off": None, "done": {POSTER: {"rank": 2, "at": NOW - 2000}}}
    assert ranks(g, tok(3), "posters")["me"] == {"off": None, "done": {}}


def test_a_poster_not_open_yet_is_not_in_the_hall():
    shelf = [{**M.economy["posters"][0], "start": "2030-01-01T00:00:00+08:00"}]
    later = Manifest({**M.data, "economy": {**M.economy, "posters": shelf}})
    g = game(later)
    t, _ = save(g, 1)
    assert "posters" not in g.ranks.kinds()
    with pytest.raises(GameError) as e:
        ranks(g, t, "posters")
    assert e.value.code == "no_board"


def test_the_boards_a_server_has():
    assert game().ranks.kinds() == list(KINDS)
    economy = {k: v for k, v in M.economy.items() if k not in ("doudizhu", "posters")}
    economy["park"] = {k: v for k, v in M.economy["park"].items() if k != "link"}
    assert game(Manifest({**M.data, "economy": economy})).ranks.kinds() == ["checkin"]


def fill_every_board(g, n, pid):
    link_game(g, pid, 100 + n, NOW - 1000 + n)
    check_in(g, pid, 0)
    finish(g, pid, NOW - 1000 + n)


def test_a_save_off_the_boards_is_on_none_of_them():
    g = game()
    t, a = save(g, 1, "甲")
    hidden, h = save(g, 2, "藏", board=False)
    _, c = save(g, 3, "丙")
    for n, pid in enumerate((a, h, c)):
        fill_every_board(g, n, pid)
    ddz_game(g, [h, a, c], True, NOW - 500)
    for kind in ("link", "ddz", "checkin"):
        assert "藏" not in [r["nick"] for r in ranks(g, t, kind)["rows"]], kind
        me = ranks(g, hidden, kind)["me"]
        assert me["rank"] is None and me["off"] == "hidden" and me["value"] > 0, kind
    hall = ranks(g, t, "posters")["posters"][0]["rows"]
    assert [(r["rank"], r["nick"]) for r in hall] == [(1, "甲"), (2, "丙")]
    assert ranks(g, hidden, "posters")["me"] == {"off": "hidden", "done": {POSTER: {"rank": None, "at": NOW - 999}}}


def test_with_main_site_accounts_only_linked_saves_are_listed():
    g = game()
    t, a = save(g, 1, "甲")
    other, b = save(g, 2, "乙")
    for n, pid in enumerate((a, b)):
        fill_every_board(g, n, pid)
    _, c = save(g, 3, "丙")
    ddz_game(g, [a, b, c], True, NOW - 500)
    g.store.link_account("user-1", a, NOW)
    for kind in ("link", "ddz", "checkin"):
        assert [r["nick"] for r in ranks(g, t, kind, account=True)["rows"]] == ["甲"], kind
        assert ranks(g, other, kind, account=True)["me"]["off"] == "account", kind
        assert ranks(g, t, kind, account=True)["me"]["rank"] == 1, kind
    hall = ranks(g, t, "posters", account=True)["posters"][0]["rows"]
    assert [r["nick"] for r in hall] == ["甲"]
    assert ranks(g, other, "posters", account=True)["me"]["off"] == "account"
    # Without accounts both are listed.
    assert len(ranks(g, t, "link")["rows"]) == 2


def test_rows_show_the_nick_character_and_a_plate_only_with_its_set():
    g = game()
    t, a = save(g, 1, "")
    g.store.update_player(a, loadout=json.dumps({"character": "贝拉", "plate": "not-a-plate"}))
    check_in(g, a, 0)
    row = ranks(g, t, "checkin")["rows"][0]
    assert row == {"id": board_id(a), "nick": BOARD_DEFAULT_NICK, "character": "贝拉", "plate": None, "rank": 1,
                   "value": 1}


def test_the_boards_are_worked_out_again_only_after_a_while():
    g = game()
    t, a = save(g, 1)
    link_game(g, a, 100, NOW - 100)
    assert len(ranks(g, t, "link")["rows"]) == 1
    _, b = save(g, 2)
    link_game(g, b, 200, NOW - 50)
    assert len(ranks(g, t, "link")["rows"]) == 1
    # The save's own figure is read each time; its place waits for the board.
    assert ranks(g, tok(2), "link")["me"] == {"rank": None, "off": None, "value": 200, "level": 3}
    g.now.t += BOARD_SECONDS
    assert [r["value"] for r in ranks(g, t, "link")["rows"]] == [200, 100]


def test_the_top_rows_only():
    g = game()
    for n in range(BOARD_SIZE + 2):
        _, pid = save(g, n)
        link_game(g, pid, 10 + n, NOW - 1000)
        finish(g, pid, NOW - 1000 + n)
    t = tok(0)
    out = ranks(g, t, "link")
    assert len(out["rows"]) == BOARD_SIZE and out["me"]["rank"] == BOARD_SIZE + 2
    hall = ranks(g, t, "posters")
    assert len(hall["posters"][0]["rows"]) == BOARD_SIZE and hall["posters"][0]["count"] == BOARD_SIZE + 2
    assert hall["me"]["done"][POSTER]["rank"] == 1
    assert ranks(g, tok(BOARD_SIZE + 1), "posters")["me"]["done"][POSTER]["rank"] == BOARD_SIZE + 2


def test_a_save_only_on_another_board_has_a_profile():
    g = game()
    t, a = save(g, 1, showcase=[])
    check_in(g, a, 0)
    row = ranks(g, t, "checkin")["rows"][0]
    assert g.board(t, False)["cards"] == []
    assert g.board_profile(row["id"], False) == {"showcase": [], "progress": g.collection_progress({})}
    with pytest.raises(GameError) as e:
        g.board_profile(board_id(player_id_for(tok(9))), False)
    assert e.value.code == "no_member"


def test_the_boards_over_http(monkeypatch):
    g = game()
    t, a = save(g, 1, "好朋友")
    fill_every_board(g, 0, a)
    monkeypatch.setattr(main, "game", g)
    monkeypatch.setattr(main.blocklist, "mask", lambda s: s.replace("朋友", "**"))
    with TestClient(main.app) as c:
        h = {"X-Player-Token": t}
        assert c.get("/api/board", headers=h).json()["ranks"] == list(KINDS)
        for kind in ("link", "checkin"):
            out = c.get(f"/api/ranks/{kind}", headers=h).json()
            assert out["kind"] == kind and out["rows"][0]["nick"] == "好**" and out["me"]["rank"] == 1
            assert c.get(f"/api/board/profile/{out['rows'][0]['id']}", headers=h).status_code == 200
        assert c.get("/api/ranks/ddz", headers=h).json()["rows"] == []
        hall = c.get("/api/ranks/posters", headers=h).json()
        assert hall["posters"][0]["rows"][0]["nick"] == "好**"
        assert c.get("/api/ranks/taps", headers=h).status_code == 422
        monkeypatch.setattr(main, "game", game(Manifest({**M.data, "economy": {
            k: v for k, v in M.economy.items() if k != "doudizhu"}})))
        assert c.get("/api/ranks/ddz", headers=h).status_code == 404
