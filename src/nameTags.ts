import { canEditTags } from "./catalog";
import { plural } from "./plural";
import { replacedTags } from "./singleGroups";
import type { TagChangeRequest } from "./tagUndo";
import type { Asset } from "./types";

/** Tags of the library that stand in the names of items (docs/design/tags-from-names.md). */

/** One item whose name, or a folder it is in, holds the tag. `start` and `end` say where in `text`. */
export interface NameMatch {
  asset: Asset;
  text: string;
  /** `text` is the name of a folder. */
  inFolder: boolean;
  start: number;
  end: number;
  /** Why it isn't ticked at the start, or null. */
  doubt: string | null;
}

export interface FoundTag {
  tag: string;
  matches: NameMatch[];
}

export interface NameTags {
  found: FoundTag[];
  /** How many items can't be changed. */
  blocked: number;
}

interface Place { start: number; end: number; key: string; text: string; inFolder: boolean }

interface Word { text: string; start: number; end: number }

/**
 * Words of one case, `Word`, other scripts, or digits; so `DragonPLA2` has three. A plus sign at the end belongs to the
 * word, because `pla+` is not `pla`.
 */
const WORD = /(?:\p{Lu}+(?![\p{Ll}\p{M}])|\p{Lu}?[\p{Ll}\p{Lo}\p{Lm}\p{M}]+|\p{N}+)(?:\++(?![\p{L}\p{N}]))?/gu;

const wordsOf = (text: string): Word[] => [...text.matchAll(WORD)].map((match) => ({ text: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length }));

/** The name as it is searched and shown, so that places in it are right in either Unicode form. */
export const shownName = (asset: Asset) => asset.name.normalize("NFC");

/** The name without the extension of a file, or every model would match a tag `stl`. */
function searchedPart(asset: Asset): string {
  const name = shownName(asset);
  const dot = asset.kind === "file" ? name.lastIndexOf(".") : -1;
  return dot > 0 ? name.slice(0, dot) : name;
}

const normalized = (tag: string) => tag.trim().toLowerCase();
/** What is before the colon; null for a plain tag, which has no group to contradict. */
const groupOf = (tag: string) => tag.includes(":") ? tag.slice(0, tag.indexOf(":")) : null;
/** The words behind the colon without anything between them, so `desk clamp` is also `desk-clamp` and `DeskClamp`. */
const keyOf = (tag: string) => wordsOf(tag.slice(tag.indexOf(":") + 1).normalize("NFC")).map((word) => word.text).join("");

/** The same for two tags, or a tag and a word, that mean one thing: `material:pla` and `PLA`. */
export const tagMeaning = keyOf;

/** The names of the folders an item is in, the nearest first. */
const foldersOf = (asset: Asset) => asset.relativePath.split("/").slice(0, -1).reverse().map((name) => name.normalize("NFC"));

/**
 * Finds the tags of `available` in the names of `assets`, without those that an item already has. Most items first. With
 * `inFolders` also in the names of the folders they are in; what is nearer to the item wins within a tag group.
 */
export function findNameTags(assets: readonly Asset[], available: readonly string[], singles: readonly string[] = [], inFolders = false): NameTags {
  const tagsByKey = new Map<string, string[]>();
  let longest = 0;
  for (const tag of new Set(available.map(normalized))) {
    const key = keyOf(tag);
    if (key === "") continue;
    tagsByKey.set(key, [...(tagsByKey.get(key) ?? []), tag]);
    longest = Math.max(longest, key.length);
  }
  const byTag = new Map<string, NameMatch[]>();
  const editable = assets.filter(canEditTags);
  for (const asset of editable) {
    const places = new Map<string, Place>();
    const look = (searched: string, text: string, inFolder: boolean) => {
      const nearer = new Set([...places.keys()].map(groupOf));
      nearer.delete(null);
      const words = wordsOf(searched);
      words.forEach((first, index) => {
        let key = "";
        for (const word of words.slice(index)) {
          key += word.text;
          if (key.length > longest) break;
          for (const tag of tagsByKey.get(key) ?? []) if (!places.has(tag) && !nearer.has(groupOf(tag))) places.set(tag, { start: first.start, end: word.end, key, text, inFolder });
        }
      });
    };
    look(searchedPart(asset), shownName(asset), false);
    if (inFolders) for (const folder of foldersOf(asset)) look(folder, folder, true);
    if (places.size === 0) continue;
    const has = asset.tags.map(normalized);
    const all = [...places];
    for (const [tag, place] of all) {
      if (has.includes(tag)) continue;
      const group = groupOf(tag);
      const siblings = group === null ? [] : all.filter(([other]) => other !== tag && groupOf(other) === group);
      // `desk` is only a part of `desk clamp`, so the longer one is what the name says.
      if (siblings.some(([, other]) => other.start <= place.start && other.end >= place.end && other.key.length > place.key.length)) continue;
      const rivals = siblings.filter(([, other]) => !(place.start <= other.start && place.end >= other.end && place.key.length > other.key.length));
      const had = group === null ? undefined : has.find((other) => groupOf(other) === group);
      const same = tagsByKey.get(place.key)!.find((other) => other !== tag);
      const replaced = replacedTags(singles, [asset], [tag]);
      const doubt = replaced.length > 0 ? `would replace ${replaced.join(", ")}`
        : had ? `has ${had}`
        : rivals[0] ? `${place.inFolder ? "folder" : "name"} also has ${rivals[0][0]}`
        : same ? `could also be ${same}`
        : /^\p{N}+$/u.test(place.key) ? "only a number"
        : [...place.key].length === 1 ? "only one letter" : null;
      const match = { asset, text: place.text, inFolder: place.inFolder, start: place.start, end: place.end, doubt };
      const matches = byTag.get(tag);
      if (matches) matches.push(match); else byTag.set(tag, [match]);
    }
  }
  const found = [...byTag].map(([tag, matches]) => ({ tag, matches })).sort((a, b) => b.matches.length - a.matches.length || a.tag.localeCompare(b.tag));
  return { found, blocked: assets.length - editable.length };
}

/** What the user ticked or unticked, by `choiceKey`. Everything else is as `doubt` says. */
export type NameTagChoices = ReadonlyMap<string, boolean>;
export const choiceKey = (tag: string, asset: Asset) => `${tag}\n${asset.id}`;
export const isChosen = (choices: NameTagChoices, tag: string, match: NameMatch) => choices.get(choiceKey(tag, match.asset)) ?? match.doubt === null;

/** Each item with all tags it gets. */
export function nameTagChanges(found: readonly FoundTag[], choices: NameTagChoices): TagChangeRequest[] {
  const byId = new Map<string, TagChangeRequest>();
  for (const { tag, matches } of found) for (const match of matches) {
    if (!isChosen(choices, tag, match)) continue;
    const change = byId.get(match.asset.id);
    if (change) change.addTags.push(tag);
    else byId.set(match.asset.id, { asset: match.asset, addTags: [tag], removeTags: [] });
  }
  return [...byId.values()];
}

/** Why some items of a tag aren't ticked at the start: the reason when all have the same, else how many. */
export function doubtSummary(matches: readonly NameMatch[]): string | null {
  const unclear = matches.filter((match) => match.doubt !== null);
  if (unclear.length === 0) return null;
  const same = unclear.length === matches.length && new Set(unclear.map((match) => match.doubt)).size === 1;
  return same ? unclear[0]!.doubt : `${unclear.length} unclear`;
}

/** Says how many items get tags and how many were left out. */
export function nameTagsSummary(changed: number, total: number, blocked: number): string {
  const rest = total - changed - blocked;
  return [
    changed > 0 ? `${plural(changed, "item gets", "items get")} tags.` : "No tag is ticked.",
    changed > 0 && rest > 0 && `${plural(rest, "item gets", "items get")} none.`,
    blocked > 0 && `${plural(blocked, "item")} can't be changed and ${blocked === 1 ? "is" : "are"} left out.`,
  ].filter(Boolean).join(" ");
}
