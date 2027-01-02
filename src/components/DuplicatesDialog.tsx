import { useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { formatDate, formatSize } from "../catalog";
import { chooseOtherFolders, copiesOf, copyToKeep, folderCopies, leftOutTexts, lostText, noCopiesText, stayingCopies, tagAddition, wastedBytes, type Copies, type FolderCopies, type TagAddition } from "../duplicates";
import { parentFolder } from "../folderBrowse";
import { plural } from "../plural";
import type { ThumbnailApi } from "../thumbnailApi";
import { thumbnailKind } from "../thumbnails";
import type { Asset, DuplicateProgress, Duplicates } from "../types";
import { useTagColorAttribute } from "../tagColors";
import type { FindDuplicatesResult } from "../useLibrary";
import { FileThumbnail } from "./FileThumbnail";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

interface DuplicatesDialogProps {
  assetsById: ReadonlyMap<string, Asset>;
  /** Only the copies of this file, in the whole library; null for all groups. */
  chosenFile?: Asset | null;
  /** The open folder, or null in the library folder. */
  folder: Asset | null;
  /** The library is on a network or cloud drive. */
  onNetwork: boolean;
  /** Another dialog lies on top. */
  covered: boolean;
  thumbnails: ThumbnailApi;
  onSearch: (folderId: string, onProgress: (progress: DuplicateProgress) => void, assetId?: string) => Promise<FindDuplicatesResult>;
  onStop: () => void;
  onShow: (asset: Asset) => void;
  /** `keep`: one copy of each group that stays. `additions`: the tags such copies get first. */
  onDelete: (assets: Asset[], keep: string[], additions: TagAddition[]) => void;
  onClose: () => void;
}

type Stage =
  | { kind: "start"; message: string | null }
  | { kind: "searching"; progress: DuplicateProgress | null; stopping: boolean }
  | { kind: "result"; result: Duplicates };

const LIBRARY_FOLDER = "path:.";
const NO_GROUPS: Duplicates["groups"] = [];

export function DuplicatesDialog({ assetsById, chosenFile = null, folder, onNetwork, covered, thumbnails, onSearch, onStop, onShow, onDelete, onClose }: DuplicatesDialogProps) {
  const colorOf = useTagColorAttribute();
  const titleId = useId();
  const scopeName = useId();
  // One file is compared quickly; only where reading may take long or download files is it asked for first.
  const startsAtOnce = chosenFile !== null && !onNetwork;
  const started = useRef(false);
  const [scope, setScope] = useState(LIBRARY_FOLDER);
  const [stage, setStage] = useState<Stage>(() => startsAtOnce ? { kind: "searching", progress: null, stopping: false } : { kind: "start", message: null });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  /** Groups whose lost tags are not to be kept, by the ID of their first copy. */
  const [declined, setDeclined] = useState<ReadonlySet<string>>(new Set());
  const mounted = useRef(true);
  const mainButton = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);

  function close(): void {
    if (stage.kind === "searching") { closing.current = true; onStop(); }
    onClose();
  }
  const { dialogRef, onKeyDown } = useDialogKeys(false, close);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!startsAtOnce || started.current) return;
    started.current = true;
    void search();
    // Once, when it opens.
  }, []);
  // Each step has its own main button, and the one that had the focus is gone.
  useEffect(() => { if (!covered) mainButton.current?.focus(); }, [stage.kind, covered]);

  async function search(): Promise<void> {
    setChosen(new Set());
    setDeclined(new Set());
    setStage({ kind: "searching", progress: null, stopping: false });
    const outcome = await onSearch(scope, (progress) => {
      if (mounted.current) setStage((current) => current.kind === "searching" ? { ...current, progress } : current);
    }, ...(chosenFile ? [chosenFile.id] : []));
    if (!mounted.current || closing.current) return;
    if (outcome.status === "found") setStage({ kind: "result", result: outcome.result });
    else setStage({ kind: "start", message: outcome.status === "cancelled" ? "Search stopped. Nothing is shown, because only a part was compared." : outcome.status === "failed" ? outcome.error.message : "The search could not run. Wait for the scan to finish and try again." });
  }

  const groups = stage.kind === "result" ? stage.result.groups : NO_GROUPS;
  const copies = useMemo(() => copiesOf(groups, assetsById), [groups, assetsById]);
  const sameFolders = useMemo(() => chosenFile ? [] : folderCopies(groups, assetsById), [chosenFile, groups, assetsById]);
  const targets = useMemo(() => copies.flatMap(({ assets }) => assets.filter((asset) => chosen.has(asset.id))), [copies, chosen]);

  const put = (id: string, isIn: boolean) => (current: ReadonlySet<string>) => {
    const next = new Set(current);
    if (isIn) next.add(id); else next.delete(id);
    return next;
  };
  function chooseAllButOne(all: readonly Copies[]): void {
    setChosen((current) => {
      const next = new Set(current);
      for (const { assets } of all) {
        const stays = copyToKeep(assets);
        for (const asset of assets) if (asset === stays) next.delete(asset.id); else next.add(asset.id);
      }
      return next;
    });
  }

  function renderCopy(asset: Asset, assets: readonly Asset[]) {
    const last = !chosen.has(asset.id) && assets.every((other) => other === asset || chosen.has(other.id));
    const place = parentFolder(asset.relativePath) || "Library folder";
    return (
      <div className="duplicate-copy" key={asset.id}>
        <label title={last ? "One copy always stays" : asset.relativePath}>
          <input type="checkbox" checked={chosen.has(asset.id)} disabled={last} aria-label={`Delete ${asset.relativePath}`} onChange={(event) => setChosen(put(asset.id, event.target.checked))} />
          <span className="duplicate-name">
            <span>{asset.name}</span>
            <small>{asset.id === chosenFile?.id ? "Chosen file · " : ""}{place} · {formatDate(asset.modifiedAt)}{asset.notes?.trim() ? " · has notes" : ""}{last ? " · stays" : ""}</small>
            {asset.tags.length > 0 && <span className="duplicate-tags">{asset.tags.map((tag) => <span className="tag-chip" key={tag} {...colorOf(tag)}>{tag}</span>)}</span>}
          </span>
        </label>
        <button className="quiet-button" type="button" aria-label={`Show ${asset.relativePath} in its folder`} onClick={() => onShow(asset)}>Show in its folder</button>
      </div>
    );
  }

  /** Which tags and notes the choice in a group would lose, and the offer to keep the tags. */
  function renderLoss(assets: readonly Asset[]) {
    const key = assets[0]!.id;
    const addition = tagAddition(assets, chosen);
    const adds = addition !== null && !declined.has(key);
    const lost = lostText(assets, chosen, adds);
    return <>
      {addition && <label className="duplicate-adds"><input type="checkbox" checked={adds} onChange={(event) => setDeclined(put(key, !event.target.checked))} /> <span>Add to {addition.to.relativePath}: <strong>{addition.tags.join(", ")}</strong></span></label>}
      {lost && <p className="duplicate-lost" role="status">{lost}</p>}
    </>;
  }

  function renderFolders(same: FolderCopies) {
    return (
      <li key={same.folders[0]!.id}>
        <div className="duplicate-group-body">
          <div className="duplicate-group-heading"><strong>{plural(same.folders.length, "folder")} with the same {plural(same.files, "file")}, {formatSize(same.sizeBytes)} each</strong></div>
          {same.folders.map((folder) => (
            <div className="duplicate-folder" key={folder.id}>
              <span title={folder.relativePath}>{folder.relativePath}</span>
              <button className="quiet-button" type="button" aria-label={`Show ${folder.relativePath} in its folder`} onClick={() => onShow(folder)}>Show</button>
              <button className="quiet-button" type="button" aria-label={`Keep only the files in ${folder.relativePath}`} title="Choose the files in the other folders for deleting" onClick={() => setChosen((current) => chooseOtherFolders(current, copies, same, folder))}>Keep only this one</button>
            </div>
          ))}
        </div>
      </li>
    );
  }

  function renderGroup(group: Copies, index: number) {
    const { assets, sizeBytes } = group;
    return (
      <li key={assets[0]!.id}>
        <div className="duplicate-group" role="group" aria-label={`Group ${index + 1}: ${assets[0]!.name}`}>
          <CopiesPicture assets={assets} thumbnails={thumbnails} />
          <div className="duplicate-group-body">
            <div className="duplicate-group-heading"><strong>{plural(assets.length, "copy", "copies")} of {formatSize(sizeBytes)}</strong><button className="quiet-button" type="button" onClick={() => chooseAllButOne([group])}>Choose all but one</button></div>
            {assets.map((asset) => renderCopy(asset, assets))}
            {renderLoss(assets)}
          </div>
        </div>
      </li>
    );
  }

  const files = copies.reduce((sum, { assets }) => sum + assets.length, 0);
  const chosenBytes = targets.reduce((sum, asset) => sum + (asset.sizeBytes ?? 0), 0);
  const leftOut = stage.kind === "result" && !stage.result.chosenLeftOut ? leftOutTexts(stage.result) : [];

  return (
    <div className="dialog-backdrop" inert={covered ? true : undefined} onMouseDown={(event) => { if (event.target === event.currentTarget && stage.kind === "start") close(); }}>
      <section ref={dialogRef} className="workflow-dialog duplicates-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>{chosenFile ? `Copies of ${chosenFile.name}` : "Find duplicates"}</h2><p className="dialog-subtitle">{chosenFile ? "Files in this library with exactly the same contents, whatever their names." : "Files with exactly the same contents, whatever their names."}</p></div><button className="icon-button" type="button" aria-label="Close duplicates" onClick={close}><X size={17} /></button></div>

        {stage.kind === "start" && <>
          {stage.message && <div className="dialog-error" role="alert">{stage.message}</div>}
          {!chosenFile && <fieldset className="duplicates-scope">
            <legend>Look in</legend>
            <label><input type="radio" name={scopeName} checked={scope === LIBRARY_FOLDER} onChange={() => setScope(LIBRARY_FOLDER)} /> Whole library</label>
            {folder && <label><input type="radio" name={scopeName} checked={scope === folder.id} onChange={() => setScope(folder.id)} /> <span>This folder and below: {folder.relativePath}</span></label>}
          </fieldset>}
          <p className="dialog-hint duplicates-hint">{chosenFile ? "Only files of the same size are read." : "Only files that share their size with another one are read."} Nothing is changed.</p>
          {onNetwork && <div className="bulk-warning" role="note">This library is on a network or cloud drive. Reading its files can take long and may download files that are only online.</div>}
          <div className="dialog-actions"><button className="secondary-button" type="button" onClick={close}>Cancel</button><button ref={mainButton} className="primary-button" type="button" onClick={() => void search()}>Start</button></div>
        </>}

        {stage.kind === "searching" && <>
          <SearchProgress progress={stage.progress} stopping={stage.stopping} />
          <div className="dialog-actions"><button ref={mainButton} className="secondary-button" type="button" disabled={stage.stopping} onClick={() => { setStage({ ...stage, stopping: true }); onStop(); }}>Stop</button></div>
        </>}

        {stage.kind === "result" && <>
          <p className="duplicates-summary" role="status">
            {copies.length === 0 ? <strong>{chosenFile ? noCopiesText(chosenFile.name, stage.result) : "No duplicates found."}</strong> : <><strong>{chosenFile ? `${plural(files - 1, "copy", "copies")} found.` : `${plural(copies.length, "group")}, ${plural(files, "file")}.`}</strong> Up to {formatSize(wastedBytes(copies))} could be freed once the Trash / Recycle Bin is emptied.</>}
          </p>
          {sameFolders.length > 0 && <div className="duplicates-folders">
            <PagedList label="Folders with the same contents" noun="folder groups" items={sameFolders} render={renderFolders} />
            <p className="dialog-hint">Their files are also in the groups below. The choice is for files only, so the folders themselves stay.</p>
          </div>}
          {copies.length > 0 && <>
            <div className="duplicates-choices">{chosenFile && <CopiesPicture assets={copies[0]!.assets} thumbnails={thumbnails} />}{chosenFile
              ? <button className="secondary-button" type="button" onClick={() => setChosen(new Set(copies[0]!.assets.filter((asset) => asset.id !== chosenFile.id).map((asset) => asset.id)))}>Choose all others</button>
              : <button className="secondary-button" type="button" onClick={() => chooseAllButOne(copies)}>Choose all but one in every group</button>}<button className="quiet-button" type="button" disabled={targets.length === 0} onClick={() => setChosen(new Set())}>Clear choice</button></div>
            {chosenFile
              ? <><PagedList label={`Copies of ${chosenFile.name}`} noun="copies" items={copies[0]!.assets} render={(asset) => <li key={asset.id}>{renderCopy(asset, copies[0]!.assets)}</li>} />{renderLoss(copies[0]!.assets)}</>
              : <PagedList label="Groups of duplicates" noun="groups" items={copies} render={renderGroup} />}
          </>}
          {leftOut.length > 0 && <div className="duplicates-left-out">{leftOut.map((text) => <p key={text}>{text}</p>)}</div>}
          <div className="dialog-actions">
            <button ref={mainButton} className="secondary-button" type="button" onClick={close}>Close</button>
            {copies.length > 0 && <button className="danger-button" type="button" disabled={targets.length === 0} onClick={() => onDelete(targets, stayingCopies(copies, chosen), copies.flatMap(({ assets }) => declined.has(assets[0]!.id) ? [] : tagAddition(assets, chosen) ?? []))}>{targets.length === 0 ? "Delete…" : `Delete ${plural(targets.length, "item")} (${formatSize(chosenBytes)})…`}</button>}
          </div>
        </>}
      </section>
    </div>
  );
}

/** One picture for all copies, because their contents are the same. The first that can have one, since that goes by extension. */
function CopiesPicture({ assets, thumbnails }: { assets: readonly Asset[]; thumbnails: ThumbnailApi }) {
  const asset = assets.find((copy) => thumbnailKind(copy) !== null) ?? assets[0]!;
  return <div className="duplicate-picture" aria-hidden="true"><FileThumbnail asset={asset} thumbnails={thumbnails} iconSize={28} /></div>;
}

function SearchProgress({ progress, stopping }: { progress: DuplicateProgress | null; stopping: boolean }) {
  const { stage, doneBytes, totalBytes } = progress ?? { stage: "beginnings", doneBytes: 0, totalBytes: 0 };
  const text = stopping ? "Stopping…" : stage === "beginnings" ? "Reading the beginning of files with the same size" : "Comparing files that begin the same";
  return (
    <div className="duplicates-progress">
      <p role="status">{text}</p>
      <progress aria-label="Search progress" max={Math.max(totalBytes, 1)} value={Math.min(doneBytes, totalBytes)} />
      {totalBytes > 0 && <small>{formatSize(doneBytes)} of {formatSize(totalBytes)}</small>}
    </div>
  );
}
