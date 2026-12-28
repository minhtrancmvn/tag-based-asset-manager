import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import type { AppError, Asset, ProgramChoice } from "../types";

/** The native part refuses more. */
export const MAX_OPEN_WITH = 50;
const HOVER_MS = 200;

/** The row menu leaves everything inside this to the list itself. */
export const OPEN_WITH_LIST = "open-with-list";

export interface OpenWithMenuProps {
  /** What the row menu acts on. */
  assets: readonly Asset[];
  disabled: boolean;
  onList: (assets: readonly Asset[]) => Promise<ProgramChoice[] | AppError>;
  onOpen: (assets: readonly Asset[], program: ProgramChoice) => void;
  onChoose: (assets: readonly Asset[]) => void;
}

/** The row menu's "Open with" and the list of programs beside it. Not there for folders and missing entries. */
export function OpenWithMenu({ assets, disabled, onList, onOpen, onChoose }: OpenWithMenuProps) {
  const [open, setOpen] = useState(false);
  const [listed, setListed] = useState<ProgramChoice[] | AppError | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const takeFocus = useRef(false);
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef(0);
  const usable = assets.length > 0 && assets.every((asset) => asset.kind === "file" && asset.status !== "missing");

  const unfold = useCallback((focus: boolean) => {
    clearTimeout(hover.current);
    if (focus) {
      takeFocus.current = true;
      listRef.current?.querySelector("button")?.focus({ preventScroll: true });
    }
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const current = ++request.current;
    setListed(null);
    void onList(assets).then((result) => { if (current === request.current) setListed(result); });
    return () => { request.current++; };
    // The row menu blocks background refresh, so its rows stay the same while it is open.
  }, [open]);
  useEffect(() => () => clearTimeout(hover.current), []);

  useLayoutEffect(() => {
    const list = listRef.current;
    const button = buttonRef.current;
    if (!open || !list || !button) return;
    const beside = (button.closest(".asset-context-menu") ?? button).getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    const right = beside.right + 2;
    const left = right + bounds.width <= window.innerWidth - 8 ? right : beside.left - bounds.width - 2;
    list.style.left = `${Math.max(8, Math.min(left, window.innerWidth - bounds.width - 8))}px`;
    list.style.top = `${Math.max(8, Math.min(button.getBoundingClientRect().top - 5, window.innerHeight - bounds.height - 8))}px`;
    if (!takeFocus.current) return;
    if (listed === null) list.focus({ preventScroll: true });
    else {
      takeFocus.current = false;
      list.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [open, listed]);

  if (!usable) return null;
  const several = assets.length > 1;
  const tooMany = assets.length > MAX_OPEN_WITH;

  function fold(): void {
    takeFocus.current = false;
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>): void {
    // The row menu would close itself or move the focus among its own entries.
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "ArrowLeft") { event.preventDefault(); fold(); return; }
    if (event.key === "Tab") { event.preventDefault(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    takeFocus.current = false;
    const items = [...event.currentTarget.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[event.key === "ArrowDown" ? (index + 1) % items.length : (index <= 0 ? items.length : index) - 1]?.focus();
  }

  return <>
    <button ref={buttonRef} role="menuitem" type="button" aria-haspopup="menu" aria-expanded={open} disabled={disabled || tooMany}
      title={tooMany ? `Open at most ${MAX_OPEN_WITH} files at once` : undefined}
      onClick={() => unfold(true)}
      onKeyDown={(event) => { if (event.key === "ArrowRight") { event.preventDefault(); unfold(true); } }}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") hover.current = setTimeout(() => unfold(false), HOVER_MS); }}
      onPointerLeave={() => clearTimeout(hover.current)}>
      <ExternalLink size={14} /> {several ? `Open ${assets.length} files with` : "Open with"}<ChevronRight className="open-with-arrow" size={14} />
    </button>
    {open && <div ref={listRef} className={`asset-context-menu ${OPEN_WITH_LIST}`} role="menu" aria-label="Programs" aria-busy={listed === null} tabIndex={-1} onKeyDown={handleKeys}>
      {listed === null && <p role="status">Looking for programs…</p>}
      {listed !== null && !Array.isArray(listed) && <p role="alert">{listed.message}{listed.details ? ` (${listed.details})` : ""}</p>}
      {Array.isArray(listed) && (listed.length === 0
        ? <p role="status">{several ? "No program found for all of these files" : "No programs found for this file type"}</p>
        : listed.map((program) => <button key={program.id} role="menuitem" type="button" disabled={disabled} title={program.name} onClick={() => onOpen(assets, program)}><span>{program.name}</span>{program.isDefault && " (default)"}</button>))}
      <button role="menuitem" type="button" disabled={disabled} onClick={() => onChoose(assets)}><span>Choose another program…</span></button>
    </div>}
  </>;
}
