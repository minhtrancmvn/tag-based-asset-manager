import type { RenameMode } from "./tagRename";
import type { Asset } from "./types";

/** Tags that may be one and the same, written in two ways (docs/design/similar-tags.md). */
export interface SimilarPair {
  key: string;
  /** `prefix` for two groups, named without the colon. */
  mode: RenameMode;
  /** The one with more items first. */
  tags: readonly [CountedTag, CountedTag];
  reason: string;
}

export interface CountedTag { name: string; count: number }

/** With more tags than this, only those that differ in spelling marks are compared, or it would take too long. */
const MOST_COMPARED = 2_000;
const MIN_TYPO = 5;
const MIN_PLURAL = 3;
const MIN_LOOSE = 3;

/** Without case, accents, spaces, hyphens and underscores. */
const bare = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/[\s_-]/g, "");

const singular = (text: string) => text.replace(/ies$/, "y").replace(/(ch|sh|s|x|z)es$/, "$1").replace(/([^s])s$/, "$1");

/** Whether one letter is wrong, missing, extra or swapped with the next. A digit is never a typo: `v1` and `v2` differ on purpose. */
function oneLetterOff(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < MIN_TYPO || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const left = a.slice(start, a.length - end);
  const right = b.slice(start, b.length - end);
  if (/\d/.test(left + right)) return false;
  return left.length <= 1 && right.length <= 1 || left.length === 2 && left[0] === right[1] && left[1] === right[0];
}

/** Why two names may be the same, or null. */
function alike(a: Name, b: Name): string | null {
  if (a.bare === b.bare) return "Only spaces, hyphens or accents differ";
  if (Math.min(a.bare.length, b.bare.length) >= MIN_PLURAL && a.singular === b.singular) return "Singular and plural";
  // A slip happens to a few items. Two tags in regular use, such as `printed` and `painted`, are meant.
  const [few, many] = a.count < b.count ? [a.count, b.count] : [b.count, a.count];
  return (few <= 2 || few * 5 <= many) && oneLetterOff(a.bare, b.bare) ? "One letter differs" : null;
}

interface Name { bare: string; singular: string; count: number }
const nameOf = (text: string) => { const own = bare(text); return { bare: own, singular: singular(own) }; };

/** Every pair of `items` that `why` has a reason for. */
function pairs<T>(items: readonly T[], why: (a: T, b: T) => string | null): [T, T, string][] {
  const found: [T, T, string][] = [];
  for (let i = 0; i < items.length; i += 1) for (let j = i + 1; j < items.length; j += 1) {
    const reason = why(items[i]!, items[j]!);
    if (reason !== null) found.push([items[i]!, items[j]!, reason]);
  }
  return found;
}

/** Pairs of tags, and of whole groups, that may be meant as one. Those with more items come first. */
export function similarTags(assets: readonly Asset[]): SimilarPair[] {
  const counts = new Map<string, number>();
  const groupCounts = new Map<string, number>();
  for (const asset of assets) {
    const own = new Set(asset.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean));
    for (const tag of own) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    for (const group of new Set([...own].filter((tag) => tag.indexOf(":") > 0).map((tag) => tag.slice(0, tag.indexOf(":"))))) groupCounts.set(group, (groupCounts.get(group) ?? 0) + 1);
  }
  const result: SimilarPair[] = [];
  const add = (mode: RenameMode, a: CountedTag, b: CountedTag, reason: string) => {
    const [first, second] = b.count > a.count || b.count === a.count && b.name < a.name ? [b, a] : [a, b];
    result.push({ key: `${mode} ${[a.name, b.name].sort().join(" ")}`, mode, tags: [first, second], reason });
  };

  const groups = [...groupCounts].map(([name, count]) => ({ name, count, ...nameOf(name) }));
  for (const [a, b, reason] of pairs(groups, alike)) add("prefix", a, b, reason);

  const tags = [...counts].map(([name, count]) => {
    const colon = name.indexOf(":");
    return { name, count, group: colon > 0 ? name.slice(0, colon) : "", ...nameOf(name.slice(colon > 0 ? colon + 1 : 0)) };
  });
  const byGroup = new Map<string, typeof tags>();
  for (const tag of tags) byGroup.set(tag.group, [...byGroup.get(tag.group) ?? [], tag]);
  for (const own of byGroup.values()) {
    for (const [a, b, reason] of pairs(own, tags.length > MOST_COMPARED ? (a, b) => a.bare === b.bare ? alike(a, b) : null : alike)) add("exact", a, b, reason);
  }
  // `printed` beside `status:printed`. The same value in two groups is usually meant, as in `room:office` and `job:office`.
  const loose = new Map((byGroup.get("") ?? []).filter((tag) => tag.bare.length >= MIN_LOOSE).map((tag) => [tag.bare, tag]));
  for (const tag of tags) {
    const plain = tag.group ? loose.get(tag.bare) : undefined;
    if (plain) add("exact", tag, plain, "The same, with and without a group");
  }
  const weight = ({ tags: [a, b] }: SimilarPair) => a.count + b.count;
  return result.sort((a, b) => Number(b.mode === "prefix") - Number(a.mode === "prefix") || weight(b) - weight(a) || (a.key < b.key ? -1 : 1));
}
