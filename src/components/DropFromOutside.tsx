import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FilePlus2 } from "lucide-react";
import { plural } from "../plural";
import type { Asset, DropSignal } from "../types";
import { folderUnder, scrollAtEdge, type FolderUnder } from "./DragToFolder";

interface DropFromOutsideProps {
  scrollRef: RefObject<HTMLElement | null>;
  /** Why nothing can be added right now, or null. */
  blocked: string | null;
  assetsById: ReadonlyMap<string, Asset>;
  /** The folder on screen, where a drop on no folder in particular goes. */
  openFolder: Asset | undefined;
  libraryName: string;
  listen: (onSignal: (signal: DropSignal) => void) => void;
  onDrop: (dropId: string, folder: Asset) => void;
  /** A drop that goes nowhere. */
  onRefused: (dropId: string) => void;
}

/** Shows where files dragged from another program would go, and hands a drop on. */
export function DropFromOutside(props: DropFromOutsideProps) {
  const live = useRef(props);
  live.current = props;
  const [label, setLabel] = useState<{ what: string; where: string; x: number; y: number } | null>(null);
  const labelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = labelRef.current;
    if (!element || !label) return;
    const left = Math.max(4, Math.min(label.x + 14, window.innerWidth - element.offsetWidth - 8));
    const top = Math.max(4, Math.min(label.y + 16, window.innerHeight - element.offsetHeight - 8));
    element.style.transform = `translate(${left}px, ${top}px)`;
  }, [label]);

  useEffect(() => {
    let over: FolderUnder | null = null;
    const mark = (next: FolderUnder | null) => {
      if (over?.element !== next?.element) {
        over?.element.removeAttribute("data-drop-over");
        next?.element.setAttribute("data-drop-over", "");
      }
      over = next;
    };
    live.current.listen((signal) => {
      const { blocked, assetsById, scrollRef, openFolder, libraryName, onDrop, onRefused } = live.current;
      if (signal.phase === "left") { mark(null); setLabel(null); return; }
      // The web view can reach under the title bar; the page starts below it.
      const { x, count } = signal, y = signal.y - Math.max(0, signal.viewHeight - window.innerHeight);
      const under = document.elementFromPoint(x, y);
      const target = blocked === null ? folderUnder(under, scrollRef.current, assetsById) : null;
      const folder = blocked !== null ? undefined : target?.folder ?? (under && scrollRef.current?.contains(under) ? openFolder : undefined);
      if (signal.phase === "dropped") {
        mark(null);
        setLabel(null);
        if (folder) onDrop(signal.dropId, folder);
        else onRefused(signal.dropId);
        return;
      }
      mark(target);
      const name = folder?.relativePath === "." ? libraryName : folder?.name;
      setLabel({ what: plural(count, "item"), where: blocked ?? (name === undefined ? "Drop on a folder" : `Add to ${name}`), x, y });
      // The system repeats the signal while the pointer rests, so this keeps scrolling.
      if (blocked === null && scrollRef.current) scrollAtEdge(scrollRef.current, x, y);
    });
    return () => mark(null);
  }, []);

  if (!label) return null;
  return createPortal(
    <div ref={labelRef} className="drag-label" data-testid="outside-drop" role="status">
      <FilePlus2 size={16} strokeWidth={1.7} />
      <span className="drag-label-text"><strong>{label.what}</strong><span>{label.where}</span></span>
    </div>, document.body);
}
