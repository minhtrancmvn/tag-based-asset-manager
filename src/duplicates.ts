import { isInsideFolder, parentFolder } from "./folderBrowse";
import { plural } from "./plural";
import type { TagChangeRequest } from "./tagUndo";
import type { Asset, DuplicateGroup, Duplicates } from "./types";

/** Files with the same contents, as the rows on screen. */
export interface Copies {
  sizeBytes: number;
  assets: Asset[];
}

/** The groups as rows. A copy that is gone from the list is left out, and so is a group with one copy left. */
export function copiesOf(groups: readonly DuplicateGroup[], assetsById: ReadonlyMap<string, Asset>): Copies[] {
  return groups.flatMap(({ sizeBytes, assetIds }) => {
    const assets = assetIds.flatMap((id) => assetsById.get(id) ?? []);
    return assets.length > 1 ? [{ sizeBytes, assets }] : [];
  });
}

/** Folders that hold the same: as many files under the same names, each a copy of the other. */
export interface FolderCopies {
  folders: Asset[];
  files: number;
  sizeBytes: number;
}

/**
 * Folders with the same contents, worked out from the groups without reading anything, the largest first. Folders inside
 * others that are the same as a whole are left out. A file that was not compared makes its folders count as different.
 */
export function folderCopies(groups: readonly DuplicateGroup[], assetsById: ReadonlyMap<string, Asset>): FolderCopies[] {
  // Only folders around a copied file can be copies.
  const groupOf = new Map<string, number>();
  const wanted = new Set<string>();
  groups.forEach(({ assetIds }, index) => assetIds.forEach((id) => {
    groupOf.set(id, index);
    for (let path = parentFolder(assetsById.get(id)?.relativePath ?? ""); path !== "" && !wanted.has(path); path = parentFolder(path)) wanted.add(path);
  }));
  const parents = new Set<string>();
  const inside = new Map<string, Asset[]>();
  for (const asset of assetsById.values()) {
    const parent = parentFolder(asset.relativePath);
    parents.add(parent);
    if (!wanted.has(parent)) continue;
    const known = inside.get(parent);
    if (known) known.push(asset); else inside.set(parent, [asset]);
  }

  interface Contents { sameAs: number; files: number; sizeBytes: number }
  const numbers = new Map<string, number>();
  /** By folder path; null for one that can't be a copy. */
  const known = new Map<string, Contents | null>();
  const look = (path: string): Contents | null => {
    const parts: string[] = [];
    let [files, sizeBytes] = [0, 0];
    for (const item of inside.get(path) ?? []) {
      if (item.kind === "folder" && item.status !== "missing") {
        // One without a copied file in it can still be an empty folder, which is like any other empty folder.
        const below = contentsOf(item.relativePath);
        if (!below) return null;
        parts.push(JSON.stringify([item.name, "folder", below.sameAs]));
        files += below.files;
        sizeBytes += below.sizeBytes;
      } else {
        const group = groupOf.get(item.id);
        if (item.status === "missing" || (group === undefined && item.sizeBytes !== 0)) return null;
        parts.push(JSON.stringify([item.name, "file", group ?? "empty"]));
        files += 1;
        sizeBytes += item.sizeBytes ?? 0;
      }
    }
    const text = parts.sort().join("\n");
    if (!numbers.has(text)) numbers.set(text, numbers.size);
    return { sameAs: numbers.get(text)!, files, sizeBytes };
  };
  const contentsOf = (path: string): Contents | null => {
    if (!known.has(path)) known.set(path, wanted.has(path) || !parents.has(path) ? look(path) : null);
    return known.get(path)!;
  };

  const same = new Map<number, string[]>();
  for (const path of wanted) {
    const contents = contentsOf(path);
    if (contents) same.set(contents.sameAs, [...same.get(contents.sameAs) ?? [], path]);
  }
  return [...same.values()].flatMap((paths) => {
    if (paths.length < 2) return [];
    const around = new Set(paths.map(parentFolder));
    const [first] = around;
    const number = first ? known.get(first)?.sameAs : undefined;
    if (number !== undefined && around.size === paths.length && [...around].every((path) => path !== "" && known.get(path)?.sameAs === number)) return [];
    const folders = paths.flatMap((path) => assetsById.get(`path:${path}`) ?? []).sort((a, b) => a.relativePath < b.relativePath ? -1 : 1);
    const { files, sizeBytes } = known.get(paths[0]!)!;
    return folders.length > 1 ? [{ folders, files, sizeBytes }] : [];
  }).sort((a, b) => b.sizeBytes * (b.folders.length - 1) - a.sizeBytes * (a.folders.length - 1));
}

/** The choice that leaves only the files of `keep`, among folders with the same contents. */
export function chooseOtherFolders(chosen: ReadonlySet<string>, copies: readonly Copies[], { folders }: FolderCopies, keep: Asset): Set<string> {
  const next = new Set(chosen);
  const others = folders.filter((folder) => folder !== keep);
  for (const { assets } of copies) {
    if (!assets.some((asset) => isInsideFolder(asset.relativePath, keep.relativePath))) continue;
    for (const asset of assets) {
      if (isInsideFolder(asset.relativePath, keep.relativePath)) next.delete(asset.id);
      else if (others.some((folder) => isInsideFolder(asset.relativePath, folder.relativePath))) next.add(asset.id);
    }
  }
  return next;
}

const hasMetadata = (asset: Asset) => asset.tags.length > 0 || Boolean(asset.notes?.trim());

/** The copy that stays when all but one are chosen: with tags or notes, then the oldest, then the shortest path. */
export function copyToKeep(assets: readonly Asset[]): Asset {
  return [...assets].sort((a, b) =>
    Number(hasMetadata(b)) - Number(hasMetadata(a))
    || (a.modifiedAt ? Date.parse(a.modifiedAt) : Infinity) - (b.modifiedAt ? Date.parse(b.modifiedAt) : Infinity)
    || a.relativePath.length - b.relativePath.length
    || (a.relativePath < b.relativePath ? -1 : 1))[0]!;
}

/** What deleting all but one copy of every group would free. */
export function wastedBytes(copies: readonly Copies[]): number {
  return copies.reduce((sum, { sizeBytes, assets }) => sum + sizeBytes * (assets.length - 1), 0);
}

/** One copy of each group that stays, for the check right before the Delete. Groups without a chosen copy need none. */
export function stayingCopies(copies: readonly Copies[], chosen: ReadonlySet<string>): string[] {
  return copies.flatMap(({ assets }) => {
    const stays = assets.filter((asset) => !chosen.has(asset.id));
    return stays.length > 0 && stays.length < assets.length ? [copyToKeep(stays).id] : [];
  });
}

/** Tags that a staying copy gets before the others are deleted. */
export interface TagAddition {
  to: Asset;
  tags: string[];
}

/** The tags that only the chosen copies of a group have, and the staying copy that can take them; null when there are none. */
export function tagAddition(assets: readonly Asset[], chosen: ReadonlySet<string>): TagAddition | null {
  const stays = assets.filter((asset) => !chosen.has(asset.id));
  const kept = new Set(stays.flatMap((asset) => asset.tags));
  const tags = [...new Set(assets.flatMap((asset) => chosen.has(asset.id) ? asset.tags : []))].filter((tag) => !kept.has(tag));
  return stays.length > 0 && tags.length > 0 ? { to: copyToKeep(stays), tags } : null;
}

/** The tag edit for `additions` on the rows of now, without tags that are there already. */
export function additionChanges(additions: readonly TagAddition[], assetsById: ReadonlyMap<string, Asset>): TagChangeRequest[] {
  return additions.flatMap(({ to, tags }) => {
    const asset = assetsById.get(to.id);
    const addTags = asset ? tags.filter((tag) => !asset.tags.includes(tag)) : [];
    return asset && addTags.length > 0 ? [{ asset, addTags, removeTags: [] }] : [];
  });
}

/** What the Delete dialog says about them, or null. */
export function additionText(changes: readonly TagChangeRequest[]): string | null {
  if (changes.length === 0) return null;
  if (changes.length > 1) return `Tags are added to ${changes.length} copies that stay.`;
  const { asset, addTags } = changes[0]!;
  return `${addTags.length === 1 ? `${addTags[0]} is` : `${addTags.length} tags are`} added to ${asset.name}, which stays.`;
}

/** Says which tags and notes only the chosen copies have, or null. `tagsKept`: the staying copy gets the tags. */
export function lostText(assets: readonly Asset[], chosen: ReadonlySet<string>, tagsKept = false): string | null {
  const goes = assets.filter((asset) => chosen.has(asset.id));
  const stays = assets.filter((asset) => !chosen.has(asset.id));
  const tags = tagsKept ? [] : tagAddition(assets, chosen)?.tags ?? [];
  const notes = goes.some((asset) => asset.notes?.trim() && !stays.some((other) => other.notes === asset.notes));
  if (tags.length === 0 && !notes) return null;
  const parts = [...(tags.length > 0 ? [`Tags only on copies you delete: ${tags.join(", ")}.`] : []), ...(notes ? ["Notes only on copies you delete."] : [])];
  return parts.join(" ");
}

/** What the search could not compare, one sentence each. */
export function leftOutTexts({ groupsLeftOut, onlineOnly, changed, unreadable }: Duplicates): string[] {
  const were = (count: number) => count === 1 ? "was" : "were";
  return [
    ...(onlineOnly > 0 ? [`${plural(onlineOnly, "file")} only in the cloud ${were(onlineOnly)} not compared, because reading ${onlineOnly === 1 ? "it" : "them"} would download ${onlineOnly === 1 ? "it" : "them"}.`] : []),
    ...(changed > 0 ? [`${plural(changed, "file")} changed since the last scan and ${were(changed)} not compared.`] : []),
    ...(unreadable > 0 ? [`${plural(unreadable, "file")} could not be read.`] : []),
    ...(groupsLeftOut > 0 ? [`${plural(groupsLeftOut, "more group")} not shown. Search again after deleting some of these.`] : []),
  ];
}

/** What a search for the copies of one file says when it has none to show. */
export function noCopiesText(name: string, result: Duplicates): string {
  switch (result.chosenLeftOut) {
    case "onlineOnly": return `${name} is only in the cloud and was not compared, because reading it would download it.`;
    case "changed": return `${name} changed since the last scan and was not compared. Close this, rescan the library, and try again.`;
    case "unreadable": return `${name} could not be read, so it was not compared.`;
  }
  return leftOutTexts(result).length > 0 ? `No copies of ${name} found among the files that could be compared.` : `No copies of ${name} in this library.`;
}
