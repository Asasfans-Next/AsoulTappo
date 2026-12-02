import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.notice import OUTDATED_MESSAGE, RELEASE_POLICY_KEY, Notice, ReleasePolicy
from app.releases import FRESH_SECONDS, RETRY_SECONDS, STALE_SECONDS, ReleaseFeed, newest

from test_accounts import GUEST, bearer, env  # noqa: F401 (env is a fixture)

URL = "https://main.test/api/tappo/release"
FEED = {"releases": [{"version": "0.1.0-beta.7", "notes": "新版本"}, {"version": "0.1.0-beta.6", "notes": ""}],
        "checkedAt": "2026-11-07T00:00:00Z"}
ADMIN = {"X-Admin-Key": "admin-secret", "X-Admin-Actor": "release%20operator"}
POLICY = "/admin/release-policy"
BUNDLE = {"version": "1.3.2", "baseShellVersion": "1.3.1", "baseBuildId": "0123456789abcdef"}


class FakeMain:
    def __init__(self):
        self.calls = 0
        self.feed = FEED
        self.down = False
        self.error = None  # raised by the next call only

    def __call__(self, url):
        assert url == URL
        self.calls += 1
        if self.error:
            error, self.error = self.error, None
            raise error
        if self.down:
            raise OSError("unreachable")
        return self.feed


def feed_with(fake):
    clock = [0.0]
    return ReleaseFeed(URL, fake, lambda: clock[0]), clock


def test_newest_takes_the_first_release():
    assert newest(FEED) == {"version": "0.1.0-beta.7", "notes": "新版本"}
    assert newest({"releases": []}) is None
    assert newest({"releases": [{"version": "latest"}]}) is None
    assert newest([]) is None


def test_newest_skips_ota_tags():
    web = [{"version": "web-v1.3.4", "notes": "OTA"}, {"version": "web-v1.3.3"}]
    shell = {"version": "v1.3.1", "notes": "shell"}
    assert newest({"releases": [*web, shell, {"version": "v1.3.0"}]}) == {"version": "1.3.1", "notes": "shell"}
    assert newest({"releases": web}) is None


def test_feed_caches_and_retries():
    fake = FakeMain()
    feed, clock = feed_with(fake)
    assert feed.latest()["version"] == "0.1.0-beta.7"
    clock[0] = FRESH_SECONDS - 1
    feed.latest()
    assert fake.calls == 1

    fake.down = True
    clock[0] = FRESH_SECONDS
    assert feed.latest()["version"] == "0.1.0-beta.7"  # last good answer while the main site fails
    clock[0] = FRESH_SECONDS + RETRY_SECONDS - 1
    feed.latest()
    assert fake.calls == 2

    clock[0] = STALE_SECONDS + 1
    assert feed.latest() is None


def test_a_broken_response_is_retried_like_any_failure():
    import http.client

    fake = FakeMain()
    feed, clock = feed_with(fake)
    feed.latest()
    clock[0] = FRESH_SECONDS
    fake.error = http.client.IncompleteRead(b"{")  # a truncated body, which is not an OSError
    assert feed.latest()["version"] == "0.1.0-beta.7"  # the cached answer, not an exception
    clock[0] = FRESH_SECONDS + RETRY_SECONDS - 1
    feed.latest()
    assert fake.calls == 2
    clock[0] = FRESH_SECONDS + RETRY_SECONDS
    fake.feed = {"releases": [{"version": "0.1.0-beta.8", "notes": ""}]}
    assert feed.latest()["version"] == "0.1.0-beta.8"
    assert fake.calls == 3


def test_feed_without_a_first_answer():
    fake = FakeMain()
    fake.down = True
    feed, _ = feed_with(fake)
    assert feed.latest() is None


def test_release_endpoint(monkeypatch):
    fake = FakeMain()
    feed, _ = feed_with(fake)
    monkeypatch.setattr(main, "releases", feed)
    monkeypatch.setattr(main, "notice", main.Notice())
    client = TestClient(main.app)
    assert client.get("/api/client/release").json() == {
        "version": "0.1.0-beta.7", "notes": "新版本", "minVersion": None, "announcements": []}

    fake.down = True
    monkeypatch.setattr(main, "releases", feed_with(fake)[0])
    res = client.get("/api/client/release")
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "release_unavailable"


def test_a_slow_main_site_does_not_block_other_callers():
    import threading
    from app.releases import ReleaseFeed

    started, release = threading.Event(), threading.Event()
    calls = []

    def slow(url):
        calls.append(url)
        started.set()
        release.wait(5)
        return {"releases": [{"version": "0.1.0", "notes": ""}]}

    feed = ReleaseFeed("u", fetch=slow)
    t = threading.Thread(target=feed.latest)
    t.start()
    assert started.wait(5)
    # while the first caller waits on the main site, others answer at once from the (empty) cache
    assert feed.latest() is None
    release.set()
    t.join(5)
    assert feed.latest() == {"version": "0.1.0", "notes": ""}
    assert len(calls) == 1


def test_newest_accepts_tag_forms_the_client_accepts():
    for raw, want in [("v1.2.3", "1.2.3"), ("1.2.3+b5", "1.2.3"), ("v0.1.0-beta.7+ci", "0.1.0-beta.7")]:
        assert newest({"releases": [{"version": raw}]})["version"] == want
    for bad in ["1.2", "1.2.3/x", "vv1.2.3"]:
        assert newest({"releases": [{"version": bad}]}) is None


@pytest.fixture()
def policy_env(env, monkeypatch):
    monkeypatch.setattr(main, "ADMIN_KEY", ADMIN["X-Admin-Key"])
    monkeypatch.setattr(main, "notice", Notice())
    monkeypatch.setattr(main, "release_policy", ReleasePolicy())
    monkeypatch.setattr(main, "releases", feed_with(FakeMain())[0])
    return env


def test_admin_policy_is_stored_and_published_separately_from_notice(policy_env):
    client, game, *_ = policy_env
    assert client.get(POLICY).status_code == 404
    assert client.put(POLICY, json={}).status_code == 404
    assert client.get(POLICY, headers=ADMIN).json() == {"minShellVersion": "", "otaBundles": [], "otaRevoke": []}

    updated = {**BUNDLE, "version": "1.3.3", "notes": "稿" * 4000, "urgent": True,
               "urls": ["https://cdn.test/ota-manifest.json"]}
    saved = {"minShellVersion": "1.3.1", "otaBundles": [updated], "otaRevoke": ["1.3.0"]}
    requested = {**saved, "otaBundles": [BUNDLE, {**updated, "notes": updated["notes"] + " extra"}],
                 "otaRevoke": ["1.3.0", "1.3.0"]}
    response = client.put(POLICY, headers=ADMIN, json=requested)
    assert response.status_code == 200
    assert response.json() == client.get(POLICY, headers=ADMIN).json() == saved
    assert ReleasePolicy.load(game.store.setting(RELEASE_POLICY_KEY)).view() == saved
    assert main.load_release_policy(game.store).view() == saved
    entry = client.get("/admin/log", headers=ADMIN).json()["entries"][0]
    assert (entry["actor"], entry["action"], entry["detail"]["otaBundles"]) == (
        "release operator", "release_policy", ["1.3.3"])

    announced = {"minVersion": "1.3.2", "announcements": [{"id": "a", "title": "更新"}]}
    notice = client.put("/admin/notice", headers=ADMIN, json=announced).json()
    assert client.get(POLICY, headers=ADMIN).json() == saved
    assert client.get("/api/client/release").json() == {
        "version": "0.1.0-beta.7", "notes": "新版本", **notice, **saved,
    }
    assert client.put(POLICY, headers=ADMIN, json={}).json()["minShellVersion"] == ""
    assert client.get("/admin/notice", headers=ADMIN).json() == notice
    assert main.load_release_policy(game.store) == ReleasePolicy()


@pytest.mark.parametrize("body", [
    {"minShellVersion": "latest"},
    {"otaRevoke": ["latest"]},
    {"otaBundles": [{"version": "1.3.2"}]},
    {"otaBundles": [{**BUNDLE, "version": "web-v1.3.2"}]},
    {"otaBundles": [{**BUNDLE, "version": "1.3.1-ota.1"}]},
    {"otaBundles": [{**BUNDLE, "version": "1.3.1"}]},
    {"otaBundles": [{**BUNDLE, "baseShellVersion": "latest"}]},
    {"otaBundles": [{**BUNDLE, "baseBuildId": "0123"}]},
    {"otaBundles": [{**BUNDLE, "baseBuildId": "0123456789abcde/"}]},
    {"otaBundles": [{**BUNDLE, "notes": 42}]},
    {"otaBundles": [{**BUNDLE, "urgent": "true"}]},
    {"otaBundles": [{**BUNDLE, "urls": ["http://cdn.test/ota-manifest.json"]}]},
    {"otaBundles": [{**BUNDLE, "urls": ["https://"]}]},
    {"otaBundles": [{**BUNDLE, "urls": ["https://cdn.test/ota-manifest.json"] * 5}]},
])
def test_admin_policy_rejects_invalid_fields(policy_env, body):
    client, *_ = policy_env
    assert client.put(POLICY, headers=ADMIN, json=body).status_code == 422


def test_policy_keeps_latest_bases_and_revocations():
    bundles = [{**BUNDLE, "baseBuildId": f"{i:016x}"} for i in range(21)]
    revoked = [f"1.2.{i}" for i in range(51)]
    policy = ReleasePolicy(ota_bundles=bundles, ota_revoke=revoked)
    assert policy.ota_bundles == [{**bundle, "notes": "", "urgent": False} for bundle in bundles[1:]]
    assert policy.ota_revoke == revoked[1:]


@pytest.mark.parametrize(("client_version", "shell_version", "status"), [
    ("1.3.2", "1.3.1", 200),
    ("1.3.2", "1.3.0", 426),
    ("1.3.2", "invalid", 426),
    ("1.3.0", None, 426),
    ("1.3.0", " ", 426),
    ("1.3.1", None, 200),
])
def test_player_uses_shell_version_or_legacy_client_version(policy_env, client_version, shell_version, status):
    client, *_ = policy_env
    assert client.put(POLICY, headers=ADMIN, json={"minShellVersion": "1.3.1"}).status_code == 200
    headers = {"X-Player-Token": GUEST, "X-Client-Version": client_version}
    if shell_version is not None:
        headers["X-Shell-Version"] = shell_version
    response = client.get("/api/me", headers=headers)
    assert response.status_code == status
    if status == 426:
        assert response.json() == {"detail": {"code": "client_outdated", "message": OUTDATED_MESSAGE}}


def test_shell_minimum_preserves_versionless_account_reads(policy_env):
    client, *_ = policy_env
    account = bearer("tok-alice")
    assert client.post("/api/account/link", headers=account).status_code == 200
    client.put(POLICY, headers=ADMIN, json={"minShellVersion": "1.3.1"})
    assert client.get("/api/me", headers=account).status_code == 200
    assert client.get("/api/me", headers={**account, "X-Shell-Version": "1.3.0"}).status_code == 426


def test_shell_minimum_stands_in_for_an_unavailable_release_feed(policy_env, monkeypatch):
    client, *_ = policy_env
    fake = FakeMain()
    fake.down = True
    monkeypatch.setattr(main, "releases", feed_with(fake)[0])
    client.put(POLICY, headers=ADMIN, json={"minShellVersion": "1.3.1"})
    assert client.get("/api/client/release").json() == {
        "version": "1.3.1", "notes": "", "minVersion": None, "announcements": [], "minShellVersion": "1.3.1",
    }


def test_info_advertises_pack_base_when_configured(policy_env, monkeypatch):
    client, *_ = policy_env
    monkeypatch.delenv("ASOULTAPPO_PACK_BASE", raising=False)
    monkeypatch.delenv("ASOULTAPPO_CDN_BASE", raising=False)
    info = {"accountLogin": True, "mainApi": "https://main.test/api"}
    assert client.get("/api/info").json() == info
    monkeypatch.setenv("ASOULTAPPO_CDN_BASE", "https://cdn.test/tappo/")
    assert client.get("/api/info").json() == {**info, "packBase": "https://cdn.test/tappo/packs"}
    monkeypatch.setenv("ASOULTAPPO_PACK_BASE", "https://packs.test/assets/")
    assert client.get("/api/info").json() == {**info, "packBase": "https://packs.test/assets/"}


def test_dialog_notes_lose_their_heading_marks():
    from app.releases import plain
    assert plain("## 新增\n\nAulos 限定池。\n#话题 不是标题\n   ### 修复\n#") == "新增\n\nAulos 限定池。\n#话题 不是标题\n修复\n"


def test_game_notes_replace_the_release_notes_for_their_version_only(tmp_path):
    import os
    from app.releases import GameNotes
    path = tmp_path / "release-notes.json"
    notes = GameNotes(lambda: path)
    latest = {"version": "1.3.1", "notes": "## 新增\n\nAulos 限定池。"}
    # No file: the release's notes, as plain text. The feed's own answer stays as it was.
    assert notes.apply(latest) == {"version": "1.3.1", "notes": "新增\n\nAulos 限定池。"}
    assert latest["notes"].startswith("## ")

    path.write_text('{"version": "v1.3.1", "notes": "检测到外部信号。\\n她们入侵了。\\n"}', encoding="utf-8")
    assert notes.apply(latest)["notes"] == "检测到外部信号。\n她们入侵了。"
    assert notes.apply({"version": "1.3.2", "notes": "## 调整"})["notes"] == "调整"

    # Edited in place: read again without a restart.
    path.write_text('{"version": "1.3.1", "notes": "她们入侵了。"}', encoding="utf-8")
    os.utime(path, (1, 1))
    assert notes.apply(latest)["notes"] == "她们入侵了。"

    for broken in ("{", '{"version": "1.3.1"}', '{"version": "x", "notes": "a"}', "[]", '{"version": "1.3.1", "notes": " "}'):
        path.write_text(broken, encoding="utf-8")
        os.utime(path, None)
        os.utime(path, (os.path.getmtime(path) + 7, os.path.getmtime(path) + 7))
        assert notes.apply(latest)["notes"] == "新增\n\nAulos 限定池。", broken
    path.unlink()
    assert notes.apply(latest)["notes"] == "新增\n\nAulos 限定池。"


def test_release_endpoint_says_the_game_notes(monkeypatch, tmp_path):
    from app.releases import GameNotes
    fake = FakeMain()
    fake.feed = {"releases": [{"version": "v1.3.1", "notes": "## 新增\n\nAulos 限定池。"}]}
    monkeypatch.setattr(main, "releases", feed_with(fake)[0])
    monkeypatch.setattr(main, "notice", main.Notice())
    path = tmp_path / "release-notes.json"
    monkeypatch.setattr(main, "game_notes", GameNotes(lambda: path))
    client = TestClient(main.app)
    assert client.get("/api/client/release").json()["notes"] == "新增\n\nAulos 限定池。"
    path.write_text('{"version": "1.3.1", "notes": "检测到外部信号。\\n她们入侵了。"}', encoding="utf-8")
    assert client.get("/api/client/release").json() == {
        "version": "1.3.1", "notes": "检测到外部信号。\n她们入侵了。", "minVersion": None, "announcements": []}


def test_game_notes_sit_beside_the_economy_file(monkeypatch, tmp_path):
    from app.releases import game_notes_path
    monkeypatch.delenv("ASOULTAPPO_GAME_NOTES", raising=False)
    monkeypatch.setenv("ASOULTAPPO_ECONOMY", str(tmp_path / "economy.json"))
    assert game_notes_path() == tmp_path / "release-notes.json"
    monkeypatch.setenv("ASOULTAPPO_GAME_NOTES", str(tmp_path / "other.json"))
    assert game_notes_path() == tmp_path / "other.json"
