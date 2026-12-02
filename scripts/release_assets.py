#!/usr/bin/env python3
"""Upload files to a GitHub Release without changing a file players may already be downloading.

    release_assets.py upload [--mutable] --repo OWNER/NAME --tag TAG FILE...
    release_assets.py guard  --repo OWNER/NAME --tag TAG FILE...
    release_assets.py check  --repo OWNER/NAME --tag TAG FILE...
    release_assets.py has    [--any-content] --repo OWNER/NAME --tag TAG FILE...
    release_assets.py repair --repo OWNER/NAME --tag TAG NAME...

`upload` compares each file by name and SHA-256 (the asset's `digest`) with the release's assets:
    not on the release      uploaded
    same content            left as it is; uploading again deletes the asset first, and a download in between fails
    other content           uploaded over it while the release is a draft. On a published release this is an error,
                            reported before anything is uploaded: players may hold a latest.json whose signature is
                            for the file already there. Publish a rebuild under a new version.
With --mutable (the manifests, which do change: notes edited, old clients moved between CDN and GitHub), other content
on a published release replaces the asset without a gap a client could fall into for longer than one API call: the
new file goes up as <name>.new, then the old asset is deleted and the new one renamed.
`guard` checks what `upload` would refuse and uploads nothing. `check` exits 1 unless every file is on the release
with the same content. `has` answers without reporting an error: 0 when every file is there with the same content
(with --any-content: under its name at all), 3 when some are missing and none differs, 1 when one differs or the
release could not be read. `repair` finishes a swap that stopped between deleting <name> and renaming <name>.new, and
removes a <name>.new left next to <name>; a workflow runs it last, also after a cancel.
A release created a moment ago may be missing from GitHub's list of releases for a few seconds: a tag that is not
there is looked for again after FIND_WAITS before it counts as having no release.

Uses the gh CLI; GH_TOKEN must allow writing the repository's releases.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

Runner = Callable[..., subprocess.CompletedProcess]
PENDING = ".new"
RENAME_ATTEMPTS = 3
ABSENT = 3
# Seconds to wait before each new look for a release missing from the list (about half a minute in all).
FIND_WAITS = (2, 4, 8, 15)
sleep = time.sleep


class ReleaseError(Exception):
    pass


@dataclass(frozen=True)
class Asset:
    id: int
    sha256: str | None


@dataclass
class Plan:
    upload: list[Path] = field(default_factory=list)
    replace: list[Path] = field(default_factory=list)
    same: list[Path] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def gh(args: list[str], run: Runner) -> str:
    done = run(["gh", *args], capture_output=True, text=True, check=False)
    if done.returncode != 0:
        raise ReleaseError(f"gh {' '.join(args[:3])} failed: {(done.stderr or '').strip()[:500]}")
    return done.stdout or ""


def gh_lines(args: list[str], run: Runner) -> list[dict]:
    """Run `gh api ... --jq '<filter producing one JSON object per line>'` and parse the lines."""
    return [json.loads(line) for line in gh(args, run).splitlines() if line.strip()]


def find_release(repo: str, tag: str, run: Runner) -> dict:
    """`{id, draft}` of the release for `tag`. Drafts are not found by releases/tags/<tag>, so the list is read; a
    release just created may show there only after a few seconds (FIND_WAITS)."""
    for wait in (*FIND_WAITS, None):
        found = [r for r in gh_lines(["api", "--paginate", f"repos/{repo}/releases?per_page=100",
                                      "--jq", ".[] | {id, draft, tag_name}"], run) if r.get("tag_name") == tag]
        if found:
            return found[0]
        if wait is None:
            break
        print(f"{tag} is not in the list of releases yet; looking again in {wait}s", flush=True)
        sleep(wait)
    raise ReleaseError(f"no release for {tag} in {repo}")


def list_assets(repo: str, release_id: int, run: Runner) -> dict[str, Asset]:
    """Asset name -> its id and the hex SHA-256 of its digest (None when GitHub reports none)."""
    assets = {}
    for asset in gh_lines(["api", "--paginate", f"repos/{repo}/releases/{release_id}/assets?per_page=100",
                           "--jq", ".[] | {id, name, digest}"], run):
        digest = asset.get("digest") or ""
        assets[asset["name"]] = Asset(int(asset["id"]),
                                      digest.removeprefix("sha256:") if digest.startswith("sha256:") else None)
    return assets


def plan(files: list[Path], assets: dict[str, Asset], draft: bool, mutable: bool = False) -> Plan:
    result = Plan()
    for path in files:
        if not path.is_file():
            result.errors.append(f"{path} does not exist")
            continue
        there = assets.get(path.name)
        if there is None:
            result.upload.append(path)
            continue
        if there.sha256 is not None and there.sha256 == sha256_of(path):
            result.same.append(path)
        elif draft:
            result.upload.append(path)
        elif mutable:
            result.replace.append(path)
        elif there.sha256 is None:
            result.errors.append(f"{path.name}: GitHub reports no digest for the published asset, so it cannot be "
                                 "compared; delete the asset by hand if it really must be replaced")
        else:
            result.errors.append(f"{path.name}: the published release has a different file under this name "
                                 f"(sha256 {there.sha256}, this run {sha256_of(path)}). Players may have a manifest "
                                 "signed for the published one; release the rebuild as a new version")
    return result


def replace(repo: str, tag: str, release_id: int, path: Path, assets: dict[str, Asset], run: Runner) -> None:
    """Swap the published asset named like `path` for `path`: upload as <name>.new, delete the old, rename."""
    name, pending = path.name, path.name + PENDING
    if pending in assets:  # left by a run that stopped halfway
        gh(["api", "-X", "DELETE", f"repos/{repo}/releases/assets/{assets[pending].id}"], run)
    with tempfile.TemporaryDirectory() as tmp:
        staged = Path(tmp) / pending
        shutil.copyfile(path, staged)
        gh(["release", "upload", tag, "--repo", repo, "--clobber", str(staged)], run)
    new = list_assets(repo, release_id, run).get(pending)
    if new is None or new.sha256 not in (None, sha256_of(path)):
        raise ReleaseError(f"{pending} is not on {tag} as uploaded")
    gh(["api", "-X", "DELETE", f"repos/{repo}/releases/assets/{assets[name].id}"], run)
    try:
        rename(repo, new.id, name, run)
    except ReleaseError as e:
        raise ReleaseError(f"{name} is deleted and {pending} could not be renamed to it ({e}); the repair step "
                           "or the next run finishes it") from None


def rename(repo: str, asset_id: int, name: str, run: Runner) -> None:
    for attempt in range(1, RENAME_ATTEMPTS + 1):
        try:
            gh(["api", "-X", "PATCH", f"repos/{repo}/releases/assets/{asset_id}", "-f", f"name={name}"], run)
            return
        except ReleaseError:
            if attempt == RENAME_ATTEMPTS:
                raise


def repair(repo: str, names: list[str], assets: dict[str, Asset], run: Runner) -> None:
    for name in names:
        pending = assets.get(name + PENDING)
        if pending is None:
            continue
        if name in assets:
            print(f"{name}{PENDING}: removing what a stopped run left", flush=True)
            gh(["api", "-X", "DELETE", f"repos/{repo}/releases/assets/{pending.id}"], run)
        else:
            print(f"{name}: finishing a swap that stopped halfway", flush=True)
            rename(repo, pending.id, name, run)


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=("upload", "guard", "check", "has", "repair"))
    ap.add_argument("--repo", required=True)
    ap.add_argument("--tag", required=True)
    ap.add_argument("--mutable", action="store_true", help="files whose content may change on a published release")
    ap.add_argument("--any-content", action="store_true", help="has: only whether each name is on the release")
    ap.add_argument("files", nargs="+", type=Path)
    return ap.parse_args(argv)


def main(argv: list[str] | None = None, run: Runner = subprocess.run) -> int:
    args = parse_args(argv)
    try:
        release = find_release(args.repo, args.tag, run)
        assets = list_assets(args.repo, release["id"], run)
        if args.command == "repair":
            repair(args.repo, [p.name for p in args.files], assets, run)
            return 0
        draft = bool(release.get("draft"))
        if args.command == "has" and args.any_content:
            absent = [p.name for p in args.files if p.name not in assets]
            print(f"not on {args.tag}: {', '.join(absent)}" if absent else f"all on {args.tag}", flush=True)
            return ABSENT if absent else 0
        result = plan(args.files, assets, draft, args.mutable)
        if args.command in ("check", "has"):
            absent = [p.name for p in result.upload if p.name not in assets]
            differ = [p.name for p in result.upload + result.replace if p.name in assets] + result.errors
            if not absent and not differ:
                print(f"{len(result.same)} file(s) on {args.tag} match", flush=True)
                return 0
            if args.command == "check":
                raise ReleaseError("not on the release as built: " + ", ".join(absent + differ))
            print(f"on {args.tag} with other content: {', '.join(differ)}" if differ
                  else f"not on {args.tag}: {', '.join(absent)}", flush=True)
            return 1 if differ else ABSENT
        if result.errors:
            for error in result.errors:
                print(f"::error::{error}", flush=True)
            return 1
        if args.command == "guard":
            print(f"{args.tag} takes these files", flush=True)
            return 0
        for path in result.same:
            print(f"{path.name}: already on {args.tag}", flush=True)
        if result.upload:
            print(f"uploading {len(result.upload)} file(s) to {args.tag} ({'draft' if draft else 'published'})",
                  flush=True)
            gh(["release", "upload", args.tag, "--repo", args.repo, "--clobber", *map(str, result.upload)], run)
        for path in result.replace:
            print(f"{path.name}: replacing on the published {args.tag}", flush=True)
            replace(args.repo, args.tag, release["id"], path, assets, run)
        # A <name>.new left by a swap that stopped halfway, now that <name> is in place.
        for path in result.upload + result.same:
            if path.name + PENDING in assets:
                gh(["api", "-X", "DELETE", f"repos/{args.repo}/releases/assets/{assets[path.name + PENDING].id}"], run)
        return 0
    except ReleaseError as e:
        print(f"::error::release_assets: {e}", flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
