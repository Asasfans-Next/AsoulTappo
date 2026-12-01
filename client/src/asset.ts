// Asset URL resolution against the applied server (reactive when used in templates).
import { computed, ref, watch } from "vue";
import { resolveAsset } from "./manifest";
import { Api } from "./net/api";
import { toHttpBase } from "./net/protocol";
import { settings } from "./stores/settings";
import { agreed } from "./legal/consent";
import { localFetch, serverFetch, STANDALONE } from "./edition";

/** Empty until the player agrees to the terms (src/legal): files from the server wait for that too. */
export const serverBase = computed(() => (agreed.value ? toHttpBase(settings.serverUrl) : ""));

const PACK_PROBE_TIMEOUT_MS = 5000;
const PACK_RETRY_MS = 10 * 60_000;
const packCdnHealthy = ref(false);
let packConfig: { server: string; base: string } | undefined;
let packProbe: AbortController | undefined;
let packRetry: ReturnType<typeof setTimeout> | undefined;

export const activePackBase = computed(() =>
  packCdnHealthy.value && packConfig?.server === serverBase.value ? packConfig.base : "");

function resetPackProbe(): void {
  packProbe?.abort();
  packProbe = undefined;
  clearTimeout(packRetry);
  packRetry = undefined;
  packCdnHealthy.value = false;
}

async function probePackCdn(base: string): Promise<void> {
  const controller = new AbortController();
  packProbe = controller;
  const timer = setTimeout(() => controller.abort(), PACK_PROBE_TIMEOUT_MS);
  let healthy = false;
  try {
    const response = await serverFetch(`${base}/index.json`, { method: "HEAD", mode: "cors", signal: controller.signal });
    healthy = response.ok && !controller.signal.aborted;
  } catch {
    // A failed CORS or network check leaves URLs on the room server.
  } finally {
    clearTimeout(timer);
  }
  if (packProbe !== controller) return;
  packProbe = undefined;
  if (healthy) packCdnHealthy.value = true;
  else markPackCdnFailed();
}

export function markPackCdnFailed(): void {
  if (packRetry !== undefined) return;
  resetPackProbe();
  const base = packConfig?.server === serverBase.value ? packConfig.base : "";
  if (base) {
    packRetry = setTimeout(() => {
      packRetry = undefined;
      void probePackCdn(base);
    }, PACK_RETRY_MS);
  }
}

let packInfoRevision = 0;
let packRequested = false;

export function setConfiguredPackBase(serverUrl: string, packBase: string | null | undefined): void {
  const server = toHttpBase(serverUrl);
  if (STANDALONE || !server || server !== toHttpBase(settings.serverUrl)) return;
  const base = (packBase ?? "").trim().replace(/\/+$/, "");
  if (packConfig?.server === server && packConfig.base === base) return;
  ++packInfoRevision;
  resetPackProbe();
  packConfig = { server, base };
  if (base && server === serverBase.value) void probePackCdn(base);
}

function readPackBase(server: string): void {
  const revision = ++packInfoRevision;
  void new Api(() => server, () => "").info().then(({ packBase }) => {
    if (revision === packInfoRevision) setConfiguredPackBase(server, packBase);
  }, () => {});
}

if (!STANDALONE) {
  watch(serverBase, (server) => {
    ++packInfoRevision;
    resetPackProbe();
    if (packConfig?.server !== toHttpBase(settings.serverUrl)) packConfig = undefined;
    if (!server) return;
    if (packConfig?.base) void probePackCdn(packConfig.base);
    else if (!packConfig && packRequested) readPackBase(server);
  }, { flush: "sync" });
}

export function assetUrl(ref: string | null | undefined): string {
  const server = serverBase.value;
  if (!STANDALONE && ref?.startsWith("pack:") && !packRequested) {
    packRequested = true;
    if (server && !packConfig) readPackBase(server);
  }
  return resolveAsset(ref, server, import.meta.env.BASE_URL || "/", activePackBase.value);
}

const blobs = new Map<string, Promise<Blob | null>>();
const MAX_BLOBS = 24;

/**
 * A fresh URL for an animated image, so it plays from its first frame every time
 * (the same URL shares one animation timeline). Falls back to the plain URL.
 */
export async function freshAnimationUrl(url: string): Promise<{ url: string; release(): void }> {
  let pending = blobs.get(url);
  if (pending) {
    blobs.delete(url);
    blobs.set(url, pending);
  } else {
    pending = localFetch(url).then((r) => (r.ok ? r.blob() : null), () => null);
    blobs.set(url, pending);
    while (blobs.size > MAX_BLOBS) blobs.delete(blobs.keys().next().value!);
  }
  const blob = await pending;
  if (!blob) {
    if (blobs.get(url) === pending) blobs.delete(url);
    return { url, release() {} };
  }
  const u = URL.createObjectURL(blob);
  return { url: u, release: () => URL.revokeObjectURL(u) };
}

const warmed = new Set<string>();
/**
 * Asks for the first byte of a bundled video ahead of its playback. On macOS the app unpacks the whole
 * video for that (src-tauri/src/media.rs), so the player that follows starts without the wait.
 * Other platforms answer a range with the whole file and are left alone.
 */
export function warmVideo(url: string): void {
  if (!url || location.protocol !== "tauri:" || warmed.has(url)) return;
  warmed.add(url);
  // The app keeps only a few videos; let a later hover warm this one again.
  setTimeout(() => warmed.delete(url), 30_000);
  void localFetch(url, { headers: { Range: "bytes=0-0" } }).catch(() => {});
}
