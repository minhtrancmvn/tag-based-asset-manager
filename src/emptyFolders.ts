import { parentFolder } from "./folderBrowse";
import type { Asset, ScanIssue } from "./types";

export interface EmptyFolder {
  folder: Asset;
  /** Folders inside it, which are empty too. */
  inside: number;
}

/**
 * Folders without a file at any depth, each only once: one inside another empty one goes along with it
 * (docs/design/empty-folders.md). Whatever the scan could not read or left out with a notice counts as content, and so
 * do Missing entries and folders whose tag file is damaged.
 */
export function emptyFolders(assets: readonly Asset[], issues: readonly Pick<ScanIssue, "path">[]): EmptyFolder[] {
  const used = new Set<string>();
  const use = (path: string) => {
    for (let folder = path; folder !== "" && folder !== "." && !used.has(folder); folder = parentFolder(folder)) used.add(folder);
  };
  for (const { path } of issues) use(path);
  for (const asset of assets) {
    if (asset.kind !== "folder") use(parentFolder(asset.relativePath));
    else if (asset.status === "missing" || asset.metadataState === "blocked") use(asset.relativePath);
  }
  const found = new Map<string, EmptyFolder>();
  const empty = assets.filter((asset) => asset.kind === "folder" && asset.relativePath !== "." && !used.has(asset.relativePath));
  const paths = new Set(empty.map((folder) => folder.relativePath));
  for (const folder of empty) if (!paths.has(parentFolder(folder.relativePath))) found.set(folder.relativePath, { folder, inside: 0 });
  for (const { relativePath } of empty) {
    let top = relativePath;
    while (!found.has(top)) top = parentFolder(top);
    if (top !== relativePath) ++found.get(top)!.inside;
  }
  return [...found.values()].sort((a, b) => a.folder.relativePath.localeCompare(b.folder.relativePath, undefined, { numeric: true }));
}
