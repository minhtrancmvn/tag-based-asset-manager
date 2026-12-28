import { plural } from "./plural";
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
    const stays = assets.find((asset) => !chosen.has(asset.id));
    return stays && assets.some((asset) => chosen.has(asset.id)) ? [stays.id] : [];
  });
}

/** Says which tags and notes only the chosen copies have, or null. */
export function lostText(assets: readonly Asset[], chosen: ReadonlySet<string>): string | null {
  const goes = assets.filter((asset) => chosen.has(asset.id));
  const stays = assets.filter((asset) => !chosen.has(asset.id));
  const kept = new Set(stays.flatMap((asset) => asset.tags));
  const tags = [...new Set(goes.flatMap((asset) => asset.tags))].filter((tag) => !kept.has(tag));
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
