import type { Directive } from "vue";

/**
 * Releases a <video> element's media decoder immediately on unmount: WebKit otherwise keeps
 * detached hardware/software decoders alive long after the element leaves the DOM.
 */
export function releaseVideoElement(el: HTMLVideoElement): void {
  el.pause();
  el.removeAttribute("src");
  el.load();
}

export const vReleaseVideo: Directive<HTMLVideoElement> = {
  beforeUnmount: releaseVideoElement,
};
