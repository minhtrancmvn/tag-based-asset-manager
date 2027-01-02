import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import type { Asset } from "../types";
import { oneOfEach, replacedTags, useSingleGroupsHere } from "../singleGroups";
import { TagInput } from "./TagInput";

interface BulkTagDialogProps {
  assets: Asset[];
  availableTags: string[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (addTags: string[], removeTags: string[]) => Promise<boolean>;
}

/** The items' tags and how many of them have each, the most common first. */
function tagsOf(assets: readonly Asset[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const asset of assets) for (const tag of new Set(asset.tags.map((item) => item.trim().toLowerCase()))) if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function BulkTagDialog({ assets, availableTags, busy, onCancel, onConfirm }: BulkTagDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const singles = useSingleGroupsHere();
  const [addValue, setAddValue] = useState("");
  const [removeValue, setRemoveValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [addDraft, setAddDraft] = useState<string[]>([]);
  const [removeDraft, setRemoveDraft] = useState<string[]>([]);
  // Text that was typed but not entered counts, so nothing the user wrote is left out silently.
  const withTyped = (tags: string[], typed: string) => { const tag = typed.trim().toLowerCase(); return tag && !tags.includes(tag) ? [...tags, tag] : tags; };
  const additions = oneOfEach(singles, withTyped(addDraft, addValue));
  const removals = withTyped(removeDraft, removeValue);
  // Of some groups an item has only one tag, so the one it has goes.
  const replaced = replacedTags(singles, assets, additions).filter((tag) => !removals.includes(tag));
  const present = useMemo(() => tagsOf(assets), [assets]);
  const blocked = assets.filter((asset) => asset.status === "missing" || asset.metadataState === "blocked" || !asset.metadataRevision);

  const overlapping = additions.filter((tag) => removals.includes(tag));

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The box to add tags, not the close button before it: what is typed right after opening is meant for it.
    (dialogRef.current?.querySelector<HTMLElement>("input:not(:disabled)") ?? dialogRef.current?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
    return () => previousFocus.current?.focus();
  }, []);

  function addTag(rawTag: string, mode: "add" | "remove"): void {
    const tag = rawTag.trim().toLowerCase();
    if (!tag) return;
    if (mode === "add") {
      if (!addDraft.includes(tag)) setAddDraft((current) => oneOfEach(singles, [...current, tag]));
      setAddValue("");
    } else {
      if (!removeDraft.includes(tag)) setRemoveDraft((current) => [...current, tag]);
      setRemoveValue("");
    }
  }

  /** Takes a tag off its list, also one that is still only typed. */
  function dropTag(tag: string, mode: "add" | "remove"): void {
    const [setDraft, typed, setTyped] = mode === "add" ? [setAddDraft, addValue, setAddValue] as const : [setRemoveDraft, removeValue, setRemoveValue] as const;
    setDraft((current) => current.filter((item) => item !== tag));
    if (typed.trim().toLowerCase() === tag) setTyped("");
  }

  /** A tag is in one of the two lists at most when it is chosen here. */
  function toggle(tag: string, mode: "add" | "remove"): void {
    const other = (tags: string[]) => tags.filter((item) => item !== tag);
    const flip = (tags: string[]) => tags.includes(tag) ? other(tags) : [...tags, tag];
    setAddDraft(mode === "add" ? (tags) => oneOfEach(singles, flip(tags)) : other);
    setRemoveDraft(mode === "remove" ? flip : other);
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape" && !busy) { event.stopPropagation(); onCancel(); return; }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const controls = [...dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)")];
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || blocked.length || overlapping.length || (!additions.length && !removals.length)) return;
    setError(null);
    if (!await onConfirm(additions, [...removals, ...replaced])) setError("Bulk edit did not complete. Check the library error above; it reports whether any changes were applied.");
  }


  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section ref={dialogRef} className="workflow-dialog bulk-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={handleDialogKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Review tag changes</h2></div><button className="icon-button" type="button" aria-label="Cancel bulk edit" onClick={onCancel} disabled={busy}><X size={17} /></button></div>
        <form onSubmit={(event) => void submit(event)}>
          <p className="bulk-target-summary"><strong>{assets.length} selected assets</strong></p>
          {present.length > 0 && <div className="bulk-present"><strong id={`${titleId}-present`}>Tags they have now</strong><ul aria-labelledby={`${titleId}-present`}>{present.map(([tag, count]) => <li key={tag}>
            <span className="bulk-present-tag" title={tag}>{tag}</span><small>{count === assets.length ? "on all" : `on ${count} of ${assets.length}`}</small>
            {count < assets.length && <button type="button" className="quiet-button" aria-pressed={addDraft.includes(tag)} aria-label={`Add ${tag} to all`} disabled={busy} onClick={() => toggle(tag, "add")}>Add to all</button>}
            <button type="button" className="quiet-button" aria-pressed={removeDraft.includes(tag)} aria-label={`Remove ${tag}`} disabled={busy} onClick={() => toggle(tag, "remove")}>Remove</button>
          </li>)}</ul></div>}
          <label className="dialog-field">Add tags <TagInput label="Add tags" value={addValue} onValueChange={setAddValue} availableTags={availableTags} exclude={addDraft} onSubmit={(tag) => addTag(tag, "add")} placeholder="Type tag and press Enter" disabled={busy} /></label>
          <div className="bulk-tag-drafts" role="group" aria-live="polite" aria-label="Tags to add">{additions.map((tag) => <button type="button" key={tag} disabled={busy} onClick={() => dropTag(tag, "add")}>{tag} <span aria-hidden="true">×</span><span className="sr-only">Remove from add list</span></button>)}</div>
          {replaced.length > 0 && <p className="dialog-hint" role="status">This takes {replaced.join(", ")} off, because an item has only one tag of that group.</p>}
          {present.length > 0 && <label className="dialog-field">Remove tags <TagInput label="Remove tags" value={removeValue} onValueChange={setRemoveValue} availableTags={present.map(([tag]) => tag)} exclude={removeDraft} onSubmit={(tag) => addTag(tag, "remove")} placeholder="Type tag and press Enter" disabled={busy} /></label>}
          <div className="bulk-tag-drafts" role="group" aria-live="polite" aria-label="Tags to remove">{removals.map((tag) => <button type="button" key={tag} disabled={busy} onClick={() => dropTag(tag, "remove")}>{tag} <span aria-hidden="true">×</span><span className="sr-only">Remove from remove list</span></button>)}</div>
          {blocked.length > 0 && <div className="dialog-error" role="alert">Cannot bulk edit all selected rows. {blocked.map((asset) => `${asset.name}: ${asset.metadataState === "blocked" ? "metadata issue" : asset.status === "missing" ? "missing asset" : "no metadata revision"}`).join("; ")}</div>}
          {overlapping.length > 0 && <div className="dialog-error" role="alert">Same tag cannot be added and removed: {overlapping.join(", ")}</div>}
          <p className="dialog-hint">Nothing is saved until Confirm changes. If saving stops halfway, what was saved stays, and a message says how many items that are. Files are never changed.</p>
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions"><button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>Cancel</button><button className="primary-button dialog-confirm" type="submit" disabled={busy || blocked.length > 0 || overlapping.length > 0 || (!additions.length && !removals.length)}>{busy ? "Saving…" : "Confirm changes"}</button></div>
        </form>
      </section>
    </div>
  );
}
