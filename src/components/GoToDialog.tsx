import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight, Search, Tag } from "lucide-react";
import { findPlaces, knownCommands, knownPlaces, startPlaces, type Command, type GoToPlace } from "../goTo";
import type { Asset, SavedSearch } from "../types";
import { AssetIcon } from "./AssetIcon";
import { useDialogKeys } from "./useDialogKeys";

interface GoToDialogProps {
  assets: readonly Asset[];
  tags: readonly string[];
  searches: readonly SavedSearch[];
  favorites: readonly string[];
  /** What the app can do now. */
  commands: readonly Command[];
  /** Keys of the places opened before, the latest first. */
  recent: readonly string[];
  onGo: (place: GoToPlace) => void;
  onClose: () => void;
}

/** Opens a folder, file, tag or saved search, or runs a command, by typing a part of its name. */
export function GoToDialog({ assets, tags, searches, favorites, commands, recent, onGo, onClose }: GoToDialogProps) {
  const listId = useId();
  const { dialogRef, onKeyDown } = useDialogKeys(false, onClose);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const inLibrary = useMemo(() => knownPlaces(assets, tags, searches), [assets, tags, searches]);
  const known = useMemo(() => [...inLibrary, ...knownCommands(commands)], [inLibrary, commands]);
  const typed = useDeferredValue(text);
  const places = useMemo(() => typed.trim() === "" ? startPlaces(known, favorites, recent) : findPlaces(known, typed), [known, favorites, recent, typed]);
  const index = Math.min(active, places.length - 1);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => { listRef.current?.querySelector("[aria-selected='true']")?.scrollIntoView?.({ block: "nearest" }); }, [index, places]);

  function handleKeys(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step !== 0) {
      event.preventDefault();
      if (places.length > 0) setActive((index + step + places.length) % places.length);
      return;
    }
    if (event.key !== "Enter" || event.repeat) return;
    event.preventDefault();
    // The list may be one key behind the text.
    const place = typed === text ? places[index] : findPlaces(known, text)[0];
    if (place) onGo(place);
  }

  return (
    <div className="dialog-backdrop go-to-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="go-to-dialog" role="dialog" aria-modal="true" aria-label="Go to" onKeyDown={onKeyDown}>
        <label className="go-to-field"><Search size={18} aria-hidden="true" /><input
          ref={inputRef} type="text" role="combobox" aria-label="Go to a folder, file, tag, saved search or command" aria-expanded={places.length > 0} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={places.length > 0 ? `${listId}-${index}` : undefined} placeholder="Go to a folder, file or tag, or type what you want to do" autoComplete="off" spellCheck={false}
          value={text} onChange={(event) => { setText(event.target.value); setActive(0); }} onKeyDown={handleKeys}
        /></label>
        <ul ref={listRef} id={listId} className="go-to-list" role="listbox" aria-label="Places">
          {places.map((place, position) => (
            <li key={place.key} id={`${listId}-${position}`} role="option" aria-selected={position === index} title={place.within ? `${place.within}${place.kind === "file" || place.kind === "folder" ? "/" : ": "}${place.name}` : place.name} onMouseDown={(event) => event.preventDefault()} onClick={() => onGo(place)}>
              {place.kind === "command" ? <ChevronRight size={16} aria-hidden="true" /> : place.kind === "tag" ? <Tag size={16} aria-hidden="true" /> : place.kind === "search" ? <Search size={16} aria-hidden="true" /> : <AssetIcon asset={place.asset} size={16} />}
              <span>{place.name}</span><small>{place.within || "Library"}</small>
            </li>
          ))}
        </ul>
        {places.length === 0 && <p className="go-to-empty" role="status">{text.trim() === "" ? "Type a part of the name. What you opened before, your favorite folders and saved searches show here first." : "Nothing in this library has that name."}</p>}
      </section>
    </div>
  );
}
