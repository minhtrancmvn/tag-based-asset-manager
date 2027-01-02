import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

interface KeptFile {
  load: string;
  save: string;
  /** The name of the save command's argument. */
  argument: string;
  /** Said when a save fails without a reason of its own. */
  failed: string;
}

/**
 * Something the user chose for each library, kept in a small file in the app's data folder. Changes are saved one after
 * the other, each from what the one before left, and the page shows only what is saved. When the file can't be read,
 * nothing is saved, so it keeps what it has.
 */
export function keptByLibrary<V>({ load, save, argument, failed }: KeptFile) {
  type All = Readonly<Record<string, V>>;
  let current: All = {};
  let unreadable: string | null = null;
  const listeners = new Set<() => void>();
  const reasonOf = (error: unknown) => typeof error === "string" ? error : error instanceof Error ? error.message : failed;
  const show = (next: All) => { current = next; for (const listener of listeners) listener(); };
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  let changing: Promise<unknown> = isTauri()
    ? Promise.resolve(invoke<All | null>(load)).then((saved) => show(saved ?? {})).catch((error: unknown) => { unreadable = reasonOf(error); })
    : Promise.resolve();

  /** Saves what `change` makes of it, and answers why that failed, or null. The same object back means no change. */
  function update(change: (now: All) => All): Promise<string | null> {
    const done = changing.then(async () => {
      if (unreadable !== null) return unreadable;
      const next = change(current);
      if (next === current) return null;
      try {
        if (isTauri()) await invoke(save, { [argument]: next });
        show(next);
        return null;
      } catch (error) {
        return reasonOf(error);
      }
    });
    changing = done;
    return done;
  }

  return {
    /** Changes what one library has; null removes it. */
    change: (libraryId: string, change: (now: V | undefined) => V | null | undefined) => update((now) => {
      const before = now[libraryId];
      const after = change(before);
      if (after === before) return now;
      const { [libraryId]: _, ...others } = now;
      return after === null || after === undefined ? others : { ...others, [libraryId]: after };
    }),
    /** Forgets all other libraries. */
    keepOnly: (libraryIds: readonly string[]) => update((now) => {
      const kept = Object.entries(now).filter(([id]) => libraryIds.includes(id));
      return kept.length < Object.keys(now).length ? Object.fromEntries(kept) : now;
    }),
    /** What one library has now, outside of React. */
    get: (libraryId: string): V | undefined => current[libraryId],
    /** Calls `listener` after each change, until the returned function is called. */
    subscribe,
    useLibrary: (libraryId: string | null): V | undefined => useSyncExternalStore(subscribe, () => libraryId === null ? undefined : current[libraryId]),
  };
}
