import type { AppTheme } from "./themes";
export type { AppTheme } from "./themes";
export type { RenameMapping, RenameMode } from "./tagRename";
import type { RenameMapping, RenameMode } from "./tagRename";

export type AssetKind = "file" | "folder";
export type AssetStatus = "ready" | "untagged" | "missing" | "warning";

/** Native asset DTO. Row ID is path-derived; metadataId is durable sidecar UUID. */
export interface Asset {
  id: string;
  name: string;
  relativePath: string;
  kind: AssetKind;
  extension: string | null;
  modifiedAt: string | null;
  sizeBytes: number | null;
  tags: string[];
  status: AssetStatus;
  notes?: string;
  metadataId?: string | null;
  metadataState?: "none" | "valid" | "blocked";
  metadataRevision?: string;
}

export interface LibrarySummary {
  id: string;
  name: string;
  rootPath: string;
  assetCount: number;
  lastScanAt: string | null;
}

export type TagMatchMode = "all" | "any";
/** Groups of file extensions; which ones is in fileTypes.ts. */
export type FileType = "model" | "print" | "picture" | "document" | "video" | "archive";
export type KindFilter = "all" | AssetKind | FileType;

export interface SearchFilters {
  query: string;
  view: ViewKey;
  matchMode: TagMatchMode;
  kind: KindFilter;
}

export interface SavedSearch {
  id: string;
  libraryId: string;
  name: string;
  filters: SearchFilters;
}

export interface BulkTagTarget {
  assetId: string;
  expectedRevision: string;
}

/** One item of a tag change, with its own tags to add and remove. */
export interface TagChange extends BulkTagTarget {
  addTags: string[];
  removeTags: string[];
}

/** One item of a notes change, with its complete new notes; an empty text removes them. */
export interface NotesChange extends BulkTagTarget {
  notes: string;
}

/** What an edit of several items' tags or notes saved, and why it stopped if it did. */
export interface BulkTagResult {
  assets: Asset[];
  error: AppError | null;
}

export type UsageConsent = "undecided" | "granted" | "declined";

/** Effective usage-sharing choice reported by native code on every library state. */
export interface UsageSummary {
  available: boolean;
  consent: UsageConsent;
  saved: boolean;
}

/** `usage` is present only on saved and stoppedNotSaved; `reason` only on stoppedNotSaved. */
export interface UsageConsentResult {
  status: "saved" | "busy" | "failed" | "stoppedNotSaved";
  usage?: UsageSummary;
  reason?: "busy" | "failed";
}

/** A sidebar category (the part of a tag before its first colon) pinned in one library; name is trimmed and lowercase. */
export interface PinnedCategory {
  libraryId: string;
  name: string;
}

export interface LibraryState {
  libraries: LibrarySummary[];
  activeLibraryId: string | null;
  savedSearches?: SavedSearch[];
  pinnedCategories?: PinnedCategory[];
  theme?: AppTheme;
  usage?: UsageSummary;
}

export interface AppError {
  message: string;
  path: string | null;
  details: string | null;
}

export interface ScanIssue {
  message: string;
  path: string;
  details: string;
}

/** A program in the "Open with" list. The ID counts only until the next list. */
export interface ProgramChoice {
  id: string;
  name: string;
  isDefault: boolean;
}

export type AssetAction = "open" | "reveal" | "copyFullPath" | "copyRelativePath";

export interface ValidationReport {
  libraryId: string;
  assetsChecked: number;
  issues: ScanIssue[];
  validatedAt: string;
}

export interface ExportResult {
  path: string;
  assetCount: number;
  /** What could not be read and is not in the backup, in words. */
  notIncluded: string[];
}

export interface TrashResult {
  completedIds: string[];
  error: AppError | null;
  /** IDs of items now in the Trash whose tags entry could not be removed; absent when none. */
  metadataLeft?: string[];
  /** An item not in `completedIds` may be in the Trash too; absent when not. A rejected delete moved nothing. */
  maybeMoved?: boolean;
  /** For `undoDelete`; absent when the app can't bring back every item in `completedIds`. */
  undoId?: string;
}

/** What undoing a Delete did. Pinned by fixtures/undo-delete-result.json on both sides. */
export interface UndoDeleteResult {
  /** IDs of items in their old place again. */
  restored: string[];
  /** IDs of items still in the Trash. */
  notRestored: string[];
  /** Those of `restored` whose tags and notes did not come back. */
  withoutTags: string[];
  error: AppError | null;
}

export interface MovedAsset {
  assetId: string;
  from: string;
  to: string;
  newId: string;
}

/** What a rename or move did. Pinned by fixtures/asset-move-result.json on both sides. */
export interface AssetMoveResult {
  /** At their new place, with their tags. */
  moved: MovedAsset[];
  /** Row IDs of items that are where they were. */
  notMoved: string[];
  /** At their new place without their tags, because they could not be put back. */
  leftElsewhere: { from: string; to: string }[];
  /** The tags are at the new place, and the old folder's metadata still holds them too. */
  oldEntriesLeft: boolean;
  error: AppError | null;
}

/** A folder of another library. Pinned by fixtures/library-move.json, also as the answer of `createMoveFolder`. */
export type MoveFolder = Pick<Asset, "id" | "name" | "relativePath">;

/** The folders of another library, read for the Move dialog. Pinned by fixtures/library-move.json on both sides, like the types below. */
export type LibraryFoldersOutcome =
  /** `otherDrive`: the items will be copied, and the originals go to the Trash. */
  | { status: "listed"; listingId: string; folders: MoveFolder[]; otherDrive: boolean }
  | { status: "cancelled" };

export interface LibraryMoveProgress {
  runId: string;
  doneBytes: number;
  /** Every byte is copied and then compared, so this is twice the size of the items. */
  totalBytes: number;
  /** Everything is copied, and the move can't be stopped any more. */
  finishing: boolean;
}

/** `from` and `to` are paths in the library the item left and in the one it went to. */
export interface WentItem {
  assetId: string;
  from: string;
  to: string;
}

export interface LibraryMoveResult {
  /** Only in the other library, with their tags. */
  moved: WentItem[];
  /** Row IDs of items that are where they were. */
  notMoved: string[];
  /** The original did not go to the Trash, and the copy could not be taken back. */
  inBoth: WentItem[];
  /** Paths in the other library where tags without their item are left. */
  tagsLeftThere: string[];
  /** The old library still holds the tags of moved items. */
  oldEntriesLeft: boolean;
  error: AppError | null;
  /** For undoing it; null when it can't be taken back in one step. */
  undoId: string | null;
}

export type LibraryMoveOutcome = { status: "done"; result: LibraryMoveResult } | { status: "cancelled" };

/** A dropped file or folder. Shapes are pinned by `fixtures/drop.json`. */
export interface DroppedItem {
  name: string;
  kind: "file" | "folder";
  /** The name it gets when its own is taken. */
  newName: string | null;
  files: number;
  sizeBytes: number;
  /** Why it can't be added. */
  problem: string | null;
  /** The ZIP file it is unpacked from. */
  from: string | null;
  /** Why a ZIP file is added as it is. Follows "because". */
  note: string | null;
}

/** `unpacked` holds the same items when ZIP files are unpacked, and is null without a ZIP file. */
export type DropPreview = { status: "ready"; items: DroppedItem[]; unpacked: DroppedItem[] | null } | { status: "cancelled" };

export interface AddedItem {
  /** Its row ID in the library. */
  id: string;
  name: string;
  /** The row ID of the ZIP file in the library it was unpacked from. */
  source: string | null;
}

export interface DropResult {
  added: AddedItem[];
  notAdded: { name: string; reason: string }[];
}

export type DropOutcome = { status: "done"; result: DropResult } | { status: "cancelled" };

export interface PreviewResult {
  kind: "text" | "image" | "unsupported";
  content: string | null;
  mimeType: string | null;
  truncated: boolean;
  message: string | null;
}

/** Progress of a duplicate search: first the beginnings of all files that share a size, then those still alike in full. */
export interface DuplicateProgress {
  searchId: string;
  stage: "beginnings" | "contents";
  doneBytes: number;
  totalBytes: number;
}

/** Row IDs of files with exactly the same contents, at least two. */
export interface DuplicateGroup {
  sizeBytes: number;
  assetIds: string[];
}

export interface Duplicates {
  /** The groups that waste most first. */
  groups: DuplicateGroup[];
  groupsLeftOut: number;
  /** Files that were not compared, by reason. */
  onlineOnly: number;
  changed: number;
  unreadable: number;
  /** Why the chosen file itself could not be compared; only for a search for its copies. */
  chosenLeftOut?: "onlineOnly" | "changed" | "unreadable" | null;
}

export type DuplicatesOutcome = { status: "found"; result: Duplicates } | { status: "cancelled" };

export interface ScanProgress {
  libraryId: string;
  scanId: string;
  visited: number;
}

export interface ScanResult {
  libraryId: string;
  scanId: string;
  assets: Asset[];
  issues: ScanIssue[];
  scannedAt: string;
  /** Native content hash of assets and issues; equal tokens mean an unchanged catalog. */
  catalogToken: string;
  /** In how many milliseconds `reconcile_missing` has something to do; absent means nothing is waiting. */
  reconcileInMs?: number;
}

/** The rows a library's last committed scan saved, shown read-only while the next scan runs (`load_saved_catalog`). */
export interface SavedCatalog {
  libraryId: string;
  scannedAt: string;
  assets: Asset[];
  issues: ScanIssue[];
}

/** Why native could not (or can no longer) watch a library; the UI falls back to safety rescans. */
export type WatchDegradeReason = "watch-unavailable" | "watch-error" | "volume-non-local" | "volume-no-alerts" | "watcher-disabled";

/** Result of a background refresh; `result` is set only when the catalog changed. */
export interface RefreshOutcome {
  status: "unchanged" | "changed" | "stale" | "cancelled";
  committed: boolean;
  result: ScanResult | null;
  /** Like `ScanResult.reconcileInMs`; only a completed check (`changed` or `unchanged`) says anything with it. */
  reconcileInMs?: number;
}

/** One thing a cleanup run did or failed to do; `first.path` is library-relative, `.` for the root. */
export interface ReconcileTally {
  count: number;
  first: { path: string; to?: string } | null;
}

/** Reply to `reconcile_missing`. Failures count folders. A `cancelled` run may already have changed something. */
export interface ReconcileResult {
  status: "done" | "nothing" | "cancelled";
  moved: ReconcileTally;
  removed: ReconcileTally;
  restored: ReconcileTally;
  failedWrites: ReconcileTally;
  failedCopies: ReconcileTally;
}

/** Signal pushed over the watch channel; `token` identifies the arm that produced it. */
export type WatchSignal =
  | { token: number; kind: "changed" }
  | { token: number; kind: "degraded"; reason: WatchDegradeReason };

/** Reply to `watch_library`; an unhealthy arm carries the degrade reason. */
export interface WatchArm {
  token: number;
  healthy: boolean;
  reason: WatchDegradeReason | null;
}

export type ViewKey = "all" | "untagged" | "attention";
export type SortKey = "name" | "tags" | "type" | "path" | "modified" | "size" | "status";
export type SortDirection = "asc" | "desc";

/** One saved-search replacement in a native rename preview request; native excludes `name`. */
export interface RenameSavedSearchReplacement {
  searchId: string;
  expectedFilters: SearchFilters;
  filters: SearchFilters;
}

export interface RenamePreviewRequest {
  libraryId: string;
  scanId: string;
  mode: RenameMode;
  source: string;
  destination: string;
  normalizedMapping: RenameMapping;
  savedSearchReplacements: RenameSavedSearchReplacement[];
}

export interface RenameTargetSummary {
  assetId: string;
  relativePath: string;
  kind: AssetKind;
  sidecarOwner: string;
  duplicatesCollapsed: number;
}

export interface RenameCollision {
  from: string;
  to: string;
}

export type RenameSkipReason = "missing" | "blocked";

export interface RenameSkippedRow {
  assetId: string;
  relativePath: string;
  kind: AssetKind;
  reason: RenameSkipReason;
  message: string | null;
}

export interface RenamePreview {
  previewId: string;
  libraryId: string;
  scanId: string;
  mapping: RenameMapping;
  scan: ScanResult;
  targets: RenameTargetSummary[];
  fileCount: number;
  folderCount: number;
  sidecarCount: number;
  destinationExists: boolean;
  collisions: RenameCollision[];
  duplicatesCollapsed: number;
  skipped: RenameSkippedRow[];
  uninspectable: ScanIssue[];
  savedSearchUpdateCount: number;
  settingsRetry: boolean;
}

export type RenameDiscardReason = "mutation" | "library-changed" | "sidecar-changed";

export type RenamePreviewOutcome =
  | { status: "ready"; preview: RenamePreview }
  | { status: "cancelled" }
  | { status: "discarded"; reason: RenameDiscardReason };

export type RenameOutcome = "complete" | "partial" | "settings-failed";

export interface RenameApplyResult {
  previewId: string;
  libraryId: string;
  mapping: RenameMapping;
  committed: Asset[];
  failed: RenameTargetSummary[];
  unattempted: RenameTargetSummary[];
  failingSidecar: string | null;
  skipped: RenameSkippedRow[];
  uninspectable: ScanIssue[];
  savedSearches: SavedSearch[];
  error: AppError | null;
  outcome: RenameOutcome;
  queryMigrated: boolean;
}

/** Tags and notes of one entry, as a backup import shows them. */
export interface BackupEntryValues { tags: string[]; notes: string | null }

export interface BackupImportItem { path: string; kind: AssetKind }

export interface BackupImportNewItem extends BackupImportItem { after: BackupEntryValues }

export interface BackupImportChangedItem extends BackupImportNewItem { before: BackupEntryValues }

/** What one mode would do. Its ID is all that `applyBackupImport` accepts, so the ID decides the mode. */
export interface BackupImportModePreview {
  previewId: string;
  changed: BackupImportChangedItem[];
  upToDate: number;
  /** Sidecars this mode writes, those of the new items included. */
  sidecarCount: number;
}

export type BackupImportSkipReason =
  | "notFound" | "missing" | "duplicateInLibrary" | "duplicateInBackup" | "kindChanged" | "folderNotRead" | "blocked" | "sameTarget" | "unreadableInBackup";

export interface BackupImportSkippedEntry { path: string; reason: BackupImportSkipReason; details: string | null }

/** A saved search as a backup holds it. */
export interface BackupSearch { name: string; filters: SearchFilters }

export interface BackupSkippedSetting { kind: "search" | "category"; name: string | null; reason: "invalid" | "repeated" }

/** What an import would do to saved searches and pinned categories. Only Replace changes those in `differing`. */
export interface BackupSettingsPreview {
  newSearches: BackupSearch[];
  differing: { name: string; before: SearchFilters; after: SearchFilters }[];
  newCategories: string[];
  upToDate: number;
  skipped: BackupSkippedSetting[];
}

/** How many saved searches and pinned categories were imported or taken back; `left` if they still wait. */
export interface BackupSettingsDone { searches: number; categories: number; left: boolean }

/** Tag colors and favorite folders as a backup has them. */
export interface BackupLooks { tagColors: Record<string, string>; favoriteFolders: string[]; singleGroups: string[] }

export interface BackupImportPreview {
  libraryId: string;
  scanId: string;
  backupName: string;
  backupRoot: string;
  exportedAt: string;
  otherLibrary: boolean;
  /** Items without an entry; both modes give them the backup's. */
  newItems: BackupImportNewItem[];
  keep: BackupImportModePreview;
  replace: BackupImportModePreview;
  skipped: BackupImportSkippedEntry[];
  /** Folders of the library that native could not read completely. Items that moved there are not recognized. */
  unreadFolders: string[];
  settings: BackupSettingsPreview;
  looks: BackupLooks;
  /** Chosen items the backup has nothing for; empty for an import of the whole library. */
  notInBackup: string[];
}

export type BackupImportPreviewOutcome =
  | { status: "ready"; preview: BackupImportPreview }
  | { status: "cancelled" }
  | { status: "discarded" };

export interface BackupImportResult {
  libraryId: string;
  written: BackupImportItem[];
  failed: BackupImportItem[];
  unattempted: BackupImportItem[];
  failingSidecar: string | null;
  error: AppError | null;
  /** For `undoBackupImport`; null when nothing was written. */
  undoId: string | null;
  settings: BackupSettingsDone;
  /** The app's settings afterwards, if the import changed them. */
  libraryState: LibraryState | null;
}

export type UndoImportReason = "changed" | "gone" | "unreadable";

/** What undoing a backup import did. Pinned by fixtures/undo-import-result.json on both sides. */
export interface UndoImportResult {
  libraryId: string;
  /** Items that have their entry from before the import again, or none if they had none. */
  undone: BackupImportItem[];
  leftAlone: { path: string; reason: UndoImportReason }[];
  /** Items not reached because a write failed; another undo continues with them. */
  notUndone: BackupImportItem[];
  error: AppError | null;
  settings: BackupSettingsDone;
  /** Saved searches changed since the import, left as they are. */
  keptSearches: string[];
  libraryState: LibraryState | null;
}

/** Files dragged from another program over the window, or dropped on it. Never a path. */
export type DropSignal =
  | { phase: "over"; x: number; y: number; viewHeight: number; count: number }
  | { phase: "dropped"; x: number; y: number; viewHeight: number; count: number; dropId: string }
  | { phase: "left" };

/** What the system's window for choosing offers. */
export type ChosenKind = "files" | "folders";

/** Where the browser noted that it downloaded a file from; either may be missing. */
export interface FileSource { page: string | null; file: string | null }
