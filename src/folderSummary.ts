import { canEditTags, isGroupQueryTag } from "./catalog";
import { FILE_TYPES, fileType } from "./fileTypes";
import { itemsBelow } from "./folderBrowse";
import type { Asset, FileType } from "./types";

/** What a folder holds at any depth (docs/design/folder-summary.md). */
export interface FolderSummary {
  files: number;
  folders: number;
  /** Items the Untagged view would list. */
  untagged: number;
  /** Most files first. */
  types: { type: FileType; label: string; count: number }[];
  /** Most items first. */
  tags: { tag: string; count: number }[];
}

export function summarizeFolder(assets: readonly Asset[], folder: string): FolderSummary {
  const types = new Map<FileType, number>();
  const tags = new Map<string, number>();
  let [files, folders, untagged] = [0, 0, 0];
  for (const asset of itemsBelow(assets, folder)) {
    if (asset.tags.length === 0 && asset.metadataState !== "blocked") ++untagged;
    for (const tag of new Set(asset.tags.map((own) => own.trim().toLowerCase()))) if (tag && !isGroupQueryTag(tag)) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    if (asset.kind === "folder") { ++folders; continue; }
    if (asset.status === "missing") continue;
    ++files;
    const type = fileType(asset);
    if (type) types.set(type, (types.get(type) ?? 0) + 1);
  }
  return {
    files, folders, untagged,
    types: [...types].map(([type, count]) => ({ type, label: FILE_TYPES[type].label, count })).sort((a, b) => b.count - a.count),
    tags: [...tags].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
  };
}

/** The files of these folders, at any depth, whose tags can be changed. Each once, also with a folder inside another. */
export function filesInside(assets: readonly Asset[], folders: readonly Asset[]): Asset[] {
  const found = new Map<string, Asset>();
  for (const folder of folders) for (const asset of itemsBelow(assets, folder.relativePath)) if (asset.kind === "file" && canEditTags(asset)) found.set(asset.id, asset);
  return [...found.values()];
}
