/**
 * Shared contract between Vite build (`ota-base.json`), Python release tooling (`scripts/ota_bundle.py`),
 * the server's `/api/client/release` response, and Tauri's Rust updater/OTA modules (`src-tauri/src/{update,ota}.rs`).
 */

export const OFFICIAL_CDN_BASE = "https://dl.len5010.top/tappo";
export const OFFICIAL_GITHUB_RELEASE_BASE = "https://github.com/Asasfans-Next/AsoulTappo/releases/download";
export const APP_IDENTIFIER = "io.github.len5010.asoultappo";

export interface OtaBaseFileEntry {
  sha256: string;
  size: number;
}

/** Emitted at `dist/ota-base.json` during online Vite builds and embedded in the shell's `EmbeddedAssets`. */
export interface OtaBaseManifest {
  kind: "asoultappo.ota.base.v1";
  shellVersion: string;
  baseBuildId: string;
  files: Record<string, OtaBaseFileEntry>;
}

export interface OtaManifestFileEntry {
  sha256: string;
  size: number;
  in: "base" | "ota";
}

/** Signed with `TAURI_SIGNING_PRIVATE_KEY` (`ota-manifest.json.sig`) and verified against `plugins.updater.pubkey`. */
export interface OtaManifest {
  kind: "asoultappo.ota.v1";
  identifier: string;
  bundleVersion: string;
  baseShellVersion: string;
  baseBuildId: string;
  notes: string;
  urgent: boolean;
  archive: {
    name: string;
    sha256: string;
    size: number;
  };
  files: Record<string, OtaManifestFileEntry>;
}

/** One active OTA bundle advertised by `/api/client/release` for a specific `(baseShellVersion, baseBuildId)`. */
export interface OtaReleaseOffer {
  version: string;
  baseShellVersion: string;
  baseBuildId: string;
  notes: string;
  urgent?: boolean;
  /** Optional trusted HTTPS manifest URLs (`ota-manifest.json`); defaults to official CDN then GitHub `web-v<version>`. */
  urls?: string[];
}

/** Runtime shell + OTA state reported by the Rust shell (`shell_update_info` command). */
export interface ShellUpdateInfo {
  shellVersion: string;
  embeddedVersion: string;
  activeBundleVersion: string | null;
  baseBuildId: string | null;
  mode: "embedded" | "trial" | "confirmed";
  stagedShellVersion: string | null;
  stagedOtaVersion: string | null;
  blockedOtaVersions: string[];
}

export type UpdateProgressEvent =
  | { event: "Started"; data: { content_length: number | null } }
  | { event: "Progress"; data: { chunk_length: number } }
  | { event: "Finished" };
