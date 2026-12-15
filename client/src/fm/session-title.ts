import { EXCLUDED_MEMBER_NAMES, MEMBER_NAMES } from "./asfm";

export interface SessionTitleParts {
  name: string;
  tags: string[];
  hour: number | null;
}

const MEMBER_SET = new Set<string>([...MEMBER_NAMES, ...EXCLUDED_MEMBER_NAMES]);

const UPLOAD_WORDS = /(?:直播回放|直播录像|录播回放|直播录屏|直播剪辑)$/;
const UPLOAD_SUFFIXES = /直播录屏完整版|录屏完整版|完整录屏|直播录屏|直播录像|直播回放/g;
const NOISE_TAGS = new Set(["A-SOUL"]);
const TAG_SEPARATOR = /[&、/·]/;

const CN_DATE = /\d{4}年\d{1,2}月\d{1,2}日(?:(\d{1,2})点场)?/g;
const DATES = [
  /(?<!\d)\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}(?!\d)/g,
  /(?<!\d)20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)/g,
  /(?<=^|\s)\d{2}\.\d{1,2}\.\d{1,2}(?=\s|$)/g,
];

function cleanTag(raw: string): string | null {
  const text = raw.trim().replace(UPLOAD_WORDS, "").trim();
  if (!text || NOISE_TAGS.has(text)) return null;
  const parts = text.split(TAG_SEPARATOR).map((part) => part.trim()).filter(Boolean);
  const rest = parts.filter((part) => !MEMBER_SET.has(part));
  if (!rest.length) return null;
  return rest.length === parts.length ? text : rest.join(" ");
}

export function parseSessionTitle(title: string): SessionTitleParts {
  const tags: string[] = [];
  let hour: number | null = null;
  let text = title.replace(/【([^】]*)】/g, (_match, raw: string) => {
    const tag = cleanTag(raw);
    if (tag && !tags.includes(tag)) tags.push(tag);
    return " ";
  });
  text = text.replace(CN_DATE, (_match, h: string | undefined) => {
    if (h !== undefined) hour = Number(h);
    return " ";
  });
  for (const pattern of DATES) text = text.replace(pattern, " ");
  text = text.replace(UPLOAD_SUFFIXES, " ").replace(/\s+/g, " ").trim();
  const quoted = /^『([^』]*)』$/.exec(text);
  if (quoted) text = quoted[1]!.trim();
  return { name: text || title, tags, hour };
}
