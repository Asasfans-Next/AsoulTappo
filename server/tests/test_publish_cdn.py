"""scripts/publish_cdn.py: credential detection, Cache-Control, the 多吉云 temporary key and the upload order.

Nothing here touches the network: `urlopen` and `subprocess.run` are replaced.
"""
from __future__ import annotations

import importlib.util
import io
import json
import subprocess
import sys
import urllib.parse
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "publish_cdn.py"
_spec = importlib.util.spec_from_file_location("publish_cdn", SCRIPT)
cdn = importlib.util.module_from_spec(_spec)
sys.modules.setdefault("publish_cdn", cdn)  # dataclasses look the module up while building Target
_spec.loader.exec_module(cdn)

ALL_VARS = cdn.DOGE_VARS + cdn.S3_REQUIRED + cdn.S3_OPTIONAL + ("GITHUB_OUTPUT", "CDN_PREFIX", "ASOULTAPPO_CDN_BASE")

# The 云存储客户端上传 example of 多吉云's tmp_token documentation.
TMP_TOKEN_RESPONSE = {
    "code": 200,
    "msg": "OK",
    "data": {
        "Credentials": {"accessKeyId": "AKIDtemp", "secretAccessKey": "secretTemp", "sessionToken": "tokenTemp"},
        "ExpiredAt": 1590433848,
        "Buckets": [
            {"name": "other", "s3Bucket": "s-sh-1-other-1258813047", "s3Endpoint": "https://cos.ap-shanghai.myqcloud.com"},
            {"name": "mybucket", "s3Bucket": "s-cd-1-mybucket-1258813047",
             "s3Endpoint": "https://cos.ap-chengdu.myqcloud.com"},
        ],
    },
    "cost": 0.067,
    "st": 1590426648,
}


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in ALL_VARS:
        monkeypatch.delenv(name, raising=False)


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeApi:
    def __init__(self, responses: dict[str, dict]):
        self.responses = responses
        self.requests: list = []

    def __call__(self, req, timeout=None):
        self.requests.append(req)
        path = req.full_url.removeprefix(cdn.DOGE_API)
        return FakeResponse(json.dumps(self.responses[path]).encode())


class FakeRun:
    def __init__(self, fail_on: str | None = None):
        self.calls: list[tuple[list[str], dict]] = []
        self.fail_on = fail_on

    def __call__(self, cmd, env=None, check=False):
        self.calls.append((cmd, env))
        code = 1 if self.fail_on and any(self.fail_on in part for part in cmd) else 0
        return subprocess.CompletedProcess(cmd, code)

    def destinations(self) -> list[str]:
        return [cmd[4] for cmd, _ in self.calls]


def set_doge(monkeypatch):
    monkeypatch.setenv("DOGE_ACCESS_KEY", "ak")
    monkeypatch.setenv("DOGE_SECRET_KEY", "sk")
    monkeypatch.setenv("DOGE_BUCKET", "mybucket")


def set_s3(monkeypatch):
    monkeypatch.setenv("CDN_S3_ENDPOINT", "https://s3.example.invalid")
    monkeypatch.setenv("CDN_S3_BUCKET", "bucket")
    monkeypatch.setenv("CDN_S3_ACCESS_KEY_ID", "id")
    monkeypatch.setenv("CDN_S3_SECRET_ACCESS_KEY", "secret")


@pytest.fixture
def aws_present(monkeypatch):
    monkeypatch.setattr(cdn.shutil, "which", lambda name: "/usr/bin/aws")


# --- credentials ---


def test_skips_cleanly_when_nothing_is_configured(tmp_path, monkeypatch, capsys):
    out = tmp_path / "out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    monkeypatch.setenv("DOGE_ACCESS_KEY", "")  # unset GitHub secrets arrive as empty strings
    monkeypatch.setenv("CDN_S3_BUCKET", "  ")
    run = FakeRun()
    code = cdn.main(["--if-configured", "sync-packs", "--packs-dir", str(tmp_path)], run=run)
    assert code == 0
    assert cdn.SKIP_MESSAGE in capsys.readouterr().out
    assert run.calls == []
    assert out.read_text() == "uploaded=false\n"


def test_nothing_configured_without_flag_fails(tmp_path):
    assert cdn.main(["sync-packs", "--packs-dir", str(tmp_path)], run=FakeRun()) == 2


@pytest.mark.parametrize("partial", [
    {"DOGE_ACCESS_KEY": "ak"},
    {"DOGE_ACCESS_KEY": "ak", "DOGE_SECRET_KEY": "sk"},
    {"CDN_S3_BUCKET": "b", "CDN_S3_ENDPOINT": "https://x.invalid"},
    {"CDN_S3_REGION": "auto"},
])
def test_partial_credentials_fail_even_with_if_configured(tmp_path, monkeypatch, partial):
    for key, value in partial.items():
        monkeypatch.setenv(key, value)
    with pytest.raises(cdn.ConfigError):
        cdn.configured_mode(dict(partial))
    assert cdn.main(["--if-configured", "sync-packs", "--packs-dir", str(tmp_path)], run=FakeRun()) == 2


def test_mode_prefers_doge_and_falls_back_to_s3():
    doge = {"DOGE_ACCESS_KEY": "a", "DOGE_SECRET_KEY": "b", "DOGE_BUCKET": "c"}
    s3 = {"CDN_S3_ENDPOINT": "e", "CDN_S3_BUCKET": "b", "CDN_S3_ACCESS_KEY_ID": "i", "CDN_S3_SECRET_ACCESS_KEY": "s"}
    assert cdn.configured_mode({**doge, **s3}) == "doge"
    assert cdn.configured_mode(s3) == "s3"
    assert cdn.configured_mode({}) is None


# --- Cache-Control ---


@pytest.mark.parametrize("rel,expected", [
    ("shell/v1.3.1/AsoulTappo_1.3.1_x64-setup.exe", cdn.IMMUTABLE),
    ("shell/v1.3.1/AsoulTappo_1.3.1_x64-setup.exe.sig", cdn.IMMUTABLE),
    ("shell/v1.3.1/AsoulTappo_1.3.1_universal.app.tar.gz", cdn.IMMUTABLE),
    ("shell/v1.3.1/latest.json", cdn.SHORT),
    ("ota/v1.3.1-ota.1/ota-bundle.tar.gz", cdn.IMMUTABLE),
    ("ota/v1.3.1-ota.1/ota-manifest.json", cdn.SHORT),
    ("ota/v1.3.1-ota.1/ota-manifest.json.sig", cdn.SHORT),
    ("packs/index.json", cdn.SHORT),
    ("packs/manifest.json", cdn.SHORT),
    ("packs/cards/bloom/c1700742793002.webp", cdn.MEDIA),
    ("packs/themes/beila-kira/idle.mp4", cdn.MEDIA),
])
def test_cache_control(rel, expected):
    assert cdn.cache_control(rel) == expected


# --- 多吉云 API ---


def test_doge_sign_matches_the_documented_example():
    # 多吉云 API 验证机制: "/auth/upload.json?filename=a.mp4" + "\n" + "" signed with MY_SECRET_KEY.
    assert cdn.doge_sign("MY_SECRET_KEY", "/auth/upload.json?filename=a.mp4", "") == \
        "bf5ec167c882d6ffa8afa4a1d2c2ed8d622beadf"


def test_tmp_token_picks_the_named_bucket():
    target = cdn.parse_tmp_token(TMP_TOKEN_RESPONSE["data"], "mybucket")
    assert target.bucket == "s-cd-1-mybucket-1258813047"
    assert target.endpoint == "https://cos.ap-chengdu.myqcloud.com"
    assert target.region == "ap-chengdu"
    assert (target.access_key_id, target.secret_access_key, target.session_token) == \
        ("AKIDtemp", "secretTemp", "tokenTemp")


def test_tmp_token_without_the_bucket_fails():
    with pytest.raises(cdn.CdnError, match="missing"):
        cdn.parse_tmp_token(TMP_TOKEN_RESPONSE["data"], "missing")


def test_tmp_token_request_is_signed_and_scoped(monkeypatch):
    set_doge(monkeypatch)
    api = FakeApi({"/auth/tmp_token.json": TMP_TOKEN_RESPONSE})
    cdn.doge_target(dict(cdn.os.environ), "tappo", api)
    req = api.requests[0]
    body = req.data.decode()
    assert json.loads(body) == {"channel": "OSS_UPLOAD", "scopes": ["mybucket:tappo/*"], "ttl": 7200}
    assert req.get_header("Authorization") == "TOKEN ak:" + cdn.doge_sign("sk", "/auth/tmp_token.json", body)
    assert req.get_header("Content-type") == "application/json"


def test_api_error_code_raises():
    api = FakeApi({"/auth/tmp_token.json": {"code": 403, "msg": "ERROR_UNAUTHORIZED"}})
    with pytest.raises(cdn.CdnError, match="403"):
        cdn.doge_call("ak", "sk", "/auth/tmp_token.json", "{}", "application/json", api)


def test_region_from_endpoint():
    assert cdn.region_from_endpoint("https://cos.ap-shanghai.myqcloud.com") == "ap-shanghai"
    assert cdn.region_from_endpoint("https://s3.example.invalid") == "automatic"


# --- uploads ---


def make_shell(tmp_path: Path) -> tuple[Path, Path]:
    shell = tmp_path / "shell"
    shell.mkdir()
    for name in ("AsoulTappo_1.3.1_x64-setup.exe", "AsoulTappo_1.3.1_x64-setup.exe.sig",
                 "AsoulTappo_1.3.1_universal.dmg", "AsoulTappo_1.3.1_universal.app.tar.gz",
                 "AsoulTappo_1.3.1_universal.app.tar.gz.sig"):
        (shell / name).write_bytes(b"x")
    manifest = tmp_path / "latest.cdn.json"
    manifest.write_text(json.dumps({"version": "1.3.1", "notes": "", "platforms": {}}))
    return shell, manifest


def test_upload_shell_in_doge_mode(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    shell, manifest = make_shell(tmp_path)
    api = FakeApi({"/auth/tmp_token.json": TMP_TOKEN_RESPONSE, "/cdn/refresh/add.json": {"code": 200, "data": {}}})
    run = FakeRun()
    code = cdn.main(["--cdn-base", "https://cdn.example.invalid/tappo", "upload-shell", "--version", "v1.3.1",
                     "--artifacts-dir", str(shell), "--manifest", str(manifest)], run=run, opener=api)
    assert code == 0
    dests = run.destinations()
    base = "s3://s-cd-1-mybucket-1258813047/tappo/shell/v1.3.1/"
    assert dests[-1] == base + "latest.json"
    assert set(dests[:-1]) == {base + p.name for p in shell.iterdir()}
    # every signature after the file it signs
    assert dests.index(base + "AsoulTappo_1.3.1_x64-setup.exe") < dests.index(base + "AsoulTappo_1.3.1_x64-setup.exe.sig")
    cmd, env = run.calls[0]
    assert env["AWS_SESSION_TOKEN"] == "tokenTemp" and env["AWS_DEFAULT_REGION"] == "ap-chengdu"
    assert "tokenTemp" not in " ".join(cmd) and "secretTemp" not in " ".join(cmd)
    assert cmd[cmd.index("--endpoint-url") + 1] == "https://cos.ap-chengdu.myqcloud.com"
    last_cmd = run.calls[-1][0]
    assert last_cmd[last_cmd.index("--cache-control") + 1] == cdn.SHORT
    first_cmd = run.calls[0][0]
    assert first_cmd[first_cmd.index("--cache-control") + 1] == cdn.IMMUTABLE
    refresh = api.requests[-1]
    assert refresh.full_url.endswith("/cdn/refresh/add.json")
    form = urllib.parse.parse_qs(refresh.data.decode())
    assert form["rtype"] == ["url"]
    assert json.loads(form["urls"][0]) == ["https://cdn.example.invalid/tappo/shell/v1.3.1/latest.json"]
    assert out.read_text() == "uploaded=true\n"


def test_upload_shell_refuses_a_manifest_for_another_version(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    shell, manifest = make_shell(tmp_path)
    run = FakeRun()
    code = cdn.main(["upload-shell", "--version", "1.3.2", "--artifacts-dir", str(shell), "--manifest", str(manifest)],
                    run=run)
    assert code == 2 and run.calls == []


def test_upload_ota_order_and_s3_mode(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    for name in cdn.OTA_FILES:
        (tmp_path / name).write_bytes(b"x")
    run = FakeRun()
    assert cdn.main(["upload-ota", "--version", "1.3.1-ota.1", "--dir", str(tmp_path)], run=run) == 0
    assert run.destinations() == [f"s3://bucket/tappo/ota/v1.3.1-ota.1/{n}" for n in
                                  ("ota-bundle.tar.gz", "ota-manifest.json.sig", "ota-manifest.json")]
    cmd, env = run.calls[0]
    assert cmd[cmd.index("--content-type") + 1] == "application/gzip"
    assert env["AWS_DEFAULT_REGION"] == "auto" and "AWS_SESSION_TOKEN" not in env


def test_upload_ota_missing_file_fails(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    (tmp_path / "ota-bundle.tar.gz").write_bytes(b"x")
    assert cdn.main(["--if-configured", "upload-ota", "--version", "1.3.1-ota.1", "--dir", str(tmp_path)],
                    run=FakeRun()) == 2


def test_failed_upload_exits_non_zero(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    for name in cdn.OTA_FILES:
        (tmp_path / name).write_bytes(b"x")
    run = FakeRun(fail_on="ota-manifest.json.sig")
    assert cdn.main(["upload-ota", "--version", "1.3.1-ota.1", "--dir", str(tmp_path)], run=run) == 1
    assert not any(d.endswith("/ota-manifest.json") for d in run.destinations())


def test_sync_packs_uploads_indexes_last(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    packs = tmp_path / "packs"
    (packs / "cards").mkdir(parents=True)
    (packs / "cards" / "a.webp").write_bytes(b"x")
    (packs / "index.json").write_text("{}")
    (packs / "manifest.json").write_text("{}")
    run = FakeRun()
    assert cdn.main(["sync-packs", "--packs-dir", str(packs)], run=run) == 0
    tree, *indexes = [cmd for cmd, _ in run.calls]
    assert "--recursive" in tree
    assert tree[tree.index("--cache-control") + 1] == cdn.MEDIA
    assert ["--exclude", "index.json"] == tree[tree.index("--exclude"):tree.index("--exclude") + 2]
    assert [c[4] for c in indexes] == ["s3://bucket/tappo/packs/index.json", "s3://bucket/tappo/packs/manifest.json"]
    assert all(c[c.index("--cache-control") + 1] == cdn.SHORT for c in indexes)
