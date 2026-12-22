"""Pydantic message models for the AsoulTappo WebSocket protocol.

See protocol/PROTOCOL.md. Room input carries counts and bounded pet animation offsets.
"""
from __future__ import annotations

from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, Field, TypeAdapter, model_validator

MAX_NICK_LEN = 24
MAX_TAP_BATCH = 500  # sanity cap per tap message


class _Msg(BaseModel):
    model_config = {"extra": "ignore"}


# ---------------- client -> server ----------------
class JoinMsg(_Msg):
    type: Literal["join"] = "join"
    room: str = Field(min_length=1, max_length=64)
    nick: str = Field(min_length=1, max_length=MAX_NICK_LEN)
    character: str = Field(default="default", max_length=32)
    # optional secret player token: the save that unlocks skins, emotes and the plate, and gives a uid
    token: Optional[str] = Field(default=None, max_length=128)
    # main-site Bearer token; wins over token once the account has a save
    accountToken: Optional[str] = Field(default=None, max_length=512)
    # name plate (a big hidden card id or a manifest `plates` id); dropped unless the save has unlocked it
    plate: Optional[str] = Field(default=None, max_length=64)
    # turns down rock-paper-scissors invites; servers before 1.2 ignore it
    dnd: bool = False
    # one of rooms.ROOM_STATUSES to show the room; anything else shows none
    status: Optional[str] = Field(default=None, max_length=16)
    # The newest motion format the client reads; a higher number than this server knows gets its newest (rooms.MOTION_VERSION).
    motionVersion: int = Field(default=1, ge=1)
    # The client can play dou dizhu: only such members can be invited to a table.
    ddz: bool = False
    # The client also queues for dou dizhu tables across rooms (with ddz); servers without the queue ignore it.
    ddzMatch: bool = False
    # The client watches dou dizhu games (with ddzMatch); servers without watching ignore it.
    ddzWatch: bool = False
    # Show this room's playlist. Becoming a listener takes a separate listen_join.
    listen: bool = Field(default=False, strict=True)
    # Join only a room that has members now, refused as room_closed otherwise (a client going back to its room on
    # start); servers before it make the room as for any join.
    onlyOpen: bool = False


class LeaveMsg(_Msg):
    type: Literal["leave"] = "leave"


class ListenJoinMsg(_Msg):
    type: Literal["listen_join"] = "listen_join"


class ListenLeaveMsg(_Msg):
    type: Literal["listen_leave"] = "listen_leave"


class ListenRequestMsg(_Msg):
    type: Literal["listen_request"] = "listen_request"
    # Keep the JSON types intact. Listen checks these after negotiation and answers with listen_error.
    performanceId: object = None
    durationMs: object = None


class ListenWithdrawMsg(_Msg):
    type: Literal["listen_withdraw"] = "listen_withdraw"
    entryId: object = None


class TapMsg(_Msg):
    type: Literal["tap"] = "tap"
    count: int = Field(ge=1, le=MAX_TAP_BATCH)


class EmoteMsg(_Msg):
    type: Literal["emote"] = "emote"
    emote: str = Field(min_length=1, max_length=32)


class PetMotion(_Msg):
    dx: float = Field(ge=-20, le=20, allow_inf_nan=False)
    dy: float = Field(ge=-20, le=20, allow_inf_nan=False)
    keyDown: bool
    left: bool
    right: bool


class MotionMsg(PetMotion):
    type: Literal["motion"] = "motion"


class PoseMsg(_Msg):
    """Quarter-pixel coordinates and keyboard/left/right button bits; omitted fields stay unchanged."""
    type: Literal["pose"] = "pose"
    x: int | None = Field(default=None, ge=-80, le=80, strict=True)
    y: int | None = Field(default=None, ge=-80, le=80, strict=True)
    b: int | None = Field(default=None, ge=0, le=7, strict=True)


_Quarter = Annotated[int, Field(ge=-80, le=80, strict=True)]


class MovesMsg(_Msg):
    """Motion version 5: the member's poses since its last message, each [ms since the first, x, y, b] in the units of
    PoseMsg, and the taps counted meanwhile."""
    type: Literal["moves"] = "moves"
    poses: list[tuple[Annotated[int, Field(ge=0, le=1000, strict=True)], _Quarter, _Quarter,
                      Annotated[int, Field(ge=0, le=7, strict=True)]]] = Field(max_length=24)
    taps: int = Field(default=0, ge=0, le=MAX_TAP_BATCH)


class MotionSubscribeMsg(_Msg):
    type: Literal["motion_subscribe"] = "motion_subscribe"
    ids: list[Annotated[str, Field(min_length=1, max_length=32)]] = Field(max_length=20)


class PokeMsg(_Msg):
    """Poke another member of the room: every member sees that pet bounce; the member poked is told who did it."""

    type: Literal["poke"] = "poke"
    id: str = Field(min_length=1, max_length=32)


class DrinkMsg(_Msg):
    """The member drank water after a reminder: the others see a cup beside that pet."""

    type: Literal["drink"] = "drink"


class ProfileMsg(_Msg):
    """Ask for a room member's profile: the showcase cards and collection progress of its save."""

    type: Literal["profile"] = "profile"
    id: str = Field(min_length=1, max_length=32)
    #: How many showcase cards the asker lays out; a client from before 1.2.5 says nothing and lays out three.
    showcase: int = Field(default=3, ge=0, le=16)
    photos: bool = False


class StateMsg(_Msg):
    """Update the displayed character, nickname, name plate ("" takes the plate off) or status ("" or one not in
    rooms.ROOM_STATUSES shows none)."""

    type: Literal["state"] = "state"
    character: Optional[str] = Field(default=None, min_length=1, max_length=32)
    nick: Optional[str] = Field(default=None, min_length=1, max_length=MAX_NICK_LEN)
    plate: Optional[str] = Field(default=None, max_length=64)
    status: Optional[str] = Field(default=None, max_length=16)

    @model_validator(mode="after")
    def _at_least_one(self) -> "StateMsg":
        if all(v is None for v in (self.character, self.nick, self.plate, self.status)):
            raise ValueError("state needs character, nick, plate or status")
        return self


class PingMsg(_Msg):
    type: Literal["ping"] = "ping"


class SetPublicMsg(_Msg):
    """Host only: list the room in GET /rooms or take it off."""

    type: Literal["set_public"] = "set_public"
    public: bool


class SetNameMsg(_Msg):
    """Host only: name the room ("" for none). Trimmed, at most rooms.ROOM_NAME_MAX characters, blocked words masked."""

    type: Literal["set_name"] = "set_name"
    name: str = Field(max_length=64)


class KickMsg(_Msg):
    """Host only: remove a member; a member with a save stays out until the room closes."""

    type: Literal["kick"] = "kick"
    id: str = Field(min_length=1, max_length=32)


Hand = Literal["rock", "paper", "scissors"]


class DndMsg(_Msg):
    """Turn rock-paper-scissors invites down (true) or let them through again."""

    type: Literal["dnd"] = "dnd"
    dnd: bool


class DuelInviteMsg(_Msg):
    """Invite another member of the room to rock-paper-scissors at one of the manifest's bets."""

    type: Literal["duel_invite"] = "duel_invite"
    id: str = Field(min_length=1, max_length=32)
    bet: int = Field(ge=1, le=10**9)


class DuelAnswerMsg(_Msg):
    type: Literal["duel_answer"] = "duel_answer"
    duel: str = Field(min_length=1, max_length=32)
    accept: bool


class DuelThrowMsg(_Msg):
    type: Literal["duel_throw"] = "duel_throw"
    duel: str = Field(min_length=1, max_length=32)
    hand: Hand


class DdzInviteMsg(_Msg):
    """Invite two other members of the room to dou dizhu at one of the economy's base stakes."""

    type: Literal["ddz_invite"] = "ddz_invite"
    ids: list[Annotated[str, Field(min_length=1, max_length=32)]] = Field(min_length=2, max_length=2)
    base: int = Field(ge=1, le=10**9)


class DdzAnswerMsg(_Msg):
    type: Literal["ddz_answer"] = "ddz_answer"
    table: str = Field(min_length=1, max_length=32)
    accept: bool


class DdzBidMsg(_Msg):
    """Bid 1 to 3 for the landlord's seat, above the bids so far; 0 passes."""

    type: Literal["ddz_bid"] = "ddz_bid"
    table: str = Field(min_length=1, max_length=32)
    bid: int = Field(ge=0, le=3)


class DdzPlayMsg(_Msg):
    """Play cards (0..53, see ddz_rules) from the hand; none passes."""

    type: Literal["ddz_play"] = "ddz_play"
    table: str = Field(min_length=1, max_length=32)
    cards: list[Annotated[int, Field(ge=0, le=53)]] = Field(max_length=20)


class DdzAutoMsg(_Msg):
    """Have the server play the seat (true) or take it back."""

    type: Literal["ddz_auto"] = "ddz_auto"
    table: str = Field(min_length=1, max_length=32)
    on: bool


class DdzAgainMsg(_Msg):
    """After a game: ask for another with the same two and the same stake."""

    type: Literal["ddz_again"] = "ddz_again"
    table: str = Field(min_length=1, max_length=32)


class DdzLeaveMsg(_Msg):
    """Walk away from the table: takes an invite back or turns it down, and in a game leaves the seat to the server."""

    type: Literal["ddz_leave"] = "ddz_leave"
    table: str = Field(min_length=1, max_length=32)


class DdzQueueMsg(_Msg):
    """Wait for a table with two saves of any room at one of the economy's base stakes; 0 stops waiting."""

    type: Literal["ddz_queue"] = "ddz_queue"
    base: int = Field(ge=0, le=10**9)


class DdzOpenMsg(_Msg):
    """Open a table in the room at one of the economy's base stakes, taking its first seat. On a dou dizhu connection:
    sit down at that stake, at the fullest public open table there or at a new hall table."""

    type: Literal["ddz_open"] = "ddz_open"
    base: int = Field(ge=1, le=10**9)


class DdzCallMsg(_Msg):
    """The opener of an open table calls a member of the room to it."""

    type: Literal["ddz_call"] = "ddz_call"
    table: str = Field(min_length=1, max_length=32)
    id: str = Field(min_length=1, max_length=32)


class DdzSitMsg(_Msg):
    """Sit down at an open table of the room (on a dou dizhu connection, at any public open table): at [seat] when it
    is empty, else at the first empty one."""

    type: Literal["ddz_sit"] = "ddz_sit"
    table: str = Field(min_length=1, max_length=32)
    seat: Optional[int] = Field(default=None, ge=0, le=2)


class DdzHelloMsg(_Msg):
    """Opens a dou dizhu connection, in no room: the same identity as `join` (the save, the nick, the pet and the
    plate, checked the same way). It queues for tables (``ddz_queue``), sits down at public open tables (``ddz_open``,
    ``ddz_sit``) and plays at the tables it sits at."""

    type: Literal["ddz_hello"] = "ddz_hello"
    nick: str = Field(min_length=1, max_length=MAX_NICK_LEN)
    character: str = Field(default="default", max_length=32)
    token: Optional[str] = Field(default=None, max_length=128)
    accountToken: Optional[str] = Field(default=None, max_length=512)
    plate: Optional[str] = Field(default=None, max_length=64)
    dnd: bool = False
    # The client shows who watches its seat: its hand may be shown to them (ddz_watchers).
    ddzWatch: bool = False


class DdzEmoteMsg(_Msg):
    """Show an emote to the other seats of the own table, in any room."""

    type: Literal["ddz_emote"] = "ddz_emote"
    table: str = Field(min_length=1, max_length=32)
    emote: str = Field(min_length=1, max_length=32)


class DdzCounterMsg(_Msg):
    """Turn the card counter on for the own seat, buying its games when the save has none left."""

    type: Literal["ddz_counter"] = "ddz_counter"
    table: str = Field(min_length=1, max_length=32)


class DdzWatchMsg(_Msg):
    """Watch a game under way, the hand of seat [seat] shown when it may be; another table or seat replaces what the
    connection watched, and an empty table stops watching."""

    type: Literal["ddz_watch"] = "ddz_watch"
    table: str = Field(max_length=32)
    seat: int = Field(default=0, ge=0, le=2)


ClientMessage = Annotated[
    Union[JoinMsg, LeaveMsg, TapMsg, MotionMsg, PoseMsg, MovesMsg, MotionSubscribeMsg, PokeMsg, DrinkMsg, ProfileMsg, EmoteMsg, StateMsg, PingMsg,
          ListenJoinMsg, ListenLeaveMsg, ListenRequestMsg, ListenWithdrawMsg,
          SetPublicMsg, SetNameMsg, KickMsg, DndMsg, DuelInviteMsg, DuelAnswerMsg, DuelThrowMsg,
          DdzInviteMsg, DdzAnswerMsg, DdzBidMsg, DdzPlayMsg, DdzAutoMsg, DdzAgainMsg, DdzLeaveMsg, DdzQueueMsg,
          DdzOpenMsg, DdzSitMsg, DdzCallMsg, DdzHelloMsg, DdzEmoteMsg, DdzCounterMsg, DdzWatchMsg],
    Field(discriminator="type"),
]
client_message_adapter: TypeAdapter = TypeAdapter(ClientMessage)


def parse_client_text(raw: str | bytes | None) -> ClientMessage:
    """A client's WebSocket text frame, read and validated in one pass; anything else (a binary frame) fails with
    ValidationError."""
    if not isinstance(raw, (str, bytes, bytearray)):
        return client_message_adapter.validate_python(None)
    return client_message_adapter.validate_json(raw)


# ---------------- server -> client ----------------
class Member(BaseModel):
    id: str
    # stable per room for players with a token (a hash of player id + room), else null
    uid: Optional[str] = None
    nick: str
    character: str
    taps: int = 0
    motion: Optional[PetMotion] = None
    # name plate worn: a big hidden card id or a manifest `plates` id, null for none
    plate: Optional[str] = None
    # one of rooms.ROOM_STATUSES, null for none; clients before it never read it
    status: Optional[str] = None
    # the member's client can play dou dizhu; clients before it never read it
    ddz: bool = False
    # the member's client queues for dou dizhu and opens tables (app/ddz.py); clients before it never read it
    ddzMatch: bool = False


class RoomInfo(BaseModel):
    """Room-wide state; clients from before 1.2 never read it."""

    host: Optional[str] = None  # member id
    public: bool = False
    # the name the host gave the room, blocked words masked; "" for none
    name: str = ""


class JoinedMsg(BaseModel):
    type: Literal["joined"] = "joined"
    room: str
    you: str
    members: list[Member]
    info: RoomInfo


class RoomInfoMsg(RoomInfo):
    """Sent to the whole room when the host or the public flag changes."""

    type: Literal["room_info"] = "room_info"


class MemberJoinedMsg(BaseModel):
    type: Literal["member_joined"] = "member_joined"
    member: Member


class MemberLeftMsg(BaseModel):
    type: Literal["member_left"] = "member_left"
    id: str


class TapBroadcast(BaseModel):
    type: Literal["tap"] = "tap"
    id: str
    count: int
    total: int  # that member's total taps in this room


class EmoteBroadcast(BaseModel):
    type: Literal["emote"] = "emote"
    id: str
    emote: str


class StateBroadcast(BaseModel):
    type: Literal["state"] = "state"
    id: str
    character: str
    nick: str
    plate: Optional[str] = None
    status: Optional[str] = None


class CollectionProgress(BaseModel):
    """[owned, total] of each kind, counted as the album does."""

    cards: tuple[int, int]
    emotes: tuple[int, int]
    skins: tuple[int, int]


class ProfileReply(BaseModel):
    """To the member who asked: member [id]'s showcase card ids, and its progress (null without a save)."""

    type: Literal["profile"] = "profile"
    id: str
    showcase: list[str]
    progress: Optional[CollectionProgress] = None


class ScratchBroadcast(BaseModel):
    """A member's scratch card paid enough shards to tell the room."""

    type: Literal["scratch"] = "scratch"
    id: str
    shards: int


class DuelInvited(BaseModel):
    """To both sides of a new invite: [from_] invited [to], who has `sec` seconds to answer."""

    model_config = {"populate_by_name": True}
    type: Literal["duel_invite"] = "duel_invite"
    duel: str
    from_: str = Field(alias="from")
    to: str
    bet: int
    prize: int
    sec: int


class DuelStarted(BaseModel):
    """To both sides: the bets are taken, round 1 has `sec` seconds."""

    type: Literal["duel_start"] = "duel_start"
    duel: str
    round: int
    sec: int


class DuelRound(BaseModel):
    """To both sides after a draw: the hands of the draw by member id, and the next round."""

    type: Literal["duel_round"] = "duel_round"
    duel: str
    round: int
    sec: int
    hands: dict[str, str]


class DuelResult(BaseModel):
    """To the whole room: who won `prize` and who lost, and the last hands by member id (null: none thrown)."""

    type: Literal["duel_result"] = "duel_result"
    duel: str
    winner: str
    loser: str
    prize: int
    hands: dict[str, Optional[str]]


class DuelOver(BaseModel):
    """To both sides: the invite or duel ended without a winner. reason: declined | timeout | gone | no_shards |
    duel_cap | idle | draws; after idle and draws both bets went back."""

    type: Literal["duel_over"] = "duel_over"
    duel: str
    reason: str


class PongMsg(BaseModel):
    type: Literal["pong"] = "pong"
    serverMs: int


class ErrorMsg(BaseModel):
    type: Literal["error"] = "error"
    # room_full | bad_message | not_joined | already_joined | locked | rate_limited | not_host | no_member |
    # host_needs_save | in_duel | no_duel | duel_* (see PROTOCOL.md)
    code: str
    message: str = ""
    # why a room_full ends the session: kicked | banned | need_save. Only room_full makes clients
    # from before 1.2 stop reconnecting, so every final refusal uses that code.
    reason: Optional[str] = None
