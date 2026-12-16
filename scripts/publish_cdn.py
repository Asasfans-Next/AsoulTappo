#!/usr/bin/env python3
"""Upload release files to the download CDN: 多吉云 (DogeCloud) object storage, or any S3-compatible bucket.

The CDN mirrors what the GitHub Release already holds, under `<prefix>/` in the bucket (default `tappo/`, served as
ASOULTAPPO_CDN_BASE, e.g. https://dl.len5010.top/tappo):

    shell/v<version>/<sha16>/<installer or updater bundle>   immutable
    shell/v<version>/latest.json                             the CDN copy of the updater manifest, uploaded last
    ota/v<version>/ota-bundle-<sha16>.tar.gz                 immutable
    ota/v<version>/ota-manifest.json.sig, ota-manifest.json  uploaded last
    packs/<sha8>/<path>                                      every file listed in assets-packs/index.json, immutable
    packs/<sha8 of index.json>/index.json                    uploaded last; clients probe it before using the CDN

<sha16> and <sha8> are the first hex digits of the file's SHA-256. A file whose content changes gets a new URL, so
no CDN node can keep answering with an earlier copy, however long it caches. Only latest.json and the OTA manifest
and signature sit at fixed URLs; they are small, refreshed after every upload and read back before anything points
at them. The signature check in the clients turns a mismatched manifest and signature into a fallback to GitHub.

Usage:
    publish_cdn.py [--if-configured] upload-shell --version 1.3.1 --artifacts-dir shell --manifest latest.cdn.json
    publish_cdn.py [--if-configured] upload-ota --version 1.3.2 --dir ota-out
    publish_cdn.py [--if-configured] sync-packs --packs-dir assets-packs

Credentials, from the environment (empty values count as unset, as unset GitHub secrets arrive empty):
    DOGE_ACCESS_KEY, DOGE_SECRET_KEY, DOGE_BUCKET
        多吉云 API keys and the bucket's name in the console. The script asks /auth/tmp_token.json for a temporary
        OSS_UPLOAD key limited to `<bucket>:<prefix>/*`, which also names the S3 bucket and endpoint.
    CDN_S3_ENDPOINT, CDN_S3_BUCKET, CDN_S3_ACCESS_KEY_ID, CDN_S3_SECRET_ACCESS_KEY [, CDN_S3_REGION]
        Any S3-compatible bucket. Used when the 多吉云 variables are all unset. No refresh, check or prefetch.
    CDN_PREFIX              key prefix in the bucket, default "tappo"
    ASOULTAPPO_CDN_BASE     public URL of the prefix

In 多吉云 mode, after the uploads the script
    1. asks /cdn/refresh/add.json to refresh every URL it wrote with `put` (installers, bundles, the manifests and
       the pack index). The CDN keeps files 30 days whatever Cache-Control says, so a manifest cached before a
       re-upload would otherwise stay; a refresh that keeps failing is an error;
    2. reads each of those URLs back through the CDN until it serves the uploaded bytes (JSON and .sig files) or
       length (the rest), with `Access-Control-Allow-Origin: *`; still wrong after VERIFY_ROUNDS rounds is an error;
    3. asks the CDN to prefetch the installers, the bundles and every pack file, PREFETCH_BATCH URLs a request. A pack
       file's URL is new whenever its content is, so right after a release no node holds the changed ones, and every
       player updating at once would wait for the origin. A failed prefetch only warns.

With --if-configured and neither group set, the script prints a notice and exits 0. A group that is only partly
set, a failed upload, refresh or check, or a missing file exits non-zero. Uploads go through the `aws` CLI
(preinstalled on GitHub's runners); the credentials are passed in its environment, never on the command line.
When GITHUB_OUTPUT is set, the script writes `uploaded=true|false` and `verified=true|false` to it; `verified` is
true only when every URL was read back correctly through the CDN.
"""
from __future__ import annotations

import argparse
import fnmatch
import hashlib
import hmac
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from hashlib import sha1
from pathlib import Path
from typing import Callable, Mapping

SKIP_MESSAGE = "CDN credentials not configured; skipping CDN upload (GitHub Release remains active)"
DOGE_API = "https://api.dogecloud.com"
DOGE_VARS = ("DOGE_ACCESS_KEY", "DOGE_SECRET_KEY", "DOGE_BUCKET")
S3_REQUIRED = ("CDN_S3_ENDPOINT", "CDN_S3_BUCKET", "CDN_S3_ACCESS_KEY_ID", "CDN_S3_SECRET_ACCESS_KEY")
S3_OPTIONAL = ("CDN_S3_REGION",)
DEFAULT_PREFIX = "tappo"
DEFAULT_CDN_BASE = "https://dl.len5010.top/tappo"

IMMUTABLE = "public, max-age=31536000, immutable"
# A single large file goes up two smaller parts at a time. COS refuses a part whose upload crawls (UserNetworkTooSlow),
# and with aws's ten 8 MB parts at once every part crawled from a GitHub runner in the US to Shanghai: 1.3.1's 342 MB
# macOS bundle failed twice that way. A recursive copy of many small files keeps aws's own concurrency.
FILE_CONCURRENCY = 2
FILE_CHUNK = "5MB"
# A failed copy is tried again after these pauses, in seconds, before the run fails.
RETRY_PAUSES = (10, 30)
SHORT = "public, max-age=60"
# The files that keep their URL when their content changes.
SHORT_NAMES = frozenset({"latest.json", "ota-manifest.json", "ota-manifest.json.sig"})

# Hex digits of a SHA-256 in a CDN path: CONTENT_ID_LEN as in scripts/ota_bundle.py (shell files, OTA archives),
# PACK_ID_LEN as in client/src/data/pack-hashes.json, which scripts/build_assets.py writes.
CONTENT_ID_LEN = 16
PACK_ID_LEN = 8
OTA_MANIFEST = "ota-manifest.json"
OTA_SIG = "ota-manifest.json.sig"
PACK_INDEX = "index.json"
CLIENT_PACK_HASHES = Path(__file__).resolve().parents[1] / "client" / "src" / "data" / "pack-hashes.json"
# Read back whole and compared byte for byte; other files are compared by Content-Length.
SMALL_SUFFIXES = (".json", ".sig")
# A refresh reaches every node within a few minutes; a fresh path is right at once.
VERIFY_ROUNDS = 10
VERIFY_WAIT_S = 30
REFRESH_ATTEMPTS = 3
REFRESH_WAIT_S = 10
# URLs in one prefetch request.
PREFETCH_BATCH = 100
USER_AGENT = "AsoulTappo-release (+https://github.com/Asasfans-Next/AsoulTappo)"
VERSION = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$")

# aws picks Content-Type from the extension; a few release files would otherwise get a wrong or no type.
CONTENT_TYPES = {
    ".tar.gz": "application/gzip",
    ".json": "application/json",
    ".sig": "text/plain",
    ".dmg": "application/x-apple-diskimage",
    ".exe": "application/vnd.microsoft.portable-executable",
    ".zip": "application/zip",
}


class ConfigError(Exception):
    """Credentials are partly set or arguments are wrong."""


class CdnError(Exception):
    """An upload or API call failed."""


@dataclass(frozen=True)
class Target:
    """Where and how to upload: an S3 bucket and the credentials for it."""

    mode: str  # "doge" or "s3"
    bucket: str
    endpoint: str
    region: str
    access_key_id: str
    secret_access_key: str
    session_token: str | None = None
    # How the aws CLI names the bucket: "virtual" puts it in the host name, "auto" lets the CLI choose (path style
    # whenever --endpoint-url is given).
    addressing_style: str = "auto"


def cache_control(rel: str) -> str:
    """Cache-Control for a key relative to the prefix (shell/..., ota/..., packs/...)."""
    rel = rel.lstrip("/")
    name = rel.rsplit("/", 1)[-1]
    if name in SHORT_NAMES:
        return SHORT
    if rel.startswith(("shell/", "ota/", "packs/")):
        return IMMUTABLE
    return SHORT


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def content_type(name: str) -> str | None:
    lower = name.lower()
    for ext, kind in CONTENT_TYPES.items():
        if lower.endswith(ext):
            return kind
    return None


def _value(env: Mapping[str, str], key: str) -> str:
    return (env.get(key) or "").strip()


def configured_mode(env: Mapping[str, str]) -> str | None:
    """"doge", "s3" or None (nothing set). Raises ConfigError when a group is only partly set."""
    doge_set = [k for k in DOGE_VARS if _value(env, k)]
    s3_set = [k for k in S3_REQUIRED + S3_OPTIONAL if _value(env, k)]
    if doge_set and len(doge_set) < len(DOGE_VARS):
        missing = [k for k in DOGE_VARS if k not in doge_set]
        raise ConfigError(f"多吉云 credentials are partly set; missing {', '.join(missing)}")
    s3_missing = [k for k in S3_REQUIRED if not _value(env, k)]
    if s3_set and s3_missing:
        raise ConfigError(f"S3 credentials are partly set; missing {', '.join(s3_missing)}")
    if doge_set:
        return "doge"
    if s3_set:
        return "s3"
    return None


def region_from_endpoint(endpoint: str) -> str:
    """多吉云 buckets sit on Tencent COS; its signature wants the COS region. Other endpoints get "automatic"."""
    found = re.match(r"^https?://cos\.([a-z0-9-]+)\.myqcloud\.com/?$", endpoint.strip())
    return found.group(1) if found else "automatic"


def doge_sign(secret_key: str, path: str, body: str) -> str:
    """HMAC-SHA1 hex of `<request uri>\\n<body>` (多吉云 API 验证机制)."""
    return hmac.new(secret_key.encode(), f"{path}\n{body}".encode("utf-8"), sha1).hexdigest()


Opener = Callable[..., object]


def doge_call(access_key: str, secret_key: str, path: str, body: str, kind: str,
              opener: Opener = urllib.request.urlopen) -> dict:
    """POST to the 多吉云 API and return `data`; any response whose code is not 200 raises CdnError."""
    req = urllib.request.Request(
        DOGE_API + path, data=body.encode("utf-8"), method="POST",
        headers={"Content-Type": kind, "Authorization": f"TOKEN {access_key}:{doge_sign(secret_key, path, body)}"})
    try:
        with opener(req, timeout=30) as res:
            payload = json.loads(res.read())
    except urllib.error.HTTPError as e:
        raise CdnError(f"多吉云 {path}: HTTP {e.code} {e.read().decode(errors='replace')[:300]}") from None
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        raise CdnError(f"多吉云 {path}: {e}") from None
    if not isinstance(payload, dict) or payload.get("code") != 200:
        code = payload.get("code") if isinstance(payload, dict) else None
        msg = payload.get("msg") if isinstance(payload, dict) else payload
        raise CdnError(f"多吉云 {path}: code {code} {msg}")
    data = payload.get("data")
    return data if isinstance(data, dict) else {}


def parse_tmp_token(data: dict, bucket: str) -> Target:
    """Turn the `data` of /auth/tmp_token.json into a Target for the bucket named `bucket` in the console."""
    creds = data.get("Credentials") or {}
    try:
        key_id, secret, token = creds["accessKeyId"], creds["secretAccessKey"], creds["sessionToken"]
    except KeyError as e:
        raise CdnError(f"多吉云 tmp_token: Credentials has no {e.args[0]}") from None
    buckets = data.get("Buckets") or []
    match = next((b for b in buckets if isinstance(b, dict) and b.get("name") == bucket), None)
    if match is None:
        names = ", ".join(str(b.get("name")) for b in buckets if isinstance(b, dict)) or "none"
        raise CdnError(f"多吉云 tmp_token: bucket {bucket!r} is not in the response (got {names})")
    endpoint = str(match.get("s3Endpoint") or "")
    s3_bucket = str(match.get("s3Bucket") or "")
    if not endpoint or not s3_bucket:
        raise CdnError(f"多吉云 tmp_token: bucket {bucket!r} has no s3Bucket or s3Endpoint")
    # Tencent COS answers path-style requests with PathStyleDomainForbidden.
    return Target("doge", s3_bucket, endpoint, region_from_endpoint(endpoint), key_id, secret, token,
                  addressing_style="virtual")


def doge_target(env: Mapping[str, str], prefix: str, opener: Opener = urllib.request.urlopen) -> Target:
    bucket = _value(env, "DOGE_BUCKET")
    scope = f"{bucket}:{prefix}/*" if prefix else bucket
    body = json.dumps({"channel": "OSS_UPLOAD", "scopes": [scope], "ttl": 7200})
    data = doge_call(_value(env, "DOGE_ACCESS_KEY"), _value(env, "DOGE_SECRET_KEY"), "/auth/tmp_token.json", body,
                     "application/json", opener)
    return parse_tmp_token(data, bucket)


def s3_target(env: Mapping[str, str]) -> Target:
    return Target("s3", _value(env, "CDN_S3_BUCKET"), _value(env, "CDN_S3_ENDPOINT"),
                  _value(env, "CDN_S3_REGION") or "auto",
                  _value(env, "CDN_S3_ACCESS_KEY_ID"), _value(env, "CDN_S3_SECRET_ACCESS_KEY"))


def doge_refresh(env: Mapping[str, str], urls: list[str], opener: Opener = urllib.request.urlopen,
                 rtype: str = "url") -> None:
    """Queue a CDN task for `urls`: rtype "url" refreshes them, "prefetch" pulls them onto the nodes."""
    body = urllib.parse.urlencode({"rtype": rtype, "urls": json.dumps(urls)})
    doge_call(_value(env, "DOGE_ACCESS_KEY"), _value(env, "DOGE_SECRET_KEY"), "/cdn/refresh/add.json", body,
              "application/x-www-form-urlencoded", opener)


Runner = Callable[..., subprocess.CompletedProcess]


class Uploader:
    """Runs `aws s3 cp` against one bucket and prefix."""

    def __init__(self, target: Target, prefix: str, run: Runner = subprocess.run, dry_run: bool = False,
                 sleep: Callable[[float], None] = time.sleep):
        self.target = target
        self.prefix = prefix.strip("/")
        self.run = run
        self.dry_run = dry_run
        self.sleep = sleep
        # Keys written with `put`, relative to the prefix, and the local file each holds.
        self.uploaded: list[str] = []
        self.files: list[tuple[str, Path]] = []
        # Keys written with `put_tree`, relative to the prefix.
        self.tree_files: list[str] = []

    def key(self, rel: str) -> str:
        rel = rel.lstrip("/")
        return f"{self.prefix}/{rel}" if self.prefix else rel

    def uri(self, rel: str) -> str:
        return f"s3://{self.target.bucket}/{self.key(rel)}"

    def env(self, config: Path, single: bool = False) -> dict[str, str]:
        """The aws CLI environment, with `config` written as its only config file (nothing from ~/.aws applies).
        [single]: one file, uploaded FILE_CONCURRENCY parts of FILE_CHUNK at a time by the classic transfer client
        (the CRT client ignores both)."""
        lines = ["[default]", "s3 =", f"    addressing_style = {self.target.addressing_style}"]
        if single:
            lines += ["    preferred_transfer_client = classic", f"    max_concurrent_requests = {FILE_CONCURRENCY}",
                      f"    multipart_chunksize = {FILE_CHUNK}"]
        config.write_text("\n".join(lines) + "\n")
        env = dict(os.environ)
        for name in ("AWS_PROFILE", "AWS_SESSION_TOKEN"):
            env.pop(name, None)
        env.update({
            "AWS_ACCESS_KEY_ID": self.target.access_key_id,
            "AWS_SECRET_ACCESS_KEY": self.target.secret_access_key,
            "AWS_DEFAULT_REGION": self.target.region,
            "AWS_REGION": self.target.region,
            # Recent aws-cli v2 adds CRC checksums that some S3-compatible stores reject.
            "AWS_REQUEST_CHECKSUM_CALCULATION": "when_required",
            "AWS_RESPONSE_CHECKSUM_VALIDATION": "when_required",
            "AWS_EC2_METADATA_DISABLED": "true",
            "AWS_CONFIG_FILE": str(config),
        })
        if self.target.session_token:
            env["AWS_SESSION_TOKEN"] = self.target.session_token
        return env

    def _aws(self, args: list[str], what: str, single: bool = False) -> None:
        cmd = ["aws", "s3", *args, "--endpoint-url", self.target.endpoint, "--only-show-errors"]
        print(f"upload {what}", flush=True)
        if self.dry_run:
            print("  " + " ".join(cmd), flush=True)
            return
        for pause in (*RETRY_PAUSES, None):
            with tempfile.TemporaryDirectory(prefix="aws-") as tmp:
                done = self.run(cmd, env=self.env(Path(tmp) / "config", single), check=False)
            if done.returncode == 0:
                return
            if pause is None:
                break
            print(f"::warning::aws s3 {args[0]} {what} failed with exit code {done.returncode}; again in {pause}s",
                  flush=True)
            self.sleep(pause)
        raise CdnError(f"aws s3 {args[0]} {what} failed with exit code {done.returncode}")

    def put(self, local: Path, rel: str) -> None:
        if not local.is_file():
            raise CdnError(f"{local} does not exist")
        args = ["cp", str(local), self.uri(rel), "--cache-control", cache_control(rel)]
        kind = content_type(local.name)
        if kind:
            args += ["--content-type", kind]
        self._aws(args, f"{local} -> {self.key(rel)}", single=True)
        self.uploaded.append(rel)
        self.files.append((rel, local))

    def put_tree(self, local: Path, rel_dir: str, exclude: list[str]) -> None:
        """Copy a directory recursively with the media Cache-Control. `cp` needs no list permission, and after a
        fresh checkout every file is newer than the bucket's copy anyway, so `sync` would upload the same set."""
        if not local.is_dir():
            raise CdnError(f"{local} is not a directory")
        rel_dir = rel_dir.strip("/")
        args = ["cp", str(local), self.uri(rel_dir) + "/", "--recursive", "--cache-control", cache_control(rel_dir + "/x")]
        for pattern in exclude:
            args += ["--exclude", pattern]
        self._aws(args, f"{local}/ -> {self.key(rel_dir)}/")
        for f in sorted(local.rglob("*")):
            rel = f.relative_to(local).as_posix()
            if f.is_file() and not any(fnmatch.fnmatchcase(rel, pattern) for pattern in exclude):
                self.tree_files.append(f"{rel_dir}/{rel}")


def check_version(version: str) -> str:
    version = version.strip().removeprefix("v")
    if not VERSION.match(version):
        raise ConfigError(f"not a version: {version!r}")
    return version


def shell_files(artifacts: Path) -> list[Path]:
    """Installers and updater bundles. The manifests are uploaded separately; the .sig files stay on GitHub, as the
    updater takes the signature from latest.json."""
    if not artifacts.is_dir():
        raise ConfigError(f"{artifacts} is not a directory")
    files = sorted(p for p in artifacts.iterdir()
                   if p.is_file() and not p.name.startswith("latest") and not p.name.endswith(".sig"))
    if not files:
        raise ConfigError(f"{artifacts} has no files to upload")
    return files


def shell_rel(version: str, path: Path, content_id: str) -> str:
    return f"shell/v{version}/{content_id}/{path.name}"


def check_manifest_urls(data: dict, cdn_base: str, rels: set[str]) -> None:
    """Every platform of latest.cdn.json must download, from `cdn_base`, a file this run uploads, at the path named
    after that file's content. The old clients that get this manifest have no other source."""
    expected = {cdn_url(cdn_base, rel): rel for rel in rels}
    platforms = data.get("platforms")
    if not isinstance(platforms, dict) or not platforms:
        raise ConfigError("the manifest lists no platforms")
    for name, entry in platforms.items():
        url = entry.get("url") if isinstance(entry, dict) else None
        if not isinstance(url, str) or url not in expected:
            raise ConfigError(f"the manifest's {name} URL {url!r} is not the CDN path of a file this run uploads "
                              f"(one of {sorted(expected)})")
        if not isinstance(entry.get("signature"), str) or not entry["signature"].strip():
            raise ConfigError(f"the manifest's {name} entry has no signature")


SHELL_PARTS = ("all", "files", "manifest")


def upload_shell(up: Uploader, version: str, artifacts: Path, manifest: Path, cdn_base: str, part: str = "all") -> None:
    """The installers and updater bundles ("files"), then latest.json ("manifest"). Release workflows upload the
    manifest only once the GitHub Release is public: a draft can still take a rebuild, and a 1.3.1+ client that found
    the draft's latest.json on the CDN would install a build that was never published. The URL check runs either way."""
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ConfigError(f"{manifest}: {e}") from None
    listed = str(data.get("version", version)).removeprefix("v") if isinstance(data, dict) else None
    if listed != version:
        raise ConfigError(f"{manifest} is for version {listed!r}, not {version}")
    files = [(path, shell_rel(version, path, sha256_of(path)[:CONTENT_ID_LEN])) for path in shell_files(artifacts)]
    check_manifest_urls(data, cdn_base, {rel for _, rel in files})
    if part in ("all", "files"):
        for path, rel in files:
            up.put(path, rel)
    if part in ("all", "manifest"):
        up.put(manifest, f"shell/v{version}/latest.json")


def upload_ota(up: Uploader, version: str, folder: Path) -> None:
    """The archive the manifest names, the signature, then the manifest."""
    manifest_path, sig = folder / OTA_MANIFEST, folder / OTA_SIG
    missing = [p.name for p in (manifest_path, sig) if not p.is_file()]
    if missing:
        raise ConfigError(f"{folder} is missing {', '.join(missing)}")
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        archive = data["archive"]
        name, sha, size = str(archive["name"]), str(archive["sha256"]), int(archive["size"])
    except (OSError, ValueError, KeyError, TypeError) as e:
        raise ConfigError(f"{manifest_path}: no usable archive entry ({e})") from None
    if data.get("bundleVersion") != version:
        raise ConfigError(f"{manifest_path} is for version {data.get('bundleVersion')!r}, not {version}")
    if name != f"ota-bundle-{sha[:CONTENT_ID_LEN]}.tar.gz":
        raise ConfigError(f"the archive name {name!r} does not carry its SHA-256; build it with scripts/ota_bundle.py")
    local = folder / name
    if not local.is_file():
        raise ConfigError(f"{folder} is missing {name}")
    if local.stat().st_size != size or sha256_of(local) != sha:
        raise ConfigError(f"{local} does not match the SHA-256 and size in {OTA_MANIFEST}")
    up.put(local, f"ota/v{version}/{name}")
    up.put(sig, f"ota/v{version}/{OTA_SIG}")
    up.put(manifest_path, f"ota/v{version}/{OTA_MANIFEST}")


def safe_pack_path(path: object) -> str:
    if not isinstance(path, str) or not path or path.startswith("/") or "\\" in path or ":" in path \
            or any(part in ("", ".", "..") for part in path.split("/")):
        raise ConfigError(f"unsafe pack path in {PACK_INDEX}: {path!r}")
    return path


def pack_files(packs: Path) -> dict[str, str]:
    """Path -> SHA-256 of every file assets-packs/index.json lists, checked against the files on disk."""
    try:
        index = json.loads((packs / PACK_INDEX).read_text(encoding="utf-8"))
        entries = [f for pack in index["packs"] for f in pack["files"]]
        listed = {safe_pack_path(f["path"]): str(f["sha256"]) for f in entries}
    except (OSError, ValueError, KeyError, TypeError) as e:
        raise ConfigError(f"{packs / PACK_INDEX}: {e}") from None
    for path, sha in listed.items():
        local = packs / path
        if not local.is_file():
            raise ConfigError(f"{PACK_INDEX} lists {path}, which is not in {packs}")
        if sha256_of(local) != sha:
            raise ConfigError(f"{local} does not match its SHA-256 in {PACK_INDEX}; run scripts/build_assets.py")
    return listed


def check_client_hashes(hashes_file: Path, listed: dict[str, str], index_id: str) -> None:
    """The client asks the CDN for packs/<hash>/<path> with the hashes built into it. A hash that differs from the
    file uploaded here would point at a path that does not exist."""
    try:
        hashes = json.loads(hashes_file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ConfigError(f"{hashes_file}: {e}") from None
    if not isinstance(hashes, dict):
        raise ConfigError(f"{hashes_file} is not an object")
    wanted = {path: sha[:PACK_ID_LEN] for path, sha in listed.items()}
    wanted[PACK_INDEX] = index_id
    wrong = sorted(path for path in set(hashes) | set(wanted) if hashes.get(path) != wanted.get(path))
    if wrong:
        raise ConfigError(f"{hashes_file} does not match assets-packs for {len(wrong)} file(s), e.g. "
                          f"{', '.join(wrong[:5])}; run scripts/build_assets.py")


def sync_packs(up: Uploader, packs: Path, hashes_file: Path) -> None:
    """Every listed file to packs/<sha8>/<path>, then the index to packs/<sha8 of the index>/index.json. The index
    goes last: a client that finds it can rely on every file it lists."""
    listed = pack_files(packs)
    index_id = sha256_of(packs / PACK_INDEX)[:PACK_ID_LEN]
    check_client_hashes(hashes_file, listed, index_id)
    with tempfile.TemporaryDirectory(prefix="packs-", dir=packs.parent) as tmp:
        staged = Path(tmp)
        for path, sha in listed.items():
            dest = staged / sha[:PACK_ID_LEN] / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            try:
                os.link(packs / path, dest)
            except OSError:
                shutil.copyfile(packs / path, dest)
        up.put_tree(staged, "packs", [])
    up.put(packs / PACK_INDEX, f"packs/{index_id}/{PACK_INDEX}")


def cdn_url(cdn_base: str, rel: str) -> str:
    return f"{cdn_base.rstrip('/')}/{urllib.parse.quote(rel.lstrip('/'), safe='/')}"


def check_served(url: str, local: Path, opener: Opener) -> str | None:
    """None when the CDN serves `local` at `url` with `Access-Control-Allow-Origin: *`; otherwise what is wrong."""
    small = url.endswith(SMALL_SUFFIXES)
    req = urllib.request.Request(url, method="GET" if small else "HEAD", headers={"User-Agent": USER_AGENT})
    try:
        with opener(req, timeout=60) as res:
            headers = res.headers
            body = res.read() if small else b""
    except urllib.error.HTTPError as e:
        return f"HTTP {e.code}"
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        return str(e)
    # The holo shading reads pack images over CORS; a copy cached without the header would break it.
    if (headers.get("Access-Control-Allow-Origin") or "").strip() != "*":
        return "no Access-Control-Allow-Origin: *"
    if small:
        if body != local.read_bytes():
            return f"content differs from {local.name} ({len(body)} bytes served)"
        return None
    size = local.stat().st_size
    length = headers.get("Content-Length")
    if length is None:
        length = ranged_length(url, opener)
    if length != str(size):
        return f"Content-Length {length}, expected {size}"
    return None


def ranged_length(url: str, opener: Opener) -> str | None:
    """The full length from a one-byte range request, for a HEAD answered without Content-Length. The body is not
    read, so a server that ignores the range costs no download."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Range": "bytes=0-0"})
    try:
        with opener(req, timeout=60) as res:
            status, headers = getattr(res, "status", 200), res.headers
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        return None
    if status == 206:
        found = re.fullmatch(r"bytes 0-0/(\d+)", (headers.get("Content-Range") or "").strip())
        return found.group(1) if found else None
    return headers.get("Content-Length")


def verify_cdn(cdn_base: str, files: list[tuple[str, Path]], opener: Opener,
               rounds: int = VERIFY_ROUNDS, wait: float = VERIFY_WAIT_S, sleep: Callable[[float], None] = time.sleep) -> None:
    """Read every uploaded file back through the CDN until all are right, or raise after `rounds` rounds."""
    pending = {cdn_url(cdn_base, rel): local for rel, local in files}
    problems: dict[str, str] = {}
    for attempt in range(1, rounds + 1):
        problems = {}
        for url, local in pending.items():
            why = check_served(url, local, opener)
            if why:
                problems[url] = why
        if not problems:
            print(f"CDN serves all {len(files)} uploaded file(s)", flush=True)
            return
        pending = {url: pending[url] for url in problems}
        if attempt < rounds:
            print(f"CDN check {attempt}/{rounds}: {len(problems)} not right yet; again in {wait:g}s", flush=True)
            sleep(wait)
    raise CdnError("the CDN does not serve the uploaded files: " +
                   "; ".join(f"{url}: {why}" for url, why in problems.items()))


def refresh_with_retry(env: Mapping[str, str], urls: list[str], opener: Opener,
                       sleep: Callable[[float], None] = time.sleep) -> None:
    for attempt in range(1, REFRESH_ATTEMPTS + 1):
        try:
            doge_refresh(env, urls, opener)
            return
        except CdnError as e:
            if attempt == REFRESH_ATTEMPTS:
                raise CdnError(f"CDN refresh failed {REFRESH_ATTEMPTS} times: {e}") from None
            print(f"CDN refresh failed ({e}); again in {REFRESH_WAIT_S}s", flush=True)
            sleep(REFRESH_WAIT_S)


def write_output(**values: bool) -> None:
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as out:
            for key, value in values.items():
                out.write(f"{key}={'true' if value else 'false'}\n")


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="Upload release files to the download CDN.")
    ap.add_argument("--if-configured", action="store_true",
                    help="exit 0 with a notice when no CDN credentials are set")
    ap.add_argument("--prefix", default=os.environ.get("CDN_PREFIX") or DEFAULT_PREFIX,
                    help="key prefix in the bucket (default: $CDN_PREFIX or tappo)")
    ap.add_argument("--cdn-base", default=os.environ.get("ASOULTAPPO_CDN_BASE") or DEFAULT_CDN_BASE,
                    help="public URL of the prefix: what latest.cdn.json must point at, and what is refreshed, "
                         "read back and prefetched")
    ap.add_argument("--dry-run", action="store_true", help="print the aws commands instead of running them")
    sub = ap.add_subparsers(dest="cmd", required=True)
    shell = sub.add_parser("upload-shell", help="installers and signatures, then latest.json")
    shell.add_argument("--version", required=True)
    shell.add_argument("--artifacts-dir", required=True, type=Path)
    shell.add_argument("--manifest", required=True, type=Path, help="latest.cdn.json")
    shell.add_argument("--part", choices=SHELL_PARTS, default="all",
                       help="files: installers and bundles only; manifest: latest.json only (default: both)")
    ota = sub.add_parser("upload-ota", help="OTA archive and signature, then ota-manifest.json")
    ota.add_argument("--version", required=True)
    ota.add_argument("--dir", required=True, type=Path)
    packs = sub.add_parser("sync-packs", help="the files index.json lists, then index.json")
    packs.add_argument("--packs-dir", required=True, type=Path)
    packs.add_argument("--client-hashes", type=Path, default=CLIENT_PACK_HASHES,
                       help="the pack hashes built into the client (default: client/src/data/pack-hashes.json)")
    return ap.parse_args(argv)


def main(argv: list[str] | None = None, run: Runner = subprocess.run, opener: Opener = urllib.request.urlopen,
         sleep: Callable[[float], None] = time.sleep) -> int:
    args = parse_args(argv)
    env = os.environ
    try:
        mode = configured_mode(env)
        if mode is None:
            if args.if_configured:
                print(SKIP_MESSAGE, flush=True)
                write_output(uploaded=False, verified=False)
                return 0
            raise ConfigError("no CDN credentials: set DOGE_* or CDN_S3_* (see --help)")
        version = check_version(args.version) if args.cmd in ("upload-shell", "upload-ota") else ""
        if not args.dry_run and shutil.which("aws") is None:
            raise CdnError("the aws CLI is not installed")
        if mode == "doge":
            if args.dry_run:
                target = Target("doge", "<s3Bucket>", "<s3Endpoint>", "automatic", "<id>", "<secret>", "<token>")
            else:
                target = doge_target(env, args.prefix.strip("/"), opener)
        else:
            target = s3_target(env)
        up = Uploader(target, args.prefix, run=run, dry_run=args.dry_run, sleep=sleep)
        if args.cmd == "upload-shell":
            upload_shell(up, version, args.artifacts_dir, args.manifest, args.cdn_base, args.part)
        elif args.cmd == "upload-ota":
            upload_ota(up, version, args.dir)
        else:
            sync_packs(up, args.packs_dir, args.client_hashes)
    except ConfigError as e:
        print(f"publish_cdn: {e}", file=sys.stderr)
        write_output(verified=False)
        return 2
    except CdnError as e:
        print(f"publish_cdn: {e}", file=sys.stderr)
        write_output(verified=False)
        return 1

    print(f"uploaded {len(up.uploaded)} file(s) to {mode} bucket under {up.prefix or '/'}", flush=True)
    write_output(uploaded=True)
    if mode != "doge" or args.dry_run:
        # Only the 多吉云 CDN is refreshed and read back; the old clients are moved onto it only when it was.
        write_output(verified=False)
        return 0
    urls = [cdn_url(args.cdn_base, rel) for rel in up.uploaded]
    try:
        refresh_with_retry(env, urls, opener, sleep)
        print(f"CDN refresh requested for {len(urls)} URL(s)", flush=True)
        verify_cdn(args.cdn_base, up.files, opener, sleep=sleep)
    except CdnError as e:
        print(f"::error::publish_cdn: {e}", flush=True)
        write_output(verified=False)
        return 1
    write_output(verified=True)
    big = [url for url in urls if not url.endswith(SMALL_SUFFIXES)]
    big += [cdn_url(args.cdn_base, rel) for rel in up.tree_files]
    if big:
        try:
            for i in range(0, len(big), PREFETCH_BATCH):
                doge_refresh(env, big[i:i + PREFETCH_BATCH], opener, rtype="prefetch")
            print(f"CDN prefetch requested for {len(big)} URL(s)", flush=True)
        except CdnError as e:
            print(f"::warning::CDN prefetch failed: {e}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
