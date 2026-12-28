import { useCallback, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { RotateCcw } from "lucide-react";
import type { Asset } from "../types";
import { filmKey, filmOf, forgetPlace, knownPlace, loadPlace, subscribePlaces } from "../watchPlace";

export interface ForgetPlaceItemProps {
  libraryId: string | null;
  /** What the row menu acts on. */
  assets: readonly Asset[];
  /** The entry can appear after the menu opened, which then has another height. */
  onResize: () => void;
  onDone: () => void;
}

/** The row menu's "Forget where it stopped", there only when at least one of the films has a place. */
export function ForgetPlaceItem({ libraryId, assets, onResize, onDone }: ForgetPlaceItemProps) {
  const films = useMemo(() => [...new Map(assets.flatMap((asset) => {
    const film = filmOf(libraryId, asset);
    return film ? [[filmKey(film), film] as const] : [];
  })).values()], [libraryId, assets]);
  useEffect(() => { for (const film of films) void loadPlace(film); }, [films]);
  const countStopped = useCallback(() => films.filter((film) => knownPlace(film)).length, [films]);
  const stopped = useSyncExternalStore(subscribePlaces, countStopped);
  const shown = stopped > 0;
  useLayoutEffect(() => { onResize(); }, [shown]);
  if (!shown) return null;
  return (
    <button role="menuitem" type="button" onClick={() => { for (const film of films) if (knownPlace(film)) forgetPlace(film); onDone(); }}>
      <RotateCcw size={14} /> {assets.length > 1 ? `Forget where ${stopped} film${stopped === 1 ? "" : "s"} stopped` : "Forget where it stopped"}
    </button>
  );
}
