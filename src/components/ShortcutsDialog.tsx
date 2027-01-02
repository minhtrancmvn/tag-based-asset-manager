import { useEffect, useId } from "react";
import { X } from "lucide-react";
import { useDialogKeys } from "./useDialogKeys";

const isMac = navigator.platform.toLowerCase().includes("mac");

/** Each key of a combination on its own; several combinations for the same thing are alternatives. */
type Shortcut = { keys: string[][]; does: string };

/** Every shortcut of the app. A new one in `handleShortcut`, `handleRowKeyDown` or the card grid belongs here too. */
export function shortcutGroups(mac: boolean): { title: string; shortcuts: Shortcut[] }[] {
  const mod = mac ? "⌘" : "Ctrl";
  return [
    { title: "Folders", shortcuts: [
      { keys: [[mod, "O"], [mod, "↓"]], does: "Open the item" },
      { keys: mac ? [["⌘", "↑"]] : [["Alt", "↑"]], does: "Up to the folder above" },
      { keys: mac ? [["⌘", "["]] : [["Alt", "←"]], does: "Back" },
      { keys: mac ? [["⌘", "]"]] : [["Alt", "→"]], does: "Forward" },
      { keys: [[mod, "K"]], does: "Go to a folder, file, tag or saved search by its name, or type what you want to do" },
      { keys: [[mod, "R"], ["F5"]], does: "Rescan the library" },
    ] },
    { title: "Moving and selecting", shortcuts: [
      { keys: [["↑"], ["↓"], ["Page Up"], ["Page Down"], ["Home"], ["End"]], does: "Move through the list" },
      { keys: [["A–Z"]], does: "Jump to a name by typing its start" },
      { keys: [["Enter"]], does: "Select the item" },
      { keys: [["Shift", "↑"], ["Shift", "↓"]], does: "Select several items" },
      { keys: [[mod, "A"]], does: "Select everything in the list" },
      { keys: [["Esc"]], does: "Clear the selection" },
    ] },
    { title: "Items", shortcuts: [
      { keys: [["Shift", "F10"]], does: "Show what can be done with the item, or with a tag of the sidebar" },
      { keys: [["Space"]], does: "Open or close the preview" },
      { keys: [["←"], ["→"]], does: "Previous or next file in the preview" },
      { keys: [[mod, "T"]], does: "Edit tags, also in the preview. There Enter in the empty box goes on to the next file" },
      { keys: [["1–9"]], does: "Add or take off the tag of this key, also in the preview. Choose it in the tag's right-click menu" },
      { keys: [[mod, "Shift", "C"]], does: "Copy the item's tags" },
      { keys: [[mod, "Shift", "V"]], does: "Add the copied tags" },
      { keys: [["F2"]], does: "Rename" },
      { keys: [[mod, "C"]], does: "Copy files" },
      { keys: [[mod, "V"]], does: "Paste files into the open folder" },
      { keys: mac ? [["⌘", "⌫"], ["⌦"]] : [["Delete"]], does: mac ? "Move to the Trash, after a question" : "Move to the Recycle Bin, after a question" },
      { keys: [[mod, "Z"]], does: "Undo the change named below the list, then the tag and notes edits before it" },
    ] },
    { title: "Everywhere", shortcuts: [
      { keys: [[mod, "F"]], does: "Search names and notes, or inside an open PDF" },
      { keys: [["?"]], does: "Show this overview" },
    ] },
  ];
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const { dialogRef, onKeyDown } = useDialogKeys(false, onClose);
  useEffect(() => { dialogRef.current?.querySelector<HTMLElement>("button")?.focus(); }, [dialogRef]);
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog shortcuts-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading">
          <h2 id={titleId}>Keyboard shortcuts</h2>
          <button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X size={17} /></button>
        </div>
        <div className="shortcuts-groups">
          {shortcutGroups(isMac).map(({ title, shortcuts }) => (
            <section key={title}>
              <h3>{title}</h3>
              <dl>
                {shortcuts.map(({ keys, does }) => (
                  <div key={does}>
                    <dt>{does}</dt>
                    <dd>{keys.map((combination) => <span className="shortcut-keys" key={combination.join()}>{combination.map((key) => <kbd key={key}>{key}</kbd>)}</span>)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </section>
    </div>
  );
}
