import { NAME_PROBLEM_TEXT, nameProblem, sameName, subtitlesOf } from "./assetName";
import { groupValues } from "./groupColumns";
import { moveNotice, type UndoNotice } from "./moveUndo";
import { plural } from "./plural";
import type { AppError, Asset, AssetMoveResult } from "./types";

/** One value of the tag group and what goes into its folder (docs/design/sort-into-folders.md). Two can name the same folder. */
export interface SortStep {
  value: string;
  name: string;
  /** The folder when it is there already, null when it will be made. */
  folder: Asset | null;
  items: Asset[];
  /** Subtitle files of the videos in `items`. */
  subtitles: Asset[];
  /** Why this folder can't be used as it is named. Nothing of it moves. */
  problem: string | null;
}

export interface SortPlan {
  steps: SortStep[];
  staying: { asset: Asset; reason: string }[];
}

/** How a finished or interrupted run ended. `error` is why it stopped early. */
export interface SortOutcome {
  result: AssetMoveResult;
  /** Names of the folders that were made. */
  made: string[];
  stopped: boolean;
}

/** The tag groups that say something about these items, the one most of them have first. Each is written `category:`. */
export function groupsToSortBy(targets: readonly Asset[]): { group: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const { tags } of targets) {
    const groups = new Set(tags.map((tag) => tag.trim().toLowerCase()).flatMap((tag) => { const end = tag.indexOf(":") + 1; return end > 1 && end < tag.length ? [tag.slice(0, end)] : []; }));
    for (const group of groups) counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return [...counts].map(([group, count]) => ({ group, count })).sort((a, b) => b.count - a.count || a.group.localeCompare(b.group));
}

/** A tag can hold what a name can't, such as a slash. */
export const folderNameFor = (value: string): string => value.replace(/[/\\:*?"<>|]|\p{Cc}/gu, "-").trim();

/**
 * Where each item goes. `targets` are all in one folder, `siblings` is everything in it, and `contentOf` gives what is in
 * a folder. `names` holds the folder names the user typed, by value.
 */
export function planSort(targets: readonly Asset[], group: string, names: ReadonlyMap<string, string>, siblings: readonly Asset[], contentOf: (folder: Asset) => readonly Asset[], subtitleStays: (asset: Asset) => string | null): SortPlan {
  const steps: SortStep[] = [];
  const staying: SortPlan["staying"] = [];
  for (const asset of targets) {
    const values = groupValues(asset, group);
    if (values.length !== 1) { staying.push({ asset, reason: values.length === 0 ? `no ${group} tag` : `several ${group} tags` }); continue; }
    const value = values[0]!;
    const name = names.get(value) ?? folderNameFor(value);
    let step = steps.find((other) => other.value === value);
    if (!step) {
      const there = siblings.find((item) => sameName(item.name, name));
      const problem = nameProblem(name);
      step = {
        value, name, folder: there?.kind === "folder" && there.status !== "missing" ? there : null, items: [], subtitles: [],
        problem: problem ? NAME_PROBLEM_TEXT[problem] : there && (there.kind !== "folder" || there.status === "missing") ? `${there.status === "missing" ? "A missing item" : "A file"} here has this name.` : null,
      };
      steps.push(step);
    }
    if (step.folder?.id === asset.id) staying.push({ asset, reason: "it is one of the folders" });
    else if (step.folder && contentOf(step.folder).some((item) => sameName(item.name, asset.name))) staying.push({ asset, reason: `“${step.name}” already has an item with this name` });
    else step.items.push(asset);
  }
  for (const step of steps) {
    const taken = step.folder ? contentOf(step.folder) : [];
    const chosen = new Set(targets.map((asset) => asset.id));
    step.subtitles = subtitlesOf(step.items, siblings, subtitleStays).along.filter((file) => !chosen.has(file.id) && !taken.some((item) => sameName(item.name, file.name)));
  }
  return { steps: steps.filter((step) => step.items.length > 0).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), staying };
}

export const folderCount = (steps: readonly SortStep[]): number => new Set(steps.map((step) => step.name.normalize("NFC").toLowerCase())).size;

export const NOTHING_MOVED: AssetMoveResult = { moved: [], notMoved: [], leftElsewhere: [], oldEntriesLeft: false, error: null };

/** Adds what one step did. */
export function joinResults(all: AssetMoveResult, step: AssetMoveResult): AssetMoveResult {
  return {
    moved: [...all.moved, ...step.moved], notMoved: [...all.notMoved, ...step.notMoved], leftElsewhere: [...all.leftElsewhere, ...step.leftElsewhere],
    oldEntriesLeft: all.oldEntriesLeft || step.oldEntriesLeft, error: all.error ?? step.error,
  };
}

/** A step that never ran: its items are where they were. */
export const notRun = (step: SortStep, error: AppError | null): AssetMoveResult => ({ ...NOTHING_MOVED, notMoved: [...step.items, ...step.subtitles].map((asset) => asset.id), error });

/** One line and one Undo for all folders together; all items came from the same one. */
export function sortNotice(steps: readonly SortStep[], { result, made }: SortOutcome, libraryName: string): UndoNotice | null {
  const notice = moveNotice("move", steps.flatMap((step) => step.items), steps.flatMap((step) => step.subtitles), result, libraryName);
  if (!notice) return null;
  const folders = new Set(result.moved.map(({ to }) => to.slice(0, to.lastIndexOf("/")))).size;
  const undo = notice.undo && made.length > 0 ? { ...notice.undo, doneText: `${notice.undo.doneText}. ${made.length === 1 ? "The new folder stays" : "The new folders stay"}, empty` } : notice.undo;
  return { text: `Moved ${plural(result.moved.length, "item")} into ${plural(folders, "folder")}`, undo };
}
