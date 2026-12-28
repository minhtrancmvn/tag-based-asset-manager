import type { Asset } from "./types";

/** Whether `path` is somewhere below `folder` ("" is the library root). */
export function isInsideFolder(path: string, folder: string): boolean {
  return folder === "" ? path !== "" : path.startsWith(`${folder}/`);
}

export function parentFolder(relativePath: string): string {
  const separator = relativePath.lastIndexOf("/");
  return separator < 0 ? "" : relativePath.slice(0, separator);
}

/** Where `path` is after `moves`: an item at one of them, or anything inside it, goes along. */
export function followMoves(path: string, moves: readonly { from: string; to: string }[]): string {
  const move = moves.find(({ from }) => path === from || isInsideFolder(path, from));
  return move ? `${move.to}${path.slice(move.from.length)}` : path;
}

/** Those of `targets` that aren't directly in `folder` (`.` is the library folder) yet. */
export function notYetIn<T extends Pick<Asset, "relativePath">>(targets: readonly T[], folder: string): T[] {
  return targets.filter((target) => (parentFolder(target.relativePath) || ".") !== folder);
}

/** Whether `targets` can go to `folder`: at least one isn't there yet, and none is that folder or holds it. */
export function canMoveInto(targets: readonly Asset[], folder: string): boolean {
  return notYetIn(targets, folder).length > 0 && targets.every((target) => (
    target.relativePath !== folder
    && !(target.kind === "folder" && isInsideFolder(folder, target.relativePath))
  ));
}

/** The folders `targets` are in. */
export function parentFolders(targets: readonly Pick<Asset, "relativePath">[]): Set<string> {
  return new Set(targets.map((target) => parentFolder(target.relativePath)));
}

/** The deepest folder that holds everything in `targets`, "" for the library folder. */
export function commonFolder(targets: readonly Pick<Asset, "relativePath">[]): string {
  let common: string[] | null = null;
  for (const folder of parentFolders(targets)) {
    const parts = folder === "" ? [] : folder.split("/");
    const differs: number = common === null ? parts.length : common.findIndex((part, index) => part !== parts[index]);
    common = differs < 0 ? common : parts.slice(0, differs);
  }
  return (common ?? []).join("/");
}

/** Whether one of `targets` is a folder that holds another of them. */
export function holdsAnother(targets: readonly Asset[]): boolean {
  const folders = new Set(targets.filter((target) => target.kind === "folder").map((target) => target.relativePath));
  if (folders.size === 0 || targets.length < 2) return false;
  return [...parentFolders(targets)].some((parent) => {
    for (let path = parent; path !== ""; path = parentFolder(path)) if (folders.has(path)) return true;
    return false;
  });
}

/** Navigation uses the approved scan index, not filesystem paths supplied to native commands. */
export function folderIndex(assets: Asset[]): Map<string, Asset[]> {
  const folders = new Map<string, Asset[]>();
  for (const asset of assets) {
    if (asset.relativePath === ".") continue;
    if (asset.kind === "folder" && asset.status === "missing") continue;
    const parent = parentFolder(asset.relativePath);
    const siblings = folders.get(parent);
    if (siblings) siblings.push(asset);
    else folders.set(parent, [asset]);
  }
  return folders;
}

/** Everything below `folder` that can be shown, at any depth: the same rows as in `folderIndex`. */
export function itemsBelow(assets: readonly Asset[], folder: string): Asset[] {
  return assets.filter((asset) => asset.relativePath !== "." && isInsideFolder(asset.relativePath, folder) && !(asset.kind === "folder" && asset.status === "missing"));
}

export function folderBreadcrumbs(folder: string): { name: string; path: string }[] {
  if (!folder) return [];
  let path = "";
  return folder.split("/").map((name) => {
    path = path ? `${path}/${name}` : name;
    return { name, path };
  });
}
