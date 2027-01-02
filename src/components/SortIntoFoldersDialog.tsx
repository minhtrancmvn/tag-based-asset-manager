import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { plural } from "../plural";
import { folderCount, groupsToSortBy, planSort, type SortOutcome, type SortStep } from "../sortIntoFolders";
import type { Asset } from "../types";
import { MoveOutcome, isComplete } from "./MoveOutcome";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

interface SortIntoFoldersDialogProps {
  /** All in the same folder. */
  targets: readonly Asset[];
  folderName: string;
  siblings: readonly Asset[];
  contentOf: (folder: Asset) => readonly Asset[];
  subtitleStays: (asset: Asset) => string | null;
  /** Makes the folders and moves the items, one folder after the other, until `stopped` says so. */
  onSort: (steps: SortStep[], onStep: (done: number) => void, stopped: () => boolean) => Promise<SortOutcome>;
  onClose: () => void;
}

/** Moves items into one folder for each tag of a group, such as `category:toys` into the folder "toys". */
export function SortIntoFoldersDialog({ targets, folderName, siblings, contentOf, subtitleStays, onSort, onClose }: SortIntoFoldersDialogProps) {
  const titleId = useId();
  const groups = useMemo(() => groupsToSortBy(targets), [targets]);
  const [group, setGroup] = useState(groups[0]?.group ?? "");
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [running, setRunning] = useState<{ steps: SortStep[]; done: number } | null>(null);
  const [stopping, setStopping] = useState(false);
  const stop = useRef(false);
  const [outcome, setOutcome] = useState<{ moved: Asset[]; result: SortOutcome } | null>(null);
  const { dialogRef, onKeyDown } = useDialogKeys(running !== null, onClose);
  const groupRef = useRef<HTMLSelectElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { groupRef.current?.focus(); }, []);
  useEffect(() => { if (running !== null || outcome) mainRef.current?.focus(); }, [running !== null, outcome]);

  const plan = useMemo(() => planSort(targets, group, names, siblings, contentOf, subtitleStays), [targets, group, names, siblings, contentOf, subtitleStays]);
  // The folders appear in the library while this runs, but what was confirmed stays as it was.
  const steps = running?.steps ?? plan.steps;
  const problems = plan.steps.filter((step) => step.problem !== null).length;
  const moving = plan.steps.reduce((sum, step) => sum + step.items.length, 0);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (running || moving === 0 || problems > 0) return;
    const confirmed = plan.steps;
    stop.current = false;
    setRunning({ steps: confirmed, done: 0 });
    const result = await onSort(confirmed, (done) => setRunning({ steps: confirmed, done }), () => stop.current);
    setRunning(null);
    setStopping(false);
    if (isComplete(result.result)) onClose();
    else setOutcome({ moved: confirmed.flatMap((step) => [...step.items, ...step.subtitles]), result });
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !running) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog sort-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Sort {plural(targets.length, "item")} into folders</h2><p className="dialog-subtitle">One folder for each tag of a group, inside {folderName}. Tags and notes stay with the items.</p></div><button className="icon-button" type="button" aria-label="Close" onClick={onClose} disabled={running !== null}><X size={17} /></button></div>
        {outcome ? <>
          {outcome.result.stopped && <p role="status"><strong>Stopped.</strong> What was moved stays in its folder and can be undone.</p>}
          <MoveOutcome targets={outcome.moved} result={outcome.result.result} action="moved" />
          <div className="dialog-actions"><button ref={mainRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
        </> : <form onSubmit={(event) => void submit(event)}>
          <label className="dialog-field">Tag group<select ref={groupRef} value={group} disabled={running !== null} onChange={(event) => { setGroup(event.target.value); setNames(new Map()); }}>{groups.map(({ group: name, count }) => <option key={name} value={name}>{name.slice(0, -1)} ({count} of {targets.length})</option>)}</select></label>
          <div className="sort-plan">
            <p className={problems > 0 ? "rename-problem" : "dialog-hint"} role="status">{running ? stopping ? "Stopping after this folder…" : `Moving, ${running.done} of ${running.steps.length} done…` : problems > 0 ? `${plural(problems, "folder name")} can't be used.` : `${plural(moving, "item")} into ${plural(folderCount(plan.steps), "folder")}.`}</p>
            <PagedList label="Folders" noun="folders" items={steps} render={(step) => (
              <li key={step.value}>
                <input aria-label={`Folder for ${group}${step.value}`} value={step.name} disabled={running !== null} aria-invalid={step.problem !== null} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
                  onChange={(event) => setNames(new Map(names).set(step.value, event.target.value))} />
                <span className="sort-count" title={step.items.slice(0, 20).map((asset) => asset.name).join("\n")}>{step.folder ? "" : "new folder · "}{plural(step.items.length, "item")}{step.subtitles.length > 0 && ` and ${plural(step.subtitles.length, "subtitle file")}`}</span>
                {step.problem && <em>{step.problem}</em>}
              </li>
            )} />
            {!running && plan.staying.length > 0 && <details className="sort-staying"><summary>{plural(plan.staying.length, "item")} {plan.staying.length === 1 ? "stays" : "stay"} here</summary><PagedList label="Items that stay" noun="items" items={plan.staying} render={({ asset, reason }) => <li key={asset.id}><span>{asset.name}</span><span>{reason}</span></li>} /></details>}
          </div>
          <div className="dialog-actions">
            {running
              ? <button ref={mainRef} className="secondary-button" type="button" disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }}>Stop</button>
              : <><button className="secondary-button" type="button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit" disabled={moving === 0 || problems > 0}>Move {plural(moving, "item")}</button></>}
          </div>
        </form>}
      </section>
    </div>
  );
}
