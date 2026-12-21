"""The SQLite schema of the server's database; Store runs it on every start, so new tables appear on their own.
Columns added to existing tables go through Store._migrate."""

# Daily check-ins. [day] is the date the save checked in on in the time zone [tz] its client sent (minutes east of UTC);
# tz NULL marks the check-ins from before time zones, whose day is a China Standard Time date. The date a save first
# checks in on in a zone west of China may also hold its last China day's check-in (checkin_due in game.py), so the
# key takes in ts; the index CHECKINS_ZONED_DAY keeps the zoned ones to one a day. Store._migrate makes older tables
# anew with it.
CHECKINS_TABLE = """CREATE TABLE IF NOT EXISTS checkins (
  player_id TEXT NOT NULL,
  day TEXT NOT NULL,
  prize INTEGER NOT NULL,
  shards INTEGER NOT NULL,
  ts REAL NOT NULL,
  tz INTEGER,
  PRIMARY KEY (player_id, day, ts)
);
"""
# Run by Store._migrate, once the table has its tz column.
CHECKINS_ZONED_DAY = ("CREATE UNIQUE INDEX IF NOT EXISTS checkins_zoned_day ON checkins (player_id, day) "
                      "WHERE tz IS NOT NULL")

SCHEMA = """
CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  created REAL NOT NULL,
  taps_total INTEGER NOT NULL DEFAULT 0,
  active_minutes INTEGER NOT NULL DEFAULT 0,
  progress_taps INTEGER NOT NULL DEFAULT 0,
  progress_minutes INTEGER NOT NULL DEFAULT 0,
  boxes INTEGER NOT NULL DEFAULT 0,
  boxes_day TEXT NOT NULL DEFAULT '',
  boxes_today INTEGER NOT NULL DEFAULT 0,
  last_activity REAL NOT NULL DEFAULT 0,
  minute_bucket INTEGER NOT NULL DEFAULT 0,
  minute_taps INTEGER NOT NULL DEFAULT 0,
  minute_counted INTEGER NOT NULL DEFAULT 0,
  since_epic INTEGER NOT NULL DEFAULT 0,
  since_legend INTEGER NOT NULL DEFAULT 0,
  opened_total INTEGER NOT NULL DEFAULT 0,
  frame TEXT,
  badge TEXT,
  shards INTEGER NOT NULL DEFAULT 0,
  loadout TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS players_created ON players (created);
CREATE TABLE IF NOT EXISTS items (
  player_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  first_ts REAL NOT NULL,
  PRIMARY KEY (player_id, item_id)
);
CREATE TABLE IF NOT EXISTS drops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  rarity TEXT NOT NULL,
  is_new INTEGER NOT NULL,
  ts REAL NOT NULL,
  -- Where it came from: 'draw', 'craft', 'scratch' or 'poster', and for a draw from a limited pool that pool's id.
  -- Both empty on rows from before the columns existed.
  source TEXT NOT NULL DEFAULT '',
  pool TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS drops_player ON drops (player_id, id);
-- A save's draws from one limited pool (app/banners.py): how many, how many since its last featured item, and the
-- shared tiers whose next draw gives a featured item (comma-separated), as the last draw in them gave a standing one.
CREATE TABLE IF NOT EXISTS banner_draws (
  player_id TEXT NOT NULL,
  banner TEXT NOT NULL,
  pity INTEGER NOT NULL DEFAULT 0,
  drawn INTEGER NOT NULL DEFAULT 0,
  guaranteed TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (player_id, banner)
);
CREATE TABLE IF NOT EXISTS activity_budget (
  player_id TEXT PRIMARY KEY,
  balance REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS activity_sessions (
  player_id TEXT NOT NULL,
  session TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  PRIMARY KEY (player_id, session)
);
CREATE TABLE IF NOT EXISTS presets (
  player_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (player_id, slot)
);
CREATE TABLE IF NOT EXISTS account_links (
  main_user_id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL UNIQUE,
  linked_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_active (
  day TEXT NOT NULL,
  player_id TEXT NOT NULL,
  PRIMARY KEY (day, player_id)
);
CREATE TABLE IF NOT EXISTS guard_days (
  day TEXT NOT NULL,
  player_id TEXT NOT NULL,
  notes TEXT NOT NULL,
  PRIMARY KEY (day, player_id)
);
CREATE TABLE IF NOT EXISTS presence_sessions (
  player_id TEXT NOT NULL,
  session TEXT NOT NULL,
  last_seen REAL NOT NULL,
  PRIMARY KEY (player_id, session)
);
""" + CHECKINS_TABLE + """
-- Scratch cards: the prize is decided when a card is bought and paid when it is revealed (revealed = 0 until then).
CREATE TABLE IF NOT EXISTS scratch_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  day TEXT NOT NULL,
  cells TEXT NOT NULL,
  shards INTEGER NOT NULL,
  item TEXT NOT NULL DEFAULT '',
  ts REAL NOT NULL,
  revealed REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS scratch_cards_player ON scratch_cards (player_id, day);
-- Rock-paper-scissors between saves a (inviter) and b. A row is written when both bets are taken; state goes from
-- 'open' to 'won' (winner holds the save paid `prize`) or 'refunded' exactly once. day: China date of the stakes.
CREATE TABLE IF NOT EXISTS duels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  bet INTEGER NOT NULL,
  prize INTEGER NOT NULL,
  day TEXT NOT NULL,
  ts REAL NOT NULL,
  state TEXT NOT NULL DEFAULT 'open',
  winner TEXT NOT NULL DEFAULT '',
  settled REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS duels_a ON duels (a, day);
CREATE INDEX IF NOT EXISTS duels_b ON duels (b, day);
CREATE INDEX IF NOT EXISTS duels_state ON duels (state);
-- Dou dizhu (斗地主) between three saves. A row is written when the three deposits are taken; state goes from 'open'
-- to 'settled' (ddz_seats.delta holds what each seat won or lost, `burnt` the cut kept from the winners) or 'refunded'
-- exactly once. day: China date of the deposits.
CREATE TABLE IF NOT EXISTS ddz_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  base INTEGER NOT NULL,
  deposit INTEGER NOT NULL,
  day TEXT NOT NULL,
  ts REAL NOT NULL,
  state TEXT NOT NULL DEFAULT 'open',
  landlord INTEGER NOT NULL DEFAULT -1,
  mult INTEGER NOT NULL DEFAULT 0,
  burnt INTEGER NOT NULL DEFAULT 0,
  settled REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ddz_games_settled ON ddz_games (state, settled);
CREATE TABLE IF NOT EXISTS ddz_seats (
  game_id INTEGER NOT NULL,
  seat INTEGER NOT NULL,
  player_id TEXT NOT NULL,
  day TEXT NOT NULL,
  delta INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (game_id, seat)
);
CREATE INDEX IF NOT EXISTS ddz_seats_player ON ddz_seats (player_id, day);
-- Shards each save gained (amount > 0) or spent (amount < 0) per China day and source, and how many times.
-- Written in the same transaction as the change; there is no history from before the table existed.
CREATE TABLE IF NOT EXISTS shard_ledger (
  day TEXT NOT NULL,
  player_id TEXT NOT NULL,
  source TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, player_id, source)
);
-- One-time data changes already applied to this database.
CREATE TABLE IF NOT EXISTS migrations (
  name TEXT PRIMARY KEY,
  at REAL NOT NULL
);
-- Nickname blocklist as the main site's admin backend sent it (trimmed, not folded).
CREATE TABLE IF NOT EXISTS blocked_words (
  word TEXT PRIMARY KEY
);
-- Single values the operator sets through /admin, as JSON (the notice: minimum version and announcements).
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Shards the operator gives once to every save that runs `version` or newer, until the reward is ended.
CREATE TABLE IF NOT EXISTS update_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,
  shards INTEGER NOT NULL,
  created REAL NOT NULL,
  ended REAL
);
CREATE TABLE IF NOT EXISTS update_reward_claims (
  reward_id INTEGER NOT NULL,
  player_id TEXT NOT NULL,
  at REAL NOT NULL,
  PRIMARY KEY (reward_id, player_id)
);
-- Rooms once a minute (ts: the minute's start): rooms with members, members, distinct saves among them, the largest
-- room and the listed public rooms. Counts only.
CREATE TABLE IF NOT EXISTS room_samples (
  ts INTEGER PRIMARY KEY,
  rooms INTEGER NOT NULL,
  members INTEGER NOT NULL,
  saves INTEGER NOT NULL,
  largest INTEGER NOT NULL,
  public INTEGER NOT NULL
);
-- Rooms as the server left them when it stopped, and rooms that had emptied before and were still kept (see
-- RoomManager.snapshot); read back and emptied at the next start. host: the host's save; banned: JSON object of the
-- saves the creator removed and the seconds each stays out counted from saved (a JSON list from before bans ran out:
-- each of its saves stays out rooms.BAN_SECONDS from the next start); saved: when the entry was made; name: the room's
-- name as typed; keep: seconds the entry lasts from then (NULL for rooms.RESTORE_SECONDS); owner: the save that made
-- the room.
CREATE TABLE IF NOT EXISTS room_restore (
  room TEXT PRIMARY KEY,
  public INTEGER NOT NULL,
  host TEXT,
  banned TEXT NOT NULL,
  saved REAL NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  keep REAL,
  owner TEXT
);
-- Server-wide counts per China day (room joins, pokes, profile views, emotes, duel invites, cheer rounds).
CREATE TABLE IF NOT EXISTS daily_counts (
  day TEXT NOT NULL,
  key TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);
-- Per save and China day: reported taps that were not credited, cooldowns the server started for input too fast
-- for a hand, cooldowns the client's own guard started, cooldowns for input at one steady rate (a rule the guard
-- replaced; kept for the days it ran), times the guard began to count the save's input as automatic, and taps
-- the client said other software sent.
CREATE TABLE IF NOT EXISTS tap_flags (
  day TEXT NOT NULL,
  player_id TEXT NOT NULL,
  dropped INTEGER NOT NULL DEFAULT 0,
  server_cooldowns INTEGER NOT NULL DEFAULT 0,
  client_cooldowns INTEGER NOT NULL DEFAULT 0,
  steady INTEGER NOT NULL DEFAULT 0,
  auto INTEGER NOT NULL DEFAULT 0,
  injected INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, player_id)
);
-- Saves whose taps earn nothing until the operator releases them, with who held them and why.
CREATE TABLE IF NOT EXISTS tap_holds (
  player_id TEXT PRIMARY KEY,
  since REAL NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT ''
);
-- What the operator changed through /admin: who (the main site's admin), on which save, what (JSON) and why.
CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  player_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS admin_log_player ON admin_log (player_id, id);
-- Park coins each save gained (amount > 0) or spent (amount < 0) per China day and source, like shard_ledger.
CREATE TABLE IF NOT EXISTS coin_ledger (
  day TEXT NOT NULL,
  player_id TEXT NOT NULL,
  source TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, player_id, source)
);
-- A save's own coin history (GET /api/park/ledger).
CREATE INDEX IF NOT EXISTS coin_ledger_player ON coin_ledger (player_id, day);
-- Shared park amounts, such as the lottery pool and its second-prize rollover, written in the caller's transaction.
CREATE TABLE IF NOT EXISTS park_counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);
-- Park wins every running pet hears of (status `park.news`); kept PARK_NEWS_DAYS.
CREATE TABLE IF NOT EXISTS park_news (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  kind TEXT NOT NULL,
  player_id TEXT NOT NULL DEFAULT '',
  nick TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS park_news_ts ON park_news (ts DESC, id DESC);
-- park: scratch tables
-- Coin scratch cards (park_scratch.py), decided when bought and paid when revealed (revealed = 0 until then). tier:
-- again, shards, emote, skin, big or miss; shards, coins and item are what the reveal pays. A save's first card of
-- each kind is never pruned: it marks the first-card prize as given.
CREATE TABLE IF NOT EXISTS park_scratch_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  cells TEXT NOT NULL,
  tier TEXT NOT NULL,
  shards INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  item TEXT NOT NULL DEFAULT '',
  ts REAL NOT NULL,
  revealed REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS park_scratch_cards_player ON park_scratch_cards (player_id, revealed);
CREATE INDEX IF NOT EXISTS park_scratch_revealed ON park_scratch_cards (ts) WHERE revealed > 0;
-- park: race tables
-- Dumpling races (park_race.py), id = when its bets open (unix seconds). seed (hex), ranking and result stay
-- server-side until status 'running'; result ({start, order, rolls, moves, rest}) is kept for good, for replays
-- (servers before 1.2.4 cleared it after two days, leaving ''). step_ms and slow_ms: playback step lengths before and
-- in the last round.
-- status: open (prepared or taking bets), running, settled, void (called off, bets refunded).
CREATE TABLE IF NOT EXISTS park_races (
  id INTEGER PRIMARY KEY,
  starts_at REAL NOT NULL,
  ends_at REAL NOT NULL,
  step_ms INTEGER NOT NULL,
  slow_ms INTEGER NOT NULL,
  seed TEXT NOT NULL,
  hash TEXT NOT NULL,
  setup TEXT NOT NULL,
  ranking TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open'
);
CREATE INDEX IF NOT EXISTS park_races_status ON park_races (status, id);
-- Bets on a race, one row per bet with the odds it was placed at (tenths); prize once settled, in tenths of a coin
-- (coins × odds; 0 for a losing bet).
CREATE TABLE IF NOT EXISTS park_race_bets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  race_id INTEGER NOT NULL,
  player_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  member TEXT NOT NULL,
  coins INTEGER NOT NULL,
  odds INTEGER NOT NULL,
  prize INTEGER NOT NULL DEFAULT 0,
  ts REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS park_race_bets_race ON park_race_bets (race_id, player_id);
CREATE INDEX IF NOT EXISTS park_race_bets_totals ON park_race_bets (race_id, kind, member, coins);
-- park: lottery tables
-- The daily lottery (lottery.py): one row per China day, made before the day's first ticket. `hash` is SHA-256 of
-- number + salt and is public all day; number and salt go public once `drawn` is set. `result` is the draw's JSON.
CREATE TABLE IF NOT EXISTS lottery_days (
  day TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  created REAL NOT NULL,
  drawn REAL,
  result TEXT NOT NULL DEFAULT '{}'
);
-- One row per ticket; `tier` (1 top, 2 second, 3 third, 0 none) and `prize` are set by the draw.
CREATE TABLE IF NOT EXISTS lottery_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  player_id TEXT NOT NULL,
  number TEXT NOT NULL,
  ts REAL NOT NULL,
  tier INTEGER NOT NULL DEFAULT 0,
  prize INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS lottery_tickets_day ON lottery_tickets (day, player_id);
-- A save's own days (lottery_history), without scanning every ticket of the server.
CREATE INDEX IF NOT EXISTS lottery_tickets_player ON lottery_tickets (player_id, day);
CREATE INDEX IF NOT EXISTS lottery_tickets_jackpot ON lottery_tickets (day, player_id) WHERE tier = 1;
-- park: redeem tables
-- Redeem codes made through /admin/codes (see redeem.py). code: normalized (upper case, no dashes or spaces); custom: an
-- admin wrote it rather than the generator; uses: claims allowed, used: claims so far; expires: Unix seconds, 0 never.
CREATE TABLE IF NOT EXISTS redeem_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  custom INTEGER NOT NULL DEFAULT 0,
  shards INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  uses INTEGER NOT NULL DEFAULT 1,
  used INTEGER NOT NULL DEFAULT 0,
  expires REAL NOT NULL DEFAULT 0,
  disabled REAL,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created REAL NOT NULL
);
-- One row per code a save redeemed; a save redeems each code once.
CREATE TABLE IF NOT EXISTS redeem_claims (
  code_id INTEGER NOT NULL,
  player_id TEXT NOT NULL,
  ts REAL NOT NULL,
  PRIMARY KEY (code_id, player_id)
);
CREATE INDEX IF NOT EXISTS redeem_claims_player ON redeem_claims (player_id);
-- Wrong codes a save entered lately (older rows go when it enters the next), and the save's lockout: locked until
-- [until], [locks] lockouts so far, the last at [last].
CREATE TABLE IF NOT EXISTS redeem_tries (
  player_id TEXT NOT NULL,
  ts REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS redeem_tries_player ON redeem_tries (player_id, ts);
CREATE TABLE IF NOT EXISTS redeem_locks (
  player_id TEXT PRIMARY KEY,
  until REAL NOT NULL,
  locks INTEGER NOT NULL DEFAULT 0,
  last REAL NOT NULL
);
-- park: link tables
-- 连连看 games (park_link.py). day: the China day the game started on, which counts it toward the daily games; level:
-- the n-th game of that day (from 1). kinds: emote keys by tile kind (JSON); board0 and board: the board at the start
-- and now (JSON, -1 empty); events: the accepted pairs, [{a, b, t: ms after the start, shuffle?: the board after a
-- server-side shuffle}]. cleared and total count pairs; max: the level's top prize when the game started, which its
-- settlement pays from. started_at, deadline and settled_at are Unix seconds;
-- settled_at stays NULL until the game is settled, which pays prize once. reason: clear, time or quit.
CREATE TABLE IF NOT EXISTS park_link (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  day TEXT NOT NULL,
  level INTEGER NOT NULL,
  rows INTEGER NOT NULL,
  cols INTEGER NOT NULL,
  shift TEXT NOT NULL,
  kinds TEXT NOT NULL,
  board0 TEXT NOT NULL,
  board TEXT NOT NULL,
  events TEXT NOT NULL DEFAULT '[]',
  cleared INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  max INTEGER NOT NULL,
  started_at REAL NOT NULL,
  deadline REAL NOT NULL,
  settled_at REAL,
  prize INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS park_link_player ON park_link (player_id, day);
-- The save's game in play (park_link_active) and its game settled last (park_link_last), whatever its history holds.
-- A database from before them gets them when it is opened, as SCHEMA runs on every start.
CREATE INDEX IF NOT EXISTS park_link_open ON park_link (player_id) WHERE settled_at IS NULL;
CREATE INDEX IF NOT EXISTS park_link_settled ON park_link (player_id, settled_at DESC, id DESC)
  WHERE settled_at IS NOT NULL;
-- Old settled games go by settled_at (ParkStore.prune_park_link).
CREATE INDEX IF NOT EXISTS park_link_settled_at ON park_link (settled_at) WHERE settled_at IS NOT NULL;
-- The weekly 连连看 board (ranks.py): the games that paid, by when they were settled, read without the large columns.
CREATE INDEX IF NOT EXISTS park_link_paid ON park_link (settled_at, player_id, prize, level) WHERE prize > 0;
-- Feedback from the settings page (feedback.py): the text, an optional contact, the client's version and system, and
-- the latest part of its log when the player ticked it ('' without). [day] is the China day it came on.
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  ts REAL NOT NULL,
  day TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  system TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  log TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS feedback_player ON feedback (player_id, day);
CREATE INDEX IF NOT EXISTS feedback_day ON feedback (day);
-- Photocard boxes (photocards.py). contents: what the box holds as it was dealt, JSON {cards: [{item, new?, shards?,
-- spare?}] in the order they are opened, settled?: {cards, shards}}; the save got all of it when it bought the box.
-- opened: when the client said the last bag was opened, 0 until then. day: the China day it was bought on.
CREATE TABLE IF NOT EXISTS photo_boxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  series TEXT NOT NULL,
  day TEXT NOT NULL,
  price INTEGER NOT NULL,
  contents TEXT NOT NULL,
  ts REAL NOT NULL,
  opened REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS photo_boxes_player ON photo_boxes (player_id, series, day);
-- A save's boxes of one photocard series: how many, how many since the last one with a signed card, and the repeat
-- signed cards put by for a trade.
CREATE TABLE IF NOT EXISTS photo_saves (
  player_id TEXT NOT NULL,
  series TEXT NOT NULL,
  boxes INTEGER NOT NULL DEFAULT 0,
  dry INTEGER NOT NULL DEFAULT 0,
  spare INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, series)
);
-- A save's progress on one poster puzzle (posters.py): the pieces it holds, a string of one bit a piece (piece i is
-- bit i % 8 of byte i // 8), how many; the repeats since its last new piece, its pulls, and when it was whole (0
-- until then). The whole poster is the item poster:<poster>; the pieces are never items.
CREATE TABLE IF NOT EXISTS poster_saves (
  player_id TEXT NOT NULL,
  poster TEXT NOT NULL,
  bits BLOB NOT NULL,
  have INTEGER NOT NULL DEFAULT 0,
  dry INTEGER NOT NULL DEFAULT 0,
  pulls INTEGER NOT NULL DEFAULT 0,
  done REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, poster)
);
-- The hall of fame of the poster puzzles (ranks.py): who finished each poster, in order.
CREATE INDEX IF NOT EXISTS poster_saves_done ON poster_saves (poster, done) WHERE done > 0;
CREATE TABLE IF NOT EXISTS calendar_source (
  source_key TEXT PRIMARY KEY,
  source_url TEXT NOT NULL,
  etag TEXT NOT NULL DEFAULT '',
  last_modified TEXT NOT NULL DEFAULT '',
  last_sync_at INTEGER NOT NULL DEFAULT 0,
  last_ok_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL,
  fields TEXT NOT NULL,
  start_bound INTEGER NOT NULL,
  end_bound INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  gone_at INTEGER
);
CREATE INDEX IF NOT EXISTS calendar_events_bounds ON calendar_events (end_bound, start_bound);
CREATE TABLE IF NOT EXISTS calendar_overrides (
  event_id TEXT PRIMARY KEY REFERENCES calendar_events (id),
  patch TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1
);
-- Broadcasts seen on the members' live rooms (live_status.py), one row each: ended_at is NULL while it is on.
CREATE TABLE IF NOT EXISTS live_sessions (
  member TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  last_seen_at INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (member, started_at)
);
CREATE INDEX IF NOT EXISTS live_sessions_open ON live_sessions (member) WHERE ended_at IS NULL;
-- The calendar can move or prune an event after a ticket is earned. Keep its face and start date on the ticket.
CREATE TABLE IF NOT EXISTS live_tickets (
  player_id TEXT NOT NULL REFERENCES players (id),
  event_id TEXT NOT NULL,
  watched_seconds INTEGER NOT NULL,
  last_counted_at INTEGER,
  earned_at INTEGER,
  seen_at INTEGER,
  event_start INTEGER,
  member_ids TEXT,
  kind TEXT,
  title TEXT,
  makeup INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, event_id)
);
CREATE INDEX IF NOT EXISTS live_tickets_unseen ON live_tickets (player_id, earned_at, event_id)
  WHERE earned_at IS NOT NULL AND seen_at IS NULL;
"""
