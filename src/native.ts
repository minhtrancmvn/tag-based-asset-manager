import { Channel, convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import type { FileSource,
  ChosenKind, DropOutcome, DropPreview, DropSignal, LibraryFoldersOutcome, LibraryMoveOutcome, LibraryMoveProgress, MoveFolder,
  AppError, AppTheme, Asset, AssetAction, BackupImportPreviewOutcome, BackupImportResult, BulkTagResult, BulkTagTarget, DuplicateProgress, DuplicatesOutcome, ExportResult, LibraryState, ProgramChoice,
  PreviewResult, ReconcileResult, RefreshOutcome, RenameApplyResult, RenamePreviewOutcome, RenamePreviewRequest, SavedCatalog, ScanProgress, ScanResult,
  AssetMoveResult, NotesChange, SearchFilters, TagChange, TrashResult, UndoDeleteResult, UndoImportResult, UsageConsentResult, ValidationReport, WatchArm, WatchSignal,
} from "./types";
import type { UsageEvent } from "./usage";
import type { DocumentPreview } from "./documentPreview";
import type { ZipContents } from "./zipContents";
import type { ZipNames } from "./zipSearch";
import type { ModelFacts } from "./modelFacts";
import type { PrintFacts } from "./printFacts";
import type { InsideSubtitles, Subtitles } from "./subtitles";
import type { SoundTrack, VideoSource } from "./videoSource";

export interface LibraryClient {
  isDesktop: boolean;
  load: () => Promise<LibraryState>;
  setTheme: (theme: AppTheme) => Promise<LibraryState>;
  choose: () => Promise<LibraryState | null>;
  activate: (libraryId: string) => Promise<LibraryState>;
  remove: (libraryId: string) => Promise<LibraryState>;
  scan: (libraryId: string, scanId: string, onProgress: (progress: ScanProgress) => void) => Promise<ScanResult | null>;
  /** The rows the last committed scan saved for this library and root, or null. Display only: no command acts on them. */
  loadSavedCatalog: (libraryId: string) => Promise<SavedCatalog | null>;
  cancelScan: (libraryId: string, scanId: string) => Promise<boolean>;
  refresh: (libraryId: string, scanId: string, knownToken: string | null) => Promise<RefreshOutcome>;
  /** Moves, removes and restores the entries the last scan found ready. `cancelScan` with the run ID stops it. */
  reconcileMissing: (libraryId: string, runId: string) => Promise<ReconcileResult>;
  watchLibrary: (libraryId: string, onSignal: (signal: WatchSignal) => void) => Promise<WatchArm>;
  unwatchLibrary: (token: number) => Promise<void>;
  /** Compares file contents in the folder with this row ID and below. `cancelScan` with the search ID stops it. */
  findDuplicates: (libraryId: string, folderId: string, searchId: string, onProgress: (progress: DuplicateProgress) => void, assetId?: string) => Promise<DuplicatesOutcome>;
  /** Nothing is deleted unless each file in `keep` is still as the scan saw it. */
  deleteAssets: (libraryId: string, targets: BulkTagTarget[], keep?: string[]) => Promise<TrashResult>;
  /** Takes back the latest Delete, named by its `TrashResult.undoId`. A rejection changed nothing. */
  undoDelete: (libraryId: string, undoId: string) => Promise<UndoDeleteResult>;
  /** `newName` comes without the extension, which native keeps. */
  renameAssets: (libraryId: string, renames: { assetId: string; newName: string; subtitleIds: string[] }[]) => Promise<AssetMoveResult>;
  /** `folderId` is the row ID of a scanned folder; the library folder has one too. */
  moveAssets: (libraryId: string, assetIds: string[], folderId: string) => Promise<AssetMoveResult>;
  /** Scans another library for its folders. `cancelScan` with the run ID stops it, like the two below. */
  listMoveFolders: (libraryId: string, targetId: string, runId: string, onProgress: (progress: ScanProgress) => void) => Promise<LibraryFoldersOutcome>;
  /** Makes an empty folder in the library of this listing, in a folder on it. The move then accepts the new one too. */
  createMoveFolder: (libraryId: string, listingId: string, parentId: string, name: string) => Promise<MoveFolder>;
  /** `folderId` is one that `listMoveFolders` or `createMoveFolder` gave with this listing ID. A rejection or a stop changed nothing. */
  moveToLibrary: (libraryId: string, assetIds: string[], listingId: string, folderId: string, runId: string, onProgress: (progress: LibraryMoveProgress) => void) => Promise<LibraryMoveOutcome>;
  /** Takes back the latest move to another library, named by its `undoId`. */
  undoLibraryMove: (libraryId: string, undoId: string, runId: string, onProgress: (progress: LibraryMoveProgress) => void) => Promise<LibraryMoveOutcome>;
  /** Looks at the items of a drop, named by the ID the drop came with. Changes nothing. */
  /** Opens the system's window. The ID of what was chosen, for `previewDrop` and `addDropped`; null after Cancel. */
  chooseFiles: (libraryId: string, kind: ChosenKind) => Promise<string | null>;
  /** The ID of the files on the system's clipboard, or null when there are none. They wait like chosen ones. */
  pasteFiles: (libraryId: string) => Promise<string | null>;
  /** Lets ZIP files of one folder of the library wait to be unpacked there. The ID for `previewDrop` and `addDropped`. */
  waitForUnpacking: (libraryId: string, assetIds: string[], inside?: string) => Promise<string>;
  previewDrop: (libraryId: string, folderId: string, dropId: string, runId: string) => Promise<DropPreview>;
  /** Copies the items of a drop into a scanned folder. A rejection or a stop added nothing. */
  addDropped: (libraryId: string, folderId: string, dropId: string, unpack: boolean, runId: string, onProgress: (progress: LibraryMoveProgress) => void) => Promise<DropOutcome>;
  /** Makes an empty folder in a scanned folder and resolves to its row ID. */
  createFolder: (libraryId: string, parentId: string, name: string) => Promise<string>;
  previewAsset: (libraryId: string, assetId: string) => Promise<PreviewResult>;
  /** 3MF, STL or OBJ mesh as raw bytes in the native `model_mesh::encode` layout. */
  previewModel: (libraryId: string, assetId: string) => Promise<ArrayBuffer>;
  /** Like `previewModel` for a card thumbnail: never stops or is stopped by another request, and refuses STEP. */
  previewModelThumbnail: (libraryId: string, assetId: string) => Promise<ArrayBuffer>;
  /** A PDF's bytes, for the PDF viewer. */
  previewPdf: (libraryId: string, assetId: string) => Promise<ArrayBuffer>;
  /** Text preview of a Word, Excel or PowerPoint file. */
  previewDocument: (libraryId: string, assetId: string) => Promise<DocumentPreview>;
  /** Lists what is in a ZIP file. */
  /** What a 3MF, FreeCAD or Blender file says about itself. */
  previewModelFacts: (libraryId: string, assetId: string) => Promise<ModelFacts>;
  /** What a slicer noted in a print file. Reads only its beginning and end. */
  previewPrint: (libraryId: string, assetId: string) => Promise<PrintFacts>;
  previewZip: (libraryId: string, assetId: string) => Promise<ZipContents>;
  /** A picture or text file in a ZIP; `inside` is its path as `previewZip` lists it. A newer request stops an older one, unless it is `forCard`. */
  previewZipItem: (libraryId: string, assetId: string, inside: string, forCard?: boolean) => Promise<PreviewResult>;
  /** The mesh of a 3D model in a ZIP, in the layout of `previewModel`. */
  previewZipModel: (libraryId: string, assetId: string, inside: string, forCard?: boolean) => Promise<ArrayBuffer>;
  zipNames: (libraryId: string, assetIds: string[]) => Promise<ZipNames[]>;
  /** Where a file was downloaded from, or null. Reads only what the system keeps beside the file. */
  fileSource: (libraryId: string, assetId: string) => Promise<FileSource | null>;
  /** Prepares a video for playback from the app's private streaming address, or says why it can't play. */
  /** `readAll` allows reading a very large MKV file once; without it such a file answers `needsFullRead`. */
  prepareVideo: (libraryId: string, assetId: string, readAll?: boolean) => Promise<VideoSource>;
  /** The subtitle files beside a video, under its name. */
  loadSubtitles: (libraryId: string, assetId: string) => Promise<Subtitles>;
  /** Reads one track inside a video; a newer call stops an older one, and `null` only does that. */
  loadInsideSubtitles: (libraryId: string, assetId: string, track: number | null, readAll: boolean) => Promise<InsideSubtitles>;
  /** The card picture kept from an earlier drawing of this file, or null. Never reads the library, so it works before a scan. */
  loadSavedThumbnail: (libraryId: string, file: DrawnFile) => Promise<string | null>;
  /** Keeps a card picture for the next start. False or an error means it wasn't kept, for example because the file changed. */
  saveThumbnail: (libraryId: string, file: DrawnFile, picture: string) => Promise<boolean>;
  /** Like `prepareVideo` for a card thumbnail: kept apart from the video being played. */
  prepareVideoThumbnail: (libraryId: string, assetId: string) => Promise<VideoSource>;
  editTags: (libraryId: string, assetId: string, expectedRevision: string, addTags: string[], removeTags: string[]) => Promise<Asset>;
  editNotes: (libraryId: string, assetId: string, expectedRevision: string, notes: string) => Promise<Asset>;
  bulkEditTags: (libraryId: string, targets: BulkTagTarget[], addTags: string[], removeTags: string[]) => Promise<BulkTagResult>;
  /** Like `bulkEditTags`, with separate lists for each item. */
  changeTags: (libraryId: string, changes: TagChange[]) => Promise<BulkTagResult>;
  /** Replaces the notes of several items, each with its own text. */
  changeNotes: (libraryId: string, changes: NotesChange[]) => Promise<BulkTagResult>;
  saveSearch: (libraryId: string, name: string, filters: SearchFilters, searchId: string | null) => Promise<LibraryState>;
  deleteSearch: (libraryId: string, searchId: string) => Promise<LibraryState>;
  setCategoryPinned: (libraryId: string, category: string, pinned: boolean) => Promise<LibraryState>;
  /** Moves the pin of a renamed category to its new name in one settings write; no pin means no change. */
  renamePinnedCategory: (libraryId: string, from: string, to: string) => Promise<LibraryState>;
  performAction: (libraryId: string, assetId: string, action: AssetAction) => Promise<void>;
  /** The programs that can open all of these files. */
  listPrograms: (libraryId: string, assetIds: string[]) => Promise<ProgramChoice[]>;
  /** Resolves when the drag has ended: whether another program took the items. */
  dragOut: (libraryId: string, assetIds: string[]) => Promise<boolean>;
  /** Puts the items on the system's clipboard, or none of them. */
  copyFiles: (libraryId: string, assetIds: string[]) => Promise<void>;
  openWith: (libraryId: string, assetIds: string[], programId: string) => Promise<void>;
  /** Asks for a program in the system's file window. `false` when none was chosen. */
  chooseProgram: (libraryId: string, assetIds: string[]) => Promise<boolean>;
  validateMetadata: (libraryId: string) => Promise<ValidationReport>;
  exportMetadata: (libraryId: string) => Promise<ExportResult | null>;
  getReconnectTargets: (libraryId: string, assetId: string, expectedRevision: string) => Promise<Asset[]>;
  reconnectAsset: (libraryId: string, assetId: string, expectedRevision: string, targetAssetId: string) => Promise<ScanResult>;
  removeMissingEntry: (libraryId: string, assetId: string, expectedRevision: string) => Promise<ScanResult>;
  previewTagRename: (request: RenamePreviewRequest, onProgress: (progress: ScanProgress) => void) => Promise<RenamePreviewOutcome>;
  applyTagRename: (libraryId: string, previewId: string) => Promise<RenameApplyResult>;
  /** Native opens the file picker, reads the backup and compares it with a fresh scan. Null when the picker is closed. `cancelScan` with the scan ID stops it. With row IDs only those items, and what lies in them, are restored. */
  previewBackupImport: (libraryId: string, scanId: string, onProgress: (progress: ScanProgress) => void, itemIds?: string[]) => Promise<BackupImportPreviewOutcome | null>;
  /** The preview ID also decides the mode; it is used once. */
  applyBackupImport: (libraryId: string, previewId: string) => Promise<BackupImportResult>;
  /** Takes back the latest import, named by its `BackupImportResult.undoId`. A rejection changed nothing. */
  undoBackupImport: (libraryId: string, undoId: string) => Promise<UndoImportResult>;
  setUsageConsent: (consent: "granted" | "declined") => Promise<UsageConsentResult>;
  trackUsage: (event: UsageEvent) => Promise<void>;
}

export function toAppError(value: unknown): AppError {
  if (!(value instanceof Error) && typeof value === "object" && value !== null && "message" in value && typeof value.message === "string") {
    return {
      message: value.message,
      path: "path" in value && typeof value.path === "string" ? value.path : null,
      details: "details" in value && typeof value.details === "string" ? value.details : null,
    };
  }
  return { message: "Operation could not finish. Try again or choose another library.", path: null, details: typeof value === "string" ? value : String(value) };
}

async function prepareVideoWith(command: string, args: { libraryId: string; assetId: string; readAll?: boolean }): Promise<VideoSource> {
  const source = await invoke<{ kind: "playable"; token: string; mimeType: string; sounds: SoundTrack[]; onlyStart?: boolean } | { kind: "needsFullRead"; bytes: number } | { kind: "unsupported"; message: string }>(command, args);
  // The token is the whole path of the address; `convertFileSrc` makes the platform's form of it.
  if (source.kind !== "playable") return source;
  const { token, ...rest } = source;
  return { ...rest, url: convertFileSrc(token, "tam-media") };
}

function channelFor<T>(onMessage: (message: T) => void): Channel<T> {
  const channel = new Channel<T>();
  channel.onmessage = onMessage;
  return channel;
}

/** One file as a scan saw it. */
export interface DrawnFile {
  assetId: string;
  sizeBytes: number;
  modifiedAt: string;
}

export const nativeClient: LibraryClient = {
  isDesktop: isTauri(),
  load: () => invoke<LibraryState>("library_state"),
  setTheme: (theme) => invoke<LibraryState>("set_app_theme", { theme }),
  choose: () => invoke<LibraryState | null>("choose_library"),
  activate: (libraryId) => invoke<LibraryState>("activate_library", { libraryId }),
  remove: (libraryId) => invoke<LibraryState>("remove_library", { libraryId }),
  editTags: (libraryId, assetId, expectedRevision, addTags, removeTags) => invoke<Asset>("edit_tags", { libraryId, assetId, expectedRevision, addTags, removeTags }),
  editNotes: (libraryId, assetId, expectedRevision, notes) => invoke<Asset>("edit_notes", { libraryId, assetId, expectedRevision, notes }),
  bulkEditTags: (libraryId, targets, addTags, removeTags) => invoke<BulkTagResult>("bulk_edit_tags", { libraryId, targets, addTags, removeTags }),
  changeTags: (libraryId, changes) => invoke<BulkTagResult>("change_tags", { libraryId, changes }),
  changeNotes: (libraryId, changes) => invoke<BulkTagResult>("change_notes", { libraryId, changes }),
  saveSearch: (libraryId, name, filters, searchId) => invoke<LibraryState>("upsert_saved_search", { libraryId, name, filters, searchId }),
  deleteSearch: (libraryId, searchId) => invoke<LibraryState>("delete_saved_search", { libraryId, searchId }),
  setCategoryPinned: (libraryId, category, pinned) => invoke<LibraryState>("set_category_pinned", { libraryId, category, pinned }),
  renamePinnedCategory: (libraryId, from, to) => invoke<LibraryState>("rename_pinned_category", { libraryId, from, to }),
  performAction: (libraryId, assetId, action) => invoke<void>("asset_action", { libraryId, assetId, action }),
  listPrograms: (libraryId, assetIds) => invoke<ProgramChoice[]>("list_programs", { libraryId, assetIds }),
  dragOut: (libraryId, assetIds) => invoke<boolean>("drag_out", { libraryId, assetIds }),
  copyFiles: (libraryId, assetIds) => invoke<void>("copy_files", { libraryId, assetIds }),
  openWith: (libraryId, assetIds, programId) => invoke<void>("open_with", { libraryId, assetIds, programId }),
  chooseProgram: (libraryId, assetIds) => invoke<boolean>("choose_program", { libraryId, assetIds }),
  validateMetadata: (libraryId) => invoke<ValidationReport>("validate_metadata", { libraryId }),
  exportMetadata: (libraryId) => invoke<ExportResult | null>("export_metadata", { libraryId }),
  getReconnectTargets: (libraryId, assetId, expectedRevision) => invoke<Asset[]>("reconnect_targets", { libraryId, assetId, expectedRevision }),
  reconnectAsset: (libraryId, assetId, expectedRevision, targetAssetId) => invoke<ScanResult>("reconnect_asset", { libraryId, assetId, expectedRevision, targetAssetId }),
  removeMissingEntry: (libraryId, assetId, expectedRevision) => invoke<ScanResult>("remove_missing_entry", { libraryId, assetId, expectedRevision }),
  scan: (libraryId, scanId, onProgress) => {
    const channel = new Channel<ScanProgress>();
    channel.onmessage = onProgress;
    return invoke<ScanResult | null>("scan_library", { libraryId, scanId, onProgress: channel });
  },
  loadSavedCatalog: (libraryId) => invoke<SavedCatalog | null>("load_saved_catalog", { libraryId }),
  cancelScan: (libraryId, scanId) => invoke<boolean>("cancel_scan", { libraryId, scanId }),
  refresh: (libraryId, scanId, knownToken) => invoke<RefreshOutcome>("refresh_library", { libraryId, scanId, knownToken }),
  reconcileMissing: (libraryId, runId) => invoke<ReconcileResult>("reconcile_missing", { libraryId, runId }),
  watchLibrary: (libraryId, onSignal) => {
    const channel = new Channel<WatchSignal>();
    channel.onmessage = onSignal;
    return invoke<WatchArm>("watch_library", { libraryId, onChange: channel });
  },
  unwatchLibrary: (token) => invoke<void>("unwatch_library", { token }),
  findDuplicates: (libraryId, folderId, searchId, onProgress, assetId) => {
    const channel = new Channel<DuplicateProgress>();
    channel.onmessage = onProgress;
    return invoke<DuplicatesOutcome>("find_duplicates", { libraryId, folderId, searchId, onProgress: channel, ...(assetId === undefined ? {} : { assetId }) });
  },
  deleteAssets: (libraryId, targets, keep) => invoke<TrashResult>("delete_assets", keep ? { libraryId, targets, keep } : { libraryId, targets }),
  undoDelete: (libraryId, undoId) => invoke<UndoDeleteResult>("undo_delete", { libraryId, undoId }),
  renameAssets: (libraryId, renames) => invoke<AssetMoveResult>("rename_assets", { libraryId, renames }),
  moveAssets: (libraryId, assetIds, folderId) => invoke<AssetMoveResult>("move_assets", { libraryId, assetIds, folderId }),
  listMoveFolders: (libraryId, targetId, runId, onProgress) => invoke<LibraryFoldersOutcome>("list_move_folders", { libraryId, targetId, runId, onProgress: channelFor(onProgress) }),
  createMoveFolder: (libraryId, listingId, parentId, name) => invoke<MoveFolder>("create_move_folder", { libraryId, listingId, parentId, name }),
  moveToLibrary: (libraryId, assetIds, listingId, folderId, runId, onProgress) => invoke<LibraryMoveOutcome>("move_to_library", { libraryId, assetIds, listingId, folderId, runId, onProgress: channelFor(onProgress) }),
  undoLibraryMove: (libraryId, undoId, runId, onProgress) => invoke<LibraryMoveOutcome>("undo_library_move", { libraryId, undoId, runId, onProgress: channelFor(onProgress) }),
  chooseFiles: (libraryId, kind) => invoke<string | null>("choose_files", { libraryId, kind }),
  pasteFiles: (libraryId) => invoke<string | null>("paste_files", { libraryId }),
  waitForUnpacking: (libraryId, assetIds, inside) => invoke<string>("wait_for_unpacking", { libraryId, assetIds, inside: inside ?? null }),
  previewDrop: (libraryId, folderId, dropId, runId) => invoke<DropPreview>("preview_drop", { libraryId, folderId, dropId, runId }),
  addDropped: (libraryId, folderId, dropId, unpack, runId, onProgress) => invoke<DropOutcome>("add_dropped", { libraryId, folderId, dropId, unpack, runId, onProgress: channelFor(onProgress) }),
  createFolder: (libraryId, parentId, name) => invoke<string>("create_folder", { libraryId, parentId, name }),
  previewAsset: (libraryId, assetId) => invoke<PreviewResult>("preview_asset", { libraryId, assetId }),
  previewModel: (libraryId, assetId) => invoke<ArrayBuffer>("preview_model", { libraryId, assetId }),
  previewModelThumbnail: (libraryId, assetId) => invoke<ArrayBuffer>("preview_model_thumbnail", { libraryId, assetId }),
  previewPdf: (libraryId, assetId) => invoke<ArrayBuffer>("preview_pdf", { libraryId, assetId }),
  previewDocument: (libraryId, assetId) => invoke<DocumentPreview>("preview_document", { libraryId, assetId }),
  previewModelFacts: (libraryId, assetId) => invoke<ModelFacts>("preview_model_facts", { libraryId, assetId }),
  previewPrint: (libraryId, assetId) => invoke<PrintFacts>("preview_print", { libraryId, assetId }),
  previewZip: (libraryId, assetId) => invoke<ZipContents>("preview_zip", { libraryId, assetId }),
  previewZipItem: (libraryId, assetId, inside, forCard = false) => invoke<PreviewResult>("preview_zip_item", { libraryId, assetId, inside, forCard }),
  previewZipModel: (libraryId, assetId, inside, forCard = false) => invoke<ArrayBuffer>("preview_zip_model", { libraryId, assetId, inside, forCard }),
  zipNames: (libraryId, assetIds) => invoke<ZipNames[]>("zip_names", { libraryId, assetIds }),
  fileSource: (libraryId, assetId) => invoke<FileSource | null>("file_source", { libraryId, assetId }),
  prepareVideo: (libraryId, assetId, readAll = false) => prepareVideoWith("prepare_video", { libraryId, assetId, readAll }),
  loadSubtitles: (libraryId, assetId) => invoke<Subtitles>("load_subtitles", { libraryId, assetId }),
  loadInsideSubtitles: (libraryId, assetId, track, readAll) => invoke<InsideSubtitles>("load_inside_subtitles", { libraryId, assetId, track, readAll }),
  loadSavedThumbnail: (libraryId, file) => invoke<string | null>("load_saved_thumbnail", { libraryId, ...file }),
  saveThumbnail: (libraryId, file, picture) => invoke<boolean>("save_thumbnail", { libraryId, ...file, picture }),
  prepareVideoThumbnail: (libraryId, assetId) => prepareVideoWith("prepare_video_thumbnail", { libraryId, assetId }),
  previewTagRename: (request, onProgress) => {
    const channel = new Channel<ScanProgress>();
    channel.onmessage = onProgress;
    return invoke<RenamePreviewOutcome>("preview_tag_rename", { request, onProgress: channel });
  },
  // Native command arrives in T9/T11 backend tasks; exact IPC name and argument shape:
  applyTagRename: (libraryId, previewId) => invoke<RenameApplyResult>("apply_tag_rename", { libraryId, previewId }),
  previewBackupImport: (libraryId, scanId, onProgress, itemIds) => {
    const channel = new Channel<ScanProgress>();
    channel.onmessage = onProgress;
    return invoke<BackupImportPreviewOutcome | null>("preview_backup_import", { libraryId, scanId, itemIds: itemIds ?? null, onProgress: channel });
  },
  applyBackupImport: (libraryId, previewId) => invoke<BackupImportResult>("apply_backup_import", { libraryId, previewId }),
  undoBackupImport: (libraryId, undoId) => invoke<UndoImportResult>("undo_backup_import", { libraryId, undoId }),
  setUsageConsent: (consent) => invoke<UsageConsentResult>("set_usage_consent", { consent }),
  trackUsage: (event) => invoke<void>("track_usage", { event }),
};

/** Hears about files dragged from other programs for as long as the page lives. */
export function watchDrops(onSignal: (signal: DropSignal) => void): void {
  if (isTauri()) void invoke<void>("watch_drops", { onSignal: channelFor(onSignal) });
}

/** Native can forget dropped or chosen items that won't be added. */
export function forgetDrop(dropId: string): void {
  if (isTauri()) void invoke<void>("forget_drop", { dropId });
}
