import { NAME_PROBLEM_TEXT, isSubtitleFile, nameProblem, renamedSubtitle, splitName, subtitleLabel, subtitlesOf, type VideoSubtitles } from "./assetName";
import { previewKind } from "./previewKinds";
import type { Asset } from "./types";

/** One item to rename. `newName` comes without a file's extension. `subtitles` are a video's, which get its new name in the same step. */
export interface RenameRequest {
  asset: Asset;
  newName: string;
  subtitles: Asset[];
}

/** How the new names are made (docs/design/batch-rename.md). */
export type RenameRule =
  | { kind: "replace"; find: string; replacement: string }
  | { kind: "add"; text: string; where: "before" | "after" }
  /** `new`: the text and a number. `current`: a number and the name the item has. */
  | { kind: "number"; text: string; name: "new" | "current"; start: number };

export interface RenameRow {
  asset: Asset;
  newName: string;
  changed: boolean;
  problem: string | null;
}

export interface RenamePlan {
  /** Items with a problem first, otherwise in the given order, and subtitles after their video. */
  rows: RenameRow[];
  changed: number;
  problems: number;
  renames: RenameRequest[];
}

const composed = (text: string) => text.normalize("NFC");
/** Two names a drive may treat as one have the same key, as with `sameName`. */
const nameKey = (name: string) => composed(name).toLowerCase();

function replaceText(stem: string, find: string, replacement: string): string {
  if (find === "") return stem;
  const pattern = new RegExp(composed(find).replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), "giu");
  const next = composed(stem).replace(pattern, () => replacement);
  // Without a match the name stays byte for byte as it is.
  return next === composed(stem) ? stem : next;
}

/** The new names without extensions, in the order of `items`. */
function newStems(rule: RenameRule, items: readonly Asset[]): string[] {
  const stems = items.map((asset) => splitName(asset).stem);
  if (rule.kind === "replace") return stems.map((stem) => replaceText(stem, rule.find, rule.replacement));
  if (rule.kind === "add") return stems.map((stem) => rule.where === "before" ? rule.text + stem : stem + rule.text);
  // Files that differ only in their extension belong together, so they share a number.
  const numbers = new Map<string, number>();
  const own = items.map((asset, index) => {
    const key = asset.kind === "folder" ? `folder:${asset.id}` : `file:${nameKey(stems[index]!)}`;
    if (!numbers.has(key)) numbers.set(key, rule.start + numbers.size);
    return numbers.get(key)!;
  });
  const digits = String(rule.start + Math.max(0, numbers.size - 1)).length;
  return own.map((value, index) => {
    const number = String(value).padStart(digits, "0");
    if (rule.name === "current") return `${number} ${stems[index]}`;
    return rule.text === "" ? number : `${rule.text}${/[ _-]$/.test(rule.text) ? "" : " "}${number}`;
  });
}

/** What each item will be called, and why it can't be. `siblings` are all items of the folder, `items` in the order of the list. */
export function planRename(rule: RenameRule, items: readonly Asset[], subtitles: readonly Asset[], siblings: readonly Asset[]): RenamePlan {
  const stems = newStems(rule, items);
  const videos = items.flatMap((asset, index) => previewKind(asset) === "video" ? [{ asset, stem: stems[index]! }] : []);
  const along = new Map<string, { asset: Asset; newName: string }[]>();
  const kept: Asset[] = [];
  for (const subtitle of subtitles) {
    const labels = videos.flatMap((video) => {
      const label = subtitleLabel(video.asset.name, subtitle.name);
      return label === null ? [] : [{ video, length: label.length }];
    });
    const closest = Math.min(...labels.map(({ length }) => length));
    const owners = labels.filter(({ length }) => length === closest).map(({ video }) => video);
    const owner = owners[0];
    // Two videos that share it and get different names: it can't follow both.
    if (!owner || owners.some(({ stem }) => stem !== owner.stem)) { kept.push(subtitle); continue; }
    const newName = splitName(owner.asset).stem === owner.stem ? subtitle.name : renamedSubtitle(owner.asset.name, subtitle.name, owner.stem) ?? subtitle.name;
    along.set(owner.asset.id, [...along.get(owner.asset.id) ?? [], { asset: subtitle, newName }]);
  }
  const named = items.flatMap((asset, index) => [
    { asset, newName: stems[index] === "" ? "" : stems[index]! + splitName(asset).extension },
    ...along.get(asset.id) ?? [],
  ]).concat(kept.map((asset) => ({ asset, newName: asset.name })));

  const changing = new Set(named.filter(({ asset, newName }) => newName !== asset.name).map(({ asset }) => asset.id));
  const taken = new Map<string, Asset[]>();
  for (const asset of siblings) taken.set(nameKey(asset.name), [...taken.get(nameKey(asset.name)) ?? [], asset]);
  const wanted = new Map<string, number>();
  for (const { asset, newName } of named) if (changing.has(asset.id)) wanted.set(nameKey(newName), (wanted.get(nameKey(newName)) ?? 0) + 1);
  const problemOf = (asset: Asset, newName: string): string | null => {
    const found = nameProblem(newName);
    if (found) return NAME_PROBLEM_TEXT[found];
    const other = taken.get(nameKey(newName))?.find((sibling) => sibling.id !== asset.id);
    if (other?.status === "missing") return "A missing item with this name still has tags here. Reconnect or remove it first.";
    if (other && changing.has(other.id)) return "This is still the name of another selected item. Use another text first.";
    if (other) return "Another item in this folder already has this name.";
    return wanted.get(nameKey(newName))! > 1 ? "Several items would get this name." : null;
  };
  const rows = named.map(({ asset, newName }) => {
    const changed = changing.has(asset.id);
    return { asset, newName, changed, problem: changed ? problemOf(asset, newName) : null };
  });
  const problems = rows.filter((row) => row.problem !== null);
  return {
    rows: problems.length > 0 ? [...problems, ...rows.filter((row) => row.problem === null)] : rows,
    changed: changing.size,
    problems: problems.length,
    renames: items.flatMap((asset, index) => changing.has(asset.id)
      ? [{ asset, newName: stems[index]!, subtitles: (along.get(asset.id) ?? []).filter((item) => changing.has(item.asset.id)).map((item) => item.asset) }]
      : []),
  };
}

/**
 * The subtitle files of the selected videos, also those that are selected themselves: they follow their video, so that
 * `film.mp4` and `film.en.srt` don't get two different numbers.
 */
export function batchSubtitles(targets: readonly Asset[], assets: readonly Asset[], block: (asset: Asset) => string | null): VideoSubtitles {
  const isSubtitle = (asset: Asset) => asset.kind === "file" && isSubtitleFile(asset.name);
  const found = subtitlesOf(targets.filter((asset) => !isSubtitle(asset)), assets, block);
  const chosen = new Set(targets.map((asset) => asset.name));
  // A selected file that can't follow a video is renamed like any other item.
  return { ...found, stay: found.stay.filter(({ name }) => !chosen.has(name)) };
}
