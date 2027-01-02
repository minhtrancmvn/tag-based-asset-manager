import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { X } from "lucide-react";
import { hasLooks, looksChange, looksParts, type LooksChange, type LooksDone, type LooksPlan } from "../backupLooks";
import { settingsParts } from "../importUndo";
import { plural } from "../plural";
import { describeFilters } from "../savedSearches";
import { PagedList } from "./PagedList";
import type { BackupImportApplyResult, BackupImportPreviewResult } from "../useLibrary";
import type {
  AppError, Asset, BackupEntryValues, BackupImportChangedItem, BackupImportItem, BackupImportPreview, BackupImportResult, BackupImportSkipReason, BackupLooks, BackupSettingsPreview,
} from "../types";

/** An import's answer, with what became of the tag colors and favorite folders. */
export type BackupImportOutcome = Exclude<BackupImportApplyResult, { status: "applied" }> | { status: "applied"; result: BackupImportResult; looks: LooksDone };

/** Presentation and choices of a backup import. Every effect arrives as a callback; the file's path never does. */
export interface BackupImportDialogProps {
  /** The rows to restore, or null to import into the whole library. */
  restore: readonly Asset[] | null;
  /** Items the preview's scan has visited. */
  progress: number;
  /** The hook's error: why a preview, an export or an import failed. */
  error: AppError | null;
  /** Where the last metadata export went, for the export started here. */
  exportedTo: string | null;
  /** Opens the native file picker and compares the chosen backup with the library. Called once when the dialog opens. */
  onPreview: () => Promise<BackupImportPreviewResult>;
  onCancelPreview: () => Promise<void>;
  /** Compares the backup's tag colors and favorite folders with those of now. */
  looksOf: (backup: BackupLooks) => LooksPlan;
  onApply: (previewId: string, looks: LooksChange) => Promise<BackupImportOutcome>;
  onExport: () => Promise<boolean>;
  onClose: () => void;
}

type Mode = "keep" | "replace";

/** The words that differ between an import of the whole library and a restore of chosen items. */
const IMPORT = {
  title: "Import JSON backup", close: "Close import dialog", verb: "Import", confirm: "Confirm import", replace: "Replace and import", noun: "import", done: "imported", doing: "Importing", start: "keep" as Mode,
};
const RESTORE: typeof IMPORT = {
  title: "Restore from backup", close: "Close restore dialog", verb: "Restore", confirm: "Confirm restore", replace: "Replace and restore", noun: "restore", done: "restored", doing: "Restoring", start: "replace",
};
type Words = typeof IMPORT;

/** What a restore is limited to. */
function scopeText(targets: readonly Asset[]): string {
  const only = targets.length === 1 ? targets[0]! : null;
  if (only) return only.kind === "folder" ? `Only the folder ${only.name} and everything in it.` : `Only ${only.name}.`;
  const folders = targets.some((asset) => asset.kind === "folder");
  return `Only the ${targets.length} selected items${folders ? "; folders include everything in them" : ""}.`;
}

type Stage =
  | { kind: "reading" }
  | { kind: "problem"; during: "preview" | "import"; status: "discarded" | "unavailable" | "failed" }
  | { kind: "review"; preview: BackupImportPreview; looks: LooksPlan; confirming: boolean }
  | { kind: "applying" }
  | { kind: "result"; result: BackupImportResult; looks: LooksDone };

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), summary, [tabindex='0']";

const skipText: Record<BackupImportSkipReason, string> = {
  notFound: "Not in this library: neither the ID nor the path was found",
  missing: "The library knows this item, but its file or folder is missing",
  duplicateInLibrary: "More than one item in this library has the same ID",
  duplicateInBackup: "The same ID more than once in the backup",
  kindChanged: "A file where the backup has a folder, or the other way round",
  folderNotRead: "Not found, but a folder on its path couldn't be read completely",
  blocked: "The item's metadata in this library can't be read or edited",
  sameTarget: "Another entry of the backup goes to the same item",
  unreadableInBackup: "Whole metadata files that can't be read in the backup, with all their entries",
};

const UNDO_TEXT = "Undo below the list takes this back until your next action or until the app closes. To be able to go back later, export the current metadata first.";

function exportDate(value: string): string {
  const date = new Date(value);
  // The date is only text in the file, so it may be anything.
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function describeValues({ tags, notes }: BackupEntryValues): string {
  return `${tags.length > 0 ? `tags ${tags.join(", ")}` : "no tags"}; ${notes ? `notes “${notes}”` : "no notes"}`;
}

function ErrorText({ error }: { error: AppError }) {
  return <>
    <span>{error.message}</span>
    {error.path && <span className="rename-native-detail">{error.path}</span>}
    {error.details && <span className="rename-native-detail">Detail: {error.details}</span>}
  </>;
}

function ChangedRow({ item }: { item: BackupImportChangedItem }) {
  const before = describeValues(item.before);
  const after = describeValues(item.after);
  return (
    <li>
      <span className="rename-path">{item.path}</span>
      {before === after
        ? <em>Tags and notes stay the same; other fields of its entry change.</em>
        : <><em className="import-values">Before: {before}</em><em className="import-values">After: {after}</em></>}
    </li>
  );
}

function SkippedSection({ skipped }: { skipped: BackupImportPreview["skipped"] }) {
  const reasons = [...new Set(skipped.map((entry) => entry.reason))];
  return (
    <div className="rename-subsection">
      <h4>Skipped entries</h4>
      {reasons.map((reason) => {
        const entries = skipped.filter((entry) => entry.reason === reason);
        const text = skipText[reason] ?? "Can't be imported";
        return (
          <details key={reason} className="import-list">
            <summary>{text} ({entries.length})</summary>
            <PagedList label={`Skipped: ${text}`} noun="entries" items={entries} render={(entry, index) => (
              <li key={`${entry.path}-${index}`}><span className="rename-path">{entry.path}</span>{entry.details && <em>{entry.details}</em>}</li>
            )} />
          </details>
        );
      })}
    </div>
  );
}

/** Whether a mode would change any saved search or pin. */
function changesSettings({ newSearches, newCategories, differing }: BackupSettingsPreview, mode: Mode): boolean {
  return newSearches.length > 0 || newCategories.length > 0 || (mode === "replace" && differing.length > 0);
}

function SettingsSection({ settings, mode }: { settings: BackupSettingsPreview; mode: Mode }) {
  const { newSearches, differing, newCategories, upToDate, skipped } = settings;
  if (newSearches.length + differing.length + newCategories.length + upToDate + skipped.length === 0) return null;
  const differingText = mode === "replace" ? "Saved searches that change" : "Saved searches that stay, although the backup has other filters";
  return (
    <div className="rename-subsection">
      <h4>Saved searches and pinned categories</h4>
      {newSearches.length > 0 && (
        <details className="import-list">
          <summary>Saved searches that are added ({newSearches.length})</summary>
          <PagedList label="Added saved searches" noun="saved searches" items={newSearches} render={({ name, filters }) => (
            <li key={name}><span className="rename-path">{name}</span><em className="import-values">{describeFilters(filters)}</em></li>
          )} />
        </details>
      )}
      {differing.length > 0 && (
        <details className="import-list">
          <summary>{differingText} ({differing.length})</summary>
          <PagedList label={differingText} noun="saved searches" items={differing} render={({ name, before, after }) => (
            <li key={name}><span className="rename-path">{name}</span>
              <em className="import-values">{mode === "replace" ? "Before" : "Now"}: {describeFilters(before)}</em>
              <em className="import-values">{mode === "replace" ? "After" : "Backup"}: {describeFilters(after)}</em></li>
          )} />
        </details>
      )}
      {newCategories.length > 0 && (
        <details className="import-list">
          <summary>Categories that get pinned ({newCategories.length})</summary>
          <PagedList label="Pinned categories" noun="categories" items={newCategories} render={(name) => <li key={name}><span className="rename-path">{name}</span></li>} />
        </details>
      )}
      {skipped.length > 0 && (
        <details className="import-list">
          <summary>Skipped ({skipped.length})</summary>
          <PagedList label="Skipped saved searches and categories" noun="entries" items={skipped} render={({ kind, name, reason }, index) => (
            <li key={index}><span className="rename-path">{name || (kind === "search" ? "Saved search without a name" : "Category without a name")}</span>
              <em>{reason === "repeated" ? "More than once in the backup; the first one counts" : kind === "search" ? "Not a valid saved search" : "Not a valid category"}</em></li>
          )} />
        </details>
      )}
      {upToDate > 0 && <p className="rename-note">{upToDate} already the same.</p>}
    </div>
  );
}

/** Tags are shown as written in `tag-colors.json`; a whole group ends with a colon. */
const colorName = (tag: string) => tag.endsWith(":") ? `${tag.slice(0, -1)} (whole group)` : tag;

function LooksSection({ looks, mode }: { looks: LooksPlan; mode: Mode }) {
  const { newColors, differing, newFavorites, newGroups, upToDate, unknownColors, absentFolders } = looks;
  if (newColors.length + differing.length + newFavorites.length + newGroups.length + upToDate + unknownColors.length + absentFolders.length === 0) return null;
  const differingText = mode === "replace" ? "Tags whose color changes" : "Tags that keep their color, although the backup has another one";
  return (
    <div className="rename-subsection">
      <h4>Settings of tags and folders</h4>
      {newColors.length > 0 && (
        <details className="import-list">
          <summary>Tags that get a color ({newColors.length})</summary>
          <PagedList label="Tags that get a color" noun="tags" items={newColors} render={({ tag, after }) => <li key={tag}><span className="rename-path">{colorName(tag)}</span><em className="import-values">{after}</em></li>} />
        </details>
      )}
      {differing.length > 0 && (
        <details className="import-list">
          <summary>{differingText} ({differing.length})</summary>
          <PagedList label={differingText} noun="tags" items={differing} render={({ tag, before, after }) => (
            <li key={tag}><span className="rename-path">{colorName(tag)}</span><em className="import-values">{mode === "replace" ? `${before} becomes ${after}` : `${before}; backup: ${after}`}</em></li>
          )} />
        </details>
      )}
      {newFavorites.length > 0 && (
        <details className="import-list">
          <summary>Folders that become favorites ({newFavorites.length})</summary>
          <PagedList label="Folders that become favorites" noun="folders" items={newFavorites} render={(folder) => <li key={folder}><span className="rename-path">{folder}</span></li>} />
        </details>
      )}
      {newGroups.length > 0 && (
        <details className="import-list">
          <summary>Groups that allow only one tag per item ({newGroups.length})</summary>
          <PagedList label="Groups that allow only one tag per item" noun="groups" items={newGroups} render={(group) => <li key={group}><span className="rename-path">{group.slice(0, -1)}</span></li>} />
        </details>
      )}
      {absentFolders.length > 0 && (
        <details className="import-list">
          <summary>Favorites left out, not in this library ({absentFolders.length})</summary>
          <PagedList label="Favorites left out" noun="folders" items={absentFolders} render={(folder) => <li key={folder}><span className="rename-path">{folder}</span></li>} />
        </details>
      )}
      {unknownColors.length > 0 && <p className="rename-note">{plural(unknownColors.length, "tag")} left out: this version doesn't know the color.</p>}
      {upToDate > 0 && <p className="rename-note">{upToDate} already the same.</p>}
    </div>
  );
}

function pathRow(item: BackupImportItem) {
  return <li key={item.path}><span className="rename-path">{item.path}</span></li>;
}

export function BackupImportDialog({ restore, progress, error, exportedTo, onPreview, onCancelPreview, looksOf, onApply, onExport, onClose }: BackupImportDialogProps) {
  const words = restore ? RESTORE : IMPORT;
  const titleId = useId();
  const modeName = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const againRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLButtonElement>(null);
  const mounted = useRef(true);
  const started = useRef(false);
  const [stage, setStage] = useState<Stage>({ kind: "reading" });
  const [mode, setMode] = useState<Mode>(words.start);
  const [cancelling, setCancelling] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const busy = stage.kind === "reading" || stage.kind === "applying" || exporting;
  const confirming = stage.kind === "review" && stage.confirming;

  async function runPreview(): Promise<void> {
    setStage({ kind: "reading" });
    setMode(words.start);
    setCancelling(false);
    setExported(false);
    const outcome = await onPreview().catch((): BackupImportPreviewResult => ({ status: "failed" }));
    if (!mounted.current) return;
    switch (outcome.status) {
      case "ready":
        setStage({ kind: "review", preview: outcome.preview, looks: looksOf(outcome.preview.looks), confirming: false });
        setAnnouncement("Backup compared with the library. Nothing is written yet.");
        break;
      case "closed": case "cancelled": case "stale":
        onClose();
        break;
      default:
        setStage({ kind: "problem", during: "preview", status: outcome.status });
    }
  }

  async function runImport(previewId: string, looks: LooksChange): Promise<void> {
    setStage({ kind: "applying" });
    setAnnouncement(`${words.doing}.`);
    const outcome = await onApply(previewId, looks).catch((): BackupImportOutcome => ({ status: "failed" }));
    if (!mounted.current) return;
    if (outcome.status === "applied") {
      setStage({ kind: "result", result: outcome.result, looks: outcome.looks });
      setAnnouncement(`${words.verb} ${outcome.result.error || outcome.looks.error ? "not finished" : "complete"}.`);
    } else if (outcome.status === "stale") onClose();
    else setStage({ kind: "problem", during: "import", status: outcome.status });
  }

  async function runExport(): Promise<void> {
    setExporting(true);
    setExported(false);
    const saved = await onExport().catch(() => false);
    if (!mounted.current) return;
    setExporting(false);
    setExported(saved);
  }

  function cancelPreview(): void {
    if (cancelling) return;
    setCancelling(true);
    void onCancelPreview().catch(() => undefined);
  }

  useEffect(() => {
    mounted.current = true;
    // Strict mode runs effects twice; the file picker must open once.
    if (!started.current) { started.current = true; void runPreview(); }
    return () => { mounted.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Focus follows the work, so Escape and Tab never leave the dialog. Before paint, or it could undo a quick Tab.
  useLayoutEffect(() => {
    if (stage.kind === "reading") cancelRef.current?.focus();
    else if (stage.kind === "applying") busyRef.current?.focus();
    else if (stage.kind === "problem") againRef.current?.focus();
    else headingRef.current?.focus();
  }, [stage.kind, confirming]);
  useEffect(() => { if (cancelling) busyRef.current?.focus(); }, [cancelling]);
  const wasExporting = useRef(false);
  useEffect(() => {
    if (exporting) dialogRef.current?.focus();
    else if (wasExporting.current) exportRef.current?.focus();
    wasExporting.current = exporting;
  }, [exporting]);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (stage.kind === "reading") cancelPreview();
      else if (!busy) onClose();
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const controls = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!controls.length) { event.preventDefault(); return; }
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  const again = <button ref={againRef} className="primary-button dialog-confirm" type="button" onClick={() => void runPreview()}>Choose the file again</button>;

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog rename-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={handleKeyDown}>
        <div className="workflow-dialog-heading">
          <div><h2 id={titleId}>{words.title}</h2></div>
          <button className="icon-button" type="button" aria-label={words.close} onClick={onClose} disabled={busy}><X size={17} /></button>
        </div>
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
        {restore && stage.kind !== "result" && <p className="rename-scope">{scopeText(restore)} Nothing else changes.</p>}

        {stage.kind === "reading" && <>
          <div ref={busyRef} className="rename-busy" tabIndex={-1}>
            <span className="progress-spinner" aria-hidden="true" />
            <span>{cancelling ? "Cancelling…" : progress > 0
              ? `Comparing the backup with the library… ${plural(progress, "item")} visited.`
              : "Choose a backup file. It is then compared with the library; nothing is written yet."}</span>
          </div>
          <div className="dialog-actions"><button ref={cancelRef} className="secondary-button" type="button" disabled={cancelling} onClick={cancelPreview}>Cancel</button></div>
        </>}

        {stage.kind === "applying" && (
          <div ref={busyRef} className="rename-busy" tabIndex={-1}>
            <span className="progress-spinner" aria-hidden="true" />
            <span>{words.doing}, then reading the library again. Controls are disabled until it finishes.</span>
          </div>
        )}

        {stage.kind === "problem" && <>
          <div className="dialog-error rename-notice" role="alert">
            {stage.status === "failed" && error ? <ErrorText error={error} />
              : stage.status === "failed" ? <span>{stage.during === "preview" ? "The backup could not be read." : `The ${words.noun} could not finish.`}</span>
              : stage.status === "discarded" ? <span>The library changed while the backup was compared with it. Nothing was written.</span>
              : <span>Another library operation is running, or no library is open. Nothing was written.</span>}
          </div>
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onClose}>Close</button>
            {again}
          </div>
        </>}

        {stage.kind === "review" && (stage.confirming
          ? <Confirm words={words} preview={stage.preview} looks={stage.looks} mode={mode} headingRef={headingRef}
              onBack={() => setStage({ ...stage, confirming: false })} onConfirm={() => void runImport(stage.preview[mode].previewId, looksChange(stage.looks, mode === "replace"))} />
          : <Review words={words} preview={stage.preview} looks={stage.looks} mode={mode} modeName={modeName} headingRef={headingRef} exportRef={exportRef} busy={exporting}
              error={error} exportedTo={exported ? exportedTo : null} onMode={setMode} onExport={() => void runExport()} onClose={onClose}
              onImport={() => setStage({ ...stage, confirming: true })} />)}

        {stage.kind === "result" && <>
          <Result words={words} result={stage.result} looks={stage.looks} headingRef={headingRef} />
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onClose}>Close</button>
            {(stage.result.error || stage.looks.error) && again}
          </div>
        </>}
      </section>
    </div>
  );
}

type HeadingRef = RefObject<HTMLHeadingElement | null>;

interface ReviewProps {
  words: Words;
  preview: BackupImportPreview;
  looks: LooksPlan;
  mode: Mode;
  modeName: string;
  headingRef: HeadingRef;
  exportRef: RefObject<HTMLButtonElement | null>;
  busy: boolean;
  error: AppError | null;
  exportedTo: string | null;
  onMode: (mode: Mode) => void;
  onExport: () => void;
  onImport: () => void;
  onClose: () => void;
}

function Review({ words, preview, looks, mode, modeName, headingRef, exportRef, busy, error, exportedTo, onMode, onExport, onImport, onClose }: ReviewProps) {
  const chosen = preview[mode];
  const nothing = preview.newItems.length === 0 && chosen.changed.length === 0 && !changesSettings(preview.settings, mode) && !hasLooks(looksChange(looks, mode === "replace"));
  const onlyReplace = preview.replace.changed.length > 0 ? "some items" : preview.settings.differing.length > 0 ? "some saved searches" : looks.differing.length > 0 ? "some tag colors" : null;
  return <>
    <section className="rename-review">
      <p>Backup of <strong>{preview.backupName}</strong>, exported {exportDate(preview.exportedAt)}<span className="rename-native-detail">{preview.backupRoot}</span></p>
      {preview.otherLibrary && <div className="bulk-warning"><span>This backup is of another library. Entries are matched by ID, then by path inside the library.</span></div>}
      {preview.unreadFolders.length > 0 && (
        <div className="bulk-warning">
          <span>Some folders of this library couldn't be read completely. An item that moved there isn't recognized, so its entry may go to another item at its old path.</span>
          <details className="import-list">
            <summary>Folders not read completely ({preview.unreadFolders.length})</summary>
            <PagedList label="Folders not read completely" noun="folders" items={preview.unreadFolders} render={(folder) => (
              <li key={folder}><span className="rename-path">{folder === "." ? "Library folder" : folder}</span></li>
            )} />
          </details>
        </div>
      )}
      <fieldset className="import-modes" disabled={busy}>
        <legend>When an item already has tags or notes</legend>
        <label><input type="radio" name={modeName} checked={mode === "keep"} onChange={() => onMode("keep")} />
          <span><strong>Keep and add</strong><span>Current tags stay and missing ones are added. Notes are filled in only where there are none.</span></span></label>
        <label><input type="radio" name={modeName} checked={mode === "replace"} onChange={() => onMode("replace")} />
          <span><strong>Replace</strong><span>Tags and notes become those in the backup.</span></span></label>
      </fieldset>
      <h3 ref={headingRef} tabIndex={-1}>What this {words.noun} changes</h3>
      <dl className="rename-counts">
        <div><dt>New</dt><dd>{preview.newItems.length}</dd></div>
        <div><dt>Changed</dt><dd>{chosen.changed.length}</dd></div>
        <div><dt>Up to date</dt><dd>{chosen.upToDate}</dd></div>
        <div><dt>Skipped</dt><dd>{preview.skipped.length}</dd></div>
      </dl>
      {nothing
        ? <p>Nothing to {words.noun}{mode === "keep" && onlyReplace ? ` in this mode. Replace would change ${onlyReplace}` : ""}.</p>
        : <p className="rename-scope">{chosen.sidecarCount > 0 ? `Writes ${plural(chosen.sidecarCount, "sidecar file")}.` : "Changes only this app's settings."} Files and folders themselves are not changed.</p>}
      {preview.newItems.length > 0 && (
        <details className="import-list">
          <summary>Items that get a new entry ({preview.newItems.length})</summary>
          <PagedList label="New items" noun="items" items={preview.newItems} render={(item) => (
            <li key={item.path}><span className="rename-path">{item.path}</span><em className="import-values">{describeValues(item.after)}</em></li>
          )} />
        </details>
      )}
      {chosen.changed.length > 0 && (
        <details className="import-list">
          <summary>Items that change ({chosen.changed.length})</summary>
          <PagedList key={mode} label="Changed items" noun="items" items={chosen.changed} render={(item) => <ChangedRow key={item.path} item={item} />} />
        </details>
      )}
      {preview.notInBackup.length > 0 && (
        <details className="import-list" open>
          <summary>Not in the backup, stays as it is ({preview.notInBackup.length})</summary>
          <PagedList label="Not in the backup" noun="items" items={preview.notInBackup} render={(path) => <li key={path}><span className="rename-path">{path}</span></li>} />
        </details>
      )}
      {preview.skipped.length > 0 && <SkippedSection skipped={preview.skipped} />}
      <SettingsSection settings={preview.settings} mode={mode} />
      <LooksSection looks={looks} mode={mode} />
    </section>
    {error && <div className="dialog-error rename-notice" role="alert"><ErrorText error={error} /></div>}
    {exportedTo && <p className="rename-note" role="status">Current metadata exported to {exportedTo}</p>}
    <div className="dialog-actions">
      <button ref={exportRef} className="secondary-button" type="button" disabled={busy} onClick={onExport}>Export current metadata first</button>
      <button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
      <button className="primary-button dialog-confirm" type="button" disabled={busy || nothing} onClick={onImport}>{words.verb}</button>
    </div>
  </>;
}

interface ConfirmProps { words: Words; preview: BackupImportPreview; looks: LooksPlan; mode: Mode; headingRef: HeadingRef; onBack: () => void; onConfirm: () => void }

function Confirm({ words, preview, looks, mode, headingRef, onBack, onConfirm }: ConfirmProps) {
  const added = preview.newItems.length;
  const changed = preview[mode].changed.length;
  const { newSearches, newCategories, differing } = preview.settings;
  const replaced = mode === "replace" ? [
    ...(changed > 0 ? [`the tags and notes of ${plural(changed, "item")}`] : []),
    ...(differing.length > 0 ? [`the filters of ${plural(differing.length, "saved search", "saved searches")}`] : []),
    ...(looks.differing.length > 0 ? [`the color of ${plural(looks.differing.length, "tag")}`] : []),
  ] : [];
  const replaces = replaced.length > 0;
  const adds = [
    ...(newSearches.length > 0 ? [`adds ${plural(newSearches.length, "saved search", "saved searches")}`] : []),
    ...(newCategories.length > 0 ? [`pins ${plural(newCategories.length, "category", "categories")}`] : []),
    ...(looks.newColors.length > 0 ? [`gives ${plural(looks.newColors.length, "tag")} a color`] : []),
    ...(looks.newFavorites.length > 0 ? [`adds ${plural(looks.newFavorites.length, "favorite folder")}`] : []),
    ...(looks.newGroups.length > 0 ? [`allows only one tag per item in ${plural(looks.newGroups.length, "group")}`] : []),
  ].join(", ").replace(/, ([^,]*)$/, " and $1");
  return <>
    <section className="rename-confirm">
      <h3 ref={headingRef} tabIndex={-1}>{replaces ? `${words.replace}?` : `${words.verb}?`}</h3>
      {added > 0 && <p>{plural(added, "item")} without an entry {added === 1 ? "gets" : "get"} the one from the backup.</p>}
      {adds && <p>{adds[0]!.toUpperCase() + adds.slice(1)}.</p>}
      {replaces
        ? <div className="bulk-warning"><span>This replaces {replaced.join(" and ")} with those in the backup. {UNDO_TEXT} What this {words.noun} adds would stay if you go back with such an export.</span></div>
        : <p>{changed > 0 && `${plural(changed, "item")} ${changed === 1 ? "gets" : "get"} information added from the backup. `}No tag or note is removed. {UNDO_TEXT}</p>}
    </section>
    <div className="dialog-actions">
      <button className="secondary-button" type="button" onClick={onBack}>Back</button>
      <button className="primary-button dialog-confirm" type="button" onClick={onConfirm}>{replaces ? words.replace : words.confirm}</button>
    </div>
  </>;
}

function Result({ words, result, looks, headingRef }: { words: Words; result: BackupImportResult; looks: LooksDone; headingRef: HeadingRef }) {
  const left = [...result.failed, ...result.unattempted];
  const { searches, categories, left: settingsLeft } = result.settings;
  const settings = [...settingsParts(searches, categories), ...looksParts(looks)];
  // An import of only searches or pins has no items to count.
  const imported = [...(result.written.length > 0 || settings.length === 0 ? [plural(result.written.length, "item")] : []), ...settings];
  return (
    <section className="rename-outcome">
      <h3 ref={headingRef} tabIndex={-1}>{`${words.verb} ${result.error || looks.error ? "not finished" : "complete"}`}</h3>
      <p>{imported.join(", ")} {words.done}.{left.length > 0 && ` ${plural(left.length, "item")} not ${words.done}.`}{settingsLeft && " Saved searches and pinned categories not imported."}{looks.left && (looks.error !== null && looks.colors + looks.folders + looks.groups > 0 ? " Not all settings of tags and folders imported." : " Settings of tags and folders not imported.")}</p>
      {looks.error && <div className="dialog-error rename-notice" role="alert"><span>{looks.error.replace(/[^.!?]$/, "$&.")}</span></div>}
      {result.error && (
        <div className="dialog-error rename-notice" role="alert">
          {result.failingSidecar && <span>Could not write <code>{result.failingSidecar}</code>.</span>}
          <ErrorText error={result.error} />
          <span>{words.doing} from the same file again continues with what is left.</span>
        </div>
      )}
      {left.length > 0 && (
        <details className="import-list">
          <summary>Items not {words.done} ({left.length})</summary>
          <PagedList label={`Items not ${words.done}`} noun="items" items={left} render={pathRow} />
        </details>
      )}
    </section>
  );
}
