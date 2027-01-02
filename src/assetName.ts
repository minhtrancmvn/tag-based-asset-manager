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

/** What the names of these items start with, up to a whole word, as the name of a folder for them; null when that says nothing. */
export function commonName(assets: readonly Pick<Asset, "kind" | "name">[]): string | null {
  const stems = assets.map((asset) => splitName(asset).stem.normalize("NFC"));
  const first = stems[0] ?? "";
  let end = first.length;
  for (const stem of stems) while (end > 0 && !sameName(stem.slice(0, end), first.slice(0, end))) --end;
  // "wing_left" and "wing_lower" share "wing", not "wing_l".
  const inWord = (stem: string) => /[\p{L}\p{N}\p{M}]/u.test(stem[end] ?? "");
  if (stems.some(inWord)) while (end > 0 && /[\p{L}\p{N}\p{M}]/u.test(first[end - 1]!)) --end;
  const name = first.slice(0, end).replace(/[\s_.\-(\[+,]+$/, "").trim();
  return name.length >= 3 && nameProblem(name) === null ? name : null;
}

/** What a folder name is checked against. Without a status the item is there. */
export type FolderContent = Pick<Asset, "name"> & Partial<Pick<Asset, "status">>;

/** Why a new folder can't have this name in a folder that holds `content`, or null. */
export function folderNameProblem(name: string, content: readonly FolderContent[]): string | null {
  const found = nameProblem(name);
  if (found) return NAME_PROBLEM_TEXT[found];
  const other = content.find((item) => sameName(item.name, name));
  if (!other) return null;
  return other.status === "missing"
    ? "The tags of a missing item with this name are still here. Reconnect or remove that entry first."
    : "An item in this folder already has this name.";
}

const SUBTITLE_FILE = /\.(?:srt|vtt|ass|ssa)$/i;

export function isSubtitleFile(name: string): boolean {
  return SUBTITLE_FILE.test(name);
}

/** A subtitle's label between the video's name and the extension (`en`), or null when the file isn't this video's. The rule of `label_for` in subtitles.rs, both pinned to fixtures/subtitle-names.json. */
export function subtitleLabel(video: string, file: string): string | null {
  const dot = file.lastIndexOf(".");
  if (!video.includes(".") || !isSubtitleFile(file)) return null;
  const expected = [...video.slice(0, video.lastIndexOf("."))];
  const letters = [...file.slice(0, dot)];
  if (letters.length < expected.length || expected.some((letter, index) => letter.toLowerCase() !== letters[index]!.toLowerCase())) return null;
  const rest = letters.slice(expected.length).join("");
  if (rest === "") return "";
  if (!rest.startsWith(".")) return null;
  const parts = rest.slice(1).split(".");
  return parts.length <= 2 && parts.every((part) => part !== "" && [...part].length <= 20) ? rest.slice(1) : null;
}

/** The subtitle's name once its video is called `newStem`, which comes without an extension. */
export function renamedSubtitle(video: string, file: string, newStem: string): string | null {
  const label = subtitleLabel(video, file);
  return label === null ? null : `${newStem}${label && `.${label}`}${file.slice(file.lastIndexOf("."))}`;
}

export interface VideoSubtitles {
  /** Whether several videos are renamed or moved. */
  several: boolean;
  /** Subtitle files that can go along with their video. */
  along: Asset[];
  /** Subtitle files that have to stay, and why. */
  stay: { name: string; reason: string }[];
}

/**
 * The subtitle files the player finds for the videos in `targets`, without the ones that are targets themselves.
 * `block` says why a file can't go along, or null.
 */
export function subtitlesOf(targets: readonly Asset[], assets: readonly Asset[], block: (asset: Asset) => string | null): VideoSubtitles {
  const chosen = new Set(targets.map((asset) => asset.id));
  const chosenVideos = targets.filter((asset) => previewKind(asset) === "video");
  const found: VideoSubtitles = { several: chosenVideos.length > 1, along: [], stay: [] };
  const videos = new Map<string, Asset[]>(chosenVideos.map((asset) => [parentFolder(asset.relativePath), []]));
  if (videos.size === 0) return found;
  const files = assets.filter((asset) => asset.kind === "file" && asset.status !== "missing" && videos.has(parentFolder(asset.relativePath)));
  for (const file of files) if (previewKind(file) === "video") videos.get(parentFolder(file.relativePath))!.push(file);
  for (const file of files) {
    if (chosen.has(file.id)) continue;
    const labels = videos.get(parentFolder(file.relativePath))!.flatMap((video) => {
      const label = subtitleLabel(video.name, file.name);
      return label === null ? [] : [{ video, length: label.length }];
    });
    // As in the player, `film.part2.srt` belongs to `film.part2.mp4` when that is there, not to `film.mp4`.
    const closest = Math.min(...labels.map(({ length }) => length));
    const owners = labels.filter(({ length }) => length === closest).map(({ video }) => video);
    if (!owners.some((video) => chosen.has(video.id))) continue;
    const reason = owners.every((video) => chosen.has(video.id)) ? block(file) : "another video uses it";
    if (reason === null) found.along.push(file);
    else found.stay.push({ name: file.name, reason });
  }
  return found;
}
