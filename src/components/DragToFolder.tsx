import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FolderInput } from "lucide-react";
import { canMoveInto } from "../folderBrowse";
import type { Asset } from "../types";

/** Pointer travel before a press becomes a drag, so a click with an unsteady hand stays a click. */
const START_DISTANCE = 6;
/** Height of the strips at the top and bottom of the list that scroll it. */
const SCROLL_EDGE = 44;
const SCROLL_STEP = 14;
const SCROLL_EVERY_MS = 16;

/** Scrolls the list one step when the point is near its top or bottom, and says whether it moved. */
export function scrollAtEdge(scroll: HTMLElement, x: number, y: number): boolean {
  const box = scroll.getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
  const step = y < box.top + SCROLL_EDGE ? -SCROLL_STEP : y > box.bottom - SCROLL_EDGE ? SCROLL_STEP : 0;
  if (step === 0) return false;
  const before = scroll.scrollTop;
  scroll.scrollTop = before + step;
  return scroll.scrollTop !== before;
}

interface DragToFolderProps {
  /** The scrolling element with the rows or cards; each has `data-asset-id`. */
  scrollRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  assetsById: ReadonlyMap<string, Asset>;
  libraryName: string;
  /** Called once a drag begins on this row: what goes along, why it can't be moved, if so, and whether it can be dragged out of the window. */
  onStart: (asset: Asset) => { targets: Asset[]; problem: string | null; canLeave: boolean };
  /** True from the start of a drag to its end. */
  onDragging: (dragging: boolean) => void;
  onDrop: (targets: Asset[], folder: Asset) => void;
  /** The pointer left the window with the button down: the system takes over from here. */
  onLeave: (targets: Asset[]) => void;
}

interface Label { what: string; folder: string | null; problem: string | null; canLeave: boolean }

interface Press {
  /** `ended`: cancelled, but the button is still down and its click must not count. */
  phase: "pressed" | "dragging" | "ended";
  asset: Asset;
  x: number;
  y: number;
  targets: Asset[];
  problem: string | null;
  canLeave: boolean;
  over: FolderUnder | null;
}

export interface FolderUnder { element: Element; folder: Asset }

/** The folder a drop on `target` would go to: a row or card in the list, or anything with `data-drop-folder`. */
export function folderUnder(target: Element | null, scroll: HTMLElement | null, assetsById: ReadonlyMap<string, Asset>): FolderUnder | null {
  const named = target?.closest<HTMLElement>("[data-drop-folder]");
  const row = named ? null : target?.closest<HTMLElement>("[data-asset-id]");
  const element = named ?? (row && scroll?.contains(row) ? row : null);
  const id = named ? `path:${named.dataset.dropFolder}` : row?.dataset.assetId;
  const folder = element && id !== undefined ? assetsById.get(id) : undefined;
  return element && folder && folder.kind === "folder" && folder.status !== "missing" ? { element, folder } : null;
}

const outside = ({ clientX: x, clientY: y }: PointerEvent) => x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight;

/**
 * Drags rows or cards onto a folder: another row, or anything with `data-drop-folder` (a row path, `.` for the library
 * folder). Outside the window it becomes a drag of the system, for other programs. Pointer events, because Tauri keeps HTML drag and drop from the page on Windows. It has its own state, so a
 * moving pointer never redraws the catalog.
 */
export function DragToFolder(props: DragToFolderProps) {
  const live = useRef(props);
  live.current = props;
  const [label, setLabel] = useState<Label | null>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const point = useRef({ x: 0, y: 0 });
  const cancelRef = useRef<() => void>(() => {});

  const place = () => {
    const element = labelRef.current;
    if (!element) return;
    // Beside the pointer, and never outside the window.
    const left = Math.max(4, Math.min(point.current.x + 14, window.innerWidth - element.offsetWidth - 8));
    const top = Math.max(4, Math.min(point.current.y + 16, window.innerHeight - element.offsetHeight - 8));
    element.style.transform = `translate(${left}px, ${top}px)`;
  };
  useLayoutEffect(place, [label]);

  useEffect(() => { if (!props.enabled) cancelRef.current(); }, [props.enabled]);

  useEffect(() => {
    let press: Press | null = null;
    let timer: number | null = null;

    const show = (current: Press) => {
      const folder = current.over?.folder;
      setLabel({
        what: current.targets.length === 1 ? current.targets[0]!.name : `${current.targets.length} items`,
        folder: !folder ? null : folder.relativePath === "." ? live.current.libraryName : folder.name,
        problem: current.problem,
        canLeave: current.canLeave,
      });
    };
    const aim = (current: Press, fallback: EventTarget | null) => {
      const { x, y } = point.current;
      const under = document.elementFromPoint?.(x, y) ?? (fallback instanceof Element ? fallback : null);
      const found = current.problem === null ? folderUnder(under, live.current.scrollRef.current, live.current.assetsById) : null;
      const over = found && canMoveInto(current.targets, found.folder.relativePath) ? found : null;
      if (over?.element === current.over?.element && over?.folder === current.over?.folder) return;
      current.over?.element.removeAttribute("data-drop-over");
      over?.element.setAttribute("data-drop-over", "");
      current.over = over;
      show(current);
    };
    const scrollOn = () => {
      const scroll = live.current.scrollRef.current;
      if (!press || press.phase !== "dragging" || press.problem !== null || !scroll) return;
      // Another row is under the resting pointer now.
      if (scrollAtEdge(scroll, point.current.x, point.current.y)) aim(press, null);
    };
    /** Takes away everything the drag shows. The press itself lasts until the button is up. */
    const stop = () => {
      if (!press || press.phase !== "dragging") { press = null; return; }
      press.phase = "ended";
      press.over?.element.removeAttribute("data-drop-over");
      press.over = null;
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      document.body.classList.remove("dragging-items", "dragging-refused");
      setLabel(null);
      live.current.onDragging(false);
    };
    cancelRef.current = stop;
    const begin = (current: Press, target: EventTarget | null) => {
      const { targets, problem, canLeave } = live.current.onStart(current.asset);
      Object.assign(current, { phase: "dragging", targets, problem, canLeave });
      document.body.classList.add("dragging-items");
      if (problem !== null) document.body.classList.add("dragging-refused");
      window.getSelection()?.removeAllRanges();
      timer = window.setInterval(scrollOn, SCROLL_EVERY_MS);
      live.current.onDragging(true);
      show(current);
      aim(current, target);
    };

    const onDown = (event: PointerEvent) => {
      stop();
      press = null;
      if (!live.current.enabled || event.button !== 0 || event.pointerType === "touch" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest<HTMLElement>("[data-asset-id]");
      if (!row || !live.current.scrollRef.current?.contains(row) || target?.closest("button, input, select, textarea, [role=separator]")) return;
      const asset = live.current.assetsById.get(row.dataset.assetId ?? "");
      if (asset) press = { phase: "pressed", asset, x: event.clientX, y: event.clientY, targets: [], problem: null, canLeave: false, over: null };
    };
    const onMove = (event: PointerEvent) => {
      if (!press || press.phase === "ended") return;
      // The button came up outside the window.
      if (event.buttons === 0) { stop(); press = null; return; }
      point.current = { x: event.clientX, y: event.clientY };
      if (press.phase === "pressed") {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) >= START_DISTANCE) begin(press, event.target);
        return;
      }
      if (press.canLeave && outside(event)) {
        const { targets } = press;
        stop();
        live.current.onLeave(targets);
        return;
      }
      place();
      aim(press, event.target);
    };
    const onUp = (event: PointerEvent) => {
      const current = press;
      if (!current || current.phase === "pressed") { press = null; return; }
      // The click that follows would select a row or press a button. It comes before any timer.
      const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopImmediatePropagation(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (current.phase === "dragging") {
        point.current = { x: event.clientX, y: event.clientY };
        aim(current, event.target);
      }
      const folder = current.over?.folder;
      stop();
      press = null;
      if (folder) live.current.onDrop(current.targets, folder);
    };
    const onCancel = () => { stop(); press = null; };
    const onKey = (event: KeyboardEvent) => {
      if (press?.phase !== "dragging") return;
      // No shortcut may open something under a drag.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") stop();
    };
    /** Neither a text selection nor the system's own drag of selected text may take over the press. */
    const onNative = (event: Event) => { if (press) event.preventDefault(); };

    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("selectstart", onNative);
    document.addEventListener("dragstart", onNative);
    return () => {
      stop();
      cancelRef.current = () => {};
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("selectstart", onNative);
      document.removeEventListener("dragstart", onNative);
    };
  }, []);

  if (!label) return null;
  // Only for the eye: Move to… in the row menu is the way to do this with the keyboard or a screen reader.
  return createPortal(
    <div ref={labelRef} className={`drag-label${label.problem ? " drag-label-refused" : ""}`} aria-hidden="true">
      <FolderInput size={16} strokeWidth={1.7} />
      <span className="drag-label-text"><strong>{label.what}</strong><span>{label.problem ? `${label.problem}${label.canLeave ? ". Drop outside to copy" : ""}` : (label.folder ? <>Move to <b>{label.folder}</b></> : label.canLeave ? "Drop on a folder, or outside to copy" : "Drop on a folder")}</span></span>
    </div>, document.body);
}
