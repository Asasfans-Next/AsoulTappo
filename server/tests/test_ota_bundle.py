import base64
import hashlib
import io
import json
import os
import struct
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT / "scripts/ota_bundle.py"
TAURI = ROOT / "client/src-tauri/tauri.conf.json"
PLUGIN = (ROOT / "client/otaBasePlugin.js").as_uri()
SHELL = json.loads(TAURI.read_bytes())["version"]
# A bundle version newer than the shell's, whatever tauri.conf.json says when the tests run.
_MAJOR, _MINOR, _PATCH = (int(part) for part in SHELL.split("-")[0].split("."))
BUNDLE = f"{_MAJOR}.{_MINOR}.{_PATCH + 1}"
MANIFEST = "ota-manifest.json"


def archive_of(out):
    """The archive the bundle in `out` names; its name carries the start of its SHA-256."""
    return out / json.loads((out / MANIFEST).read_bytes())["archive"]["name"]


def run(*args, env=None, error=None):
    result = subprocess.run([sys.executable, TOOL, *args], env=env, capture_output=True, text=True)
    if error is None:
        assert result.returncode == 0, result.stderr
    else:
        assert result.returncode != 0
        assert error in result.stderr


def put(root, name, data):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def entry(data):
    return {"sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}


def baseline(dist, files):
    payload = json.dumps(files, sort_keys=True, separators=(",", ":")).encode()
    return put(dist, "ota-base.json", json.dumps({
        "kind": "asoultappo.ota.base.v1", "shellVersion": SHELL,
        "baseBuildId": hashlib.sha256(payload).hexdigest(), "files": files,
    }).encode())


def bundle(dist, base, out, *flags, error=None):
    run("build", "--dist", dist, "--base-manifest", base, "--bundle-version", BUNDLE,
        "--base-shell-version", SHELL, "--out-dir", out, *flags, error=error)


def test_vite_base_id_and_incremental_archive(tmp_path):
    dist = tmp_path / "custom-dist"
    put(dist, "ota-base.json", b"previous manifest")
    files = {
        "2": b"number", "10": b"another number", "capture.html": b"capture",
        "index.html": b"old index", "assets/index-A1b2C3d4.js": b"old JS",
        "assets/衣装-\U0001f33a.webp": b"existing skin", "assets/衣装-\ue000.webp": b"more skin",
    }
    for name, data in files.items():
        put(dist, name, data)
    video = dist / "assets/animation.mp4"
    with video.open("wb") as stream:
        stream.truncate(90 * 1024 * 1024)
    (dist / "link.mp4").symlink_to(video)

    # Exercise the same plugin lifecycle as a Vite build with a custom output directory.
    subprocess.run(["node", "--input-type=module", "-e", """
        const plugin = (await import(process.argv[1])).otaBasePlugin();
        plugin.configResolved({ root: process.argv[2], build: { outDir: "custom-dist" } });
        plugin.writeBundle();
        await plugin.closeBundle.handler();
    """, PLUGIN, tmp_path], check=True)
    manifest = json.loads((dist / "ota-base.json").read_bytes())
    with video.open("rb") as stream:
        digest = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    expected = {name: entry(data) for name, data in files.items()}
    expected["assets/animation.mp4"] = {"sha256": digest.hexdigest(), "size": video.stat().st_size}
    assert list(manifest["files"]) == sorted(expected)
    assert manifest["files"] == expected
    base = baseline(tmp_path, expected)
    assert manifest == json.loads(base.read_bytes())

    (dist / "assets/index-A1b2C3d4.js").unlink()
    changes = {"assets/index-B2c3D4e5.js": b"new JS", "assets/new-skin.webp": b"new skin", "index.html": b"new index"}
    for name, data in changes.items():
        put(dist, name, data)
    notes = put(tmp_path, "notes.md", "前端更新\n".encode())
    out = tmp_path / "bundle"
    bundle(dist, base, out, "--notes-file", notes, "--urgent")
    result = json.loads((out / MANIFEST).read_bytes())
    archive_path = archive_of(out)
    packed = archive_path.read_bytes()
    assert archive_path.name == f"ota-bundle-{hashlib.sha256(packed).hexdigest()[:16]}.tar.gz"
    assert result == {
        "kind": "asoultappo.ota.v1", "identifier": "io.github.len5010.asoultappo",
        "bundleVersion": BUNDLE, "baseShellVersion": SHELL, "baseBuildId": manifest["baseBuildId"],
        "notes": "前端更新\n", "urgent": True, "archive": {"name": archive_path.name, **entry(packed)},
        "files": {**{name: {**metadata, "in": "base"} for name, metadata in expected.items()
                     if name not in changes and (dist / name).is_file()},
                  **{name: {**entry(data), "in": "ota"} for name, data in changes.items()}},
    }
    assert packed[4:8] == bytes(4)  # gzip mtime
    with tarfile.open(archive_path, "r:gz") as archive:
        assert archive.getnames() == sorted(changes)
        for member in archive:
            assert (member.mtime, member.uid, member.gid, member.uname, member.gname) == (0, 0, 0, "", "")
            assert archive.extractfile(member).read() == changes[member.name]
    os.utime(dist / "index.html", (100, 100))
    bundle(dist, base, out, "--notes-file", notes, "--urgent")
    assert archive_of(out) == archive_path and archive_path.read_bytes() == packed
    assert json.loads((out / MANIFEST).read_bytes()) == result


def test_unhashed_asset_changes_require_opt_in(tmp_path):
    dist = tmp_path / "dist"
    name = "assets/banner-portrait.webp"
    old_hashed = "assets/index-aBC_12-d.js"
    new_hashed = "assets/index-xYZ_89-w.js"
    base = baseline(tmp_path, {name: entry(b"old skin"), old_hashed: entry(b"old JS")})
    put(dist, name, b"edited skin")
    put(dist, new_hashed, b"edited JS")
    out = tmp_path / "bundle"
    bundle(dist, base, out, error=f"unhashed asset changed: {name}")
    assert not out.exists()
    bundle(dist, base, out, "--allow-unhashed-asset-change")
    assert json.loads((out / MANIFEST).read_bytes())["files"][name]["in"] == "ota"
    (dist / name).unlink()
    bundle(dist, base, out)
    assert json.loads((out / MANIFEST).read_bytes())["files"][new_hashed]["in"] == "ota"
    run("build", "--dist", dist, "--base-manifest", base, "--bundle-version", SHELL,
        "--base-shell-version", SHELL, "--out-dir", out, error="must be newer than baseShellVersion")


@pytest.fixture(scope="module")
def key_material():
    private = subprocess.run(["openssl", "genpkey", "-algorithm", "ED25519", "-outform", "DER"],
                             check=True, capture_output=True).stdout
    public = subprocess.run(["openssl", "pkey", "-inform", "DER", "-pubout", "-outform", "DER"],
                            input=private, check=True, capture_output=True).stdout
    return os.urandom(8), private[-32:], public[-32:]


def signing_keys(key_material, password=None):
    key_id, seed, public = key_material
    material = key_id + seed + public
    material += hashlib.blake2b(b"Ed" + material, digest_size=32).digest()
    header = b"Ed\0\0B2" + bytes(48)
    if password is not None:
        salt = os.urandom(32)
        header = b"EdScB2" + salt + struct.pack("<QQ", 1048576, 33554432)
        mask = hashlib.scrypt(password.encode(), salt=salt, n=32768, r=8, p=1,
                              maxmem=64 * 1024 * 1024, dklen=len(material))
        material = bytes(value ^ mask_byte for value, mask_byte in zip(material, mask))
    secret = b"untrusted comment: test minisign private key\n" + base64.b64encode(header + material) + b"\n"
    pubkey = b"untrusted comment: test minisign public key\n" + base64.b64encode(b"Ed" + key_id + public) + b"\n"
    env = dict(os.environ, TAURI_SIGNING_PRIVATE_KEY=secret.decode())
    env.pop("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", None)
    if password is not None:
        env.update(TAURI_SIGNING_PRIVATE_KEY=base64.b64encode(secret).decode(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD=password)
    return env, base64.b64encode(pubkey).decode()


@pytest.fixture
def small_bundle(tmp_path):
    dist = tmp_path / "dist"
    base = baseline(tmp_path, {"capture.html": entry(b"capture")})
    put(dist, "index.html", b"new index")
    put(dist, "capture.html", b"capture")
    out = tmp_path / "bundle"
    bundle(dist, base, out, "--notes", "update")
    return out / MANIFEST, archive_of(out)


@pytest.mark.parametrize("password", [None, "", "测试密码"])
def test_sign_verify_and_detect_tampered_manifest(small_bundle, key_material, password):
    manifest, archive = small_bundle
    env, pubkey = signing_keys(key_material, password)
    sig = manifest.with_name(f"{MANIFEST}.sig" if password is None else "custom.sig")
    sign_flags = ("--out", sig) if password is not None else ()
    run("sign", "--manifest", manifest, *sign_flags, env=env)
    text = base64.b64decode(sig.read_bytes(), validate=True).splitlines()
    assert base64.b64decode(text[1])[:10] == b"ED" + key_material[0]
    args = ("verify", "--manifest", manifest, "--sig", sig, "--pubkey", pubkey, "--archive", archive)
    run(*args)
    run(*args[:5], error="key ID does not match")  # Use the configured Tauri public key by default.
    manifest.write_bytes(manifest.read_bytes().replace(b'"notes": "update"', b'"notes": "modified"'))
    run(*args, error="signature verification failed")


@pytest.mark.parametrize(("name", "member_type", "content", "error"), [
    ("../index.html", tarfile.REGTYPE, b"new index", "unsafe relative path"),
    ("/index.html", tarfile.REGTYPE, b"new index", "unsafe relative path"),
    ("C:/index.html", tarfile.REGTYPE, b"new index", "unsafe relative path"),
    ("index.html", tarfile.SYMTYPE, b"", "not a regular file"),
    ("capture.html", tarfile.REGTYPE, b"capture", "unexpected or duplicate archive entry"),
    ("index.html", tarfile.REGTYPE, b"bad index", "entry SHA-256 or size does not match"),
    (None, None, b"", "missing OTA files"),
])
def test_verify_checks_signed_archive_entries(small_bundle, key_material, name, member_type, content, error):
    manifest, archive = small_bundle
    env, pubkey = signing_keys(key_material)
    with tarfile.open(archive, "w:gz") as output:
        if name is not None:
            member = tarfile.TarInfo(name)
            member.type = member_type
            member.linkname = "capture.html" if member_type == tarfile.SYMTYPE else ""
            member.size = len(content)
            output.addfile(member, io.BytesIO(content))
    data = json.loads(manifest.read_bytes())
    data["archive"].update(entry(archive.read_bytes()))
    manifest.write_text(json.dumps(data), encoding="utf-8")
    run("sign", "--manifest", manifest, env=env)
    run("verify", "--manifest", manifest, "--sig", manifest.with_suffix(".json.sig"),
        "--archive", archive, "--pubkey", pubkey, error=error)


def shell_bundle(root, name, signature):
    put(root, name, f"installer {name}".encode())
    return put(root, name + ".sig", signature)


def content_id(root, name):
    return hashlib.sha256((root / name).read_bytes()).hexdigest()[:16]


def shell_manifests(root, out, *flags, error=None):
    cdn = out / "latest.cdn.json"
    github = out / "latest.github.json"
    run("make-shell-manifests", "--version", "1.3.1", "--artifacts-dir", root, "--out-cdn", cdn,
        "--out-github", github, *flags, error=error)
    if error is None:
        return json.loads(cdn.read_bytes()), json.loads(github.read_bytes())


def test_make_shell_manifests_dual_source_and_missing_platform(tmp_path):
    artifacts = tmp_path / "artifacts"
    shell_bundle(artifacts, "windows/AsoulTappo_1.3.1_x64-setup.exe", b"windows signature\r\n")
    shell_bundle(artifacts, "darwin-aarch64/AsoulTappo ARM.app.tar.gz", b"arm signature")
    intel = shell_bundle(artifacts, "other/AsoulTappo_x86_64.app.tar.gz", b"intel signature")
    shell_bundle(artifacts, "older/AsoulTappoOffline_x86_64.app.tar.gz", b"")
    shell_bundle(artifacts, "windows/AsoulTappoOffline_x64-setup.exe", b"offline signature")
    notes = put(tmp_path, "notes.md", "壳升级\n".encode())
    date = "2026-11-30T00:00:00Z"
    out = tmp_path / "manifests"
    cdn, github = shell_manifests(artifacts, out, "--notes-file", notes, "--pub-date", date,
                                 "--cdn-base", "https://cdn.example.test/tappo/", "--repo", "example/client")
    files = {
        "windows-x86_64": ("windows/AsoulTappo_1.3.1_x64-setup.exe", "AsoulTappo_1.3.1_x64-setup.exe",
                           "windows signature\r\n"),
        "darwin-aarch64": ("darwin-aarch64/AsoulTappo ARM.app.tar.gz", "AsoulTappo%20ARM.app.tar.gz", "arm signature"),
        "darwin-x86_64": ("other/AsoulTappo_x86_64.app.tar.gz", "AsoulTappo_x86_64.app.tar.gz", "intel signature"),
    }
    # The CDN copy of each file sits in a directory named after its content; GitHub keeps the plain name.
    for result, url in ((cdn, lambda path, filename: "https://cdn.example.test/tappo/shell/v1.3.1/"
                                                     f"{content_id(artifacts, path)}/{filename}"),
                        (github, lambda path, filename: "https://github.com/example/client/releases/download/"
                                                        f"v1.3.1/{filename}")):
        assert result == {
            "version": "1.3.1", "notes": "壳升级\n", "pub_date": date,
            "platforms": {name: {"url": url(path, filename), "signature": signature}
                          for name, (path, filename, signature) in files.items()},
        }
    intel.write_bytes(b" \n")
    shell_manifests(artifacts, out, error="empty shell signature")
    intel.unlink()
    shell_manifests(artifacts, out, error="missing signed shell artifacts for: darwin-x86_64")


@pytest.mark.parametrize("mac_name", ["AsoulTappo.app.tar.gz", "AsoulTappo_universal.app.tar.gz"])
def test_make_shell_manifests_accepts_universal_mac_and_nsis_zip(tmp_path, mac_name):
    artifacts = tmp_path / "artifacts"
    shell_bundle(artifacts, "AsoulTappo_x64.nsis.zip", b"windows signature")
    shell_bundle(artifacts, mac_name, b"universal signature")
    cdn, github = shell_manifests(artifacts, tmp_path / "manifests")
    for manifest, mac_dir, win_dir in ((cdn, f"/{content_id(artifacts, mac_name)}",
                                        f"/{content_id(artifacts, 'AsoulTappo_x64.nsis.zip')}"),
                                       (github, "", "")):
        platforms = manifest["platforms"]
        assert platforms["darwin-aarch64"] == platforms["darwin-x86_64"]
        assert platforms["darwin-aarch64"]["url"].endswith(f"/v1.3.1{mac_dir}/{mac_name}")
        assert platforms["windows-x86_64"]["url"].endswith(f"/v1.3.1{win_dir}/AsoulTappo_x64.nsis.zip")
