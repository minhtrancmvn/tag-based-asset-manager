import type { Asset } from "./types";

/** How many suggestions are offered at once. */
export const MAX_SUGGESTIONS = 8;

/**
 * Every tag of the library, the ones worth offering first in front: `recent` ones (latest first) that are still in use,
 * then the rest by how many items have them.
 */
export function offeredTags(assets: readonly Asset[], recent: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const asset of assets) for (const raw of asset.tags) {
    const tag = raw.trim().toLowerCase();
    if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const first = [...new Set(recent)].filter((tag) => counts.has(tag));
  const taken = new Set(first);
  const rest = [...counts].filter(([tag]) => !taken.has(tag)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return [...first, ...rest.map(([tag]) => tag)];
}

/** `recent` after these tags were added: they come first, and only so many are kept. */
export function withRecentTags(recent: readonly string[], added: readonly string[]): string[] {
  return added.length === 0 ? [...recent] : [...new Set([...added, ...recent])].slice(0, MAX_SUGGESTIONS);
}

/**
 * The tags that contain the typed text, ignoring case, without those in `exclude`. Tags that start with it come first,
 * then tags with a part after a colon that starts with it (`flexi` finds `style:flexi`), then the rest, each in
 * alphabetical order. Without text, the first of `available` as they are.
 */
export function suggestTags(text: string, available: readonly string[], exclude: readonly string[]): string[] {
  const typed = text.trim().toLowerCase();
  const used = new Set(exclude.map((tag) => tag.toLowerCase()));
  if (!typed) return [...new Set(available.map((tag) => tag.toLowerCase()))].filter((tag) => !used.has(tag)).slice(0, MAX_SUGGESTIONS);
  const rank = (tag: string) => tag.startsWith(typed) ? 0 : tag.includes(`:${typed}`) ? 1 : 2;
  return [...new Set(available.map((tag) => tag.toLowerCase()))]
    .filter((tag) => tag.includes(typed) && !used.has(tag))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .slice(0, MAX_SUGGESTIONS);
}

/** Typed text shorter than this fits too many tags. */
const MIN_SEARCH = 2;
const MAX_MATCHES = 6;

/**
 * Tags that the text of the search box could mean, and the text that stays when one of them becomes a filter instead:
 * none when the whole text is in the tag, else what is before the last word.
 */
export function tagsInSearch(text: string, available: readonly string[], exclude: readonly string[]): { tags: string[]; rest: string } {
  const whole = text.trim();
  const last = whole.slice(whole.search(/\S+$/));
  for (const part of new Set([whole, last])) {
    const tags = part.length < MIN_SEARCH ? [] : suggestTags(part, available, exclude).slice(0, MAX_MATCHES);
    if (tags.length > 0) return { tags, rest: whole.slice(0, whole.length - part.length).trim() };
  }
  return { tags: [], rest: whole };
}
