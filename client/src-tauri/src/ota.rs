//! Incremental front-end updates (OTA) laid over the pages embedded in the shell.
//!
//! A bundle is a signed `ota-manifest.json` that lists every file of the front end: each one either comes from the
//! shell's embedded pages (`"in": "base"`, checked against the embedded `ota-base.json`) or from the bundle's own
//! archive (`"in": "ota"`). Bundles are unpacked into `<app data>/ota/slots/<sha256 of the manifest>/`.
//!
//! The version is chosen once per process, before any window exists (`install_overlay`), and every window reads the
//! same snapshot for the life of the process. A bundle runs only when, at that moment, its manifest signature, its
//! base shell (version and build id), its version (newer than the embedded pages, not revoked) and every byte of every
//! file still check out; anything else runs the embedded pages.
//!
//! A new bundle starts as `pending`, runs as `trial` and becomes `active` once the pet window reports it healthy
//! (`confirm_ota_health`). Two starts without that report, a report of a fatal error, or 60 seconds without it revoke
//! the bundle; the next start falls back to the last confirmed bundle, then the one before it, then the embedded pages.
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{Assets, Context, Manager, Runtime};
use url::Url;

use crate::update::{self, InstallEvent, CHECK_TIMEOUT, STALL_LIMIT};

pub const IDENTIFIER: &str = "io.github.len5010.asoultappo";
const MANIFEST_KIND: &str = "asoultappo.ota.v1";
const BASE_KIND: &str = "asoultappo.ota.base.v1";
const BASE_FILE: &str = "ota-base.json";
const MANIFEST_FILE: &str = "ota-manifest.json";
const SIG_FILE: &str = "ota-manifest.json.sig";
const STATE_FILE: &str = "state.json";
const FILES_DIR: &str = "files";
const GITHUB_RELEASES: &str = "https://github.com/Asasfans-Next/AsoulTappo/releases/download";
/// Where `OtaReleaseOffer.urls` may point. The repository moved from LEN5010 to Asasfans-Next; the old address
/// stays trusted because GitHub redirects it and a server may still offer URLs written under that name.
const TRUSTED_PREFIXES: [&str; 3] = [
    "https://dl.len5010.top/",
    "https://github.com/Asasfans-Next/AsoulTappo/",
    "https://github.com/LEN5010/AsoulTappo/",
];
/// Starts of a trial without a health report after which the bundle is revoked.
const MAX_TRIES: u32 = 2;
const WATCHDOG: Duration = Duration::from_secs(60);
const MAX_MANIFEST: u64 = 1024 * 1024;
const MAX_SIG: u64 = 64 * 1024;
const MAX_ARCHIVE: u64 = 64 * 1024 * 1024;
const MAX_UNPACKED: u64 = 128 * 1024 * 1024;

// ---- the shared contract (client/src/otaContract.ts) ----

#[derive(Deserialize, Clone, PartialEq, Debug)]
struct FileEntry {
    sha256: String,
    size: u64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BaseManifest {
    kind: String,
    shell_version: String,
    base_build_id: String,
    files: HashMap<String, FileEntry>,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Source {
    Base,
    Ota,
}

#[derive(Deserialize, Clone, Debug)]
struct ManifestEntry {
    sha256: String,
    size: u64,
    #[serde(rename = "in")]
    source: Source,
}

#[derive(Deserialize, Clone, Debug)]
struct ArchiveEntry {
    name: String,
    sha256: String,
    size: u64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct OtaManifest {
    kind: String,
    identifier: String,
    bundle_version: String,
    base_shell_version: String,
    base_build_id: String,
    archive: ArchiveEntry,
    files: HashMap<String, ManifestEntry>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OtaReleaseOffer {
    version: String,
    base_shell_version: String,
    base_build_id: String,
    #[serde(default)]
    urls: Option<Vec<String>>,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Embedded,
    Trial,
    Confirmed,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellUpdateInfo {
    shell_version: String,
    embedded_version: String,
    active_bundle_version: Option<String>,
    base_build_id: Option<String>,
    mode: Mode,
    staged_shell_version: Option<String>,
    staged_ota_version: Option<String>,
    blocked_ota_versions: Vec<String>,
}

// ---- state.json ----

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
struct SlotRef {
    id: String,
    version: String,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
struct Trial {
    id: String,
    version: String,
    tries: u32,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Default, Debug)]
struct State {
    #[serde(default)]
    active: Option<SlotRef>,
    #[serde(default)]
    pending: Option<SlotRef>,
    #[serde(default)]
    trial: Option<Trial>,
    #[serde(default)]
    previous_good: Option<SlotRef>,
    #[serde(default)]
    revoked: Vec<String>,
}

impl State {
    fn revoke(&mut self, version: &str) {
        if !self.revoked.iter().any(|v| v == version) {
            self.revoked.push(version.to_string());
        }
    }

    fn referenced(&self) -> HashSet<String> {
        let mut ids: HashSet<String> = [&self.active, &self.pending, &self.previous_good]
            .into_iter()
            .flatten()
            .map(|s| s.id.clone())
            .collect();
        if let Some(t) = &self.trial {
            ids.insert(t.id.clone());
        }
        ids
    }
}

// ---- checks ----

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn newer(version: &str, than: &str) -> bool {
    match (semver::Version::parse(version), semver::Version::parse(than)) {
        (Ok(a), Ok(b)) => a > b,
        _ => false,
    }
}

/// A relative path with `/` between plain names: no root, no `.` or `..`, no drive letters or backslashes.
fn safe_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 512
        && key != BASE_FILE
        && !key.contains(['\\', ':'])
        && !key.chars().any(char::is_control)
        && key.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

/// A plain file name in the manifest's own directory.
fn safe_name(name: &str) -> bool {
    safe_key(name) && !name.contains('/') && name.len() <= 128
}

fn key_path(root: &Path, key: &str) -> PathBuf {
    key.split('/').fold(root.to_path_buf(), |path, part| path.join(part))
}

fn decode_b64_text(bytes: &[u8]) -> Result<String, String> {
    use base64::Engine;
    let trimmed: Vec<u8> = bytes.iter().copied().filter(|b| !b.is_ascii_whitespace()).collect();
    let decoded = base64::engine::general_purpose::STANDARD.decode(trimmed).map_err(|e| e.to_string())?;
    String::from_utf8(decoded).map_err(|e| e.to_string())
}

/// `pubkey` and `sig` are base64 of minisign's text files, as Tauri's signer writes them.
fn verify_signature(pubkey: &str, data: &[u8], sig: &[u8]) -> Result<(), String> {
    let key = minisign_verify::PublicKey::decode(&decode_b64_text(pubkey.as_bytes())?).map_err(|e| format!("public key: {e}"))?;
    let signature =
        minisign_verify::Signature::decode(&decode_b64_text(sig)?).map_err(|e| format!("signature: {e}"))?;
    key.verify(data, &signature, false).map_err(|e| format!("signature: {e}"))
}

/// What the running shell offers a bundle to build on.
#[derive(Clone)]
pub struct Env {
    /// `<app data>`; the bundles live in `ota/` under it.
    data_dir: Option<PathBuf>,
    shell_version: String,
    base: Option<Arc<BaseManifest>>,
    pubkey: Option<String>,
}

impl Env {
    fn ota_dir(&self) -> Option<PathBuf> {
        self.data_dir.as_ref().map(|d| d.join("ota"))
    }

    fn embedded_version(&self) -> &str {
        self.base.as_ref().map_or(&self.shell_version, |b| &b.shell_version)
    }

    fn base_build_id(&self) -> Option<&str> {
        self.base.as_ref().map(|b| b.base_build_id.as_str())
    }

    /// Signature, fields, base and version of a manifest; not the files.
    fn verified_manifest(&self, revoked: &[String], bytes: &[u8], sig: &[u8]) -> Result<OtaManifest, String> {
        let base = self.base.as_ref().ok_or("this shell has no ota-base.json")?;
        let pubkey = self.pubkey.as_deref().ok_or("this shell has no update key")?;
        verify_signature(pubkey, bytes, sig)?;
        let m: OtaManifest = serde_json::from_slice(bytes).map_err(|e| format!("manifest: {e}"))?;
        if m.kind != MANIFEST_KIND || m.identifier != IDENTIFIER {
            return Err("manifest of another kind or app".into());
        }
        if m.base_shell_version != self.shell_version || m.base_build_id != base.base_build_id {
            return Err(format!("built on shell {} ({}), not this one", m.base_shell_version, m.base_build_id));
        }
        if !update::valid(&m.bundle_version) || !newer(&m.bundle_version, self.embedded_version()) {
            return Err(format!("{} is not newer than the embedded {}", m.bundle_version, self.embedded_version()));
        }
        if revoked.contains(&m.bundle_version) {
            return Err(format!("{} is revoked", m.bundle_version));
        }
        if !safe_name(&m.archive.name) || !is_hex64(&m.archive.sha256) || m.archive.size > MAX_ARCHIVE {
            return Err("bad archive entry".into());
        }
        if !m.files.contains_key("index.html") {
            return Err("no index.html".into());
        }
        let mut unpacked = 0u64;
        for (key, entry) in &m.files {
            if !safe_key(key) || !is_hex64(&entry.sha256) {
                return Err(format!("bad file entry {key:?}"));
            }
            match entry.source {
                Source::Base => {
                    let embedded = base.files.get(key).ok_or_else(|| format!("{key}: not in the embedded pages"))?;
                    if embedded.size != entry.size || !embedded.sha256.eq_ignore_ascii_case(&entry.sha256) {
                        return Err(format!("{key}: differs from the embedded pages"));
                    }
                }
                Source::Ota => {
                    unpacked += entry.size;
                    if unpacked > MAX_UNPACKED {
                        return Err("bundle too large".into());
                    }
                }
            }
        }
        Ok(m)
    }
}

/// One bundle as the process serves it: its own files in memory, the rest from the embedded pages.
pub struct Snapshot {
    id: String,
    version: String,
    files: HashMap<String, SnapFile>,
}

enum SnapFile {
    Ota(Arc<[u8]>),
    Base,
}

fn read_limited(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !meta.is_file() || meta.len() > limit {
        return Err(format!("{}: not a plain file within limits", path.display()));
    }
    fs::read(path).map_err(|e| format!("{}: {e}", path.display()))
}

/// Everything a bundle in `dir` must satisfy to run, with its files read and checked byte for byte.
fn load_slot(env: &Env, revoked: &[String], dir: &Path, id: &str) -> Result<Snapshot, String> {
    if !is_hex64(id) {
        return Err("bad slot id".into());
    }
    let manifest_bytes = read_limited(&dir.join(MANIFEST_FILE), MAX_MANIFEST)?;
    let sig = read_limited(&dir.join(SIG_FILE), MAX_SIG)?;
    if sha256_hex(&manifest_bytes) != id {
        return Err("manifest does not match its slot".into());
    }
    let manifest = env.verified_manifest(revoked, &manifest_bytes, &sig)?;
    let root = dir.join(FILES_DIR);
    let mut files = HashMap::with_capacity(manifest.files.len());
    for (key, entry) in manifest.files {
        let file = match entry.source {
            Source::Base => SnapFile::Base,
            Source::Ota => {
                let bytes = read_limited(&key_path(&root, &key), entry.size)?;
                if bytes.len() as u64 != entry.size || sha256_hex(&bytes) != entry.sha256 {
                    return Err(format!("{key}: content differs from the manifest"));
                }
                SnapFile::Ota(bytes.into())
            }
        };
        files.insert(key, file);
    }
    Ok(Snapshot { id: id.to_string(), version: manifest.bundle_version, files })
}

fn slot_dir(ota_dir: &Path, id: &str) -> Option<PathBuf> {
    is_hex64(id).then(|| ota_dir.join("slots").join(id))
}

fn read_state(ota_dir: &Path) -> State {
    fs::read(ota_dir.join(STATE_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

/// Replaces state.json in one step, flushed to disk before it returns.
fn write_state(ota_dir: &Path, state: &State) -> Result<(), String> {
    fs::create_dir_all(ota_dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(ota_dir).map_err(|e| e.to_string())?;
    file.write_all(&json).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(ota_dir.join(STATE_FILE)).map_err(|e| e.error.to_string())?;
    Ok(())
}

/// Removes slots no longer named in `state`.
fn cleanup_slots(ota_dir: &Path, state: &State) {
    let keep = state.referenced();
    let Ok(entries) = fs::read_dir(ota_dir.join("slots")) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !keep.contains(&name) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// Unpacks the bundle's own files into `dest`. Only plain files listed as `"in": "ota"` with their listed sizes;
/// links, absolute paths, `..`, duplicates and anything past `MAX_UNPACKED` are refused.
fn extract(archive: &[u8], dest: &Path, manifest: &OtaManifest) -> Result<(), String> {
    let expected: HashMap<&str, &ManifestEntry> =
        manifest.files.iter().filter(|(_, e)| e.source == Source::Ota).map(|(k, e)| (k.as_str(), e)).collect();
    fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    // Bounds what the decoder may produce, headers and long names included.
    let gz = flate2::read::GzDecoder::new(archive).take(MAX_UNPACKED + 1024 * 1024);
    let mut tar = tar::Archive::new(gz);
    let mut seen = HashSet::new();
    let mut total = 0u64;
    for entry in tar.entries().map_err(|e| e.to_string())? {
        let mut entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path().map_err(|e| e.to_string())?.into_owned();
        let mut parts = Vec::new();
        for component in path.components() {
            match component {
                Component::Normal(part) => parts.push(part.to_str().ok_or("archive path is not UTF-8")?.to_string()),
                Component::CurDir => {}
                _ => return Err(format!("archive path {} leaves the bundle", path.display())),
            }
        }
        let key = parts.join("/");
        let kind = entry.header().entry_type();
        if kind.is_dir() {
            if !key.is_empty() && !safe_key(&key) {
                return Err(format!("archive path {key:?}"));
            }
            continue;
        }
        if !kind.is_file() {
            return Err(format!("archive entry {key:?} is not a plain file"));
        }
        if !safe_key(&key) {
            return Err(format!("archive path {key:?}"));
        }
        let want = expected.get(key.as_str()).ok_or_else(|| format!("{key}: not in the manifest"))?;
        if !seen.insert(key.clone()) {
            return Err(format!("{key}: twice in the archive"));
        }
        let size = entry.header().size().map_err(|e| e.to_string())?;
        if size != want.size {
            return Err(format!("{key}: size differs from the manifest"));
        }
        total += size;
        if total > MAX_UNPACKED {
            return Err("archive too large".into());
        }
        let out = key_path(dest, &key);
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&out).map_err(|e| format!("{key}: {e}"))?;
        let copied = std::io::copy(&mut (&mut entry).take(size + 1), &mut file).map_err(|e| e.to_string())?;
        if copied != size {
            return Err(format!("{key}: truncated"));
        }
        file.sync_all().map_err(|e| e.to_string())?;
    }
    if let Some(missing) = expected.keys().find(|k| !seen.contains(**k)) {
        return Err(format!("{missing}: missing from the archive"));
    }
    Ok(())
}

/// Checks a downloaded bundle completely and moves it into its slot. Leaves state.json alone.
fn stage_bundle(env: &Env, revoked: &[String], manifest_bytes: &[u8], sig: &[u8], archive: &[u8]) -> Result<SlotRef, String> {
    let manifest = env.verified_manifest(revoked, manifest_bytes, sig)?;
    if archive.len() as u64 != manifest.archive.size || sha256_hex(archive) != manifest.archive.sha256 {
        return Err("archive differs from the manifest".into());
    }
    let ota_dir = env.ota_dir().ok_or("no app data folder")?;
    let id = sha256_hex(manifest_bytes);
    let target = slot_dir(&ota_dir, &id).ok_or("bad slot id")?;
    let slot = SlotRef { id: id.clone(), version: manifest.bundle_version.clone() };
    if target.exists() {
        if load_slot(env, revoked, &target, &id).is_ok() {
            return Ok(slot);
        }
        fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
    }
    // Unpacked next to the slots, so the final rename stays on one volume.
    let tmp_root = ota_dir.join("tmp");
    fs::create_dir_all(&tmp_root).map_err(|e| e.to_string())?;
    fs::create_dir_all(ota_dir.join("slots")).map_err(|e| e.to_string())?;
    let tmp = tempfile::Builder::new().prefix("slot-").tempdir_in(&tmp_root).map_err(|e| e.to_string())?;
    extract(archive, &tmp.path().join(FILES_DIR), &manifest)?;
    fs::write(tmp.path().join(MANIFEST_FILE), manifest_bytes).map_err(|e| e.to_string())?;
    fs::write(tmp.path().join(SIG_FILE), sig).map_err(|e| e.to_string())?;
    // The same check every start makes, on what was actually written.
    load_slot(env, revoked, tmp.path(), &id)?;
    let unpacked = tmp.keep();
    if let Err(e) = fs::rename(&unpacked, &target) {
        let _ = fs::remove_dir_all(&unpacked);
        return Err(e.to_string());
    }
    Ok(slot)
}

/// `offer.urls` that point at the official CDN or GitHub repository and name a manifest.
fn trusted_url(raw: &str) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    let plain = url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path().ends_with(&format!("/{MANIFEST_FILE}"));
    let official = url.scheme() == "https" && TRUSTED_PREFIXES.iter().any(|p| url.as_str().starts_with(p));
    #[cfg(test)]
    let official = official || url.as_str().starts_with("http://127.0.0.1:");
    (plain && official).then_some(url)
}

fn default_urls(cdn_base: &str, version: &str) -> Vec<Url> {
    [
        format!("{}/ota/v{version}/{MANIFEST_FILE}", cdn_base.trim_end_matches('/')),
        format!("{GITHUB_RELEASES}/web-v{version}/{MANIFEST_FILE}"),
    ]
    .iter()
    .filter_map(|u| Url::parse(u).ok())
    .collect()
}

/// The offer's trusted manifest URLs; the official CDN and then GitHub when it names none.
fn candidate_urls(offer: &OtaReleaseOffer, cdn_base: &str) -> Vec<Url> {
    let trusted: Vec<Url> = offer.urls.iter().flatten().filter_map(|u| trusted_url(u)).collect();
    if trusted.is_empty() {
        default_urls(cdn_base, &offer.version)
    } else {
        trusted
    }
}

async fn fetch_limited(
    client: &reqwest::Client,
    url: &Url,
    limit: u64,
    mut on_chunk: impl FnMut(usize, Option<u64>),
) -> Result<Vec<u8>, String> {
    let mut response = tokio::time::timeout(CHECK_TIMEOUT, client.get(url.as_str()).send())
        .await
        .map_err(|_| "request timed out".to_string())?
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let total = response.content_length();
    if total.is_some_and(|t| t > limit) {
        return Err("response too large".into());
    }
    let mut bytes = Vec::with_capacity(total.unwrap_or(0).min(limit) as usize);
    loop {
        let chunk = tokio::time::timeout(STALL_LIMIT, response.chunk())
            .await
            .map_err(|_| "download stalled".to_string())?
            .map_err(|e| e.to_string())?;
        let Some(chunk) = chunk else { break };
        if (bytes.len() + chunk.len()) as u64 > limit {
            return Err("response too large".into());
        }
        bytes.extend_from_slice(&chunk);
        on_chunk(chunk.len(), total);
    }
    Ok(bytes)
}

// ---- the process's bundle ----

pub struct Ota {
    env: Env,
    snapshot: Option<Arc<Snapshot>>,
    mode: Mutex<Mode>,
    /// Lines for the log, which is not open yet when the bundle is chosen.
    notes: Mutex<Vec<String>>,
    /// Serializes every read-modify-write of state.json.
    state_lock: Mutex<()>,
    download: tauri::async_runtime::Mutex<()>,
}

static OTA: OnceLock<Arc<Ota>> = OnceLock::new();

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Ota {
    fn new(env: Env, snapshot: Option<Snapshot>, mode: Mode, notes: Vec<String>) -> Self {
        Ota {
            env,
            snapshot: snapshot.map(Arc::new),
            mode: Mutex::new(mode),
            notes: Mutex::new(notes),
            state_lock: Mutex::new(()),
            download: tauri::async_runtime::Mutex::new(()),
        }
    }

    /// Chooses this process's bundle and records the choice in state.json (`pending` becomes `trial`, a trial's start
    /// is counted before it runs).
    fn boot(env: Env) -> Self {
        let mut notes = Vec::new();
        let Some(ota_dir) = env.ota_dir() else {
            notes.push("no app data folder: embedded pages".into());
            return Ota::new(env, None, Mode::Embedded, notes);
        };
        if env.base.is_none() || env.pubkey.is_none() {
            notes.push("no ota-base.json or update key in this shell: embedded pages".into());
            return Ota::new(env, None, Mode::Embedded, notes);
        }
        let mut state = read_state(&ota_dir);
        let before = state.clone();
        let load = |slot_id: &str, state: &State| -> Result<Snapshot, String> {
            let dir = slot_dir(&ota_dir, slot_id).ok_or("bad slot id")?;
            load_slot(&env, &state.revoked, &dir, slot_id)
        };

        if let Some(p) = state.pending.take() {
            notes.push(format!("{}: downloaded, starting its trial", p.version));
            state.trial = Some(Trial { id: p.id, version: p.version, tries: 0 });
        }
        if let Some(trial) = state.trial.clone() {
            match load(&trial.id, &state) {
                Err(e) => {
                    notes.push(format!("{}: trial bundle unusable: {e}", trial.version));
                    state.trial = None;
                }
                Ok(_) if trial.tries >= MAX_TRIES => {
                    notes.push(format!("{}: {} starts without a health report, revoked", trial.version, trial.tries));
                    state.revoke(&trial.version);
                    state.trial = None;
                }
                Ok(snapshot) => {
                    state.trial = Some(Trial { tries: trial.tries + 1, ..trial.clone() });
                    // The start is counted on disk before the bundle runs, or it would never be counted.
                    match write_state(&ota_dir, &state) {
                        Ok(()) => {
                            notes.push(format!("{}: trial start {}", trial.version, trial.tries + 1));
                            return Ota::new(env, Some(snapshot), Mode::Trial, notes);
                        }
                        Err(e) => {
                            notes.push(format!("{}: cannot record the trial start ({e}), not running it", trial.version));
                            state.trial = Some(trial);
                        }
                    }
                }
            }
        }

        // The last confirmed bundle, then the one before it.
        let mut chosen = None;
        if let Some(active) = state.active.clone() {
            match load(&active.id, &state) {
                Ok(snapshot) => chosen = Some(snapshot),
                Err(e) => {
                    notes.push(format!("{}: confirmed bundle unusable: {e}", active.version));
                    state.active = None;
                }
            }
        }
        if chosen.is_none() {
            if let Some(previous) = state.previous_good.take() {
                match load(&previous.id, &state) {
                    Ok(snapshot) => {
                        notes.push(format!("{}: back to the bundle before", previous.version));
                        state.active = Some(previous);
                        chosen = Some(snapshot);
                    }
                    Err(e) => notes.push(format!("{}: earlier bundle unusable: {e}", previous.version)),
                }
            }
        }
        if state != before {
            if let Err(e) = write_state(&ota_dir, &state) {
                notes.push(format!("cannot save the bundle state: {e}"));
            }
        }
        let mode = if chosen.is_some() { Mode::Confirmed } else { Mode::Embedded };
        Ota::new(env, chosen, mode, notes)
    }

    fn mode(&self) -> Mode {
        *lock(&self.mode)
    }

    fn running_version(&self) -> Option<&str> {
        self.snapshot.as_ref().map(|s| s.version.as_str())
    }

    /// The version of the pages this process shows.
    fn effective_version(&self) -> &str {
        self.running_version().unwrap_or_else(|| self.env.embedded_version())
    }

    fn state(&self) -> State {
        self.env.ota_dir().map(|d| read_state(&d)).unwrap_or_default()
    }

    /// Changes state.json under the state lock.
    fn update_state<T>(&self, change: impl FnOnce(&mut State, &mut Mode) -> Result<T, String>) -> Result<T, String> {
        let ota_dir = self.env.ota_dir().ok_or("no app data folder")?;
        let _guard = lock(&self.state_lock);
        let mut mode = lock(&self.mode);
        let mut state = read_state(&ota_dir);
        let mut new_mode = *mode;
        let result = change(&mut state, &mut new_mode)?;
        write_state(&ota_dir, &state)?;
        *mode = new_mode;
        Ok(result)
    }

    /// The running trial bundle reported healthy: it becomes the confirmed one.
    fn confirm(&self) -> Result<bool, String> {
        match self.mode() {
            Mode::Confirmed => return Ok(true),
            Mode::Embedded => return Ok(false),
            Mode::Trial => {}
        }
        let Some(snapshot) = self.snapshot.clone() else { return Ok(false) };
        let promoted = self.update_state(|state, mode| {
            let Some(trial) = state.trial.clone().filter(|t| t.id == snapshot.id) else {
                return Ok(false);
            };
            if state.revoked.contains(&trial.version) {
                return Ok(false);
            }
            let current = SlotRef { id: trial.id, version: trial.version };
            if state.active.as_ref() != Some(&current) {
                state.previous_good = state.active.take();
            }
            state.active = Some(current);
            state.trial = None;
            *mode = Mode::Confirmed;
            Ok(true)
        })?;
        if promoted {
            if let Some(ota_dir) = self.env.ota_dir() {
                let _guard = lock(&self.state_lock);
                cleanup_slots(&ota_dir, &read_state(&ota_dir));
            }
        }
        Ok(promoted)
    }

    /// Revokes the running trial bundle. True when the caller should restart.
    fn rollback_trial(&self) -> Result<bool, String> {
        let Some(snapshot) = self.snapshot.clone() else { return Ok(false) };
        if self.mode() != Mode::Trial {
            return Ok(false);
        }
        self.update_state(|state, mode| {
            if *mode != Mode::Trial {
                return Ok(false);
            }
            state.revoke(&snapshot.version);
            if state.trial.as_ref().is_some_and(|t| t.id == snapshot.id) {
                state.trial = None;
            }
            Ok(true)
        })
    }

    /// Adds `versions` to the revoked ones. True when the pages running now are among them.
    fn revoke(&self, versions: &[String]) -> Result<bool, String> {
        let versions: Vec<&String> = versions.iter().filter(|v| update::valid(v)).collect();
        if versions.is_empty() {
            return Ok(false);
        }
        let running = self.running_version().map(str::to_string);
        self.update_state(|state, _| {
            for v in &versions {
                state.revoke(v);
            }
            if state.pending.as_ref().is_some_and(|p| state.revoked.contains(&p.version)) {
                state.pending = None;
            }
            if state.trial.as_ref().is_some_and(|t| state.revoked.contains(&t.version)) {
                state.trial = None;
            }
            Ok(running.is_some_and(|r| state.revoked.contains(&r)))
        })
    }

    /// Downloads and checks the offered bundle from `urls` in order; it runs from the next start. False when the offer
    /// does not apply to this shell.
    async fn prepare(
        &self,
        offer: &OtaReleaseOffer,
        urls: Vec<Url>,
        emit: impl Fn(InstallEvent) + Send + Sync,
    ) -> Result<bool, String> {
        if !update::valid(&offer.version) {
            return Err("bad version".into());
        }
        let _one = self.download.lock().await;
        let ota_dir = self.env.ota_dir().ok_or("no app data folder")?;
        let base_build_id = self.env.base_build_id().ok_or("this shell has no ota-base.json")?;
        let state = self.state();
        if offer.base_shell_version != self.env.shell_version || offer.base_build_id != base_build_id {
            return Ok(false);
        }
        if state.revoked.contains(&offer.version) || !newer(&offer.version, self.effective_version()) {
            return Ok(false);
        }
        if let Some(pending) = &state.pending {
            let ready = pending.version == offer.version
                && slot_dir(&ota_dir, &pending.id).is_some_and(|d| load_slot(&self.env, &state.revoked, &d, &pending.id).is_ok());
            if ready {
                return Ok(true);
            }
            // A newer bundle is already waiting for the next start.
            if newer(&pending.version, &offer.version) {
                return Ok(false);
            }
        }
        // Left over from an interrupted download.
        let _ = fs::remove_dir_all(ota_dir.join("tmp"));
        let client = update::http_client()?;
        let mut errors = Vec::new();
        for url in urls {
            match self.fetch(&client, &url, offer, &state.revoked, &emit).await {
                Ok(slot) => {
                    applog!("ota", "{}: downloaded from {url}", offer.version);
                    self.update_state(|state, _| {
                        if state.revoked.contains(&slot.version) {
                            return Err(format!("{} is revoked", slot.version));
                        }
                        state.pending = Some(slot);
                        Ok(())
                    })?;
                    return Ok(true);
                }
                Err(e) => {
                    applog!("ota", "{}: {url}: {e}", offer.version);
                    errors.push(e);
                }
            }
        }
        Err(format!("no source worked: {}", errors.join("; ")))
    }

    async fn fetch(
        &self,
        client: &reqwest::Client,
        url: &Url,
        offer: &OtaReleaseOffer,
        revoked: &[String],
        emit: &(impl Fn(InstallEvent) + Send + Sync),
    ) -> Result<SlotRef, String> {
        let manifest_bytes = fetch_limited(client, url, MAX_MANIFEST, |_, _| {}).await?;
        let sig_url = Url::parse(&format!("{url}.sig")).map_err(|e| e.to_string())?;
        let sig = fetch_limited(client, &sig_url, MAX_SIG, |_, _| {}).await?;
        let manifest = self.env.verified_manifest(revoked, &manifest_bytes, &sig)?;
        if manifest.bundle_version != offer.version {
            return Err(format!("manifest is {}, not {}", manifest.bundle_version, offer.version));
        }
        let archive_url = url.join(&manifest.archive.name).map_err(|e| e.to_string())?;
        emit(InstallEvent::Started { content_length: Some(manifest.archive.size) });
        let archive = fetch_limited(client, &archive_url, manifest.archive.size, |chunk, _| {
            emit(InstallEvent::Progress { chunk_length: chunk })
        })
        .await?;
        emit(InstallEvent::Finished);
        let env = self.env.clone();
        let revoked = revoked.to_vec();
        tauri::async_runtime::spawn_blocking(move || stage_bundle(&env, &revoked, &manifest_bytes, &sig, &archive))
            .await
            .map_err(|e| e.to_string())?
    }
}

// ---- assets ----

/// Stands in while the embedded assets are taken out of the context.
struct NoAssets;

impl<R: Runtime> Assets<R> for NoAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

/// The embedded pages with the chosen bundle laid over them. Without a bundle it is the embedded pages unchanged;
/// with one it serves exactly the files the bundle's manifest lists.
pub struct OverlayAssets<R: Runtime> {
    embedded: Box<dyn Assets<R>>,
    snapshot: Option<Arc<Snapshot>>,
}

impl<R: Runtime> OverlayAssets<R> {
    fn entry(&self, key: &AssetKey) -> Option<Option<&SnapFile>> {
        let snapshot = self.snapshot.as_ref()?;
        let path = key.as_ref().trim_start_matches('/');
        Some(if path == BASE_FILE { Some(&SnapFile::Base) } else { snapshot.files.get(path) })
    }
}

impl<R: Runtime> Assets<R> for OverlayAssets<R> {
    fn setup(&self, app: &tauri::App<R>) {
        self.embedded.setup(app);
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        match self.entry(key) {
            None => self.embedded.get(key),
            Some(None) => None,
            Some(Some(SnapFile::Base)) => self.embedded.get(key),
            Some(Some(SnapFile::Ota(bytes))) => Some(Cow::Borrowed(&bytes[..])),
        }
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        let Some(snapshot) = self.snapshot.as_deref() else { return self.embedded.iter() };
        let own = snapshot.files.iter().filter_map(|(key, file)| match file {
            SnapFile::Ota(bytes) => Some((Cow::Owned(format!("/{key}")), Cow::Borrowed(&bytes[..]))),
            SnapFile::Base => None,
        });
        let embedded = self.embedded.iter().filter(move |(key, _)| {
            let path = key.trim_start_matches('/');
            path == BASE_FILE || matches!(snapshot.files.get(path), Some(SnapFile::Base))
        });
        Box::new(own.chain(embedded))
    }

    /// The embedded hashes fit only the embedded pages; a bundle's own pages get none (the app sets no CSP).
    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        match self.entry(html_path) {
            None | Some(Some(SnapFile::Base)) => self.embedded.csp_hashes(html_path),
            _ => Box::new(std::iter::empty()),
        }
    }
}

/// `app_data_dir()` as Tauri computes it, available before the app is built.
fn app_data_dir(identifier: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library").join("Application Support"));
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")));
    base.filter(|p| p.is_absolute()).map(|b| b.join(identifier))
}

/// Chooses the pages for this process and puts them into `ctx`. Call before `Builder::build`, which opens the first
/// window. Development builds load the dev server and keep the embedded mode.
pub fn install_overlay<R: Runtime>(ctx: &mut Context<R>, dev: bool) {
    let embedded = ctx.set_assets(Box::new(NoAssets));
    let base = embedded
        .get(&AssetKey::from(BASE_FILE))
        .and_then(|bytes| serde_json::from_slice::<BaseManifest>(&bytes).ok())
        .filter(|b| b.kind == BASE_KIND)
        .map(Arc::new);
    let pubkey = ctx
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .map(str::to_string);
    let env = Env {
        data_dir: app_data_dir(&ctx.config().identifier),
        shell_version: ctx.package_info().version.to_string(),
        base,
        pubkey,
    };
    let ota = if dev {
        Ota::new(env, None, Mode::Embedded, vec!["development build: embedded pages".into()])
    } else {
        Ota::boot(env)
    };
    let ota = Arc::new(ota);
    let snapshot = ota.snapshot.clone();
    let _ = OTA.set(ota);
    ctx.set_assets(Box::new(OverlayAssets { embedded, snapshot }));
}

/// From `.setup()`: writes the start's notes to the log and starts the trial's watchdog.
pub fn on_setup(app: &tauri::AppHandle) {
    let Some(ota) = OTA.get().cloned() else { return };
    for note in std::mem::take(&mut *lock(&ota.notes)) {
        applog!("ota", "{note}");
    }
    if let (Some(ours), Ok(tauri_dir)) = (&ota.env.data_dir, app.path().app_data_dir()) {
        if *ours != tauri_dir {
            applog!("ota", "data folder {} differs from Tauri's {}", ours.display(), tauri_dir.display());
        }
    }
    applog!("ota", "pages: {:?} {}", ota.mode(), ota.effective_version());
    if ota.mode() != Mode::Trial {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(WATCHDOG).await;
        if ota.mode() != Mode::Trial {
            return;
        }
        applog!("ota", "{}: no health report within {WATCHDOG:?}, rolling back", ota.effective_version());
        match ota.rollback_trial() {
            Ok(true) => app.restart(),
            Ok(false) => {}
            Err(e) => applog!("ota", "rollback failed: {e}"),
        }
    });
}

fn ota() -> Result<Arc<Ota>, String> {
    OTA.get().cloned().ok_or_else(|| "OTA is not set up".to_string())
}

#[tauri::command]
pub fn shell_update_info(app: tauri::AppHandle) -> Result<ShellUpdateInfo, String> {
    let shell_version = app.package_info().version.to_string();
    let staged_shell_version = update::staged_shell_version(&app, &shell_version);
    let Ok(ota) = ota() else {
        return Ok(ShellUpdateInfo {
            embedded_version: shell_version.clone(),
            shell_version,
            active_bundle_version: None,
            base_build_id: None,
            mode: Mode::Embedded,
            staged_shell_version,
            staged_ota_version: None,
            blocked_ota_versions: Vec::new(),
        });
    };
    let state = ota.state();
    let staged_ota_version = state
        .pending
        .map(|p| p.version)
        .filter(|v| !state.revoked.contains(v) && newer(v, ota.effective_version()));
    Ok(ShellUpdateInfo {
        shell_version,
        embedded_version: ota.env.embedded_version().to_string(),
        active_bundle_version: ota.running_version().map(str::to_string),
        base_build_id: ota.env.base_build_id().map(str::to_string),
        mode: ota.mode(),
        staged_shell_version,
        staged_ota_version,
        blocked_ota_versions: state.revoked,
    })
}

#[tauri::command]
pub async fn prepare_ota_update(
    _app: tauri::AppHandle,
    offer: OtaReleaseOffer,
    on_event: Channel<InstallEvent>,
) -> Result<bool, String> {
    update::ensure_tls();
    let ota = ota()?;
    let urls = candidate_urls(&offer, &update::cdn_base());
    let result = ota.prepare(&offer, urls, move |e| {
        let _ = on_event.send(e);
    })
    .await;
    match &result {
        Ok(true) => applog!("ota", "{}: ready for the next start", offer.version),
        Ok(false) => applog!("ota", "{}: offer does not apply", offer.version),
        Err(e) => applog!("ota", "{}: {e}", offer.version),
    }
    result
}

#[tauri::command]
pub fn confirm_ota_health(_app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" {
        return Ok(false);
    }
    let ota = ota()?;
    let was_trial = ota.mode() == Mode::Trial;
    let confirmed = ota.confirm()?;
    if was_trial && confirmed {
        applog!("ota", "{}: confirmed", ota.effective_version());
    }
    Ok(confirmed)
}

#[tauri::command]
pub fn report_ota_fatal(app: tauri::AppHandle, window: tauri::WebviewWindow, reason: String) -> Result<bool, String> {
    if window.label() != "main" {
        return Ok(false);
    }
    let ota = ota()?;
    if ota.mode() != Mode::Trial {
        return Ok(false);
    }
    let reason: String = reason.chars().take(200).collect();
    applog!("ota", "{}: fatal error in trial ({reason}), rolling back", ota.effective_version());
    if ota.rollback_trial()? {
        app.restart();
    }
    Ok(false)
}

#[tauri::command]
pub fn revoke_ota_versions(_app: tauri::AppHandle, versions: Vec<String>) -> Result<bool, String> {
    let ota = ota()?;
    let hit = ota.revoke(&versions)?;
    if hit {
        applog!("ota", "{}: revoked by the server", ota.effective_version());
    }
    Ok(hit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    // Signed with a throwaway minisign key (Ed25519 seed of 32 bytes 0x07, key id 01..08, prehashed): the bundles
    // 1.3.4 and 1.3.5 are good; 1.3.6's archive changes assets/app.js (same length) after its file list was made;
    // 1.3.7's archive also holds `../evil.js`. Every manifest is for shell 1.3.0, build `build-a`.
    const TEST_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IHRlc3QKUldRQkFnTUVCUVlIQ09wS2JHUGluRklLdnZWUWV4TXV4Zm1WUjNhdXZyNTdra0llNm1rVVJ0SXMK";
    const M_1_3_4: &str = "eyJhcmNoaXZlIjp7Im5hbWUiOiJvdGEtMS4zLjQudGFyLmd6Iiwic2hhMjU2IjoiM2RlNmQ0M2RiMGExOGJlOWNiOTM1MDYwNGViMGI4Yjk1MjM5Y2FmNzZhNDU4NDQ0Yjg2ZDZmNzc4YmM4NGZkNCIsInNpemUiOjIwMH0sImJhc2VCdWlsZElkIjoiYnVpbGQtYSIsImJhc2VTaGVsbFZlcnNpb24iOiIxLjMuMCIsImJ1bmRsZVZlcnNpb24iOiIxLjMuNCIsImZpbGVzIjp7ImFzc2V0cy9hcHAuanMiOnsiaW4iOiJvdGEiLCJzaGEyNTYiOiJjM2FjNjFmYjJhNzk4NTI4YjAyMjE3NmQyNDQ0ZjgwMjAxM2ZiMDJiN2U0ZDliODFjNWFjYzA5ZTIwOGQxYWQxIiwic2l6ZSI6MzJ9LCJhc3NldHMvYmFzZS5qcyI6eyJpbiI6ImJhc2UiLCJzaGEyNTYiOiIyMzRhNDk5OTBlZDBjYTQyM2Q3ZTAzZjY4MzEwOTk4MDZjMTE3YmZlMjllZDBhZGQ1N2RmNzQxNWNkNzMyMjcxIiwic2l6ZSI6MjN9LCJpbmRleC5odG1sIjp7ImluIjoib3RhIiwic2hhMjU2IjoiZDRiNzNiMzkzNjNhM2NkODI0MjVjZDdlMDVkYzYwYmRiZmM5NjNlNTQ4NDZkOWQwYTg0NDJmN2E3YTc3NzJhYyIsInNpemUiOjY4fX0sImlkZW50aWZpZXIiOiJpby5naXRodWIubGVuNTAxMC5hc291bHRhcHBvIiwia2luZCI6ImFzb3VsdGFwcG8ub3RhLnYxIiwibm90ZXMiOiIiLCJ1cmdlbnQiOmZhbHNlfQ==";
    const S_1_3_4: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRlc3Qga2V5ClJVUUJBZ01FQlFZSENLdUdIUjJaREppc1V4b0tuS0JaUFdiS05qZjRLYkhGOWpXVTBkQlJnMTBGd2l4MFBYT3M5OWZ1QitpcXovR2xwZHYyK2tQSVN3QlR1TlQxc0tHRXNBdz0KdHJ1c3RlZCBjb21tZW50OiB0aW1lc3RhbXA6MAlmaWxlOm90YS1tYW5pZmVzdC5qc29uClRjb2RLVlBoRzBwamdKaWZLY1hZSDFzcDVqWmViTkVRbHRHNytFRnlicFRXZ05CVzFZcjd2RXNsQ3ZhaEdyRkZFZmxlR0cwNW01OU0vZWtsZEJhUkFnPT0K";
    const A_1_3_4: &str = "H4sIAAAAAAAC/+3Tz46CMBCA8Z59ipE7UCIrB5F3IdhENrvQdKrRt/dvTPSuu8bvd5mkc5x+/bByu2wdf3/M09ijeVme59HjtIW97a7v1bz6MmLNC2w0tkHEfKh6uhq7uPdOTn+gqbULvY+ioVsmeavqouat99m3Jk2dX7ZNPU1TKbJZVkqaNhODt3V34j/q35b2vv/CzoqK/l/B7fwYonTjoFG2Lmg/DrKU5Fx3sqBtAAAAAAAAAAAAAACAf+4A459SjgAoAAA=";
    const M_1_3_5: &str = "eyJhcmNoaXZlIjp7Im5hbWUiOiJvdGEtMS4zLjUudGFyLmd6Iiwic2hhMjU2IjoiMmJlYzllYWVkNzUwYTc2NDljYTg4YzQwMjk3NTQ0OGVkYWQ1MzM2MTVkMmU1ZTAwNjY0MjdiMWRmZDc1NTM2OCIsInNpemUiOjIwMX0sImJhc2VCdWlsZElkIjoiYnVpbGQtYSIsImJhc2VTaGVsbFZlcnNpb24iOiIxLjMuMCIsImJ1bmRsZVZlcnNpb24iOiIxLjMuNSIsImZpbGVzIjp7ImFzc2V0cy9hcHAuanMiOnsiaW4iOiJvdGEiLCJzaGEyNTYiOiIwNzNmZmI2NGY1MDM1NDUxNzhiODVjNTY2NzQ4Y2Q3ZWExZmY0ZDEzZGI5NGY0NzhjZGVhZGQ4MDE2NTY2YjY0Iiwic2l6ZSI6MzJ9LCJhc3NldHMvYmFzZS5qcyI6eyJpbiI6ImJhc2UiLCJzaGEyNTYiOiIyMzRhNDk5OTBlZDBjYTQyM2Q3ZTAzZjY4MzEwOTk4MDZjMTE3YmZlMjllZDBhZGQ1N2RmNzQxNWNkNzMyMjcxIiwic2l6ZSI6MjN9LCJpbmRleC5odG1sIjp7ImluIjoib3RhIiwic2hhMjU2IjoiNDViZWJkMTY3NDcxYWY1NDFkNjIzMjA2MDM2N2UyNjU1MTgzOTQwNTQ1ZGUxMjI4OGE4OTYzOWNhYTFlMWRkMCIsInNpemUiOjY4fX0sImlkZW50aWZpZXIiOiJpby5naXRodWIubGVuNTAxMC5hc291bHRhcHBvIiwia2luZCI6ImFzb3VsdGFwcG8ub3RhLnYxIiwibm90ZXMiOiIiLCJ1cmdlbnQiOmZhbHNlfQ==";
    const S_1_3_5: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRlc3Qga2V5ClJVUUJBZ01FQlFZSENGaHFGOEM0R3lwWUp5L2trNlRkV0lyTHg5L1lLd0lIK3dZVC9vV3FROCt3VXRrTVpoSmRsWUl3U3YxYlBpYVNiZlgyMTZyLzZIQTRRV3QyVG1iOFBnWT0KdHJ1c3RlZCBjb21tZW50OiB0aW1lc3RhbXA6MAlmaWxlOm90YS1tYW5pZmVzdC5qc29uClRrY3BBK0h0RkRBNVd1eU5Vc240ODNhZFBmU0dOVk5kcTdjakxoMkRyOHNUeC9VT1EvSXN6azdQcHVkNHJNSGJaS3F2WnZyTHZ1eUdibnRFQ3JIa0JBPT0K";
    const A_1_3_5: &str = "H4sIAAAAAAAC/+3TTW7CMBBAYa97iiH7JI4IZEGSu0TBEqkgsTymorfnV0iwL7Tq+zYjeZbjN4xrd8g2cbc1P8aeLMvyMk+epy3sfXd7r5bVwog1L7DX2AUR80/Vs/XUx2/v5PwH2lr7MPgoGvomyTtVFzXvvM8+NWnr/Lpt61maSpHNs4Wkafth8Gc9nPhN/dvSPvZf2HlR0f8ruIOfQpR+GjXKlws6TKM0klzqTla0DQAAAAAAAAAAAAAA8MsdAWRkJKAAKAAA";
    const M_1_3_6: &str = "eyJhcmNoaXZlIjp7Im5hbWUiOiJvdGEtMS4zLjYudGFyLmd6Iiwic2hhMjU2IjoiZTFmMzA4ZDNhOWQyMjJlZjZkOWRmODA3ZWFkMTZiZTRlN2ZmMjQwZjBiZTIyODc2MTVkM2FmZWY0ZGFlNTA3OCIsInNpemUiOjE4MX0sImJhc2VCdWlsZElkIjoiYnVpbGQtYSIsImJhc2VTaGVsbFZlcnNpb24iOiIxLjMuMCIsImJ1bmRsZVZlcnNpb24iOiIxLjMuNiIsImZpbGVzIjp7ImFzc2V0cy9hcHAuanMiOnsiaW4iOiJvdGEiLCJzaGEyNTYiOiJmNGI3NzQ3NWM2MjY2Y2QwNjI0NjYwNzM0Yjk3OTEyZTliNTg4NzRiNzJmZTNlMTQ1OWM1NzA0OTEzYmM3Y2VjIiwic2l6ZSI6MzJ9LCJhc3NldHMvYmFzZS5qcyI6eyJpbiI6ImJhc2UiLCJzaGEyNTYiOiIyMzRhNDk5OTBlZDBjYTQyM2Q3ZTAzZjY4MzEwOTk4MDZjMTE3YmZlMjllZDBhZGQ1N2RmNzQxNWNkNzMyMjcxIiwic2l6ZSI6MjN9LCJpbmRleC5odG1sIjp7ImluIjoib3RhIiwic2hhMjU2IjoiNGM2ODMzMWE5ZjEwMzc1ZTEwMWFiNzNjMWVjM2YzNzhjNDVjNDE0YTRlNmQ3MWY0Y2U2ODVkOWM5NzkxNzJjZiIsInNpemUiOjMwfX0sImlkZW50aWZpZXIiOiJpby5naXRodWIubGVuNTAxMC5hc291bHRhcHBvIiwia2luZCI6ImFzb3VsdGFwcG8ub3RhLnYxIiwibm90ZXMiOiIiLCJ1cmdlbnQiOmZhbHNlfQ==";
    const S_1_3_6: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRlc3Qga2V5ClJVUUJBZ01FQlFZSENGSENmU3FGR1U3ckhUcUpMSGNDYWpsanFJZHh0UU1DTzhyZjNYakJiR1RwYlI1cjJSc01tbCsxNFhOT3Z0MVFKa0pXUXhLUkF6Smw0R0hleE1mWHpBVT0KdHJ1c3RlZCBjb21tZW50OiB0aW1lc3RhbXA6MAlmaWxlOm90YS1tYW5pZmVzdC5qc29uCmo1blAxR28vYVU2YUprVVhHVmU5bHBEZDJyZUc5QjlVOUR3UG5LSkYrbnRZb3NuUG50dDFYaTZIa0JDU1llS1ZTb2xtVzVqUDBzVGM0eUNqdDJybkRBPT0K";
    const A_1_3_6: &str = "H4sIAAAAAAAC/+3Uyw6CMBCF4a59isE92AYCC5F3IdhEjdKGVqNvL7IxuvcS/b/Nmcx6zmz7tT1nm3jYq5fRo7Iophw9p9Z5eZ+nfVVpo0SrNziG2A4i6k/Vydp18eKt3G6gqZM0FZPlWSlp2swUflwbgo1h0Xqf7cKn+l/ox/4bnZuK/r+DPXs3ROlcH6Kc7BC2rpeVzO3J7JP5kg8AAAAAAAAAAAAAAADw5a4t9Ny7ACgAAA==";
    const M_1_3_7: &str = "eyJhcmNoaXZlIjp7Im5hbWUiOiJvdGEtMS4zLjcudGFyLmd6Iiwic2hhMjU2IjoiNTM1YzlmZTg3YmY5YjM0MjU5NWZlZjFmNDBlMmFhMjVjMTZjZGIyMGI0Mzg5NmU2OTEzMTJlM2Y0MzE5MzFmNSIsInNpemUiOjIxMX0sImJhc2VCdWlsZElkIjoiYnVpbGQtYSIsImJhc2VTaGVsbFZlcnNpb24iOiIxLjMuMCIsImJ1bmRsZVZlcnNpb24iOiIxLjMuNyIsImZpbGVzIjp7ImFzc2V0cy9hcHAuanMiOnsiaW4iOiJvdGEiLCJzaGEyNTYiOiJlMzU2YzQ2ODQ0NzQyM2Y4ZWMxNDdlZDJkNDQ4NzQ5NWU2YzRhOWUxNTYwY2ZmYmYxODliMGNhMTY0YWM4MGJhIiwic2l6ZSI6MzJ9LCJhc3NldHMvYmFzZS5qcyI6eyJpbiI6ImJhc2UiLCJzaGEyNTYiOiIyMzRhNDk5OTBlZDBjYTQyM2Q3ZTAzZjY4MzEwOTk4MDZjMTE3YmZlMjllZDBhZGQ1N2RmNzQxNWNkNzMyMjcxIiwic2l6ZSI6MjN9LCJpbmRleC5odG1sIjp7ImluIjoib3RhIiwic2hhMjU2IjoiNzkyOGJlOGM0YTYyZGQ2NjgyZDQ3MTY4OTNmNjM0MjlkYWExY2E3ZDI5MjhmZTRhM2UxN2Y0NmIxNWM5ZGJmNCIsInNpemUiOjMwfX0sImlkZW50aWZpZXIiOiJpby5naXRodWIubGVuNTAxMC5hc291bHRhcHBvIiwia2luZCI6ImFzb3VsdGFwcG8ub3RhLnYxIiwibm90ZXMiOiIiLCJ1cmdlbnQiOmZhbHNlfQ==";
    const S_1_3_7: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRlc3Qga2V5ClJVUUJBZ01FQlFZSENMSWdCU1F6bWZVTWtFaGVseGZZVW14TWVHckdNTjAzVTJzWDYyQi9mbWtkby9QRzJ0WXZpSDFvRTJJYXFncGRZSHpNdmFnbjd6R0JoSEppcWN0bVpBdz0KdHJ1c3RlZCBjb21tZW50OiB0aW1lc3RhbXA6MAlmaWxlOm90YS1tYW5pZmVzdC5qc29uClBmYzVIQ09HTS9pd0tyMC9Ba0xJcEM2Yy9UR212d0FYRWF5OEhoZnMzdG5PbjRVdERqcXBNVlcrRVh4ditpS1ZvZVc5SGFwTzNlVHN2TWVBWTVpWkFBPT0K";
    const A_1_3_7: &str = "H4sIAAAAAAAC/+3VsW7CMBRAUc/9igdTGWKeFYsMUP4lAkukgiSKDaJ/T8hSlakLQcA9iy2v9n2u6m0421067M3daG/h/bD2blfVfPG7H86LQp0RNSM4xlR2IuZNrSbbZpN+2iDXN7BeTbJMnM1tIVm2/jB4cWWMIcV52bb2Oz6qf69/+3eau4L+xxDObdMl2TR1THIKXayaWr5kOsyA6ZIJ8OKsnYdTtb9f/P/p3+nt/+/V0/8o/feX/zmjcwAAAAAAAAAAAAB4dheg8vAQACgAAA==";

    const BASE_JS: &[u8] = b"export const base = 1;\n";

    fn b64(s: &str) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode(s).unwrap()
    }

    struct Bundle {
        manifest: Vec<u8>,
        sig: Vec<u8>,
        archive: Vec<u8>,
    }

    fn bundle(version: &str) -> Bundle {
        let (m, s, a) = match version {
            "1.3.4" => (M_1_3_4, S_1_3_4, A_1_3_4),
            "1.3.5" => (M_1_3_5, S_1_3_5, A_1_3_5),
            "1.3.6" => (M_1_3_6, S_1_3_6, A_1_3_6),
            "1.3.7" => (M_1_3_7, S_1_3_7, A_1_3_7),
            _ => unreachable!(),
        };
        Bundle { manifest: b64(m), sig: s.as_bytes().to_vec(), archive: b64(a) }
    }

    fn base_json(shell: &str, build: &str, with_base_js: bool) -> String {
        let files = if with_base_js {
            format!(r#"{{"assets/base.js":{{"sha256":"{}","size":{}}}}}"#, sha256_hex(BASE_JS), BASE_JS.len())
        } else {
            "{}".into()
        };
        format!(r#"{{"kind":"{BASE_KIND}","shellVersion":"{shell}","baseBuildId":"{build}","files":{files}}}"#)
    }

    fn test_env(dir: &Path, shell: &str, build: &str, with_base_js: bool) -> Env {
        Env {
            data_dir: Some(dir.to_path_buf()),
            shell_version: shell.into(),
            base: Some(Arc::new(serde_json::from_str(&base_json(shell, build, with_base_js)).unwrap())),
            pubkey: Some(TEST_PUBKEY.into()),
        }
    }

    fn stage(env: &Env, version: &str) -> Result<SlotRef, String> {
        let b = bundle(version);
        let revoked = read_state(&env.ota_dir().unwrap()).revoked;
        stage_bundle(env, &revoked, &b.manifest, &b.sig, &b.archive)
    }

    fn stage_pending(env: &Env, version: &str) -> SlotRef {
        let slot = stage(env, version).unwrap();
        let dir = env.ota_dir().unwrap();
        let mut state = read_state(&dir);
        state.pending = Some(slot.clone());
        write_state(&dir, &state).unwrap();
        slot
    }

    /// Boots and confirms, as a healthy start of a new bundle does.
    fn boot_confirmed(env: &Env) -> Ota {
        let ota = Ota::boot(env.clone());
        assert_eq!(ota.mode(), Mode::Trial);
        assert!(ota.confirm().unwrap());
        ota
    }

    struct MapAssets(HashMap<String, Vec<u8>>);

    impl Assets<tauri::Wry> for MapAssets {
        fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
            self.0.get(key.as_ref()).map(|b| Cow::Borrowed(&b[..]))
        }

        fn iter(&self) -> Box<AssetsIter<'_>> {
            Box::new(self.0.iter().map(|(k, v)| (Cow::Borrowed(k.as_str()), Cow::Borrowed(&v[..]))))
        }

        fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
            Box::new(std::iter::empty())
        }
    }

    fn embedded_assets() -> Box<dyn Assets<tauri::Wry>> {
        let mut map = HashMap::new();
        map.insert("/index.html".to_string(), b"embedded index".to_vec());
        map.insert("/assets/base.js".to_string(), BASE_JS.to_vec());
        map.insert("/assets/old.js".to_string(), b"old".to_vec());
        map.insert(format!("/{BASE_FILE}"), base_json("1.3.0", "build-a", true).into_bytes());
        Box::new(MapAssets(map))
    }

    fn get(assets: &OverlayAssets<tauri::Wry>, path: &str) -> Option<Vec<u8>> {
        Assets::<tauri::Wry>::get(assets, &AssetKey::from(path)).map(|c| c.into_owned())
    }

    #[test]
    fn good_bundle_runs_as_trial_then_confirms() {
        let dir = tempfile::tempdir().unwrap();
        let env = test_env(dir.path(), "1.3.0", "build-a", true);
        stage_pending(&env, "1.3.4");

        let ota = Ota::boot(env.clone());
        assert_eq!(ota.mode(), Mode::Trial);
        assert_eq!(ota.running_version(), Some("1.3.4"));
        let state = read_state(&env.ota_dir().unwrap());
        assert_eq!(state.pending, None);
        assert_eq!(state.trial.as_ref().map(|t| (t.version.as_str(), t.tries)), Some(("1.3.4", 1)));

        let assets = OverlayAssets { embedded: embedded_assets(), snapshot: ota.snapshot.clone() };
        let index = get(&assets, "index.html").unwrap();
        assert!(String::from_utf8(index).unwrap().contains("1.3.4"));
        assert!(String::from_utf8(get(&assets, "/assets/app.js").unwrap()).unwrap().contains("1.3.4"));
        assert_eq!(get(&assets, "assets/base.js").unwrap(), BASE_JS);
        assert_eq!(get(&assets, "/assets/old.js"), None, "files the manifest does not list are not served");
        assert!(get(&assets, BASE_FILE).is_some());
        let listed: HashSet<String> = Assets::<tauri::Wry>::iter(&assets).map(|(k, _)| k.into_owned()).collect();
        assert!(listed.contains("/assets/app.js") && listed.contains("/assets/base.js"));
        assert!(!listed.contains("/assets/old.js"));

        assert!(ota.confirm().unwrap());
        assert_eq!(ota.mode(), Mode::Confirmed);
        let state = read_state(&env.ota_dir().unwrap());
        assert_eq!(state.active.as_ref().map(|s| s.version.as_str()), Some("1.3.4"));
        assert_eq!(state.trial, None);

        let again = Ota::boot(env.clone());
        assert_eq!(again.mode(), Mode::Confirmed);
        assert_eq!(again.running_version(), Some("1.3.4"));

        // Without a bundle the embedded pages pass through unchanged.
        let plain = OverlayAssets { embedded: embedded_assets(), snapshot: None };
        assert_eq!(get(&plain, "index.html").unwrap(), b"embedded index");
        assert_eq!(get(&plain, "assets/old.js").unwrap(), b"old");
    }

    #[test]
    fn tampered_bundles_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let env = test_env(dir.path(), "1.3.0", "build-a", true);
        let good = bundle("1.3.4");

        let mut manifest = good.manifest.clone();
        let at = manifest.windows(5).position(|w| w == b"1.3.4").unwrap();
        manifest[at + 4] = b'9';
        assert!(stage_bundle(&env, &[], &manifest, &good.sig, &good.archive).unwrap_err().contains("signature"));

        let sig_text = decode_b64_text(&good.sig).unwrap();
        let mut lines: Vec<String> = sig_text.lines().map(str::to_string).collect();
        let mut raw = b64(&lines[1]);
        raw[20] ^= 1;
        lines[1] = base64::engine::general_purpose::STANDARD.encode(raw);
        let bad_sig = base64::engine::general_purpose::STANDARD.encode(lines.join("\n") + "\n");
        assert!(stage_bundle(&env, &[], &good.manifest, bad_sig.as_bytes(), &good.archive).is_err());

        let mut archive = good.archive.clone();
        let last = archive.len() - 9;
        archive[last] ^= 1;
        assert!(stage_bundle(&env, &[], &good.manifest, &good.sig, &archive).unwrap_err().contains("archive"));

        // Signed archive hash, but a file inside it differs from the file list.
        let err = stage(&env, "1.3.6").unwrap_err();
        assert!(err.contains("assets/app.js"), "{err}");

        let err = stage(&env, "1.3.7").unwrap_err();
        assert!(err.contains("leaves the bundle"), "{err}");

        let no_base = Env { base: Some(Arc::new(serde_json::from_str(&base_json("1.3.0", "build-a", false)).unwrap())), ..env.clone() };
        assert!(stage(&no_base, "1.3.4").unwrap_err().contains("assets/base.js"));

        // Nothing half-made is left as a slot.
        let slots = fs::read_dir(dir.path().join("ota").join("slots")).map(|d| d.count()).unwrap_or(0);
        assert_eq!(slots, 0);

        // A file changed after it was unpacked: the next start runs the embedded pages.
        stage_pending(&env, "1.3.4");
        let slot = read_state(&env.ota_dir().unwrap()).pending.unwrap();
        let app_js = slot_dir(&env.ota_dir().unwrap(), &slot.id).unwrap().join(FILES_DIR).join("assets").join("app.js");
        fs::write(&app_js, b"export const version = \"1.3.9\";\n").unwrap();
        let ota = Ota::boot(env.clone());
        assert_eq!(ota.mode(), Mode::Embedded);
        assert_eq!(read_state(&env.ota_dir().unwrap()).trial, None);
    }

    #[test]
    fn links_and_unlisted_entries_are_refused() {
        let good = bundle("1.3.4");
        let manifest: OtaManifest = serde_json::from_slice(&good.manifest).unwrap();
        let make = |add: &dyn Fn(&mut tar::Builder<Vec<u8>>)| {
            let mut builder = tar::Builder::new(Vec::new());
            add(&mut builder);
            let tar = builder.into_inner().unwrap();
            let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            gz.write_all(&tar).unwrap();
            gz.finish().unwrap()
        };
        let link = |kind: tar::EntryType| {
            make(&|b| {
                let mut header = tar::Header::new_gnu();
                header.set_entry_type(kind);
                header.set_size(0);
                b.append_link(&mut header, "index.html", "/etc/passwd").unwrap();
            })
        };
        for archive in [link(tar::EntryType::Symlink), link(tar::EntryType::Link)] {
            let dir = tempfile::tempdir().unwrap();
            assert!(extract(&archive, dir.path(), &manifest).unwrap_err().contains("not a plain file"));
        }
        let unlisted = make(&|b| {
            let mut header = tar::Header::new_gnu();
            header.set_size(3);
            b.append_data(&mut header, "other.js", &b"abc"[..]).unwrap();
        });
        let dir = tempfile::tempdir().unwrap();
        assert!(extract(&unlisted, dir.path(), &manifest).unwrap_err().contains("not in the manifest"));

        for key in ["../evil.js", "/abs.js", "a//b.js", "./a.js", "a\\b.js", "C:x.js", "", BASE_FILE] {
            assert!(!safe_key(key), "{key:?}");
        }
        assert!(safe_key("assets/app.js"));
    }

    #[test]
    fn two_starts_without_a_report_revoke_the_trial() {
        // No confirmed bundle: back to the embedded pages.
        let dir = tempfile::tempdir().unwrap();
        let env = test_env(dir.path(), "1.3.0", "build-a", true);
        stage_pending(&env, "1.3.4");
        assert_eq!(Ota::boot(env.clone()).mode(), Mode::Trial);
        assert_eq!(Ota::boot(env.clone()).mode(), Mode::Trial);
        let third = Ota::boot(env.clone());
        assert_eq!(third.mode(), Mode::Embedded);
        let state = read_state(&env.ota_dir().unwrap());
        assert_eq!(state.revoked, vec!["1.3.4".to_string()]);
        assert_eq!(state.trial, None);
        // A revoked version is not offered again.
        assert!(stage(&env, "1.3.4").unwrap_err().contains("revoked"));

        // A confirmed 1.3.4, then a failing 1.3.5: back to 1.3.4.
        let dir = tempfile::tempdir().unwrap();
        let env = test_env(dir.path(), "1.3.0", "build-a", true);
        stage_pending(&env, "1.3.4");
        boot_confirmed(&env);
        stage_pending(&env, "1.3.5");
        for _ in 0..MAX_TRIES {
            let ota = Ota::boot(env.clone());
            assert_eq!((ota.mode(), ota.running_version()), (Mode::Trial, Some("1.3.5")));
        }
        let back = Ota::boot(env.clone());
        assert_eq!((back.mode(), back.running_version()), (Mode::Confirmed, Some("1.3.4")));
        assert!(read_state(&env.ota_dir().unwrap()).revoked.contains(&"1.3.5".to_string()));
    }

    #[test]
    fn watchdog_and_revocation_roll_back() {
        let dir = tempfile::tempdir().unwrap();
        let env = test_env(dir.path(), "1.3.0", "build-a", true);
        stage_pending(&env, "1.3.4");
        boot_confirmed(&env);

        // The watchdog's rollback: the next start runs the confirmed 1.3.4.
        stage_pending(&env, "1.3.5");
        let trial = Ota::boot(env.clone());
        assert!(trial.rollback_trial().unwrap());
        let back = Ota::boot(env.clone());
        assert_eq!((back.mode(), back.running_version()), (Mode::Confirmed, Some("1.3.4")));
        // The revoked 1.3.5's slot is no longer named and goes with the next cleanup.
        let ota_dir = env.ota_dir().unwrap();
        assert_eq!(fs::read_dir(ota_dir.join("slots")).unwrap().count(), 2);
        cleanup_slots(&ota_dir, &read_state(&ota_dir));
        assert_eq!(fs::read_dir(ota_dir.join("slots")).unwrap().count(), 1);

        // 1.3.4 and then 1.3.5 confirmed, then 1.3.5 revoked by the server: back to 1.3.4.
        let dir = tempfile::tempdir().unwrap();
        let env = test_env(dir.path(), "1.3.0", "build-a", true);
        stage_pending(&env, "1.3.4");
        boot_confirmed(&env);
        stage_pending(&env, "1.3.5");
        let running = boot_confirmed(&env);
        // Both confirmed bundles are kept.
        assert_eq!(fs::read_dir(dir.path().join("ota").join("slots")).unwrap().count(), 2);
        let state = read_state(&env.ota_dir().unwrap());
        assert_eq!(state.active.as_ref().map(|s| s.version.as_str()), Some("1.3.5"));
        assert_eq!(state.previous_good.as_ref().map(|s| s.version.as_str()), Some("1.3.4"));
        assert!(!running.revoke(&["1.2.0".into()]).unwrap());
        assert!(running.revoke(&["1.3.5".into()]).unwrap());
        let back = Ota::boot(env.clone());
        assert_eq!((back.mode(), back.running_version()), (Mode::Confirmed, Some("1.3.4")));
        assert_eq!(read_state(&env.ota_dir().unwrap()).previous_good, None);
    }

    #[test]
    fn a_new_shell_ignores_old_bundles() {
        let dir = tempfile::tempdir().unwrap();
        stage_pending(&test_env(dir.path(), "1.3.0", "build-a", true), "1.3.4");
        boot_confirmed(&test_env(dir.path(), "1.3.0", "build-a", true));

        // Same version number, rebuilt shell.
        let rebuilt = Ota::boot(test_env(dir.path(), "1.3.0", "build-b", true));
        assert_eq!((rebuilt.mode(), rebuilt.running_version()), (Mode::Embedded, None));

        let dir = tempfile::tempdir().unwrap();
        stage_pending(&test_env(dir.path(), "1.3.0", "build-a", true), "1.3.4");
        boot_confirmed(&test_env(dir.path(), "1.3.0", "build-a", true));
        let upgraded = Ota::boot(test_env(dir.path(), "1.4.0", "build-a", true));
        assert_eq!((upgraded.mode(), upgraded.effective_version()), (Mode::Embedded, "1.4.0"));
        assert_eq!(read_state(&dir.path().join("ota")).active, None);
    }

    #[test]
    fn manifest_urls() {
        let offer = |urls: Option<Vec<&str>>| OtaReleaseOffer {
            version: "1.3.4".into(),
            base_shell_version: "1.3.0".into(),
            base_build_id: "build-a".into(),
            urls: urls.map(|u| u.into_iter().map(str::to_string).collect()),
        };
        let defaults: Vec<String> = candidate_urls(&offer(None), "https://cdn.example/tappo/").iter().map(Url::to_string).collect();
        assert_eq!(
            defaults,
            [
                "https://cdn.example/tappo/ota/v1.3.4/ota-manifest.json",
                "https://github.com/Asasfans-Next/AsoulTappo/releases/download/web-v1.3.4/ota-manifest.json",
            ]
        );
        assert_eq!(
            default_urls(update::DEFAULT_CDN_BASE, "1.3.4")[0].as_str(),
            "https://dl.len5010.top/tappo/ota/v1.3.4/ota-manifest.json"
        );

        let listed = offer(Some(vec![
            "https://dl.len5010.top/tappo/ota/v1.3.4/ota-manifest.json",
            "http://dl.len5010.top/tappo/ota/v1.3.4/ota-manifest.json",
            "https://dl.len5010.top.evil.example/ota-manifest.json",
            "https://dl.len5010.top@evil.example/ota-manifest.json",
            "https://github.com/someone/AsoulTappo/releases/download/web-v1.3.4/ota-manifest.json",
            "https://github.com/Asasfans-Next/AsoulTappo/releases/download/web-v1.3.4/ota-manifest.json?x=1",
            "https://dl.len5010.top/tappo/ota/v1.3.4/other.json",
            "https://github.com/Asasfans-Next/AsoulTappo/releases/download/web-v1.3.4/ota-manifest.json",
            "https://github.com/LEN5010/AsoulTappo/releases/download/web-v1.3.4/ota-manifest.json",
        ]));
        let kept: Vec<String> = candidate_urls(&listed, "https://cdn.example").iter().map(Url::to_string).collect();
        assert_eq!(
            kept,
            [
                "https://dl.len5010.top/tappo/ota/v1.3.4/ota-manifest.json",
                "https://github.com/Asasfans-Next/AsoulTappo/releases/download/web-v1.3.4/ota-manifest.json",
                "https://github.com/LEN5010/AsoulTappo/releases/download/web-v1.3.4/ota-manifest.json",
            ]
        );
        // Only untrusted URLs: the defaults.
        let untrusted = offer(Some(vec!["https://evil.example/ota-manifest.json"]));
        assert_eq!(candidate_urls(&untrusted, "https://cdn.example")[0].as_str(), "https://cdn.example/ota/v1.3.4/ota-manifest.json");
    }

    #[test]
    fn shipped_update_key_decodes() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let pubkey = conf["plugins"]["updater"]["pubkey"].as_str().unwrap();
        minisign_verify::PublicKey::decode(&decode_b64_text(pubkey.as_bytes()).unwrap()).unwrap();
        assert_eq!(conf["identifier"], IDENTIFIER);
    }

    /// Answers each path with a fixed body or 404, one request per connection.
    fn serve(routes: HashMap<String, Vec<u8>>) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut request = Vec::new();
                let mut buf = [0u8; 1024];
                while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => request.extend_from_slice(&buf[..n]),
                    }
                }
                let line = String::from_utf8_lossy(&request).lines().next().unwrap_or_default().to_string();
                let path = line.split(' ').nth(1).unwrap_or_default().to_string();
                let (status, body) = match routes.get(&path) {
                    Some(body) => ("200 OK", body.clone()),
                    None => ("404 Not Found", Vec::new()),
                };
                let head = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
            }
        });
        format!("http://127.0.0.1:{port}")
    }

    #[test]
    fn second_source_after_the_first_fails() {
        let good = bundle("1.3.4");
        let other = bundle("1.3.5");
        let mut routes = HashMap::new();
        // Source a: a manifest with another bundle's signature.
        routes.insert("/a/ota-manifest.json".into(), good.manifest.clone());
        routes.insert("/a/ota-manifest.json.sig".into(), other.sig.clone());
        routes.insert("/b/ota-manifest.json".into(), good.manifest.clone());
        routes.insert("/b/ota-manifest.json.sig".into(), good.sig.clone());
        routes.insert("/b/ota-1.3.4.tar.gz".into(), good.archive.clone());
        let server = serve(routes);

        let dir = tempfile::tempdir().unwrap();
        let env = test_env(dir.path(), "1.3.0", "build-a", true);
        let ota = Ota::boot(env.clone());
        let offer = OtaReleaseOffer {
            version: "1.3.4".into(),
            base_shell_version: "1.3.0".into(),
            base_build_id: "build-a".into(),
            urls: Some(vec![format!("{server}/a/ota-manifest.json"), format!("{server}/b/ota-manifest.json")]),
        };
        let urls = candidate_urls(&offer, "https://unused.example");
        assert_eq!(urls.len(), 2);
        let events = Mutex::new(Vec::new());
        let staged = tauri::async_runtime::block_on(ota.prepare(&offer, urls.clone(), |e| {
            lock(&events).push(matches!(e, InstallEvent::Finished));
        }))
        .unwrap();
        assert!(staged);
        assert_eq!(lock(&events).last(), Some(&true));
        assert_eq!(read_state(&dir.path().join("ota")).pending.map(|p| p.version), Some("1.3.4".into()));
        assert_eq!(Ota::boot(env.clone()).running_version(), Some("1.3.4"));

        // Offers for another shell are not downloaded.
        let elsewhere = OtaReleaseOffer { base_build_id: "build-b".into(), ..offer.clone() };
        assert!(!tauri::async_runtime::block_on(ota.prepare(&elsewhere, urls, |_| {})).unwrap());
        // Every source failing is an error.
        let missing = vec![Url::parse(&format!("{server}/c/ota-manifest.json")).unwrap()];
        let fresh_dir = tempfile::tempdir().unwrap();
        let fresh = Ota::boot(test_env(fresh_dir.path(), "1.3.0", "build-a", true));
        assert!(tauri::async_runtime::block_on(fresh.prepare(&offer, missing, |_| {})).is_err());
    }
}
