//! Installs one exact shell version, from the CDN first and from its own GitHub release after that.
//!
//! Each source gets its own single-endpoint updater: `tauri-plugin-updater` stops at the first endpoint whose
//! `latest.json` parses, so a package that fails to download (403, 404, cut off) behind the first endpoint would never
//! reach the second one. The release is asked by its tag `v<version>`, since GitHub never points `releases/latest`
//! at a pre-release.
//!
//! A package can be downloaded ahead of time (`prepare_shell_update`): it is kept verified in
//! `<app data>/update-cache/` together with the release JSON it came with, and `apply_shell_update` installs from there.
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::Manager;
use tauri_plugin_updater::{Update, UpdaterExt};

pub const RELEASE_BASE: &str = "https://github.com/Asasfans-Next/AsoulTappo/releases/download";
pub const DEFAULT_CDN_BASE: &str = "https://dl.len5010.top/tappo";
/// Replaces `DEFAULT_CDN_BASE`, for testing against a local server.
const CDN_ENV: &str = "ASOULTAPPO_CDN_BASE";
/// Limit for finding the release. Not set on the updater: its timeout also caps the whole download,
/// which fails every package that takes longer than that to arrive.
pub const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
/// The download has no total limit; it fails after this long without receiving a byte.
pub const STALL_LIMIT: Duration = Duration::from_secs(60);
const STALL_POLL: Duration = Duration::from_secs(5);
const CACHE_DIR: &str = "update-cache";
const STAGED_FILE: &str = "staged.json";

/// One download at a time: a second request for the same version waits and then finds it cached.
static SHELL_LOCK: LazyLock<tauri::async_runtime::Mutex<()>> = LazyLock::new(|| tauri::async_runtime::Mutex::new(()));

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data")]
pub enum InstallEvent {
    Started { content_length: Option<u64> },
    Progress { chunk_length: usize },
    Finished,
}

/// Only plain semver ends up in the URL: digits, dots, a `-pre.release`, no slashes or queries.
pub(crate) fn valid(version: &str) -> bool {
    let core = version.split_once('-').map_or(version, |(c, _)| c);
    !version.is_empty()
        && version.len() <= 64
        && core.split('.').count() == 3
        && core.split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        && version.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
}

/// reqwest is built without a TLS provider; it panics on the first client built before one is installed. Installing
/// again returns an error, which is ignored.
pub(crate) fn ensure_tls() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

pub(crate) fn cdn_base() -> String {
    match std::env::var(CDN_ENV) {
        Ok(base) if !base.trim().is_empty() => base.trim().trim_end_matches('/').to_string(),
        _ => DEFAULT_CDN_BASE.to_string(),
    }
}

/// HTTP client for the OTA downloads. No total timeout: the callers apply their own per-chunk limits.
pub(crate) fn http_client() -> Result<reqwest::Client, String> {
    ensure_tls();
    let builder = reqwest::Client::builder()
        .user_agent(concat!("AsoulTappo/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(CHECK_TIMEOUT);
    // Tests talk to 127.0.0.1 only; a system proxy must not take those requests.
    #[cfg(test)]
    let builder = builder.no_proxy();
    builder.build().map_err(|e| e.to_string())
}

/// The updater manifests of one version, in the order the sources are tried. The release's `latest.json` may point
/// at the CDN (that is what clients before 1.3.1 read), so the GitHub source is `latest.github.json`, which always
/// points at the release's own files; `latest.json` is the last resort for a release that has no such file.
pub(crate) fn shell_sources(cdn_base: &str, version: &str) -> Vec<(&'static str, String)> {
    vec![
        ("cdn", format!("{}/shell/v{version}/latest.json", cdn_base.trim_end_matches('/'))),
        ("github", format!("{RELEASE_BASE}/v{version}/latest.github.json")),
        ("github-latest", format!("{RELEASE_BASE}/v{version}/latest.json")),
    ]
}

/// What `prepare_shell_update` left in the cache: the package's file and the release JSON it was checked against.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Staged {
    version: String,
    file: String,
    size: u64,
    sha256: String,
    source: String,
    raw_json: serde_json::Value,
}

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join(CACHE_DIR))
}

fn package_name(version: &str) -> String {
    format!("shell-{version}.bin")
}

fn read_staged(dir: &Path) -> Option<Staged> {
    let text = std::fs::read(dir.join(STAGED_FILE)).ok()?;
    let staged: Staged = serde_json::from_slice(&text).ok()?;
    (valid(&staged.version) && staged.file == package_name(&staged.version)).then_some(staged)
}

fn newer(version: &str, than: &str) -> bool {
    match (semver::Version::parse(version), semver::Version::parse(than)) {
        (Ok(a), Ok(b)) => a > b,
        _ => false,
    }
}

/// The version waiting in the cache, when it is newer than the running shell and its package is still there.
pub(crate) fn staged_shell_version(app: &tauri::AppHandle, current: &str) -> Option<String> {
    let dir = cache_dir(app).ok()?;
    let staged = read_staged(&dir)?;
    let size = std::fs::metadata(dir.join(&staged.file)).ok()?.len();
    (size == staged.size && newer(&staged.version, current)).then_some(staged.version)
}

fn write_atomic(dir: &Path, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(dir.join(name)).map_err(|e| e.error)?;
    Ok(())
}

/// Keeps a verified package and its release JSON; other versions' packages go.
fn stage(dir: &Path, update: &Update, bytes: &[u8], source: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let file = package_name(&update.version);
    write_atomic(dir, &file, bytes).map_err(|e| e.to_string())?;
    let staged = Staged {
        version: update.version.clone(),
        file: file.clone(),
        size: bytes.len() as u64,
        sha256: hex::encode(Sha256::digest(bytes)),
        source: source.to_string(),
        raw_json: update.raw_json.clone(),
    };
    let json = serde_json::to_vec(&staged).map_err(|e| e.to_string())?;
    write_atomic(dir, STAGED_FILE, &json).map_err(|e| e.to_string())?;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with("shell-") && name.ends_with(".bin") && name != file {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    Ok(())
}

fn clear_cache(dir: &Path) {
    let _ = std::fs::remove_file(dir.join(STAGED_FILE));
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with("shell-") && name.ends_with(".bin") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// The cached package of `version` with its update, verified again; `None` when there is none or it is unusable.
fn load_cached(app: &tauri::AppHandle, dir: &Path, version: &str) -> Option<(Update, Vec<u8>)> {
    let staged = read_staged(dir).filter(|s| s.version == version)?;
    let bytes = std::fs::read(dir.join(&staged.file)).ok()?;
    if bytes.len() as u64 != staged.size || hex::encode(Sha256::digest(&bytes)) != staged.sha256 {
        applog!("update", "{version}: cached package damaged");
        return None;
    }
    let updater = app.updater_builder().build().ok()?;
    // None: the cached release is no longer newer than this shell.
    let update = match updater.restore_update(staged.raw_json) {
        Ok(Some(u)) if u.version == version => u,
        Ok(_) => return None,
        Err(e) => {
            applog!("update", "{version}: cached release unusable: {e}");
            return None;
        }
    };
    if let Err(e) = update.verify(&bytes) {
        applog!("update", "{version}: cached package failed verification: {e}");
        return None;
    }
    Some((update, bytes))
}

/// Downloads `update` (verified by the updater against its signature), failing after `STALL_LIMIT` without data.
async fn download(update: &Update, on_event: &Channel<InstallEvent>) -> Result<Vec<u8>, String> {
    let start = Instant::now();
    // Milliseconds after `start` when the last chunk arrived.
    let last_chunk = AtomicU64::new(0);
    let mut started = false;
    let download = update.download(
        |chunk, total| {
            last_chunk.store(start.elapsed().as_millis() as u64, Ordering::Relaxed);
            if !started {
                started = true;
                let _ = on_event.send(InstallEvent::Started { content_length: total });
            }
            let _ = on_event.send(InstallEvent::Progress { chunk_length: chunk });
        },
        || {
            // Downloaded: verifying the signature is not a stall.
            last_chunk.store(u64::MAX, Ordering::Relaxed);
            let _ = on_event.send(InstallEvent::Finished);
        },
    );
    let mut download = std::pin::pin!(download);
    loop {
        match tokio::time::timeout(STALL_POLL, download.as_mut()).await {
            Ok(done) => return done.map_err(|e| e.to_string()),
            Err(_) => {
                let quiet = start.elapsed().saturating_sub(Duration::from_millis(last_chunk.load(Ordering::Relaxed)));
                // Dropping the future cancels the download.
                if quiet >= STALL_LIMIT {
                    return Err("download stalled".into());
                }
            }
        }
    }
}

/// `Ok(None)`: this source has no release of `version` (missing, or not that version yet).
async fn from_source(
    app: &tauri::AppHandle,
    url: &str,
    version: &str,
    on_event: &Channel<InstallEvent>,
) -> Result<Option<(Update, Vec<u8>)>, String> {
    let url = url.parse().map_err(|e: url::ParseError| e.to_string())?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let update = tokio::time::timeout(CHECK_TIMEOUT, updater.check())
        .await
        .map_err(|_| "release check timed out".to_string())?
        .map_err(|e| e.to_string())?;
    let Some(update) = update.filter(|u| u.version == version) else {
        return Ok(None);
    };
    let bytes = download(&update, on_event).await?;
    Ok(Some((update, bytes)))
}

/// Tries the CDN, then GitHub. `Ok(None)` when no source had the version and not every source failed.
async fn download_from_sources(
    app: &tauri::AppHandle,
    version: &str,
    on_event: &Channel<InstallEvent>,
) -> Result<Option<(Update, Vec<u8>, &'static str)>, String> {
    let mut errors = Vec::new();
    let mut missing = false;
    for (source, url) in shell_sources(&cdn_base(), version) {
        match from_source(app, &url, version, on_event).await {
            Ok(Some((update, bytes))) => {
                applog!("update", "{version}: downloaded from {source}");
                return Ok(Some((update, bytes, source)));
            }
            Ok(None) => {
                applog!("update", "{version}: not found on {source}");
                missing = true;
            }
            Err(e) => {
                applog!("update", "{version}: {source} failed: {e}");
                errors.push(format!("{source}: {e}"));
            }
        }
        // The next source starts its own progress from zero.
    }
    if missing || errors.is_empty() {
        Ok(None)
    } else {
        Err(errors.join("; "))
    }
}

/// Downloads `version` ahead of installing it. False when no source has it yet.
#[tauri::command]
pub async fn prepare_shell_update(
    app: tauri::AppHandle,
    version: String,
    on_event: Channel<InstallEvent>,
) -> Result<bool, String> {
    ensure_tls();
    if !valid(&version) {
        return Err("bad version".into());
    }
    let _one = SHELL_LOCK.lock().await;
    let dir = cache_dir(&app)?;
    if load_cached(&app, &dir, &version).is_some() {
        return Ok(true);
    }
    applog!("update", "{version}: prepare");
    let Some((update, bytes, source)) = download_from_sources(&app, &version, &on_event).await? else {
        return Ok(false);
    };
    stage(&dir, &update, &bytes, source).inspect_err(|e| applog!("update", "{version}: caching failed: {e}"))?;
    Ok(true)
}

/// Installs `version`, from the cache when it holds that version, downloading it otherwise. False when no source has
/// it (the caller opens the download page).
#[tauri::command]
pub async fn apply_shell_update(
    app: tauri::AppHandle,
    version: String,
    on_event: Channel<InstallEvent>,
) -> Result<bool, String> {
    ensure_tls();
    applog!("update", "{version}: install");
    // The dialog shows one line for every failure; the log keeps which one it was.
    let result = apply(&app, &version, &on_event).await;
    match &result {
        Err(e) => applog!("update", "{version}: {e}"),
        Ok(false) => applog!("update", "{version}: release not found, sending to the download page"),
        Ok(true) => {}
    }
    result
}

async fn apply(app: &tauri::AppHandle, version: &str, on_event: &Channel<InstallEvent>) -> Result<bool, String> {
    if !valid(version) {
        return Err("bad version".into());
    }
    let _one = SHELL_LOCK.lock().await;
    let dir = cache_dir(app)?;
    let (update, bytes) = match load_cached(app, &dir, version) {
        Some((update, bytes)) => {
            applog!("update", "{version}: installing the cached package");
            let _ = on_event.send(InstallEvent::Started { content_length: Some(bytes.len() as u64) });
            let _ = on_event.send(InstallEvent::Progress { chunk_length: bytes.len() });
            let _ = on_event.send(InstallEvent::Finished);
            (update, bytes)
        }
        None => {
            clear_cache(&dir);
            let Some((update, bytes, source)) = download_from_sources(app, version, on_event).await? else {
                return Ok(false);
            };
            if let Err(e) = stage(&dir, &update, &bytes, source) {
                applog!("update", "{version}: caching failed: {e}");
            }
            (update, bytes)
        }
    };
    // Verifies the signature once more, then starts the installer (Windows exits here). Never retried with another
    // package: a second installer over a half-finished first one is worse than a failed update.
    update.install(&bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

/// The command older front ends call.
#[tauri::command]
pub async fn install_version(
    app: tauri::AppHandle,
    version: String,
    on_event: Channel<InstallEvent>,
) -> Result<bool, String> {
    apply_shell_update(app, version, on_event).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_in_url() {
        assert!(valid("0.1.0-beta.6"));
        assert!(valid("1.2.3"));
        assert!(!valid("1.2"));
        assert!(!valid("1.2.3/../x"));
        assert!(!valid("1.2.3?a=b"));
        assert!(!valid("v1.2.3"));
        assert!(!valid(""));
    }

    #[test]
    fn sources_cdn_first_then_github() {
        let sources = shell_sources("https://cdn.example/tappo/", "1.4.0");
        assert_eq!(
            sources,
            vec![
                ("cdn", "https://cdn.example/tappo/shell/v1.4.0/latest.json".to_string()),
                (
                    "github",
                    "https://github.com/Asasfans-Next/AsoulTappo/releases/download/v1.4.0/latest.github.json".to_string()
                ),
                (
                    "github-latest",
                    "https://github.com/Asasfans-Next/AsoulTappo/releases/download/v1.4.0/latest.json".to_string()
                ),
            ]
        );
        let official = shell_sources(DEFAULT_CDN_BASE, "1.3.1");
        assert_eq!(official[0].1, "https://dl.len5010.top/tappo/shell/v1.3.1/latest.json");
    }

    #[test]
    fn staged_record_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let staged = Staged {
            version: "1.4.0".into(),
            file: package_name("1.4.0"),
            size: 3,
            sha256: hex::encode(Sha256::digest(b"abc")),
            source: "cdn".into(),
            raw_json: serde_json::json!({ "version": "1.4.0" }),
        };
        write_atomic(dir.path(), STAGED_FILE, &serde_json::to_vec(&staged).unwrap()).unwrap();
        assert_eq!(read_staged(dir.path()).unwrap().version, "1.4.0");
        // A record naming another file is not trusted.
        let bad = Staged { file: "../x.bin".into(), ..staged };
        write_atomic(dir.path(), STAGED_FILE, &serde_json::to_vec(&bad).unwrap()).unwrap();
        assert!(read_staged(dir.path()).is_none());
        assert!(newer("1.4.0", "1.3.0"));
        assert!(!newer("1.3.0", "1.3.0"));
    }
}
