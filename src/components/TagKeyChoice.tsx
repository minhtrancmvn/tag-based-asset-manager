import type { KeyboardEvent } from "react";
import { Ban } from "lucide-react";
import { TAG_KEYS, type TagKeys } from "../tagKeys";

/** The number keys in the menu of a tag. One stop for the up and down keys; left and right go from key to key. */
export function TagKeyChoice({ keys, chosen, onChoose }: { keys: TagKeys; chosen: string | null; onChoose: (key: string | null) => void }) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(index + (event.key === "ArrowRight" ? 1 : items.length - 1)) % items.length]?.focus();
  }

  const choice = (key: string | null) => {
    const on = key === chosen;
    const name = key === null ? "No key" : keys[key] && !on ? `Key ${key}, now ${keys[key]}` : `Key ${key}`;
    return <button key={key ?? ""} role="menuitemradio" type="button" aria-checked={on} aria-label={name} title={name} tabIndex={on ? 0 : -1} className={`tag-key${key !== null && keys[key] && !on ? " tag-key-taken" : ""}`} onClick={() => onChoose(key)}>{key ?? <Ban size={12} />}</button>;
  };

  return <div className="tag-keys" role="group" aria-label="Number key" onKeyDown={onKeyDown}><span aria-hidden="true">Key</span>{choice(null)}{TAG_KEYS.map(choice)}</div>;
}
