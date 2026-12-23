/** Status texts for automatic missing-entry cleanup (design "Texts" and "Status rules"). Pure text building. */
import type { ReconcileResult, ReconcileTally } from "./types";

export interface CleanupLine {
  text: string;
  /** Items (folders for a failure) behind the line, for counting lines that are not shown. */
  count: number;
}

/** What one run reported, with the time it is from. */
export interface CleanupMessage {
  at: number;
  lines: CleanupLine[];
}

export interface CleanupOutcome {
  failed: boolean;
  text: string;
}

export interface CleanupNotice {
  /** Time of the success, else of the failure, in epoch milliseconds. */
  at: number;
  /** One or two, failures first so they are never only counted. The first success starts with "At HH:MM: ". */
  outcomes: CleanupOutcome[];
  moreText: string | null;
}

const SHOWN = 2;

function nameOf(path: string, libraryName: string): string {
  return path === "." ? libraryName : path.slice(path.lastIndexOf("/") + 1);
}

function folderOf(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

function line(tally: ReconcileTally, text: (first: { path: string; to?: string }) => string): CleanupLine[] {
  return tally.count > 0 && tally.first ? [{ text: text(tally.first), count: tally.count }] : [];
}

export function cleanupSuccesses(run: ReconcileResult, libraryName: string): CleanupLine[] {
  const name = (path: string) => nameOf(path, libraryName);
  return [
    ...line(run.moved, ({ path, to = path }) => {
      // A path is shown instead of a name when the folder changed.
      const moved = folderOf(path) === folderOf(to) ? `${name(path)} to ${name(to)}` : `${path} to ${to}`;
      return run.moved.count === 1 ? `Moved tags from ${moved}.` : `Moved tags for ${run.moved.count} items, including ${moved}.`;
    }),
    ...line(run.removed, ({ path }) => run.removed.count === 1
      ? `Removed the entry for ${name(path)}.` : `Removed the entries for ${run.removed.count} items, including ${name(path)}.`),
    ...line(run.restored, ({ path }) => run.restored.count === 1
      ? `Restored tags for ${name(path)}.` : `Restored tags for ${run.restored.count} items, including ${name(path)}.`),
  ];
}

export function cleanupFailures(run: ReconcileResult, libraryName: string): CleanupLine[] {
  return [
    ...line(run.failedWrites, ({ path }) => `Couldn't update tags in ${nameOf(path, libraryName)}. Check that the folder can be written to.`),
    ...line(run.failedCopies, () => "Couldn't save a copy of the tags on this computer, so those tags were not changed."),
  ];
}

const clockTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function composeCleanupNotice(success: CleanupMessage | null, failure: CleanupMessage | null): CleanupNotice | null {
  const failed = (failure?.lines ?? []).map((item) => ({ ...item, failed: true }));
  const done = (success?.lines ?? []).map((item, index) => ({
    ...item, failed: false, text: index === 0 ? `At ${clockTime.format(success!.at)}: ${item.text}` : item.text,
  }));
  const all = [...failed, ...done];
  const at = success?.at ?? failure?.at;
  if (at === undefined || all.length === 0) return null;
  const more = all.slice(SHOWN).reduce((sum, item) => sum + item.count, 0);
  return {
    at,
    outcomes: all.slice(0, SHOWN).map((item) => ({ failed: item.failed, text: item.text })),
    moreText: more === 0 ? null : `${more} more ${more === 1 ? "change" : "changes"}.`,
  };
}

/** The tags entries of `names` (at least one) that Delete could not remove. */
export function tagsLeftText(names: readonly string[]): string {
  const [first, ...others] = names;
  return others.length === 0
    ? `The tags entry for ${first} couldn't be removed. If it still shows as Missing, use Remove missing entry.`
    : `The tags entries for ${first} and ${others.length} more couldn't be removed. If they still show as Missing, use Remove missing entry.`;
}
