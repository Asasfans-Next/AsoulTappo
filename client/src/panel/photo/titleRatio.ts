// An event's title (its key visual's lettering, title.webp) is as wide as it is tall in its own way.
import { ref, watch, type Ref } from "vue";

/** The first series' title (此间共鸣), its width over its height. */
const TITLE_RATIO = 1500 / 438;
const known = new Map<string, number>();

/** The title's width over its height, once its picture has come in; until then the first series'. */
export function useTitleRatio(src: () => string | undefined): Ref<number> {
  const ratio = ref(TITLE_RATIO);
  watch(src, (url) => {
    if (!url) return;
    const was = known.get(url);
    if (was) {
      ratio.value = was;
      return;
    }
    const img = new Image();
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) return;
      const r = img.naturalWidth / img.naturalHeight;
      known.set(url, r);
      if (src() === url) ratio.value = r;
    };
    img.src = url;
  }, { immediate: true });
  return ratio;
}
