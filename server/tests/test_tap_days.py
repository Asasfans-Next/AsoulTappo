"""GET /api/taps/daily: a save's own taps per China day for the heatmap."""
from datetime import date, timedelta

from fastapi.testclient import TestClient

import app.main as main
from app.cards import DropConfig
from app.game import DAY_OFFSET, TAP_DAY_WEEKS, Game, player_id_for
from app.store import Store, day_of
from fixtures import Clock, SeqRng, tiny_manifest

TOKEN = "tap-days-player-token-0001"
OTHER = "tap-days-player-token-0002"
DAY = 86400


def game(start: float | None = None) -> Game:
    clock = Clock() if start is None else Clock(start)
    g = Game(Store(":memory:"), tiny_manifest(), DropConfig(max_taps_per_sec=10**5), SeqRng(0.0), clock)
    g.status(TOKEN)
    return g


def shifted(day: str, n: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=n)).isoformat()


def test_store_lists_only_tap_counts_of_the_save_on_the_days_asked():
    st = Store(":memory:")
    st.add_ledger("a", "2027-01-02", "tap", 5, 40)
    st.add_ledger("a", "2027-01-01", "tap", 1, 7)
    st.add_ledger("a", "2027-01-01", "tap", 1, 3)
    st.add_ledger("a", "2027-01-01", "draw", -10, 1)
    st.add_ledger("a", "2027-01-03", "tap", 0, 0)
    st.add_ledger("a", "2026-12-31", "tap", 1, 9)
    st.add_ledger("b", "2027-01-01", "tap", 1, 99)
    days = ["2027-01-01", "2027-01-02", "2027-01-03"]
    assert st.tap_days("a", days) == [{"day": "2027-01-01", "taps": 10}, {"day": "2027-01-02", "taps": 40}]
    assert st.tap_days("a", []) == []
    assert st.tap_days("c", days) == []


def test_range_starts_on_the_monday_52_weeks_before_this_weeks_and_ends_today():
    g = game()
    pid = player_id_for(TOKEN)
    today = day_of(g.now())
    end = date.fromisoformat(today)
    first = (end - timedelta(days=end.weekday() + (TAP_DAY_WEEKS - 1) * 7)).isoformat()
    assert date.fromisoformat(first).weekday() == 0
    assert (date.fromisoformat(today) - date.fromisoformat(first)).days == end.weekday() + 364
    for day, n in [(shifted(first, -1), 1), (first, 2), (shifted(today, -3), 3), (today, 4), (shifted(today, 1), 5)]:
        g.store.add_ledger(pid, day, "tap", 0, n)
    g.store.add_ledger(player_id_for(OTHER), today, "tap", 0, 6)
    out = g.tap_days(TOKEN)
    assert out == {"today": today, "days": [{"day": first, "taps": 2}, {"day": shifted(today, -3), "taps": 3},
                                            {"day": today, "taps": 4}]}


def test_today_turns_at_china_midnight():
    midnight = ((Clock()() + DAY_OFFSET) // DAY + 1) * DAY - DAY_OFFSET
    before, after = game(midnight - 1), game(midnight)
    assert after.tap_days(TOKEN)["today"] == shifted(before.tap_days(TOKEN)["today"], 1)


def test_a_monday_covers_exactly_53_weeks_less_six_days():
    g = game()
    end = date.fromisoformat(day_of(g.now()))
    g.now.t += (7 - end.weekday()) * DAY  # the next Monday
    today = day_of(g.now())
    assert date.fromisoformat(today).weekday() == 0
    pid = player_id_for(TOKEN)
    first = shifted(today, -364)
    g.store.add_ledger(pid, first, "tap", 0, 1)
    g.store.add_ledger(pid, shifted(first, -1), "tap", 0, 1)
    assert g.tap_days(TOKEN)["days"] == [{"day": first, "taps": 1}]


def test_reported_taps_show_up_as_todays_count():
    g = game()
    g.now.t += 1
    credited = g.report_activity(TOKEN, 120)["credited"]
    assert credited > 0
    assert g.tap_days(TOKEN)["days"] == [{"day": day_of(g.now()), "taps": credited}]


def test_http_needs_a_token_and_answers_days_and_today(monkeypatch):
    g = game()
    monkeypatch.setattr(main, "game", g)
    client = TestClient(main.app)
    assert client.get("/api/taps/daily").status_code == 401
    today = day_of(g.now())
    g.store.add_ledger(player_id_for(TOKEN), today, "tap", 0, 1234)
    r = client.get("/api/taps/daily", headers={"X-Player-Token": TOKEN})
    assert r.status_code == 200, r.text
    assert r.json() == {"days": [{"day": today, "taps": 1234}], "today": today}
