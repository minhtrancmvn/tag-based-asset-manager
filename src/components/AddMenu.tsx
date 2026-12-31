import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ClipboardPaste, FilePlus2, FolderInput } from "lucide-react";
import type { ChosenKind } from "../types";

interface AddMenuProps {
  buttonRef: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  onChoose: (kind: ChosenKind) => void;
  onPaste: () => void;
}

const isMac = navigator.platform.toLowerCase().includes("mac");

/** Adds files or folders to the open folder. Two entries, because on Windows one window can't offer both. */
export function AddMenu({ buttonRef, disabled, onChoose, onPaste }: AddMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const shown = open && !disabled;

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => {
    if (!shown) return;
    listRef.current?.querySelector("button")?.focus({ preventScroll: true });
    const onOutside = (event: PointerEvent) => { if (!wrapRef.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", onOutside, true);
    return () => window.removeEventListener("pointerdown", onOutside, true);
  }, [shown]);

  function handleKeys(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Tab") { setOpen(false); return; }
    // Neither the list nor an app-wide shortcut may act on keys meant for the menu.
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); buttonRef.current?.focus({ preventScroll: true }); return; }
    const items = [...event.currentTarget.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index <= 0 ? items.length : index) - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  }

  function choose(kind: ChosenKind): void {
    setOpen(false);
    onChoose(kind);
  }

  return (
    <div className="add-menu-wrap" ref={wrapRef}>
      <button ref={buttonRef} className="quiet-button add-button" type="button" aria-label="Add…" title="Add files or folders to this folder" aria-haspopup="menu" aria-expanded={shown} disabled={disabled}
        onClick={() => setOpen(!open)} onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); } }}>
        <FilePlus2 size={16} aria-hidden="true" /> <span>Add…</span>
      </button>
      {shown && <div ref={listRef} className="asset-context-menu add-menu" role="menu" aria-label="Add to this folder" onKeyDown={handleKeys}>
        <button role="menuitem" type="button" onClick={() => choose("files")}><FilePlus2 size={14} /> Files…</button>
        <button role="menuitem" type="button" onClick={() => choose("folders")}><FolderInput size={14} /> Folders…</button>
        <button role="menuitem" type="button" aria-keyshortcuts={isMac ? "Meta+V" : "Control+V"} title="Add the files copied in another program" onClick={() => { setOpen(false); onPaste(); }}><ClipboardPaste size={14} /> Paste<span className="menu-keys" aria-hidden="true">{isMac ? "⌘V" : "Ctrl+V"}</span></button>
      </div>}
    </div>
  );
}
