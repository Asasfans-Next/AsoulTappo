// A broadcast's title as the calendar shows it. asoul.love writes each one as 【type】<who><突击|直播|电台>: <its own
// title>, and its own title often opens with the type again (【突击】, 【突击/鸣潮】). The cards already carry the members
// and the type, so only the broadcast's own title is left, keeping what it says beyond the type (【鸣潮】, 【2D鸣潮】).

/** <who> and the kind of broadcast, then a colon: the part before a broadcast's own title. */
const WHO = /^[^:：【】]{1,24}?(?:突击|直播|电台)\s*[:：]\s*/;

/** `title` without the type and the members the card shows already; `label` is the event's type when known. Titles in
 *  another shape, such as programmes (【节目】A-SOUL夜谈: 这一路走来), keep everything after the type. */
export function liveTitle(title: string, label?: string | null): string {
  const whole = title.trim();
  let rest = whole;
  const head = rest.match(/^【([^】]*)】\s*/);
  if (head) rest = rest.slice(head[0].length);
  const type = (label || head?.[1] || "").split("/")[0]!.trim();
  const who = rest.match(WHO);
  if (who && who[0].length < rest.length) rest = rest.slice(who[0].length);
  if (type) {
    rest = rest.replace(/^【([^】]*)】\s*/, (all, inner: string) => {
      const parts = inner.split("/").map((p) => p.trim()).filter(Boolean);
      if (parts[0] !== type) return all;
      return parts.length > 1 ? `【${parts.slice(1).join("/")}】` : "";
    });
  }
  return rest.trim() || whole;
}
