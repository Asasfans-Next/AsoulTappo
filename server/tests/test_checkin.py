import calendar
import math
import sqlite3

import pytest
from app.game import CHECKIN_TZ_MAX, CHECKIN_TZ_MIN, DAY_OFFSET, Game, GameError, player_id_for
from app.manifest import Manifest
from app.store import Store, day_of, local_day
from fixtures import Clock, SeqRng

TOKEN = "checkin-player-token-0001"
DAY = 86400
# Minutes east of UTC.
LOS_ANGELES, LONDON, CHINA, TOKYO = -480, 0, 480, 540


def game(*rolls, start=None):
    clock = Clock() if start is None else Clock(start)
    g = Game(Store(":memory:"), Manifest.load(), rng=SeqRng(*(rolls or (.5,))), now=clock)
    g.status(TOKEN)
    return g, clock


def wall(y, mo, d, h, mi, tz):
    """Unix time of the wall clock reading y-mo-d h:mi in the time zone [tz]."""
    return calendar.timegm((y, mo, d, h, mi, 0)) - tz * 60


def next_midnight(t: float) -> float:
    """The next 00:00 China Standard Time after `t`."""
    return ((t + DAY_OFFSET) // 86400 + 1) * 86400 - DAY_OFFSET


def test_prize_table_is_the_approved_one():
    table = Manifest.load().checkin
    prizes = table["prizes"]
    assert [p["shards"] for p in prizes] == [80, 160, 320, 480, 800, 1600]
    assert sum(p["weight"] for p in prizes) == 100
    assert sum(p["shards"] * p["weight"] for p in prizes) / 100 == pytest.approx(273.6)
    assert table["spread"] == 0.1


@pytest.mark.parametrize("rolls,index,shards", [((0, 0), 0, 72), ((0, .5), 0, 80), ((.5, .9999), 1, 176),
                                                 ((.99, 0), 5, 1440), ((.99, .9999), 5, 1760)])
def test_prizes_pay_give_or_take_the_spread(rolls, index, shards):
    g, _ = game(*rolls)
    assert g.checkin(TOKEN)["prize"]["index"] == index
    assert g.checkin_month(TOKEN)["days"][0]["shards"] == shards


def test_one_checkin_per_china_day():
    g, clock = game(.99)
    assert g.status(TOKEN)["checkin"] == {"available": True}
    r = g.checkin(TOKEN)
    today = r["prize"]["day"]
    assert r["prize"] == {"index": 5, "shards": 1757, "day": today}
    assert r["shards"] == 1600 + 1757 and r["checkin"] == {"available": False}
    with pytest.raises(GameError) as e:
        g.checkin(TOKEN)
    assert e.value.code == "checked_in"
    assert g.status(TOKEN)["shards"] == 3357

    midnight = next_midnight(clock.t)
    clock.t = midnight - 1
    assert g.status(TOKEN)["checkin"] == {"available": False}
    clock.t = midnight
    assert g.status(TOKEN)["checkin"] == {"available": True}
    assert g.checkin(TOKEN)["prize"]["index"] == 5


def test_month_lists_this_months_checkins_only():
    g, clock = game(0)
    # Start on the last day of a month, so the next check-in falls in a new one.
    while True:
        month = g.checkin_month(TOKEN)
        clock.t = next_midnight(clock.t)
        if g.checkin_month(TOKEN)["today"][:7] != month["today"][:7]:
            clock.t -= 1
            break
    last = g.checkin_month(TOKEN)
    assert last["available"] and last["days"] == []
    g.checkin(TOKEN)
    month = g.checkin_month(TOKEN)
    assert month["available"] is False and month["days"] == [{"day": last["today"], "prize": 0, "shards": 72}]

    clock.t += 1
    fresh = g.checkin_month(TOKEN)
    assert fresh["today"].endswith("-01") and fresh["available"] and fresh["days"] == []
    g.checkin(TOKEN)
    clock.t = next_midnight(clock.t)
    g.checkin(TOKEN)
    assert [d["day"][-2:] for d in g.checkin_month(TOKEN)["days"]] == ["01", "02"]

    # An earlier month is there to look back on; later ones and malformed ones are not.
    earlier = g.checkin_month(TOKEN, last["today"][:7])
    assert earlier["month"] == last["today"][:7] and earlier["today"] == g.checkin_month(TOKEN)["today"]
    assert [d["day"] for d in earlier["days"]] == [last["today"]] and earlier["available"] is False
    year, mon = int(fresh["today"][:4]), int(fresh["today"][5:7])
    later = f"{year + mon // 12:04d}-{mon % 12 + 1:02d}"
    for bad in (later, "2026-13", "2026-1", "abcd-ef", "2026/12"):
        with pytest.raises(GameError) as e:
            g.checkin_month(TOKEN, bad)
        assert e.value.code == "bad_month"


def test_december_ends_at_new_year():
    g, clock = game(0)
    clock.t = calendar.timegm((2026, 12, 29, 16, 1, 0))  # 2026-12-30 00:01 China time
    g.checkin(TOKEN)
    clock.t = next_midnight(clock.t)
    g.checkin(TOKEN)
    clock.t = next_midnight(clock.t)
    g.checkin(TOKEN)
    assert g.checkin_month(TOKEN)["today"] == "2027-01-01"
    assert [d["day"] for d in g.checkin_month(TOKEN, "2026-12")["days"]] == ["2026-12-30", "2026-12-31"]


# ------------------------------------------------------------------------------------------------- time zones
def due(g, tz, token=TOKEN):
    """Whether the calendar, asking in [tz], offers the check-in (the save keeps [tz] as it would)."""
    return g.checkin_month(token, tz=tz)["available"]


def old_checkin(g, at, token=TOKEN):
    """A check-in as those from before time zones were written: on its China day, tz NULL."""
    g.store.add_checkin(player_id_for(token), day_of(at), 0, 80, at)


def test_days_turn_at_midnight_in_the_zone_the_client_sends():
    g, clock = game(0, start=wall(2026, 12, 8, 23, 0, LOS_ANGELES))  # 15:00 on the 9th in China
    month = g.checkin_month(TOKEN, tz=LOS_ANGELES)
    assert (month["today"], month["month"], month["available"]) == ("2026-12-08", "2026-12", True)
    r = g.checkin(TOKEN, LOS_ANGELES)
    assert r["prize"]["day"] == "2026-12-08" and r["checkin"] == {"available": False}
    clock.t = wall(2026, 12, 8, 23, 59, LOS_ANGELES)
    assert not due(g, LOS_ANGELES) and g.status(TOKEN)["checkin"] == {"available": False}
    with pytest.raises(GameError) as e:
        g.checkin(TOKEN, LOS_ANGELES)
    assert e.value.code == "checked_in"
    # Midnight in Los Angeles is 16:00 of the same day in China.
    clock.t = wall(2026, 12, 9, 0, 0, LOS_ANGELES)
    assert due(g, LOS_ANGELES) and g.status(TOKEN)["checkin"] == {"available": True}
    assert g.checkin(TOKEN, LOS_ANGELES)["prize"]["day"] == "2026-12-09"
    assert [d["day"] for d in g.checkin_month(TOKEN, tz=LOS_ANGELES)["days"]] == ["2026-12-08", "2026-12-09"]
    # The ledger keeps China days, as every other daily figure: both check-ins are on China's 9th.
    ledger = g.store.ledger_of(player_id_for(TOKEN), ["2026-12-08", "2026-12-09"])
    assert [(r["day"], r["count"]) for r in ledger if r["source"] == "checkin"] == [("2026-12-09", 2)]


def test_clients_that_send_no_zone_count_china_days_and_leave_the_saves_zone():
    g, clock = game(0, start=wall(2026, 12, 9, 10, 0, CHINA))  # 18:00 on the 8th in Los Angeles
    pid = player_id_for(TOKEN)
    assert g.store.get_player(pid, clock.t)["checkin_tz"] == CHINA
    assert g.checkin_month(TOKEN, tz=LOS_ANGELES)["today"] == "2026-12-08"
    assert g.store.get_player(pid, clock.t)["checkin_tz"] == LOS_ANGELES
    # An older client on the same save counts China's 9th.
    assert g.checkin_month(TOKEN)["today"] == "2026-12-09"
    assert g.checkin(TOKEN)["prize"]["day"] == "2026-12-09"
    assert g.store.last_checkin(pid)["tz"] == CHINA
    assert g.store.get_player(pid, clock.t)["checkin_tz"] == LOS_ANGELES


@pytest.mark.parametrize("sent,kept", [(10_000, CHECKIN_TZ_MAX), (-10_000, CHECKIN_TZ_MIN), (841, 840), (-721, -720),
                                       (330, 330)])
def test_zones_are_kept_within_the_worlds_zones(sent, kept):
    g, clock = game(0, start=wall(2026, 12, 9, 12, 0, 0))  # noon UTC: the 10th at UTC+14, the 9th at UTC-12
    pid = player_id_for(TOKEN)
    assert g.checkin_month(TOKEN, tz=sent)["today"] == local_day(clock.t, kept)
    assert g.checkin(TOKEN, sent)["prize"]["day"] == local_day(clock.t, kept)
    assert g.store.get_player(pid, clock.t)["checkin_tz"] == kept and g.store.last_checkin(pid)["tz"] == kept


def test_a_date_once_taken_is_not_given_again_in_another_zone():
    g, clock = game(0, start=wall(2026, 12, 9, 9, 0, CHINA))  # 01:00 UTC on the 9th
    assert g.checkin(TOKEN, CHINA)["prize"]["day"] == "2026-12-09"
    # Los Angeles is on the 8th, London on the 9th and UTC+14 at 15:00 on the 9th: none of them is past the 9th.
    for tz in (CHECKIN_TZ_MIN, LOS_ANGELES, LONDON, CHINA, TOKYO, CHECKIN_TZ_MAX):
        assert not due(g, tz)
    # At 10:00 UTC, UTC+14 reaches the 10th, ahead of China, and may check in on it.
    clock.t = wall(2026, 12, 9, 10, 0, 0)
    assert due(g, CHECKIN_TZ_MAX) and not due(g, CHINA)
    assert g.checkin(TOKEN, CHECKIN_TZ_MAX)["prize"]["day"] == "2026-12-10"
    # Back in China the 10th is taken: the next check-in waits for China's 11th, and the zones west of China, still
    # on the 10th then, give nothing either.
    clock.t = wall(2026, 12, 10, 0, 0, CHINA)
    assert not any(due(g, tz) for tz in (CHECKIN_TZ_MIN, LOS_ANGELES, LONDON, CHINA, TOKYO, CHECKIN_TZ_MAX))
    clock.t = wall(2026, 12, 11, 0, 0, CHINA)
    assert not due(g, LOS_ANGELES) and due(g, CHINA)
    assert g.checkin(TOKEN, CHINA)["prize"]["day"] == "2026-12-11"
    # UTC+14 only brought the 10th early: by China's 11th the save has what staying in China gives.
    assert [d["day"] for d in g.checkin_month(TOKEN, tz=CHINA)["days"]] == ["2026-12-09", "2026-12-10", "2026-12-11"]


def test_west_of_china_the_switch_from_china_days_loses_no_day():
    # Checked in before time zones on China's 9th at 02:00, which was 10:00 on the 8th in Los Angeles.
    g, clock = game(0, start=wall(2026, 12, 8, 10, 0, LOS_ANGELES))
    old_checkin(g, clock.t)
    pid = player_id_for(TOKEN)
    assert g.store.last_checkin(pid) == {"day": "2026-12-09", "ts": clock.t, "tz": None}
    # The rest of the 8th in Los Angeles is that check-in's.
    clock.t = wall(2026, 12, 8, 23, 59, LOS_ANGELES)
    assert not due(g, LOS_ANGELES) and not g.status(TOKEN)["checkin"]["available"]
    # Compared by its China day the save would wait for the 10th there and lose the 9th.
    clock.t = wall(2026, 12, 9, 0, 0, LOS_ANGELES)
    assert due(g, LOS_ANGELES) and g.status(TOKEN)["checkin"] == {"available": True}
    r = g.checkin(TOKEN, LOS_ANGELES)
    assert r["prize"] == {"index": 0, "shards": 72, "day": "2026-12-09"} and r["checkin"] == {"available": False}
    # The 9th holds both check-ins; the month shows the newer.
    assert g.store._db.execute("SELECT COUNT(*) FROM checkins WHERE day = '2026-12-09'").fetchone()[0] == 2
    month = g.checkin_month(TOKEN, tz=LOS_ANGELES)
    assert month["days"] == [{"day": "2026-12-09", "prize": 0, "shards": 72}] and not month["available"]
    clock.t = wall(2026, 12, 10, 0, 0, LOS_ANGELES)
    assert g.checkin(TOKEN, LOS_ANGELES)["prize"]["day"] == "2026-12-10"


def test_east_of_china_the_switch_from_china_days_gives_no_day_twice():
    # Checked in before time zones on China's 9th at 23:30, which was 00:30 on the 10th in Tokyo.
    g, clock = game(0, start=wall(2026, 12, 10, 0, 30, TOKYO))
    old_checkin(g, clock.t)
    assert g.store.last_checkin(player_id_for(TOKEN))["day"] == "2026-12-09"
    # Compared by its China day the 10th would be open at once; in Tokyo the check-in was on the 10th.
    clock.t = wall(2026, 12, 10, 1, 0, TOKYO)
    assert not due(g, TOKYO) and not g.status(TOKEN)["checkin"]["available"]
    with pytest.raises(GameError):
        g.checkin(TOKEN, TOKYO)
    clock.t = wall(2026, 12, 11, 0, 0, TOKYO)
    assert due(g, TOKYO)
    assert g.checkin(TOKEN, TOKYO)["prize"]["day"] == "2026-12-11"


def test_in_china_the_switch_changes_nothing():
    g, clock = game(0, start=wall(2026, 12, 9, 0, 30, CHINA))
    old_checkin(g, clock.t)
    clock.t = wall(2026, 12, 9, 23, 59, CHINA)
    assert not due(g, CHINA)
    clock.t = wall(2026, 12, 10, 0, 0, CHINA)
    assert due(g, CHINA) and g.checkin(TOKEN, CHINA)["prize"]["day"] == "2026-12-10"


def test_the_status_counts_days_in_the_zone_the_save_last_sent():
    g, clock = game(0, start=wall(2026, 12, 8, 22, 0, LOS_ANGELES))
    g.checkin(TOKEN, LOS_ANGELES)
    # 23:00 on the 8th in Los Angeles is 15:00 on China's 9th, which in China days would be due.
    clock.t = wall(2026, 12, 8, 23, 0, LOS_ANGELES)
    assert g.status(TOKEN)["checkin"] == {"available": False}
    g.checkin_month(TOKEN)  # an older client sends no zone and changes nothing
    assert g.status(TOKEN)["checkin"] == {"available": False}
    # The calendar switched to China time: the status follows once the calendar asks.
    assert due(g, CHINA)
    assert g.status(TOKEN)["checkin"] == {"available": True}


def test_the_status_the_calendar_and_the_check_in_agree():
    for zone in (CHECKIN_TZ_MIN, LOS_ANGELES, LONDON, CHINA, TOKYO, CHECKIN_TZ_MAX):
        for hour in (1, 9, 17, 23):
            start = wall(2026, 12, 9, hour, 30, CHINA)
            g, clock = game(0, start=start)
            old_checkin(g, start)
            for t in range(start + 60, start + 3 * DAY, 2 * 3600):
                clock.t = t
                month = due(g, zone)
                status = g.status(TOKEN)["checkin"]["available"]
                try:
                    g.checkin(TOKEN, zone)
                    went = True
                except GameError:
                    went = False
                assert month == status == went, (zone, hour, t)


# The bound on what switching zones gains. Write d(t, z) for the date at moment t in zone z, counted in days. A
# check-in's date has to come after the last one's (checkin_due), and at t the dates open run from d(t, -720) to
# d(t, +840). From a check-in on date D, a save that switches zones has had by t at most d(t, +840) - D more check-ins,
# one that keeps zone T and checks in every day exactly d(t, T) - D: the first is ahead by at most
# d(t, +840) - d(t, T), which is at most 1 for T from UTC-10 east (two midnights are at most 24 hours apart) and 2
# west of it.
# After a check-in from before time zones at ts, the switching save starts from d(ts, z) for the zone z it picks,
# d(ts, -720) at the earliest, and one that keeps T from d(ts, T): the lead is at most
# [d(t, +840) - d(t, T)] + [d(ts, T) - d(ts, -720)]. Keeping China time, that is 1 + 1 = 2 (UTC+14 is six hours ahead
# of China, UTC-12 twenty behind), and so it is for every T from UTC-10 to UTC+12. Further out (UTC-11, UTC+13) one of
# the terms can reach 2, and the lead 3, after the switch only.
# The tests let a save pick, at each moment, the zones that open each date earliest and check in as often as
# Game.checkin lets it, and compare it with a save that keeps one zone, both from the same check-in.
CHEAT, HONEST = "checkin-player-token-0002", "checkin-player-token-0003"


def openings(t: int) -> list[int]:
    """The zones in which a date first starts at [t], west to east: the westmost zone and each zone whose midnight has
    just passed. The westmost zone of a date also puts a check-in from before time zones on its earliest date there."""
    first, last = (t + CHECKIN_TZ_MIN * 60) // DAY + 1, (t + CHECKIN_TZ_MAX * 60) // DAY
    return [CHECKIN_TZ_MIN] + [math.ceil((k * DAY - t) / 60) for k in range(first, last + 1)]


def switching(g, t: int) -> int:
    """Checks CHEAT in at [t] as often as Game.checkin lets it, each time in the westmost zone that goes through."""
    n = 0
    while any(_went(g, CHEAT, tz) for tz in openings(t)):
        n += 1
    return n


def _went(g, token, tz) -> bool:
    try:
        g.checkin(token, tz)
    except GameError:
        return False
    return True


def lead(start: int, honest_zone: int, setup, hours: int = 54, step: int = 1800) -> int:
    """How far CHEAT, switching zones, gets ahead of HONEST, keeping [honest_zone], at worst over [hours] after
    [start] (checked every [step] seconds, the first a minute after [start]); [setup] gives both the same check-in at
    [start]."""
    g, clock = game(0, start=start)
    for token in (CHEAT, HONEST):
        g.status(token)
        setup(g, token)
    most = cheat = fair = 0
    for t in range(start + 60, start + hours * 3600, step):
        clock.t = t
        cheat += switching(g, t)
        fair += _went(g, HONEST, honest_zone)
        most = max(most, cheat - fair)
    return most


def test_switching_zones_gains_at_most_two_check_ins_after_the_china_days():
    # Old check-ins at each hour of a China day; against a save that keeps China time.
    leads = [lead(start, CHINA, lambda g, token, at=start: old_checkin(g, at, token))
             for start in (wall(2026, 12, 9, hour, 30, CHINA) for hour in range(24))]
    assert max(leads) == 2
    # The two come when the old check-in was before 20:00 in China (the day before at UTC-12): one at once, in a zone
    # whose midnight has just passed, and one at 18:00 in China (midnight at UTC+14), before China's next day.
    assert [hour for hour, n in enumerate(leads) if n == 2] == list(range(20))


@pytest.mark.parametrize("zone,most", [(-660, 3), (-600, 2), (LOS_ANGELES, 2), (LONDON, 2), (TOKYO, 2), (720, 2),
                                       (780, 3)])
def test_after_the_china_days_the_bound_holds_from_utc_minus_10_to_utc_plus_12(zone, most):
    leads = [lead(start, zone, lambda g, token, at=start: old_checkin(g, at, token))
             for start in (wall(2026, 12, 9, hour, 30, CHINA) for hour in range(24))]
    assert max(leads) == most


@pytest.mark.parametrize("zone", [CHECKIN_TZ_MIN, -600, LOS_ANGELES, LONDON, CHINA, TOKYO, 780, CHECKIN_TZ_MAX])
def test_switching_zones_gains_at_most_two_check_ins_over_keeping_one(zone):
    leads = [lead(start, zone, lambda g, token: g.checkin(token, zone))
             for start in (wall(2026, 12, 9, hour, 30, zone) for hour in range(0, 24, 3))]
    # d(t, +840) - d(t, zone) at its largest: 2 west of UTC-10, 1 from there to UTC+14, 0 at UTC+14.
    assert max(leads) == math.ceil((CHECKIN_TZ_MAX - zone) / 1440) <= 2


def test_switching_right_after_an_old_check_in_gives_one_at_once():
    # Checked in before time zones at 09:30 on China's 9th (01:30 UTC). A minute later it is just past midnight at
    # UTC-01:31, where the old check-in was on the 8th: the 9th there is open. It is the lead the bound allows for.
    start = wall(2026, 12, 9, 9, 30, CHINA)
    g, clock = game(0, start=start)
    old_checkin(g, start)
    clock.t = start + 60
    assert not due(g, CHINA) and due(g, -91)
    assert g.checkin(TOKEN, -91)["prize"]["day"] == "2026-12-09"
    assert not any(due(g, tz) for tz in openings(clock.t))
