import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";

const CONTROLS = "button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex='0']";

/** Escape closes unless `busy`, Tab stays inside, and closing gives the focus back to what had it. */
export function useDialogKeys(busy: boolean, onClose: () => void): { dialogRef: RefObject<HTMLElement | null>; onKeyDown: (event: KeyboardEvent<HTMLElement>) => void } {
  const dialogRef = useRef<HTMLElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  // Before the dialog's own layout effects, which may already take the focus.
  useLayoutEffect(() => { previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }, []);
  useEffect(() => () => previous.current?.focus({ preventScroll: true }), []);
  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!busy) onClose();
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const controls = [...dialogRef.current.querySelectorAll<HTMLElement>(CONTROLS)];
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
  return { dialogRef, onKeyDown };
}
