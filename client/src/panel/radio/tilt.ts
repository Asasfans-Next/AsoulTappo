// The slant of a collectible on the radio's pages (a cover card, a ticket), from its id, so it keeps it as the page
// changes around it. The same small angles as the ticket album.
const TILTS = [-1.4, 0.9, -0.5, 1.2, -1, 0.6, -0.8, 1.4];

export function radioTilt(seed: string | number): string {
  const s = String(seed);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `${TILTS[h % TILTS.length]}deg`;
}
