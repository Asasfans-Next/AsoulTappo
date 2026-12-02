"""scripts/publish_cdn.py: credential detection, Cache-Control, the 多吉云 temporary key, the upload order, and the
refresh, read-back and prefetch that follow an upload in 多吉云 mode.

Nothing here touches the network: `urlopen`, `subprocess.run` and `time.sleep` are replaced.
"""
from __future__ import annotations

import importlib.util
import io
import json
import subprocess
import sys
import urllib.error
import urllib.parse
from collections import Counter
from hashlib import sha256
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
    def __init__(self, fail_on: str | None = None, fails: int | None = None):
        self.calls: list[tuple[list[str], dict]] = []
        self.configs: list[str | None] = []
        self.fail_on = fail_on
        # How many matching calls fail before the rest succeed; None: all of them.
        self.fails = fails

        # For each recursive copy: relative path -> bytes of the directory it copied, read at the time.
        self.trees: list[dict[str, bytes]] = []

    def __call__(self, cmd, env=None, check=False):
        self.calls.append((cmd, env))
        # the config file only exists while the command runs
        self.configs.append(Path(env["AWS_CONFIG_FILE"]).read_text() if env and "AWS_CONFIG_FILE" in env else None)
        if "--recursive" in cmd:
            root = Path(cmd[3])
            self.trees.append({f.relative_to(root).as_posix(): f.read_bytes() for f in root.rglob("*") if f.is_file()})
        code = 1 if self.fail_on and any(self.fail_on in part for part in cmd) else 0
        if code and self.fails is not None:
            if self.fails <= 0:
                code = 0
            self.fails -= 1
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
    assert out.read_text() == "uploaded=false\nverified=false\n"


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
    ("shell/v1.3.1/0123456789abcdef/AsoulTappo_1.3.1_x64-setup.exe", cdn.IMMUTABLE),
    ("shell/v1.3.1/0123456789abcdef/AsoulTappo_1.3.1_universal.app.tar.gz", cdn.IMMUTABLE),
    ("shell/v1.3.1/latest.json", cdn.SHORT),
    ("ota/v1.3.1-ota.1/ota-bundle-0123456789abcdef.tar.gz", cdn.IMMUTABLE),
    ("ota/v1.3.1-ota.1/ota-manifest.json", cdn.SHORT),
    ("ota/v1.3.1-ota.1/ota-manifest.json.sig", cdn.SHORT),
    ("packs/0123abcd/index.json", cdn.IMMUTABLE),
    ("packs/4c728bbd/cards/bloom/c1700742793002.webp", cdn.IMMUTABLE),
    ("other.json", cdn.SHORT),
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


CDN_BASE = "https://cdn.example.invalid/tappo"
SHELL_NAMES = ("AsoulTappo_1.3.1_x64-setup.exe", "AsoulTappo_1.3.1_x64-setup.exe.sig",
               "AsoulTappo_1.3.1_universal.dmg", "AsoulTappo_1.3.1_universal.app.tar.gz",
               "AsoulTappo_1.3.1_universal.app.tar.gz.sig")
OTA_VERSION = "1.3.1-ota.1"


def cid(path: Path, n: int = 16) -> str:
    return sha256(path.read_bytes()).hexdigest()[:n]


def shell_rel(shell: Path, name: str) -> str:
    return f"shell/v1.3.1/{cid(shell / name)}/{name}"


def make_shell(tmp_path: Path, base: str = CDN_BASE) -> tuple[Path, Path]:
    shell = tmp_path / "shell"
    shell.mkdir(parents=True)
    for i, name in enumerate(SHELL_NAMES):
        (shell / name).write_bytes(name.encode() * (i + 1))
    manifest = tmp_path / "latest.cdn.json"
    manifest.write_text(json.dumps({"version": "1.3.1", "notes": "", "platforms": {
        "windows-x86_64": {"signature": "sigw", "url": cdn.cdn_url(base, shell_rel(shell, SHELL_NAMES[0]))},
        "darwin-aarch64": {"signature": "sigm", "url": cdn.cdn_url(base, shell_rel(shell, SHELL_NAMES[3]))},
    }}))
    return shell, manifest


def shell_files_by_rel(shell: Path, manifest: Path) -> dict[str, Path]:
    files = {shell_rel(shell, name): shell / name for name in SHELL_NAMES if not name.endswith(".sig")}
    files["shell/v1.3.1/latest.json"] = manifest
    return files


def make_ota(folder: Path, archive: bytes = b"bundle bytes", version: str = OTA_VERSION) -> dict[str, Path]:
    """An OTA output folder as scripts/ota_bundle.py writes it; returns rel -> local in upload order."""
    folder.mkdir(parents=True, exist_ok=True)
    digest = sha256(archive).hexdigest()
    name = f"ota-bundle-{digest[:16]}.tar.gz"
    (folder / name).write_bytes(archive)
    (folder / "ota-manifest.json").write_text(json.dumps({
        "kind": "asoultappo.ota.v1", "bundleVersion": version,
        "archive": {"name": name, "sha256": digest, "size": len(archive)}, "files": {}}))
    (folder / "ota-manifest.json.sig").write_text("signature")
    return {f"ota/v{version}/{n}": folder / n for n in (name, "ota-manifest.json.sig", "ota-manifest.json")}


PACK_FILES = {"cards/a.webp": b"card a", "themes/x/idle.mp4": b"idle video"}


def make_packs(tmp_path: Path, files: dict[str, bytes] = PACK_FILES) -> tuple[Path, Path, str]:
    """assets-packs with its index, and the client's pack-hashes.json; returns (packs, hashes, index id)."""
    packs = tmp_path / "packs"
    for path, data in files.items():
        (packs / path).parent.mkdir(parents=True, exist_ok=True)
        (packs / path).write_bytes(data)
    index = {"version": 1, "packs": [{"id": "all", "files": [
        {"path": path, "size": len(data), "sha256": sha256(data).hexdigest()} for path, data in files.items()]}]}
    (packs / "index.json").write_text(json.dumps(index))
    (packs / "manifest.json").write_text('{"cards": []}')
    index_id = cid(packs / "index.json", 8)
    hashes = tmp_path / "pack-hashes.json"
    hashes.write_text(json.dumps({**{p: sha256(d).hexdigest()[:8] for p, d in files.items()}, "index.json": index_id}))
    return packs, hashes, index_id


class FakeNet:
    """多吉云 API calls answer from `api` (a list answers in turn, its last entry repeating); CDN reads answer from
    `served`: url -> list of (status, headers, body), one per read, the last repeating."""

    def __init__(self, api: dict, served: dict | None = None):
        self.api = api
        self.served = served or {}
        self.requests: list = []
        self.reads: Counter = Counter()

    def __call__(self, req, timeout=None):
        self.requests.append(req)
        url = req.full_url
        if url.startswith(cdn.DOGE_API):
            answer = self.api[url.removeprefix(cdn.DOGE_API)]
            if isinstance(answer, list):
                answer = answer.pop(0) if len(answer) > 1 else answer[0]
            return FakeResponse(json.dumps(answer).encode())
        answers = self.served[url]
        status, headers, body = answers[min(self.reads[url], len(answers) - 1)]
        self.reads[url] += 1
        if status not in (200, 206):
            raise urllib.error.HTTPError(url, status, "error", None, None)
        res = FakeResponse(body if req.get_method() == "GET" else b"")
        res.headers = headers
        res.status = status
        return res

    def api_calls(self, path: str) -> list[dict]:
        return [urllib.parse.parse_qs(r.data.decode()) for r in self.requests if r.full_url == cdn.DOGE_API + path]

    def cdn_reads(self) -> dict[str, str]:
        return {r.full_url: r.get_method() for r in self.requests if not r.full_url.startswith(cdn.DOGE_API)}


def served_right(local: Path) -> tuple[int, dict, bytes]:
    body = local.read_bytes()
    return 200, {"Access-Control-Allow-Origin": "*", "Content-Length": str(len(body))}, body


def serve(files: dict[str, Path], base: str = CDN_BASE) -> dict:
    return {cdn.cdn_url(base, rel): [served_right(local)] for rel, local in files.items()}


OK = {"code": 200, "msg": "OK", "data": {}}


def doge_api(**extra) -> dict:
    return {"/auth/tmp_token.json": TMP_TOKEN_RESPONSE, "/cdn/refresh/add.json": OK, **extra}


def no_sleep(seconds):
    pass


def test_upload_shell_in_doge_mode(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    shell, manifest = make_shell(tmp_path)
    files = shell_files_by_rel(shell, manifest)
    net = FakeNet(doge_api(), serve(files))
    run = FakeRun()
    code = cdn.main(["--cdn-base", CDN_BASE, "upload-shell", "--version", "v1.3.1",
                     "--artifacts-dir", str(shell), "--manifest", str(manifest)], run=run, opener=net, sleep=no_sleep)
    assert code == 0
    bucket = "s3://s-cd-1-mybucket-1258813047/tappo/"
    # each installer and bundle under a directory named after its content, no signatures, latest.json last
    dests = run.destinations()
    assert dests[-1] == bucket + "shell/v1.3.1/latest.json"
    assert sorted(dests[:-1]) == sorted(bucket + rel for rel in files if not rel.endswith("latest.json"))
    assert not any(d.endswith(".sig") for d in dests)
    cmd, env = run.calls[0]
    assert env["AWS_SESSION_TOKEN"] == "tokenTemp" and env["AWS_DEFAULT_REGION"] == "ap-chengdu"
    assert "tokenTemp" not in " ".join(cmd) and "secretTemp" not in " ".join(cmd)
    assert cmd[cmd.index("--endpoint-url") + 1] == "https://cos.ap-chengdu.myqcloud.com"
    # COS refuses path-style requests, which the CLI sends to an --endpoint-url unless told otherwise
    assert all("addressing_style = virtual" in config for config in run.configs)
    assert not Path(env["AWS_CONFIG_FILE"]).exists()
    assert cmd[cmd.index("--cache-control") + 1] == cdn.IMMUTABLE
    last_cmd = run.calls[-1][0]
    assert last_cmd[last_cmd.index("--cache-control") + 1] == cdn.SHORT
    refresh, prefetch = net.api_calls("/cdn/refresh/add.json")
    assert refresh["rtype"] == ["url"]
    assert set(json.loads(refresh["urls"][0])) == set(serve(files))
    # every URL was read back: latest.json whole, the rest by length
    reads = net.cdn_reads()
    assert set(reads) == set(serve(files))
    assert reads[f"{CDN_BASE}/shell/v1.3.1/latest.json"] == "GET"
    assert reads[cdn.cdn_url(CDN_BASE, shell_rel(shell, "AsoulTappo_1.3.1_universal.dmg"))] == "HEAD"
    # only the installers and bundles are prefetched, after the check
    assert prefetch["rtype"] == ["prefetch"]
    assert set(json.loads(prefetch["urls"][0])) == set(serve(files)) - {f"{CDN_BASE}/shell/v1.3.1/latest.json"}
    assert out.read_text() == "uploaded=true\nverified=true\n"


def test_a_rebuild_of_the_same_version_gets_new_urls(tmp_path):
    first, _ = make_shell(tmp_path / "a")
    second, _ = make_shell(tmp_path / "b")
    (second / SHELL_NAMES[0]).write_bytes(b"rebuilt")
    assert shell_rel(first, SHELL_NAMES[0]) != shell_rel(second, SHELL_NAMES[0])
    assert shell_rel(first, SHELL_NAMES[2]) == shell_rel(second, SHELL_NAMES[2])


@pytest.mark.parametrize("edit,message", [
    (lambda m, shell: m["platforms"].clear(), "no platforms"),
    (lambda m, shell: m["platforms"]["windows-x86_64"].update(
        url=cdn.cdn_url("https://other.invalid/tappo", shell_rel(shell, SHELL_NAMES[0]))), "not the CDN path"),
    # the layout before content directories: a rebuild would reuse the URL
    (lambda m, shell: m["platforms"]["windows-x86_64"].update(
        url=f"{CDN_BASE}/shell/v1.3.1/{SHELL_NAMES[0]}"), "not the CDN path"),
    (lambda m, shell: m["platforms"]["windows-x86_64"].update(
        url=f"{CDN_BASE}/shell/v1.3.1/{'0' * 16}/{SHELL_NAMES[0]}"), "not the CDN path"),
    (lambda m, shell: m["platforms"]["windows-x86_64"].update(
        url=cdn.cdn_url(CDN_BASE, shell_rel(shell, SHELL_NAMES[1]))), "not the CDN path"),
    (lambda m, shell: m["platforms"]["darwin-aarch64"].update(signature=""), "no signature"),
])
def test_upload_shell_refuses_a_manifest_that_points_elsewhere(tmp_path, monkeypatch, aws_present, capsys, edit,
                                                                message):
    set_doge(monkeypatch)
    shell, manifest = make_shell(tmp_path)
    data = json.loads(manifest.read_text())
    edit(data, shell)
    manifest.write_text(json.dumps(data))
    run = FakeRun()
    code = cdn.main(["--cdn-base", CDN_BASE, "upload-shell", "--version", "1.3.1", "--artifacts-dir", str(shell),
                     "--manifest", str(manifest)], run=run, opener=FakeNet(doge_api()), sleep=no_sleep)
    assert code == 2 and run.calls == []
    assert message in capsys.readouterr().err


def test_check_waits_for_a_stale_copy_to_go(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    shell, manifest = make_shell(tmp_path)
    files = shell_files_by_rel(shell, manifest)
    served = serve(files)
    exe = cdn.cdn_url(CDN_BASE, shell_rel(shell, SHELL_NAMES[0]))
    latest = f"{CDN_BASE}/shell/v1.3.1/latest.json"
    served[exe] = [(404, {}, b""), served[exe][0]]
    served[latest] = [(200, {"Access-Control-Allow-Origin": "*"}, b"{}"), (404, {}, b""), served[latest][0]]
    slept = []
    net = FakeNet(doge_api(), served)
    code = cdn.main(["--cdn-base", CDN_BASE, "upload-shell", "--version", "1.3.1", "--artifacts-dir", str(shell),
                     "--manifest", str(manifest)], run=FakeRun(), opener=net, sleep=slept.append)
    assert code == 0
    assert slept == [cdn.VERIFY_WAIT_S, cdn.VERIFY_WAIT_S]
    assert net.reads[exe] == 2 and net.reads[latest] == 3
    # files right on the first read are not read again
    assert net.reads[cdn.cdn_url(CDN_BASE, shell_rel(shell, "AsoulTappo_1.3.1_universal.dmg"))] == 1
    assert out.read_text().endswith("verified=true\n")


@pytest.mark.parametrize("bad", [
    (200, {"Content-Length": "1"}, b""),                                  # no CORS header
    (200, {"Access-Control-Allow-Origin": "https://x", "Content-Length": "1"}, b""),
    (200, {"Access-Control-Allow-Origin": "*", "Content-Length": "1"}, b""),  # cut short
    (200, {"Access-Control-Allow-Origin": "*"}, b""),                     # no length
    (403, {}, b""),
])
def test_check_that_never_passes_fails_without_prefetch(tmp_path, monkeypatch, aws_present, capsys, bad):
    set_doge(monkeypatch)
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    shell, manifest = make_shell(tmp_path)
    served = serve(shell_files_by_rel(shell, manifest))
    exe = cdn.cdn_url(CDN_BASE, shell_rel(shell, SHELL_NAMES[0]))
    served[exe] = [bad]
    net = FakeNet(doge_api(), served)
    slept = []
    code = cdn.main(["--cdn-base", CDN_BASE, "upload-shell", "--version", "1.3.1", "--artifacts-dir", str(shell),
                     "--manifest", str(manifest)], run=FakeRun(), opener=net, sleep=slept.append)
    assert code == 1
    heads = [r for r in net.requests if r.full_url == exe and r.get_method() == "HEAD"]
    assert len(slept) == cdn.VERIFY_ROUNDS - 1 and len(heads) == cdn.VERIFY_ROUNDS
    assert [c["rtype"] for c in net.api_calls("/cdn/refresh/add.json")] == [["url"]]
    assert exe in capsys.readouterr().out
    assert out.read_text() == "uploaded=true\nverified=false\n"


def test_a_latest_json_with_other_bytes_is_not_accepted(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    shell, manifest = make_shell(tmp_path)
    served = serve(shell_files_by_rel(shell, manifest))
    latest = f"{CDN_BASE}/shell/v1.3.1/latest.json"
    served[latest] = [(200, {"Access-Control-Allow-Origin": "*"}, manifest.read_bytes() + b" ")]
    code = cdn.main(["--cdn-base", CDN_BASE, "upload-shell", "--version", "1.3.1", "--artifacts-dir", str(shell),
                     "--manifest", str(manifest)], run=FakeRun(), opener=FakeNet(doge_api(), served), sleep=no_sleep)
    assert code == 1


def test_upload_ota_in_doge_mode(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    files = make_ota(tmp_path / "ota-out")
    net = FakeNet(doge_api(), serve(files))
    run = FakeRun()
    assert cdn.main(["--cdn-base", CDN_BASE, "upload-ota", "--version", OTA_VERSION, "--dir", str(tmp_path / "ota-out")],
                    run=run, opener=net, sleep=no_sleep) == 0
    bucket = "s3://s-cd-1-mybucket-1258813047/tappo/"
    assert run.destinations() == [bucket + rel for rel in files]
    cache = [cmd[cmd.index("--cache-control") + 1] for cmd, _ in run.calls]
    assert cache == [cdn.IMMUTABLE, cdn.SHORT, cdn.SHORT]
    refresh, prefetch = net.api_calls("/cdn/refresh/add.json")
    assert set(json.loads(refresh["urls"][0])) == set(serve(files))
    assert json.loads(prefetch["urls"][0]) == [cdn.cdn_url(CDN_BASE, next(iter(files)))]
    assert out.read_text() == "uploaded=true\nverified=true\n"


@pytest.mark.parametrize("edit,message", [
    (lambda m: m["archive"].update(name="ota-bundle.tar.gz"), "does not carry its SHA-256"),
    (lambda m: m["archive"].update(sha256="0" * 64), "does not carry its SHA-256"),
    (lambda m: m["archive"].update(size=1), "does not match"),
    (lambda m: m.update(bundleVersion="1.3.1-ota.2"), "not 1.3.1-ota.1"),
    (lambda m: m.pop("archive"), "no usable archive"),
])
def test_upload_ota_refuses_an_archive_not_named_by_its_content(tmp_path, monkeypatch, aws_present, capsys, edit,
                                                                 message):
    set_s3(monkeypatch)
    make_ota(tmp_path)
    data = json.loads((tmp_path / "ota-manifest.json").read_text())
    edit(data)
    (tmp_path / "ota-manifest.json").write_text(json.dumps(data))
    run = FakeRun()
    assert cdn.main(["upload-ota", "--version", OTA_VERSION, "--dir", str(tmp_path)], run=run) == 2
    assert run.calls == []
    assert message in capsys.readouterr().err


def test_upload_ota_missing_file_fails(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    files = make_ota(tmp_path)
    for local in list(files.values())[:2]:
        local.unlink()
        assert cdn.main(["--if-configured", "upload-ota", "--version", OTA_VERSION, "--dir", str(tmp_path)],
                        run=FakeRun()) == 2


def test_refresh_is_retried_and_its_failure_is_an_error(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    files = make_ota(tmp_path)
    bad = {"code": 500, "msg": "busy"}
    args = ["--cdn-base", CDN_BASE, "upload-ota", "--version", OTA_VERSION, "--dir", str(tmp_path)]

    net = FakeNet(doge_api(**{"/cdn/refresh/add.json": [bad, bad, OK]}), serve(files))
    assert cdn.main(args, run=FakeRun(), opener=net, sleep=no_sleep) == 0
    calls = net.api_calls("/cdn/refresh/add.json")
    assert [c["rtype"] for c in calls] == [["url"]] * 3 + [["prefetch"]]

    net = FakeNet(doge_api(**{"/cdn/refresh/add.json": [bad]}), serve(files))
    assert cdn.main(args, run=FakeRun(), opener=net, sleep=no_sleep) == 1
    assert len(net.api_calls("/cdn/refresh/add.json")) == cdn.REFRESH_ATTEMPTS
    assert net.cdn_reads() == {}


def test_failed_prefetch_only_warns(tmp_path, monkeypatch, aws_present, capsys):
    set_doge(monkeypatch)
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    files = make_ota(tmp_path)
    net = FakeNet(doge_api(**{"/cdn/refresh/add.json": [OK, {"code": 400, "msg": "quota"}]}), serve(files))
    assert cdn.main(["--cdn-base", CDN_BASE, "upload-ota", "--version", OTA_VERSION, "--dir", str(tmp_path)],
                    run=FakeRun(), opener=net, sleep=no_sleep) == 0
    assert "::warning::CDN prefetch failed" in capsys.readouterr().out
    assert out.read_text() == "uploaded=true\nverified=true\n"


def test_failed_upload_exits_non_zero_before_the_manifest(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    make_ota(tmp_path)
    run = FakeRun(fail_on="ota-manifest.json.sig")
    slept: list[float] = []
    assert cdn.main(["upload-ota", "--version", OTA_VERSION, "--dir", str(tmp_path)], run=run, sleep=slept.append) == 1
    assert not any(d.endswith("/ota-manifest.json") for d in run.destinations())
    # tried three times, with the pauses between
    assert sum(d.endswith("/ota-manifest.json.sig") for d in run.destinations()) == 3
    assert slept == list(cdn.RETRY_PAUSES)


def test_a_failed_copy_is_tried_again_and_large_files_go_two_small_parts_at_a_time(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    make_ota(tmp_path)
    run = FakeRun(fail_on="ota-bundle-", fails=2)
    slept: list[float] = []
    assert cdn.main(["upload-ota", "--version", OTA_VERSION, "--dir", str(tmp_path)], run=run, sleep=slept.append) == 0
    bundle = [i for i, d in enumerate(run.destinations()) if "/ota-bundle-" in d]
    assert len(bundle) == 3 and slept == list(cdn.RETRY_PAUSES)
    assert run.destinations()[-1].endswith("/ota-manifest.json")
    for config in run.configs:
        assert "max_concurrent_requests = 2" in config and "multipart_chunksize = 5MB" in config
        assert "preferred_transfer_client = classic" in config


def test_a_tree_of_small_files_keeps_the_default_concurrency(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    packs, hashes, _ = make_packs(tmp_path)
    run = FakeRun()
    assert cdn.main(["sync-packs", "--packs-dir", str(packs), "--client-hashes", str(hashes)], run=run) == 0
    tree_config = next(c for (cmd, _), c in zip(run.calls, run.configs) if "--recursive" in cmd)
    assert "max_concurrent_requests" not in tree_config


def test_sync_packs_stages_content_paths_and_uploads_the_index_last(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    packs, hashes, index_id = make_packs(tmp_path)
    run = FakeRun()
    assert cdn.main(["sync-packs", "--packs-dir", str(packs), "--client-hashes", str(hashes)], run=run) == 0
    tree, index = [cmd for cmd, _ in run.calls]
    assert "--recursive" in tree and tree[4] == "s3://bucket/tappo/packs/"
    assert tree[tree.index("--cache-control") + 1] == cdn.IMMUTABLE
    assert run.trees == [{f"{sha256(data).hexdigest()[:8]}/{path}": data for path, data in PACK_FILES.items()}]
    assert index[4] == f"s3://bucket/tappo/packs/{index_id}/index.json"
    assert index[index.index("--cache-control") + 1] == cdn.IMMUTABLE
    # nothing is left at fixed pack URLs, and the staging directory is gone
    assert not any(d.endswith(("packs/index.json", "packs/manifest.json")) for d in run.destinations())
    assert not list(tmp_path.glob("packs-*"))


def pack_urls():
    return [cdn.cdn_url(CDN_BASE, f"packs/{sha256(data).hexdigest()[:8]}/{path}") for path, data in PACK_FILES.items()]


def test_sync_packs_in_doge_mode_checks_the_index_and_prefetches_the_files(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    packs, hashes, index_id = make_packs(tmp_path)
    files = {f"packs/{index_id}/index.json": packs / "index.json"}
    served = serve(files)
    index = cdn.cdn_url(CDN_BASE, f"packs/{index_id}/index.json")
    served[index] = [(404, {}, b""), served[index][0]]  # a 404 cached before the upload
    net = FakeNet(doge_api(), served)
    assert cdn.main(["--cdn-base", CDN_BASE, "sync-packs", "--packs-dir", str(packs), "--client-hashes", str(hashes)],
                    run=FakeRun(), opener=net, sleep=no_sleep) == 0
    calls = net.api_calls("/cdn/refresh/add.json")
    # the index is refreshed and read back; the files, at new URLs, are only prefetched, after the check
    assert [c["rtype"] for c in calls] == [["url"], ["prefetch"]]
    assert json.loads(calls[0]["urls"][0]) == [index]
    assert sorted(json.loads(calls[1]["urls"][0])) == sorted(pack_urls())
    assert net.reads[index] == 2
    assert out.read_text() == "uploaded=true\nverified=true\n"


def test_the_pack_files_are_prefetched_in_batches(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    monkeypatch.setattr(cdn, "PREFETCH_BATCH", 1)
    packs, hashes, index_id = make_packs(tmp_path)
    net = FakeNet(doge_api(), serve({f"packs/{index_id}/index.json": packs / "index.json"}))
    assert cdn.main(["--cdn-base", CDN_BASE, "sync-packs", "--packs-dir", str(packs), "--client-hashes", str(hashes)],
                    run=FakeRun(), opener=net, sleep=no_sleep) == 0
    prefetch = [json.loads(c["urls"][0]) for c in net.api_calls("/cdn/refresh/add.json") if c["rtype"] == ["prefetch"]]
    assert all(len(batch) == 1 for batch in prefetch) and sorted(u for b in prefetch for u in b) == sorted(pack_urls())


@pytest.mark.parametrize("break_it,message", [
    (lambda packs, hashes: (packs / "cards/a.webp").write_bytes(b"changed"), "does not match its SHA-256"),
    (lambda packs, hashes: (packs / "cards/a.webp").unlink(), "not in"),
    (lambda packs, hashes: hashes.write_text(json.dumps({**json.loads(hashes.read_text()), "cards/a.webp": "00000000"})),
     "does not match assets-packs"),
    (lambda packs, hashes: hashes.write_text(json.dumps({k: v for k, v in json.loads(hashes.read_text()).items()
                                                         if k != "index.json"})), "does not match assets-packs"),
    (lambda packs, hashes: hashes.write_text(json.dumps({**json.loads(hashes.read_text()), "gone.webp": "00000000"})),
     "does not match assets-packs"),
    (lambda packs, hashes: (packs / "index.json").write_text('{"packs": [{"files": [{"path": "../x", "sha256": ""}]}]}'),
     "unsafe pack path"),
])
def test_sync_packs_refuses_packs_the_client_would_not_find(tmp_path, monkeypatch, aws_present, capsys, break_it,
                                                            message):
    set_s3(monkeypatch)
    packs, hashes, _ = make_packs(tmp_path)
    break_it(packs, hashes)
    run = FakeRun()
    assert cdn.main(["sync-packs", "--packs-dir", str(packs), "--client-hashes", str(hashes)], run=run) == 2
    assert run.calls == []
    assert message in capsys.readouterr().err


def test_the_checked_in_packs_match_the_client():
    root = SCRIPT.parents[1]
    listed = cdn.pack_files(root / "assets-packs")
    cdn.check_client_hashes(cdn.CLIENT_PACK_HASHES, listed, cid(root / "assets-packs" / "index.json", 8))


def test_s3_mode_is_never_verified(tmp_path, monkeypatch, aws_present):
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    make_ota(tmp_path)
    set_s3(monkeypatch)
    net, run = FakeNet({}), FakeRun()
    assert cdn.main(["upload-ota", "--version", OTA_VERSION, "--dir", str(tmp_path)],
                    run=run, opener=net, sleep=no_sleep) == 0
    assert net.requests == []
    assert run.configs and all("addressing_style = auto" in config for config in run.configs)
    assert out.read_text() == "uploaded=true\nverified=false\n"


def test_dry_run_in_doge_mode_touches_nothing(tmp_path, monkeypatch, capsys):
    set_doge(monkeypatch)
    monkeypatch.setattr(cdn.shutil, "which", lambda name: None)  # no aws needed
    out = tmp_path / "gh-out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    packs, hashes, _ = make_packs(tmp_path)
    net, run = FakeNet({}), FakeRun()
    assert cdn.main(["--dry-run", "--cdn-base", CDN_BASE, "sync-packs", "--packs-dir", str(packs),
                     "--client-hashes", str(hashes)], run=run, opener=net, sleep=no_sleep) == 0
    assert net.requests == [] and run.calls == []
    assert "aws s3 cp" in capsys.readouterr().out
    assert out.read_text() == "uploaded=true\nverified=false\n"


def test_upload_shell_refuses_a_manifest_for_another_version(tmp_path, monkeypatch, aws_present):
    set_s3(monkeypatch)
    shell, manifest = make_shell(tmp_path)
    run = FakeRun()
    code = cdn.main(["upload-shell", "--version", "1.3.2", "--artifacts-dir", str(shell), "--manifest", str(manifest)],
                    run=run)
    assert code == 2 and run.calls == []


@pytest.mark.parametrize("ranged,ok", [
    ((206, {"Access-Control-Allow-Origin": "*", "Content-Range": "bytes 0-0/{size}"}, b"x"), True),
    ((206, {"Access-Control-Allow-Origin": "*", "Content-Range": "bytes 0-0/1"}, b"x"), False),
    ((200, {"Access-Control-Allow-Origin": "*", "Content-Length": "{size}"}, b""), True),
    ((404, {}, b""), False),
])
def test_a_head_without_length_falls_back_to_a_one_byte_range(tmp_path, ranged, ok):
    local = tmp_path / "a.exe"
    local.write_bytes(b"installer bytes")
    url = f"{CDN_BASE}/shell/v1.3.1/{cid(local)}/a.exe"
    size = str(local.stat().st_size)
    status, headers, body = ranged
    headers = {k: v.replace("{size}", size) for k, v in headers.items()}
    net = FakeNet({}, {url: [(200, {"Access-Control-Allow-Origin": "*"}, b""), (status, headers, body)]})
    assert (cdn.check_served(url, local, net) is None) == ok
    head, get = net.requests
    assert head.get_method() == "HEAD" and get.get_method() == "GET" and get.get_header("Range") == "bytes=0-0"


def test_upload_shell_in_two_parts(tmp_path, monkeypatch, aws_present):
    set_doge(monkeypatch)
    shell, manifest = make_shell(tmp_path)
    files = shell_files_by_rel(shell, manifest)
    latest = "shell/v1.3.1/latest.json"
    args = ["--cdn-base", CDN_BASE, "upload-shell", "--version", "1.3.1", "--artifacts-dir", str(shell),
            "--manifest", str(manifest), "--part"]
    bucket = "s3://s-cd-1-mybucket-1258813047/tappo/"

    run, net = FakeRun(), FakeNet(doge_api(), serve(files))
    assert cdn.main([*args, "files"], run=run, opener=net, sleep=no_sleep) == 0
    assert sorted(run.destinations()) == sorted(bucket + rel for rel in files if rel != latest)
    assert set(net.cdn_reads()) == set(serve(files)) - {cdn.cdn_url(CDN_BASE, latest)}

    run, net = FakeRun(), FakeNet(doge_api(), serve(files))
    assert cdn.main([*args, "manifest"], run=run, opener=net, sleep=no_sleep) == 0
    assert run.destinations() == [bucket + latest]
    assert set(net.cdn_reads()) == {cdn.cdn_url(CDN_BASE, latest)}
    assert [c["rtype"] for c in net.api_calls("/cdn/refresh/add.json")] == [["url"]]  # nothing to prefetch

    # the manifest part still refuses a manifest that does not point at this build
    data = json.loads(manifest.read_text())
    data["platforms"]["windows-x86_64"]["url"] = f"{CDN_BASE}/shell/v1.3.1/{SHELL_NAMES[0]}"
    manifest.write_text(json.dumps(data))
    run = FakeRun()
    assert cdn.main([*args, "manifest"], run=run, opener=FakeNet(doge_api()), sleep=no_sleep) == 2
    assert run.calls == []
