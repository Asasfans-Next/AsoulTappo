// One <video> per card feeds every name plate wearing it: each plate copies the frames into its
// own canvas, so a room where several partners wear the same card decodes it once.
import { loadVideoSource } from "../videoSource";

type Paint = (video: HTMLVideoElement) => void;
interface Feed {
  src: string;
  video: HTMLVideoElement;
  paints: Set<Paint>;
  releaseTimer?: ReturnType<typeof setTimeout>;
  resume(): void;
  pause(): void;
  destroy(): void;
}

/** How long an unsubscribed video stays warm-paused before its decoder is torn down. */
const WARM_GRACE_MS = 60_000;
/** Maximum number of warm-paused <video> decoders kept in memory at once. */
const MAX_WARM_FEEDS = 3;

const feeds = new Map<string, Feed>();
const warmPool = new Set<Feed>();
let shelf: HTMLElement | null = null;

/** The videos stay in the document and inside the viewport, or the webview may stop decoding them. */
function shelfEl(): HTMLElement {
  if (!shelf) {
    shelf = document.createElement("div");
    shelf.setAttribute("aria-hidden", "true");
    Object.assign(shelf.style, {
      position: "fixed", right: "0", bottom: "0", width: "1px", height: "1px",
      overflow: "hidden", opacity: "0.01", pointerEvents: "none",
    });
    document.body.append(shelf);
  }
  return shelf;
}

function open(src: string): Feed {
  const video = document.createElement("video");
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "auto";
  shelfEl().append(video);
  const paints = new Set<Paint>();
  let live = false;
  const release = loadVideoSource(src, (url) => {
    video.src = url;
    if (live) void video.play().catch(() => {});
  });
  let vfcId: number | null = null;
  let rafId: number | null = null;
  const cancelLoop = () => {
    if (vfcId !== null && "cancelVideoFrameCallback" in video) video.cancelVideoFrameCallback(vfcId);
    vfcId = null;
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
  };
  const next = () => {
    if (!live) return;
    if ("requestVideoFrameCallback" in video) vfcId = video.requestVideoFrameCallback(frame);
    else rafId = requestAnimationFrame(frame);
  };
  const frame = () => {
    vfcId = null;
    rafId = null;
    if (!live) return;
    if (video.readyState >= 2) for (const paint of paints) paint(video);
    next();
  };
  const feed: Feed = {
    src,
    video,
    paints,
    resume() {
      if (feed.releaseTimer !== undefined) {
        clearTimeout(feed.releaseTimer);
        feed.releaseTimer = undefined;
      }
      warmPool.delete(feed);
      if (live) return;
      live = true;
      next();
      if (video.src) void video.play().catch(() => {});
    },
    pause() {
      live = false;
      cancelLoop();
      video.pause();
    },
    destroy() {
      if (feed.releaseTimer !== undefined) {
        clearTimeout(feed.releaseTimer);
        feed.releaseTimer = undefined;
      }
      warmPool.delete(feed);
      if (feeds.get(src) === feed) feeds.delete(src);
      live = false;
      cancelLoop();
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
      release();
    },
  };
  return feed;
}

function parkWarm(feed: Feed): void {
  feed.pause();
  warmPool.delete(feed);
  warmPool.add(feed);
  if (feed.releaseTimer !== undefined) clearTimeout(feed.releaseTimer);
  feed.releaseTimer = setTimeout(() => {
    feed.releaseTimer = undefined;
    if (feed.paints.size === 0) feed.destroy();
  }, WARM_GRACE_MS);
  while (warmPool.size > MAX_WARM_FEEDS) {
    const oldest = warmPool.values().next().value;
    if (!oldest) break;
    oldest.destroy();
  }
}

/** Calls `paint` with the video on every new frame of `src`; the returned function stops it. */
export function followVideo(src: string, paint: Paint): () => void {
  let feed = feeds.get(src);
  if (!feed) {
    feed = open(src);
    feeds.set(src, feed);
  }
  const own = feed;
  own.paints.add(paint);
  own.resume();
  if (own.video.readyState >= 2) paint(own.video);
  return () => {
    if (!own.paints.delete(paint)) return;
    if (own.paints.size || feeds.get(src) !== own) return;
    parkWarm(own);
  };
}
