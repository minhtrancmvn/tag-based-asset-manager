import { followMoves, parentFolder } from "./folderBrowse";
import { keptByLibrary } from "./keptByLibrary";
import { thumbnailKind } from "./thumbnails";
import type { Asset } from "./types";

/** Pictures in a folder card's collage. */
export const FOLDER_COLLAGE_SIZE = 4;
/** How far down pictures are looked for when a folder has none itself, and in how many folders at most on each level. */
const LEVELS_BELOW = 3;
const MAX_FOLDERS = 40;

/** Files that stand for the folder they are in, as paths (docs/design/folder-pictures.md). By library; mirrors native, pinned by fixtures/folder-pictures.json. */
const kept = keptByLibrary<string[]>({ load: "load_folder_pictures", save: "save_folder_pictures", argument: "pictures", failed: "The folder picture could not be saved" });

const NONE: readonly string[] = [];

/** A folder has one picture at most. Answers why it could not be saved, or null. */
export function setFolderPicture(libraryId: string, path: string, chosen: boolean): Promise<string | null> {
  return kept.change(libraryId, (now = []) => {
    if (now.includes(path) === chosen) return now;
    const others = now.filter((other) => chosen ? parentFolder(other) !== parentFolder(path) : other !== path);
    const next = chosen ? [...others, path].sort() : others;
    return next.length === 0 ? null : next;
  });
}

/** A picture follows its new name and its folder. One that was moved out of its folder no longer stands for it. */
export function followFolderPictures(libraryId: string, moves: readonly { from: string; to: string }[]): Promise<string | null> {
  return kept.change(libraryId, (now) => {
    if (!now) return now;
    const next = now.flatMap((path) => {
      const to = followMoves(path, moves);
      return parentFolder(to) === followMoves(parentFolder(path), moves) ? [to] : [];
    });
    if (next.length === now.length && next.every((path, index) => path === now[index])) return now;
    return next.length === 0 ? null : next.sort();
  });
}

/** Forgets libraries that were removed. */
export const keepFolderPicturesOf = kept.keepOnly;

export const useFolderPictures = (libraryId: string | null): readonly string[] => kept.useLibrary(libraryId) ?? NONE;

/** The chosen picture of each folder that has one. */
export function picturesByFolder(paths: readonly string[]): Map<string, string> {
  return new Map(paths.map((path) => [parentFolder(path), path]));
}

type Tree = ReadonlyMap<string, readonly Asset[]>;

function chosenPicture(folder: string, tree: Tree, chosen: ReadonlyMap<string, string>): Asset | null {
  const path = chosen.get(folder);
  const file = path === undefined ? undefined : tree.get(folder)?.find((child) => child.relativePath === path);
  return file && thumbnailKind(file) !== null ? file : null;
}

function byName(a: Asset, b: Asset): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true });
}

function pictured(folder: string, tree: Tree): Asset[] {
  // Many ZIP files have nothing to show, which would leave an empty place.
  const candidates = (tree.get(folder) ?? []).filter((child) => ![null, "zip"].includes(thumbnailKind(child)));
  // Not every print file or drawing has a picture; they come last.
  const late = (child: Asset) => Number(["print", "design"].includes(thumbnailKind(child) ?? ""));
  return candidates.sort((a, b) => late(a) - late(b) || byName(a, b));
}

/**
 * What a folder's card shows: the picture chosen for it, or the first few files with a picture. Downloaded models often
 * keep everything in subfolders such as `files` and `images`; then it is taken from there, from each in turn.
 */
export function picturesOfFolder(folder: Asset, tree: Tree | undefined, chosen: ReadonlyMap<string, string>): Asset[] {
  if (folder.kind !== "folder" || !tree) return [];
  let level = [folder.relativePath];
  for (let depth = 0; depth <= LEVELS_BELOW && level.length > 0; ++depth) {
    for (const path of level) {
      const file = chosenPicture(path, tree, chosen);
      if (file) return [file];
    }
    const groups = level.map((path) => pictured(path, tree));
    const found: Asset[] = [];
    for (let turn = 0; found.length < FOLDER_COLLAGE_SIZE && groups.some((group) => turn < group.length); ++turn) {
      found.push(...groups.flatMap((group) => group[turn] ?? []));
    }
    if (found.length > 0) return found.slice(0, FOLDER_COLLAGE_SIZE);
    level = level.flatMap((path) => (tree.get(path) ?? []).filter((child) => child.kind === "folder" && child.relativePath !== path).sort(byName).map((child) => child.relativePath)).slice(0, MAX_FOLDERS);
  }
  return [];
}
