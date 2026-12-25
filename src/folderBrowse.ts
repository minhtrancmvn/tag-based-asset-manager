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

/** Whether all of `targets` can go to `folder` (`.` is the library folder): none is in it already, is it, or holds it. */
export function canMoveInto(targets: readonly Asset[], folder: string): boolean {
  return targets.length > 0 && targets.every((target) => (
    (parentFolder(target.relativePath) || ".") !== folder
    && target.relativePath !== folder
    && !(target.kind === "folder" && isInsideFolder(folder, target.relativePath))
  ));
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

export function folderBreadcrumbs(folder: string): { name: string; path: string }[] {
  if (!folder) return [];
  let path = "";
  return folder.split("/").map((name) => {
    path = path ? `${path}/${name}` : name;
    return { name, path };
  });
}
