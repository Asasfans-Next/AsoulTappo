"""Server-authoritative tap income, resonance and item ownership."""
from __future__ import annotations

import hashlib
import json
import logging
import math
import time
from concurrent.futures import Future
from datetime import date, timedelta
from functools import cached_property
from threading import Lock
from typing import TYPE_CHECKING, Any, Callable, Iterable, Literal, Mapping

from . import banners
from . import cards as cardlogic
from . import photo_deal
from . import poster_deal
from . import scratch as scratchlogic
from .cards import DropConfig, Rng
from .guard import Batch, Guard, Verdict
from .manifest import Manifest
from .notice import version_key
from .store import DAY_OFFSET, Store, day_of, local_day
from .tracking import Tracker

if TYPE_CHECKING:
    from .tickets import Tickets

TOKEN_MIN, TOKEN_MAX = 16, 128
MAX_REPORT_TAPS = 5000
MAX_ELAPSED = 120.0
# Below this many shards a tap, the day's tap income counts as full: clients show it as such.
TAP_RATE_FULL = 0.01
MAX_FAVORITES = 8
# A tap session silent this long is pruned at startup; if it reports again it starts a new row.
SESSION_DAYS = 30
# Revealed scratch cards are kept this long; only the current day's are ever counted.
SCRATCH_DAYS = 30
# Weeks the tap heatmap (GET /api/taps/daily) covers, this week included.
TAP_DAY_WEEKS = 53
# Days of shard ledger the admin save view shows.
ADMIN_LEDGER_DAYS = 7
# Admin log entries a save's admin page shows.
ADMIN_SAVE_LOG = 20
# Hex characters of a player id prefix the admin save search accepts (ids have 16).
SAVE_PREFIX_MIN, SAVE_PREFIX_MAX = 4, 16
# emote keys every member may send besides the starter emotes: thumbup, the theme's like burst
FREE_EMOTES = frozenset({"thumbup"})
# Cheer rounds in rooms (rooms.py pays per cheering save): a save gets at most CHEER_DAILY_CAP shards from them a China
# day; only saves with CHEER_MIN_TAPS taps in all put taps into rounds.
CHEER_DAILY_CAP = 1000
CHEER_MIN_TAPS = 10000
# Check-ins count days in the time zone the client sends (minutes east of UTC), kept within the world's zones, UTC-12
# to UTC+14. Clients from before time zones send none and count China Standard Time. Every other daily figure (the
# ledger, income caps, photocard boxes) keeps China days.
CHECKIN_TZ_MIN, CHECKIN_TZ_MAX = -720, 840
CHINA_TZ = DAY_OFFSET // 60
# Cards a player may pin to the profile room members open.
#: Showcase cards on a profile. A client from before 1.2.5 lays out three: a profile is cut to what its asker shows.
MAX_SHOWCASE = 5
OLD_SHOWCASE = 3
SHOWCASE_SINCE = (1, 2, 5)
# The nickname a save shows on the boards, as long as room nicknames.
MAX_BOARD_NICK = 24
# `nick` and `board` (false keeps the save off the boards) are only sent, never applied back by clients.
LOADOUT_KEYS = ("character", "favorites", "plate", "showcase", "nick", "board")
# Rows of the collection board, and how long a worked-out board is served before it is worked out again.
BOARD_SIZE = 100
#: Drops on one page of a save's own history (drop_history()).
HISTORY_PAGE = 50
BOARD_SECONDS = 300
# How long a photocard holder count is served before it is worked out again.
PHOTO_HOLDERS_SECONDS = 300
BOARD_DEFAULT_NICK = "匿名小面包"
# Park news (park.py) that status carries to every running pet: the newest PARK_NEWS_LIMIT of the last PARK_NEWS_SECONDS.
PARK_NEWS_SECONDS = 900
PARK_NEWS_LIMIT = 5
# Collection score: points for each item a save holds, about the draws it takes on average to find one (1 point is
# about 1 draw). Big hidden cards: 0.1% with a 400-draw pity, about 330 draws. Skins: 0.2% with a 200-draw pity,
# about 165. Epic cards (small hidden cards and epic normal cards share one 4.5% tier): about 22. Common cards: about
# 2. Emotes count about half their craft price (480, 960 and 1600 shards), so the 475 of them do not outweigh the
# cards; scratch emotes count as rare ones. Starter emotes count nothing. Limited cards and holo versions (镭射款) count
# as epic ones; a holo version counts besides its card, but not as a card on the board by cards. A whole poster of the
# poster puzzles counts the pulls it takes on average (poster_deal.board_points), about 490 for 252 pieces.
BOARD_POINTS = {"big": 300, "skin": 150, "epic": 20, "limited": 20, "holo": 20, "card": 2,
                "emoteRare": 3, "emoteScratch": 3, "emoteUncommon": 2, "emote": 1}


def board_id(pid: str) -> str:
    """What the boards call a save: stable, and not its player id."""
    return hashlib.sha256(f"{pid}:board".encode()).hexdigest()[:12]


def board_kind(item: dict[str, Any], manifest: Manifest) -> str:
    """The BOARD_POINTS key of a collectible item (an entry of Manifest.items)."""
    if item["kind"] == "char":
        return "skin"
    if item["kind"] == "holo":
        return "holo"
    if item["kind"] == "card":
        card = manifest.cards[item["id"][5:]]
        if card.get("tier") == "big":
            return "big"
        return card["rarity"] if card.get("rarity") in ("epic", "limited") else "card"
    if item["source"]:
        return "emoteScratch"
    return {"uncommon": "emoteUncommon", "rare": "emoteRare"}.get(item["rarity"], "emote")


def board_points(manifest: Manifest) -> dict[str, int]:
    """item id -> collection-score points, for every item that counts: a whole poster only while the economy lists
    it, which its points are worked out from."""
    out = {iid: BOARD_POINTS[board_kind(item, manifest)]
           for iid, item in manifest.items.items() if iid not in manifest.starter}
    for pid, cfg in manifest.poster_shelf.items():
        poster = manifest.posters.get(pid)
        if poster is None:
            # Manifest.load refuses it; a manifest made in code may still have one.
            continue
        out[poster.item] = poster_deal.board_points(poster.pieces, cfg["sure"], cfg["pity"])
    return out


def _board_counts() -> dict[str, Any]:
    """A save's board counts before any item: [last] is when the last scoring item came, [last_card] the last card."""
    return {"cards": 0, "big": 0, "skins": 0, "score": 0, "last": 0.0, "last_card": 0.0}


def _loadout_json(raw: str) -> dict[str, Any]:
    try:
        out = json.loads(raw) if raw else {}
    except ValueError:
        return {}
    return out if isinstance(out, dict) else {}


def _showcase_without_photos(cards: Iterable[str]) -> list[str]:
    return [card for card in cards if not (isinstance(card, str) and card.startswith(photo_deal.PREFIXES))]


def _showcase_head(loadout: dict[str, Any], shown: int) -> set[str]:
    cards = _showcase_without_photos(loadout.get("showcase") or [])
    return {card for card in cards[:loadout.get("showcaseHead", shown)] if isinstance(card, str)}


log = logging.getLogger(__name__)


class GameError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code
        self.message = message or code


def showcase_size(version: str | None) -> int:
    key = version_key(version)
    return OLD_SHOWCASE if key is not None and key[:3] < SHOWCASE_SINCE else MAX_SHOWCASE


def _nearest_rank(values: list[int], pct: int) -> int:
    """The [pct]th percentile of sorted [values] by nearest rank; 0 when empty."""
    if not values:
        return 0
    return values[max(1, math.ceil(pct / 100 * len(values))) - 1]


class PlayerId(str):
    """A player ID already resolved from a guest token or a linked main-site account."""


def player_id_for(token: str) -> str:
    if isinstance(token, PlayerId):
        return token
    if not (TOKEN_MIN <= len(token) <= TOKEN_MAX):
        raise GameError("bad_token", f"token must be {TOKEN_MIN}-{TOKEN_MAX} chars")
    return hashlib.sha256(token.encode()).hexdigest()[:16]


def checkin_zone(tz: int | None) -> int:
    """The time zone a check-in request counts days in: [tz] kept within the world's zones, China Standard Time for
    clients that send none."""
    return CHINA_TZ if tz is None else max(CHECKIN_TZ_MIN, min(CHECKIN_TZ_MAX, tz))


def checkin_due(last: dict[str, Any] | None, today: str, tz: int) -> bool:
    """Whether a save whose latest check-in is [last] (Store.last_checkin) may check in on [today], a date in zone [tz].

    The new day has to come after the last check-in's day, whatever zone either was taken in, so switching zones never
    gives a date twice; a zone further east only reaches each date sooner. From the same check-in, a save that switches
    has had at most two check-ins more at any moment than one that keeps a zone and checks in every day (the bound is
    worked out and checked in tests/test_checkin.py).

    A check-in from before time zones (tz None) holds a China day, while the save now counts dates in [tz]. It is taken
    at the date it fell on in [tz]:
    - west of China, a check-in after China's midnight falls on the date before its China day (Los Angeles at 10:00 on
      the 1st is China's 2nd). Compared by its China day, the save could not check in again until the 3rd there and
      would lose the 2nd; by its date there, the 2nd is open. That check-in then shares its date with the old one
      (the key of the checkins table allows it, and the month shows the newer);
    - east of China, a check-in in the hours between local and China midnight falls on the date after its China day
      (Tokyo at 00:30 on the 2nd is China's 1st). Compared by its China day, the save could check in again at once."""
    if last is None:
        return True
    return today > (local_day(last["ts"], tz) if last["tz"] is None else last["day"])


def _guard_notes(stored: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """A session's stored guard notes: those of everything it sent, and those of what its rooms were shown. Rows
    written before the second stream hold the first one's notes alone."""
    try:
        notes = json.loads(stored) if stored else {}
    except ValueError:
        notes = {}
    if not isinstance(notes, dict):
        return {}, {}
    if notes.get("v") == 2 and isinstance(notes.get("all"), dict) and isinstance(notes.get("shown"), dict):
        return notes["all"], notes["shown"]
    return notes, {}


class Game:
    def __init__(self, store: Store, manifest: Manifest, cfg: DropConfig | None = None,
                 rng: Rng | None = None, now: Callable[[], float] = time.time, guard: Guard | None = None) -> None:
        self.store = store
        self.manifest = manifest
        self.cfg = cfg or DropConfig()
        self.guard = guard or Guard()
        # Until when each save's input counts as automatic, as of its last report to this process (see auto_input).
        self._auto: dict[str, float] = {}
        self._auto_lock = Lock()
        self.rng = rng or cardlogic.default_rng()
        self.now = now
        self.collectible_ids = frozenset(manifest.items) - manifest.starter
        self.board_points = board_points(manifest)
        self._board: dict[bool, dict[str, Any]] | None = None
        self._board_lock = Lock()
        self._board_pending: dict[bool, Future[dict[str, Any]]] = {}
        # The 排行 page's other boards; ranks.py imports this module, so it is imported here.
        from .ranks import Ranks
        self.ranks = Ranks(self)
        self._photo_holders: tuple[float, dict[str, Any]] | None = None
        self._photo_holders_lock = Lock()
        self._photo_holders_pending: Future[dict[str, Any]] | None = None
        # Counts, room samples and clients for the admin pages.
        self.tracker = Tracker(store, lambda: self.now())

    # ---------------------------------------------------------------- activity
    # AUTOMATED INPUT: tap reports pay shards and are judged for automated input. Automating them, or shaping them to
    # slip past the guard, is forbidden on the official server; see app/guard.py and AGENTS.md.
    def report_activity(self, token: str, taps: int, session: str | None = None,
                        sequence: int = 0, cooldown: int = 0, injected: int | None = None,
                        headers: Mapping[str, str] | None = None) -> dict[str, Any]:
        pid = player_id_for(token)
        taps = max(0, min(int(taps), MAX_REPORT_TAPS))
        cfg = self.cfg
        with self.store.transaction() as st:
            now = self.now()
            p = st.get_player(pid, now)
            today = day_of(now)
            verdict = Verdict()
            if session is not None:
                last = st.activity_session(pid, session)
                if sequence <= last["sequence"]:
                    return {**self.status(token), "credited": 0}
                # Measured on what the session sent, before the budget clips it, so any rate above it still shows.
                fast_since = 0.0
                if 0 < last["last_at"] < now and taps / (now - last["last_at"]) >= cfg.fast_taps_per_sec:
                    fast_since = last["fast_since"] or last["last_at"]
                if fast_since and now - fast_since >= cfg.fast_streak_sec:
                    st.update_player(pid, tap_cooldown_until=now + cfg.tap_cooldown_sec)
                    p["tap_cooldown_until"], fast_since = now + cfg.tap_cooldown_sec, 0.0
                    st.add_tap_flags(today, pid, server=1)
                notes, verdict = self._judge(st, p, pid, today, now, last, taps, injected, headers, session, sequence)
                st.save_activity_sequence(pid, session, sequence, now, fast_since, notes)
                if verdict.void_day:
                    # Reverse earlier income before this batch can earn shards.
                    remaining = st.ledger_amount(pid, today, "tap") + st.ledger_amount(pid, today, "tap_void")
                    taken = max(0, min(remaining, p["shards"]))
                    if taken:
                        p["shards"] -= taken
                        st.update_player(pid, shards=p["shards"])
                        st.add_ledger(pid, today, "tap_void", -taken)
            # A cooldown the client's guard started: it only costs the player, so it is taken as sent.
            if cooldown and now + min(cooldown, cfg.tap_cooldown_sec) > p["tap_cooldown_until"]:
                # The client names the seconds left on every report of its cooldown; only a new one is counted.
                started = p["tap_cooldown_until"] <= now
                p["tap_cooldown_until"] = now + min(cooldown, cfg.tap_cooldown_sec)
                st.update_player(pid, tap_cooldown_until=p["tap_cooldown_until"])
                if started:
                    st.add_tap_flags(today, pid, client=1)
            if now < p["tap_cooldown_until"] or verdict.withhold or st.has_tap_hold(pid):
                st.add_tap_flags(today, pid, dropped=taps)
                return {**self.status(token), "credited": 0}
            previous = p["last_activity"] or p["created"]
            elapsed = min(max(now - previous, 0.0), MAX_ELAPSED)
            budget = min(st.activity_budget(pid) + cfg.max_taps_per_sec * elapsed,
                         cfg.max_taps_per_sec * MAX_ELAPSED)
            credited = min(taps, math.floor(budget))
            st.add_tap_flags(today, pid, dropped=taps - credited)

            bucket = int(now // 60)
            minute_taps, counted = p["minute_taps"], p["minute_counted"]
            last_minute_taps = p["last_minute_taps"]
            if bucket != p["minute_bucket"]:
                last_minute_taps = minute_taps if bucket == p["minute_bucket"] + 1 else 0
                minute_taps, counted = 0, 0
            # Only the first tapsPerMinute taps of a minute pay shards.
            per_minute = self.manifest.income["tapsPerMinute"]
            paid_taps = min(minute_taps + credited, per_minute) - min(minute_taps, per_minute)
            minute_taps += credited
            active_minutes = p["active_minutes"]
            if not counted and minute_taps >= cfg.min_taps_active_minute:
                counted = 1
                active_minutes += 1

            day_taps = p["day_taps"] if p["tap_day"] == today else 0
            day_taps_total = p["day_taps_total"] if p["tap_day"] == today else 0
            earned = p["shard_remainder"] + self._tap_shards(day_taps + paid_taps) - self._tap_shards(day_taps)
            # Absorb floating-point noise at whole-shard boundaries.
            whole = int(earned + 1e-9)
            st.update_player(
                pid, taps_total=p["taps_total"] + credited, active_minutes=active_minutes,
                last_activity=max(now, previous), last_minute_taps=last_minute_taps,
                minute_bucket=bucket, minute_taps=minute_taps, minute_counted=counted,
                shards=p["shards"] + whole, shard_remainder=max(0.0, earned - whole),
                tap_day=today, day_taps=day_taps + paid_taps, day_taps_total=day_taps_total + credited)
            if whole or credited:
                st.add_ledger(pid, today, "tap", whole, credited)
            st.save_activity_budget(pid, budget - credited)
            if credited:
                st.mark_active(pid, today)
        out = self.status(token)
        out["credited"] = credited
        # Taps for the room's cheer round (popped by the server before answering): those that paid shards, less the
        # presses other software sent, and none while the save's input counts as automatic: the bar is the room's
        # count, and a room counts hands only. Income is not touched by either.
        cheer = paid_taps
        if injected:
            cheer = min(cheer, max(0, taps - min(int(injected), taps)))
        if self.auto_input(pid):
            cheer = 0
        out["cheerTaps"] = cheer if p["taps_total"] + credited >= CHEER_MIN_TAPS else 0
        return out

    def _judge(self, st: Store, p: dict[str, Any], pid: str, today: str, now: float, last: dict[str, Any],
               taps: int, injected: int | None, headers: Mapping[str, str] | None = None,
               session: str = "", sequence: int = 0) -> tuple[str, Verdict]:
        """Hands one batch of a session to the guard (app/guard.py) and keeps what it found: how long the save's
        input counts as automatic, and the day's flags. Judged on what the session sent, so a cooldown hides nothing.

        A client that tells which presses other software sent keeps those out of its rooms itself, so the rooms are
        shown the rest: that rest is judged as a stream of its own (the same batches without the injected presses,
        with notes of its own), and rooms hide the save while it counts as automatic. From a client that cannot tell,
        the rooms get everything, and the one judgement stands for both.
        Returns the session's notes for its next batch and the daily verdict."""
        notes, shown_notes = _guard_notes(last["guard"])
        if injected is not None:
            injected = max(0, min(int(injected), taps))
        elapsed = now - last["last_at"] if 0 < last["last_at"] < now else 0.0
        strikes_today = p["auto_strikes"] if p["auto_strike_day"] == today else 0
        daily_rule = self.guard.daily_cooldown
        stored_day = st.guard_day(pid, today) if daily_rule else "{}"
        verdict = Verdict()
        try:
            batch = Batch(taps, injected, elapsed, now, dict(headers or {}), strikes_today,
                          now < p["tap_cooldown_until"], str(pid), session, sequence)
            span = self.guard.judge(batch, notes)
            if daily_rule:
                daily_notes = json.loads(stored_day)
                answer = daily_rule(batch, span > 0, daily_notes)
                verdict = answer if isinstance(answer, Verdict) else Verdict(cooldown=answer)
                cool = max(0.0, float(verdict.cooldown))
                next_day = json.dumps(daily_notes, separators=(",", ":"))
            else:
                cool = self.guard.cooldown(batch, notes)
            shown = span
            kept = json.dumps({"v": 2, "all": notes, "shown": shown_notes}, separators=(",", ":"))
        except Exception:  # a broken rule must not cost anyone their taps
            log.exception("the guard failed on a batch")
            span, cool, shown, kept = 0.0, 0.0, 0.0, last["guard"]
            verdict = Verdict()
        else:
            if daily_rule and next_day != stored_day:
                st.save_guard_day(pid, today, next_day)
            if injected is not None:
                try:
                    shown = self.guard.judge(Batch(taps - injected, 0, elapsed, now), shown_notes)
                    kept = json.dumps({"v": 2, "all": notes, "shown": shown_notes}, separators=(",", ":"))
                except Exception:  # the first judgement stands; the rooms go on showing the save
                    log.exception("the guard failed on what a batch showed its rooms")
                    shown = 0.0
        if injected:
            st.add_tap_flags(today, pid, injected=injected)
        if span > 0:
            if p["auto_until"] <= now:
                st.add_tap_flags(today, pid, auto=1)
            if now + span > p["auto_until"]:
                p["auto_until"] = now + span
                st.update_player(pid, auto_until=p["auto_until"])
        if cool > 0:
            # The guard's cooldown: the batch that drew it earns nothing either (report_activity checks next).
            strikes = strikes_today + 1
            p["auto_strike_day"], p["auto_strikes"] = today, strikes
            fields: dict[str, Any] = {"auto_strike_day": today, "auto_strikes": strikes}
            if now + cool > p["tap_cooldown_until"]:
                p["tap_cooldown_until"] = now + cool
                fields["tap_cooldown_until"] = p["tap_cooldown_until"]
            st.update_player(pid, **fields)
            st.add_tap_flags(today, pid, server=1)
        if injected is None or shown > 0:
            with self._auto_lock:
                if injected is None:
                    # The whole stream of this client is what its rooms get.
                    if p["auto_until"] > now:
                        self._auto[pid] = p["auto_until"]
                    else:
                        self._auto.pop(pid, None)
                else:
                    self._auto[pid] = max(self._auto.get(pid, 0.0), now + shown)
        return kept, verdict

    def auto_input(self, pid: str | None) -> bool:
        """Whether what the save's client sends its rooms counts as automatic now (see _judge), as of its last
        report to this process: rooms ask this for every tap and motion, so it never reads the database."""
        if not pid:
            return False
        now = self.now()
        with self._auto_lock:
            until = self._auto.get(pid)
            if until is not None and until > now:
                return True
            self._auto.pop(pid, None)
            return False

    def cheer_reward(self, pids: list[str], each: int) -> dict[str, int]:
        """Pays a finished cheer round: [each] shards to each save, less what would pass CHEER_DAILY_CAP today.
        Returns what each save got (0 once its cap is reached)."""
        out: dict[str, int] = {}
        with self.store.transaction() as st:
            now = self.now()
            day = day_of(now)
            for pid in dict.fromkeys(pids):
                if not st.has_player(pid):
                    continue
                got = max(0, min(each, CHEER_DAILY_CAP - st.ledger_amount(pid, day, "cheer")))
                out[pid] = got
                if got:
                    st.update_player(pid, shards=st.get_player(pid, now)["shards"] + got)
                    st.add_ledger(pid, day, "cheer", got)
        return out

    # ------------------------------------------------------------------ income
    def presence(self, token: str, session: str, tickets: Tickets | None = None,
                 ticket_notifications: bool = False) -> dict[str, Any]:
        """Marks a running client online for today's statistics. Being online pays nothing; taps do.
        [session] is accepted from clients but no longer recorded."""
        pid = player_id_for(token)
        threshold = tickets.required_seconds if tickets else 0
        while True:
            window = tickets.attendance_window(int(self.now())) if tickets and threshold else None
            with self.store.transaction() as st:
                now = self.now()
                # Resolve a new calendar window outside the write lock if time or the calendar moved.
                if window is not None and not window.covers(int(now)):
                    continue
                st.get_player(pid, now)
                st.mark_active(pid, day_of(now))
                if window is not None:
                    tickets.count_presence(st, pid, int(now), window, threshold)
            break
        out = self.status(token)
        if ticket_notifications and threshold and (pending := tickets.pending(pid)):
            out["ticketNew"] = pending
        return out

    def _tap_exponent(self, taps: float) -> tuple[float, float]:
        """The curve's exponent at [taps] and its slope per tap: a·m + b·m² + c·m³ with m in thousands of taps."""
        a, b, c = self.manifest.income["curve"]
        m = taps / 1000
        return a * m + b * m * m + c * m ** 3, (a + 2 * b * m + 3 * c * m * m) / 1000

    def _tap_shards(self, taps: float) -> float:
        """Shards one China day's paid taps earn in all: dailyCap × (1 − e^−x), which nears the cap and never
        passes it."""
        return -self.manifest.income["dailyCap"] * math.expm1(-self._tap_exponent(taps)[0])

    def _tap_rate(self, taps: float) -> float:
        """What the next paid tap earns after [taps]; 0 below TAP_RATE_FULL, where the day counts as full."""
        x, slope = self._tap_exponent(taps)
        rate = self.manifest.income["dailyCap"] * math.exp(-x) * slope
        return rate if rate >= TAP_RATE_FULL else 0.0

    @cached_property
    def tap_full_shards(self) -> int:
        """Tap shards of a day whose next tap pays under TAP_RATE_FULL (the admin pages' "at the cap")."""
        lo, hi = 0.0, 1_000_000.0
        while hi - lo > 1:
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if self._tap_rate(mid) > 0 else (lo, mid)
        return int(self._tap_shards(hi))

    def _income(self, p, day: str) -> dict[str, Any]:
        inc = self.manifest.income
        taps = p["day_taps"] if p["tap_day"] == day else 0
        today = self._tap_shards(taps)
        per_tap = self._tap_rate(taps)
        return {"day": day, "today": int(today + 1e-9), "cap": inc["dailyCap"], "taps": taps, "perTap": round(per_tap, 3),
                # Shown by 1.0 clients, which predate the tap curve: no multiplier, and what a minute of
                # typing at 60 taps pays from here.
                "multiplier": 1, "perMinute": round(per_tap * 60, 1)}

    def resonate(self, token: str, count: int = 1, version: str | None = None,
                 banner_id: str | None = None) -> dict[str, Any]:
        """The server sets the active pool. Client compatibility only gates access to a whole banner.

        A drawn card with a holo version is that version at holoChance
        percent: the save gets the holo version and the card. A first holo version pays no shards even when the card
        is a repeat (and the card's count stays). A repeat holo version uses its configured refund when present.
        Such a card whose holo version the save lacks keeps its tier in the roll. It is drawn no more often for it:
        once a tier's items are all owned, its draws are spread evenly over them.

        With [banner_id] the draws are from that limited pool (app/banners.py): the standing pool at the banner's
        odds, with its featured items found in their own tier or in one of their own; a drop names one with
        `featured`."""
        pid = player_id_for(token)
        cfg = self.manifest.resonance
        holo_chance = cfg.get("holoChance") or 0
        holos = self.manifest.holos if holo_chance > 0 else {}
        drops = []
        with self.store.transaction() as st:
            now = self.now()
            banner = self.manifest.banner(banner_id, version, now) if banner_id else None
            if banner_id and banner is None:
                raise GameError("no_banner", "这个卡池已经结束了")
            if banner:
                rates = banner.tier_rates(cfg["rates"])
                pool = self.manifest.resonance_pool_for(None, now, tiers=rates)
            else:
                rates = cfg["rates"]
                pool = self.manifest.resonance_pool_for(None, now)
            p = st.get_player(pid, now)
            if p["shards"] < cfg["cost"]:
                raise GameError("no_shards", "碎片不足")
            n = min(max(1, count), 100, p["shards"] // cfg["cost"])
            pity = {"legendary": p["draw_pity"], "skin": p["skin_pity"]}
            owned = st.owned(pid)
            refund = 0
            increments: dict[str, int] = {}
            missing = {r: [item for item in items if item["id"] not in owned] for r, items in pool.items()}
            common = {kind: [item for item in pool["common"] if item["kind"] == kind]
                      for kind in cfg["commonKindWeights"]}
            common_missing = {kind: [item for item in items if item["id"] not in owned]
                              for kind, items in common.items()}
            # Cards whose holo version (one this client can show) the save lacks: they keep their tier in the roll.
            lacking = {card for card, holo in holos.items() if holo not in owned}
            shine = {r: [item for item in items if item["id"] in lacking] for r, items in pool.items()}
            # A tier with nothing left to find (holo versions included) drops out and its odds go to common, unless it
            # keeps rolling repeats.
            repeating = {r for r in cfg.get("repeatTiers", ()) if pool.get(r)}
            featured = [self.manifest.items[i] for i in banner.items if i not in owned] if banner else []
            mine = st.banner_draws(pid).get(banner.id, {"pity": 0, "drawn": 0, "guaranteed": []}) if banner else None
            # Shared tiers whose last draw here gave a standing item: their next draw gives a featured one.
            sure = set(mine["guaranteed"]) if mine else set()
            for _ in range(n):
                available = {r for r in missing if missing[r] or shine[r]} | repeating
                if banner and banner.share:
                    # A tier with a featured item left to find stays, whatever is left of its standing items.
                    available |= {item["rarity"] for item in featured}
                x = self.rng.random()
                # The legendary pity goes first, as in the standing pool; the banner's own comes on the next draw.
                up = (bool(featured) and not ("legendary" in available and pity["legendary"] + 1 >= cfg["pity"]["legendary"])
                      and cardlogic.roll_featured(banner.rate, mine["pity"], banner.pity, x))
                if up:
                    item = featured.pop(min(int(self.rng.random() * len(featured)), len(featured) - 1))
                    rarity = item["rarity"]
                    candidates = [item]
                else:
                    rarity = cardlogic.roll_tier(rates, available, pity, cfg["pity"], self.rng, x)
                    candidates = missing[rarity] or pool[rarity]
                    shared = [item for item in featured if item["rarity"] == rarity] if banner and banner.share else []
                    # The tier's standing items are all found (holo versions included) and it rolls no repeats: the
                    # featured ones are what kept it in the roll.
                    only = not missing[rarity] and not shine[rarity] and rarity not in repeating
                    if shared and (only or rarity in sure or self.rng.random() * 100 < banner.share):
                        up = True
                        item = shared[min(int(self.rng.random() * len(shared)), len(shared) - 1)]
                        featured.remove(item)
                        candidates = [item]
                    elif shared:
                        sure.add(rarity)
                if up:
                    sure.discard(rarity)
                if mine is not None:
                    mine["drawn"] += 1
                    # A whole set keeps no count: there is nothing left for it to promise.
                    mine["pity"] = 0 if up or not featured else mine["pity"] + 1
                if up:
                    pass
                elif rarity == "common":
                    item = cardlogic.pick_common_group(
                        [(weight, common_missing[kind] or common[kind])
                         for kind, weight in cfg["commonKindWeights"].items() if common[kind]], self.rng)
                else:
                    item = candidates[min(int(self.rng.random() * len(candidates)), len(candidates) - 1)]
                iid = item["id"]
                fresh = iid not in owned
                holo = holos.get(iid)
                if holo is not None and self.rng.random() * 100 >= holo_chance:
                    holo = None
                holo_fresh = holo is not None and holo not in owned
                gained = 0 if fresh or holo_fresh else self.duplicate_shards(iid, holo is not None)
                refund += gained
                # A repeat that turns into shards is not kept, nor is the card a first holo version came with.
                if fresh or not (gained or holo_fresh):
                    owned[iid] = owned.get(iid, 0) + 1
                    increments[iid] = increments.get(iid, 0) + 1
                if holo_fresh:
                    owned[holo] = 1
                    increments[holo] = 1
                if fresh and not up:
                    missing[rarity].remove(item)
                    if rarity == "common":
                        common_missing[item["kind"]].remove(item)
                if holo_fresh and not up:
                    shine[rarity].remove(item)
                for r in pity:
                    pity[r] = 0 if rarity == r else pity[r] + 1
                drop = {"item": iid, "rarity": rarity, "new": fresh, "count": owned[iid], "shards": gained}
                if up:
                    drop["featured"] = True
                if item["kind"] == "card":
                    drop["tier"] = self.manifest.cards[iid[5:]]["tier"]
                if holo is not None:
                    # `new` is the holo version's; `cardNew` says whether the card came first too.
                    drop.update(holo=True, new=holo_fresh, cardNew=fresh)
                drops.append(drop)
            st.add_items(pid, increments, now)
            # The log keeps what came: a holo draw as its holo version.
            st.log_drops(pid, [{**d, "item": holos[d["item"]]} if d.get("holo") else d for d in drops], now,
                         banner.id if banner else "")
            st.update_player(pid, shards=p["shards"] - n * cfg["cost"] + refund,
                             draw_pity=pity["legendary"], skin_pity=pity["skin"], drawn_total=p["drawn_total"] + n)
            day = day_of(now)
            st.add_ledger(pid, day, "draw", -n * cfg["cost"], n)
            if banner:
                # A tier whose featured items are all found has nothing left to promise.
                left = {item["rarity"] for item in featured}
                st.save_banner_draws(pid, banner.id, mine["pity"], mine["drawn"], sure & left)
            if refund:
                st.add_ledger(pid, day, "duplicate", refund, sum(1 for d in drops if d["shards"] > 0))
        return {**self.status(token), "drops": drops}

    # ------------------------------------------------------------------- craft
    def duplicate_shards(self, item_id: str, holo: bool = False) -> int:
        """Shards a repeat turns into, with optional refunds for holo and dance cards."""
        refunds = self.manifest.resonance["duplicateRefund"]
        if holo and "holo" in refunds:
            return int(refunds["holo"])
        if item_id.startswith("emote:"):
            return int(refunds.get("emote", 0))
        card = self.manifest.cards.get(item_id[5:]) if item_id.startswith("card:") else None
        if not card:
            return 0
        if not holo and card["rarity"] == "epic" and card["tier"] == "normal" and "dance" in refunds:
            return int(refunds["dance"])
        return int(refunds.get(card["tier"], 0))

    def fill_banner_guarantees(self) -> int:
        """Once per database: the saves whose last draw in a shared tier of a limited pool gave a standing item before
        the guarantee was kept get it now. Returns the saves marked."""
        featured: dict[str, dict[str, frozenset[str]]] = {}
        for banner in self.manifest.banners:
            if banner.share:
                tiers: dict[str, set[str]] = {}
                for iid in banner.items:
                    tiers.setdefault(self.manifest.items[iid]["rarity"], set()).add(iid)
                featured[banner.id] = {t: frozenset(items) for t, items in tiers.items()}
        return self.store.fill_banner_guarantees("banner-guarantees-1.2.6", featured, self.now())

    def refund_duplicate_cards(self) -> tuple[int, int]:
        """Once per database: cards kept as repeats before 1.1 turn into shards. Returns (players, shards)."""
        return self.store.refund_duplicates("duplicate-cards-1.1", "card:", self.duplicate_shards, self.now())

    def prune_activity_sessions(self) -> int:
        """Forgets tap sessions silent for SESSION_DAYS (one row per client launch). Returns rows removed."""
        return self.store.prune_activity_sessions(self.now() - SESSION_DAYS * 86400)

    def craft(self, token: str, item_id: str) -> dict[str, Any]:
        """Spend shards on a chosen missing item."""
        pid = player_id_for(token)
        now = self.now()
        item = self.manifest.items.get(item_id)
        cost = self.manifest.craft_cost.get(item["rarity"] or "") if item else None
        if (item is None or item["kind"] not in ("emote", "card") or item["source"]
                or item_id in self.manifest.starter or cost is None
                or item_id in banners.held(self.manifest.banners, now)):
            raise GameError("bad_item", "unknown item")
        with self.store.transaction() as st:
            p = st.get_player(pid, now)
            if item_id in st.owned(pid):
                raise GameError("owned", "already owned")
            if p["shards"] < cost:
                raise GameError("no_shards", "not enough shards")
            st.add_item(pid, item_id, now)
            st.log_drop(pid, item_id, item["rarity"], True, now, "craft")
            st.update_player(pid, shards=p["shards"] - cost)
            st.add_ledger(pid, day_of(now), "craft", -cost)
        out = self.status(token)
        out["item"] = item_id
        return out

    # ----------------------------------------------------------------- checkin
    def checkin(self, token: str, tz: int | None = None) -> dict[str, Any]:
        """Check in once a day, counted in the time zone [tz] (checkin_zone; see checkin_due): one prize drawn by
        weight, its shards (give or take the manifest's spread) credited. A [tz] sent is kept as the save's, also when
        the day is taken."""
        pid = player_id_for(token)
        zone = checkin_zone(tz)
        prizes = self.manifest.checkin["prizes"]
        with self.store.transaction() as st:
            now = self.now()
            p = st.get_player(pid, now)
            if tz is not None:
                st.remember_checkin_tz(pid, zone)
            today = local_day(now, zone)
            due = checkin_due(st.last_checkin(pid), today, zone)
            if due:
                index = cardlogic.pick_weighted([w["weight"] for w in prizes], self.rng)
                spread = self.manifest.checkin.get("spread", 0)
                gained = round(prizes[index]["shards"] * (1 + spread * (2 * self.rng.random() - 1)))
                st.add_checkin(pid, today, index, gained, now, zone)
                st.update_player(pid, shards=p["shards"] + gained)
                st.add_ledger(pid, day_of(now), "checkin", gained)
        if not due:
            raise GameError("checked_in", "今天已经签到了")
        return {**self.status(token), "prize": {"index": index, "shards": gained, "day": today}}

    def checkin_month(self, token: str, month: str | None = None, tz: int | None = None) -> dict[str, Any]:
        """Today in the time zone [tz] (checkin_zone, kept as the save's when sent), whether it may be checked in, and
        the check-ins of [month] ("YYYY-MM", today's month when None; none later), for the calendar."""
        pid = player_id_for(token)
        zone = checkin_zone(tz)
        if tz is not None:
            self.store.remember_checkin_tz(pid, zone)
        today = local_day(self.now(), zone)
        month = month or today[:7]
        if len(month) != 7 or month[4] != "-" or not (month[:4] + month[5:]).isdigit() \
                or not 1 <= int(month[5:]) <= 12 or month > today[:7]:
            raise GameError("bad_month", "没有这个月份")
        year, mon = int(month[:4]), int(month[5:])
        end = f"{year + mon // 12:04d}-{mon % 12 + 1:02d}-01"
        days = self.store.checkins_between(pid, month + "-01", end)
        return {"today": today, "month": month, "available": checkin_due(self.store.last_checkin(pid), today, zone),
                "days": days}

    def tap_days(self, token: str) -> dict[str, Any]:
        """The save's taps per China day for the heatmap: from the Monday TAP_DAY_WEEKS - 1 weeks before this week's
        Monday through today, only the days with taps."""
        pid = player_id_for(token)
        today = day_of(self.now())
        end = date.fromisoformat(today)
        first = end - timedelta(days=end.weekday() + (TAP_DAY_WEEKS - 1) * 7)
        days = [(first + timedelta(days=i)).isoformat() for i in range((end - first).days + 1)]
        return {"days": self.store.tap_days(pid, days), "today": today}

    # ---------------------------------------------------------- update rewards
    def claim_update_rewards(self, token: str, version: str) -> dict[str, Any]:
        """Pays every open reward the save has not claimed whose version the client's [version] reaches, all at
        once. A client that names no readable version reaches none."""
        pid = player_id_for(token)
        have = version_key(version)
        with self.store.transaction() as st:
            now = self.now()
            p = st.get_player(pid, now)
            due = [r for r in st.open_update_rewards(pid)
                   if have is not None and (need := version_key(r["version"])) is not None and need <= have]
            if not due:
                raise GameError("no_reward", "没有可以领取的更新奖励")
            gained = sum(r["shards"] for r in due)
            for r in due:
                st.add_update_claim(r["id"], pid, now)
            st.update_player(pid, shards=p["shards"] + gained)
            st.add_ledger(pid, day_of(now), "update", gained, len(due))
        return {**self.status(token), "reward": {"shards": gained, "ids": [r["id"] for r in due]}}

    # ----------------------------------------------------------------- scratch
    def _scratch_cfg(self) -> dict[str, Any]:
        cfg = self.manifest.scratch
        if not cfg:
            raise GameError("no_scratch", "这个服务器没有刮刮乐")
        return cfg

    def _scratch_left(self, pid: str, day: str) -> int:
        return max(0, self.manifest.scratch["daily"] - self.store.scratch_count(pid, day))

    @staticmethod
    def _scratch_view(card: dict[str, Any] | None) -> dict[str, Any] | None:
        return {"id": card["id"], "cells": json.loads(card["cells"])} if card else None

    def scratch_state(self, token: str) -> dict[str, Any]:
        """Cards left today (China Standard Time), the count toward the emote pity, and the card still to reveal."""
        self._scratch_cfg()
        pid = player_id_for(token)
        now = self.now()
        p = self.store.get_player(pid, now)
        day = day_of(now)
        return {"day": day, "left": self._scratch_left(pid, day), "pity": p["scratch_pity"],
                "card": self._scratch_view(self.store.pending_scratch(pid))}

    def scratch_buy(self, token: str) -> dict[str, Any]:
        """Buy a card: its prize is decided now and paid by scratch_reveal. A card still to reveal is handed
        back as it is, at no charge, so a save never holds two."""
        cfg = self._scratch_cfg()
        pid = player_id_for(token)
        with self.store.transaction() as st:
            now = self.now()
            p = st.get_player(pid, now)
            card = st.pending_scratch(pid)
            if card is None:
                today = day_of(now)
                if st.scratch_count(pid, today) >= cfg["daily"]:
                    raise GameError("sold_out", "今天的刮刮乐卖完了")
                if p["shards"] < cfg["price"]:
                    raise GameError("no_shards", "碎片不足")
                # The card before was revealed (a save holds one at a time), so its emote is owned by now.
                owned = st.owned(pid)
                missing = [k for k in self.manifest.scratch_emotes if f"emote:{k}" not in owned]
                # A whole set: no emote tier and no pity, which stays where the last emote left it.
                kind, shards = scratchlogic.roll_prize(cfg, p["scratch_pity"], self.rng, complete=not missing)
                item = ""
                if kind == "emote":
                    item = "emote:" + missing[min(int(self.rng.random() * len(missing)), len(missing) - 1)]
                win = item[6:] if item else str(shards) if shards else None
                cells = scratchlogic.layout(win, [x["shards"] for x in cfg["prizes"]],
                                            self.manifest.scratch_emotes, self.rng)
                card_id = st.add_scratch(pid, today, json.dumps(cells), shards, item, now)
                pity = 0 if kind == "emote" else p["scratch_pity"] if not missing else p["scratch_pity"] + 1
                st.update_player(pid, shards=p["shards"] - cfg["price"], scratch_pity=pity)
                st.add_ledger(pid, today, "scratch_buy", -cfg["price"])
                card = st.scratch_card(pid, card_id)
        return {**self.status(token), "card": self._scratch_view(card)}

    def scratch_reveal(self, token: str, card_id: int) -> dict[str, Any]:
        """Pay a card's prize. Revealing it again answers the same prize and pays nothing; `announce` is set
        the first time when the shards are worth telling the room."""
        cfg = self._scratch_cfg()
        pid = player_id_for(token)
        with self.store.transaction() as st:
            now = self.now()
            p = st.get_player(pid, now)
            card = st.scratch_card(pid, card_id)
            if card is None:
                raise GameError("no_card", "没有这张刮刮乐")
            first = not card["revealed"]
            if first:
                st.reveal_scratch(card["id"], now)
                if card["shards"]:
                    st.update_player(pid, shards=p["shards"] + card["shards"])
                    st.add_ledger(pid, day_of(now), "scratch_prize", card["shards"])
                if card["item"]:
                    known = self.manifest.items.get(card["item"])
                    st.add_item(pid, card["item"], now)
                    st.log_drop(pid, card["item"], known["rarity"] if known else "common", True, now, "scratch")
        return {**self.status(token), "prize": {"shards": card["shards"], "item": card["item"] or None},
                "announce": first and card["shards"] >= cfg["announce"]}

    def prune_scratch_cards(self) -> int:
        """Forgets revealed scratch cards older than SCRATCH_DAYS. Returns rows removed."""
        return self.store.prune_scratch_cards(self.now() - SCRATCH_DAYS * 86400)

    # ------------------------------------------------------------ rock-paper-scissors
    def duel_cfg(self) -> dict[str, Any]:
        cfg = self.manifest.duel
        if not cfg:
            raise GameError("no_duel", "这个服务器没有猜拳")
        return cfg

    def duel_stake(self, bet: int) -> dict[str, int]:
        """The stake tier for [bet]; any other amount is refused."""
        for stake in self.duel_cfg()["stakes"]:
            if stake["bet"] == bet:
                return stake
        raise GameError("bad_message", "unknown bet")

    def _duel_ready(self, st: Store, pid: str | None, target: bool, require_account: bool) -> None:
        """Both sides need a save with enough taps and, with [require_account] (a server with main-site accounts),
        a save linked to an account: guest saves cost a script nothing to make, and a bet lost on purpose moves
        shards from one save to another. [target] tells the invited side's failures apart. Never creates a save."""
        side = "_target" if target else ""
        taps = st.player_taps(pid) if pid else None
        if taps is None or taps < self.duel_cfg()["minTaps"]:
            raise GameError(f"duel{side}_locked", "")
        if require_account and not st.account_for_player(pid):
            raise GameError(f"duel{side}_account",
                            "对方还没有登录 Asasfans 账号" if target else "登录 Asasfans 账号后才能猜拳")

    def _duel_net_ok(self, st: Store, pids: tuple[str, ...], stake: dict[str, int], day: str) -> None:
        """A win of this tier may not take either side's net win of [day] past the daily cap."""
        cap = self.duel_cfg()["dailyWinCap"]
        if any(st.duel_net(pid, day) + stake["prize"] - stake["bet"] > cap for pid in pids):
            raise GameError("duel_cap", "")

    def duel_check(self, a: str | None, b: str | None, bet: int, require_account: bool = False) -> dict[str, int]:
        """Whether save [a] may invite save [b] at [bet]; returns the stake. The bets are taken by duel_start."""
        stake = self.duel_stake(bet)
        with self.store.transaction() as st:
            self._duel_ready(st, a, False, require_account)
            self._duel_ready(st, b, True, require_account)
            if st.get_player(a, self.now())["shards"] < bet:
                raise GameError("no_shards", "")
            self._duel_net_ok(st, (a, b), stake, day_of(self.now()))
        return stake

    def duel_start(self, a: str, b: str, bet: int, require_account: bool = False) -> int:
        """Takes both bets in one transaction and records the duel; returns its id. When either side is short of
        shards nothing is taken (no_shards)."""
        stake = self.duel_stake(bet)
        with self.store.transaction() as st:
            now = self.now()
            self._duel_ready(st, a, False, require_account)
            self._duel_ready(st, b, True, require_account)
            day = day_of(now)
            self._duel_net_ok(st, (a, b), stake, day)
            pa, pb = st.get_player(a, now), st.get_player(b, now)
            if pa["shards"] < bet or pb["shards"] < bet:
                raise GameError("no_shards", "")
            st.update_player(a, shards=pa["shards"] - bet)
            st.update_player(b, shards=pb["shards"] - bet)
            st.add_ledger(a, day, "duel_bet", -bet)
            st.add_ledger(b, day, "duel_bet", -bet)
            return st.add_duel(a, b, bet, stake["prize"], day, now)

    def duel_settle(self, duel_id: int, winner: str | None) -> bool:
        """Pays the duel's prize to [winner], or returns both bets when there is none. Only the first call for a
        duel pays; later ones return False."""
        with self.store.transaction() as st:
            now = self.now()
            d = st.duel(duel_id)
            if d is None or (winner is not None and winner not in (d["a"], d["b"])):
                return False
            if not st.close_duel(duel_id, "won" if winner else "refunded", winner or "", now):
                return False
            day = day_of(now)
            for pid, gain in ([(winner, d["prize"])] if winner else [(d["a"], d["bet"]), (d["b"], d["bet"])]):
                st.update_player(pid, shards=st.get_player(pid, now)["shards"] + gain)
                st.add_ledger(pid, day, "duel_prize" if winner else "duel_refund", gain)
        return True

    def refund_open_duels(self) -> int:
        """At startup: duels left open by the last run cannot go on (rooms live in memory), so both bets go back.
        Returns the duels refunded."""
        return sum(self.duel_settle(d["id"], None) for d in self.store.open_duels())

    def duel_net(self, pid: str) -> int:
        """The save's net win today (China Standard Time): prizes minus bets of today's settled duels."""
        return self.store.duel_net(pid, day_of(self.now()))

    # ------------------------------------------------------------------ status
    def status(self, token: str, *, include_park: bool = True) -> dict[str, Any]:
        # Read one consistent snapshot without queueing again for each of the status queries.
        with self.store.lock:
            return self._status(player_id_for(token), include_park)

    def _status(self, pid: str, include_park: bool) -> dict[str, Any]:
        now = self.now()
        day = day_of(now)
        p = self.store.get_player(pid, now)
        gifted = self.park_gift(p, day)
        if gifted:
            p = {**p, "coins": p["coins"] + gifted, "gift_day": day}
        owned_count = self.store.count_items(pid, self.collectible_ids)
        out = {
            "player": pid,
            "shards": p["shards"],
            "income": self._income(p, day),
            "dailyTaps": {"day": day, "count": p["day_taps_total"] if p["tap_day"] == day else 0},
            "resonance": {"pity": {"legendary": p["draw_pity"], "skin": p["skin_pity"]},
                          "hardPity": self.manifest.resonance["pity"], "total": p["drawn_total"]},
            "totals": {"taps": p["taps_total"], "activeMinutes": p["active_minutes"],
                       "owned": owned_count,
                       "items": len(self.manifest.items) - len(self.manifest.starter)},
            # In the zone the save's client last sent with a check-in request (players.checkin_tz).
            "checkin": {"available": checkin_due(self.store.last_checkin(pid), local_day(now, p["checkin_tz"]),
                                                 p["checkin_tz"])},
            "tapCooldown": max(0, math.ceil(p["tap_cooldown_until"] - now)),
            "autoInput": max(0, math.ceil(p["auto_until"] - now)),
            "autoStrikes": p["auto_strikes"] if p["auto_strike_day"] == day else 0,
        }
        if self.manifest.banners:
            # The save's count in each limited pool that runs or is about to: draws there, and since its last featured item.
            # `guaranteed`, when any: the tiers whose next draw there gives a featured item.
            mine = self.store.banner_draws(pid)
            open_now = {b.id for b in self.manifest.banners_for(None, now)}
            out["resonance"]["banners"] = {
                bid: {"pity": v["pity"], "drawn": v["drawn"], **({"guaranteed": g} if (g := v["guaranteed"]) else {})}
                for bid, v in mine.items() if bid in open_now}
        if self.manifest.scratch:
            out["scratch"] = {"left": self._scratch_left(pid, day), "pity": p["scratch_pity"]}
        if self.manifest.duel:
            out["duel"] = {"net": self.store.duel_net(pid, day)}
        if self.manifest.ddz:
            out["ddz"] = {"net": self.store.ddz_net(pid, day)}
        if include_park and self.manifest.park:
            out["park"] = {"coins": p["coins"], "news": self.park_news(now)}
            if gifted:
                out["park"]["gifted"] = gifted
        out["cheer"] = {"day": day, "got": self.store.ledger_amount(pid, day, "cheer"), "cap": CHEER_DAILY_CAP,
                        "minTaps": CHEER_MIN_TAPS}
        # Every open reward this save has not claimed; the client offers those its own version reaches.
        out["updateRewards"] = self.store.open_update_rewards(pid)
        return out

    def park_gift(self, p: dict[str, Any], day: str) -> int:
        """Gives the save [p] the park's free coins of [day] (coin.gift) once it has coin.minTaps taps; returns the
        coins given, 0 when none. Status calls it on every request, so it reads [p] first and writes only to give.
        Safe inside or outside a transaction."""
        coin = (self.manifest.park or {}).get("coin")
        if not coin or p["taps_total"] < coin["minTaps"] or p["gift_day"] >= day:
            return 0
        return coin["gift"] if self.store.grant_park_gift(p["id"], day, coin["gift"], coin["minTaps"]) else 0

    def park_news(self, now: float) -> list[dict[str, Any]]:
        """Recent park wins every running pet is told of: {id, ts, kind, nick, ...detail}."""
        out = []
        for row in self.store.park_news_since(now - PARK_NEWS_SECONDS, PARK_NEWS_LIMIT):
            detail = _loadout_json(row["detail"])
            out.append({**detail, "id": row["id"], "ts": row["ts"], "kind": row["kind"], "nick": row["nick"]})
        return out

    def save_summary(self, pid: str) -> dict[str, Any]:
        """What the account choice dialog shows about one save."""
        p = self.store.get_player(pid, self.now())
        return {"shards": p["shards"], "owned": self.store.count_items(pid, self.collectible_ids),
                "taps": p["taps_total"], "lastActive": p["last_activity"] or p["created"]}

    # ------------------------------------------------------------------ admin
    def admin_stats(self, days: int) -> dict[str, Any]:
        """Totals and one row per China Standard Time day, oldest first."""
        now = self.now()
        labels = [day_of(now - i * 86400) for i in range(days - 1, -1, -1)]
        daily = self.store.daily(labels[0], DAY_OFFSET)
        totals = self.store.totals(labels[-1])
        keys = ("active", "newSaves", "items")
        return {"totals": {**totals, "guests": totals["saves"] - totals["linked"]},
                "series": [{"day": d, **{k: daily.get(d, {}).get(k, 0) for k in keys}} for d in labels]}

    def admin_accounts(self, user_ids: list[str] | None, offset: int, limit: int) -> dict[str, Any]:
        rows, total = self.store.account_links(user_ids, offset, limit)
        return {"total": total, "accounts": [
            {"userId": r["main_user_id"], "linkedAt": r["linked_at"], **self.save_summary(r["player_id"])}
            for r in rows]}

    def admin_adjust_shards(self, main_user_id: str, delta: int, actor: str = "", reason: str = "") -> dict[str, Any]:
        pid = self.store.linked_player(main_user_id)
        if pid is None:
            raise GameError("account_not_linked", "这个账号没有桌宠存档")
        return self.admin_adjust_save_shards(pid, delta, actor, reason)

    def admin_adjust_save_shards(self, pid: str, delta: int, actor: str = "", reason: str = "") -> dict[str, Any]:
        """Adds [delta] shards to an existing save, guest or linked; never below zero. The admin log keeps who
        and why."""
        with self.store.transaction() as st:
            if not st.has_player(pid):
                raise GameError("no_save", "没有这份存档")
            now = self.now()
            shards = st.get_player(pid, now)["shards"] + delta
            if shards < 0:
                raise GameError("no_shards", "碎片不够扣")
            st.update_player(pid, shards=shards)
            if delta:
                st.add_ledger(pid, day_of(now), "admin", delta)
                st.add_admin_log(now, actor, "shards", pid, json.dumps({"delta": delta, "shards": shards}), reason)
        return {"shards": shards}

    def admin_set_tap_hold(self, pid: str, held: bool, actor: str = "", reason: str = "") -> dict[str, Any]:
        with self.store.transaction() as st:
            if not st.has_player(pid):
                raise GameError("no_save", "没有这份存档")
            now = self.now()
            if held:
                changed = st.set_tap_hold(pid, now, actor, reason)
            else:
                changed = st.remove_tap_hold(pid)
            if changed:
                st.add_admin_log(now, actor, "hold" if held else "release", pid, reason=reason)
        return {"held": held}

    def admin_note(self, actor: str, action: str, detail: dict[str, Any], pid: str = "", reason: str = "") -> None:
        """An admin log entry for a change made outside the game's own admin methods."""
        self.store.add_admin_log(self.now(), actor, action, pid, json.dumps(detail, ensure_ascii=False), reason)

    def admin_log(self, pid: str | None, limit: int, before: int | None = None) -> dict[str, Any]:
        rows = self.store.admin_log(pid, limit, before)
        return {"entries": [{"id": r["id"], "ts": r["ts"], "actor": r["actor"], "action": r["action"],
                             "player": r["player_id"] or None, "detail": _loadout_json(r["detail"]),
                             "reason": r["reason"]} for r in rows]}

    def admin_update_rewards(self) -> dict[str, Any]:
        """Every update reward, newest first, with its claims and the shards paid."""
        rows = self.store.update_rewards()
        return {"rewards": [{**r, "paid": r["shards"] * r["claims"]} for r in rows]}

    def admin_add_update_reward(self, version: str, shards: int, actor: str = "") -> dict[str, Any]:
        """Opens a reward for [version] and newer. One open reward per version, so a second submit pays no one twice."""
        key = version_key(version)
        if key is None:
            raise GameError("bad_version", "版本号格式应为 1.2.3")
        with self.store.transaction() as st:
            if any(version_key(open_version) == key for open_version in st.open_update_versions()):
                raise GameError("reward_open", "这个版本已有进行中的更新奖励")
            version = version.strip().removeprefix("v")
            st.add_update_reward(version, shards, self.now())
            st.add_admin_log(self.now(), actor, "reward_open", "", json.dumps({"version": version, "shards": shards}))
        return self.admin_update_rewards()

    def admin_end_update_reward(self, reward_id: int, actor: str = "") -> dict[str, Any]:
        """Stops a reward: saves that have not claimed it no longer can."""
        if not self.store.end_update_reward(reward_id, self.now()):
            raise GameError("no_reward", "没有进行中的这个奖励")
        version = next((r["version"] for r in self.store.update_rewards() if r["id"] == reward_id), "")
        self.admin_note(actor, "reward_end", {"id": reward_id, "version": version})
        return self.admin_update_rewards()

    def _admin_save(self, p: dict[str, Any], user_id: str | None) -> dict[str, Any]:
        """One save as the admin save list shows it; [p] is its player row."""
        return {"player": p["id"], "userId": user_id, "created": p["created"],
                "lastActive": p["last_activity"] or p["created"], "shards": p["shards"],
                "owned": self.store.count_items(p["id"], self.collectible_ids), "taps": p["taps_total"],
                "drawn": p["drawn_total"], "tapCooldown": max(0, math.ceil(p["tap_cooldown_until"] - self.now())),
                "clientVersion": p["client_version"] or None, "held": self.store.has_tap_hold(p["id"])}

    def admin_saves(self, q: str, limit: int) -> dict[str, Any]:
        """Saves linked to main-site user id [q], and, when [q] is 4-16 hex characters, saves whose player id
        starts with it; most recently active first."""
        q = q.strip()
        prefix = q.lower()
        hexed = SAVE_PREFIX_MIN <= len(prefix) <= SAVE_PREFIX_MAX and all(c in "0123456789abcdef" for c in prefix)
        rows = self.store.find_saves(prefix if hexed else None, q, limit) if q else []
        return {"saves": [self._admin_save(r, r["main_user_id"]) for r in rows]}

    def admin_save(self, pid: str) -> dict[str, Any]:
        """One save in full: the list summary, pity, today's taps, recent drops and the last days of ledger."""
        if not self.store.has_player(pid):
            raise GameError("no_save", "没有这份存档")
        now = self.now()
        p = self.store.get_player(pid, now)
        today = day_of(now)
        days = [day_of(now - i * 86400) for i in range(ADMIN_LEDGER_DAYS - 1, -1, -1)]
        ledger: dict[str, dict[str, dict[str, int]]] = {d: {} for d in days}
        for r in self.store.ledger_of(pid, days):
            ledger[r["day"]][r["source"]] = {"amount": r["amount"], "count": r["count"]}
        return {**self._admin_save(p, self.store.account_for_player(pid)),
                "pity": {"legendary": p["draw_pity"], "skin": p["skin_pity"], "scratch": p["scratch_pity"]},
                "today": {"day": today, "taps": p["day_taps_total"] if p["tap_day"] == today else 0,
                          "tapShards": ledger[today].get("tap", {}).get("amount", 0)},
                "recent": self.store.recent_drops(pid),
                "ledger": [{"day": d, "sources": ledger[d]} for d in days],
                "log": self.admin_log(pid, ADMIN_SAVE_LOG)["entries"]}

    def admin_economy(self, days: int, scope: Literal["all", "new"] = "all", new_days: int = 7) -> dict[str, Any]:
        """Shard ledger per China Standard Time day, oldest first. scope "new" keeps saves created fewer than
        [new_days] days before the row's day (1: their first day only). Tap percentiles are nearest-rank."""
        now = self.now()
        labels = [day_of(now - i * 86400) for i in range(days - 1, -1, -1)]
        cap = self.manifest.income["dailyCap"]
        full = self.tap_full_shards
        by_day: dict[str, list[dict[str, Any]]] = {d: [] for d in labels}
        for r in self.store.ledger_since(labels[0]):
            if r["day"] not in by_day:
                continue
            if scope == "new":
                if r["created"] is None:
                    continue
                age = date.fromisoformat(r["day"]).toordinal() - date.fromisoformat(day_of(r["created"])).toordinal()
                if age >= new_days:
                    continue
            by_day[r["day"]].append(r)
        series = []
        for day in labels:
            rows = by_day[day]
            sources: dict[str, dict[str, int]] = {}
            for r in rows:
                s = sources.setdefault(r["source"], {"amount": 0, "count": 0})
                s["amount"] += r["amount"]
                s["count"] += r["count"]
            taps = [r for r in rows if r["source"] == "tap"]
            counts = sorted(r["count"] for r in taps)
            series.append({
                "day": day, "players": len({r["player_id"] for r in rows}),
                "issued": sum(r["amount"] for r in rows if r["amount"] > 0),
                "spent": -sum(r["amount"] for r in rows if r["amount"] < 0),
                "sources": sources, "draws": sources.get("draw", {}).get("count", 0),
                "taps": {"players": len(counts), "p50": _nearest_rank(counts, 50),
                         "p90": _nearest_rank(counts, 90), "max": counts[-1] if counts else 0},
                "capped": sum(1 for r in taps if r["amount"] >= full - 1)})
        return {"scope": scope, "newDays": new_days, "cap": cap, "series": series}

    def admin_unlink(self, main_user_id: str, actor: str = "", reason: str = "") -> None:
        """The save stays; its guest token works again and the account may link another save."""
        pid = self.store.linked_player(main_user_id)
        if not self.store.unlink_account(main_user_id):
            raise GameError("account_not_linked", "这个账号没有桌宠存档")
        self.admin_note(actor, "unlink", {"userId": main_user_id}, pid or "", reason)

    def admin_reset_save(self, pid: str, actor: str = "", reason: str = "") -> dict[str, Any]:
        """Empties a save's collection: its items and limited pool draws go and its pity starts over. Shards, taps,
        the drop log, the account link and the stored loadout stay; the loadout drops what the save no longer holds
        when read (_stored_loadout)."""
        with self.store.transaction() as st:
            if not st.has_player(pid):
                raise GameError("no_save", "没有这份存档")
            now = self.now()
            p = st.get_player(pid, now)
            items, pools = st.reset_collection(pid)
            detail = {"items": items, "bannerDraws": pools,
                      "pity": {"legendary": p["draw_pity"], "skin": p["skin_pity"]}}
            st.add_admin_log(now, actor, "reset", pid, json.dumps(detail), reason)
        return detail

    def admin_grant_all(self, shards: int, key: str, exclude: list[str], actor: str = "", reason: str = "",
                        min_taps: int = 1, dry_run: bool = False) -> dict[str, Any]:
        """Gives [shards] to every save with at least [min_taps] taps except [exclude] in one transaction. The default
        of one tap leaves out saves never played, such as those a script made in bulk and admin_empty_saves emptied:
        their tokens would turn a grant straight into draws. [key] names the grant: a second grant under the same key
        is refused, so a repeated submit pays no one twice. [dry_run] counts and writes nothing; a used key is refused
        there too, so the count is of a grant that can still be given."""
        with self.store.transaction() as st:
            now = self.now()
            given = st.grant_all(day_of(now), shards, exclude, min_taps, f"grant:{key}", now, dry_run)
            if given is None:
                raise GameError("grant_done", "这个发放已经发过了")
            detail = {"shards": shards, "saves": given[0], "skipped": given[1], "key": key, "minTaps": min_taps}
            if not dry_run:
                st.add_admin_log(now, actor, "grant_all", "", json.dumps(detail, ensure_ascii=False), reason)
        return {**detail, "dryRun": dry_run}

    def admin_empty_saves(self, created_from: float, created_to: float, dry_run: bool = True,
                          expect: int | None = None, actor: str = "", reason: str = "", shards: int | None = None,
                          drawn: int | None = None) -> dict[str, Any]:
        """Empties the saves created in [created_from, created_to) that were never used (Store.unused_saves), narrowed
        to exactly [shards] held and [drawn] draws made where given: what they drew and their shards go, the save rows
        and their update reward claims stay. [dry_run] only counts them, sums their ledger and lists the most common
        (shards, drawn) pairs among them; a real run needs [expect] to match that count, so it empties what was looked
        at."""
        with self.store.transaction() as st:
            pids = st.unused_saves(created_from, created_to, shards, drawn)
            out: dict[str, Any] = {"saves": len(pids), "createdFrom": created_from, "createdTo": created_to,
                                   "shards": shards, "drawn": drawn, "ledger": st.ledger_totals(pids)}
            if dry_run:
                return {**out, "groups": st.unused_groups(created_from, created_to, shards, drawn), "dryRun": True}
            if expect != len(pids):
                raise GameError("empty_changed", f"现在选中 {len(pids)} 份存档，和 expect 不一致")
            out.update(st.empty_saves(pids))
            st.add_admin_log(self.now(), actor, "cleanup_bulk", "", json.dumps(out, ensure_ascii=False), reason)
        return {**out, "dryRun": False}

    def collection(self, token: str, version: str | None = None) -> dict[str, Any]:
        """What the save holds and its latest drops, without the holo versions a client of [version] cannot show (see
        Manifest.holos_for); None: all of those. Photocards are told by photocards.py only."""
        pid = player_id_for(token)
        self.store.get_player(pid, self.now())
        held = set(self.manifest.holos.values()) - set(self.manifest.holos_for(version).values())
        owned = {iid: n for iid, n in self.store.owned(pid).items()
                 if iid not in held and not iid.startswith(photo_deal.PREFIXES)}
        recent = self.store.recent_drops(pid)
        if held:
            recent = [d for d in recent if d["item"] not in held]
        return {"owned": owned, "recent": recent}

    def drop_history(self, token: str, before: int | None = None, version: str | None = None) -> dict[str, Any]:
        """A page of the save's own drops, newest first: {"drops": [{id, item, rarity, new, ts, source?, pool?,
        poolName?}], "next": the id to ask the page after this one with, None at the end}. `source` is 'draw', 'craft',
        'scratch' or 'poster', and `pool` the limited pool of a draw there, `poolName` its name while the economy
        still lists it; rows from before these were kept carry neither. A holo version a client of [version] cannot
        show is left out, as in collection(): a page can come shorter than HISTORY_PAGE, and `next` tells whether
        more follows."""
        pid = player_id_for(token)
        self.store.get_player(pid, self.now())
        rows = self.store.drops_page(pid, before, HISTORY_PAGE + 1)
        more = len(rows) > HISTORY_PAGE
        rows = rows[:HISTORY_PAGE]
        held = set(self.manifest.holos.values()) - set(self.manifest.holos_for(version).values())
        names = {b.id: b.name for b in self.manifest.banners}
        drops = []
        for r in rows:
            if r["item"] in held:
                continue
            d = {k: r[k] for k in ("id", "item", "rarity", "new", "ts")}
            if r["source"]:
                d["source"] = r["source"]
            if r["pool"]:
                d["pool"] = r["pool"]
                if r["pool"] in names:
                    d["poolName"] = names[r["pool"]]
            drops.append(d)
        return {"drops": drops, "next": rows[-1]["id"] if more else None}

    # ----------------------------------------------------------------- loadout
    def _owns(self, owned: dict[str, int], item_id: str) -> bool:
        return item_id in owned or item_id in self.manifest.starter

    def _showcase_item(self, entry: str) -> str | None:
        """The item's inventory id for a known showcase entry."""
        if entry.startswith(photo_deal.PREFIXES):
            sid = entry.split(":", 1)[1].partition("/")[0]
            series = self.manifest.photo_series.get(sid)
            return entry if series is not None and entry in series.items else None
        return f"card:{entry}" if entry in self.manifest.cards else None

    def _check_loadout(self, patch: dict[str, Any], owned: dict[str, int]) -> dict[str, Any]:
        """Validate the given loadout keys; raises GameError.  "" / None take the plate off."""
        out: dict[str, Any] = {}
        if "character" in patch and patch["character"] is not None:
            name = patch["character"]
            if name not in self.manifest.character_names:
                if name not in self.manifest.skins:
                    raise GameError("bad_item", "unknown character")
                if f"char:{name}" not in owned:
                    raise GameError("locked", "skin not owned")
            out["character"] = patch["character"]
        if "favorites" in patch and patch["favorites"] is not None:
            favs = list(dict.fromkeys(patch["favorites"]))
            if len(favs) > MAX_FAVORITES or not all(isinstance(k, str) for k in favs):
                raise GameError("bad_item", f"at most {MAX_FAVORITES} favorites")
            for key in favs:
                if key not in FREE_EMOTES and not self._owns(owned, f"emote:{key}"):
                    raise GameError("locked", "emote not owned")
            out["favorites"] = favs
        if "plate" in patch:
            out["plate"] = self._check_plate(patch["plate"], owned)
        if "showcase" in patch and patch["showcase"] is not None:
            if not all(isinstance(c, str) for c in patch["showcase"]):
                raise GameError("bad_item", f"at most {MAX_SHOWCASE} cards")
            cards = list(dict.fromkeys(patch["showcase"]))
            items = [self._showcase_item(c) for c in cards]
            if len(cards) > MAX_SHOWCASE or None in items:
                raise GameError("bad_item", f"at most {MAX_SHOWCASE} cards")
            if any(owned.get(i, 0) <= 0 for i in items):
                raise GameError("locked", "card not owned")
            out["showcase"] = cards
        if "nick" in patch and patch["nick"] is not None:
            if not isinstance(patch["nick"], str) or len(patch["nick"].strip()) > MAX_BOARD_NICK:
                raise GameError("bad_item", f"nick of at most {MAX_BOARD_NICK} characters")
            out["nick"] = patch["nick"].strip()
        if "board" in patch and patch["board"] is not None:
            if not isinstance(patch["board"], bool):
                raise GameError("bad_item", "board is true or false")
            out["board"] = patch["board"]
        return out

    def plate_set(self, card: dict[str, Any]) -> list[str]:
        """Cards a name plate asks for: those of its collection that show one of its members. A collection of
        several members asks only for the plate member's cards; a duo card asks for the whole duo collection."""
        members = set(card["characters"])
        return [c["id"] for c in self.manifest.cards.values()
                if c["series"] == card["series"] and members & set(c["characters"])]

    def plate_needs(self, plate_id: Any) -> list[str] | None:
        """Item ids a name plate asks for: a big hidden card's set, or every emote of a manifest plate's set.
        None when the id is no plate."""
        if not isinstance(plate_id, str):
            return None
        if plate_id in self.manifest.plates:
            return self.manifest.plates[plate_id]
        card = self.manifest.cards.get(plate_id)
        if card is None or card.get("tier") != "big":
            return None
        return [f"card:{cid}" for cid in self.plate_set(card)]

    def _check_plate(self, plate_id: Any, owned: dict[str, int]) -> str | None:
        """A name plate (a big hidden card or a manifest plate) worn once its set is collected; empty means none."""
        if not plate_id:
            return None
        needs = self.plate_needs(plate_id)
        if needs is None:
            raise GameError("bad_item", "not a name plate")
        if any(item not in owned for item in needs):
            raise GameError("locked", "set not collected")
        return plate_id

    def _stored_loadout(self, p: dict[str, Any], owned: dict[str, int]) -> dict[str, Any]:
        raw = _loadout_json(p["loadout"])
        out: dict[str, Any] = {"character": None, "favorites": [], "plate": None, "showcase": [], "nick": "", "board": True}
        for key in LOADOUT_KEYS:  # drop parts that the manifest no longer knows
            value = raw.get(key)
            if key == "showcase" and isinstance(value, list):
                # Drop retired or unowned cards from their own slots.
                value = [c for c in value if isinstance(c, str) and
                         (item := self._showcase_item(c)) is not None and owned.get(item, 0) > 0]
            try:
                out.update(self._check_loadout({key: value}, owned))
            except GameError:
                pass
        return out

    def get_loadout(self, token: str, shown: int = MAX_SHOWCASE, photos: bool = False) -> dict[str, Any]:
        pid = player_id_for(token)
        p = self.store.get_player(pid, self.now())
        owned = self.store.owned(pid)
        loadout = self._stored_loadout(p, owned)
        if not photos:
            cards = _showcase_without_photos(loadout["showcase"])
            if shown < MAX_SHOWCASE:
                head = _showcase_head(_loadout_json(p["loadout"]), shown)
                cards = [card for card in cards if card in head]
            loadout["showcase"] = cards
        return loadout

    def set_loadout(self, token: str, patch: dict[str, Any], shown: int = MAX_SHOWCASE,
                    photos: bool = False) -> dict[str, Any]:
        """Update the selected character, favorite emotes, name plate and showcase cards."""
        pid = player_id_for(token)
        with self.store.transaction() as st:
            p = st.get_player(pid, self.now())
            owned = st.owned(pid)
            loadout = self._stored_loadout(p, owned)
            changes = self._check_loadout(patch, owned)
            raw = _loadout_json(p["loadout"])
            if "showcase" not in changes and "showcaseHead" in raw:
                head = _showcase_head(raw, shown)
                loadout["showcaseHead"] = len(head.intersection(loadout["showcase"]))
            if "showcase" in changes and not photos:
                cards = changes["showcase"]
                tail: list[str] = []
                if shown < MAX_SHOWCASE:
                    if len(cards) > shown:
                        raise GameError("bad_item", f"at most {shown} cards")
                    # Keep the stored tail even after an edit left fewer cards in the visible part.
                    head = _showcase_head(raw, shown)
                    tail = [card for card in _showcase_without_photos(loadout["showcase"])
                            if card not in head and card not in cards]
                    if tail and len(head_cards := _showcase_without_photos(cards)) < shown:
                        loadout["showcaseHead"] = len(head_cards)
                # The photocards this client cannot show keep their slots, before the stored tail. A client that
                # fills the slots they hold, which it shows as free, is refused rather than taking them off.
                kept = [card for card in loadout["showcase"]
                        if card.startswith(photo_deal.PREFIXES) and card not in cards]
                if len(cards) + len(kept) > MAX_SHOWCASE:
                    raise GameError("bad_item", "展示位满了：其余位置放着小卡，请在新版本里调整")
                changes["showcase"] = cards + tail[:MAX_SHOWCASE - len(cards) - len(kept)] + kept
            loadout.update(changes)
            st.update_player(pid, loadout=json.dumps(loadout, ensure_ascii=False))
        return self.get_loadout(token, shown, photos)

    def collection_progress(self, owned: dict[str, int]) -> dict[str, list[int]]:
        """[owned, total] of cards, emotes and skins, counted as the client's album does: starter emotes count, and so
        do holo versions, as cards."""
        counts = {"card": [0, 0], "emote": [0, 0], "char": [0, 0]}
        for item_id, item in self.manifest.items.items():
            count = counts["card" if item["kind"] == "holo" else item["kind"]]
            count[1] += 1
            if self._owns(owned, item_id):
                count[0] += 1
        return {"cards": counts["card"], "emotes": counts["emote"], "skins": counts["char"]}

    def member_profile(self, token: str | None, shown: int = OLD_SHOWCASE, photos: bool = False) -> dict[str, Any]:
        """What a room member's profile shows of a save: its showcase cards and collection progress.
        A member without a save has neither. [shown] is how many showcase cards the asker lays out."""
        if not token:
            return {"showcase": [], "progress": None}
        try:
            pid = player_id_for(token)
        except GameError:
            return {"showcase": [], "progress": None}
        # A token no save was ever made for (a client that joined without one) shows nothing and makes no save.
        if not self.store.has_player(pid):
            return {"showcase": [], "progress": None}
        return self._profile_of(pid, shown, photos)

    def _profile_of(self, pid: str, shown: int = OLD_SHOWCASE, photos: bool = False) -> dict[str, Any]:
        p = self.store.get_player(pid, self.now())
        owned = self.store.owned(pid)
        cards = self._stored_loadout(p, owned)["showcase"]
        if not photos:
            cards = _showcase_without_photos(cards)
        return {"showcase": cards[:max(0, min(shown, MAX_SHOWCASE))], "progress": self.collection_progress(owned)}

    def photocard_holders(self) -> dict[str, Any]:
        """The latest holder counts. Concurrent requests share the calculation when they expire."""
        with self._photo_holders_lock:
            cached = self._photo_holders
            if cached is not None and self.now() - cached[0] < PHOTO_HOLDERS_SECONDS:
                return cached[1]
            pending = self._photo_holders_pending
            refresh = pending is None
            if pending is None:
                pending = self._photo_holders_pending = Future()
        if refresh:
            try:
                data = self._calculate_photocard_holders()
            except Exception as exc:
                pending.set_exception(exc)
            else:
                with self._photo_holders_lock:
                    self._photo_holders = self.now(), data
                pending.set_result(data)
            finally:
                with self._photo_holders_lock:
                    self._photo_holders_pending = None
        return pending.result()

    def _calculate_photocard_holders(self) -> dict[str, Any]:
        series = self.manifest.photo_series
        collectors, counts = self.store.photocard_holder_counts([item for s in series.values() for item in s.items])
        return {"at": int(self.now()), "series": {
            sid: {"collectors": collectors.get(sid, 0),
                  "cards": {photo_deal.card_of(i): counts.get(i, 0) for i in s.solo + s.duo + s.group},
                  "signed": {photo_deal.card_of(i): counts.get(i, 0) for i in s.sign}}
            for sid, s in series.items()
        }}

    # ------------------------------------------------------------------- boards
    def _listed(self, pid: str, loadout: dict[str, Any], linked: set[str] | None) -> str | None:
        """Why a save is off the collection board ("hidden": its own choice, "account": no main-site account);
        None when it is on it. [linked] is None on a server without main-site accounts."""
        if loadout.get("board") is False:
            return "hidden"
        if linked is not None and pid not in linked:
            return "account"
        return None

    def _work_out_board(self, require_account: bool) -> dict[str, Any]:
        """The board, worked out at most every BOARD_SECONDS. Requests that come while it is being worked out wait for
        that one, rather than each working out the same board in a thread of its own."""
        now = self.now()
        with self._board_lock:
            cached = self._board.get(require_account) if self._board else None
            if cached and now - cached["at"] < BOARD_SECONDS:
                return cached
            pending = self._board_pending.get(require_account)
            refresh = pending is None
            if pending is None:
                pending = self._board_pending[require_account] = Future()
        if refresh:
            self._refresh_board(require_account, pending)
        return pending.result()

    def _refresh_board(self, require_account: bool, pending: Future[dict[str, Any]]) -> None:
        try:
            data = self._calculate_board(require_account)
        except Exception as exc:
            pending.set_exception(exc)
        else:
            with self._board_lock:
                if self._board is None:
                    self._board = {}
                self._board[require_account] = data
            pending.set_result(data)
        finally:
            with self._board_lock:
                del self._board_pending[require_account]

    def _calculate_board(self, require_account: bool) -> dict[str, Any]:
        saves: dict[str, dict[str, Any]] = {}
        # A board that asks for an account lists linked saves only, so only their items are read. Photocards score
        # nothing (photo_deal), so SQLite leaves them out.
        for pid, iid, ts in self.store.held_items(require_account, photo_deal.PREFIXES):
            if iid not in self.board_points:
                continue
            counts = saves.get(pid)
            if counts is None:
                counts = saves[pid] = _board_counts()
            self._count_item(counts, iid)
            counts["last"] = max(counts["last"], ts)
            if iid.startswith("card:"):
                counts["last_card"] = max(counts["last_card"], ts)
        hidden = self.store.hidden_board_saves(lambda raw: _loadout_json(raw).get("board") is False)
        linked = self.store.linked_players() if require_account else None
        listed = [(pid, c) for pid, c in saves.items() if pid not in hidden and (linked is None or pid in linked)]
        ranked = {
            # Cards, then big hidden cards, then who had the last of those cards first.
            "cards": sorted((x for x in listed if x[1]["cards"]),
                            key=lambda x: (-x[1]["cards"], -x[1]["big"], x[1]["last_card"])),
            # Score, then big hidden cards, then who reached the score first.
            "score": sorted(listed, key=lambda x: (-x[1]["score"], -x[1]["big"], x[1]["last"])),
        }
        pids = list(dict.fromkeys(pid for ranking in ranked.values() for pid, _ in ranking[:BOARD_SIZE]))
        loadouts = {pid: _loadout_json(raw) for pid, raw in self.store.loadouts(pids).items()}
        room_nicks = self.store.room_nicks(pids)
        rows: dict[str, list[dict[str, Any]]] = {}
        shown: dict[str, dict[str, Any]] = {}
        for order, in_order in ranked.items():
            rows[order] = []
            for rank, (pid, counts) in enumerate(in_order[:BOARD_SIZE], 1):
                if pid not in shown:
                    shown[pid] = self._board_row(pid, counts, loadouts.get(pid, {}), room_nicks)
                rows[order].append({**shown[pid], "rank": rank})
        return {
            "at": self.now(), "rows": rows,
            "ids": {row["id"]: pid for pid, row in shown.items()},
            "rank": {order: {pid: i for i, (pid, _) in enumerate(in_order, 1)} for order, in_order in ranked.items()},
        }

    def _count_item(self, counts: dict[str, Any], iid: str) -> None:
        """Adds an item a save holds (one with board points) to its board counts."""
        counts["score"] += self.board_points[iid]
        if iid.startswith("card:"):
            counts["cards"] += 1
            counts["big"] += self.manifest.cards[iid[5:]].get("tier") == "big"
        elif iid.startswith("char:"):
            counts["skins"] += 1

    def _shown_row(self, pid: str, lo: dict[str, Any], room_nicks: dict[str, str]) -> dict[str, Any]:
        """How a save shows on a board (this one and ranks.py's): its board id, nick, character, and the name plate
        it wears while it holds the plate's set."""
        plate = lo.get("plate")
        needs = self.plate_needs(plate) if plate else None
        if needs is None or not set(needs) <= set(self.store.owned(pid)):
            plate = None
        # The nick set for the board (1.2.0 on), else the one last used in a room.
        nick = (lo.get("nick") if isinstance(lo.get("nick"), str) else "") or room_nicks.get(pid) or BOARD_DEFAULT_NICK
        return {"id": board_id(pid), "nick": nick, "character": lo.get("character") or "", "plate": plate}

    def _board_row(self, pid: str, counts: dict[str, Any], lo: dict[str, Any],
                   room_nicks: dict[str, str]) -> dict[str, Any]:
        return {**self._shown_row(pid, lo, room_nicks),
                "cards": counts["cards"], "big": counts["big"], "skins": counts["skins"], "score": counts["score"]}

    def board(self, token: str, require_account: bool, order: str = "cards") -> dict[str, Any]:
        """The collection board's top rows and where the asking save stands, by [order]: "cards" (what clients from
        before the collection score show) or "score". The board is worked out at most every BOARD_SECONDS, so a rank
        may lag a few minutes."""
        data = self._work_out_board(require_account)
        pid = player_id_for(token)
        p = self.store.get_player(pid, self.now())
        loadout = _loadout_json(p["loadout"])
        mine = _board_counts()
        for iid, count in self.store.owned(pid).items():
            if count > 0 and iid in self.board_points:
                self._count_item(mine, iid)
        # Only this save's own link matters here: no need to read every account link.
        linked = ({pid} if self.store.account_for_player(pid) else set()) if require_account else None
        return {
            "total": len(self.manifest.cards), "points": dict(BOARD_POINTS), "cards": data["rows"][order],
            "me": {
                "rank": data["rank"][order].get(pid), "cards": mine["cards"], "big": mine["big"],
                "skins": mine["skins"], "score": mine["score"], "off": self._listed(pid, loadout, linked),
            },
        }

    def board_profile(self, bid: str, require_account: bool, shown: int = OLD_SHOWCASE,
                      photos: bool = False) -> dict[str, Any]:
        """The profile of a save on the top rows of the collection board or of another board of the 排行 page
        (ranks.py); raises GameError("no_member") otherwise."""
        data = self._work_out_board(require_account)
        pid = data["ids"].get(bid) or self.ranks.find(bid, require_account)
        if pid is None:
            raise GameError("no_member", "not on the board")
        return self._profile_of(pid, shown, photos)

    # -------------------------------------------------------------------- room
    def note_room_nick(self, token: str | None, nick: str) -> None:
        """Keep the nick a save joins a room with or changes to there; the default one counts as none."""
        if not token:
            return
        try:
            pid = player_id_for(token)
        except GameError:
            return
        nick = nick.strip()[:MAX_BOARD_NICK]
        self.store.set_room_nick(pid, "" if nick == BOARD_DEFAULT_NICK else nick)

    def profile_for(self, token: str | None, room: str) -> dict[str, Any]:
        if not token:
            return {"uid": None}
        try:
            pid = player_id_for(token)
        except GameError:
            return {"uid": None}
        return {"uid": hashlib.sha256(f"{pid}:{room}".encode()).hexdigest()[:10]}

    def room_plate(self, token: str | None, plate_id: str | None) -> str | None:
        """The name plate a room member shows: the plate when their save has its set, else none."""
        if not token or not plate_id:
            return None
        try:
            return self._check_plate(plate_id, self.store.owned(player_id_for(token)))
        except GameError:
            return None

    def owns_character(self, token: str | None, name: str) -> bool:
        """Whether a room member may show this character: members always, a skin only when the save owns it."""
        if name in self.manifest.character_names:
            return True
        if not token or name not in self.manifest.skins:
            return False
        try:
            pid = player_id_for(token)
        except GameError:
            return False
        return self.store.has_item(pid, f"char:{name}")

    def base_character(self, name: str) -> str:
        """The member a skin belongs to (skin names start with it, e.g. 贝拉山海经), else the first member."""
        names = [c["name"] for c in self.manifest.data["characters"]]
        return next((n for n in names if name.startswith(n)), names[0])

    def owns_emote(self, token: str | None, key: str) -> bool:
        if key in FREE_EMOTES or f"emote:{key}" in self.manifest.starter:
            return True
        if not token:
            return False
        try:
            pid = player_id_for(token)
        except GameError:
            return False
        return self.store.has_item(pid, f"emote:{key}")
