import { canEditTags } from "./catalog";
import type { Asset } from "./types";

/** A tag of the selection and how many of its items have it. */
export interface SelectionTag { tag: string; count: number }

/** The tags of several selected items: those all of them have first, then the most frequent (docs/design/selection-tags.md). */
export function selectionTags(selected: readonly Asset[]): SelectionTag[] {
  const counts = new Map<string, number>();
  for (const asset of selected) for (const tag of new Set(asset.tags.map((own) => own.trim().toLowerCase()))) if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, undefined, { numeric: true }));
}

const has = (asset: Asset, tag: string) => asset.tags.some((own) => own.trim().toLowerCase() === tag);

/** The items `tag` still has to be added to, or has to be taken off. */
export function lackingTag(selected: readonly Asset[], tag: string): Asset[] { return selected.filter((asset) => canEditTags(asset) && !has(asset, tag)); }
export function havingTag(selected: readonly Asset[], tag: string): Asset[] { return selected.filter((asset) => canEditTags(asset) && has(asset, tag)); }
