import { canEditTags } from "./catalog";
import { findNameTags, tagMeaning } from "./nameTags";
import { plural } from "./plural";
import type { Asset } from "./types";

/** Tags offered for one item with one click each (docs/design/suggested-tags.md). Only tags the library already uses. */

export interface SuggestedTag {
  tag: string;
  /** Where it comes from, as a short phrase. */
  why: string;
}

export const MAX_SUGGESTED = 4;
/** What most files of a folder have is only worth something when there are a few of them. */
const MIN_NEIGHBORS = 2;

const normalized = (tag: string) => tag.trim().toLowerCase();
const groupOf = (tag: string) => tag.includes(":") ? tag.slice(0, tag.indexOf(":")) : null;

export interface SuggestionSources {
  /** Every tag of the library. */
  available: readonly string[];
  /** Tag groups of which an item has one tag at most. */
  singles: readonly string[];
  /** Files that belong to it by their names. */
  related: readonly Asset[];
  /** What is in the same folder, the item itself included. */
  neighbors: readonly Asset[];
  /** The filament a sliced file names. */
  materials: readonly string[];
}

/** Tags that all of `files` or most of them have, the most frequent first. */
function commonTags(files: readonly Asset[], share: number): [string, number][] {
  const counts = new Map<string, number>();
  for (const file of files) for (const tag of new Set(file.tags.map(normalized))) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].filter(([, count]) => count >= files.length * share).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * What the item's name, its file, the files that belong to it, the names of its folders and its neighbors say, in this
 * order. One tag of each group at most, and none of a group that the item already has a tag of.
 */
export function suggestedTags(asset: Asset, { available, singles, related, neighbors, materials }: SuggestionSources): SuggestedTag[] {
  if (!canEditTags(asset)) return [];
  const has = new Set(asset.tags.map(normalized));
  const taken = new Set([...has].map(groupOf));
  taken.delete(null);
  const found = new Map<string, string>();
  const add = (tag: string, why: string) => {
    const group = groupOf(tag);
    if (has.has(tag) || found.has(tag) || group !== null && taken.has(group)) return;
    if (group !== null) taken.add(group);
    found.set(tag, why);
  };

  const names = findNameTags([asset], available, singles, true).found.flatMap(({ tag, matches }) => matches.filter((match) => match.doubt === null).map((match) => ({ tag, match })));
  for (const { tag, match } of names) if (!match.inFolder) add(tag, "in its name");
  for (const material of materials) {
    const meaning = tagMeaning(material);
    for (const tag of available.map(normalized)) if (meaning !== "" && tagMeaning(tag) === meaning) add(tag, `the file names ${material}`);
  }
  if (related.length > 0) for (const [tag] of commonTags(related, 1)) add(tag, related.length === 1 ? `on ${related[0]!.name}` : `on all ${related.length} files that belong to it`);
  for (const { tag, match } of names) if (match.inFolder) add(tag, `in the folder name ${match.text}`);
  const others = neighbors.filter((other) => other.id !== asset.id && other.kind === asset.kind && other.status !== "missing");
  if (asset.relativePath.includes("/") && others.length >= MIN_NEIGHBORS) {
    for (const [tag, count] of commonTags(others, 0.5)) if (count >= MIN_NEIGHBORS) add(tag, `on ${count} of ${plural(others.length, asset.kind === "folder" ? "other folder" : "other file")} here`);
  }
  return [...found].slice(0, MAX_SUGGESTED).map(([tag, why]) => ({ tag, why }));
}

/**
 * The same for files on their way into `folder`, before they are rows of the library. `name` is that of a single one; what
 * the names of several have in common isn't looked for. `tags` are those already chosen for them.
 */
export function suggestedForNew(folder: Asset, name: string | null, tags: readonly string[], sources: Pick<SuggestionSources, "available" | "singles" | "neighbors">): SuggestedTag[] {
  const path = folder.relativePath === "." ? "" : `${folder.relativePath}/`;
  const coming: Asset = { ...folder, id: "", name: name ?? "", relativePath: path + (name ?? ""), kind: "file", extension: null, tags: [...tags], status: "ready", metadataState: "none", metadataRevision: "new" };
  return suggestedTags(coming, { ...sources, related: [], materials: [] });
}
