import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { SortDirection, SortKey } from "./types";

/** How the catalog window is arranged. Mirrors native `LayoutPrefs`, pinned by fixtures/layout-prefs.json. */
export interface LayoutPrefs {
  layout: "list" | "cards";
  sortKey: SortKey;
  sortDirection: SortDirection;
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  visibleColumns: { path: boolean; modified: boolean; size: boolean; status: boolean };
  columnWidths: Record<string, number>;
  /** Search and filters also look in the folders below the open one. */
  searchBelow: boolean;
  /** The list shows a small picture of each file in place of its icon. */
  listPictures: boolean;
  /** How large cards are, as a place in `CARD_WIDTHS`. */
  cardSize: number;
  /** The sidebar shows the library's folders as a tree. */
  folderTree: boolean;
}

/** Wait after the last change, so dragging a column writes once. */
export const LAYOUT_SAVE_DELAY_MS = 300;

/** The same text for the same layout, whatever order its keys come in. */
function layoutKey(prefs: LayoutPrefs): string {
  const { visibleColumns: columns } = prefs;
  return JSON.stringify([
    prefs.layout, prefs.sortKey, prefs.sortDirection, prefs.sidebarOpen, prefs.inspectorOpen, prefs.searchBelow, prefs.listPictures, prefs.cardSize, prefs.folderTree,
    columns.path, columns.modified, columns.size, columns.status, Object.entries(prefs.columnWidths).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

/**
 * Restores the arrangement saved by the last start, once, then saves each change shortly after it happens. A change made
 * before the saved one arrives wins over it. Failures are silent: the window then only forgets its arrangement.
 */
export function useRememberedLayout(current: LayoutPrefs, apply: (saved: LayoutPrefs) => void): void {
  const key = layoutKey(current);
  const latest = useRef({ current, key, apply });
  latest.current = { current, key, apply };
  const savedKey = useRef(key);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    let mounted = true;
    const initialKey = savedKey.current;
    void invoke<LayoutPrefs | null>("load_layout").catch(() => null).then((saved) => {
      if (!mounted) return;
      if (saved && latest.current.key === initialKey) {
        savedKey.current = layoutKey(saved);
        latest.current.apply(saved);
      }
      setReady(true);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!ready || key === savedKey.current) return;
    const timer = window.setTimeout(() => {
      savedKey.current = key;
      void invoke("save_layout", { layout: latest.current.current }).catch(() => {});
    }, LAYOUT_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [ready, key]);
}
