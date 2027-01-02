import { canEditTags } from "./catalog";
import { isInsideFolder, parentFolder } from "./folderBrowse";
import { tagMeaning } from "./nameTags";
import type { TagChangeRequest } from "./tagUndo";
import type { Asset } from "./types";

/** One folder and the tag its files get (docs/design/tags-from-folders.md). */
export interface FolderTag {
  folder: Asset;
  /** What stands behind the colon, as typed or from the folder's name. Empty leaves the folder out. */
  value: string;
  /** The whole tag, null when the folder is left out. */
  tag: string | null;
  /** Files that get it. */
  files: Asset[];
  /** Files that have a tag of this group already, this one or another, and stay as they are. */
  have: number;
}

const normalized = (text: string) => text.trim().toLowerCase();
/** `category:` and ` Category ` mean the group `category`. */
const groupName = (typed: string) => normalized(typed).replace(/\s*:+$/, "");

/** The folders directly in these, in the order they are given. */
export function foldersIn(assets: readonly Asset[], folders: readonly Asset[]): Asset[] {
  const places = new Map(folders.map((folder, index) => [folder.relativePath === "." ? "" : folder.relativePath, index]));
  return assets
    .filter((asset) => asset.kind === "folder" && asset.status !== "missing" && asset.relativePath !== "." && places.has(parentFolder(asset.relativePath)))
    .sort((a, b) => places.get(parentFolder(a.relativePath))! - places.get(parentFolder(b.relativePath))! || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}

/** The group whose tags fit the most of these folder names, or "" when none fits. */
export function likelyGroup(folders: readonly Asset[], tags: readonly string[]): string {
  const names = new Set(folders.map(({ name }) => tagMeaning(name)));
  const fits = new Map<string, number>();
  for (const tag of tags) {
    const end = tag.indexOf(":");
    if (end > 0 && names.has(tagMeaning(tag))) fits.set(tag.slice(0, end), (fits.get(tag.slice(0, end)) ?? 0) + 1);
  }
  return [...fits].sort(([a, one], [b, two]) => two - one || a.localeCompare(b))[0]?.[0] ?? "";
}

/** A tag of the group that means the same as the folder's name, or else that name. */
function valueFor(folder: Asset, group: string, tags: readonly string[]): string {
  const meaning = tagMeaning(folder.name);
  const start = group === "" ? "" : `${group}:`;
  const known = tags.map(normalized).find((tag) => (start === "" ? !tag.includes(":") : tag.startsWith(start)) && meaning !== "" && tagMeaning(tag) === meaning);
  return known?.slice(start.length) ?? normalized(folder.name.normalize("NFC"));
}

/**
 * Works out what each folder's files get. A file in two of the folders belongs to the inner one. `values` holds typed
 * texts by folder ID.
 */
export function planFolderTags(folders: readonly Asset[], assets: readonly Asset[], typedGroup: string, values: ReadonlyMap<string, string>, tags: readonly string[]): { rows: FolderTag[]; changes: TagChangeRequest[] } {
  const group = groupName(typedGroup);
  const rows = folders.map((folder): FolderTag => {
    const value = values.get(folder.id) ?? valueFor(folder, group, tags);
    return { folder, value, tag: normalized(value) === "" ? null : group === "" ? normalized(value) : `${group}:${normalized(value)}`, files: [], have: 0 };
  });
  const byPath = new Map(rows.map((row) => [row.folder.relativePath, row]));
  const changes: TagChangeRequest[] = [];
  for (const asset of assets) {
    if (asset.kind !== "file" || !canEditTags(asset)) continue;
    let path = parentFolder(asset.relativePath);
    while (path !== "" && !byPath.has(path)) path = parentFolder(path);
    const row = byPath.get(path || ".");
    if (!row || row.tag === null) continue;
    const has = asset.tags.map(normalized);
    if (has.includes(row.tag) || (group !== "" && has.some((tag) => tag.startsWith(`${group}:`)))) { row.have += 1; continue; }
    row.files.push(asset);
    changes.push({ asset, addTags: [row.tag], removeTags: [] });
  }
  return { rows, changes };
}

/** Whether one of the folders is inside another; their rows then need their whole path. */
export const showsPaths = (folders: readonly Asset[]): boolean => new Set(folders.map(({ relativePath }) => parentFolder(relativePath))).size > 1 || folders.some((folder) => folders.some((other) => folder !== other && isInsideFolder(folder.relativePath, other.relativePath)));
