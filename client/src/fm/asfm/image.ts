// Vendored from the Asasfans radio (fm/packages/shared), same author.
/** Bilibili & NetEase image CDN transforms applied at the rendering boundary. */

export type ImagePreset = "avatar-sm" | "cover-sm" | "cover-md" | "cover-lg";

const BILI_HOST_RE = /(^|\.)(hdslb\.com|biliimg\.com)$/i;
const NETEASE_HOST_RE = /(^|\.)(music\.126\.net)$/i;

const BILI_SUFFIX: Record<ImagePreset, string> = {
  "avatar-sm": "@64w_64h_1e_1c.webp",
  "cover-sm": "@320w.webp",
  "cover-md": "@480w.webp",
  "cover-lg": "@960w.webp",
};

const NETEASE_PARAM: Record<ImagePreset, string> = {
  "avatar-sm": "64y64",
  "cover-sm": "200y200",
  "cover-md": "400y400",
  "cover-lg": "800y800",
};

const FRAME_PATH_RE = /(\/frames\/[0-9A-Za-z_-]+)-(?:640|1280)\.webp$/;

const FRAME_WIDTH: Record<ImagePreset, number> = {
  "avatar-sm": 640,
  "cover-sm": 640,
  "cover-md": 1280,
  "cover-lg": 1280,
};

export function framePath(frame: string, preset: ImagePreset = "cover-lg"): string {
  return `/frames/${frame}-${FRAME_WIDTH[preset]}.webp`;
}

const PLACEHOLDER_COVER_RE =
  /(?:109951169484091680|5639395138885805|109951165350051624)\.(?:jpg|jpeg|png|webp)$/i;

/** Detect known blank/default placeholder cover images returned by NetEase for deleted tracks. */
export function isPlaceholderCoverUrl(raw: string | null | undefined): boolean {
  if (!raw) return true;
  return PLACEHOLDER_COVER_RE.test(raw.trim().split("?")[0] ?? "");
}

export function optimizeCoverUrl(raw: string | null | undefined, preset: ImagePreset = "cover-md"): string {
  if (!raw || isPlaceholderCoverUrl(raw)) return "";
  if (FRAME_PATH_RE.test(raw)) return raw.replace(FRAME_PATH_RE, `$1-${FRAME_WIDTH[preset]}.webp`);
  let url: URL;
  try {
    url = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
  } catch {
    return raw;
  }
  if (url.protocol === "http:") url.protocol = "https:";

  if (BILI_HOST_RE.test(url.hostname) && url.pathname.startsWith("/bfs/")) {
    url.pathname = url.pathname.replace(/@[^/]*$/, "") + BILI_SUFFIX[preset];
    return url.toString();
  }
  if (NETEASE_HOST_RE.test(url.hostname)) {
    url.searchParams.set("param", NETEASE_PARAM[preset]);
    return url.toString();
  }
  return url.toString();
}
