#!/usr/bin/env python3
"""Announcements, minimum versions and OTA bundles of a room server.

Usage:
    notice.py show
    notice.py min 1.1.3            clients below 1.1.3 must update; "" lifts the minimum
    notice.py announce <id> <title> [body] [--days N]
    notice.py remove <id>
    notice.py policy
    notice.py min-shell <version>  "" lifts the shell minimum
    notice.py ota-put --version <v> --base-shell <sv> --base-build-id <id> [--notes <text>] [--urgent] [--url <url> ...]
    notice.py ota-remove <version>
    notice.py ota-revoke <version>

Environment:
    ASOULTAPPO_URL          server address, default http://127.0.0.1:8000
    ASOULTAPPO_ADMIN_KEY    the server's admin key

A minimum also turns away every client before 1.1.3: those send no version and only show an error.

The official server's announcements come from the main site, which replaces the whole list every minute: there,
use `min` only.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request


def call(method: str, body: dict | None = None, *, path: str = "/admin/notice") -> dict:
    url = os.environ.get("ASOULTAPPO_URL", "http://127.0.0.1:8000").rstrip("/") + path
    key = os.environ.get("ASOULTAPPO_ADMIN_KEY", "")
    if not key:
        sys.exit("ASOULTAPPO_ADMIN_KEY is not set")
    req = urllib.request.Request(
        url, method=method, data=json.dumps(body).encode() if body is not None else None,
        headers={"X-Admin-Key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            return json.loads(res.read())
    except urllib.error.HTTPError as e:
        sys.exit(f"{e.code}: {e.read().decode(errors='replace')}")


def update_policy(args: argparse.Namespace) -> dict:
    path = "/admin/release-policy"
    policy = call("GET", path=path)
    if args.cmd == "policy":
        return policy
    if args.cmd == "min-shell":
        policy["minShellVersion"] = args.version
    elif args.cmd == "ota-put":
        policy["otaBundles"].append({
            "version": args.version, "baseShellVersion": args.base_shell, "baseBuildId": args.base_build_id,
            "notes": args.notes, "urgent": args.urgent, "urls": args.url,
        })
        policy["otaRevoke"] = [v for v in policy["otaRevoke"] if v != args.version]
    else:
        policy["otaBundles"] = [bundle for bundle in policy["otaBundles"] if bundle["version"] != args.version]
        if args.cmd == "ota-revoke" and args.version not in policy["otaRevoke"]:
            policy["otaRevoke"].append(args.version)
    return call("PUT", policy, path=path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("show")
    sub.add_parser("min").add_argument("version")
    announce = sub.add_parser("announce")
    announce.add_argument("id")
    announce.add_argument("title")
    announce.add_argument("body", nargs="?", default="")
    announce.add_argument("--days", type=float, default=0, help="stop showing it after this many days")
    sub.add_parser("remove").add_argument("id")
    sub.add_parser("policy")
    sub.add_parser("min-shell").add_argument("version")
    ota_put = sub.add_parser("ota-put")
    ota_put.add_argument("--version", required=True)
    ota_put.add_argument("--base-shell", required=True)
    ota_put.add_argument("--base-build-id", required=True)
    ota_put.add_argument("--notes", default="")
    ota_put.add_argument("--urgent", action="store_true")
    ota_put.add_argument("--url", action="append", default=[])
    sub.add_parser("ota-remove").add_argument("version")
    sub.add_parser("ota-revoke").add_argument("version")
    args = parser.parse_args()

    if args.cmd in {"policy", "min-shell", "ota-put", "ota-remove", "ota-revoke"}:
        print(json.dumps(update_policy(args), ensure_ascii=False, indent=2))
        return

    notice = call("GET")
    if args.cmd == "min":
        notice["minVersion"] = args.version
    elif args.cmd == "announce":
        item = {"id": args.id, "title": args.title, "body": args.body,
                "until": time.time() + args.days * 86400 if args.days else 0}
        notice["announcements"] = [a for a in notice["announcements"] if a["id"] != args.id] + [item]
    elif args.cmd == "remove":
        notice["announcements"] = [a for a in notice["announcements"] if a["id"] != args.id]
    if args.cmd != "show":
        notice = call("PUT", notice)
    print(json.dumps(notice, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
