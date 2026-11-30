#!/usr/bin/env python3
"""Upload release files to the download CDN: 多吉云 (DogeCloud) object storage, or any S3-compatible bucket.

The CDN mirrors what the GitHub Release already holds, under `<prefix>/` in the bucket (default `tappo/`, served as
ASOULTAPPO_CDN_BASE, e.g. https://dl.len5010.top/tappo):

    shell/v<version>/<installers, updater bundles, .sig>   immutable
    shell/v<version>/latest.json                            the CDN copy of the updater manifest, uploaded last
    ota/v<version>/ota-bundle.tar.gz, ota-manifest.json.sig, ota-manifest.json (last)
    packs/<media>                                           30 days; packs/index.json and packs/manifest.json last

Usage:
    publish_cdn.py [--if-configured] upload-shell --version 1.3.1 --artifacts-dir shell --manifest latest.cdn.json
    publish_cdn.py [--if-configured] upload-ota --version 1.3.1-ota.1 --dir ota-out
    publish_cdn.py [--if-configured] sync-packs --packs-dir assets-packs

Credentials, from the environment (empty values count as unset, as unset GitHub secrets arrive empty):
    DOGE_ACCESS_KEY, DOGE_SECRET_KEY, DOGE_BUCKET
        多吉云 API keys and the bucket's name in the console. The script asks /auth/tmp_token.json for a temporary
        OSS_UPLOAD key limited to `<bucket>:<prefix>/*`, which also names the S3 bucket and endpoint. After the
        manifests are up, it asks /cdn/refresh/add.json to refresh their URLs.
    CDN_S3_ENDPOINT, CDN_S3_BUCKET, CDN_S3_ACCESS_KEY_ID, CDN_S3_SECRET_ACCESS_KEY [, CDN_S3_REGION]
        Any S3-compatible bucket. Used when the 多吉云 variables are all unset. No CDN refresh.
    CDN_PREFIX              key prefix in the bucket, default "tappo"
    ASOULTAPPO_CDN_BASE     public URL of the prefix, used for refresh requests

With --if-configured and neither group set, the script prints a notice and exits 0. A group that is only partly
set, a failed upload or a missing file exits non-zero. Uploads go through the `aws` CLI (preinstalled on GitHub's
runners); the credentials are passed in its environment, never on the command line. When GITHUB_OUTPUT is set,
the script writes `uploaded=true|false` to it.
"""
from __future__ import annotations

import argparse
import hmac
import json
import os
import re
import shutil
import subprocess
import sys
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
SHORT = "public, max-age=60"
MEDIA = "public, max-age=2592000"
SHORT_NAMES = frozenset({"latest.json", "ota-manifest.json", "ota-manifest.json.sig"})
PACK_INDEXES = ("index.json", "manifest.json")

OTA_FILES = ("ota-bundle.tar.gz", "ota-manifest.json.sig", "ota-manifest.json")
VERSION = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.+-]+)?$")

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


def cache_control(rel: str) -> str:
    """Cache-Control for a key relative to the prefix (shell/..., ota/..., packs/...)."""
    rel = rel.lstrip("/")
    name = rel.rsplit("/", 1)[-1]
    if name in SHORT_NAMES or rel in {f"packs/{n}" for n in PACK_INDEXES}:
        return SHORT
    if rel.startswith("packs/"):
        return MEDIA
    if rel.startswith(("shell/", "ota/")):
        return IMMUTABLE
    return SHORT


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
    return Target("doge", s3_bucket, endpoint, region_from_endpoint(endpoint), key_id, secret, token)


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


def doge_refresh(env: Mapping[str, str], urls: list[str], opener: Opener = urllib.request.urlopen) -> None:
    body = urllib.parse.urlencode({"rtype": "url", "urls": json.dumps(urls)})
    doge_call(_value(env, "DOGE_ACCESS_KEY"), _value(env, "DOGE_SECRET_KEY"), "/cdn/refresh/add.json", body,
              "application/x-www-form-urlencoded", opener)


Runner = Callable[..., subprocess.CompletedProcess]


class Uploader:
    """Runs `aws s3 cp` against one bucket and prefix."""

    def __init__(self, target: Target, prefix: str, run: Runner = subprocess.run, dry_run: bool = False):
        self.target = target
        self.prefix = prefix.strip("/")
        self.run = run
        self.dry_run = dry_run
        self.uploaded: list[str] = []

    def key(self, rel: str) -> str:
        rel = rel.lstrip("/")
        return f"{self.prefix}/{rel}" if self.prefix else rel

    def uri(self, rel: str) -> str:
        return f"s3://{self.target.bucket}/{self.key(rel)}"

    def env(self) -> dict[str, str]:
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
        })
        if self.target.session_token:
            env["AWS_SESSION_TOKEN"] = self.target.session_token
        return env

    def _aws(self, args: list[str], what: str) -> None:
        cmd = ["aws", "s3", *args, "--endpoint-url", self.target.endpoint, "--only-show-errors"]
        print(f"upload {what}", flush=True)
        if self.dry_run:
            print("  " + " ".join(cmd), flush=True)
            return
        done = self.run(cmd, env=self.env(), check=False)
        if done.returncode != 0:
            raise CdnError(f"aws s3 {args[0]} {what} failed with exit code {done.returncode}")

    def put(self, local: Path, rel: str) -> None:
        if not local.is_file():
            raise CdnError(f"{local} does not exist")
        args = ["cp", str(local), self.uri(rel), "--cache-control", cache_control(rel)]
        kind = content_type(local.name)
        if kind:
            args += ["--content-type", kind]
        self._aws(args, f"{local} -> {self.key(rel)}")
        self.uploaded.append(rel)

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


def check_version(version: str) -> str:
    version = version.strip().removeprefix("v")
    if not VERSION.match(version):
        raise ConfigError(f"not a version: {version!r}")
    return version


def shell_files(artifacts: Path) -> list[Path]:
    """Installers, updater bundles and signatures; the manifests are uploaded separately."""
    if not artifacts.is_dir():
        raise ConfigError(f"{artifacts} is not a directory")
    files = sorted(p for p in artifacts.iterdir() if p.is_file() and not p.name.startswith("latest"))
    if not files:
        raise ConfigError(f"{artifacts} has no files to upload")
    # Signatures go after the files they sign.
    return sorted(files, key=lambda p: (p.name.endswith(".sig"), p.name))


def upload_shell(up: Uploader, version: str, artifacts: Path, manifest: Path) -> list[str]:
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ConfigError(f"{manifest}: {e}") from None
    listed = str(data.get("version", version)).removeprefix("v") if isinstance(data, dict) else None
    if listed != version:
        raise ConfigError(f"{manifest} is for version {listed!r}, not {version}")
    for path in shell_files(artifacts):
        up.put(path, f"shell/v{version}/{path.name}")
    up.put(manifest, f"shell/v{version}/latest.json")
    return [f"shell/v{version}/latest.json"]


def upload_ota(up: Uploader, version: str, folder: Path) -> list[str]:
    missing = [name for name in OTA_FILES if not (folder / name).is_file()]
    if missing:
        raise ConfigError(f"{folder} is missing {', '.join(missing)}")
    for name in OTA_FILES:
        up.put(folder / name, f"ota/v{version}/{name}")
    return [f"ota/v{version}/ota-manifest.json", f"ota/v{version}/ota-manifest.json.sig"]


def sync_packs(up: Uploader, packs: Path) -> list[str]:
    up.put_tree(packs, "packs", list(PACK_INDEXES))
    refreshed = []
    for name in PACK_INDEXES:
        if (packs / name).is_file():
            up.put(packs / name, f"packs/{name}")
            refreshed.append(f"packs/{name}")
    return refreshed


def write_output(uploaded: bool) -> None:
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as out:
            out.write(f"uploaded={'true' if uploaded else 'false'}\n")


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="Upload release files to the download CDN.")
    ap.add_argument("--if-configured", action="store_true",
                    help="exit 0 with a notice when no CDN credentials are set")
    ap.add_argument("--prefix", default=os.environ.get("CDN_PREFIX") or DEFAULT_PREFIX,
                    help="key prefix in the bucket (default: $CDN_PREFIX or tappo)")
    ap.add_argument("--cdn-base", default=os.environ.get("ASOULTAPPO_CDN_BASE") or DEFAULT_CDN_BASE,
                    help="public URL of the prefix, for CDN refresh")
    ap.add_argument("--dry-run", action="store_true", help="print the aws commands instead of running them")
    sub = ap.add_subparsers(dest="cmd", required=True)
    shell = sub.add_parser("upload-shell", help="installers and signatures, then latest.json")
    shell.add_argument("--version", required=True)
    shell.add_argument("--artifacts-dir", required=True, type=Path)
    shell.add_argument("--manifest", required=True, type=Path, help="latest.cdn.json")
    ota = sub.add_parser("upload-ota", help="OTA bundle and signature, then ota-manifest.json")
    ota.add_argument("--version", required=True)
    ota.add_argument("--dir", required=True, type=Path)
    packs = sub.add_parser("sync-packs", help="asset packs, then index.json and manifest.json")
    packs.add_argument("--packs-dir", required=True, type=Path)
    return ap.parse_args(argv)


def main(argv: list[str] | None = None, run: Runner = subprocess.run, opener: Opener = urllib.request.urlopen) -> int:
    args = parse_args(argv)
    env = os.environ
    try:
        mode = configured_mode(env)
        if mode is None:
            if args.if_configured:
                print(SKIP_MESSAGE, flush=True)
                write_output(False)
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
        up = Uploader(target, args.prefix, run=run, dry_run=args.dry_run)
        if args.cmd == "upload-shell":
            refresh = upload_shell(up, version, args.artifacts_dir, args.manifest)
        elif args.cmd == "upload-ota":
            refresh = upload_ota(up, version, args.dir)
        else:
            refresh = sync_packs(up, args.packs_dir)
    except ConfigError as e:
        print(f"publish_cdn: {e}", file=sys.stderr)
        return 2
    except CdnError as e:
        print(f"publish_cdn: {e}", file=sys.stderr)
        return 1

    print(f"uploaded {len(up.uploaded)} file(s) to {mode} bucket under {up.prefix or '/'}", flush=True)
    write_output(True)
    if mode == "doge" and refresh and not args.dry_run:
        urls = [f"{args.cdn_base.rstrip('/')}/{rel}" for rel in refresh]
        try:
            doge_refresh(env, urls, opener)
            print(f"CDN refresh requested for {len(urls)} URL(s)", flush=True)
        except CdnError as e:
            # Manifests carry max-age=60, so a missed refresh only delays them.
            print(f"::warning::CDN refresh failed: {e}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
