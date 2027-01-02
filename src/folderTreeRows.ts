import { isInsideFolder, parentFolder } from "./folderBrowse";
import type { Asset } from "./types";

/** One line of the sidebar's folder tree. */
export interface FolderTreeRow {
  asset: Asset;
  path: string;
  /** 1 for the folders directly in the library. */
  level: number;
  hasFolders: boolean;
  open: boolean;
}

/** The folders directly in each folder, by name. */
export type FoldersIn = ReadonlyMap<string, readonly Asset[]>;

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function foldersIn(folders: Iterable<Asset>): FoldersIn {
  const inside = new Map<string, Asset[]>();
  for (const folder of folders) {
    if (folder.relativePath === ".") continue;
    const parent = parentFolder(folder.relativePath);
    const siblings = inside.get(parent);
    if (siblings) siblings.push(folder);
    else inside.set(parent, [folder]);
  }
  for (const siblings of inside.values()) siblings.sort((a, b) => names.compare(a.name, b.name));
  return inside;
}

/** The lines to show when `open` folders are unfolded. */
export function folderTreeRows(inside: FoldersIn, open: ReadonlySet<string>): FolderTreeRow[] {
  const rows: FolderTreeRow[] = [];
  const add = (parent: string, level: number) => {
    for (const asset of inside.get(parent) ?? []) {
      const path = asset.relativePath;
      const hasFolders = inside.has(path);
      const unfolded = hasFolders && open.has(path);
      rows.push({ asset, path, level, hasFolders, open: unfolded });
      if (unfolded) add(path, level + 1);
    }
  };
  add("", 1);
  return rows;
}

/** `open` with every folder on the way to `folder` unfolded, or `open` itself when they are already. */
export function unfoldTo(open: ReadonlySet<string>, folder: string): ReadonlySet<string> {
  const missing: string[] = [];
  for (let path = parentFolder(folder); path !== ""; path = parentFolder(path)) if (!open.has(path)) missing.push(path);
  return missing.length === 0 ? open : new Set([...open, ...missing]);
}

/** Where the focus goes for `key`, and what is folded or unfolded, as in any file manager's tree. */
export function treeKey(rows: readonly FolderTreeRow[], focused: string, key: string): { focus?: string; fold?: string } | null {
  const at = rows.findIndex((row) => row.path === focused);
  const row = rows[at];
  const to = (index: number) => rows[index] ? { focus: rows[index].path } : {};
  if (!row) return null;
  switch (key) {
    case "ArrowDown": return to(at + 1);
    case "ArrowUp": return to(at - 1);
    case "Home": return to(0);
    case "End": return to(rows.length - 1);
    case "ArrowRight": return row.open ? to(at + 1) : row.hasFolders ? { fold: row.path } : {};
    case "ArrowLeft": {
      if (row.open) return { fold: row.path };
      const parent = parentFolder(row.path);
      return parent === "" ? {} : { focus: parent };
    }
    default: return null;
  }
}

/** The line that can be reached with Tab: the focused one, else the nearest to the open folder, else the first. */
export function tabStop(rows: readonly FolderTreeRow[], focused: string | null, currentFolder: string): string | null {
  if (rows.some((row) => row.path === focused)) return focused;
  const nearest = rows.filter((row) => row.path === currentFolder || isInsideFolder(currentFolder, row.path)).pop();
  return nearest?.path ?? rows[0]?.path ?? null;
}
