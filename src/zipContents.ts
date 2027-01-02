import { compareText } from "./catalog";
import type { ModelMesh } from "./modelMesh";
import { previewKind } from "./previewKinds";
import type { PreviewResult } from "./types";

/** What is in a ZIP file, as `preview_zip` returns it (src-tauri/src/zip_contents.rs). */
export interface ZipEntry {
  /** With `/` between folders. */
  path: string;
  isFolder: boolean;
  /** Unpacked; 0 for a folder. */
  sizeBytes: number;
}

export interface ZipContents {
  entries: ZipEntry[];
  /** Something in it needs a password. */
  protected: boolean;
}

export interface ZipNode {
  name: string;
  path: string;
  /** Its own size, or that of everything in the folder. */
  sizeBytes: number;
  /** Files in the folder and below it; 1 for a file. */
  files: number;
  /** Null for a file. Folders come first. */
  children: ZipNode[] | null;
}

/** One file of a ZIP, read for the preview without unpacking it. */
export type ZipItem = { kind: "model"; mesh: ModelMesh } | { kind: "file"; preview: PreviewResult };

/** How a file in a ZIP can be shown, or null when it can't. */
export function zipItemKind(path: string): "model" | "image" | "text" | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const kind = name.includes(".") ? previewKind({ kind: "file", status: "ready", extension: null, name }) : null;
  return kind === "model" || kind === "image" || kind === "text" ? kind : null;
}

/** The entries as a tree. Folders that show only in the path of a file are added. */
export function zipTree(entries: readonly ZipEntry[]): ZipNode {
  const root: ZipNode = { name: "", path: "", sizeBytes: 0, files: 0, children: [] };
  const folders = new Map([["", root]]);
  const folderAt = (path: string): ZipNode => {
    const known = folders.get(path);
    if (known) return known;
    const cut = path.lastIndexOf("/");
    const folder: ZipNode = { name: path.slice(cut + 1), path, sizeBytes: 0, files: 0, children: [] };
    folders.set(path, folder);
    folderAt(cut < 0 ? "" : path.slice(0, cut)).children!.push(folder);
    return folder;
  };
  for (const { path, isFolder, sizeBytes } of entries) {
    if (isFolder) { folderAt(path); continue; }
    const cut = path.lastIndexOf("/");
    folderAt(cut < 0 ? "" : path.slice(0, cut)).children!.push({ name: path.slice(cut + 1), path, sizeBytes, files: 1, children: null });
  }
  const finish = (node: ZipNode): void => {
    for (const child of node.children!) {
      if (child.children) finish(child);
      node.sizeBytes += child.sizeBytes;
      node.files += child.files;
    }
    node.children!.sort((a, b) => Number(a.children === null) - Number(b.children === null) || compareText(a.name, b.name));
  };
  finish(root);
  return root;
}

/** Folders that are open at first: the only item of the ZIP, and the only one in it. */
export function openedAtFirst(root: ZipNode): string[] {
  const opened: string[] = [];
  for (let node = root; node.children?.length === 1 && node.children[0].children;) {
    node = node.children[0];
    opened.push(node.path);
  }
  return opened;
}
