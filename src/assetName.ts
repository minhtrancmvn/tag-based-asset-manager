import type { Asset } from "./types";
import { parentFolder } from "./folderBrowse";
import { previewKind } from "./previewKinds";

/** Why a name can't be used. Pinned to fixtures/asset-names.json, which also pins `check_name` in asset_move.rs. */
export type NameProblem = "empty" | "character" | "leadingDot" | "trailingDotOrSpace" | "hidden" | "reserved" | "tooLong";

export const NAME_PROBLEM_TEXT: Record<NameProblem, string> = {
  empty: "Type a name.",
  character: "A name can't contain / \\ : * ? \" < > |",
  leadingDot: "A name can't start with a dot.",
  trailingDotOrSpace: "A name can't end with a dot or a space.",
  hidden: "The app never shows items with this name, so it can't be used.",
  reserved: "Windows reserves this name, so it can't be used.",
  tooLong: "This name is too long.",
};

const MAX_NAME_BYTES = 255;
const RESERVED = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])$/i;

/** The same rules on macOS and Windows, because a library can be used on both. `name` includes the extension. */
export function nameProblem(name: string): NameProblem | null {
  if (name === "") return "empty";
  if (/[/\\:*?"<>|]|\p{Cc}/u.test(name)) return "character";
  if (name.startsWith(".")) return "leadingDot";
  if (/[. ]$/.test(name)) return "trailingDotOrSpace";
  // The scan leaves these out, so the item would vanish from the app.
  if (/^(?:thumbs\.db|\$recycle\.bin)$/i.test(name)) return "hidden";
  if (RESERVED.test(name.split(".")[0]!.replace(/ +$/, ""))) return "reserved";
  if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) return "tooLong";
  return null;
}

/** The part of a name the user can change, and the extension with its dot. A folder has no extension. */
export function splitName(asset: Pick<Asset, "kind" | "name">): { stem: string; extension: string } {
  const dot = asset.name.lastIndexOf(".");
  if (asset.kind === "folder" || dot <= 0 || dot === asset.name.length - 1) return { stem: asset.name, extension: "" };
  return { stem: asset.name.slice(0, dot), extension: asset.name.slice(dot) };
}

/** Two names a drive may treat as one: compared without case and Unicode form. */
export function sameName(a: string, b: string): boolean {
  return a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
}

/** `name`, or `name 2`, `name 3` and so on when it is taken. */
export function freeName(name: string, taken: readonly Pick<Asset, "name">[]): string {
  const isFree = (candidate: string) => !taken.some((item) => sameName(item.name, candidate));
  let candidate = name;
  for (let number = 2; !isFree(candidate); number += 1) candidate = `${name} ${number}`;
  return candidate;
}

/**
 * Names of the subtitle files beside a video in `targets` that carry its name (`film.srt`, `film.en.srt`) and are not
 * targets themselves: the video no longer finds them once it is renamed or moved.
 */
export function subtitlesLeftBehind(targets: readonly Asset[], assets: readonly Asset[]): string[] {
  const chosen = new Set(targets.map((asset) => asset.id));
  const videos = targets.filter((asset) => previewKind(asset) === "video").map((asset) => ({ folder: parentFolder(asset.relativePath), stem: splitName(asset).stem.toLowerCase() }));
  if (videos.length === 0) return [];
  return assets.filter((asset) => {
    if (asset.kind !== "file" || asset.status === "missing" || chosen.has(asset.id) || !/\.(?:srt|vtt)$/i.test(asset.name)) return false;
    const stem = splitName(asset).stem.toLowerCase();
    const folder = parentFolder(asset.relativePath);
    return videos.some((video) => video.folder === folder && (stem === video.stem || stem.startsWith(`${video.stem}.`)));
  }).map((asset) => asset.name);
}
