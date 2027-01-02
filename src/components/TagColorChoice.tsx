import type { KeyboardEvent } from "react";
import { Ban, Check } from "lucide-react";
import { TAG_COLORS, type TagColor } from "../tagColors";

interface TagColorChoiceProps {
  /** The color chosen for the tag or group itself. */
  chosen: TagColor | null;
  /** What a tag without its own color gets from its group. */
  inherited: TagColor | null;
  onChoose: (color: TagColor | null) => void;
}

const nameOf = (color: TagColor) => color[0]!.toUpperCase() + color.slice(1);

/** The colors in the menu of a tag or group. One stop for the up and down keys; left and right go from color to color. */
export function TagColorChoice({ chosen, inherited, onChoose }: TagColorChoiceProps) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(index + (event.key === "ArrowRight" ? 1 : items.length - 1)) % items.length]?.focus();
  }

  const choice = (color: TagColor | null) => {
    const on = color === chosen;
    const name = color ? nameOf(color) : inherited ? `As the group (${inherited})` : "No color";
    return <button key={color ?? ""} role="menuitemradio" type="button" aria-checked={on} aria-label={name} title={name} tabIndex={on ? 0 : -1} className="tag-color" data-tag-color={color ?? undefined} onClick={() => onChoose(color)}>{on ? <Check size={13} /> : color === null && <Ban size={13} />}</button>;
  };

  return <div className="tag-colors" role="group" aria-label="Color" onKeyDown={onKeyDown}>{choice(null)}{TAG_COLORS.map(choice)}</div>;
}
