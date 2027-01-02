import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRefreshScheduler } from "./backgroundRefresh";
import type { RefreshFinish, RefreshScheduler, RefreshStatus } from "./backgroundRefresh";
import type { LibraryClient } from "./native";
import { forgetDrop, nativeClient, toAppError } from "./native";
import { FOLDER_UNAVAILABLE_NATIVE } from "./refreshMessages";
import { followMoves, isInsideFolder } from "./folderBrowse";
import { isStaleMessage, isStaleRepairMessage, NOTES_ALSO_CHANGED } from "./staleMessages";
import { cleanupFailures, cleanupSuccesses, composeCleanupNotice, tagsLeftText } from "./cleanupNotice";
import type { CleanupMessage } from "./cleanupNotice";
import { decodeModelMesh } from "./modelMesh";
import { createThumbnailApi } from "./thumbnailApi";
import { ThumbnailStore } from "./thumbnails";
import type { ModelMesh } from "./modelMesh";
import type { DocumentPreview } from "./documentPreview";
import type { ModelFacts } from "./modelFacts";
import type { PrintFacts } from "./printFacts";
import { zipItemKind, type ZipContents, type ZipItem } from "./zipContents";
import type { InsideSubtitles, Subtitles } from "./subtitles";
import type { VideoSource } from "./videoSource";
import { deriveRenameMigration, normalizeRenameMapping } from "./tagRename";
import { sizeRange, trackUsage as sendUsageEvent } from "./usage";
import type { UsageEvent } from "./usage";
import { remainingRenameItems, sameFilters } from "./renameUndo";
import type { LeftOut, RenameChange, RenameUndo } from "./renameUndo";
import { planAddedUndo } from "./deleteUndo";
import type { NotesChangeRequest } from "./notesUndo";
import { planNewTags, planNotesCopy } from "./unpackItems";
import { remainingTagUndo, type TagChangeRequest, type TagUndo } from "./tagUndo";
import type { RenameRequest } from "./batchRename";
import type { RenameBlocker, RenameMappingError, RenameMigration } from "./tagRename";
import type { FileSource,
  AppError, AppTheme, Asset, AssetAction, AssetMoveResult, BackupImportPreview, BackupImportResult, BulkTagResult, ExportResult, LibraryState, PreviewResult, ProgramChoice, RenameApplyResult, RenameDiscardReason,
  AddedItem, ChosenKind, DropOutcome, DropPreview, DropResult, LibraryFoldersOutcome, LibraryMoveOutcome, LibraryMoveProgress, LibraryMoveResult, MoveFolder, ReconcileResult, DuplicateProgress, DuplicatesOutcome, RenameMapping, RenameMode, RenamePreview, RenamePreviewRequest, RenameTargetSummary, SavedSearch, ScanIssue, ScanProgress, ScanResult, SearchFilters, TagChange, UndoDeleteResult, UndoImportResult, UsageConsentResult, ValidationReport,
  RefreshOutcome, WatchArm, WatchDegradeReason, WatchSignal,
} from "./types";

const emptyState: LibraryState = { libraries: [], activeLibraryId: null };

/** Rows on screen while a scan runs, and when they are from. Read-only until the scan returns. */
export interface EarlierRows {
  /** `saved`: the catalog saved by the last committed scan, shown on opening a library. `previous`: the rows before a Rescan. */
  kind: "saved" | "previous";
  scannedAt: string | null;
}

/** Time source for the background refresh scheduler; tests pass a manual clock. */
export interface RefreshClock {
  now: () => number;
  setTimer: (callback: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

const browserClock: RefreshClock = {
  now: () => Date.now(),
  setTimer: (callback, ms) => setTimeout(callback, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** What an edit, bulk edit, delete or repair returns when a stale-row refresh replaced the list; App re-keys or closes. */
export interface StaleRefreshed {
  status: "stale-refreshed";
  asset?: Asset;
}

/** `refused`: nothing was changed, and `error` says why. `stale`: the library changed meanwhile. */
export type AssetMoveOutcome =
  | { status: "done"; result: AssetMoveResult }
  | { status: "refused"; error: AppError }
  | StaleRefreshed
  | { status: "stale" | "unavailable" };

/** `done` with an `error` in the result: only the returned items were changed. `refused`: nothing was changed. */
export type TagChangeOutcome =
  | { status: "done"; result: BulkTagResult; refreshed: boolean }
  | { status: "refused"; error: AppError }
  | StaleRefreshed
  | { status: "stale" | "unavailable" };

/**
 * `done` with an `error`: it stopped, and `rest` is what is still to undo. `tags` is null when no tag had to change.
 * `keptSearches` names saved searches that were edited after the rename and stay so. `refused`: nothing was changed.
 */
export type UndoTagRenameOutcome =
  | { status: "done"; tags: BulkTagResult | null; keptSearches: string[]; error: AppError | null; rest: RenameUndo | null }
  | { status: "refused"; error: AppError }
  | StaleRefreshed
  | { status: "stale" | "unavailable" };

/** `refused`: nothing was changed. */
export type NativeUndoOutcome<T> =
  | { status: "done"; result: T }
  | { status: "refused"; error: AppError }
  | { status: "stale" | "unavailable" };

/** `done` with an `error` or `withoutTags` in the result: it went only partly back. */
export type UndoDeleteOutcome = NativeUndoOutcome<UndoDeleteResult> & { tags?: AddedTagsUndone };
/** What became of the tags added before the Delete: `left` can be tried again, `leftOut` says why some stay. */
export interface AddedTagsUndone { left: TagUndo | null; leftOut: LeftOut[] }
/** `done` with an `error` or `leftAlone` in the result: it went only partly back. */
export type UndoImportOutcome = NativeUndoOutcome<UndoImportResult>;

/** Gets the rows a Delete moved, also one that stopped halfway, and the ID for its undo, if there is one. */
export type AssetsDeleted = (moved: Asset[], undoId: string | null) => void;

/** For duplicates: the copies that must still be there, and the tags some of them get before anything is deleted. */
export interface StayingCopies { keep: string[]; changes: TagChangeRequest[]; onAdded: TagsChanged }

/** Gets the rows from before a tag edit and the ones native returned, also for a bulk edit that stopped halfway. */
export type TagsChanged = (before: Asset[], after: Asset[]) => void;

/** Gets an item's row from before a notes edit and the one native returned. */
export type NotesSaved = (before: Asset, after: Asset) => void;

/** `refused`: nothing was changed, and `error` says why. `stale`: the library changed meanwhile. */
export type RestoreNotesOutcome =
  | { status: "done" }
  | { status: "refused"; error: AppError }
  | { status: "stale" | "unavailable" };

/** Gets what a tag rename wrote, also one that stopped halfway. */
export type TagsRenamed = (change: RenameChange) => void;

/** `folderId` is the row ID of the new folder. `refused`: nothing was changed. */
export type NewFolderOutcome =
  | { status: "done"; folderId: string }
  | { status: "refused"; error: AppError }
  | StaleRefreshed
  | { status: "stale" | "unavailable" };

/** `gone`: the folder to make it in is no longer there. */
export type NewMoveFolderOutcome =
  | { status: "done"; folder: MoveFolder }
  | { status: "refused"; error: AppError }
  | { status: "gone" }
  | { status: "stale" | "unavailable" };

/** `cancelled` and `refused`: nothing was changed. */
export type LibraryMoveRun =
  | { status: "done"; result: LibraryMoveResult }
  | { status: "cancelled" }
  | { status: "refused"; error: AppError }
  | StaleRefreshed
  | { status: "stale" | "unavailable" };

export type MoveFoldersResult = LibraryFoldersOutcome | { status: "failed"; error: AppError } | { status: "stale" | "unavailable" };

export type PreviewDropOutcome = DropPreview | { status: "failed"; error: AppError } | { status: "stale" | "unavailable" };

/** `assets` are the rows after it, or null when the list could not be read again. `notSaved` says why a new item lacks the entered tags, or the tags or notes of its ZIP. */
export type AddDroppedOutcome =
  | { status: "done"; result: DropResult; assets: Asset[] | null; notSaved?: string }
  | { status: "cancelled" }
  | { status: "refused"; error: AppError }
  | StaleRefreshed
  | { status: "stale" | "unavailable" };

export type FindDuplicatesResult = DuplicatesOutcome | { status: "failed"; error: AppError } | { status: "stale" | "unavailable" };

const withRows = (rows: readonly Asset[], saved: readonly Asset[]): Asset[] => { const byId = new Map(saved.map((row) => [row.id, row])); return rows.map((row) => byId.get(row.id) ?? row); };
const tagChanges = (changes: readonly TagChangeRequest[]): TagChange[] => changes.map(({ asset, addTags, removeTags }) => ({ assetId: asset.id, expectedRevision: asset.metadataRevision!, addTags, removeTags }));

const CHANGED_ONE = "This item changed outside the app. The list is updated; try again.";
const CHANGED_SOME = "Some items changed outside the app. The list is updated; try again.";
const CHANGED_FOLDER = "This folder changed outside the app. The list is updated; try again.";
const ENTRY_CHANGED = "This entry has changed. The list is updated.";
const FOLDER_UNAVAILABLE = "Library folder unavailable, showing last scan";
const CHECK_FAILED = "Couldn't check for changes, showing last scan";
/** Shortest gap between re-arms after the library folder could not be read. */
const FOLDER_REARM_MS = 60_000;
/**
 * Longest wait for an earlier watch arm before arming again. Native hands out tokens at command start, so after this an
 * arm that hung on a dead volume holds the lower token and can no longer replace the newer one.
 */
const ARM_WAIT_MS = 10_000;

/** Exhaustive on purpose: a new AssetAction must be mapped here, or type checking fails. */
function actionUsageEvent(action: AssetAction): UsageEvent {
  switch (action) {
    case "open": return { name: "asset_open" };
    case "reveal": return { name: "asset_reveal" };
    case "copyFullPath":
    case "copyRelativePath": return { name: "path_copy" };
    default: {
      const unmapped: never = action;
      return unmapped;
    }
  }
}

export interface RenamePreviewInput {
  mode: RenameMode;
  /** Raw names as typed; native normalizes them and must agree with the mapping this hook derives. */
  source: string;
  destination: string;
  /** Filters the user currently has applied. The query is captured here for the completion compare-and-set. */
  activeFilters: SearchFilters;
}

/** Access to the session-owned active query. The hook reads it again at completion and writes only if unchanged. */
export interface ActiveQueryBinding {
  read: () => string;
  write: (query: string) => void;
}

export type RenamePreviewResult =
  | { status: "ready"; preview: RenamePreview; migration: RenameMigration }
  | { status: "cancelled" }
  | { status: "discarded"; reason: RenameDiscardReason }
  | { status: "invalid"; error: RenameMappingError }
  | { status: "blocked"; blockers: RenameBlocker[] }
  /** Another native operation is running, no desktop library is active or there is no matching preview. */
  | { status: "unavailable" }
  /** The library, generation or component changed while the request ran; nothing was applied. */
  | { status: "stale" }
  /** A native or validation error was recorded in the hook error state. */
  | { status: "failed" };

export type RenameApplyHookResult =
  /** `pinFailure` explains a rename that saved everything except moving the category's pin to the new name. */
  | { status: "applied"; result: RenameApplyResult; queryUpdated: boolean; pinFailure?: string }
  | { status: "unavailable" }
  | { status: "stale" }
  | { status: "failed" };

export type BackupImportPreviewResult =
  | { status: "ready"; preview: BackupImportPreview }
  /** The file picker was closed without a choice. */
  | { status: "closed" }
  | { status: "cancelled" }
  /** The library changed while the preview was made. */
  | { status: "discarded" }
  | { status: "unavailable" }
  | { status: "stale" }
  /** The reason is in the hook error state. */
  | { status: "failed" };

export type BackupImportApplyResult =
  /** Also when only part of it was written: `result.error` then says why. */
  | { status: "applied"; result: BackupImportResult }
  | { status: "unavailable" }
  | { status: "stale" }
  | { status: "failed" };

interface PendingRename {
  previewId: string;
  libraryId: string;
  mapping: RenameMapping;
  targets: RenameTargetSummary[];
  /** The targets' rows as the preview read them. */
  before: Asset[];
  migration: RenameMigration;
}

interface ActiveRename {
  kind: "preview" | "apply";
  libraryId: string;
  scanId: string;
  cancelled: boolean;
}

function meshFrom(bytes: ArrayBuffer): ModelMesh {
  try {
    return decodeModelMesh(bytes);
  } catch {
    throw { message: "This model could not be shown.", path: null, details: null } satisfies AppError;
  }
}

function renameFailure(message: string): never {
  throw new Error(message);
}

function sameMapping(left: RenameMapping, right: RenameMapping): boolean {
  return left.mode === right.mode && left.source === right.source && left.destination === right.destination;
}

function uniqueBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T> {
  const map = new Map(items.map((item) => [key(item), item]));
  if (map.size !== items.length) renameFailure("Rename response repeated a row.");
  return map;
}

/** Throws unless a native preview is exactly the response to `request`. */
function validateRenamePreview(preview: RenamePreview, request: RenamePreviewRequest): void {
  if (typeof preview.previewId !== "string" || preview.previewId === "") renameFailure("Rename preview has no preview ID.");
  if (preview.libraryId !== request.libraryId || preview.scanId !== request.scanId) renameFailure("Rename preview did not match the requested library.");
  if (preview.scan.libraryId !== request.libraryId || preview.scan.scanId !== request.scanId) renameFailure("Rename preview catalog did not match the requested scan.");
  if (!sameMapping(preview.mapping, request.normalizedMapping)) renameFailure("Rename preview did not match the requested mapping.");
  const rows = uniqueBy(preview.scan.assets, (asset) => asset.id);
  for (const target of uniqueBy(preview.targets, (item) => item.assetId).values()) {
    const row = rows.get(target.assetId);
    if (!row || row.relativePath !== target.relativePath || row.kind !== target.kind) renameFailure("Rename preview target did not match the preview catalog.");
  }
  if (preview.savedSearchUpdateCount !== request.savedSearchReplacements.length) renameFailure("Rename preview did not bind the requested saved searches.");
}

/** Throws unless a native apply result is internally consistent and answers the preview that was applied. */
function validateRenameApply(result: RenameApplyResult, pending: PendingRename, currentSearches: readonly SavedSearch[]): void {
  if (result.previewId !== pending.previewId || result.libraryId !== pending.libraryId) renameFailure("Rename result did not match the applied preview.");
  if (!sameMapping(result.mapping, pending.mapping)) renameFailure("Rename result did not match the previewed mapping.");
  const requested = uniqueBy(pending.targets, (target) => target.assetId);
  const seen = new Set<string>();
  const claim = (assetId: string, relativePath: string, kind: string): void => {
    const target = requested.get(assetId);
    if (!target || target.relativePath !== relativePath || target.kind !== kind) renameFailure("Rename result named a row that was not requested.");
    if (seen.has(assetId)) renameFailure("Rename result placed a row in more than one partition.");
    seen.add(assetId);
  };
  for (const asset of result.committed) claim(asset.id, asset.relativePath, asset.kind);
  for (const target of result.failed) claim(target.assetId, target.relativePath, target.kind);
  for (const target of result.unattempted) claim(target.assetId, target.relativePath, target.kind);
  if (seen.size !== requested.size) renameFailure("Rename result omitted requested rows.");

  const unapplied = result.failed.length + result.unattempted.length;
  switch (result.outcome) {
    case "complete":
      if (unapplied > 0 || result.error !== null || !result.queryMigrated) renameFailure("Rename result outcome contradicted its rows.");
      break;
    case "partial":
      if (unapplied === 0 || result.queryMigrated) renameFailure("Rename result outcome contradicted its rows.");
      break;
    case "settings-failed":
      if (unapplied > 0 || result.error === null || result.queryMigrated) renameFailure("Rename result outcome contradicted its rows.");
      break;
    default:
      renameFailure("Rename result has an unknown outcome.");
  }

  const known = new Set(currentSearches.filter((search) => search.libraryId === pending.libraryId).map((search) => search.id));
  const returned = new Set<string>();
  for (const search of result.savedSearches) {
    if (search.libraryId !== pending.libraryId || !known.has(search.id) || returned.has(search.id)) renameFailure("Rename result named a saved search outside the active library.");
    returned.add(search.id);
  }
}

export function useLibrary(client: LibraryClient = nativeClient, clock: RefreshClock = browserClock) {
  const [state, setState] = useState<LibraryState>(emptyState);
  /** Rows shown while a scan runs: the saved catalog of a library just opened, or the rows before a Rescan. */
  const [earlierRows, setEarlierRows] = useState<EarlierRows | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [issues, setIssues] = useState<ScanIssue[]>([]);
  const [loading, setLoading] = useState(client.isDesktop);
  const [scanning, setScanning] = useState(false);
  const [scanStopped, setScanStopped] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<AppError | null>(null);
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [editingNotesAssetId, setEditingNotesAssetId] = useState<string | null>(null);
  const [bulkEditing, setBulkEditing] = useState(false);
  const [savingSearch, setSavingSearch] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [savingUsage, setSavingUsage] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState(false);
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [renamePreviewing, setRenamePreviewing] = useState(false);
  const [renameApplying, setRenameApplying] = useState(false);
  const [renameProgress, setRenameProgress] = useState(0);
  const [importPreviewing, setImportPreviewing] = useState(false);
  const [importApplying, setImportApplying] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  /** The duplicate search native is working on, so it can be stopped. */
  /** The running work with another library: reading its folders, a move to it, or the undo of one. */
  const activeLibraryMove = useRef<{ libraryId: string; runId: string; cancelled: boolean } | null>(null);
  const activeSearch = useRef<{ libraryId: string; searchId: string; cancelled: boolean } | null>(null);
  /** The backup preview native is working on, so it can be stopped. */
  const activeImport = useRef<{ libraryId: string; scanId: string; cancelled: boolean } | null>(null);
  const [refreshProblem, setRefreshProblem] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<RefreshStatus>("live");
  const [liveReason, setLiveReason] = useState<WatchDegradeReason | null>(null);
  const [paused, setPausedState] = useState(false);
  /** A due refresh is waiting only on a block (an edit, dialog, menu or operation). */
  const [refreshHeld, setRefreshHeld] = useState(false);
  const [refreshVisible, setRefreshVisibleState] = useState(true);
  /** The same, for code that runs between renders. */
  const windowVisible = useRef(true);
  /** Bumped to tear down and re-arm the library watch. */
  const [armRequest, setArmRequest] = useState(0);
  const scanBusy = useRef(false);
  const activeScan = useRef<{ libraryId: string; scanId: string; cancelled: boolean } | null>(null);
  const mounted = useRef(false);
  const stateRef = useRef(emptyState);
  const scanGeneration = useRef(0);
  const operation = useRef(false);
  /** Last decoded model mesh, and the model request in flight; one each, keyed by library, row, mtime and size. */
  const modelCache = useRef<{ key: string; mesh: ModelMesh } | null>(null);
  const thumbnailStore = useRef<ThumbnailStore | null>(null);
  if (thumbnailStore.current === null) thumbnailStore.current = new ThumbnailStore();
  const modelRequest = useRef<{ key: string; promise: Promise<ModelMesh | null> } | null>(null);
  /** The same for a PDF's bytes and an Office file's text preview. */
  const pdfCache = useRef<{ key: string; value: ArrayBuffer } | null>(null);
  const pdfRequest = useRef<{ key: string; promise: Promise<ArrayBuffer | null> } | null>(null);
  const documentCache = useRef<{ key: string; value: DocumentPreview } | null>(null);
  const documentRequest = useRef<{ key: string; promise: Promise<DocumentPreview | null> } | null>(null);
  const zipCache = useRef<{ key: string; value: ZipContents } | null>(null);
  const modelFactsCache = useRef<{ key: string; value: ModelFacts } | null>(null);
  const modelFactsRequest = useRef<{ key: string; promise: Promise<ModelFacts | null> } | null>(null);
  const printCache = useRef<{ key: string; value: PrintFacts } | null>(null);
  const printRequest = useRef<{ key: string; promise: Promise<PrintFacts | null> } | null>(null);
  const zipRequest = useRef<{ key: string; promise: Promise<ZipContents | null> } | null>(null);
  const videoCache = useRef<{ key: string; value: VideoSource } | null>(null);
  const videoRequest = useRef<{ key: string; promise: Promise<VideoSource | null> } | null>(null);
  const activeRename = useRef<ActiveRename | null>(null);
  const pendingRename = useRef<PendingRename | null>(null);
  /** Guards only `setUsageConsent`; deliberately independent of `operation`, `scanBusy` and `loading`. */
  const usageSaving = useRef(false);
  /** Libraries whose first completed scan this launch was already counted for `library_scanned`. */
  const scannedLibraries = useRef(new Set<string>());
  /** Bumped whenever an operation, scan, Stop or library switch starts; a refresh result from an older epoch is dropped. */
  const operationEpoch = useRef(0);
  /** `catalogToken` of the rows shown, sent so native can answer "unchanged"; null forces a full result. */
  const appliedToken = useRef<string | null>(null);
  const activeRefresh = useRef<{ libraryId: string; scanId: string; cancelled: boolean } | null>(null);
  const refreshDone = useRef<Promise<void> | null>(null);
  /** App's synchronous blocked check (dialogs, menus, drafts), read at start and again before applying. */
  const getRefreshBlocked = useRef<() => boolean>(() => false);
  const refreshBlocked = useRef(false);
  const pausedRef = useRef(false);
  /** The error a failed manual scan set, so a later successful refresh can clear exactly that one. */
  const scanError = useRef<{ libraryId: string; error: AppError } | null>(null);
  const rowCount = useRef(0);
  const scheduler = useRef<RefreshScheduler | null>(null);
  /** What cleanup did and failed to do, as shown beside Last scan. */
  const [cleanupSuccess, setCleanupSuccess] = useState<CleanupMessage | null>(null);
  const [cleanupFailure, setCleanupFailure] = useState<CleanupMessage | null>(null);
  /** Kept back until the refresh after the run has applied its rows. */
  const heldSuccess = useRef<CleanupMessage | null>(null);
  const heldFailure = useRef<{ key: string; message: CleanupMessage } | null>(null);
  /** The failure already shown, so the same one is not announced again. */
  const shownFailure = useRef<string | null>(null);
  const refreshQuietlyRef = useRef<() => Promise<void>>(async () => {});
  /** Why the current watch is degraded (null when healthy), for re-arm decisions. */
  const degradedReason = useRef<WatchDegradeReason | null>(null);
  /** Set when a refresh or manual scan could not read the library folder; the next success re-arms the watch. */
  const folderFailureSeen = useRef(false);
  const lastFolderRearm = useRef<number | null>(null);
  /** The latest watch arm; each arm waits for it (up to ARM_WAIT_MS) so native sees arms in request order. */
  const armChain = useRef<Promise<void>>(Promise.resolve());

  const beginOperation = () => {
    operation.current = true;
    operationEpoch.current += 1;
  };
  /** Releases the operation lock and lets a refresh that waited on it start. */
  const endOperation = () => {
    operation.current = false;
    scheduler.current?.unblocked();
  };
  const setRefreshPaused = (value: boolean) => {
    pausedRef.current = value;
    scheduler.current?.setPaused(value);
    setPausedState(value);
  };
  const showRefreshProblem = (value: string | null) => {
    setRefreshProblem(value);
  };
  /**
   * After a refresh or manual scan read the folder again following a folder failure: re-arms the watch, at most once per
   * FOLDER_REARM_MS (a throttled re-arm stays due). Returns whether a folder failure was pending.
   */
  const rearmAfterFolderFailure = (): boolean => {
    if (!folderFailureSeen.current) return false;
    // notify can't report every dead watch (a Windows root delete or rename can go silent), so re-arm whatever the reason.
    const now = clock.now();
    if (lastFolderRearm.current === null || now - lastFolderRearm.current >= FOLDER_REARM_MS) {
      lastFolderRearm.current = now;
      folderFailureSeen.current = false;
      setArmRequest((count) => count + 1);
    }
    return true;
  };
  /** After a refresh that completed a check: clears the notice and re-arms the watch when that may help. */
  const afterRefreshSuccess = () => {
    showRefreshProblem(null);
    if (rearmAfterFolderFailure()) return;
    const reason = degradedReason.current;
    if (reason && scheduler.current?.rearmDue(reason)) setArmRequest((count) => count + 1);
  };
  const cancelActiveRefresh = () => {
    const running = activeRefresh.current;
    if (!running || running.cancelled) return;
    running.cancelled = true;
    // Best effort: a result that still arrives is dropped by the epoch and blocked checks.
    void client.cancelScan(running.libraryId, running.scanId).catch(() => {});
  };

  useEffect(() => { rowCount.current = assets.length; }, [assets]);

  useEffect(() => {
    const created = createRefreshScheduler({
      now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
      start: () => { void refreshQuietlyRef.current(); },
      isBlocked: () => operation.current || scanBusy.current || refreshBlocked.current || getRefreshBlocked.current(),
      onStatus: (status) => {
        if (!mounted.current) return;
        setLiveStatus(status);
        if (status === "live") setLiveReason(null);
      },
      onHeld: (held) => { if (mounted.current) setRefreshHeld(held); },
    });
    created.setPaused(pausedRef.current);
    scheduler.current = created;
    return () => {
      created.dispose();
      if (scheduler.current === created) scheduler.current = null;
    };
  }, [clock]);

  const trackUsage = useCallback((event: UsageEvent): void => sendUsageEvent(client, event), [client]);

  /** Shows refreshed rows. Never touches scanning, progress, validation or usage. */
  const applyRefreshRows = useCallback((result: ScanResult, libraryId: string, committed: boolean) => {
    setAssets(result.assets);
    setIssues(result.issues);
    appliedToken.current = result.catalogToken;
    if (committed) {
      const next = { ...stateRef.current, libraries: stateRef.current.libraries.map((library) => library.id === libraryId ? { ...library, assetCount: result.assets.length, lastScanAt: result.scannedAt } : library) };
      stateRef.current = next;
      setState(next);
    }
    const failedScan = scanError.current;
    if (failedScan?.libraryId === libraryId) {
      scanError.current = null;
      setError((current) => current === failedScan.error ? null : current);
    }
  }, []);

  const clearCleanupFailure = useCallback(() => {
    heldFailure.current = null;
    shownFailure.current = null;
    setCleanupFailure(null);
  }, []);
  /** A manual scan, or a saved edit: what is on screen is old news. A shown failure stays remembered. */
  const dismissCleanupNotice = useCallback(() => {
    setCleanupSuccess(null);
    setCleanupFailure(null);
  }, []);
  /** Native's word on when cleanup has something to do; absent means nothing is waiting, failures included. */
  const noteWaiting = useCallback((ms: number | undefined) => {
    scheduler.current?.reconcileDue(ms ?? null);
    if (ms === undefined) clearCleanupFailure();
  }, [clearCleanupFailure]);
  const showCleanupFailure = useCallback((failure: { key: string; message: CleanupMessage }) => {
    shownFailure.current = failure.key;
    setCleanupFailure(failure.message);
  }, []);
  const noteCleanup = useCallback((run: ReconcileResult, libraryName: string) => {
    const at = clock.now();
    const done = cleanupSuccesses(run, libraryName);
    if (done.length > 0) heldSuccess.current = { at, lines: done };
    const failed = cleanupFailures(run, libraryName);
    if (failed.length === 0) { clearCleanupFailure(); return; }
    const key = JSON.stringify([run.failedWrites.first?.path, failed.map((item) => item.text)]);
    if (key === shownFailure.current) { heldFailure.current = null; return; }
    const failure = { key, message: { at, lines: failed } };
    // Beside a success it waits with it; alone there is no refresh to wait for.
    if (heldSuccess.current) heldFailure.current = failure;
    else showCleanupFailure(failure);
  }, [clock, clearCleanupFailure, showCleanupFailure]);
  const showHeldCleanup = useCallback(() => {
    const done = heldSuccess.current;
    const failure = heldFailure.current;
    heldSuccess.current = null;
    heldFailure.current = null;
    if (done) setCleanupSuccess(done);
    if (failure) showCleanupFailure(failure);
  }, [showCleanupFailure]);

  /** One background refresh, started by the scheduler; reports its outcome back to it whatever happens. */
  const refreshQuietly = useCallback(async () => {
    let outcome: RefreshFinish = "unchanged";
    /** Cleanup changed sidecars, so the rows need one more refresh. */
    let followUp = false;
    let request: { libraryId: string; scanId: string; cancelled: boolean } | null = null;
    let settle!: () => void;
    const done = new Promise<void>((resolve) => { settle = resolve; });
    refreshDone.current = done;
    try {
      const libraryId = stateRef.current.activeLibraryId;
      if (!client.isDesktop || !libraryId) { setRefreshPaused(true); return; }
      if (operation.current || scanBusy.current || refreshBlocked.current || getRefreshBlocked.current()) { outcome = "stale"; return; }
      const epoch = operationEpoch.current;
      const sent = appliedToken.current;
      request = { libraryId, scanId: crypto.randomUUID(), cancelled: false };
      activeRefresh.current = request;
      const reply = await client.refresh(libraryId, request.scanId, sent);
      outcome = reply.status;
      if (!mounted.current || stateRef.current.activeLibraryId !== libraryId) return;
      if (reply.status === "changed") {
        const fresh = reply.result;
        if (!fresh || fresh.libraryId !== libraryId || fresh.scanId !== request.scanId) throw new Error("Refresh response did not match the requested library.");
        if (!request.cancelled && operationEpoch.current === epoch && !refreshBlocked.current && !getRefreshBlocked.current()) {
          applyRefreshRows(fresh, libraryId, reply.committed);
        } else {
          // Dropped: the next refresh must send no token so native returns the rows again, unless a scan or edit has
          // since replaced the token (compare-and-set).
          if (appliedToken.current === sent) appliedToken.current = null;
          outcome = "stale";
        }
      }
      if (reply.status !== "changed" && reply.status !== "unchanged") return;
      afterRefreshSuccess();
      if (reply.reconcileInMs !== 0) noteWaiting(reply.reconcileInMs);
      // The rows now include what the last run wrote, unless this result was dropped.
      if (outcome !== "stale") showHeldCleanup();
      if (reply.reconcileInMs !== 0) return;
      // Cleanup writes sidecars, so it starts only where a refresh could. Otherwise it waits until unblocked and visible.
      if (request.cancelled || !windowVisible.current || operationEpoch.current !== epoch || operation.current || scanBusy.current || refreshBlocked.current || getRefreshBlocked.current()) {
        noteWaiting(0);
        return;
      }
      scheduler.current?.reconcileDue(null);
      // Registered like a refresh, so whatever cancels a refresh stops the run too.
      request = { libraryId, scanId: crypto.randomUUID(), cancelled: false };
      activeRefresh.current = request;
      try {
        const run = await client.reconcileMissing(libraryId, request.scanId);
        // No blocked check here: what the run wrote is done, whatever opened meanwhile.
        if (!mounted.current || stateRef.current.activeLibraryId !== libraryId) return;
        if (run.status === "cancelled") noteWaiting(0);
        noteCleanup(run, stateRef.current.libraries.find((library) => library.id === libraryId)?.name ?? "");
        followUp = run.moved.count + run.removed.count + run.restored.count > 0;
      } catch {
        // Cleanup is extra: the check itself succeeded, and a later one plans again.
      }
    } catch (failure) {
      outcome = "error";
      const libraryId = request?.libraryId;
      if (mounted.current && libraryId && stateRef.current.activeLibraryId === libraryId) {
        const folderFailed = toAppError(failure).message === FOLDER_UNAVAILABLE_NATIVE;
        if (folderFailed) folderFailureSeen.current = true;
        if (rowCount.current > 0) showRefreshProblem(folderFailed ? FOLDER_UNAVAILABLE : CHECK_FAILED);
      }
    } finally {
      if (request && activeRefresh.current === request) activeRefresh.current = null;
      if (refreshDone.current === done) refreshDone.current = null;
      settle();
      scheduler.current?.finished(outcome);
      if (followUp) scheduler.current?.nudge();
    }
  }, [client, applyRefreshRows, noteWaiting, noteCleanup, showHeldCleanup]);
  refreshQuietlyRef.current = refreshQuietly;

  /**
   * Refreshes once (no token) inside a running operation and shows the rows if they changed, after `onFresh`. Returns
   * the refreshed result, or null after nudging the scheduler.
   */
  const refreshInOperation = useCallback(async (libraryId: string, onFresh?: (refreshed: ScanResult) => void): Promise<ScanResult | null> => {
    const scanId = crypto.randomUUID();
    let reply: RefreshOutcome | null = null;
    try {
      reply = await client.refresh(libraryId, scanId, null);
    } catch {
      // Whatever the operation itself reported stays; the scheduler retries on its own.
    }
    if (reply) {
      if (!mounted.current || stateRef.current.activeLibraryId !== libraryId) return null;
      if (reply.status === "changed" || reply.status === "unchanged") noteWaiting(reply.reconcileInMs);
      const fresh = reply.result;
      if (reply.status === "changed" && fresh && fresh.libraryId === libraryId && fresh.scanId === scanId) {
        onFresh?.(fresh);
        // Part of the operation: no blocked check, and scanGeneration stays so the operation's guard still holds.
        applyRefreshRows(fresh, libraryId, reply.committed);
        return fresh;
      }
    }
    scheduler.current?.nudge();
    return null;
  }, [client, applyRefreshRows, noteWaiting]);
  /** For an operation that failed with a native "rescan before…" error: refreshes once and shows `describe`'s message with the new rows. */
  const recoverStale = useCallback(async (libraryId: string, message: string | null | undefined, describe: (refreshed: ScanResult) => AppError, isStale: (message: string | null | undefined) => boolean = isStaleMessage): Promise<ScanResult | null> => (
    isStale(message) ? refreshInOperation(libraryId, (fresh) => setError(describe(fresh))) : null
  ), [refreshInOperation]);

  /**
   * Scans the active library. A library just opened (start-up or a switch) shows its saved catalog, if any, until the
   * scan returns; a Rescan (`keepRows`) keeps the rows already shown. Either way the rows are read-only meanwhile,
   * because the UI is busy while `scanning`, and they are replaced by the scan's rows or cleared if it fails or stops.
   */
  const scan = useCallback(async (libraryId: string, keepRows = false) => {
    const generation = ++scanGeneration.current;
    const scanId = crypto.randomUUID();
    const request = { libraryId, scanId, cancelled: false };
    activeScan.current = request;
    const current = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId && activeScan.current === request;
    cancelActiveRefresh();
    operationEpoch.current += 1;
    showRefreshProblem(null);
    scanError.current = null;
    const seqAtStart = scheduler.current?.manualScanStarted() ?? 0;
    const keep = keepRows && rowCount.current > 0;
    if (!keep) {
      setAssets([]);
      setIssues([]);
    }
    const shownAt = stateRef.current.libraries.find((library) => library.id === libraryId)?.lastScanAt ?? null;
    setEarlierRows(keep ? { kind: "previous", scannedAt: shownAt } : null);
    setProgress(0);
    setScanning(true);
    setScanStopped(false);
    scanBusy.current = true;
    // Unpause only once the scan holds `scanBusy`, so no refresh starts beside it.
    setRefreshPaused(false);
    setError(null);
    setValidation(null);
    let settled = false;
    const clearEarlierRows = () => {
      setAssets([]);
      setIssues([]);
      setEarlierRows(null);
    };
    try {
      const scanned = client.scan(libraryId, scanId, (update) => {
        if (current() && update.libraryId === libraryId && update.scanId === scanId) setProgress(update.visited);
      });
      if (!keep) {
        // Read beside the scan, never before it: the scan starts at once, and the saved rows show only until it ends.
        void client.loadSavedCatalog(libraryId).then((saved) => {
          if (settled || !current() || request.cancelled || !saved || saved.libraryId !== libraryId) return;
          setAssets(saved.assets);
          setIssues(saved.issues);
          setEarlierRows({ kind: "saved", scannedAt: saved.scannedAt });
        }).catch(() => {});
      }
      const result = await scanned;
      settled = true;
      if (!current() || request.cancelled) return;
      if (result === null) { clearEarlierRows(); setScanStopped(true); return; }
      if (result.libraryId !== libraryId || result.scanId !== scanId) throw new Error("Scan response did not match the requested library.");
      setAssets(result.assets);
      setIssues(result.issues);
      setEarlierRows(null);
      setProgress(result.assets.length);
      appliedToken.current = result.catalogToken;
      scheduler.current?.manualScanSucceeded(seqAtStart);
      noteWaiting(result.reconcileInMs);
      rearmAfterFolderFailure();
      const updated = {
        ...stateRef.current,
        libraries: stateRef.current.libraries.map((library) => library.id === libraryId
          ? { ...library, assetCount: result.assets.length, lastScanAt: result.scannedAt } : library),
      };
      stateRef.current = updated;
      setState(updated);
      // Only an effective "granted" consumes the once-per-launch slot, so a later opt-in still reports one scan.
      if (stateRef.current.usage?.consent === "granted" && !scannedLibraries.current.has(libraryId)) {
        scannedLibraries.current.add(libraryId);
        trackUsage({ name: "library_scanned", size_range: sizeRange(result.assets.length) });
      }
    } catch (failure) {
      settled = true;
      if (current()) {
        const failed = toAppError(failure);
        clearEarlierRows();
        appliedToken.current = null;
        if (failed.message === FOLDER_UNAVAILABLE_NATIVE) folderFailureSeen.current = true;
        scanError.current = { libraryId, error: failed };
        setError(failed);
      }
    } finally {
      settled = true;
      if (current()) {
        activeScan.current = null;
        setScanning(false);
        scanBusy.current = false;
        scheduler.current?.unblocked();
      }
    }
  }, [client, trackUsage, noteWaiting]);

  const cancelScan = useCallback(async () => {
    const scan = activeScan.current;
    if (!client.isDesktop || !scan || scan.cancelled) return false;
    scan.cancelled = true;
    const generation = ++scanGeneration.current;
    operationEpoch.current += 1;
    appliedToken.current = null;
    setRefreshPaused(true);
    setAssets([]);
    setIssues([]);
    setEarlierRows(null);
    setScanning(false);
    setScanStopped(true);
    scanBusy.current = false;
    activeScan.current = null;
    try {
      return await client.cancelScan(scan.libraryId, scan.scanId);
    } catch (failure) {
      if (mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === scan.libraryId) setError(toAppError(failure));
      return false;
    }
  }, [client]);

  const applyState = useCallback((next: LibraryState) => {
    const previous = activeScan.current;
    if (previous) {
      previous.cancelled = true;
      void client.cancelScan(previous.libraryId, previous.scanId).catch((failure) => {
        if (mounted.current && stateRef.current.activeLibraryId === next.activeLibraryId) setError(toAppError(failure));
      });
    }
    activeScan.current = null;
    ++scanGeneration.current;
    operationEpoch.current += 1;
    cancelActiveRefresh();
    appliedToken.current = null;
    showRefreshProblem(null);
    folderFailureSeen.current = false;
    // The next library's first status shows at once, not after the previous library's throttle.
    if (next.activeLibraryId !== stateRef.current.activeLibraryId) {
      scheduler.current?.resetStatus();
      scheduler.current?.reconcileDue(null);
      heldSuccess.current = null;
      clearCleanupFailure();
      setCleanupSuccess(null);
    }
    stateRef.current = next;
    setState(next);
    setValidation(null);
    setExportResult(null);
    setAssets([]);
    setIssues([]);
    setEarlierRows(null);
    setProgress(0);
    setScanning(false);
    setScanStopped(false);
    setDeleting(false);
    scanBusy.current = false;
    if (next.activeLibraryId) void scan(next.activeLibraryId);
  }, [client, scan, clearCleanupFailure]);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    if (client.isDesktop) {
      setLoading(true);
      void client.load().then((next) => {
        if (!cancelled) applyState(next);
      }).catch((failure: unknown) => {
        if (!cancelled) setError(toAppError(failure));
      }).finally(() => {
        if (!cancelled) setLoading(false);
      });
    }
    return () => {
      cancelled = true;
      mounted.current = false;
      ++scanGeneration.current;
      cancelActiveRefresh();
      const pending = activeScan.current;
      activeScan.current = null;
      if (pending) {
        pending.cancelled = true;
        // Unmount has no error surface; cancellation is best effort while native task winds down.
        void client.cancelScan(pending.libraryId, pending.scanId).catch(() => {});
      }
    };
  }, [client, applyState]);

  // Watches the active library while the window is visible. Signals from any other arm are ignored.
  const activeLibraryId = state.activeLibraryId;
  useEffect(() => {
    if (!client.isDesktop || !activeLibraryId || !refreshVisible) return;
    let disposed = false;
    let token: number | null = null;
    /** Signals sent before the arm resolved (native can send before the invoke returns); replayed for the arm's token. */
    let early: WatchSignal[] | null = [];
    const deliver = (signal: WatchSignal) => {
      if (signal.kind === "degraded") {
        degradedReason.current = signal.reason;
        setLiveReason(signal.reason);
      }
      scheduler.current?.signal(signal);
    };
    const onSignal = (signal: WatchSignal) => {
      if (disposed) return;
      if (early) early.push(signal);
      else if (signal.token === token) deliver(signal);
    };
    const onArm = (arm: WatchArm) => {
      if (disposed) {
        // Resolved after cleanup or a newer arm: release it at once.
        void client.unwatchLibrary(arm.token).catch(() => {});
        return;
      }
      token = arm.token;
      const replay = (early ?? []).filter((signal) => signal.token === arm.token);
      early = null;
      degradedReason.current = arm.healthy ? null : arm.reason;
      scheduler.current?.armed(arm.healthy);
      if (arm.healthy) {
        setLiveReason(null);
      } else if (arm.reason) {
        setLiveReason(arm.reason);
        scheduler.current?.signal({ kind: "degraded", reason: arm.reason });
      }
      for (const signal of replay) deliver(signal);
    };
    const onArmFailed = () => {
      early = null;
      if (disposed) return;
      degradedReason.current = "watch-unavailable";
      setLiveReason("watch-unavailable");
      scheduler.current?.armed(false);
    };
    // One arm at a time, so native allocates tokens in request order and the newest arm wins.
    const previous = armChain.current;
    let waitTimer: unknown = null;
    const waited = new Promise<void>((resolve) => {
      waitTimer = clock.setTimer(resolve, ARM_WAIT_MS);
      void previous.then(resolve, resolve);
    });
    const arming = waited.then(() => {
      clock.clearTimer(waitTimer);
      if (disposed) return;
      return client.watchLibrary(activeLibraryId, onSignal).then(onArm, onArmFailed);
    });
    armChain.current = arming;
    return () => {
      disposed = true;
      if (token !== null) void client.unwatchLibrary(token).catch(() => {});
    };
  }, [client, clock, activeLibraryId, refreshVisible, armRequest]);

  const mutateRegistration = useCallback(async (action: () => Promise<LibraryState | null>) => {
    if (!client.isDesktop || operation.current) return;
    beginOperation();
    setLoading(true);
    setError(null);
    try {
      const next = await action();
      if (mounted.current && next) applyState(next);
    } catch (failure) {
      if (mounted.current) setError(toAppError(failure));
    } finally {
      endOperation();
      if (mounted.current) setLoading(false);
    }
  }, [client, applyState]);

  // mutateRegistration resolves to nothing, so each wrapper compares stateRef (which applyState updates) around the await.
  const chooseLibrary = useCallback(async (): Promise<void> => {
    const before = stateRef.current.libraries.length;
    await mutateRegistration(client.choose);
    if (stateRef.current.libraries.length > before) trackUsage({ name: "library_add" });
  }, [client, mutateRegistration, trackUsage]);
  const activateLibrary = useCallback(async (id: string): Promise<void> => {
    const before = stateRef.current.activeLibraryId;
    await mutateRegistration(() => client.activate(id));
    if (stateRef.current.activeLibraryId !== before) trackUsage({ name: "library_switch" });
  }, [client, mutateRegistration, trackUsage]);
  const removeLibrary = useCallback(async (id: string): Promise<void> => {
    const before = stateRef.current.libraries.length;
    await mutateRegistration(() => client.remove(id));
    if (stateRef.current.libraries.length < before) trackUsage({ name: "library_remove" });
  }, [client, mutateRegistration, trackUsage]);
  const rescan = useCallback(async () => {
    const id = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !id || operation.current || scanBusy.current) return;
    // The scan shows the disk as it is, so a message still held for the next refresh goes too.
    heldSuccess.current = null;
    heldFailure.current = null;
    dismissCleanupNotice();
    await scan(id, true);
  }, [client, scan, dismissCleanupNotice]);
  const editTags = useCallback(async (asset: Asset, addTags: string[], removeTags: string[], onChanged?: TagsChanged): Promise<boolean> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current || asset.status === "missing" || asset.metadataState === "blocked" || !asset.metadataRevision) return false;
    beginOperation();
    const generation = scanGeneration.current;
    const current = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setEditingAssetId(asset.id);
    setError(null);
    try {
      const updated = await client.editTags(libraryId, asset.id, asset.metadataRevision, addTags, removeTags);
      if (!current()) return false;
      if (updated.id !== asset.id || updated.relativePath !== asset.relativePath) throw new Error("Metadata response did not match the selected asset.");
      setAssets((rows) => rows.map((row) => row.id === asset.id ? updated : row));
      // The rows shown no longer match a scan token, so the next refresh asks for rows (a reverted disk still shows).
      appliedToken.current = null;
      dismissCleanupNotice();
      trackUsage({ name: "tag_edit" });
      onChanged?.([asset], [updated]);
      return true;
    } catch (failure) {
      if (current()) {
        const native = toAppError(failure);
        setError(native);
        await recoverStale(libraryId, native.message, () => ({ message: CHANGED_ONE, path: native.path, details: native.message }));
      }
      return false;
    } finally {
      endOperation();
      if (mounted.current) setEditingAssetId(null);
    }
  }, [client, trackUsage, recoverStale, dismissCleanupNotice]);
  /** Writes one item's notes as an operation. `onFailed` gets the error while the operation still runs; `stale` means the library changed meanwhile. */
  const runNotesEdit = useCallback(async <T,>(asset: Asset, notes: string, onSaved: (updated: Asset) => T, onFailed: (error: AppError, libraryId: string) => Promise<T>): Promise<T | "stale" | "unavailable"> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current || asset.status === "missing" || asset.metadataState === "blocked" || !asset.metadataRevision) return "unavailable";
    beginOperation();
    const generation = scanGeneration.current;
    const current = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setEditingNotesAssetId(asset.id);
    setError(null);
    try {
      const updated = await client.editNotes(libraryId, asset.id, asset.metadataRevision, notes);
      if (!current()) return "stale";
      if (updated.id !== asset.id || updated.relativePath !== asset.relativePath) throw new Error("Notes response did not match the selected asset.");
      setAssets((rows) => rows.map((row) => row.id === asset.id ? updated : row));
      appliedToken.current = null;
      dismissCleanupNotice();
      return onSaved(updated);
    } catch (failure) {
      return current() ? await onFailed(toAppError(failure), libraryId) : "stale";
    } finally {
      endOperation();
      if (mounted.current) setEditingNotesAssetId(null);
    }
  }, [client, dismissCleanupNotice]);
  /** `baseNotes` is the notes value the draft started from, to tell whether the notes also changed outside. */
  const editNotes = useCallback(async (asset: Asset, notes: string, baseNotes: string = asset.notes ?? "", onSaved?: NotesSaved): Promise<boolean | StaleRefreshed> => {
    const outcome = await runNotesEdit<boolean | StaleRefreshed>(asset, notes, (updated) => { onSaved?.(asset, updated); return true; }, async (native, libraryId) => {
      setError(native);
      // Native omits empty notes, so both sides compare as "" when absent.
      const refreshed = await recoverStale(libraryId, native.message, (fresh) => {
        const outside = fresh.assets.find((row) => row.id === asset.id)?.notes ?? "";
        return outside !== baseNotes
          ? { message: NOTES_ALSO_CHANGED, path: native.path, details: outside === "" ? "(No notes)" : outside.slice(0, 2000) }
          : { message: CHANGED_ONE, path: native.path, details: native.message };
      });
      return refreshed ? { status: "stale-refreshed", asset: refreshed.assets.find((row) => row.id === asset.id) } : false;
    });
    return outcome === "stale" || outcome === "unavailable" ? false : outcome;
  }, [runNotesEdit, recoverStale]);
  /** Gives an item its old notes back. Its errors go to the caller; after a stale one the list is already updated. */
  const restoreNotes = useCallback(async (asset: Asset, notes: string): Promise<RestoreNotesOutcome> => {
    const outcome = await runNotesEdit<RestoreNotesOutcome>(asset, notes, () => ({ status: "done" }), async (native, libraryId) => {
      const refreshed = isStaleMessage(native.message) ? await refreshInOperation(libraryId) : null;
      return { status: "refused", error: refreshed ? { message: CHANGED_ONE, path: null, details: null } : native };
    });
    return typeof outcome === "string" ? { status: outcome } : outcome;
  }, [runNotesEdit, refreshInOperation]);
  /**
   * Sends an edit of several items' tags or notes inside a running operation and puts the rows it returned in the list, also when it stopped halfway (`error` in
   * the result). `onCommitted` gets those rows, and what it sets is in the same render.
   */
  const commitTagEdit = useCallback(async (libraryId: string, targets: Asset[], request: (libraryId: string) => Promise<BulkTagResult>, onCommitted: (rows: Asset[]) => void, reportError: boolean, current: () => boolean): Promise<TagChangeOutcome> => {
    try {
      const result = await request(libraryId);
      if (!current()) return { status: "stale" };
      const requested = new Map(targets.map((asset) => [asset.id, asset.relativePath]));
      if (new Set(result.assets.map((asset) => asset.id)).size !== result.assets.length || result.assets.some((asset) => requested.get(asset.id) !== asset.relativePath)) throw new Error("Bulk response did not match selected assets.");
      const updated = new Map(result.assets.map((asset) => [asset.id, asset]));
      setAssets((rows) => rows.map((row) => updated.get(row.id) ?? row));
      // Committed rows count even when the batch later failed; a zero-row result changed nothing.
      if (result.assets.length > 0) {
        appliedToken.current = null;
        dismissCleanupNotice();
        onCommitted(result.assets);
      }
      if (result.error) {
        const partial = result.error;
        appliedToken.current = null;
        if (reportError) setError(partial);
        // Native puts the stale reason for a partial batch in `details`; `message` is the partial summary.
        const refreshed = await recoverStale(libraryId, partial.details, () => ({ message: CHANGED_SOME, path: partial.path, details: partial.details ?? partial.message }));
        return { status: "done", result, refreshed: refreshed !== null };
      }
      if (result.assets.length !== targets.length) throw new Error("Bulk response omitted selected assets.");
      return { status: "done", result, refreshed: false };
    } catch (failure) {
      if (!current()) return { status: "stale" };
      const native = toAppError(failure);
      if (reportError) setError(native);
      const refreshed = await recoverStale(libraryId, native.message, () => ({ message: targets.length > 1 ? CHANGED_SOME : CHANGED_ONE, path: native.path, details: native.message }));
      return refreshed ? { status: "stale-refreshed" } : { status: "refused", error: native };
    }
  }, [recoverStale, dismissCleanupNotice]);
  const runTagEdit = useCallback(async (targets: Asset[], request: (libraryId: string) => Promise<BulkTagResult>, onCommitted: (rows: Asset[]) => void, reportError: boolean): Promise<TagChangeOutcome> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current || targets.length === 0 ||
      new Set(targets.map((asset) => asset.id)).size !== targets.length ||
      targets.some((asset) => asset.status === "missing" || asset.metadataState === "blocked" || !asset.metadataRevision)) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const current = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setBulkEditing(true);
    setError(null);
    try {
      return await commitTagEdit(libraryId, targets, request, onCommitted, reportError, current);
    } finally {
      endOperation();
      if (mounted.current) setBulkEditing(false);
    }
  }, [client, commitTagEdit]);
  const bulkEditTags = useCallback(async (targets: Asset[], addTags: string[], removeTags: string[], onChanged?: TagsChanged): Promise<boolean | StaleRefreshed> => {
    const outcome = await runTagEdit(
      targets,
      (libraryId) => client.bulkEditTags(libraryId, targets.map((asset) => ({ assetId: asset.id, expectedRevision: asset.metadataRevision! })), addTags, removeTags),
      (rows) => { trackUsage({ name: "bulk_tag_edit" }); onChanged?.(targets, rows); },
      true,
    );
    if (outcome.status === "stale-refreshed" || (outcome.status === "done" && outcome.refreshed)) return { status: "stale-refreshed" };
    return outcome.status === "done" && !outcome.result.error;
  }, [client, trackUsage, runTagEdit]);
  /**
   * Changes each item's tags by its own lists, for Undo and for tags from names. No usage event; errors go to the caller.
   * `onChanged` gets the rows before and after, also when it stopped halfway.
   */
  const changeTags = useCallback((changes: readonly TagChangeRequest[], onChanged?: TagsChanged): Promise<TagChangeOutcome> => {
    const targets = changes.map(({ asset }) => asset);
    return runTagEdit(
      targets,
      (libraryId) => client.changeTags(libraryId, tagChanges(changes)),
      (rows) => onChanged?.(targets, rows),
      false,
    );
  }, [client, runTagEdit]);
  /** Gives each item its own complete notes. `onChanged` gets the rows before and after, also when it stopped halfway; errors go to the caller. */
  const changeNotes = useCallback((changes: readonly NotesChangeRequest[], onChanged?: TagsChanged): Promise<TagChangeOutcome> => {
    const targets = changes.map(({ asset }) => asset);
    return runTagEdit(
      targets,
      (libraryId) => client.changeNotes(libraryId, changes.map(({ asset, notes }) => ({ assetId: asset.id, expectedRevision: asset.metadataRevision!, notes }))),
      (rows) => onChanged?.(targets, rows),
      false,
    );
  }, [client, runTagEdit]);

  /** Takes over what a settings command returned. Throws if it belongs to another library. */
  const applySettings = useCallback((next: LibraryState, libraryId: string): void => {
    if (next.activeLibraryId !== libraryId) throw new Error("Search response changed the active library.");
    // Settings commands can return an older scan count; preserve current catalog summary.
    const merged = { ...next, libraries: next.libraries.map((library) => library.id === libraryId ? stateRef.current.libraries.find((current) => current.id === libraryId) ?? library : library) };
    stateRef.current = merged;
    setState(merged);
  }, []);
  /**
   * Takes back a tag rename as one operation: the tags first, and only when all of them are back the saved searches, the
   * current filter and the category's pin. A search or filter the user changed since stays. No usage event.
   */
  const undoTagRename = useCallback(async (undo: RenameUndo, changes: readonly TagChangeRequest[], activeQuery: ActiveQueryBinding): Promise<UndoTagRenameOutcome> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const current = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setBulkEditing(true);
    setError(null);
    try {
      let tags: BulkTagResult | null = null;
      if (changes.length > 0) {
        const outcome = await commitTagEdit(
          libraryId, changes.map(({ asset }) => asset),
          () => client.changeTags(libraryId, tagChanges(changes)),
          () => {}, false, current,
        );
        if (outcome.status !== "done") return outcome;
        tags = outcome.result;
        if (tags.error) return { status: "done", tags, keptSearches: [], error: tags.error, rest: remainingRenameItems(undo, changes, tags) };
      }
      const keptSearches: string[] = [];
      let rest: RenameUndo = { ...undo, items: [] };
      try {
        for (const [index, search] of undo.searches.entries()) {
          rest = { ...rest, searches: undo.searches.slice(index) };
          const now = (stateRef.current.savedSearches ?? []).find((item) => item.id === search.id && item.libraryId === libraryId);
          if (!now || sameFilters(now.filters, search.before)) continue;
          if (!sameFilters(now.filters, search.after)) { keptSearches.push(now.name); continue; }
          const next = await client.saveSearch(libraryId, now.name, search.before, search.id);
          if (!current()) return { status: "stale" };
          applySettings(next, libraryId);
        }
        rest = { ...rest, searches: [] };
        if (undo.query && activeQuery.read() === undo.query.after) activeQuery.write(undo.query.before);
        rest = { ...rest, query: null };
        const { source, destination } = undo.mapping;
        const pinned = (name: string) => (stateRef.current.pinnedCategories ?? []).some((pin) => pin.libraryId === libraryId && pin.name === name);
        if (undo.pin && !pinned(source) && (undo.pin === "merged" || pinned(destination))) {
          const next = undo.pin === "merged" ? await client.setCategoryPinned(libraryId, source, true) : await client.renamePinnedCategory(libraryId, destination, source);
          if (!current()) return { status: "stale" };
          applySettings(next, libraryId);
        }
      } catch (failure) {
        return current() ? { status: "done", tags, keptSearches, error: toAppError(failure), rest } : { status: "stale" };
      }
      return { status: "done", tags, keptSearches, error: null, rest: null };
    } finally {
      endOperation();
      if (mounted.current) setBulkEditing(false);
    }
  }, [client, commitTagEdit, applySettings]);

  const mutateSearch = useCallback(async (action: (libraryId: string) => Promise<LibraryState>): Promise<boolean> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return false;
    beginOperation();
    setSavingSearch(true);
    setError(null);
    try {
      const next = await action(libraryId);
      if (!mounted.current || stateRef.current.activeLibraryId !== libraryId) return false;
      applySettings(next, libraryId);
      return true;
    } catch (failure) {
      if (mounted.current) setError(toAppError(failure));
      return false;
    } finally {
      endOperation();
      if (mounted.current) setSavingSearch(false);
    }
  }, [client, applySettings]);
  const setCategoryPinned = useCallback((category: string, pinned: boolean): Promise<boolean> => (
    mutateSearch((libraryId) => client.setCategoryPinned(libraryId, category, pinned))
  ), [client, mutateSearch]);
  const setTheme = useCallback(async (theme: AppTheme): Promise<boolean> => {
    if (!client.isDesktop || loading || operation.current || scanBusy.current) return false;
    beginOperation();
    setSavingTheme(true);
    setError(null);
    try {
      const next = await client.setTheme(theme);
      if (!mounted.current) return false;
      if (next.activeLibraryId !== stateRef.current.activeLibraryId || next.theme !== theme) throw new Error("Theme response did not match the requested settings.");
      const updated = { ...stateRef.current, theme: next.theme };
      stateRef.current = updated;
      setState(updated);
      trackUsage({ name: "theme_change", theme: next.theme });
      return true;
    } catch (failure) {
      if (mounted.current) setError(toAppError(failure));
      return false;
    } finally {
      endOperation();
      if (mounted.current) setSavingTheme(false);
    }
  }, [client, loading, trackUsage]);
  const setUsageConsent = useCallback(async (consent: "granted" | "declined"): Promise<UsageConsentResult> => {
    if (!client.isDesktop) return { status: "failed" };
    // A second call while one is in flight does not reach native; it reports "busy" and leaves the first call's result untouched.
    if (usageSaving.current) return { status: "busy" };
    usageSaving.current = true;
    setSavingUsage(true);
    try {
      const result = await client.setUsageConsent(consent);
      // Merge the effective choice the way setTheme merges `theme`; never applyState, never the global error.
      if (mounted.current && result.usage) {
        const updated = { ...stateRef.current, usage: result.usage };
        stateRef.current = updated;
        setState(updated);
      }
      return result;
    } catch {
      return { status: "failed" };
    } finally {
      usageSaving.current = false;
      if (mounted.current) setSavingUsage(false);
    }
  }, [client]);
  const saveSearch = useCallback(async (name: string, filters: SearchFilters, searchId?: string): Promise<boolean> => {
    const saved = await mutateSearch((libraryId) => client.saveSearch(libraryId, name, filters, searchId ?? null));
    if (saved) trackUsage({ name: "saved_search_save" });
    return saved;
  }, [client, mutateSearch, trackUsage]);
  const deleteSearch = useCallback(async (searchId: string): Promise<boolean> => {
    const deleted = await mutateSearch((libraryId) => client.deleteSearch(libraryId, searchId));
    if (deleted) trackUsage({ name: "saved_search_delete" });
    return deleted;
  }, [client, mutateSearch, trackUsage]);
  const runNativeOperation = useCallback(async <T,>(action: (libraryId: string) => Promise<T>, onResult: (result: T, libraryId: string) => boolean, recovery = false, onFailure?: (failure: AppError, libraryId: string) => Promise<void>): Promise<boolean> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return false;
    beginOperation();
    const generation = scanGeneration.current;
    const current = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    if (recovery) setRecoveryBusy(true); else setActionBusy(true);
    setError(null);
    try {
      const result = await action(libraryId);
      return current() ? onResult(result, libraryId) : false;
    } catch (failure) {
      if (current()) {
        const native = toAppError(failure);
        setError(native);
        await onFailure?.(native, libraryId);
      }
      return false;
    } finally {
      endOperation();
      if (mounted.current) { if (recovery) setRecoveryBusy(false); else setActionBusy(false); }
    }
  }, [client]);
  const performAction = useCallback(async (asset: Asset, action: AssetAction) => {
    if (asset.status === "missing") return false;
    const succeeded = await runNativeOperation((libraryId) => client.performAction(libraryId, asset.id, action), () => true);
    if (succeeded) trackUsage(actionUsageEvent(action));
    return succeeded;
  }, [client, runNativeOperation, trackUsage]);
  /** Outside the operation lock: it only looks programs up, and the row menu waits for the answer. */
  const listPrograms = useCallback(async (targets: readonly Asset[]): Promise<ProgramChoice[] | AppError> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId) return [];
    try { return await client.listPrograms(libraryId, targets.map((target) => target.id)); }
    catch (failure) { return toAppError(failure); }
  }, [client]);
  /** Not usage events: a program's name would say something about the user. */
  /** Holds the operation lock until the drag has ended, so nothing changes the items meanwhile. */
  const copyFiles = useCallback((targets: readonly Asset[]) =>
    runNativeOperation((libraryId) => client.copyFiles(libraryId, targets.map((target) => target.id)), () => true), [client, runNativeOperation]);
  const dragOut = useCallback((targets: readonly Asset[]) =>
    runNativeOperation((libraryId) => client.dragOut(libraryId, targets.map((target) => target.id)), () => true), [client, runNativeOperation]);
  const openWith = useCallback((targets: readonly Asset[], program: ProgramChoice) =>
    runNativeOperation((libraryId) => client.openWith(libraryId, targets.map((target) => target.id), program.id), () => true), [client, runNativeOperation]);
  const chooseProgram = useCallback((targets: readonly Asset[]) =>
    runNativeOperation((libraryId) => client.chooseProgram(libraryId, targets.map((target) => target.id)), (opened) => opened), [client, runNativeOperation]);
  const validateMetadata = useCallback(() => runNativeOperation((libraryId) => client.validateMetadata(libraryId), (report, libraryId) => {
    if (report.libraryId !== libraryId) throw new Error("Validation response did not match active library.");
    setValidation(report);
    return true;
  }), [client, runNativeOperation]);
  const exportMetadata = useCallback(async () => {
    setExportResult(null);
    return runNativeOperation((libraryId) => client.exportMetadata(libraryId), (result) => {
      setExportResult(result);
      if (result === null) return false;
      trackUsage({ name: "metadata_export" });
      return true;
    });
  }, [client, runNativeOperation, trackUsage]);
  /** A Reconnect or Remove operation: refreshes once, inside it, when the entry changed underneath it. */
  const runRepair = useCallback(async <T,>(action: (libraryId: string) => Promise<T>, onResult: (result: T, libraryId: string) => boolean): Promise<boolean | StaleRefreshed> => {
    let refreshed: ScanResult | null = null;
    const succeeded = await runNativeOperation(action, onResult, true, async (native, libraryId) => {
      refreshed = await recoverStale(libraryId, native.message, () => ({ message: ENTRY_CHANGED, path: native.path, details: native.message }), isStaleRepairMessage);
    });
    return refreshed ? { status: "stale-refreshed" } : succeeded;
  }, [runNativeOperation, recoverStale]);
  const getReconnectTargets = useCallback(async (asset: Asset): Promise<Asset[] | StaleRefreshed | null> => {
    if (asset.status !== "missing" || asset.metadataState !== "valid" || !asset.metadataRevision || !asset.metadataId) return null;
    let choices: Asset[] | null = null;
    const outcome = await runRepair((libraryId) => client.getReconnectTargets(libraryId, asset.id, asset.metadataRevision!), (rows) => { choices = rows; return true; });
    return typeof outcome === "object" ? outcome : choices;
  }, [client, runRepair]);
  const applyRepairScan = useCallback((result: ScanResult, libraryId: string) => {
    if (result.libraryId !== libraryId) throw new Error("Repair response did not match active library.");
    ++scanGeneration.current;
    setAssets(result.assets);
    setIssues(result.issues);
    appliedToken.current = result.catalogToken;
    setValidation(null);
    const next = { ...stateRef.current, libraries: stateRef.current.libraries.map((library) => library.id === libraryId ? { ...library, assetCount: result.assets.length, lastScanAt: result.scannedAt } : library) };
    stateRef.current = next;
    setState(next);
    return true;
  }, []);
  const reconnectAsset = useCallback(async (source: Asset, target: Asset) => {
    if (source.status !== "missing" || source.metadataState !== "valid" || !source.metadataRevision || !source.metadataId || target.status === "missing" || target.kind !== "file" || target.metadataId || target.metadataState === "blocked") return false;
    const reconnected = await runRepair((libraryId) => client.reconnectAsset(libraryId, source.id, source.metadataRevision!, target.id), applyRepairScan);
    if (reconnected === true) {
      dismissCleanupNotice();
      trackUsage({ name: "asset_reconnect" });
    }
    return reconnected;
  }, [client, runRepair, applyRepairScan, trackUsage, dismissCleanupNotice]);
  const removeMissingEntry = useCallback(async (asset: Asset) => {
    if (asset.status !== "missing" || asset.metadataState !== "valid" || !asset.metadataRevision || !asset.metadataId) return false;
    const removed = await runRepair((libraryId) => client.removeMissingEntry(libraryId, asset.id, asset.metadataRevision!), applyRepairScan);
    if (removed === true) {
      dismissCleanupNotice();
      trackUsage({ name: "missing_entry_remove" });
    }
    return removed;
  }, [client, runRepair, applyRepairScan, trackUsage, dismissCleanupNotice]);
  /** `false` means that some items may be in the Trash although the delete did not finish. */
  const deleteAssets = useCallback(async (targets: Asset[], onDeleted?: AssetsDeleted, staying?: StayingCopies): Promise<boolean | "nothing-moved" | StaleRefreshed> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current || targets.length === 0) return "nothing-moved";
    if (targets.some((asset) => asset.relativePath === "." || asset.status === "missing" || asset.metadataState === "blocked" || !asset.metadataRevision)) return "nothing-moved";
    if (new Set(targets.map((asset) => asset.id)).size !== targets.length) return "nothing-moved";
    const { keep = [], changes = [] } = staying ?? {};
    const receivers = changes.map(({ asset }) => asset);
    if (receivers.some((asset) => asset.status === "missing" || asset.metadataState === "blocked" || !asset.metadataRevision)) return "nothing-moved";
    let answered = false;
    beginOperation();
    const generation = scanGeneration.current;
    const current = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setDeleting(true);
    setError(null);
    try {
      // The tags first: if anything stops here, no copy that still has them is gone.
      if (changes.length > 0) {
        const tagged = await commitTagEdit(libraryId, receivers, () => client.changeTags(libraryId, tagChanges(changes)), (rows) => staying?.onAdded(receivers, rows), true, current);
        if (tagged.status === "stale-refreshed") return { status: "stale-refreshed" };
        if (tagged.status !== "done") return tagged.status === "stale" ? false : "nothing-moved";
        if (tagged.result.error) return tagged.refreshed ? { status: "stale-refreshed" } : "nothing-moved";
      }
      const result = await client.deleteAssets(libraryId, targets.map((asset) => ({ assetId: asset.id, expectedRevision: asset.metadataRevision! })), ...(keep.length > 0 ? [keep] : []));
      answered = true;
      if (!current()) return false;
      const requested = new Map(targets.map((asset) => [asset.id, asset]));
      if (new Set(result.completedIds).size !== result.completedIds.length || result.completedIds.some((id) => !requested.has(id))) throw new Error("Delete response did not match selected assets.");
      if (result.completedIds.length > 0) {
        appliedToken.current = null;
        dismissCleanupNotice();
        trackUsage({ name: "asset_trash" });
      }
      const removed = result.completedIds.map((id) => requested.get(id)!);
      const left = (result.metadataLeft ?? []).map((id) => requested.get(id)?.name).filter((name) => name !== undefined);
      /** Appended to whatever else Delete has to say, so both are read in one message. */
      const withLeft = (message: string) => left.length > 0 ? `${message} ${tagsLeftText(left)}` : message;
      if (removed.length > 0) onDeleted?.(removed, result.undoId ?? null);
      setAssets((rows) => rows.filter((row) => !removed.some((asset) => row.id === asset.id || (asset.kind === "folder" && row.relativePath.startsWith(`${asset.relativePath}/`)))));
      setValidation(null);
      setExportResult(null);
      if (result.error) {
        const partial = result.error;
        const count = result.completedIds.length;
        const moved = result.maybeMoved && count === 0
          ? "Some items may be in Trash / Recycle Bin."
          : `${result.maybeMoved ? "At least " : ""}${count} of ${targets.length} items moved to Trash / Recycle Bin.`;
        appliedToken.current = null;
        setError({ ...partial, message: withLeft(`${moved} ${partial.message}`) });
        const refreshed = await recoverStale(libraryId, partial.message, () => ({ message: withLeft(`${moved} ${targets.length === 1 ? CHANGED_ONE : CHANGED_SOME}`), path: partial.path, details: partial.message }));
        if (refreshed) return { status: "stale-refreshed" };
        return count === 0 && !result.maybeMoved ? "nothing-moved" : false;
      }
      if (result.completedIds.length !== targets.length) throw new Error("Delete response omitted selected assets.");
      if (left.length > 0) setError({ message: withLeft("Moved to Trash / Recycle Bin."), path: null, details: null });
      return true;
    } catch (failure) {
      if (!current()) return false;
      const native = toAppError(failure);
      setError(native);
      const refreshed = await recoverStale(libraryId, native.message, () => ({ message: targets.length > 1 ? CHANGED_SOME : CHANGED_ONE, path: native.path, details: native.message }));
      if (refreshed) return { status: "stale-refreshed" };
      return answered ? false : "nothing-moved";
    } finally {
      endOperation();
      if (mounted.current) setDeleting(false);
    }
  }, [client, trackUsage, recoverStale, dismissCleanupNotice]);
  /** Runs an undo that native does by an ID, and refreshes once inside the operation if it changed anything. */
  const runNativeUndo = useCallback(async <T,>(request: (libraryId: string) => Promise<T>, changed: (result: T) => boolean, settings?: (result: T) => LibraryState | null, then?: (libraryId: string, result: T, fresh: ScanResult | null, live: () => boolean) => Promise<void>): Promise<NativeUndoOutcome<T>> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setMoving(true);
    setError(null);
    try {
      const result = await request(libraryId);
      if (!live()) return { status: "stale" };
      const next = settings?.(result);
      if (next) applySettings(next, libraryId);
      if (changed(result)) {
        appliedToken.current = null;
        dismissCleanupNotice();
        setValidation(null);
        setExportResult(null);
        const fresh = await refreshInOperation(libraryId);
        if (then && live()) await then(libraryId, result, fresh, live);
      }
      return live() ? { status: "done", result } : { status: "stale" };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      // An answer that never came leaves open what is back.
      scheduler.current?.nudge();
      return { status: "refused", error: toAppError(failure) };
    } finally {
      endOperation();
      if (mounted.current) setMoving(false);
    }
  }, [client, applySettings, dismissCleanupNotice, refreshInOperation]);
  /** Brings back what a Delete moved and refreshes once inside the operation, so the rows return with it. */
  /**
   * `added` are tags that staying copies got before the Delete. They go only once every file is back with its own tags,
   * so they always exist somewhere. `rows` gives the rows on screen, for when the refresh brings no new ones.
   */
  const undoDelete = useCallback(async (undoId: string, added: TagUndo | null = null, rows: () => readonly Asset[] = () => []): Promise<UndoDeleteOutcome> => {
    let tags: AddedTagsUndone | undefined;
    const outcome = await runNativeUndo((libraryId) => client.undoDelete(libraryId, undoId), (result) => result.restored.length > 0, undefined, async (libraryId, result, fresh, live) => {
      if (!added || result.error || result.notRestored.length > 0 || result.withoutTags.length > 0) return;
      const { changes, leftOut } = planAddedUndo(added, new Map((fresh?.assets ?? rows()).map((asset) => [asset.id, asset])));
      tags = { left: null, leftOut };
      if (changes.length === 0) return;
      const undone = await commitTagEdit(libraryId, changes.map(({ asset }) => asset), () => client.changeTags(libraryId, tagChanges(changes)), () => {}, false, live);
      const committed = undone.status === "done" ? undone.result : { assets: [], error: null };
      const left = undone.status === "done" && !committed.error ? null : remainingTagUndo(added, changes, committed);
      const failure = undone.status === "refused" ? undone.error : committed.error;
      const reason = failure ? failure.details ?? failure.message : CHANGED_ONE;
      tags = { left, leftOut: [...leftOut, ...(left?.items ?? []).map((item) => ({ id: item.id, relativePath: item.id.slice("path:".length), reason }))] };
    });
    return outcome.status === "done" && tags ? { ...outcome, tags } : outcome;
  }, [client, runNativeUndo, commitTagEdit]);
  /** Takes the latest backup import back. No usage event; its errors go to the caller. */
  const undoBackupImport = useCallback((undoId: string): Promise<UndoImportOutcome> => (
    runNativeUndo((libraryId) => client.undoBackupImport(libraryId, undoId), (result) => result.undone.length > 0, (result) => result.libraryState)
  ), [client, runNativeUndo]);
  /**
   * Runs a rename or move and refreshes once inside the operation. `onMoved` is called together with the new rows, so
   * the caller can follow the items to their new paths in the same render. If the refresh brings no rows, the ones on
   * screen are given their new paths instead; native asks for a rescan before it changes any of them.
   */
  const runMove = useCallback(async (targets: Asset[], request: (libraryId: string) => Promise<AssetMoveResult>, onMoved: (moves: { from: string; to: string }[]) => void): Promise<AssetMoveOutcome> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current || targets.length === 0) return { status: "unavailable" };
    if (targets.some((asset) => asset.relativePath === "." || asset.status === "missing" || asset.metadataState === "blocked")) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setMoving(true);
    setError(null);
    try {
      const result = await request(libraryId);
      if (!live()) return { status: "stale" };
      const moves = [...result.moved, ...result.leftElsewhere];
      // After an error native no longer knows some rows, also those it put back, so the list is read again.
      if (moves.length > 0 || result.oldEntriesLeft || result.error) {
        appliedToken.current = null;
        dismissCleanupNotice();
        setValidation(null);
        setExportResult(null);
        const fresh = await refreshInOperation(libraryId, () => onMoved(moves));
        if (!live()) return { status: "stale" };
        if (!fresh) {
          const bare = new Set(result.leftElsewhere.map((item) => item.from));
          setAssets((rows) => rows.map((row) => {
            const relativePath = followMoves(row.relativePath, moves);
            if (relativePath === row.relativePath) return row;
            const placed = { ...row, id: `path:${relativePath}`, relativePath, name: relativePath.slice(relativePath.lastIndexOf("/") + 1) };
            // Its tags stayed in the old folder.
            return bare.has(row.relativePath) ? { ...placed, tags: [], notes: undefined, metadataId: null, metadataState: "none" as const, status: "untagged" as const } : placed;
          }));
          onMoved(moves);
        }
      }
      return { status: "done", result };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      const native = toAppError(failure);
      // Native refuses before it changes anything, but an answer that never came leaves that open.
      appliedToken.current = null;
      const refreshed = await recoverStale(libraryId, native.message, () => ({ message: targets.length > 1 ? CHANGED_SOME : CHANGED_ONE, path: native.path, details: native.message }));
      if (refreshed) return { status: "stale-refreshed" };
      scheduler.current?.nudge();
      return { status: "refused", error: native };
    } finally {
      endOperation();
      if (mounted.current) setMoving(false);
    }
  }, [client, dismissCleanupNotice, refreshInOperation, recoverStale]);
  /** Renames the items in one step, or none of them if one is refused. */
  const renameAssets = useCallback((renames: readonly RenameRequest[], onMoved: (moves: { from: string; to: string }[]) => void) => (
    runMove(
      renames.flatMap(({ asset, subtitles }) => [asset, ...subtitles]),
      (libraryId) => client.renameAssets(libraryId, renames.map(({ asset, newName, subtitles }) => ({ assetId: asset.id, newName, subtitleIds: subtitles.map((item) => item.id) }))),
      onMoved,
    )
  ), [client, runMove]);
  const moveAssets = useCallback((assets: Asset[], folderId: string, onMoved: (moves: { from: string; to: string }[]) => void) => (
    runMove(assets, (libraryId) => client.moveAssets(libraryId, assets.map((asset) => asset.id), folderId), onMoved)
  ), [client, runMove]);
  /** Runs `request` under an ID that `stopLibraryMove` can stop. */
  const stoppable = useCallback(async <P extends { runId: string } | { scanId: string }, T>(libraryId: string, live: () => boolean, onProgress: (progress: P) => void, request: (runId: string, onProgress: (progress: P) => void) => Promise<T>): Promise<T> => {
    const run = { libraryId, runId: crypto.randomUUID(), cancelled: false };
    activeLibraryMove.current = run;
    let askedAgain = false;
    try {
      return await request(run.runId, (update) => {
        if (!live() || ("runId" in update ? update.runId : update.scanId) !== run.runId) return;
        if (!run.cancelled) { onProgress(update); return; }
        // A stop sent before native knew the run has to be sent again.
        if (askedAgain) return;
        askedAgain = true;
        void client.cancelScan(libraryId, run.runId).catch(() => {});
      });
    } finally {
      activeLibraryMove.current = null;
    }
  }, [client]);
  /** Stops reading another library or dropped items, or a move or an adding while it still copies. The call's own answer settles whether it did. */
  const stopLibraryMove = useCallback((): void => {
    const run = activeLibraryMove.current;
    if (!run || run.cancelled) return;
    run.cancelled = true;
    void client.cancelScan(run.libraryId, run.runId).catch(() => {});
  }, [client]);
  /** Reads the folders of another library for the Move dialog. Changes nothing. */
  const listMoveFolders = useCallback(async (targetId: string, onProgress: (visited: number) => void): Promise<MoveFoldersResult> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    try {
      const outcome = await stoppable<ScanProgress, LibraryFoldersOutcome>(libraryId, live, ({ visited }) => onProgress(visited), (runId, report) => client.listMoveFolders(libraryId, targetId, runId, report));
      return live() ? outcome : { status: "stale" };
    } catch (failure) {
      return live() ? { status: "failed", error: toAppError(failure) } : { status: "stale" };
    } finally {
      endOperation();
    }
  }, [client, stoppable]);
  /** Makes a folder in the library that `listMoveFolders` read. Nothing in the open library changes, so nothing is read again. */
  const createMoveFolder = useCallback(async (listingId: string, parentId: string, name: string): Promise<NewMoveFolderOutcome> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setMoving(true);
    try {
      const folder = await client.createMoveFolder(libraryId, listingId, parentId, name);
      return live() ? { status: "done", folder } : { status: "stale" };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      const error = toAppError(failure);
      return isStaleMessage(error.message) ? { status: "gone" } : { status: "refused", error };
    } finally {
      endOperation();
      if (mounted.current) setMoving(false);
    }
  }, [client]);
  /** Runs a move between two libraries, or its undo, and refreshes once inside the operation if anything changed. */
  const runLibraryMove = useCallback(async (onProgress: (progress: LibraryMoveProgress) => void, request: (libraryId: string, runId: string, onProgress: (progress: LibraryMoveProgress) => void) => Promise<LibraryMoveOutcome>, recover: ((libraryId: string, error: AppError) => Promise<boolean>) | null): Promise<LibraryMoveRun> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setMoving(true);
    setError(null);
    try {
      const outcome = await stoppable<LibraryMoveProgress, LibraryMoveOutcome>(libraryId, live, onProgress, (runId, report) => request(libraryId, runId, report));
      if (!live()) return { status: "stale" };
      if (outcome.status === "cancelled") return outcome;
      const { result } = outcome;
      if (result.moved.length > 0 || result.inBoth.length > 0 || result.oldEntriesLeft || result.error) {
        appliedToken.current = null;
        dismissCleanupNotice();
        setValidation(null);
        setExportResult(null);
        const fresh = await refreshInOperation(libraryId);
        if (!live()) return { status: "stale" };
        // After an undo these are paths of the other library's rows, which are not on screen.
        if (!fresh && recover) setAssets((rows) => rows.filter((row) => !result.moved.some(({ from }) => row.relativePath === from || isInsideFolder(row.relativePath, from))));
      }
      return { status: "done", result };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      const native = toAppError(failure);
      // Native refuses before it changes anything, but an answer that never came leaves that open.
      appliedToken.current = null;
      if (recover && await recover(libraryId, native)) return { status: "stale-refreshed" };
      scheduler.current?.nudge();
      return { status: "refused", error: native };
    } finally {
      endOperation();
      if (mounted.current) setMoving(false);
    }
  }, [client, stoppable, dismissCleanupNotice, refreshInOperation]);
  /** Moves the items to a folder that `listMoveFolders` or `createMoveFolder` gave. */
  const moveToLibrary = useCallback(async (targets: readonly Asset[], listingId: string, folderId: string, onProgress: (progress: LibraryMoveProgress) => void): Promise<LibraryMoveRun> => {
    if (targets.length === 0 || targets.some((asset) => asset.relativePath === "." || asset.status === "missing" || asset.metadataState === "blocked")) return { status: "unavailable" };
    return runLibraryMove(
      onProgress,
      (libraryId, runId, report) => client.moveToLibrary(libraryId, targets.map((asset) => asset.id), listingId, folderId, runId, report),
      async (libraryId, native) => await recoverStale(libraryId, native.message, () => ({ message: targets.length > 1 ? CHANGED_SOME : CHANGED_ONE, path: native.path, details: native.message })) !== null,
    );
  }, [client, runLibraryMove, recoverStale]);
  const undoLibraryMove = useCallback((undoId: string, onProgress: (progress: LibraryMoveProgress) => void): Promise<LibraryMoveRun> => (
    runLibraryMove(onProgress, (libraryId, runId, report) => client.undoLibraryMove(libraryId, undoId, runId, report), null)
  ), [client, runLibraryMove]);
  /** Makes a folder in `parent` and refreshes once inside the operation, so the new row is there when this resolves. */
  const createFolder = useCallback(async (parent: Asset, name: string): Promise<NewFolderOutcome> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current || parent.kind !== "folder" || parent.status === "missing") return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setMoving(true);
    setError(null);
    try {
      const folderId = await client.createFolder(libraryId, parent.id, name);
      if (!live()) return { status: "stale" };
      appliedToken.current = null;
      dismissCleanupNotice();
      setValidation(null);
      setExportResult(null);
      await refreshInOperation(libraryId);
      return live() ? { status: "done", folderId } : { status: "stale" };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      const native = toAppError(failure);
      const refreshed = await recoverStale(libraryId, native.message, () => ({ message: CHANGED_FOLDER, path: native.path, details: native.message }));
      if (refreshed) return { status: "stale-refreshed" };
      // An answer that never came leaves open whether the folder is there.
      scheduler.current?.nudge();
      return { status: "refused", error: native };
    } finally {
      endOperation();
      if (mounted.current) setMoving(false);
    }
  }, [client, dismissCleanupNotice, refreshInOperation, recoverStale]);
  /** Looks at dropped items for the Add dialog. Changes nothing. */
  const chooseFiles = useCallback(async (kind: ChosenKind): Promise<string | null> => {
    let chosen: string | null = null;
    const current = await runNativeOperation(async (libraryId) => { chosen = await client.chooseFiles(libraryId, kind); }, () => true);
    if (!current && chosen !== null) forgetDrop(chosen);
    return current ? chosen : null;
  }, [client, runNativeOperation]);
  /** "none" when there are no files on the clipboard. After an error, or when nothing could start, "failed". */
  const pasteFiles = useCallback(async (): Promise<{ dropId: string } | "none" | "failed"> => {
    let pasted: string | null = null;
    const current = await runNativeOperation(async (libraryId) => { pasted = await client.pasteFiles(libraryId); }, () => true);
    if (!current && pasted !== null) forgetDrop(pasted);
    if (!current) return "failed";
    return pasted === null ? "none" : { dropId: pasted };
  }, [client, runNativeOperation]);
  /** Null after an error, which is shown or answered with a fresh list. */
  const waitForUnpacking = useCallback(async (zips: readonly Asset[], inside?: string): Promise<string | null> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current || zips.length === 0) return null;
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setError(null);
    try {
      const waiting = await client.waitForUnpacking(libraryId, zips.map((zip) => zip.id), ...(inside === undefined ? [] : [inside]));
      if (live()) return waiting;
      forgetDrop(waiting);
      return null;
    } catch (failure) {
      if (!live()) return null;
      const native = toAppError(failure);
      if (!await recoverStale(libraryId, native.message, () => ({ message: zips.length > 1 ? CHANGED_SOME : CHANGED_ONE, path: native.path, details: native.message }))) setError(native);
      return null;
    } finally {
      endOperation();
    }
  }, [client, recoverStale]);
  const previewDrop = useCallback(async (folder: Asset, dropId: string): Promise<PreviewDropOutcome> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    try {
      const outcome = await stoppable<LibraryMoveProgress, DropPreview>(libraryId, live, () => {}, (runId) => client.previewDrop(libraryId, folder.id, dropId, runId));
      return live() ? outcome : { status: "stale" };
    } catch (failure) {
      return live() ? { status: "failed", error: toAppError(failure) } : { status: "stale" };
    } finally {
      endOperation();
    }
  }, [client, stoppable]);
  /** Gives the new items `tags`, and what was unpacked from `zips` their tags and notes. Returns the rows after it, and what did not work. */
  const describeAdded = useCallback(async (libraryId: string, added: readonly AddedItem[], zips: readonly Asset[], tags: readonly string[], singles: readonly string[], rows: Asset[], live: () => boolean): Promise<{ assets: Asset[]; notSaved?: string }> => {
    const problem = (outcome: TagChangeOutcome) => outcome.status === "done" ? outcome.result.error && (outcome.result.error.details ?? outcome.result.error.message) : outcome.status === "refused" ? outcome.error.message : CHANGED_ONE;
    const what = zips.length > 0 ? "tags and notes" : "tags";
    const planned = planNewTags(added, zips, rows, tags, singles);
    let now = rows;
    if (planned.changes.length > 0) {
      const outcome = await commitTagEdit(libraryId, planned.changes.map(({ asset }) => asset), () => client.changeTags(libraryId, tagChanges(planned.changes)), (saved) => { now = withRows(now, saved); }, false, live);
      const reason = problem(outcome);
      if (reason) return { assets: now, notSaved: `The ${what} could not be saved: ${reason}` };
    }
    // Saving the tags gave the rows new revisions.
    const notes = planNotesCopy(added, zips, now);
    if (notes.changes.length > 0) {
      const outcome = await commitTagEdit(libraryId, notes.changes.map(({ asset }) => asset), () => client.changeNotes(libraryId, notes.changes.map(({ asset, notes: text }) => ({ assetId: asset.id, expectedRevision: asset.metadataRevision!, notes: text }))), (saved) => { now = withRows(now, saved); }, false, live);
      const reason = problem(outcome);
      if (reason) return { assets: now, notSaved: `The notes could not be saved: ${reason}` };
    }
    const left = [...new Set([...planned.left, ...notes.left])];
    return { assets: now, ...(left.length > 0 && { notSaved: `The ${what} could not be saved completely for ${left.join(", ")}.` }) };
  }, [client, commitTagEdit]);
  /**
   * Copies dropped items into `folder` and refreshes once inside the operation, so the new rows are there when this resolves. They get `tags`, and
   * what is unpacked from `zips` of the library also their tags and notes; `notSaved` says when they didn't.
   */
  const addDropped = useCallback(async (folder: Asset, dropId: string, unpack: boolean, onProgress: (progress: LibraryMoveProgress) => void, zips: readonly Asset[] = [], tags: readonly string[] = [], singles: readonly string[] = []): Promise<AddDroppedOutcome> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setMoving(true);
    setError(null);
    try {
      const outcome = await stoppable<LibraryMoveProgress, DropOutcome>(libraryId, live, onProgress, (runId, report) => client.addDropped(libraryId, folder.id, dropId, unpack, runId, report));
      if (!live()) return { status: "stale" };
      if (outcome.status === "cancelled") return outcome;
      const { result } = outcome;
      if (result.added.length === 0) return { status: "done", result, assets: null };
      appliedToken.current = null;
      dismissCleanupNotice();
      setValidation(null);
      setExportResult(null);
      const fresh = await refreshInOperation(libraryId);
      const described = !live() || (zips.length === 0 && tags.length === 0) ? null : fresh ? await describeAdded(libraryId, result.added, zips, tags, singles, fresh.assets, live) : { assets: null, notSaved: `The ${zips.length > 0 ? "tags and notes" : "tags"} were not saved, because the list could not be read again.` };
      return live() ? { status: "done", result, assets: fresh?.assets ?? null, ...described } : { status: "stale" };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      const native = toAppError(failure);
      if (await recoverStale(libraryId, native.message, () => ({ message: CHANGED_FOLDER, path: native.path, details: native.message }))) return { status: "stale-refreshed" };
      // An answer that never came leaves open whether anything was added.
      scheduler.current?.nudge();
      return { status: "refused", error: native };
    } finally {
      endOperation();
      if (mounted.current) setMoving(false);
    }
  }, [client, stoppable, dismissCleanupNotice, refreshInOperation, recoverStale, describeAdded]);
  const previewAsset = useCallback(async (asset: Asset): Promise<PreviewResult | null> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || asset.status === "missing" || scanBusy.current || operation.current) return null;
    const generation = scanGeneration.current;
    const result = await client.previewAsset(libraryId, asset.id);
    return mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId ? result : null;
  }, [client]);
  /**
   * Reads one model's mesh. The details panel and the preview window share one request and the last mesh, so showing
   * a model in both parses it once; a new request in native replaces any older one. Not serialized with mutations: it
   * only reads, like `previewAsset`. Native errors arrive as their messages; undecodable bytes get a plain message.
   */
  const previewModel = useCallback(async (asset: Asset): Promise<ModelMesh | null> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || asset.status === "missing" || scanBusy.current || operation.current) return null;
    const key = [libraryId, asset.id, asset.modifiedAt ?? "", String(asset.sizeBytes ?? "")].join("\u0000");
    if (modelCache.current?.key === key) return modelCache.current.mesh;
    if (modelRequest.current?.key === key) return modelRequest.current.promise;
    const generation = scanGeneration.current;
    const promise = (async () => {
      const mesh = meshFrom(await client.previewModel(libraryId, asset.id));
      if (!mounted.current || generation !== scanGeneration.current || stateRef.current.activeLibraryId !== libraryId) return null;
      modelCache.current = { key, mesh };
      return mesh;
    })();
    const request = { key, promise };
    modelRequest.current = request;
    void promise.catch(() => {}).finally(() => { if (modelRequest.current === request) modelRequest.current = null; });
    return promise;
  }, [client]);
  /**
   * Reads one file's PDF bytes or Office text preview. The details panel and the preview window share one request and the
   * last result, like `previewModel`. Reads only, so it is not serialized with mutations, and a result that arrives
   * after the library or the scan changed is dropped.
   */
  const sharedPreview = useCallback(<T,>(
    cache: { current: { key: string; value: T } | null },
    request: { current: { key: string; promise: Promise<T | null> } | null },
    asset: Asset,
    read: (libraryId: string) => Promise<T>,
  ): Promise<T | null> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || asset.status === "missing" || scanBusy.current || operation.current) return Promise.resolve(null);
    const key = [libraryId, asset.id, asset.modifiedAt ?? "", String(asset.sizeBytes ?? "")].join("\u0000");
    if (cache.current?.key === key) return Promise.resolve(cache.current.value);
    if (request.current?.key === key) return request.current.promise;
    const generation = scanGeneration.current;
    const promise = (async () => {
      const value = await read(libraryId);
      if (!mounted.current || generation !== scanGeneration.current || stateRef.current.activeLibraryId !== libraryId) return null;
      cache.current = { key, value };
      return value;
    })();
    const pending = { key, promise };
    request.current = pending;
    void promise.catch(() => {}).finally(() => { if (request.current === pending) request.current = null; });
    return promise;
  }, [client]);
  const previewPdf = useCallback((asset: Asset): Promise<ArrayBuffer | null> => (
    sharedPreview(pdfCache, pdfRequest, asset, (libraryId) => client.previewPdf(libraryId, asset.id))
  ), [client, sharedPreview]);
  const previewDocument = useCallback((asset: Asset): Promise<DocumentPreview | null> => (
    sharedPreview(documentCache, documentRequest, asset, (libraryId) => client.previewDocument(libraryId, asset.id))
  ), [client, sharedPreview]);
  const previewModelFacts = useCallback((asset: Asset): Promise<ModelFacts | null> => (
    sharedPreview(modelFactsCache, modelFactsRequest, asset, (libraryId) => client.previewModelFacts(libraryId, asset.id))
  ), [client, sharedPreview]);
  const previewPrint = useCallback((asset: Asset): Promise<PrintFacts | null> => (
    sharedPreview(printCache, printRequest, asset, (libraryId) => client.previewPrint(libraryId, asset.id))
  ), [client, sharedPreview]);
  const previewZip = useCallback((asset: Asset): Promise<ZipContents | null> => (
    sharedPreview(zipCache, zipRequest, asset, (libraryId) => client.previewZip(libraryId, asset.id))
  ), [client, sharedPreview]);
  /** Where a file was downloaded from. Null also when it can't be told right now. */
  const fileSource = useCallback(async (asset: Asset): Promise<FileSource | null> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId) return null;
    const source = await client.fileSource(libraryId, asset.id);
    return stateRef.current.activeLibraryId === libraryId ? source : null;
  }, [client]);
  /** One file of a ZIP. Not cached, and dropped like the previews above when it arrives too late. */
  const previewZipItem = useCallback(async (asset: Asset, inside: string): Promise<ZipItem | null> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || scanBusy.current || operation.current) return null;
    const generation = scanGeneration.current;
    const item: ZipItem = zipItemKind(inside) === "model"
      ? { kind: "model", mesh: meshFrom(await client.previewZipModel(libraryId, asset.id, inside)) }
      : { kind: "file", preview: await client.previewZipItem(libraryId, asset.id, inside) };
    return mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId ? item : null;
  }, [client]);
  const previewVideo = useCallback((asset: Asset, readAll = false): Promise<VideoSource | null> => {
    // The answer to "read all of it" takes the place of the question, for the details panel and the window alike.
    if (readAll && videoCache.current?.value.kind === "needsFullRead") {
      videoCache.current = null;
      videoRequest.current = null;
    }
    return sharedPreview(videoCache, videoRequest, asset, (libraryId) => client.prepareVideo(libraryId, asset.id, readAll));
  }, [client, sharedPreview]);
  /** Subtitles beside a video, or null while the library can't be read. Not cached: they are small, and may have been edited. */
  const previewSubtitles = useCallback(async (asset: Asset): Promise<Subtitles | null> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || asset.status === "missing" || scanBusy.current) return null;
    return client.loadSubtitles(libraryId, asset.id);
  }, [client]);
  /** One subtitle track inside a video, or null while the library can't be read. A `null` track stops a running read. */
  const previewInsideSubtitles = useCallback(async (asset: Asset, track: number | null, readAll = false): Promise<InsideSubtitles | null> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || (track !== null && scanBusy.current)) return null;
    return client.loadInsideSubtitles(libraryId, asset.id, track, readAll);
  }, [client]);
  /** Card thumbnails. Reads only, so they are not serialized with mutations; a library change forgets them all. */
  const thumbnails = useMemo(() => createThumbnailApi({
    store: thumbnailStore.current as ThumbnailStore,
    client,
    activeLibraryId: () => stateRef.current.activeLibraryId,
    // Saved and pre-Rescan rows are not in native's scan yet: a kept picture shows, any other waits for the scan.
    live: () => !scanBusy.current,
  }), [client]);
  useEffect(() => { thumbnailStore.current?.clear(); }, [state.activeLibraryId]);
  useEffect(() => () => {
    // Unmount has no error surface. Cancellation is best effort; the stale-result guards drop whatever still arrives.
    const running = activeRename.current;
    if (running?.kind === "preview" && !running.cancelled) void client.cancelScan(running.libraryId, running.scanId).catch(() => {});
    const importing = activeImport.current;
    if (importing && !importing.cancelled) void client.cancelScan(importing.libraryId, importing.scanId).catch(() => {});
    const movingAway = activeLibraryMove.current;
    if (movingAway && !movingAway.cancelled) void client.cancelScan(movingAway.libraryId, movingAway.runId).catch(() => {});
    const searching = activeSearch.current;
    if (searching && !searching.cancelled) void client.cancelScan(searching.libraryId, searching.searchId).catch(() => {});
  }, [client]);

  const previewTagRename = useCallback(async (input: RenamePreviewInput): Promise<RenamePreviewResult> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    const normalized = normalizeRenameMapping(input.mode, input.source, input.destination);
    if (!normalized.ok) return { status: "invalid", error: normalized.error };
    // The one canonical derivation covers the active query and every saved search before each request.
    const migration = deriveRenameMigration({
      libraryId, activeFilters: input.activeFilters, savedSearches: stateRef.current.savedSearches ?? [], mapping: normalized.mapping,
    });
    if (migration.blockers.length > 0) return { status: "blocked", blockers: migration.blockers };

    beginOperation();
    pendingRename.current = null;
    const generation = scanGeneration.current;
    const request: ActiveRename = { kind: "preview", libraryId, scanId: crypto.randomUUID(), cancelled: false };
    activeRename.current = request;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId && activeRename.current === request;
    setRenamePreviewing(true);
    setRenameProgress(0);
    setError(null);
    const nativeRequest: RenamePreviewRequest = {
      libraryId, scanId: request.scanId, mode: input.mode, source: input.source, destination: input.destination,
      normalizedMapping: normalized.mapping,
      savedSearchReplacements: migration.replacements.map(({ searchId, expectedFilters, filters }) => ({ searchId, expectedFilters, filters })),
    };
    try {
      const outcome = await client.previewTagRename(nativeRequest, (update) => {
        if (live() && !request.cancelled && update.libraryId === libraryId && update.scanId === request.scanId) setRenameProgress(update.visited);
      });
      if (!live()) return { status: "stale" };
      if (request.cancelled) return { status: "cancelled" };
      switch (outcome.status) {
        case "cancelled": return { status: "cancelled" };
        case "discarded": return { status: "discarded", reason: outcome.reason };
        case "ready": {
          validateRenamePreview(outcome.preview, nativeRequest);
          // Catalog only: no applyState, scan, selection reset or summary write.
          setAssets(outcome.preview.scan.assets);
          setIssues(outcome.preview.scan.issues);
          appliedToken.current = outcome.preview.scan.catalogToken;
          const targetIds = new Set(outcome.preview.targets.map((target) => target.assetId));
          pendingRename.current = {
            previewId: outcome.preview.previewId, libraryId, mapping: outcome.preview.mapping, targets: outcome.preview.targets, migration,
            before: outcome.preview.scan.assets.filter((asset) => targetIds.has(asset.id)),
          };
          return { status: "ready", preview: outcome.preview, migration };
        }
        default: return renameFailure("Rename preview returned an unknown status.");
      }
    } catch (failure) {
      if (!live()) return { status: "stale" };
      if (request.cancelled) return { status: "cancelled" };
      setError(toAppError(failure));
      return { status: "failed" };
    } finally {
      if (activeRename.current === request) activeRename.current = null;
      endOperation();
      if (mounted.current) setRenamePreviewing(false);
    }
  }, [client]);

  const cancelTagRenamePreview = useCallback(async (): Promise<boolean> => {
    const request = activeRename.current;
    if (!client.isDesktop || !request || request.kind !== "preview" || request.cancelled) return false;
    request.cancelled = true;
    try {
      return await client.cancelScan(request.libraryId, request.scanId);
    } catch (failure) {
      if (mounted.current && stateRef.current.activeLibraryId === request.libraryId) setError(toAppError(failure));
      return false;
    }
  }, [client]);

  const applyTagRename = useCallback(async (previewId: string, activeQuery: ActiveQueryBinding, onRenamed?: TagsRenamed): Promise<RenameApplyHookResult> => {
    const libraryId = stateRef.current.activeLibraryId;
    const pending = pendingRename.current;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current || !pending || pending.previewId !== previewId || pending.libraryId !== libraryId) return { status: "unavailable" };
    // Native consumes the preview on any outcome, so a retry always needs a fresh one.
    pendingRename.current = null;
    beginOperation();
    const generation = scanGeneration.current;
    const request: ActiveRename = { kind: "apply", libraryId, scanId: previewId, cancelled: false };
    activeRename.current = request;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setRenameApplying(true);
    setError(null);
    try {
      const result = await client.applyTagRename(libraryId, previewId);
      if (!live()) return { status: "stale" };
      validateRenameApply(result, pending, stateRef.current.savedSearches ?? []);
      // Everything below runs only for a fully validated result, including partial results that carry an error.
      if (result.committed.length > 0) {
        appliedToken.current = null;
        dismissCleanupNotice();
        trackUsage({ name: "tag_rename" });
        const committed = new Map(result.committed.map((asset) => [asset.id, asset]));
        setAssets((rows) => rows.map((row) => committed.get(row.id) ?? row));
      }
      if (result.savedSearches.length > 0) {
        const returned = new Map(result.savedSearches.map((search) => [search.id, search]));
        const updated = { ...stateRef.current, savedSearches: (stateRef.current.savedSearches ?? []).map((search) => returned.get(search.id) ?? search) };
        stateRef.current = updated;
        setState(updated);
      }
      let queryUpdated = false;
      const { before, after, changed } = pending.migration.activeQuery;
      // Compare-and-set: a query the user edited while the rename ran is theirs and is never overwritten.
      if (result.outcome === "complete" && result.queryMigrated && changed && activeQuery.read() === before) {
        activeQuery.write(after);
        queryUpdated = true;
      }
      // A prefix rename that wrote every sidecar renames the category, so its pin follows. Partial results keep the pin on
      // the old name, which still has rows; the retry that finishes the rename moves it.
      let pinFailure: string | undefined;
      let pin: RenameChange["pin"] = null;
      const { mapping } = result;
      if (mapping.mode === "prefix" && result.failed.length === 0 && result.unattempted.length === 0
        && (stateRef.current.pinnedCategories ?? []).some((pin) => pin.libraryId === libraryId && pin.name === mapping.source)) {
        const merged = (stateRef.current.pinnedCategories ?? []).some((item) => item.libraryId === libraryId && item.name === mapping.destination);
        try {
          const next = await client.renamePinnedCategory(libraryId, mapping.source, mapping.destination);
          if (live() && next.activeLibraryId === libraryId) {
            const updated = { ...stateRef.current, pinnedCategories: next.pinnedCategories ?? [] };
            stateRef.current = updated;
            setState(updated);
            pin = merged ? "merged" : "moved";
          }
        } catch (failure) {
          pinFailure = `The category was renamed, but its pin could not be moved. Pin the new name again. ${toAppError(failure).message}`;
        }
      }
      if (result.error) {
        // Partial or settings-failed: the rows shown no longer match a scan, so the next refresh sends no token.
        appliedToken.current = null;
        setError(result.error);
        // The retry that finishes the rename moves the pin too.
        pinFailure = undefined;
      }
      if (live()) {
        const now = new Map(result.savedSearches.map((search) => [search.id, search]));
        onRenamed?.({
          mapping, before: pending.before, after: result.committed, pin, query: queryUpdated ? { before, after } : null,
          searches: pending.migration.replacements.flatMap(({ searchId, name, expectedFilters, filters }) => {
            const saved = now.get(searchId);
            return saved && sameFilters(saved.filters, filters) ? [{ id: searchId, name, before: expectedFilters, after: filters }] : [];
          }),
        });
      }
      return pinFailure ? { status: "applied", result, queryUpdated, pinFailure } : { status: "applied", result, queryUpdated };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      setError(toAppError(failure));
      return { status: "failed" };
    } finally {
      if (activeRename.current === request) activeRename.current = null;
      endOperation();
      if (mounted.current) setRenameApplying(false);
    }
  }, [client, trackUsage, dismissCleanupNotice]);

  /** Reads files to find those with the same contents. Changes nothing. */
  const findDuplicates = useCallback(async (folderId: string, onProgress: (progress: DuplicateProgress) => void, assetId?: string): Promise<FindDuplicatesResult> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const request = { libraryId, searchId: crypto.randomUUID(), cancelled: false };
    activeSearch.current = request;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    let askedAgain = false;
    setError(null);
    try {
      const outcome = await client.findDuplicates(libraryId, folderId, request.searchId, (update) => {
        if (!live() || update.searchId !== request.searchId) return;
        if (!request.cancelled) { onProgress(update); return; }
        // A stop sent before native knew the search has to be sent again.
        if (askedAgain) return;
        askedAgain = true;
        void client.cancelScan(libraryId, request.searchId).catch(() => {});
      }, ...(assetId === undefined ? [] : [assetId]));
      if (!live()) return { status: "stale" };
      return request.cancelled ? { status: "cancelled" } : outcome;
    } catch (failure) {
      if (!live()) return { status: "stale" };
      return request.cancelled ? { status: "cancelled" } : { status: "failed", error: toAppError(failure) };
    } finally {
      activeSearch.current = null;
      endOperation();
    }
  }, [client]);

  const cancelFindDuplicates = useCallback((): void => {
    const request = activeSearch.current;
    if (!request || request.cancelled) return;
    request.cancelled = true;
    // Best effort: the search's own answer settles it either way.
    void client.cancelScan(request.libraryId, request.searchId).catch(() => {});
  }, [client]);

  /** Native asks for the file, then compares it with a fresh scan. Nothing is written and the rows stay as they are. */
  const previewBackupImport = useCallback(async (itemIds?: string[]): Promise<BackupImportPreviewResult> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const request = { libraryId, scanId: crypto.randomUUID(), cancelled: false };
    activeImport.current = request;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    let askedAgain = false;
    setImportPreviewing(true);
    setImportProgress(0);
    setError(null);
    try {
      const outcome = await client.previewBackupImport(libraryId, request.scanId, (update) => {
        if (!live() || activeImport.current !== request || update.libraryId !== libraryId || update.scanId !== request.scanId) return;
        if (!request.cancelled) { setImportProgress(update.visited); return; }
        // Native knows the scan ID only once a file is chosen, so a cancel before that has to be sent again.
        if (askedAgain) return;
        askedAgain = true;
        void client.cancelScan(libraryId, request.scanId).catch(() => {});
      }, itemIds);
      if (!live()) return { status: "stale" };
      if (request.cancelled) return { status: "cancelled" };
      if (outcome === null) return { status: "closed" };
      if (outcome.status !== "ready") return { status: outcome.status };
      if (outcome.preview.libraryId !== libraryId || outcome.preview.scanId !== request.scanId) throw new Error("Import preview did not match the active library.");
      return { status: "ready", preview: outcome.preview };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      if (request.cancelled) return { status: "cancelled" };
      setError(toAppError(failure));
      return { status: "failed" };
    } finally {
      activeImport.current = null;
      endOperation();
      if (mounted.current) setImportPreviewing(false);
    }
  }, [client]);

  const cancelBackupImportPreview = useCallback(async (): Promise<void> => {
    const request = activeImport.current;
    if (!request || request.cancelled) return;
    request.cancelled = true;
    // Best effort: the preview's own answer settles it either way.
    await client.cancelScan(request.libraryId, request.scanId).catch(() => false);
  }, [client]);

  const applyBackupImport = useCallback(async (previewId: string): Promise<BackupImportApplyResult> => {
    const libraryId = stateRef.current.activeLibraryId;
    if (!client.isDesktop || !libraryId || operation.current || scanBusy.current) return { status: "unavailable" };
    beginOperation();
    const generation = scanGeneration.current;
    const live = () => mounted.current && generation === scanGeneration.current && stateRef.current.activeLibraryId === libraryId;
    setImportApplying(true);
    setError(null);
    try {
      const result = await client.applyBackupImport(libraryId, previewId);
      if (!live()) return { status: "stale" };
      if (result.libraryId !== libraryId) throw new Error("Import result did not match the active library.");
      if (result.libraryState) applySettings(result.libraryState, libraryId);
      if (result.written.length > 0) {
        // The rows shown are from before the import, so no later refresh may call them unchanged.
        appliedToken.current = null;
        dismissCleanupNotice();
        await refreshInOperation(libraryId);
      }
      return { status: "applied", result };
    } catch (failure) {
      if (!live()) return { status: "stale" };
      // Without a usable answer, what was written is unknown.
      appliedToken.current = null;
      scheduler.current?.nudge();
      setError(toAppError(failure));
      return { status: "failed" };
    } finally {
      endOperation();
      if (mounted.current) setImportApplying(false);
    }
  }, [client, applySettings, dismissCleanupNotice, refreshInOperation]);
  const dismissError = useCallback(() => setError(null), []);

  const setRefreshBlocked = useCallback((blocked: boolean) => {
    refreshBlocked.current = blocked;
    if (blocked) cancelActiveRefresh();
    else scheduler.current?.unblocked();
  }, [client]);
  const setGetRefreshBlocked = useCallback((check: () => boolean) => { getRefreshBlocked.current = check; }, []);
  const setRefreshVisible = useCallback((visible: boolean) => {
    scheduler.current?.visible(visible);
    windowVisible.current = visible;
    setRefreshVisibleState(visible);
  }, []);
  const notifyRefreshFocus = useCallback(() => { scheduler.current?.focus(); }, []);
  /** Cancels a running background refresh and resolves once it has finished (used before installing an update). */
  const cancelBackgroundRefresh = useCallback(async (): Promise<void> => {
    cancelActiveRefresh();
    await refreshDone.current;
  }, [client]);

  const cleanupNotice = useMemo(() => composeCleanupNotice(cleanupSuccess, cleanupFailure), [cleanupSuccess, cleanupFailure]);

  return {
    state, theme: state.theme ?? "workshop", library: state.libraries.find((library) => library.id === state.activeLibraryId) ?? null,
    assets, issues, loading, scanning, scanStopped, progress, error, cancelScan, earlierRows,
    chooseLibrary, activateLibrary, removeLibrary, rescan, editTags, editingAssetId, editNotes, restoreNotes, editingNotesAssetId,
    bulkEditTags, changeTags, changeNotes, undoTagRename, bulkEditing, savedSearches: (state.savedSearches ?? []).filter((search) => search.libraryId === state.activeLibraryId),
    pinnedCategories: (state.pinnedCategories ?? []).filter((pin) => pin.libraryId === state.activeLibraryId).map((pin) => pin.name),
    setCategoryPinned,
    savingSearch, saveSearch, deleteSearch, savingTheme, setTheme, savingUsage, setUsageConsent, trackUsage, performAction, listPrograms, dragOut, copyFiles, openWith, chooseProgram, actionBusy,
    validateMetadata, validation, exportMetadata, exportResult, getReconnectTargets, reconnectAsset, removeMissingEntry, recoveryBusy,
    findDuplicates, cancelFindDuplicates, deleteAssets, deleting, undoDelete, undoBackupImport, renameAssets, moveAssets, listMoveFolders, createMoveFolder, moveToLibrary, undoLibraryMove, stopLibraryMove, chooseFiles, pasteFiles, waitForUnpacking, previewDrop, addDropped, createFolder, moving, previewAsset, previewModel, previewPdf, previewDocument, previewModelFacts, previewPrint, previewZip, previewZipItem, fileSource, readZipNames: client.zipNames, previewVideo, previewSubtitles, previewInsideSubtitles, thumbnails,
    previewTagRename, cancelTagRenamePreview, applyTagRename, renamePreviewing, renameApplying, renameProgress,
    previewBackupImport, cancelBackupImportPreview, applyBackupImport, importPreviewing, importApplying, importProgress,
    dismissError, isDesktop: client.isDesktop,
    setRefreshBlocked, setGetRefreshBlocked, setRefreshVisible, notifyRefreshFocus, cancelBackgroundRefresh,
    liveStatus, liveReason, paused, refreshProblem, refreshHeld, cleanupNotice,
  };
}
