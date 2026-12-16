#!/usr/bin/env python3
"""Build and verify frontend OTA bundles and write Tauri shell update manifests.

Signing and verification use the OpenSSL 3+ CLI for Ed25519.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import hmac
import json
import os
import re
import struct
import subprocess
import tarfile
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO
from urllib.parse import quote

TAURI_CONFIG = Path(__file__).resolve().parents[1] / "client/src-tauri/tauri.conf.json"
BASE_MANIFEST = "ota-base.json"
BUNDLE_MANIFEST = "ota-manifest.json"
# The archive's name carries the start of its SHA-256, so a CDN never holds two different files under one URL.
ARCHIVE_PREFIX = "ota-bundle-"
ARCHIVE_SUFFIX = ".tar.gz"
# Hex digits of a file's SHA-256 used in its name or CDN path.
CONTENT_ID_LEN = 16
BASE_KIND = "asoultappo.ota.base.v1"
BUNDLE_KIND = "asoultappo.ota.v1"
APP_IDENTIFIER = "io.github.len5010.asoultappo"
OFFICIAL_CDN_BASE = "https://dl.len5010.top/tappo"
OFFICIAL_REPO = "Asasfans-Next/AsoulTappo"

SEMVER = re.compile(r"^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$")
MAC_ARCH = re.compile(r"(?<![a-z0-9])(aarch64|arm64|x86_64|x64|universal)(?![a-z0-9])")
OTHER_WINDOWS_ARCH = re.compile(r"(?<![a-z0-9])(aarch64|arm64|i[356]86|x86(?!_64))(?![a-z0-9])")

UNTRUSTED_COMMENT = b"untrusted comment: "
TRUSTED_COMMENT = b"trusted comment: "
MINISIGN_SECRET = struct.Struct("<2s2s2s32sQQ104s")
# RFC 8410 DER prefixes for a raw Ed25519 seed or public key, respectively.
ED25519_PKCS8 = bytes.fromhex("302e020100300506032b657004220420")
ED25519_SPKI = bytes.fromhex("302a300506032b6570032100")


def read_manifest(data: bytes, kind: str) -> dict:
    manifest = json.loads(data)
    if not isinstance(manifest, dict) or manifest.get("kind") != kind:
        raise ValueError(f"expected manifest kind {kind}")
    return manifest


def archive_name(sha256: str) -> str:
    return f"{ARCHIVE_PREFIX}{sha256[:CONTENT_ID_LEN]}{ARCHIVE_SUFFIX}"


def write_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes((json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


def release_notes(args: argparse.Namespace) -> str:
    return args.notes_file.read_text(encoding="utf-8") if args.notes_file else args.notes


def sha256_entry(stream: BinaryIO) -> dict:
    digest = hashlib.sha256()
    size = 0
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(chunk)
        size += len(chunk)
    return {"sha256": digest.hexdigest(), "size": size}


def file_entry(path: Path) -> dict:
    with path.open("rb") as stream:
        return sha256_entry(stream)


def check_relative_path(path: str) -> None:
    if "\\" in path or ":" in path or any(part in ("", ".", "..") for part in path.split("/")):
        raise ValueError(f"unsafe relative path: {path!r}")


def make_archive(path: Path, dist: Path, files: dict) -> None:
    with path.open("wb") as output, gzip.GzipFile(filename="", fileobj=output, mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.PAX_FORMAT) as archive:
            for name, entry in files.items():
                if entry["in"] == "ota":
                    member = tarfile.TarInfo(name)
                    member.size = entry["size"]
                    member.mode = 0o644
                    # TarInfo defaults to zero mtime/uid/gid and empty uname/gname.
                    with (dist / name).open("rb") as content:
                        archive.addfile(member, content)


def version_key(text: str) -> tuple:
    match = SEMVER.fullmatch(text)
    if not match or any(part == "" for part in (match.group(4) or "").split(".") if match.group(4)):
        raise ValueError(f"invalid SemVer version: {text!r}")
    pre = match.group(4)
    ids = tuple((0, int(p), "") if p.isdigit() else (1, 0, p) for p in pre.split(".")) if pre else ()
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)), 0 if pre else 1, ids)


def build(args: argparse.Namespace) -> None:
    base = read_manifest(args.base_manifest.read_bytes(), BASE_KIND)
    if base["shellVersion"] != args.base_shell_version:
        raise ValueError(f"base shellVersion {base['shellVersion']!r} does not match {args.base_shell_version!r}")
    if version_key(args.bundle_version) <= version_key(args.base_shell_version):
        raise ValueError(
            f"bundleVersion {args.bundle_version!r} must be newer than baseShellVersion {args.base_shell_version!r}"
        )
    if not args.dist.is_dir():
        raise ValueError(f"dist directory does not exist: {args.dist}")

    paths = sorted(path.relative_to(args.dist).as_posix() for path in args.dist.rglob("*")
                   if not path.is_symlink() and path.is_file())
    files = {}
    for name in paths:
        if name == BASE_MANIFEST:
            continue
        check_relative_path(name)
        path = args.dist / name
        entry = file_entry(path)
        previous = base["files"].get(name)
        if previous is not None and all(previous[key] == entry[key] for key in ("sha256", "size")):
            files[name] = {**entry, "in": "base"}
            continue
        if (not args.allow_unhashed_asset_change and previous is not None and previous["sha256"] != entry["sha256"]
                and path.suffix.lower() != ".html"):
            raise ValueError(f"unhashed asset changed: {name}; rename it or pass --allow-unhashed-asset-change")
        files[name] = {**entry, "in": "ota"}

    args.out_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.out_dir) as directory:
        staged = Path(directory)
        make_archive(staged / "archive", args.dist, files)
        packed = file_entry(staged / "archive")
        archive = {"name": archive_name(packed["sha256"]), **packed}
        manifest = {
            "kind": BUNDLE_KIND,
            "identifier": args.identifier,
            "bundleVersion": args.bundle_version,
            "baseShellVersion": args.base_shell_version,
            "baseBuildId": base["baseBuildId"],
            "notes": release_notes(args),
            "urgent": args.urgent,
            "archive": archive,
            "files": files,
        }
        write_json(staged / BUNDLE_MANIFEST, manifest)
        (staged / "archive").replace(args.out_dir / archive["name"])
        (staged / BUNDLE_MANIFEST).replace(args.out_dir / BUNDLE_MANIFEST)


def unbox(value: bytes) -> bytes:
    value = value.strip()
    return value if value.startswith(UNTRUSTED_COMMENT) else base64.b64decode(value, validate=True)


def scrypt_key(password: bytes, salt: bytes, ops: int, memory: int, size: int) -> bytes:
    # Translate minisign/libsodium's operation and memory limits to scrypt N, r and p.
    ops = max(ops, 32768)
    r = 8
    cpu_limited = ops < memory // 32
    max_n = ops // (4 * r) if cpu_limited else memory // (128 * r)
    n = 1 << max(1, max_n.bit_length() - 1)
    p = 1 if cpu_limited else min(ops // (4 * n), 0x3fffffff) // r
    if memory > 1 << 30 or n > 1 << 20 or p == 0:
        raise ValueError("unsupported minisign scrypt parameters")
    maxmem = 128 * r * (n + p + 2)  # OpenSSL counts the buffers in addition to N blocks.
    return hashlib.scrypt(password, salt=salt, n=n, r=r, p=p, maxmem=maxmem, dklen=size)


def private_key() -> tuple[bytes, bytes]:
    value = os.environ.get("TAURI_SIGNING_PRIVATE_KEY")
    if not value:
        raise ValueError("set TAURI_SIGNING_PRIVATE_KEY to the minisign private key")
    lines = unbox(value.encode("utf-8")).splitlines()
    if len(lines) != 2 or not lines[0].startswith(UNTRUSTED_COMMENT):
        raise ValueError("expected a two-line minisign private key")
    packed = base64.b64decode(lines[1], validate=True)
    if len(packed) != MINISIGN_SECRET.size:
        raise ValueError("invalid minisign private key length")
    algorithm, kdf, checksum, salt, ops, memory, material = MINISIGN_SECRET.unpack(packed)
    if algorithm != b"Ed" or checksum != b"B2" or kdf not in (b"\0\0", b"Sc"):
        raise ValueError("unsupported minisign private key format")
    if kdf == b"Sc":
        password = os.environ.get("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "").encode("utf-8")
        mask = scrypt_key(password, salt, ops, memory, len(material))
        material = bytes(left ^ right for left, right in zip(material, mask))
    key, check = material[:72], material[72:]
    if not hmac.compare_digest(hashlib.blake2b(algorithm + key, digest_size=32).digest(), check):
        raise ValueError("invalid minisign private key checksum; check TAURI_SIGNING_PRIVATE_KEY_PASSWORD")
    return key[:8], ED25519_PKCS8 + key[8:40]


def public_key(value: str) -> tuple[bytes, bytes]:
    key = unbox(value.encode("utf-8"))
    if key.startswith(UNTRUSTED_COMMENT):
        lines = key.splitlines()
        if len(lines) != 2:
            raise ValueError("expected a two-line minisign public key")
        key = base64.b64decode(lines[1], validate=True)
    if len(key) != 42 or key[:2] not in (b"Ed", b"ED"):
        raise ValueError("invalid minisign public key")
    return key[2:10], ED25519_SPKI + key[10:]


def ed25519(key: bytes, message: bytes, signature: bytes | None = None) -> bytes:
    with tempfile.TemporaryDirectory(prefix="asoultappo-ota-") as directory:
        tmp = Path(directory)
        key_path = "/dev/stdin"
        key_input = key
        if os.name == "nt":
            key_path = "key.der"
            (tmp / key_path).write_bytes(key)
            key_input = None
        (tmp / "message").write_bytes(message)
        command = ["openssl", "pkeyutl", "-rawin", "-keyform", "DER", "-inkey", key_path, "-in", "message"]
        if signature is None:
            command.append("-sign")
        else:
            (tmp / "signature").write_bytes(signature)
            command += ["-verify", "-pubin", "-sigfile", "signature"]
        try:
            result = subprocess.run(command, cwd=tmp, input=key_input, capture_output=True)
        except FileNotFoundError as error:
            raise ValueError("OpenSSL 3+ is required for Ed25519") from error
    if result.returncode != 0:
        action = "signing" if signature is None else "signature verification"
        detail = result.stderr.decode("utf-8", errors="replace").strip() or result.stdout.decode("utf-8").strip()
        raise ValueError(f"minisign {action} failed (OpenSSL 3+): {detail}")
    return result.stdout


def sign(args: argparse.Namespace) -> None:
    key_id, key = private_key()
    message = args.manifest.read_bytes()
    signature = ed25519(key, hashlib.blake2b(message).digest())
    comment = f"timestamp:{int(time.time())}\tfile:{BUNDLE_MANIFEST}".encode("ascii")
    global_signature = ed25519(key, signature + comment)
    boxed = b"\n".join((
        UNTRUSTED_COMMENT + b"signature from tauri secret key",
        base64.b64encode(b"ED" + key_id + signature),
        TRUSTED_COMMENT + comment,
        base64.b64encode(global_signature),
        b"",
    ))
    out = args.out or args.manifest.with_name(args.manifest.name + ".sig")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(base64.b64encode(boxed))


def verify_signature(data: bytes, encoded: bytes, pubkey: str) -> None:
    key_id, key = public_key(pubkey)
    lines = base64.b64decode(encoded.strip(), validate=True).splitlines()
    if len(lines) != 4 or not lines[0].startswith(UNTRUSTED_COMMENT) or not lines[2].startswith(TRUSTED_COMMENT):
        raise ValueError("invalid minisign signature text")
    packet = base64.b64decode(lines[1], validate=True)
    global_signature = base64.b64decode(lines[3], validate=True)
    if len(packet) != 74 or len(global_signature) != 64 or packet[:2] not in (b"Ed", b"ED"):
        raise ValueError("invalid minisign signature format")
    if key_id != packet[2:10]:
        raise ValueError("minisign signature key ID does not match the public key")
    signature = packet[10:]
    message = hashlib.blake2b(data).digest() if packet[:2] == b"ED" else data
    ed25519(key, message, signature)
    ed25519(key, signature + lines[2][len(TRUSTED_COMMENT):], global_signature)


def verify_archive(path: Path, manifest: dict) -> None:
    expected = manifest["archive"]
    if file_entry(path) != {"sha256": expected["sha256"], "size": expected["size"]}:
        raise ValueError("archive SHA-256 or size does not match the manifest")

    remaining = {name: entry for name, entry in manifest["files"].items() if entry["in"] == "ota"}
    with tarfile.open(path, "r:gz") as archive:
        for member in archive:
            check_relative_path(member.name)
            if member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE):
                raise ValueError(f"archive entry is not a regular file: {member.name}")
            entry = remaining.pop(member.name, None)
            if entry is None:
                raise ValueError(f"unexpected or duplicate archive entry: {member.name}")
            with archive.extractfile(member) as content:
                if sha256_entry(content) != {"sha256": entry["sha256"], "size": entry["size"]}:
                    raise ValueError(f"archive entry SHA-256 or size does not match: {member.name}")
    if remaining:
        raise ValueError(f"archive is missing OTA files: {', '.join(sorted(remaining))}")


def verify(args: argparse.Namespace) -> None:
    data = args.manifest.read_bytes()
    pubkey = args.pubkey
    if pubkey is None:
        pubkey = json.loads(TAURI_CONFIG.read_bytes())["plugins"]["updater"]["pubkey"]
    verify_signature(data, args.sig.read_bytes(), pubkey)
    manifest = read_manifest(data, BUNDLE_KIND)
    if args.archive is not None:
        verify_archive(args.archive, manifest)


def shell_artifact_type(path: Path) -> str | None:
    name = path.name.lower()
    if "offline" in name:
        return None
    if name.endswith((".nsis.zip", "-setup.exe")):
        if any(OTHER_WINDOWS_ARCH.search(part.lower()) for part in path.parts):
            return None
        return "nsis-exe" if name.endswith(".exe") else "nsis-zip"
    if name.endswith(".app.tar.gz"):
        for part in reversed(path.parts):
            if match := MAC_ARCH.search(part.lower()):
                arch = match.group(1)
                return {"arm64": "aarch64", "x64": "x86_64"}.get(arch, arch)
        return "unnamed-mac"
    return None


def shell_artifacts(root: Path) -> dict:
    """Platform -> (path of the signed updater artifact, its signature)."""
    candidates = {}
    for path in sorted(root.rglob("*")):
        artifact_type = shell_artifact_type(path.relative_to(root))
        sig = path.with_name(path.name + ".sig")
        if artifact_type and path.is_file() and sig.is_file():
            signature = sig.read_bytes().decode("utf-8")
            if not signature.strip():
                raise ValueError(f"empty shell signature: {sig}")
            candidates.setdefault(artifact_type, []).append((path, signature))

    universal = candidates.get("universal", [])
    if not universal and len(candidates.get("unnamed-mac", [])) == 1:
        universal = candidates["unnamed-mac"]
    platforms = {
        "windows-x86_64": candidates.get("nsis-exe") or candidates.get("nsis-zip"),
        "darwin-aarch64": candidates.get("aarch64") or universal,
        "darwin-x86_64": candidates.get("x86_64") or universal,
    }
    if missing := [name for name, artifacts in platforms.items() if not artifacts]:
        raise ValueError(f"missing signed shell artifacts for: {', '.join(missing)}")
    return {name: artifacts[0] for name, artifacts in platforms.items()}


def make_shell_manifests(args: argparse.Namespace) -> None:
    platforms = shell_artifacts(args.artifacts_dir)
    version = args.version.removeprefix("v")
    pub_date = args.pub_date or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    common = {"version": version, "notes": release_notes(args), "pub_date": pub_date}
    tag = quote(f"v{version}", safe="")
    cdn = f"{args.cdn_base.rstrip('/')}/shell/{tag}"
    github = f"https://github.com/{args.repo}/releases/download/{tag}"
    # On the CDN each file sits in a directory named after its content: a rebuild of the same version gets new
    # URLs, so no node can answer with a copy of the earlier build. GitHub keeps the plain names.
    ids = {path: file_entry(path)["sha256"][:CONTENT_ID_LEN] for path, _ in platforms.values()}
    for out, url in (
        (args.out_cdn, lambda path: f"{cdn}/{ids[path]}/{quote(path.name, safe='')}"),
        (args.out_github, lambda path: f"{github}/{quote(path.name, safe='')}"),
    ):
        entries = {name: {"signature": sig, "url": url(path)} for name, (path, sig) in platforms.items()}
        write_json(out, {**common, "platforms": entries})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)

    build_parser = commands.add_parser("build", help="package a dist directory against an embedded baseline")
    build_parser.set_defaults(run=build)
    build_parser.add_argument("--dist", type=Path, required=True)
    build_parser.add_argument("--base-manifest", type=Path, required=True)
    build_parser.add_argument("--bundle-version", required=True)
    build_parser.add_argument("--base-shell-version", required=True)
    build_parser.add_argument("--out-dir", type=Path, required=True)
    build_parser.add_argument("--urgent", action="store_true")
    build_parser.add_argument("--identifier", default=APP_IDENTIFIER)
    build_parser.add_argument("--allow-unhashed-asset-change", action="store_true")

    sign_parser = commands.add_parser("sign", help="sign an OTA manifest with TAURI_SIGNING_PRIVATE_KEY")
    sign_parser.set_defaults(run=sign)
    sign_parser.add_argument("--manifest", type=Path, required=True)
    sign_parser.add_argument("--out", type=Path)

    verify_parser = commands.add_parser("verify", help="verify the OTA manifest signature and optional archive")
    verify_parser.set_defaults(run=verify)
    verify_parser.add_argument("--manifest", type=Path, required=True)
    verify_parser.add_argument("--sig", type=Path, required=True)
    verify_parser.add_argument("--archive", type=Path)
    verify_parser.add_argument("--pubkey")

    shell_parser = commands.add_parser("make-shell-manifests", help="write CDN and GitHub updater manifests")
    shell_parser.set_defaults(run=make_shell_manifests)
    shell_parser.add_argument("--version", required=True)
    shell_parser.add_argument("--artifacts-dir", type=Path, required=True)
    shell_parser.add_argument("--out-cdn", type=Path, required=True)
    shell_parser.add_argument("--out-github", type=Path, required=True)
    shell_parser.add_argument("--cdn-base", default=OFFICIAL_CDN_BASE)
    shell_parser.add_argument("--repo", default=OFFICIAL_REPO)
    shell_parser.add_argument("--pub-date")

    for command in (build_parser, shell_parser):
        command.add_argument("--notes", default="")
        command.add_argument("--notes-file", type=Path)

    args = parser.parse_args()
    try:
        args.run(args)
    except (OSError, ValueError, KeyError, TypeError, EOFError, tarfile.TarError) as error:
        parser.exit(1, f"{parser.prog}: {error}\n")


if __name__ == "__main__":
    main()
