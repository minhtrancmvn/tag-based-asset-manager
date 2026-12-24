/** How many suggestions are offered at once. */
export const MAX_SUGGESTIONS = 8;

/**
 * The tags that contain the typed text, ignoring case, without those in `exclude`. Tags that start with it come first,
 * then tags with a part after a colon that starts with it (`flexi` finds `style:flexi`), then the rest, each in
 * alphabetical order.
 */
export function suggestTags(text: string, available: readonly string[], exclude: readonly string[]): string[] {
  const typed = text.trim().toLowerCase();
  if (!typed) return [];
  const used = new Set(exclude.map((tag) => tag.toLowerCase()));
  const rank = (tag: string) => tag.startsWith(typed) ? 0 : tag.includes(`:${typed}`) ? 1 : 2;
  return [...new Set(available.map((tag) => tag.toLowerCase()))]
    .filter((tag) => tag.includes(typed) && !used.has(tag))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .slice(0, MAX_SUGGESTIONS);
}
