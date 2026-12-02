"""scripts/release_assets.py: which files go up to a GitHub Release, with `gh` replaced by a fake release."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "release_assets.py"
_spec = importlib.util.spec_from_file_location("release_assets", SCRIPT)
ra = importlib.util.module_from_spec(_spec)
sys.modules.setdefault("release_assets", ra)
_spec.loader.exec_module(ra)

REPO, TAG = "example/app", "v1.3.1"


def digest(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


class FakeGh:
    """One release with assets name -> (id, digest); uploads, deletes and renames change them."""

    def __init__(self, draft: bool, assets: dict[str, bytes | None], fail: str | None = None, fail_times: int = 99,
                 unlisted_reads: int = 0):
        self.draft = draft
        # The release is missing from the first reads of the list, as one just created can be.
        self.unlisted_reads = unlisted_reads
        self.assets = {name: (i + 1, None if data is None else digest(data)) for i, (name, data) in enumerate(assets.items())}
        self.next_id = 100
        self.fail, self.fail_times = fail, fail_times
        self.calls: list[list[str]] = []

    def _fails(self, kind: str) -> bool:
        if self.fail == kind and self.fail_times > 0:
            self.fail_times -= 1
            return True
        return False

    def __call__(self, cmd, capture_output=False, text=False, check=False):
        self.calls.append(cmd)
        ok = subprocess.CompletedProcess(cmd, 0, "", "")
        bad = subprocess.CompletedProcess(cmd, 1, "", "boom")
        if cmd[1:3] == ["release", "upload"]:
            if self._fails("upload"):
                return bad
            for path in map(Path, cmd[7:]):
                self.assets[path.name] = (self.next_id, digest(path.read_bytes()))
                self.next_id += 1
            return ok
        if cmd[1] == "api" and cmd[2] == "-X":
            asset_id = int(cmd[4].rsplit("/", 1)[1])
            name = next(n for n, (i, _) in self.assets.items() if i == asset_id)
            if cmd[3] == "DELETE":
                del self.assets[name]
            else:
                if self._fails("rename"):
                    return bad
                assert cmd[5:7] == ["-f", cmd[6]] and cmd[6].startswith("name=")
                new = cmd[6].removeprefix("name=")
                assert new not in self.assets, "GitHub refuses a name that is taken"
                self.assets[new] = self.assets.pop(name)
            return ok
        if cmd[3].endswith("releases?per_page=100"):
            rows = [{"id": 1, "draft": False, "tag_name": "v1.3.0"}, {"id": 7, "draft": self.draft, "tag_name": TAG}]
            if self.unlisted_reads > 0:
                self.unlisted_reads -= 1
                rows = rows[:1]
        else:
            assert cmd[3] == f"repos/{REPO}/releases/7/assets?per_page=100"
            rows = [{"id": i, "name": n, "digest": d} for n, (i, d) in self.assets.items()]
        return subprocess.CompletedProcess(cmd, 0, "".join(json.dumps(r) + "\n" for r in rows), "")

    def uploads(self) -> list[list[str]]:
        return [c for c in self.calls if c[1:3] == ["release", "upload"]]

    def content(self) -> dict[str, str | None]:
        return {name: d for name, (_, d) in self.assets.items()}


@pytest.fixture(autouse=True)
def waits(monkeypatch) -> list[float]:
    """The waits before looking for a release again, taken at once."""
    taken: list[float] = []
    monkeypatch.setattr(ra, "sleep", taken.append)
    return taken


def files(tmp_path: Path, **contents: bytes) -> list[Path]:
    out = []
    for name, data in contents.items():
        path = tmp_path / name.replace("_", ".")
        path.write_bytes(data)
        out.append(path)
    return out


def main(*args, gh):
    return ra.main([args[0], "--repo", REPO, "--tag", TAG, *map(str, args[1:])], run=gh)


def test_new_files_go_up_and_same_files_stay(tmp_path):
    new, same = files(tmp_path, new_exe=b"new", same_dmg=b"same")
    gh = FakeGh(False, {"same.dmg": b"same"})
    assert main("upload", new, same, gh=gh) == 0
    assert gh.uploads() == [["gh", "release", "upload", TAG, "--repo", REPO, "--clobber", str(new)]]


def test_nothing_is_uploaded_when_everything_is_there(tmp_path):
    (same,) = files(tmp_path, same_exe=b"same")
    gh = FakeGh(False, {"same.exe": b"same"})
    assert main("upload", same, gh=gh) == 0
    assert main("upload", "--mutable", same, gh=gh) == 0
    assert gh.uploads() == []


def test_a_draft_takes_a_rebuild(tmp_path):
    (exe,) = files(tmp_path, a_exe=b"rebuilt")
    gh = FakeGh(True, {"a.exe": b"first build", "b.sig": None})
    assert main("upload", exe, gh=gh) == 0
    assert gh.uploads() == [["gh", "release", "upload", TAG, "--repo", REPO, "--clobber", str(exe)]]


@pytest.mark.parametrize("there,message", [(b"first build", "different file"), (None, "no digest")])
def test_a_published_release_refuses_a_rebuild_before_uploading_anything(tmp_path, capsys, there, message):
    new, exe = files(tmp_path, new_dmg=b"new", a_exe=b"rebuilt")
    gh = FakeGh(False, {"a.exe": there})
    assert main("upload", new, exe, gh=gh) == 1
    assert main("guard", new, exe, gh=gh) == 1
    assert gh.uploads() == []
    assert message in capsys.readouterr().out


def test_guard_passes_what_upload_would_take(tmp_path):
    new, same = files(tmp_path, new_exe=b"new", same_dmg=b"same")
    gh = FakeGh(False, {"same.dmg": b"same"})
    assert main("guard", new, same, gh=gh) == 0
    assert gh.uploads() == []


def test_a_mutable_file_on_a_published_release_is_swapped_in(tmp_path):
    (latest,) = files(tmp_path, latest_json=b'{"to": "cdn"}')
    gh = FakeGh(False, {"latest.json": b'{"to": "github"}', "latest.json.new": b"left by a stopped run"})
    assert main("upload", "--mutable", latest, gh=gh) == 0
    assert gh.content() == {"latest.json": digest(b'{"to": "cdn"}')}
    # the new file was up before the old one went away
    kinds = [c[3] if c[2] == "-X" else c[1] for c in gh.calls if c[1] in ("release", "api") and c[2] != "--paginate"]
    assert kinds == ["DELETE", "release", "DELETE", "PATCH"]
    assert gh.uploads()[0][-1].endswith("/latest.json.new")


def test_a_failed_upload_of_the_swap_leaves_the_old_file(tmp_path):
    (latest,) = files(tmp_path, latest_json=b"new")
    gh = FakeGh(False, {"latest.json": b"old"}, fail="upload")
    assert main("upload", "--mutable", latest, gh=gh) == 1
    assert gh.content() == {"latest.json": digest(b"old")}


@pytest.mark.parametrize("fail_times,code", [(2, 0), (3, 1)])
def test_the_rename_is_retried(tmp_path, capsys, fail_times, code):
    (latest,) = files(tmp_path, latest_json=b"new")
    gh = FakeGh(False, {"latest.json": b"old"}, fail="rename", fail_times=fail_times)
    assert main("upload", "--mutable", latest, gh=gh) == code
    if code == 0:
        assert gh.content() == {"latest.json": digest(b"new")}
    else:
        assert gh.content() == {"latest.json.new": digest(b"new")}
        assert "repair step" in capsys.readouterr().out
        # a second run cleans up and finishes
        gh.fail = None
        assert main("upload", "--mutable", latest, gh=gh) == 0
        assert gh.content() == {"latest.json": digest(b"new")}


@pytest.mark.parametrize("draft", [True, False])
def test_check_and_has(tmp_path, capsys, draft):
    a, b = files(tmp_path, latest_json=b"{}", a_exe=b"a")
    gh = FakeGh(draft, {"latest.json": b"{}", "a.exe": b"a"})
    assert main("check", a, b, gh=gh) == 0 and main("has", a, b, gh=gh) == 0
    for assets, has in (({"a.exe": b"a"}, ra.ABSENT), ({"latest.json": b"[]", "a.exe": b"a"}, 1),
                        ({"latest.json": b"[]"}, 1)):
        gh = FakeGh(draft, assets)
        assert main("has", a, b, gh=gh) == has
        assert "::error::" not in capsys.readouterr().out
        assert main("check", a, b, gh=gh) == 1
        assert "::error::" in capsys.readouterr().out
        assert gh.uploads() == []


def test_has_any_content(tmp_path):
    (sig,) = files(tmp_path, m_sig=b"a new signature")
    assert main("has", "--any-content", sig, gh=FakeGh(False, {"m.sig": b"an old signature"})) == 0
    assert main("has", "--any-content", sig, gh=FakeGh(False, {})) == ra.ABSENT


def test_has_is_not_absent_when_github_fails(tmp_path):
    (a,) = files(tmp_path, a_exe=b"a")
    failing = lambda cmd, **kw: subprocess.CompletedProcess(cmd, 1, "", "HTTP 503")
    assert main("has", a, gh=failing) == 1
    assert main("has", "--any-content", a, gh=failing) == 1


@pytest.mark.parametrize("before,after", [
    ({"latest.json.new": b"new"}, {"latest.json": b"new"}),                     # stopped after the delete
    ({"latest.json": b"old", "latest.json.new": b"new"}, {"latest.json": b"old"}),  # stopped before the delete
    ({"latest.json": b"old"}, {"latest.json": b"old"}),
    ({}, {}),
])
def test_repair(tmp_path, before, after):
    gh = FakeGh(False, before)
    assert ra.main(["repair", "--repo", REPO, "--tag", TAG, "latest.json", "latest.github.json"], run=gh) == 0
    assert gh.content() == {name: digest(data) for name, data in after.items()}
    assert gh.uploads() == []


def test_a_release_just_created_is_looked_for_again(tmp_path, capsys, waits):
    (a,) = files(tmp_path, a_exe=b"a")
    gh = FakeGh(False, {}, unlisted_reads=2)
    assert main("upload", a, gh=gh) == 0
    assert gh.content() == {"a.exe": digest(b"a")}
    assert waits == list(ra.FIND_WAITS[:2])
    assert "not in the list of releases yet" in capsys.readouterr().out


def test_a_release_that_never_shows_is_an_error_after_the_waits(tmp_path, capsys, waits):
    (a,) = files(tmp_path, a_exe=b"a")
    gh = FakeGh(False, {}, unlisted_reads=99)
    assert main("guard", a, gh=gh) == 1
    assert waits == list(ra.FIND_WAITS)
    assert f"no release for {TAG}" in capsys.readouterr().out
    assert gh.uploads() == []


def test_errors(tmp_path):
    (a,) = files(tmp_path, a_exe=b"a")
    assert ra.main(["upload", "--repo", REPO, "--tag", "v9.9.9", str(a)], run=FakeGh(False, {})) == 1
    assert main("upload", tmp_path / "missing", gh=FakeGh(False, {})) == 1
    assert main("upload", a, gh=FakeGh(False, {}, fail="upload")) == 1
