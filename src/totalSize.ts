import { formatSize } from "./catalog";
import { parentFolder } from "./folderBrowse";
import type { Asset } from "./types";

/** Size and number of the files among `targets` and in their folders, each counted once. Missing files don't count. */
export function totalSize(targets: readonly Asset[], assets: readonly Asset[]): { bytes: number; files: number } {
  const folders = new Set(targets.filter((target) => target.kind === "folder").map((target) => target.relativePath));
  const chosen = new Set(targets.map((target) => target.id));
  const inside = (path: string) => {
    for (let folder = parentFolder(path); folder !== ""; folder = parentFolder(folder)) if (folders.has(folder)) return true;
    return false;
  };
  let bytes = 0;
  let files = 0;
  for (const asset of folders.size > 0 ? assets : targets) {
    if (asset.kind !== "file" || asset.status === "missing" || !(chosen.has(asset.id) || inside(asset.relativePath))) continue;
    bytes += asset.sizeBytes ?? 0;
    files += 1;
  }
  return { bytes, files };
}

/** Such as "1.2 GB in 34 files". */
export function folderSizeText({ bytes, files }: { bytes: number; files: number }): string {
  return files === 0 ? "No files" : `${formatSize(bytes)} in ${files.toLocaleString()} ${files === 1 ? "file" : "files"}`;
}
