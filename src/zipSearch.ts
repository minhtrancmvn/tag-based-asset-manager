import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { insideOfPaths, type Inside } from "./catalog";
import type { Asset } from "./types";

/** What `zip_names` says about one ZIP file (src-tauri/src/asset_operations.rs). */
export interface ZipNames {
  assetId: string;
  /** The files in it with `/` between folders, or null when it was not read. */
  paths: string[] | null;
  /** Not read, because that would download it. */
  onlyInCloud: boolean;
}

/** As many as native takes at once, and so the longest way to a stop. */
export const ZIPS_AT_ONCE = 20;
/** Characters of paths kept in memory for one library. */
export const MAX_KEPT = 64_000_000;

interface Looked { stamp: string; inside: Inside | null; onlyInCloud: boolean }

const stampOf = (asset: Asset): string => `${asset.sizeBytes ?? ""}|${asset.modifiedAt ?? ""}`;

export interface ZipSearch {
  /** What is in each ZIP file that was looked into and hasn't changed since, by row ID. */
  insideOf: ReadonlyMap<string, Inside>;
  /** Null for a ZIP file nobody looked into. */
  stateOf: (asset: Asset) => "read" | "cloud" | "unreadable" | null;
  progress: { done: number; total: number } | null;
  /** No room is left for more. */
  full: boolean;
  look: (zips: readonly Asset[]) => void;
  stop: () => void;
}

/**
 * Lists of files in the library's ZIP files, read only when asked and kept until the library changes.
 * Design: docs/design/search-in-zips.md. `live` is false while native doesn't know the rows on screen.
 */
export function useZipSearch(
  libraryId: string | null,
  assetsById: ReadonlyMap<string, Asset>,
  live: boolean,
  read: (libraryId: string, assetIds: string[]) => Promise<ZipNames[]>,
): ZipSearch {
  const [looked, setLooked] = useState<ReadonlyMap<string, Looked>>(new Map());
  const [progress, setProgress] = useState<ZipSearch["progress"]>(null);
  const [full, setFull] = useState(false);
  /** The run under way; another value ends it. */
  const run = useRef<object | null>(null);

  const stop = useCallback(() => { run.current = null; setProgress(null); }, []);
  useEffect(() => { stop(); setLooked(new Map()); setFull(false); }, [libraryId, stop]);
  useEffect(() => { if (!live) stop(); }, [live, stop]);
  useEffect(() => () => { run.current = null; }, []);

  const look = useCallback((zips: readonly Asset[]) => {
    if (!libraryId || !live || run.current || zips.length === 0) return;
    const own = {};
    run.current = own;
    setProgress({ done: 0, total: zips.length });
    let kept = 0;
    for (const item of looked.values()) kept += item.inside?.text.length ?? 0;
    void (async () => {
      for (let start = 0; start < zips.length && kept < MAX_KEPT; start += ZIPS_AT_ONCE) {
        const some = zips.slice(start, start + ZIPS_AT_ONCE);
        let answers: ZipNames[];
        try {
          answers = await read(libraryId, some.map((zip) => zip.id));
        } catch {
          // All of them count as unreadable, and can be tried again.
          answers = [];
        }
        if (run.current !== own) return;
        const byId = new Map(answers.map((answer) => [answer.assetId, answer]));
        const found = some.map((zip): [string, Looked] => {
          const answer = byId.get(zip.id);
          const inside = answer?.paths ? insideOfPaths(answer.paths) : null;
          kept += inside?.text.length ?? 0;
          return [zip.id, { stamp: stampOf(zip), inside, onlyInCloud: answer?.onlyInCloud ?? false }];
        });
        setLooked((before) => new Map([...before, ...found]));
        setProgress({ done: start + some.length, total: zips.length });
      }
      run.current = null;
      setProgress(null);
      setFull(kept >= MAX_KEPT);
    })();
  }, [libraryId, live, looked, read]);

  const insideOf = useMemo(() => {
    const result = new Map<string, Inside>();
    for (const [id, item] of looked) {
      const asset = assetsById.get(id);
      if (item.inside && asset && stampOf(asset) === item.stamp) result.set(id, item.inside);
    }
    return result;
  }, [looked, assetsById]);

  const stateOf = useCallback((asset: Asset) => {
    const item = looked.get(asset.id);
    if (!item || item.stamp !== stampOf(asset)) return null;
    return item.inside ? "read" as const : item.onlyInCloud ? "cloud" as const : "unreadable" as const;
  }, [looked]);

  return { insideOf, stateOf, progress, full, look, stop };
}
