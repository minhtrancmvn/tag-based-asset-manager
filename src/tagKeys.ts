import { keptByLibrary } from "./keptByLibrary";
import type { RenameMapping } from "./tagRename";

export const TAG_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/** The normalized tag that each number key adds or takes off (docs/design/tag-keys.md). */
export type TagKeys = Readonly<Record<string, string>>;

/** By library; mirrors native `TagKeys`, pinned by fixtures/tag-keys.json. */
const kept = keptByLibrary<TagKeys>({ load: "load_tag_keys", save: "save_tag_keys", argument: "keys", failed: "The number keys could not be saved" });

const NONE: TagKeys = {};

const normalized = (tag: string) => tag.trim().toLowerCase();

/** The key of a tag, or null. */
export const keyOfTag = (keys: TagKeys, tag: string): string | null => Object.keys(keys).find((key) => keys[key] === normalized(tag)) ?? null;

/** Gives a tag this key, or none. A tag has one key, and a key one tag. Answers why it could not be saved, or null. */
export function setTagKey(libraryId: string, tag: string, key: string | null): Promise<string | null> {
  return kept.change(libraryId, (now = NONE) => {
    if (keyOfTag(now, tag) === key) return now === NONE ? undefined : now;
    const next = Object.fromEntries(Object.entries(now).filter(([other, its]) => other !== key && its !== normalized(tag)));
    if (key !== null) next[key] = normalized(tag);
    return Object.keys(next).length === 0 ? null : next;
  });
}

/** The keys go on with a renamed tag or group. */
export function followKeyRename(libraryId: string, { mode, source, destination }: RenameMapping): Promise<string | null> {
  const from = normalized(source);
  const to = normalized(destination);
  const renamed = (tag: string) => mode === "exact" ? (tag === from ? to : tag) : tag.startsWith(`${from}:`) ? `${to}${tag.slice(from.length)}` : tag;
  return kept.change(libraryId, (now) => {
    if (!now || Object.values(now).every((tag) => renamed(tag) === tag)) return now;
    const next: Record<string, string> = {};
    // Two tags may have become one.
    for (const key of Object.keys(now).sort()) if (!Object.values(next).includes(renamed(now[key]!))) next[key] = renamed(now[key]!);
    return next;
  });
}

/** Whether the key takes the tag off: only when every one of these items has it. */
export const keyTakesOff = (items: readonly { tags: readonly string[] }[], tag: string): boolean => items.every((item) => item.tags.some((own) => normalized(own) === tag));

/** Forgets libraries that were removed. */
export const keepTagKeysOf = kept.keepOnly;

export const useTagKeys = (libraryId: string | null): TagKeys => kept.useLibrary(libraryId) ?? NONE;
