import { canEditTags, foldText } from "./catalog";
import { fileType } from "./fileTypes";
import { parentFolder } from "./folderBrowse";
import type { Asset } from "./types";

/** More files with one name than this say nothing, such as "base" or "part1" in every folder. */
export const MAX_ELSEWHERE = 12;
const MIN_PREFIX = 4;
const SEPARATOR = /[\s_.\-(\[+]/;

const byPath = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

/** The name without its extension, and without the second one of a sliced 3MF. */
function stemOf(asset: Asset): string {
  const name = asset.extension ? asset.name.slice(0, -(asset.extension.length + 1)) : asset.name;
  return foldText(name.replace(/\.gcode$/i, "")).trim();
}

/** A sliced project ends in .3mf like a model, but is named after one. */
const isNamedAfter = (asset: Asset) => ["print", "picture"].includes(fileType(asset) ?? "") || /\.gcode\.3mf$/i.test(asset.name);

export interface RelatedFiles { keyOf: ReadonlyMap<string, string>; groups: ReadonlyMap<string, readonly Asset[]> }

/**
 * Which files belong together by their names (docs/design/related-files.md): the same name with another extension, and print files
 * and pictures named after a model, as slicers do: "Dragon_0.2mm_PLA.gcode" goes with "Dragon.stl".
 */
export function relateFiles(assets: readonly Asset[]): RelatedFiles {
  const files = assets.filter((asset) => asset.kind === "file" && asset.status !== "missing");
  const models = new Set(files.filter((asset) => fileType(asset) === "model" && !isNamedAfter(asset)).map(stemOf));
  const keyOf = new Map<string, string>();
  const groups = new Map<string, Asset[]>();
  for (const asset of files) {
    const stem = stemOf(asset);
    let key = stem;
    if (!models.has(stem) && isNamedAfter(asset)) {
      // The longest model name wins: "dragon_head_0.2mm" is a head, not a dragon.
      for (let end = stem.length - 1; end >= MIN_PREFIX; --end) {
        if (!SEPARATOR.test(stem[end]!)) continue;
        const start = stem.slice(0, end);
        if (models.has(start)) { key = start; break; }
      }
    }
    if (key === "") continue;
    keyOf.set(asset.id, key);
    const group = groups.get(key);
    if (group) group.push(asset); else groups.set(key, [asset]);
  }
  return { keyOf, groups };
}

/** The other files that belong to `asset`, those in its folder first. Files in other folders only when they are few. */
export function relatedTo({ keyOf, groups }: RelatedFiles, asset: Asset): Asset[] {
  const key = keyOf.get(asset.id);
  const others = key === undefined ? [] : (groups.get(key) ?? []).filter(({ id }) => id !== asset.id);
  const folder = parentFolder(asset.relativePath);
  const here = others.filter((other) => parentFolder(other.relativePath) === folder);
  const elsewhere = others.filter((other) => parentFolder(other.relativePath) !== folder);
  const order = (list: Asset[]) => list.sort((a, b) => byPath(a.relativePath, b.relativePath));
  return [...order(here), ...(elsewhere.length > MAX_ELSEWHERE ? [] : order(elsewhere))];
}

/** Those of `related` that lack one of the tags of `asset` and can be tagged. */
export function lackingTagsOf(asset: Asset, related: readonly Asset[]): Asset[] {
  const tags = asset.tags.map((tag) => tag.trim().toLowerCase());
  return related.filter((other) => {
    const own = new Set(other.tags.map((tag) => tag.trim().toLowerCase()));
    return canEditTags(other) && tags.some((tag) => !own.has(tag));
  });
}
