import { previewKind } from "./previewKinds";
import type { Asset } from "./types";

/** Why these can't be shown side by side, or null. */
export function compareBlock(assets: readonly Asset[]): string | null {
  if (assets.length !== 2) return "Select two files to compare them";
  if (assets.some((asset) => asset.kind !== "file" || asset.status === "missing")) return "Only files can be compared";
  return assets.some((asset) => previewKind(asset) === null) ? "One of them has no preview" : null;
}

const plain = (tag: string) => tag.trim().toLowerCase();

/** The normalized tags of `asset` that `other` lacks. */
export function tagsOnlyOn(asset: Asset, other: Asset): ReadonlySet<string> {
  const theirs = new Set(other.tags.map(plain));
  return new Set(asset.tags.map(plain).filter((tag) => !theirs.has(tag)));
}

/** "newer" or "older" than the other one, null when that can't be said. */
export function ageAgainst(asset: Asset, other: Asset): "newer" | "older" | null {
  const [own, theirs] = [Date.parse(asset.modifiedAt ?? ""), Date.parse(other.modifiedAt ?? "")];
  return own > theirs ? "newer" : own < theirs ? "older" : null;
}

/** "larger", "smaller" or "same size" in bytes, null when a size isn't known. */
export function sizeAgainst(asset: Asset, other: Asset): "larger" | "smaller" | "same size" | null {
  const [own, theirs] = [asset.sizeBytes, other.sizeBytes];
  if (own == null || theirs == null) return null;
  return own > theirs ? "larger" : own < theirs ? "smaller" : "same size";
}
