import { compareText, foldText } from "./catalog";
import type { ModelMesh } from "./modelMesh";
import { PREVIEW_EXTENSIONS, previewKind } from "./previewKinds";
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
  if (kind === "design") return null;
  if (kind === "print") return (PREVIEW_EXTENSIONS.text as readonly string[]).includes(name.slice(name.lastIndexOf(".") + 1).toLowerCase()) ? "text" : null;
  return kind === "model" || kind === "image" || kind === "text" ? kind : null;
}

/** A name that says the picture is meant to be looked at first. */
const COVER = /cover|preview|thumb|render|main|front|hero/i;
/** Pictures of this kind are often only buttons or drawings. */
const MINOR_PICTURE = /\.(svg|ico|gif|bmp)$/i;
const STEP = /\.(step|stp)$/i;

/** The files of a ZIP that could stand for it on a card, the best first: pictures, then 3D models. */
export function zipCovers(paths: readonly string[]): string[] {
  const rank = (path: string): number | null => {
    const kind = zipItemKind(path);
    if (kind === "image") return MINOR_PICTURE.test(path) ? 2 : COVER.test(path.slice(path.lastIndexOf("/") + 1)) ? 0 : 1;
    // A STEP file takes long to read.
    return kind === "model" && !STEP.test(path) ? 3 : null;
  };
  return paths
    .flatMap((path) => { const own = rank(path); return own === null ? [] : [{ path, rank: own, depth: path.split("/").length }]; })
    .sort((a, b) => a.rank - b.rank || a.depth - b.depth || compareText(a.path, b.path))
    .map(({ path }) => path);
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

/** The paths that hold all of these words, as the search finds them, and every folder on the way to them. */
export function foundInZip(entries: readonly ZipEntry[], words: readonly string[]): { paths: ReadonlySet<string>; folders: ReadonlySet<string> } {
  const paths = new Set<string>();
  const folders = new Set<string>();
  if (words.length === 0) return { paths, folders };
  for (const { path } of entries) {
    const folded = foldText(path);
    if (!words.every((word) => folded.includes(word))) continue;
    // With a word in a folder's name, the folder is what was found, not each file in it.
    const parts = path.split("/");
    const last = Math.max(...words.map((word) => parts.findIndex((_, index) => foldText(parts.slice(0, index + 1).join("/")).includes(word))));
    paths.add(parts.slice(0, last + 1).join("/"));
    for (let end = last; end > 0; --end) folders.add(parts.slice(0, end).join("/"));
  }
  return { paths, folders };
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
