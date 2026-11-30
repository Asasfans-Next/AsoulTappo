"""Client version requirements, staged OTA bundles, and announcements.

Clients from 1.1.3 on send their version with every request (`X-Client-Version`, `?v=` on the room
socket) and read this through the update check. Earlier clients send none: with a minimum set they
are refused like any older version, which shows them an error instead of the update dialog.
"""
from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass, field
from typing import Annotated, Any

from pydantic import (
    AfterValidator, AnyHttpUrl, BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError,
    field_validator, model_validator,
)

KEY = "notice"
RELEASE_POLICY_KEY = "release_policy"
OUTDATED_MESSAGE = "当前版本过旧，请更新到最新版本"
MAX_ANNOUNCEMENTS = 20
# Same forms as `client/src/semver.ts`.
VERSION = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$")


def version_key(text: str | None) -> tuple | None:
    """Sort key of a version, a pre-release below its release; None if [text] is not a version."""
    match = VERSION.match(text.strip()) if isinstance(text, str) else None
    if not match:
        return None
    pre = match.group(4)
    # Numeric identifiers sort below alphanumeric ones, a shorter list below a longer one it starts.
    ids = tuple((0, int(p), "") if p.isdigit() else (1, 0, p) for p in pre.split(".")) if pre else ()
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)), 0 if pre else 1, ids)


@dataclass(frozen=True)
class Notice:
    min_version: str = ""
    announcements: list[dict[str, Any]] = field(default_factory=list)

    def outdated(self, version: str | None) -> bool:
        """Whether a client reporting [version] is below the minimum. No or an unreadable version is."""
        floor = version_key(self.min_version)
        if floor is None:
            return False
        have = version_key(version)
        return have is None or have < floor

    def current(self, now: float | None = None) -> list[dict[str, Any]]:
        """Announcements not past their `until` (unix seconds; absent or 0 = no end)."""
        now = time.time() if now is None else now
        return [a for a in self.announcements if not a.get("until") or a["until"] > now]

    def stamped(self, before: "Notice", now: float | None = None) -> "Notice":
        """Each announcement with `since` (unix seconds, shown to players as its date): the one [before] had for
        the same id, otherwise [now]. The server owns it, so editing an announcement keeps its date."""
        now = int(time.time()) if now is None else now
        had = {a.get("id"): a.get("since") for a in before.announcements}
        return Notice(self.min_version, [{**a, "since": had.get(a.get("id")) or now} for a in self.announcements])

    def dump(self) -> str:
        return json.dumps({"minVersion": self.min_version, "announcements": self.announcements}, ensure_ascii=False)

    @staticmethod
    def load(raw: str | None) -> "Notice":
        try:
            data = json.loads(raw) if raw else {}
        except ValueError:
            data = {}
        return Notice(str(data.get("minVersion") or ""), list(data.get("announcements") or []))


def _checked_version(text: str) -> str:
    if not VERSION.fullmatch(text):
        raise ValueError("expected a version like 1.2.3")
    return text


def _https_url(text: str) -> str:
    if not text.startswith("https://") or any(c.isspace() for c in text):
        raise ValueError("expected an HTTPS URL")
    _HTTP_URL.validate_python(text)
    return text


_HTTP_URL = TypeAdapter(AnyHttpUrl)
ReleaseVersion = Annotated[str, StringConstraints(strip_whitespace=True), AfterValidator(_checked_version)]
ManifestUrl = Annotated[str, AfterValidator(_https_url)]


class _OtaBundle(BaseModel):
    model_config = ConfigDict(strict=True)

    version: ReleaseVersion
    baseShellVersion: ReleaseVersion
    baseBuildId: str = Field(pattern=r"^[0-9A-Za-z._-]{16,128}$")
    notes: str = ""
    urgent: bool = False
    urls: list[ManifestUrl] = Field(default_factory=list, max_length=4)

    @field_validator("notes")
    @classmethod
    def _shorten_notes(cls, notes: str) -> str:
        return notes[:4000]

    @model_validator(mode="after")
    def _newer_than_base(self) -> "_OtaBundle":
        have, base = version_key(self.version), version_key(self.baseShellVersion)
        if have is None or base is None or have <= base:
            raise ValueError("OTA bundle version must be newer than baseShellVersion")
        return self


class ReleasePolicy(BaseModel):
    model_config = ConfigDict(strict=True, frozen=True, populate_by_name=True)

    min_shell_version: str = Field(default="", alias="minShellVersion")
    ota_bundles: list[dict] = Field(default_factory=list, alias="otaBundles")
    ota_revoke: list[ReleaseVersion] = Field(default_factory=list, alias="otaRevoke")

    @field_validator("min_shell_version")
    @classmethod
    def _minimum(cls, minimum: str) -> str:
        minimum = minimum.strip()
        return _checked_version(minimum) if minimum else minimum

    @field_validator("ota_bundles")
    @classmethod
    def _bundles(cls, entries: list[dict]) -> list[dict]:
        by_base = {}
        for entry in entries:
            bundle = _OtaBundle.model_validate(entry)
            key = (bundle.baseShellVersion, bundle.baseBuildId)
            by_base.pop(key, None)
            by_base[key] = bundle.model_dump(exclude={"urls"} if not bundle.urls else None)
        return list(by_base.values())[-20:]

    @field_validator("ota_revoke")
    @classmethod
    def _revoked(cls, versions: list[str]) -> list[str]:
        return list(dict.fromkeys(versions))[-50:]

    def outdated(self, version: str | None) -> bool:
        if not self.min_shell_version:
            return False
        have = version_key(version)
        return have is None or have < version_key(self.min_shell_version)

    def view(self) -> dict:
        return self.model_dump(by_alias=True)

    def dump(self) -> str:
        return self.model_dump_json(by_alias=True)

    @classmethod
    def load(cls, raw: str | None) -> ReleasePolicy:
        try:
            return cls.model_validate_json(raw) if raw else cls()
        except ValidationError:
            return cls()
