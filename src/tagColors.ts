import { createContext, useContext } from "react";
import { keptByLibrary } from "./keptByLibrary";
import { mapTag, type RenameMapping } from "./tagRename";

/** Colors of tags, only for showing (docs/design/tag-colors.md). What each one looks like is in App.css. */
export const TAG_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "gray"] as const;
export type TagColor = typeof TAG_COLORS[number];

/** By normalized tag, or by group written `status:`. Mirrors native `TagColors`, pinned by fixtures/tag-colors.json. */
export type TagColors = Readonly<Record<string, string>>;

const kept = keptByLibrary<TagColors>({ load: "load_tag_colors", save: "save_tag_colors", argument: "colors", failed: "The tag colors could not be saved" });

const NONE: TagColors = {};

// A tag can be called `constructor`, so only own entries count.
const has = (colors: TagColors, key: string) => Object.prototype.hasOwnProperty.call(colors, key);

/** The color chosen for exactly this tag or group. A newer version may know more colors; those are ignored. */
export const chosenColor = (colors: TagColors, key: string): TagColor | null => has(colors, key) ? TAG_COLORS.find((color) => color === colors[key]) ?? null : null;

/** The color of a tag's group, or null for a plain tag. */
export function groupColor(colors: TagColors, tag: string): TagColor | null {
  const colon = tag.indexOf(":");
  return colon < 0 ? null : chosenColor(colors, tag.slice(0, colon + 1).trim().toLowerCase());
}

/** The color a tag is shown in: its own, or that of its group. */
export function colorOf(colors: TagColors, tag: string): TagColor | null {
  return chosenColor(colors, tag.trim().toLowerCase()) ?? groupColor(colors, tag);
}

/** Gives a tag or a group a color, or none. Answers why it could not be saved, or null. */
export function setTagColor(libraryId: string, key: string, color: TagColor | null): Promise<string | null> {
  return kept.change(libraryId, (now) => {
    if (now ? chosenColor(now, key) === color && (color !== null || !has(now, key)) : color === null) return now;
    const rest = Object.entries(now ?? NONE).filter(([other]) => other !== key);
    const next = color === null ? rest : [...rest, [key, color] as const];
    return next.length === 0 ? null : Object.fromEntries(next);
  });
}

export const isTagColor = (color: string): color is TagColor => TAG_COLORS.some((known) => known === color);

/** A color a tag or group gets, and the one it has until then; null is none. */
export interface TagColorChange { tag: string; before: string | null; after: string | null }

/** Changes several colors in one save. A tag that no longer has the color from before stays as it is and isn't counted. */
export async function replaceTagColors(libraryId: string, changes: readonly TagColorChange[]): Promise<{ done: number; error: string | null }> {
  let done = 0;
  const error = await kept.change(libraryId, (now) => {
    const next = new Map(Object.entries(now ?? NONE));
    for (const { tag, before, after } of changes) {
      if ((next.get(tag) ?? null) !== before) continue;
      if (after === null) next.delete(tag);
      else next.set(tag, after);
      done += 1;
    }
    if (done === 0) return now;
    return next.size === 0 ? null : Object.fromEntries(next);
  });
  return { done: error === null ? done : 0, error };
}

/** After a rename the new names have the old ones' colors, unless they have their own. The old ones keep theirs, for Undo. */
export function followTagRename(libraryId: string, mapping: RenameMapping): Promise<string | null> {
  return kept.change(libraryId, (now) => {
    if (!now) return now;
    const renamed = (key: string) => mapping.mode === "prefix" && key === `${mapping.source}:` ? `${mapping.destination}:` : key.endsWith(":") ? null : mapTag(key, mapping);
    const added = Object.entries(now).flatMap(([key, color]) => {
      const to = renamed(key);
      return to === null || has(now, to) ? [] : [[to, color] as const];
    });
    return added.length === 0 ? now : Object.fromEntries([...Object.entries(now), ...added]);
  });
}

/** Forgets libraries that were removed. */
export const keepTagColorsOf = kept.keepOnly;

/** The colors chosen in a library. */
export const useTagColors = (libraryId: string | null): TagColors => kept.useLibrary(libraryId) ?? NONE;

/** The open library's colors, for every place that shows a tag. */
export const TagColorsContext = createContext<TagColors>(NONE);

/** Gives the attribute that colors a tag; App.css does the rest. */
export function useTagColorAttribute(): (tag: string) => { "data-tag-color"?: TagColor } {
  const colors = useContext(TagColorsContext);
  return (tag) => {
    const color = colorOf(colors, tag);
    return color === null ? {} : { "data-tag-color": color };
  };
}
