"""Live broadcast calendar contract: upstream ICS sync, admin overrides, and public schedule view."""
from __future__ import annotations

from typing import Any

TIMEZONE = "Asia/Shanghai"
DEFAULT_PAST_DAYS = 7
DEFAULT_FUTURE_DAYS = 31
MAX_WINDOW_DAYS = 90

DEFAULT_MEMBERS: dict[str, dict[str, Any]] = {
    "diana": {"name": "嘉然", "characterId": "嘉然", "uid": "672328094", "roomId": "22637261"},
    "eileen": {"name": "乃琳", "characterId": "乃琳", "uid": "672342685", "roomId": "22625027"},
    "bella": {"name": "贝拉", "characterId": "贝拉", "uid": "672353429", "roomId": "22632424"},
    "fiona": {"name": "心宜", "characterId": "心宜", "uid": "3537115310721181", "roomId": "30849777"},
    "gladys": {"name": "思诺", "characterId": "思诺", "uid": "3537115310721781", "roomId": "30858592"},
    "asoul": {"name": "A-SOUL", "characterId": None, "uid": "703007996", "roomId": "22632157"},
    "ava": {"name": "向晚", "characterId": None, "uid": "672346917", "roomId": "22625025"},
    "carol": {"name": "珈乐", "characterId": None, "uid": "351609538", "roomId": "22634198"},
}
