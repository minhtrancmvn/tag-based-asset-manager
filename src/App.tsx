import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Columns2, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Circle, CircleAlert, CircleCheck, CircleMinus, ClipboardPaste, Columns3, Combine, Copy, CopyPlus, CornerDownRight, Download, ExternalLink, Files, FolderInput, FolderOpen, FolderMinus, FolderPlus, FolderSearch, FolderTree as FolderTreeIcon, FolderX, Image as ImageIcon, Keyboard, LayoutGrid, LayoutList, List, NotebookPen, PackageOpen, PanelRightClose, PanelRightOpen, Pencil, Pin, PinOff, Plus, RotateCw, Search, ShieldCheck, Star, Tag, Tags, Trash2, Undo2, Upload, Wrench, X, ZoomIn, ZoomOut } from "lucide-react";
import { CARD_WIDTHS, DEFAULT_CARD_SIZE } from "./cardGrid";
import { addExcludedTag, addRequiredTag, canEditTags, compareText, formatDate, formatSize, isGroupQueryTag, isQueryTag, matchesAsset, parseQuery, queryNameText, queryWords, removeExcludedTag, removeRequiredTag, searchExcerpt, sortAssets, tagGroup, tagMeets, withNameText } from "./catalog";
import { useLibrary } from "./useLibrary";
import { forgetDrop, watchDrops } from "./native";
import { NOTES_ALSO_CHANGED } from "./staleMessages";
import type { AddDroppedOutcome, AssetMoveOutcome, NewFolderOutcome, StaleRefreshed } from "./useLibrary";
import { isRefreshBlocked } from "./backgroundRefresh";
import type { RefreshBlockFlags } from "./backgroundRefresh";
import type { AppError, Asset, AssetMoveResult, ChosenKind, KindFilter, LibraryMoveProgress, LibrarySummary, SavedSearch, SearchFilters, SortDirection, SortKey, TagMatchMode, UsageConsentResult, UsageSummary, ViewKey } from "./types";
import { TagEditor } from "./components/TagEditor";
import { activeSearchId, countMatches, findsOnlyPaths, migratePathText } from "./savedSearches";
import { systemDrags } from "./systemDrag";
import { rangeIds, typedMatch, TYPING_PAUSE_MS } from "./listKeys";
import { followHistory, NO_HISTORY, stepHistory, visitFolder } from "./folderHistory";
import { filesInside } from "./folderSummary";
import { SortIntoFoldersDialog } from "./components/SortIntoFoldersDialog";
import { groupsToSortBy, joinResults, NOTHING_MOVED, notRun, sortNotice, type SortOutcome, type SortStep } from "./sortIntoFolders";
import { OpenFolderPanel } from "./components/OpenFolderPanel";
import { FolderContents } from "./components/FolderContents";
import { folderSizeText, totalSize } from "./totalSize";
import { keepFoldersOf, lastFolder, rememberFolder } from "./lastFolders";
import { followCardViews, keepCardViewsOf } from "./cardViews";
import { followFolderPictures, keepFolderPicturesOf, picturesByFolder, setFolderPicture, useFolderPictures } from "./folderPictures";
import { compareBlock } from "./compareFiles";
import { followFavorites, keepFavoritesOf, setFavorite, useFavorites } from "./favoriteFolders";
import { CompareDialog } from "./components/CompareDialog";
import { FavoriteList } from "./components/FavoriteList";
import { FolderTree } from "./components/FolderTree";
import { chosenColor, colorOf, followTagRename, groupColor, keepTagColorsOf, setTagColor, TagColorsContext, useTagColors, type TagColor } from "./tagColors";
import { followColumnRename, groupValues, keepGroupColumnsOf, MAX_GROUP_COLUMNS, setGroupColumn, sortByGroup, useGroupColumns } from "./groupColumns";
import { followGroupRename, keepSingleGroupsOf, oneOfEach, replacedTags, setSingleGroup, SingleGroupsContext, useSingleGroups, withReplaced } from "./singleGroups";
import { planNotesAddition } from "./bulkNotes";
import { KIND_FILTERS } from "./fileTypes";
import { TagColorChoice } from "./components/TagColorChoice";
import { TagKeyChoice } from "./components/TagKeyChoice";
import { followKeyRename, keepTagKeysOf, keyOfTag, keyTakesOff, setTagKey, useTagKeys } from "./tagKeys";
import { ZipSearchLine } from "./components/ZipSearchLine";
import { useZipSearch } from "./zipSearch";
import { GoToDialog } from "./components/GoToDialog";
import { withRecent, type Command, type GoToPlace } from "./goTo";
import { SelectionTags } from "./components/SelectionTags";
import { RelatedFilesList } from "./components/RelatedFilesList";
import { relatedTo, relateFiles } from "./relatedFiles";
import { SearchWordsContext } from "./searchWords";
import { FileThumbnail } from "./components/FileThumbnail";
import { SuggestedTags } from "./components/SuggestedTags";
import { suggestedForNew, suggestedTags } from "./suggestedTags";
import { thumbnailKind } from "./thumbnails";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { folderBreadcrumbs, folderIndex, followMoves, holdsAnother, isInsideFolder, itemsBelow, parentFolder, parentFolders } from "./folderBrowse";
import { RecoveryDialog } from "./components/RecoveryDialog";
import { RemoveMissingEntryDialog } from "./components/RemoveMissingEntryDialog";
import { RemoveLibraryDialog } from "./components/RemoveLibraryDialog";
import { BulkNotesDialog } from "./components/BulkNotesDialog";
import { FolderTagsDialog } from "./components/FolderTagsDialog";
import { NameTagsDialog } from "./components/NameTagsDialog";
import { BulkTagDialog } from "./components/BulkTagDialog";
import { RemoveTagDialog } from "./components/RemoveTagDialog";
import { similarTags, type SimilarPair } from "./similarTags";
import { offeredTags, tagsInSearch, withRecentTags } from "./tagSuggestions";
import { TagPopover, type TagPopoverPlace } from "./components/TagPopover";
import { SavedSearchDialog } from "./components/SavedSearchDialog";
import { addedLeftNotice, broughtBack, deleteNotice, joinAdded, remainingDeleteUndo, unpackedNotice, type DeleteUndo } from "./deleteUndo";
import { additionChanges, additionText, type TagAddition } from "./duplicates";
import { DeleteAssetsDialog } from "./components/DeleteAssetsDialog";
import { EmptyFoldersDialog } from "./components/EmptyFoldersDialog";
import { emptyFolders } from "./emptyFolders";
import { DuplicatesDialog } from "./components/DuplicatesDialog";
import { NotesLine } from "./components/NotesLine";
import { NotesText } from "./components/NotesText";
import { SourceDetail } from "./components/SourceDetail";
import { OPEN_WITH_LIST, OpenWithMenu } from "./components/OpenWithMenu";
import { isLibraryMoveComplete, libraryMoveNotice, movePercent, remainingLibraryUndo, type LibraryMoveUndo } from "./libraryMove";
import { MoveAssetsDialog } from "./components/MoveAssetsDialog";
import { NewFolderDialog } from "./components/NewFolderDialog";
import { ForgetPlaceItem } from "./components/ForgetPlaceItem";
import { DragToFolder } from "./components/DragToFolder";
import { DropFromOutside } from "./components/DropFromOutside";
import { AddDroppedDialog } from "./components/AddDroppedDialog";
import { AddMenu } from "./components/AddMenu";
import { hasTagsOrNotes, isZip, unpackBlock } from "./unpackItems";
import { addedNotice, planAddUndo, remainingAddUndo, type AddUndo } from "./dropAdd";
import { BatchRenameDialog } from "./components/BatchRenameDialog";
import { RenameAssetDialog } from "./components/RenameAssetDialog";
import { UndoMoveDialog, type UndoFailure } from "./components/UndoMoveDialog";
import { isComplete } from "./components/MoveOutcome";
import { moveNotice as noticeOf, planUndo, remainingUndo, type MoveUndo } from "./moveUndo";
import { useUndoHistory } from "./undoHistory";
import { batchSubtitles, type RenameRequest } from "./batchRename";
import { planRenameUndo, renameTagNotice, withoutLeftOut, type RenameChange, type RenameUndo } from "./renameUndo";
import { importLeftOut, importNotice, importUndoneText, remainingImportUndo, type ImportUndo } from "./importUndo";
import { plural } from "./plural";
import { notesNotice, planNotesUndo, remainingNotesUndo, type NotesChangeRequest, type NotesUndo } from "./notesUndo";
import { planTagUndo, remainingTagUndo, tagNotice, type TagUndo, type TagChangeRequest } from "./tagUndo";
import { subtitlesOf, type VideoSubtitles } from "./assetName";
import { AssetPreview } from "./components/AssetPreview";
import { AssetIcon } from "./components/AssetIcon";
import { CardGrid } from "./components/CardGrid";
import { PreviewDialog } from "./components/PreviewDialog";
import { previewKind } from "./previewKinds";
import { ThemeSettings } from "./components/ThemeSettings";
import { AppUpdates } from "./components/AppUpdates";
import { hasLooks, NO_LOOKS_DONE, planLooks, saveLooks, type LooksChange, type LooksDone } from "./backupLooks";
import { SimilarTagsDialog } from "./components/SimilarTagsDialog";
import { TagMatches } from "./components/TagMatches";
import { BackupImportDialog, type BackupImportOutcome } from "./components/BackupImportDialog";
import { TagRenameDialog } from "./components/TagRenameDialog";
import { UsageConsentDialog } from "./components/UsageConsentDialog";
import type { UsageMessage, UsageMessageId } from "./components/UsageConsentDialog";
import type { RenameOutcomeReport } from "./components/TagRenameDialog";
import { LibraryPicker } from "./components/LibraryPicker";
import { SelectMenu } from "./components/SelectMenu";
import { normalizeRenameMapping } from "./tagRename";
import type { RenameMapping, RenameMode } from "./tagRename";
import { themeAppearance, themeCssVariables, themeOptions } from "./themes";
import { getAppVersion } from "./appVersion";
import { useRememberedLayout } from "./layoutPrefs";
import { loadPlayerPrefs } from "./playerPrefs";
import { watchWindowVisibility } from "./windowVisibility";
import appIcon from "../src-tauri/icons/128x128.png";
import "./App.css";

const SORT_OPTIONS = [
  { value: "name", label: "Name" },
  { value: "tags", label: "Tags" },
  { value: "type", label: "Type" },
  { value: "path", label: "Path" },
  { value: "modified", label: "Modified" },
  { value: "size", label: "Size" },
  { value: "status", label: "Status" },
];

const CLEARED_FILTERS: SearchFilters = { query: "", view: "all", matchMode: "all", kind: "all" };

// Match fixed catalog row/header heights in App.css.
/** From this many tags on, the sidebar has a box to find one. */
const TAG_FIND_FROM = 12;
const rowHeight = 40;
const headerHeight = 32;
const overscanRows = 8;
const GROUP_COLUMN_WIDTH = 120;
const defaultWidths: Record<string, number> = {
  name: 255, tags: 365, type: 88, path: 268, modified: 130, size: 100, status: 122,
};

/** Normalized source name for a rename, or null when native-bound normalization would reject the name itself. */
function renameSource(mode: RenameMode, name: string): string | null {
  // The destination only has to differ from every source, as in TagRenameDialog's probe.
  const probe = normalizeRenameMapping(mode, name, "\u0000");
  return probe.ok ? probe.mapping.source : null;
}

/** Open sidebar tag menu. A null source means that action is not offered for the originating element. */
interface TagMenuState {
  origin: HTMLElement;
  originKey: string;
  exactSource: string | null;
  prefixSource: string | null;
  /** `group:` on a group header: the menu can list the items with or without any tag of the group. */
  groupFilter: string | null;
  /** Tag the menu can exclude or stop excluding; null for a group header or a tag that can't be a query token. */
  filterTag: string | null;
  x: number;
  y: number;
}

/**
 * Session-only rename request recorded by a chosen menu action. The dialog is mounted from this state, so it
 * carries the origin element for focus return.
 */
interface TagRenameRequest {
  libraryId: string;
  mode: RenameMode;
  /** Full normalized tag for `exact`; the first colon segment without a trailing colon for `prefix`. */
  source: string;
  originKey: string;
  origin: HTMLElement;
  /** Set when the dialog reopens an unresolved partial or settings-failed outcome. */
  resume?: RenameOutcomeReport;
  /** The new name to start with, when it was chosen among similar tags; closing then goes back to their list. */
  destination?: string;
}

/**
 * Partial or settings-failed outcome that stays reachable after its dialog closes. Session-only, one per rename,
 * and dropped on a library change; native holds the matching settings-retry proof in memory only.
 */
interface RenameNotice {
  key: string;
  libraryId: string;
  report: RenameOutcomeReport;
}

function renameNoticeKey(mapping: RenameMapping): string {
  return `${mapping.mode}:${mapping.source}>${mapping.destination}`;
}

function renameNames(report: RenameOutcomeReport): { from: string; to: string } {
  const { mapping } = report.result;
  return report.mode === "prefix" ? { from: `${mapping.source}:`, to: `${mapping.destination}:` } : { from: mapping.source, to: mapping.destination };
}

function renameNoticeText(report: RenameOutcomeReport): string {
  const { result } = report;
  const { from, to } = renameNames(report);
  const detail = result.error ? ` Detail: ${result.error.message}` : "";
  if (result.outcome === "partial") {
    const total = result.committed.length + result.failed.length + result.unattempted.length;
    return `Tag rename not finished: ${from} to ${to}. ${result.committed.length} of ${total} rows were renamed. Saved searches and the active query still use the old name.${detail}`;
  }
  return `Tag rename saved, but saved searches were not updated: ${from} to ${to}. Saved searches and the active query still use the old name. Retry works only until the app closes.${detail}`;
}

/** Which design-table message a non-saved consent result shows, from the dialog mode, the state before the save, the requested choice and the result. */
function usageMessageId(mode: "first" | "review", before: UsageSummary, requested: "granted" | "declined", result: UsageConsentResult): UsageMessageId | null {
  if (result.status === "saved") return null;
  if (result.status === "stoppedNotSaved") return result.reason === "busy" ? "stoppedBusy" : "stoppedFailed";
  if (requested === "granted") {
    if (mode === "first" || before.consent === "undecided") return result.status === "busy" ? "busyAsk" : "failedAsk";
    return result.status === "busy" ? "busyTurnOn" : "failedTurnOn";
  }
  if (mode === "first" || before.consent === "undecided") return result.status === "busy" ? "busyAsk" : "failedAsk";
  // Turning off from sharing or from the not-saved row: native never returns busy or plain failed there, so this is a rejected invoke.
  return "unreachableTurnOff";
}

/** Status-region text for a saved consent result; "turned" when the user was sharing or not sharing, "is" when they had not chosen. */
function usageSavedText(before: UsageSummary, savedConsent: "granted" | "declined"): string {
  const state = savedConsent === "granted" ? "on" : "off";
  return before.consent === "undecided" ? `Usage data is ${state}.` : `Usage data turned ${state}.`;
}

function isStaleRefreshed(outcome: boolean | "nothing-moved" | StaleRefreshed): outcome is StaleRefreshed {
  return typeof outcome === "object" && outcome.status === "stale-refreshed";
}

/** True when any inline tag input holds typed text; read from the DOM so a programmatic clear can't leave it stale. */
/** The key of the text typed for the whole selection among the drafts of single items. */
const SELECTION_DRAFT = "selection";

function hasTypedTagDraft(root: HTMLElement | null): boolean {
  if (!root) return false;
  for (const input of root.querySelectorAll<HTMLInputElement>(".tag-add-input")) {
    if (input.value.trim().length > 0) return true;
  }
  return false;
}

/** Last committed catalog render, for anchoring the scroll position and restoring focus after a refresh. */
interface RenderSnapshot {
  filteredIds: string[];
  scrollTop: number;
  windowStart: number;
  windowEnd: number;
  focusedConnected: boolean;
}

/** The row holding focus, kept across an unmount (removing a node fires no focusin). */
interface FocusRecord {
  rowId: string;
  node: HTMLElement;
  /** `node` is a button in the details panel of this row, not the row or card itself. */
  inPanel: boolean;
}

const REFRESH_TEXT_POLLING = "Live updates unavailable for this folder; checking every minute";
const REFRESH_TEXT_DISABLED = "Live updates are off in this version; checking every minute";
const REFRESH_TEXT_TAG_DRAFT = "Live updates paused until the typed tag is added or cleared";
const REFRESH_TEXT_NOTES_DRAFT = "Live updates paused until the notes edit is saved or cancelled";

const isMac = navigator.platform.toLowerCase().includes("mac");
/** As the menus show keys: "⌘C" or "Ctrl+C". */
const keyText = (key: string) => isMac ? `⌘${key}` : `Ctrl+${key}`;
const fileManager = isMac ? "Finder" : "File Explorer";

/** Text the user marked. Shift-click on rows marks their text too, so what lies only inside the list doesn't count. */
function textIsMarked(list: Element | null): boolean {
  const marked = window.getSelection();
  if (!marked || marked.isCollapsed || marked.toString() === "") return false;
  return !(list?.contains(marked.anchorNode) && list.contains(marked.focusNode));
}

function Status({ asset }: { asset: Asset }) {
  if (asset.metadataState === "blocked") return <span className="status status-missing"><CircleAlert size={13} /> Metadata issue</span>;
  if (asset.status === "missing") return <span className="status status-missing"><CircleAlert size={13} /> Missing</span>;
  if (asset.status === "warning") return <span className="status status-missing"><CircleAlert size={13} /> Review</span>;
  if (!asset.tags.length) return <span className="status status-muted">Untagged</span>;
  return <span className="status status-ready"><span className="status-dot" /> Ready</span>;
}

/** After Shift+F10 macOS also asks the element with the focus for a menu, which is the app's own menu by then. */
function keepWebMenuAway(event: MouseEvent<HTMLElement>): void {
  event.preventDefault();
  event.stopPropagation();
}

/** The web view's own menu offers Reload, which drops everything typed but not saved. It stays where it has something to offer. */
function keepReloadAway(event: globalThis.MouseEvent): void {
  if (event.defaultPrevented) return;
  if (event.target instanceof Element && event.target.closest("input:not([type='checkbox']):not([type='radio']), textarea, video, img")) return;
  if (window.getSelection()?.toString()) return;
  event.preventDefault();
}

function App() {
  const [appVersion, setAppVersion] = useState("Loading version…");
  const {
    state, library, assets, issues, loading, scanning, scanStopped, progress, error, cancelScan, earlierRows,
    chooseLibrary, activateLibrary, removeLibrary, rescan, dismissError, isDesktop, editTags, editingAssetId, editNotes, restoreNotes, editingNotesAssetId,
    bulkEditTags, changeTags, changeNotes, bulkEditing, savedSearches, pinnedCategories, setCategoryPinned, savingSearch, saveSearch, deleteSearch,
    performAction, listPrograms, dragOut, copyFiles, openWith, chooseProgram, actionBusy, validateMetadata, validation, exportMetadata, exportResult,
    getReconnectTargets, reconnectAsset, removeMissingEntry, recoveryBusy, findDuplicates, cancelFindDuplicates, deleteAssets, deleting, undoDelete, undoBackupImport, renameAssets, moveAssets, listMoveFolders, createMoveFolder, moveToLibrary, undoLibraryMove, stopLibraryMove, chooseFiles, pasteFiles, waitForUnpacking, previewDrop, addDropped, createFolder, moving, thumbnails, previewAsset, previewModel, previewPdf, previewDocument, previewZip, fileSource, previewModelFacts, previewPrint, previewZipItem, readZipNames, previewVideo, previewSubtitles, previewInsideSubtitles,
    theme, savingTheme, setTheme, savingUsage, setUsageConsent, trackUsage,
    previewTagRename, cancelTagRenamePreview, applyTagRename, undoTagRename, renamePreviewing, renameApplying, renameProgress,
    previewBackupImport, cancelBackupImportPreview, applyBackupImport, importPreviewing, importApplying, importProgress,
    setRefreshBlocked, setGetRefreshBlocked, setRefreshVisible, notifyRefreshFocus, cancelBackgroundRefresh,
    liveStatus, liveReason, paused, refreshProblem, refreshHeld, cleanupNotice,
  } = useLibrary();
  const [view, setView] = useState<ViewKey>("all");
  const [query, setQuery] = useState("");
  const [matchMode, setMatchMode] = useState<TagMatchMode>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [bulkTargets, setBulkTargets] = useState<Asset[] | null>(null);
  /** Items that get notes in the open dialog, by row ID, because the rows can be read again meanwhile. */
  const [notesTargetIds, setNotesTargetIds] = useState<string[] | null>(null);
  /** What the open dialog saved before it stopped halfway. */
  const notesAdded = useRef<NotesUndo | null>(null);
  /** Items whose names are looked through for tags in the open dialog, by row ID for the same reason. */
  const [nameTagIds, setNameTagIds] = useState<string[] | null>(null);
  /** The folders whose files get tags with the folders' names. */
  const [folderTagIds, setFolderTagIds] = useState<string[] | null>(null);
  /** The two files shown side by side. */
  const [comparedIds, setComparedIds] = useState<string[] | null>(null);
  /** The rows before and after what the open dialog saved, so one Undo covers a second try, too. */
  const nameTagged = useRef({ before: new Map<string, Asset>(), after: new Map<string, Asset>() });
  /** The item whose tags are open in the small box, by ID so it always shows the saved tags. */
  const [tagPopover, setTagPopover] = useState<{ assetId: string; place: TagPopoverPlace } | null>(null);
  const [savedSearchDialogOpen, setSavedSearchDialogOpen] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("name");
  /** A tag group with a column of its own that the list is sorted by, in place of `sortKey`. Not remembered. */
  const [groupSort, setGroupSort] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  /** How the catalog is drawn: rows in a table, or cards with thumbnails. Remembered with the sort order, panels and columns below (`useRememberedLayout`). */
  const [layout, setLayout] = useState<"list" | "cards">("list");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [visibleColumns, setVisibleColumns] = useState({ path: true, modified: true, size: true, status: true });
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [columnWidths, setColumnWidths] = useState(defaultWidths);
  /** Search and filters also find what is in the folders below the open one. Remembered with the layout. */
  const [searchBelow, setSearchBelow] = useState(true);
  const [listPictures, setListPictures] = useState(false);
  const [cardSize, setCardSize] = useState(DEFAULT_CARD_SIZE);
  const [folderTreeShown, setFolderTreeShown] = useState(false);
  useEffect(() => { void loadPlayerPrefs(); }, []);
  useRememberedLayout({ layout, sortKey, sortDirection, sidebarOpen, inspectorOpen, visibleColumns, columnWidths, searchBelow, listPictures, cardSize, folderTree: folderTreeShown }, (saved) => {
    setLayout(saved.layout);
    setSortKey(saved.sortKey);
    setSortDirection(saved.sortDirection);
    setSidebarOpen(saved.sidebarOpen);
    setInspectorOpen(saved.inspectorOpen);
    setVisibleColumns(saved.visibleColumns);
    setColumnWidths(saved.columnWidths);
    setSearchBelow(saved.searchBelow);
    setListPictures(saved.listPictures === true);
    setCardSize(CARD_WIDTHS[saved.cardSize] ? saved.cardSize : DEFAULT_CARD_SIZE);
    setFolderTreeShown(saved.folderTree === true);
  });
  const tableScrollRef = useRef<HTMLDivElement>(null);
  /** Sidebar tag groups the user collapsed; session-only, and cleared when the library changes. */
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  /** Libraries whose saved-search migration offer was declined this session. */
  const [declinedPathMigration, setDeclinedPathMigration] = useState<ReadonlySet<string>>(() => new Set());
  /** Filters of the folder levels above the current one, kept when a subfolder opens and restored on the way back up. */
  const folderFilters = useRef(new Map<string, SearchFilters>());
  const [folderHistory, setFolderHistory] = useState(NO_HISTORY);
  /** A folder was opened in this library already, so the one it was left in comes too late. */
  const folderChosen = useRef(false);
  const pendingRowFocus = useRef<string | null>(null);
  /** The card to focus after the focused one went away; the grid focuses it once drawn. */
  const [cardFocus, setCardFocus] = useState<{ id: string; take?: boolean } | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [currentFolder, setCurrentFolder] = useState("");
  const [tableHeight, setTableHeight] = useState(520);
  const [contextTarget, setContextTarget] = useState<{ asset: Asset; x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [tagMenu, setTagMenu] = useState<TagMenuState | null>(null);
  /** The tag to take off every item, and what gets the focus back. */
  const [similarOpen, setSimilarOpen] = useState(false);
  /** Pairs of similar tags that the user said are not the same, until the app is closed. */
  const [notSimilar, setNotSimilar] = useState<ReadonlySet<string>>(new Set());
  const [tagRemoval, setTagRemoval] = useState<{ tag: string; originKey: string } | null>(null);
  /** Text that narrows down the sidebar's tags. */
  const [tagFind, setTagFind] = useState("");
  /** Tags added most recently, for the suggestions before anything is typed. Session only. */
  const [recentTags, setRecentTags] = useState<string[]>([]);
  /** Listed items whose tags were open for editing, and the row that follows them: it is next when they leave the list. */
  const [afterTagging, setAfterTagging] = useState<{ ids: string[]; next: string } | null>(null);
  const tagMenuRef = useRef<HTMLDivElement>(null);
  const [tagRenameRequest, setTagRenameRequest] = useState<TagRenameRequest | null>(null);
  /** Spoken confirmation of the last pin change; a pinned group also moves, which a screen reader would not otherwise say. */
  const [pinStatus, setPinStatus] = useState("");
  const [renameNotices, setRenameNotices] = useState<RenameNotice[]>([]);
  const tagsHeaderRef = useRef<HTMLDivElement>(null);
  // Some platforms also fire a `contextmenu` event after a handled ContextMenu key or Shift+F10.
  const keyboardTagMenu = useRef<{ origin: HTMLElement; at: number } | null>(null);
  // Key of the tag or group action that should regain focus once it is enabled, or the TAGS header if it is gone.
  const pendingTagFocus = useRef<string | null>(null);
  const similarButtonRef = useRef<HTMLButtonElement>(null);
  const [backupImportOpen, setBackupImportOpen] = useState(false);
  /** The rows the open import dialog restores; null for an import of the whole library. */
  const [restoreTargets, setRestoreTargets] = useState<Asset[] | null>(null);
  const importButtonRef = useRef<HTMLButtonElement>(null);
  /** The import dialog just closed; its button takes the focus back once it is enabled again. */
  const pendingImportFocus = useRef<string | null>(null);
  const [recovery, setRecovery] = useState<{ source: Asset; targets: Asset[]; libraryId: string } | null>(null);
  const [removal, setRemoval] = useState<{ asset: Asset; libraryId: string } | null>(null);
  const [libraryRemoval, setLibraryRemoval] = useState<LibrarySummary | null>(null);
  // `baseNotes` is the notes value the draft started from, so a stale save can tell whether notes also changed outside.
  const [notesDraft, setNotesDraft] = useState<{ libraryId: string; assetId: string; metadataId: string | null; value: string; baseNotes: string } | null>(null);
  /** Typed inline tag text per asset ID; kept here so a row remount (for example after a refresh) keeps it. */
  const [tagDrafts, setTagDrafts] = useState<Record<string, string>>({});
  const tagDraftsRef = useRef(tagDrafts);
  tagDraftsRef.current = tagDrafts;
  /** Whether a mounted row's tag input holds typed text: the same DOM check that blocks a refresh. */
  const [typedTagBlocks, setTypedTagBlocks] = useState(false);
  const tableRef = useRef<HTMLTableElement>(null);
  const prevRender = useRef<RenderSnapshot | null>(null);
  const focusRecord = useRef<FocusRecord | null>(null);
  const latestAssets = useRef(assets);
  const latestLibraryId = useRef(state.activeLibraryId);
  const reconnectRequest = useRef(0);
  // Live active query for the rename compare-and-set; assigned in render so a completion always reads the latest value.
  const latestQuery = useRef(query);
  latestAssets.current = assets;
  latestLibraryId.current = state.activeLibraryId;
  latestQuery.current = query;
  const [deleteTargets, setDeleteTargets] = useState<{ assets: Asset[]; subtitles: VideoSubtitles; /** Set for duplicates: the copies that stay, and the tags they get. */ staying?: { keep: string[]; additions: TagAddition[] } } | null>(null);
  /** The dialog for all duplicates, or for the copies of one file. */
  const [emptyOpen, setEmptyOpen] = useState(false);
  /** Items of one folder to sort into folders by a tag group. */
  const [sortTargets, setSortTargets] = useState<Asset[] | null>(null);
  const [duplicatesOpen, setDuplicatesOpen] = useState<{ chosenFile: Asset | null } | null>(null);
  /** Tags the open Delete dialog has added so far, also in a try that then failed. */
  const addedBefore = useRef<TagUndo | null>(null);
  /** The open Rename or Move dialog. It keeps the rows it was opened with, because a partial result still names them. */
  const [relocation, setRelocation] = useState<{ kind: "rename" | "move"; targets: Asset[]; subtitles: VideoSubtitles; folder?: Asset; together?: boolean } | null>(null);
  /** The folder that the open New folder dialog makes one in. */
  const [newFolderIn, setNewFolderIn] = useState<Asset | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  /** The Add… button gets the focus back once the system's window and the dialog after it are gone. */
  const [focusAddButton, setFocusAddButton] = useState(false);
  /** Files dropped from outside or chosen with Add…, waiting to be added to `folder`, or `zips` of that folder waiting to be unpacked there. */
  const [dropped, setDropped] = useState<{ dropId: string; folder: Asset; zips?: Asset[]; part?: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  /** The latest rename, move, tag edit, tag rename or Delete, named below the list with its Undo button; session-only. */
  /** What was put on the clipboard last, for the line below the list. */
  const favorites = useFavorites(library?.id ?? null);
  const pictureFiles = useFolderPictures(library?.id ?? null);
  const folderPictures = useMemo(() => picturesByFolder(pictureFiles), [pictureFiles]);
  const tagColors = useTagColors(library?.id ?? null);
  const singleGroups = useSingleGroups(library?.id ?? null);
  const groupColumns = useGroupColumns(library?.id ?? null);
  const tagKeys = useTagKeys(library?.id ?? null);
  const [tagColorError, setTagColorError] = useState<string | null>(null);
  const [favoriteError, setFavoriteError] = useState<string | null>(null);
  const [clipboardText, setClipboardText] = useState<string | null>(null);
  const [copiedTags, setCopiedTags] = useState<string[]>([]);
  const { undoNotice, setUndoNotice, noteUndo, undone, tagsRenamed } = useUndoHistory();
  const [undoFailure, setUndoFailure] = useState<UndoFailure | null>(null);
  /** How far a running undo of a move to another library is. */
  const [movingBack, setMovingBack] = useState<{ percent: number; finishing: boolean; stopping: boolean } | null>(null);
  /** The row to show and focus once a Rename, Move or New folder dialog is gone; an ID that isn't listed means the list itself. */
  const [revealId, setRevealId] = useState<string | null>(null);
  /** Row shown in the preview window (Space); session-only, closed when the row leaves the catalog. */
  const [previewTargetId, setPreviewTargetId] = useState<string | null>(null);
  /** The preview window went on to another file, which takes the focus once the window is closed. */
  const previewStepped = useRef(false);
  /** Where the file in the preview window is, or was, among those that can be shown. */
  const previewSpot = useRef(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [goToOpen, setGoToOpen] = useState(false);
  /** What was opened in this session, for the Go to window. */
  const [recentPlaces, setRecentPlaces] = useState<string[]>([]);
  /** Letters typed in the list to jump to a name, and when the last one came. */
  const typedName = useRef({ text: "", at: 0 });
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const usage = state.usage;
  const [usageDialog, setUsageDialog] = useState<"first" | "review" | null>(null);
  const [usageMessage, setUsageMessage] = useState<UsageMessage | null>(null);
  const [usageStatus, setUsageStatus] = useState("");
  // Session-only: set when the first ask was answered or dismissed. Never persisted.
  const [firstAskDone, setFirstAskDone] = useState(false);
  const usageAttempt = useRef(0);
  const searchTimer = useRef<number | null>(null);
  const previewReported = useRef<string | null>(null);
  const inspectorOpenRef = useRef(true);
  const previewKeyRef = useRef<string | null>(null);
  const appShellRef = useRef<HTMLDivElement>(null);
  const busy = Boolean(loading || scanning || editingAssetId !== null || bulkEditing || savingSearch || savingTheme || savingUsage || actionBusy || recoveryBusy || deleting || moving || installingUpdate || renamePreviewing || renameApplying || importPreviewing || importApplying);
  // Browsing folders only reads rows already on screen, so it stays open while a scan shows saved or earlier rows;
  // nothing else can start during a scan.
  const browseBlocked = busy && !(scanning && !loading);

  const usageUnsaved = usage?.saved === false;

  const updateBlockedReason = useMemo(() => {
    if (scanning) return "Scan in progress. Stop scan before updating.";
    if (loading) return "Library is loading. Wait for loading to finish before updating.";
    if (editingNotesAssetId !== null) return "Notes edit in progress. Save or cancel notes before updating.";
    if (notesDraft !== null) return "Unsaved notes draft. Save or cancel notes before updating.";
    if (editingAssetId !== null) return "Tag edit in progress. Wait for edit to finish before updating.";
    if (tagPopover !== null) return "Tags open. Close them before updating.";
    if (notesTargetIds !== null) return "Add notes open. Finish or cancel it before updating.";
    if (nameTagIds !== null) return "Tags from names open. Finish or cancel it before updating.";
    if (folderTagIds !== null) return "Tags by folder open. Finish or cancel it before updating.";
    if (bulkTargets !== null || bulkEditing) return "Bulk tag editor open. Save or cancel bulk edit before updating.";
    if (savedSearchDialogOpen || savingSearch) return "Saved search dialog open. Close dialog before updating.";
    if (deleteTargets !== null || deleting) return "Delete confirmation open. Confirm or cancel delete before updating.";
    if (similarOpen) return "Similar tags open. Close them before updating.";
    if (emptyOpen) return "Empty folders open. Close them before updating.";
    if (duplicatesOpen) return "Find duplicates open. Close it before updating.";
    if (dropped !== null) return dropped.zips ? "Unpack ZIP files open. Finish or cancel it before updating." : "Add to library open. Finish or cancel it before updating.";
    if (relocation !== null || sortTargets !== null || moving) return "Rename or move open. Finish or cancel it before updating.";
    if (newFolderIn !== null) return "New folder open. Finish or cancel it before updating.";
    if (removal !== null) return "Remove entry confirmation open. Confirm or cancel before updating.";
    if (recovery !== null || recoveryBusy) return "Metadata reconnect open. Confirm or cancel before updating.";
    if (actionBusy) return "File action in progress. Wait before updating.";
    if (savingTheme) return "Saving theme. Wait before updating.";
    if (savingUsage) return "Saving usage data choice. Wait before updating.";
    if (usageDialog !== null) return "Usage data dialog open. Close it before updating.";
    if (usageUnsaved) return "Usage data is off but not saved. Choose Save \"off\" under Usage data first, or sharing will turn back on after the update restarts the app.";
    if (backupImportOpen || importPreviewing || importApplying) return "Backup import open. Finish or close it before updating.";
    // Rename reasons come last so every fixed check above keeps its own message.
    if (renamePreviewing || renameApplying) return "Tag rename in progress. Wait for it to finish before updating.";
    if (tagRenameRequest !== null) return "Tag rename dialog open. Finish or cancel the rename before updating.";
    if (renameNotices.length > 0) return "Tag rename not finished. Retry it or resolve the rename notice before updating.";
    return null;
  }, [scanning, loading, editingNotesAssetId, notesDraft, editingAssetId, tagPopover, notesTargetIds, nameTagIds, folderTagIds, bulkTargets, bulkEditing, savedSearchDialogOpen, savingSearch, deleteTargets, deleting, duplicatesOpen, emptyOpen, similarOpen, relocation, sortTargets, dropped, newFolderIn, moving, removal, recovery, recoveryBusy, actionBusy, savingTheme, savingUsage, usageDialog, usageUnsaved, backupImportOpen, importPreviewing, importApplying, renamePreviewing, renameApplying, tagRenameRequest, renameNotices]);

  const getUpdateBlockedReason = useCallback(() => {
    if (updateBlockedReason) return updateBlockedReason;
    // Draft state, not the DOM: a typed tag in a row scrolled out of view is still unsaved work.
    if (Object.values(tagDraftsRef.current).some((draft) => draft.trim().length > 0)) {
      return "Unsaved tag input draft. Press Enter to add or clear the tag before updating.";
    }
    return null;
  }, [updateBlockedReason]);

  // First ask: opens once per session when native reports an undecided choice and nothing else is on screen.
  // Once open it stays until a saved result or Close, so it is never recomputed from consent while open.
  const otherDialogOpen = goToOpen || comparedIds !== null || tagPopover !== null || similarOpen || tagRemoval !== null || notesTargetIds !== null || nameTagIds !== null || folderTagIds !== null || bulkTargets !== null || savedSearchDialogOpen || deleteTargets !== null || duplicatesOpen !== null || emptyOpen || relocation !== null || sortTargets !== null || dropped !== null || newFolderIn !== null || undoFailure !== null || moving || libraryRemoval !== null || removal !== null
    || recovery !== null || tagRenameRequest !== null || backupImportOpen || updateDialogOpen || installingUpdate;
  const firstAskDue = isDesktop && usage?.available === true && usage.consent === "undecided" && !firstAskDone && usageDialog === null && !otherDialogOpen && previewTargetId === null && !shortcutsOpen;

  // Background refresh waits while anything on screen could lose typed work or a target. The hook adds its own
  // operation and scan locks; `tagInputDraft` is read from the DOM at each call.
  const refreshFlags: Omit<RefreshBlockFlags, "tagInputDraft"> = {
    loading, scanning, operationBusy: false, installingUpdate, updateDialogOpen, otherDialogOpen,
    usageDialogOpen: usageDialog !== null, notesDraftOpen: notesDraft !== null, notesSaving: editingNotesAssetId !== null,
    tagSaving: editingAssetId !== null, bulkEditing, deleting, recoveryBusy, actionBusy, savingTheme, savingUsage, savingSearch,
    renamePreviewing, renameApplying, contextMenuOpen: contextTarget !== null, tagMenuOpen: tagMenu !== null, dragging,
  };
  const refreshFlagsRef = useRef(refreshFlags);
  refreshFlagsRef.current = refreshFlags;
  const getRefreshBlocked = useCallback(() => isRefreshBlocked({ ...refreshFlagsRef.current, tagInputDraft: hasTypedTagDraft(appShellRef.current) }), []);
  useEffect(() => { setGetRefreshBlocked(getRefreshBlocked); }, [setGetRefreshBlocked, getRefreshBlocked]);
  // Every commit pushes the current answer: true cancels a running refresh, false lets a waiting one start.
  useLayoutEffect(() => {
    setRefreshBlocked(getRefreshBlocked());
    setTypedTagBlocks(hasTypedTagDraft(appShellRef.current));
  });
  // A draft is named only while a due refresh waits on it alone, so the text never claims a pause that isn't happening.
  const otherRefreshBlock = isRefreshBlocked({ ...refreshFlags, notesDraftOpen: false, tagInputDraft: false });
  const notesDraftOpen = notesDraft !== null;
  const draftPauseText = !refreshHeld || otherRefreshBlock || notesDraftOpen === typedTagBlocks ? null
    : notesDraftOpen ? REFRESH_TEXT_NOTES_DRAFT : REFRESH_TEXT_TAG_DRAFT;
  const cleanupText = cleanupNotice ? [...cleanupNotice.outcomes.map((outcome) => outcome.text), cleanupNotice.moreText].filter(Boolean).join(" ") : null;
  // Only a message about successes is cut off; a failure and the other texts must be readable in full.
  const statusCut = refreshProblem === null && draftPauseText === null && cleanupNotice !== null && !cleanupNotice.outcomes.some((outcome) => outcome.failed);
  const refreshStatusText = refreshProblem
    ?? draftPauseText
    ?? cleanupText
    ?? (!paused && liveStatus === "polling" ? (liveReason === "watcher-disabled" ? REFRESH_TEXT_DISABLED : REFRESH_TEXT_POLLING) : "");

  useEffect(() => {
    const stopVisibility = watchWindowVisibility(setRefreshVisible);
    const onFocus = () => notifyRefreshFocus();
    window.addEventListener("focus", onFocus);
    return () => {
      stopVisibility();
      window.removeEventListener("focus", onFocus);
    };
  }, [setRefreshVisible, notifyRefreshFocus]);
  useEffect(() => {
    if (firstAskDue) openUsageDialog("first");
  }, [firstAskDue]);

  useEffect(() => {
    let mounted = true;
    void getAppVersion().then((version) => {
      if (mounted) setAppVersion(version);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    setView("all");
    setQuery("");
    setMatchMode("all");
    setKindFilter("all");
    setCurrentFolder("");
    setFolderHistory(NO_HISTORY);
    folderFilters.current.clear();
    folderChosen.current = false;
    setShortcutsOpen(false);
    setCollapsedGroups(new Set());
    setSelectedIds([]);
    setAnchorId(null);
    setBulkTargets(null);
    setSavedSearchDialogOpen(false);
    setContextTarget(null);
    setTagMenu(null);
    setTagRemoval(null);
    setTagFind("");
    setRecentTags([]);
    setAfterTagging(null);
    setTagRenameRequest(null);
    setSimilarOpen(false);
    setNotSimilar(new Set());
    setRenameNotices([]);
    keyboardTagMenu.current = null;
    pendingTagFocus.current = null;
    setBackupImportOpen(false);
    setRestoreTargets(null);
    pendingImportFocus.current = null;
    setRecovery(null);
    setRemoval(null);
    setDeleteTargets(null);
    setDuplicatesOpen(null);
    setEmptyOpen(false);
    setRelocation(null);
    setSortTargets(null);
    setNewFolderIn(null);
    setUndoNotice(null);
    setUndoFailure(null);
    setRevealId(null);
    setPreviewTargetId(null);
    setTagDrafts({});
    setTagPopover(null);
    setRecentPlaces([]);
    ++reconnectRequest.current;
  }, [library?.id]);

  // Opens the library in the folder it was left in. One that is gone by now gives way to the nearest folder above it.
  useEffect(() => {
    if (!library) return undefined;
    let current = true;
    void lastFolder(library.id).then((folder) => { if (current && folder !== "" && !folderChosen.current) setCurrentFolder(folder); });
    return () => { current = false; };
  }, [library?.id]);
  const libraryIds = state.libraries.map((item) => item.id).join("\n");
  useEffect(() => { if (isDesktop && !loading && libraryIds !== "") { keepFoldersOf(libraryIds.split("\n")); void keepFavoritesOf(libraryIds.split("\n")); void keepFolderPicturesOf(libraryIds.split("\n")); void keepCardViewsOf(libraryIds.split("\n")); void keepTagColorsOf(libraryIds.split("\n")); void keepSingleGroupsOf(libraryIds.split("\n")); void keepTagKeysOf(libraryIds.split("\n")); void keepGroupColumnsOf(libraryIds.split("\n")); } }, [isDesktop, loading, libraryIds]);

  useEffect(() => { setClipboardText(null); }, [library?.id, currentFolder, undoNotice]);

  useEffect(() => () => { if (searchTimer.current !== null) window.clearTimeout(searchTimer.current); }, []);

  // Leaving a library stops a native preview still scanning for it; the hook drops that result either way.
  useEffect(() => () => { void cancelTagRenamePreview(); }, [library?.id, cancelTagRenamePreview]);

  const assetsById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);
  const zipSearch = useZipSearch(library?.id ?? null, assetsById, isDesktop && !scanning, readZipNames);
  const { insideOf } = zipSearch;
  const [zipNoteHidden, setZipNoteHidden] = useState(false);
  // The live row, so a background refresh that changes the file reloads its preview.
  const previewTarget = previewTargetId === null ? null : assetsById.get(previewTargetId) ?? null;
  useEffect(() => {
    if (previewTargetId !== null && (!previewTarget || previewKind(previewTarget) === null)) setPreviewTargetId(null);
  }, [previewTargetId, previewTarget]);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  useEffect(() => {
    setSelectedIds((current) => current.filter((id) => assetsById.has(id)));
    setAnchorId((current) => current && assetsById.has(current) ? current : null);
    setTagDrafts((current) => {
      const kept = Object.entries(current).filter(([id]) => id === SELECTION_DRAFT || assetsById.has(id));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept);
    });
  }, [assetsById]);

  const tagTarget = tagPopover === null ? null : assetsById.get(tagPopover.assetId) ?? null;
  useEffect(() => {
    if (tagPopover !== null && (scanning || !tagTarget)) setTagPopover(null);
  }, [tagPopover, tagTarget, scanning]);

  useEffect(() => {
    if (!bulkTargets) return;
    if (scanning || bulkTargets.some((target) => assetsById.get(target.id)?.metadataRevision !== target.metadataRevision)) setBulkTargets(null);
  }, [assetsById, scanning, bulkTargets]);

  const notesTargets = useMemo(() => notesTargetIds?.flatMap((id) => assetsById.get(id) ?? []) ?? [], [notesTargetIds, assetsById]);
  useEffect(() => {
    if (notesTargetIds !== null && (scanning || notesTargets.length === 0)) setNotesTargetIds(null);
  }, [notesTargetIds, notesTargets, scanning]);

  const folderTagTargets = useMemo(() => folderTagIds?.flatMap((id) => assetsById.get(id) ?? []) ?? [], [folderTagIds, assetsById]);
  const nameTagTargets = useMemo(() => nameTagIds?.flatMap((id) => assetsById.get(id) ?? []) ?? [], [nameTagIds, assetsById]);
  const compared = useMemo(() => comparedIds?.flatMap((id) => assetsById.get(id) ?? []) ?? [], [comparedIds, assetsById]);
  useEffect(() => {
    if (comparedIds !== null && compareBlock(compared) !== null) setComparedIds(null);
  }, [comparedIds, compared]);
  useEffect(() => {
    if (nameTagIds !== null && (scanning || nameTagTargets.length === 0)) setNameTagIds(null);
    if (folderTagIds !== null && (scanning || folderTagTargets.length === 0)) setFolderTagIds(null);
  }, [nameTagIds, nameTagTargets, folderTagIds, folderTagTargets, scanning]);

  useEffect(() => {
    if (!notesDraft) return;
    const { libraryId, assetId, metadataId } = notesDraft;
    // A stale save refreshes the rows mid-save; the save itself updates the draft, so don't discard it here.
    if (editingNotesAssetId === assetId) return;
    const current = assetsById.get(assetId);
    const selectedAssetId = selectedIds[selectedIds.length - 1];
    // A new revision alone (a tag edit, an undo) keeps the typed text; it belongs to the item, not to its tags.
    if (scanning || libraryId !== state.activeLibraryId || assetId !== selectedAssetId || !current || !canEditTags(current) || (metadataId !== null && current.metadataId !== metadataId)) {
      setNotesDraft(null);
    } else if (metadataId === null && current.metadataId) {
      // The item got its ID while the text was typed, with its first tag for example. From now on the draft belongs to that ID.
      setNotesDraft({ ...notesDraft, metadataId: current.metadataId });
    }
  }, [assetsById, notesDraft, scanning, selectedIds, state.activeLibraryId, editingNotesAssetId]);

  useEffect(() => {
    if (!deleteTargets) return;
    if (scanning || [...deleteTargets.assets, ...deleteTargets.subtitles.along].some((target) => assetsById.get(target.id)?.metadataRevision !== target.metadataRevision)) setDeleteTargets(null);
  }, [assetsById, scanning, deleteTargets]);

  function fitContextMenu(): void {
    const menu = contextMenuRef.current;
    if (!contextTarget || !menu) return;
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(contextTarget.x, window.innerWidth - bounds.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(contextTarget.y, window.innerHeight - bounds.height - 8))}px`;
  }
  useLayoutEffect(fitContextMenu, [contextTarget]);

  useEffect(() => {
    if (!contextTarget) return;
    const close = () => setContextTarget(null);
    // A long list of programs scrolls by itself, and so does the menu in a low window.
    const wheel = (event: globalThis.WheelEvent) => {
      const menu = contextMenuRef.current;
      const inMenu = menu !== null && event.target instanceof Element && menu.contains(event.target);
      if (!(inMenu && (menu.scrollHeight > menu.clientHeight || (event.target as Element).closest(`.${OPEN_WITH_LIST}`)))) close();
    };
    const outside = (event: globalThis.MouseEvent) => { if (event.target instanceof Node && !contextMenuRef.current?.contains(event.target)) close(); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("resize", close);
    window.addEventListener("wheel", wheel, { capture: true, passive: true });
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    contextMenuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    return () => { window.removeEventListener("resize", close); window.removeEventListener("wheel", wheel, true); document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", escape); };
  }, [contextTarget]);

  useLayoutEffect(() => {
    const menu = tagMenuRef.current;
    if (!tagMenu || !menu) return;
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(tagMenu.x, window.innerWidth - bounds.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(tagMenu.y, window.innerHeight - bounds.height - 8))}px`;
  }, [tagMenu]);

  useEffect(() => {
    if (!tagMenu) return;
    const close = () => { pendingTagFocus.current = tagMenu.originKey; setTagMenu(null); };
    const outside = (event: globalThis.MouseEvent) => { if (event.target instanceof Node && !tagMenuRef.current?.contains(event.target)) close(); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("resize", close);
    window.addEventListener("wheel", close, { capture: true, passive: true });
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    tagMenuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    return () => { window.removeEventListener("resize", close); window.removeEventListener("wheel", close, true); document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", escape); };
  }, [tagMenu]);

  useEffect(() => {
    if (!recovery) return;
    const freshSource = assets.find((asset) => asset.id === recovery.source.id && asset.metadataId === recovery.source.metadataId && asset.metadataRevision === recovery.source.metadataRevision && asset.status === "missing");
    if (scanning || library?.id !== recovery.libraryId || !freshSource) setRecovery(null);
  }, [assets, scanning, library?.id, recovery]);

  useEffect(() => {
    if (!removal) return;
    const fresh = assets.some((asset) => asset.id === removal.asset.id && asset.metadataId === removal.asset.metadataId && asset.metadataRevision === removal.asset.metadataRevision && asset.status === "missing");
    if (scanning || library?.id !== removal.libraryId || !fresh) setRemoval(null);
  }, [assets, scanning, library?.id, removal]);

  const folderTree = useMemo(() => folderIndex(assets), [assets]);
  const contentOfFolder = useCallback((folder: Pick<Asset, "relativePath">) => folderTree.get(folder.relativePath === "." ? "" : folder.relativePath) ?? [], [folderTree]);
  const directChildren = useMemo(() => folderTree.get(currentFolder) ?? [], [folderTree, currentFolder]);
  const foldersByPath = useMemo(() => new Map(assets.filter((asset) => asset.kind === "folder" && asset.status !== "missing").map((asset) => [asset.relativePath, asset])), [assets]);
  /** What a search or filter looks through, and what the sidebar counts. */
  const searchable = useMemo(() => searchBelow ? itemsBelow(assets, currentFolder) : directChildren, [searchBelow, assets, currentFolder, directChildren]);
  const filtering = query.trim() !== "" || view !== "all" || kindFilter !== "all";
  /** The list holds what was found in several folders, not the content of one. */
  const showsBelow = filtering && searchBelow;
  const searchableIssues = useMemo(() => issues.filter((issue) => {
    const path = issue.path.replace(/^\.\//, "");
    return searchBelow && currentFolder === "" || parentFolder(path) === currentFolder || searchBelow && isInsideFolder(path, currentFolder);
  }), [issues, currentFolder, searchBelow]);
  const visibleIssues = useMemo(() => view === "attention" ? searchableIssues : searchableIssues.filter((issue) => parentFolder(issue.path.replace(/^\.\//, "")) === currentFolder), [searchableIssues, view, currentFolder]);
  // Which sidebar tags the search turns on (required) or marks excluded; the query is the only source of filter state.
  const queryTags = useMemo(() => {
    const parsed = parseQuery(query);
    return { required: new Set(parsed.requiredTags), excluded: new Set(parsed.excludedTags) };
  }, [query]);
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const asset of searchable) for (const tag of asset.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  }, [searchable]);
  // The sidebar also lists tags the search uses that nothing in this folder carries, with a count of 0, so a filter
  // that empties the list can still be seen and turned off.
  const sidebarTagCounts = useMemo(() => {
    const present = new Set(tagCounts.map(([tag]) => tag.trim().toLowerCase()));
    const absent = [...new Set([...queryTags.required, ...queryTags.excluded])].filter((tag) => !present.has(tag));
    // A whole group the search asks for is a row of its own, with the number of items that have any of its tags.
    const count = (tag: string) => isGroupQueryTag(tag) ? searchable.filter((asset) => asset.tags.some((own) => own.trim().toLowerCase().startsWith(tag))).length : 0;
    return absent.length === 0 ? tagCounts : [...tagCounts, ...absent.map((tag): [string, number] => [tag, count(tag)])].sort(([a], [b]) => a.localeCompare(b));
  }, [tagCounts, queryTags, searchable]);
  const tagGroups = useMemo(() => {
    const grouped = new Map<string, [string, number][]>();
    for (const entry of sidebarTagCounts) {
      const group = tagGroup(entry[0]);
      const tags = grouped.get(group);
      if (tags) tags.push(entry);
      else grouped.set(group, [entry]);
    }
    return [...grouped].sort(([a], [b]) => a.localeCompare(b));
  }, [sidebarTagCounts]);
  // While a filter is on, a tag's number says how many items stay when it is added, so no click leads to an empty list
  // unannounced. Not with Any, where a further tag adds items, and not by view, because a click on a tag leaves it.
  const counted = useMemo(() => {
    if (matchMode !== "all" || query.trim() === "" && kindFilter === "all") return null;
    const parsed = parseQuery(query);
    return searchable.filter((asset) => matchesAsset(asset, parsed, "all", "all", kindFilter, insideOf.get(asset.id)));
  }, [searchable, query, matchMode, kindFilter, insideOf]);
  const countedTags = useMemo(() => {
    if (!counted) return null;
    const counts = new Map<string, number>();
    for (const asset of counted) for (const tag of new Set(asset.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return counts;
  }, [counted]);
  // Items carrying any tag of each group, so a header counts items like its tags do.
  const groupItemCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const asset of counted ?? searchable) for (const group of new Set(asset.tags.map(tagGroup))) counts.set(group, (counts.get(group) ?? 0) + 1);
    return counts;
  }, [counted, searchable]);
  // A group that holds only its own plain tag would repeat the name as heading and row, so those tags list flat.
  const plainTags = useMemo(() => tagGroups.filter(([group, tags]) => tags.length === 1 && tags[0][0] === group).map(([, tags]) => tags[0]), [tagGroups]);
  // Pinned categories lead the list; each half keeps the alphabetical order. A pin whose category has no rows here stays
  // saved but has no group to show, and the group returns with the first row that carries the category.
  const pinnedSet = useMemo(() => new Set(pinnedCategories), [pinnedCategories]);
  const prefixGroups = useMemo(() => {
    const groups = tagGroups.filter(([group, tags]) => !(tags.length === 1 && tags[0][0] === group));
    return [...groups.filter(([group]) => pinnedSet.has(group)), ...groups.filter(([group]) => !pinnedSet.has(group))];
  }, [tagGroups, pinnedSet]);
  const { untaggedCount, metadataIssueCount, blockedPaths, attentionRows } = useMemo(() => {
    let untaggedCount = 0;
    let metadataIssueCount = 0;
    let attentionRows = 0;
    const blockedPaths = new Set<string>();
    for (const asset of searchable) {
      if (asset.tags.length === 0 && asset.metadataState !== "blocked") ++untaggedCount;
      if (asset.metadataState === "blocked") { ++metadataIssueCount; blockedPaths.add(asset.relativePath); }
      if (asset.status === "missing" || asset.status === "warning" || asset.metadataState === "blocked") ++attentionRows;
    }
    return { untaggedCount, metadataIssueCount, blockedPaths, attentionRows };
  }, [searchable]);
  const distinctIssueCount = metadataIssueCount + searchableIssues.filter((issue) => !blockedPaths.has(issue.path)).length;
  // From the whole library: a tag used in another folder must be offered here too, or it gets typed differently.
  const foldersWithoutFiles = useMemo(() => emptyOpen ? emptyFolders(assets, issues) : [], [emptyOpen, assets, issues]);
  const similarPairs = useMemo(() => similarOpen ? similarTags(assets).filter((pair) => !notSimilar.has(pair.key)) : [], [similarOpen, assets, notSimilar]);
  const availableTags = useMemo(() => offeredTags(assets, recentTags), [assets, recentTags]);
  const findingTags = tagFind.trim().toLowerCase();
  const showTagFind = sidebarTagCounts.length >= TAG_FIND_FROM || tagFind !== "";
  const tagFound = (tag: string) => findingTags === "" || tag.toLowerCase().includes(findingTags);
  const nameText = queryNameText(query);
  const typedTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [tag, count] of tagCounts) { const key = tag.trim().toLowerCase(); if (isQueryTag(key)) counts.set(key, (counts.get(key) ?? 0) + count); }
    const { tags, rest } = tagsInSearch(nameText, [...counts.keys()], [...queryTags.required, ...queryTags.excluded]);
    return { rest, tags: tags.map((tag) => ({ tag, count: counts.get(tag)! })) };
  }, [nameText, tagCounts, queryTags]);
  const searchWords = useMemo(() => queryWords(parseQuery(query)), [query]);
  // Sorted before it is filtered: sorting a big library takes far longer, and this way not with every key press.
  const candidates = filtering ? searchable : directChildren;
  const sortGroup = groupSort !== null && groupColumns.includes(groupSort) ? groupSort : null;
  const sorted = useMemo(() => sortGroup !== null ? sortByGroup(candidates, sortGroup, sortDirection) : sortAssets(candidates, sortKey, sortDirection), [candidates, sortGroup, sortKey, sortDirection]);
  const filtered = useMemo(() => {
    const parsed = parseQuery(query);
    return sorted.filter((asset) => matchesAsset(asset, parsed, view, matchMode, kindFilter, insideOf.get(asset.id)));
  }, [sorted, query, view, matchMode, kindFilter, insideOf]);
  // The ZIP files that the other filters leave, offered to be looked into.
  const zipsInReach = useMemo(() => {
    if (searchWords.length === 0 || zipNoteHidden) return [];
    const parsed = { ...parseQuery(query), text: [] };
    return sorted.filter((asset) => isZip(asset) && asset.status !== "missing" && matchesAsset(asset, parsed, view, matchMode, kindFilter));
  }, [sorted, query, searchWords, view, matchMode, kindFilter, zipNoteHidden]);
  const breadcrumbs = useMemo(() => folderBreadcrumbs(currentFolder), [currentFolder]);
  const selected = assetsById.get(selectedIds[selectedIds.length - 1]) ?? null;
  const previewKey = library && selected ? `${library.id}:${selected.id}` : null;
  previewKeyRef.current = previewKey;
  inspectorOpenRef.current = inspectorOpen;
  // A new selection may report its preview again.
  useEffect(() => { previewReported.current = null; }, [previewKey]);
  const selectedAssets = useMemo(() => selectedIds.map((id) => assetsById.get(id)).filter((asset): asset is Asset => asset !== undefined), [selectedIds, assetsById]);
  const relatedFiles = useMemo(() => relateFiles(assets), [assets]);
  const related = useMemo(() => selected && selectedIds.length === 1 ? relatedTo(relatedFiles, selected) : [], [relatedFiles, selected, selectedIds.length]);
  /** What the file shown last says it is printed with, for the suggested tags. */
  const [fileMaterials, setFileMaterials] = useState<{ assetId: string; materials: string[] } | null>(null);
  const loadPrint = useCallback(async (asset: Asset) => {
    const facts = await previewPrint(asset);
    if (facts) setFileMaterials({ assetId: asset.id, materials: facts.materials });
    return facts;
  }, [previewPrint]);
  const loadModelFacts = useCallback(async (asset: Asset) => {
    const facts = await previewModelFacts(asset);
    if (facts?.print) setFileMaterials({ assetId: asset.id, materials: facts.print.materials });
    return facts;
  }, [previewModelFacts]);
  const suggestionsFor = selectedIds.length === 1 ? selected : undefined;
  const suggestions = useMemo(() => suggestionsFor ? suggestedTags(suggestionsFor, {
    available: availableTags,
    singles: singleGroups,
    related,
    neighbors: folderTree.get(parentFolder(suggestionsFor.relativePath)) ?? [],
    materials: fileMaterials?.assetId === suggestionsFor.id ? fileMaterials.materials : [],
  }) : [], [suggestionsFor, availableTags, singleGroups, related, folderTree, fileMaterials]);
  const suggestForNew = useCallback((name: string | null, tags: readonly string[]) => dropped ? suggestedForNew(dropped.folder, name, tags, {
    available: availableTags,
    singles: singleGroups,
    neighbors: folderTree.get(dropped.folder.relativePath === "." ? "" : dropped.folder.relativePath) ?? [],
  }) : [], [dropped, availableTags, singleGroups, folderTree]);
  const selectedSize = useMemo(() => totalSize(selectedAssets, assets), [selectedAssets, assets]);
  const notesDraftBytes = useMemo(() => notesDraft ? new TextEncoder().encode(notesDraft.value).length : 0, [notesDraft?.value]);
  const windowSize = Math.ceil(tableHeight / rowHeight) + overscanRows * 2;
  const windowStart = Math.min(Math.max(0, filtered.length - windowSize), Math.max(0, Math.floor(scrollTop / rowHeight) - overscanRows));
  const windowEnd = Math.min(filtered.length, windowStart + windowSize);
  const mountedAssets = filtered.slice(windowStart, windowEnd);
  const columnCount = 4 + groupColumns.length + Object.values(visibleColumns).filter(Boolean).length;

  useLayoutEffect(() => {
    const scroll = tableScrollRef.current;
    if (scroll) scroll.scrollTop = 0;
    setScrollTop(0);
    pendingRowFocus.current = null;
    setCardFocus(null);
    // Sort, filter, folder and library changes start at the top; they never anchor.
    prevRender.current = null;
  }, [library?.id, currentFolder, query, view, matchMode, kindFilter, searchBelow, sortGroup, sortKey, sortDirection, layout]);

  useEffect(() => {
    if (!scanning && !loading && !error && currentFolder && !foldersByPath.has(currentFolder)) {
      let parent = parentFolder(currentFolder);
      while (parent && !foldersByPath.has(parent)) parent = parentFolder(parent);
      setCurrentFolder(parent);
      setSelectedIds([]);
      setAnchorId(null);
    }
  }, [currentFolder, foldersByPath, assets.length, scanning, loading, error]);

  useLayoutEffect(() => {
    const scroll = tableScrollRef.current;
    if (!scroll) return;
    const measure = () => { if (scroll.clientHeight) setTableHeight(scroll.clientHeight); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const id = pendingRowFocus.current;
    if (!id) return;
    const row = [...(tableScrollRef.current?.querySelectorAll<HTMLTableRowElement>("tr[data-asset-id]") ?? [])].find((item) => item.dataset.assetId === id);
    if (row) {
      row.focus({ preventScroll: true });
      pendingRowFocus.current = null;
      focusRecord.current = { rowId: id, node: row, inPanel: false };
    }
  });

  useEffect(() => {
    if (!focusAddButton || busy || dropped !== null) return;
    setFocusAddButton(false);
    if (document.activeElement === null || document.activeElement === document.body) addButtonRef.current?.focus({ preventScroll: true });
  }, [focusAddButton, busy, dropped]);

  // A renamed row can sort to another place, so bring it into view and give it the focus its old row had.
  useLayoutEffect(() => {
    if (revealId === null || relocation !== null || sortTargets !== null || dropped !== null || newFolderIn !== null || undoFailure !== null) return;
    setRevealId(null);
    const index = filtered.findIndex((asset) => asset.id === revealId);
    const scroll = tableScrollRef.current;
    if (!scroll) return;
    if (index < 0) { scroll.focus({ preventScroll: true }); return; }
    if (layout === "cards") { setCardFocus({ id: revealId, take: true }); return; }
    const viewport = Math.max(rowHeight, (scroll.clientHeight || tableHeight) - headerHeight);
    const top = index * rowHeight;
    if (top < scroll.scrollTop || top + rowHeight > scroll.scrollTop + viewport) {
      scroll.scrollTop = Math.max(0, top - Math.floor(viewport / 2));
      setScrollTop(scroll.scrollTop);
    }
    pendingRowFocus.current = revealId;
  }, [revealId, relocation, sortTargets, dropped, newFolderIn, undoFailure, filtered, layout, tableHeight]);

  // Tagged items can leave the list, as in Untagged. The next one is then selected, so the work goes on from there.
  useLayoutEffect(() => {
    if (!afterTagging || tagPopover !== null || bulkTargets !== null || nameTagIds !== null || busy) return;
    setAfterTagging(null);
    const ids = new Set(afterTagging.ids);
    // The preview window keeps the focus and its file; it goes on by itself.
    if (previewTargetId !== null || filtered.some((asset) => ids.has(asset.id)) || !selectedIds.every((id) => ids.has(id))) return;
    setSelectedIds(afterTagging.next === "" ? [] : [afterTagging.next]);
    setAnchorId(afterTagging.next || null);
    setRevealId(afterTagging.next);
  }, [afterTagging, tagPopover, bulkTargets, nameTagIds, busy, filtered, selectedIds, previewTargetId]);

  // After the rows change (a refresh or an edit), keep the anchor row where it was on screen and put focus back
  // if the focused row's node went away. Keyed on `assets` identity only; filter and sort changes reset prevRender.
  useLayoutEffect(() => {
    const prev = prevRender.current;
    const scroll = tableScrollRef.current;
    if (!prev || !scroll) return;
    // Anchoring is in row heights; the card view keeps its cards by key and has no row anchor.
    const cards = layout === "cards";
    const ids = filtered.map((asset) => asset.id);
    const viewport = Math.max(rowHeight, (scroll.clientHeight || tableHeight) - headerHeight);
    const record = focusRecord.current;
    const prevFocusIndex = record ? prev.filteredIds.indexOf(record.rowId) : -1;
    const focusWasInView = !record?.inPanel && prevFocusIndex >= 0 && (prevFocusIndex + 1) * rowHeight > prev.scrollTop && prevFocusIndex * rowHeight < prev.scrollTop + viewport;
    const focusNewIndex = record ? ids.indexOf(record.rowId) : -1;
    // At the top, stay there (so a row inserted first is shown) unless the focused row would leave the viewport.
    const stayAtTop = cards || (prev.scrollTop === 0 && (!focusWasInView || focusNewIndex < 0 || (focusNewIndex + 1) * rowHeight <= viewport));
    let next = scrollTop;
    if (!stayAtTop) {
      const anchorIndex = focusWasInView ? prevFocusIndex : Math.floor(prev.scrollTop / rowHeight);
      const anchorId = prev.filteredIds[anchorIndex];
      const newIndex = anchorId === undefined ? -1 : ids.indexOf(anchorId);
      if (newIndex >= 0) {
        const offset = anchorIndex * rowHeight - prev.scrollTop;
        const maxTop = Math.max(0, ids.length * rowHeight - viewport);
        next = Math.min(maxTop, Math.max(0, newIndex * rowHeight - offset));
      }
    }
    if (next !== scrollTop) {
      scroll.scrollTop = next;
      setScrollTop(next);
    }
    // Restore focus only when it fell to the page body because the focused row's node (or its details button) was removed.
    const lostFocus = record !== null && document.activeElement === document.body && prev.focusedConnected && !record.node.isConnected
      && prevFocusIndex >= 0 && (cards || record.inPanel || (prevFocusIndex >= prev.windowStart && prevFocusIndex < prev.windowEnd));
    // A details button goes with its row; while the row is listed, the button's loss is something else.
    if (!lostFocus || !record || (record.inPanel && focusNewIndex >= 0)) return;
    if (cards) {
      // The card at the old index, or the previous one when it was last. The grid draws and focuses it.
      const id = focusNewIndex >= 0 ? record.rowId : ids[Math.min(prevFocusIndex, ids.length - 1)];
      if (id === undefined) focusRecord.current = null;
      else setCardFocus({ id });
      return;
    }
    const nextStart = Math.min(Math.max(0, ids.length - windowSize), Math.max(0, Math.floor(next / rowHeight) - overscanRows));
    const nextEnd = Math.min(ids.length, nextStart + windowSize);
    const focusRowAt = (id: string, index: number) => {
      if (index < nextStart || index >= nextEnd) {
        // A details button stays usable with its row scrolled away, so bring the next row into view for it.
        if (!record.inPanel) { pendingRowFocus.current = null; return; }
        scroll.scrollTop = index * rowHeight;
        setScrollTop(index * rowHeight);
        pendingRowFocus.current = id;
        return;
      }
      const row = [...scroll.querySelectorAll<HTMLTableRowElement>("tr[data-asset-id]")].find((item) => item.dataset.assetId === id);
      if (row && next === scrollTop) {
        row.focus({ preventScroll: true });
        focusRecord.current = { rowId: id, node: row, inPanel: false };
      } else {
        // Mounted by the re-render at the anchored scroll position; the consumer above focuses it then.
        pendingRowFocus.current = id;
      }
    };
    if (focusNewIndex >= 0) {
      focusRowAt(record.rowId, focusNewIndex);
    } else if (ids.length > 0) {
      // The row is gone: its old index, or the previous index when it was last.
      const index = Math.min(prevFocusIndex, ids.length - 1);
      focusRowAt(ids[index], index);
    } else {
      tableRef.current?.focus({ preventScroll: true });
      focusRecord.current = null;
    }
  // Deliberately keyed on the row data only.
  }, [assets]);

  // Snapshot of this commit for the next one (declared after the anchoring effect, so that effect sees the previous one).
  useLayoutEffect(() => {
    prevRender.current = {
      filteredIds: filtered.map((asset) => asset.id), scrollTop, windowStart, windowEnd,
      focusedConnected: focusRecord.current?.node.isConnected ?? false,
    };
  });

  // Tracks the focused row, card or details button. Window blur and React's own refocus of a moved node keep the record; only a deliberate
  // move inside the app (focus elsewhere while the row is still connected) clears it.
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const row = target && tableRef.current?.contains(target) ? target.closest<HTMLElement>("tr[data-asset-id]")
        : target?.closest<HTMLElement>(".card-grid [data-asset-id]") ?? null;
      const panel = target instanceof HTMLButtonElement ? target.closest<HTMLElement>("[data-inspected-id]") : null;
      focusRecord.current = row?.dataset.assetId ? { rowId: row.dataset.assetId, node: row, inPanel: false }
        : panel?.dataset.inspectedId ? { rowId: panel.dataset.inspectedId, node: target as HTMLElement, inPanel: true } : null;
      // Tab, a screen reader or .focus() move focus without a render.
      if (prevRender.current) prevRender.current = { ...prevRender.current, focusedConnected: focusRecord.current?.node.isConnected ?? false };
    };
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget !== null) return;
      queueMicrotask(() => {
        const record = focusRecord.current;
        if (record && record.node.isConnected && document.hasFocus() && !record.node.contains(document.activeElement)) focusRecord.current = null;
      });
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  // Runs after every render. Waits while busy disables the tag buttons, then focuses the originating action,
  // or the TAGS header when that tag or group is no longer listed.
  useLayoutEffect(() => {
    const key = pendingTagFocus.current;
    if (!key || busy) return;
    pendingTagFocus.current = null;
    const target = [...(appShellRef.current?.querySelectorAll<HTMLElement>("[data-tag-key]") ?? [])].find((item) => item.dataset.tagKey === key);
    (target ?? tagsHeaderRef.current)?.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    const rowId = pendingImportFocus.current;
    if (rowId === null || backupImportOpen || busy) return;
    pendingImportFocus.current = null;
    // A restore began at a row, an import at its button.
    const row = [...(tableScrollRef.current?.querySelectorAll<HTMLElement>("[data-asset-id]") ?? [])].find((item) => item.dataset.assetId === rowId);
    (row ?? importButtonRef.current)?.focus({ preventScroll: true });
  });
  const recentElsewhere = useMemo(() => recentPlaces.filter((key) => key !== `path:${currentFolder}`), [recentPlaces, currentFolder]);
  const librarySavedSearches = useMemo(() => (savedSearches ?? []).filter((search) => search.libraryId === library?.id), [savedSearches, library?.id]);
  /** What each saved search would list in the open folder now. */
  const savedSearchCounts = useMemo(() => new Map(librarySavedSearches.map(({ id, filters }) => [id, countMatches(filters, searchable, directChildren, insideOf)])), [librarySavedSearches, searchable, directChildren, insideOf]);
  const notesEditorOpen = Boolean(selected && notesDraft && notesDraft.libraryId === library?.id && notesDraft.assetId === selected.id);
  // The saved notes are no longer the ones the typing started from, so Save would replace something the user hasn't seen.
  const notesChangedMeanwhile = selected && notesDraft && notesEditorOpen && editingNotesAssetId === null
    ? ![notesDraft.baseNotes, notesDraft.value].includes(selected.notes ?? "") : false;
  const setTagDraft = (assetId: string, value: string) => setTagDrafts((current) => {
    if (value === "") {
      if (!(assetId in current)) return current;
      const { [assetId]: _dropped, ...rest } = current;
      return rest;
    }
    return { ...current, [assetId]: value };
  });
  const currentFilters: SearchFilters = { query, view, matchMode, kind: kindFilter };
  const activeSearch = activeSearchId(librarySavedSearches, currentFilters);
  const attentionCount = attentionRows + distinctIssueCount - metadataIssueCount;

  function beginNotesEdit(asset: Asset) {
    if (!library || !isDesktop || !canEditTags(asset) || selectedIds.length > 1 || busy) return;
    setNotesDraft({ libraryId: library.id, assetId: asset.id, metadataId: asset.metadataId ?? null, value: asset.notes ?? "", baseNotes: asset.notes ?? "" });
  }
  function cancelNotesEdit() {
    if (editingNotesAssetId) return;
    setNotesDraft(null);
  }
  async function saveNotesEdit(asset: Asset) {
    // Captured once: the draft is rebuilt from this value, never from a functional update that may read null.
    const draft = notesDraft;
    if (!draft || !library || editingNotesAssetId) return;
    if (notesDraftBytes > 64 * 1024) return;
    if (draft.libraryId !== library.id || draft.assetId !== asset.id) { cancelNotesEdit(); return; }
    // Nothing typed for an item without metadata: there is nothing to write.
    if (!asset.metadataId && draft.value === "") { cancelNotesEdit(); return; }
    const saved = await editNotes(asset, draft.value, draft.baseNotes, noteNotes);
    if (saved === true) {
      setNotesDraft(null);
    } else if (isStaleRefreshed(saved) && saved.asset) {
      // The row changed outside: keep the typed text, and compare later saves to the new notes.
      setNotesDraft({ ...draft, baseNotes: saved.asset.notes ?? "" });
    }
  }

  /** Adds the address a file was downloaded from to its notes, as the dialog for several items does. */
  function keepInNotes(asset: Asset, text: string) {
    const change = planNotesAddition(text, [asset]).changes[0];
    if (change) void editNotes(asset, change.notes, asset.notes ?? "", noteNotes);
  }

  function handleRowKeyDown(event: ReactKeyboardEvent<HTMLTableRowElement>, asset: Asset, index: number) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      // Holding Space must not open the window that the first press just closed.
      if (event.repeat) return;
      setSelectedIds([asset.id]);
      setAnchorId(asset.id);
      // Space also opens the preview window, like Quick Look, for any file the details panel can preview.
      if (event.key === " " && previewKind(asset) !== null) setPreviewTargetId(asset.id);
      return;
    }
    // Together with these, the arrows belong to `handleShortcut`: folder up, back, forward and open.
    if (event.metaKey || event.altKey || event.ctrlKey && event.key.startsWith("Arrow")) return;
    const scroll = tableScrollRef.current;
    const page = Math.max(1, Math.floor(((scroll?.clientHeight || tableHeight) - headerHeight) / rowHeight) - 1);
    const nextIndex = event.key === "ArrowDown" ? Math.min(index + 1, filtered.length - 1)
      : event.key === "ArrowUp" ? Math.max(index - 1, 0)
        : event.key === "PageDown" ? Math.min(index + page, filtered.length - 1)
          : event.key === "PageUp" ? Math.max(index - page, 0)
            : event.key === "Home" ? 0 : event.key === "End" ? filtered.length - 1 : null;
    if (nextIndex === null) return;
    event.preventDefault();
    if (event.shiftKey) extendSelection(asset, filtered[nextIndex]);
    if (!scroll) return;
    const top = nextIndex * rowHeight;
    const bottom = top + rowHeight;
    const viewport = scroll.clientHeight || tableHeight;
    const nextScrollTop = top < scroll.scrollTop ? top : bottom > scroll.scrollTop + viewport - headerHeight ? bottom - viewport + headerHeight : scroll.scrollTop;
    scroll.scrollTop = Math.max(0, nextScrollTop);
    pendingRowFocus.current = filtered[nextIndex].id;
    setScrollTop(scroll.scrollTop);
    const row = [...scroll.querySelectorAll<HTMLTableRowElement>("tr[data-asset-id]")].find((item) => item.dataset.assetId === filtered[nextIndex].id);
    if (row) { row.focus({ preventScroll: true }); pendingRowFocus.current = null; }
  }

  function chooseView(nextView: ViewKey) {
    setView(nextView);
    setQuery("");
    setMatchMode("all");
    setKindFilter("all");
    setSelectedIds([]);
    setAnchorId(null);
  }

  function applyFilters(filters: SearchFilters) {
    // A pending typing count belongs to the text being replaced.
    if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    searchTimer.current = null;
    setQuery(filters.query);
    setView(filters.view);
    setMatchMode(filters.matchMode);
    setKindFilter(filters.kind);
  }

  function navigateFolder(path: string) {
    if (browseBlocked || path === currentFolder || (path && !foldersByPath.has(path))) return;
    trackUsage({ name: "folder_navigate" });
    // Filters apply to one folder level: a folder found by its tag opens unfiltered, and going back up
    // (Up or a breadcrumb) brings back the filters that level had. A folder found further down skips the
    // levels in between, so what an earlier visit left for them is dropped.
    if (isInsideFolder(path, currentFolder)) {
      for (const level of [...folderFilters.current.keys()]) if (isInsideFolder(level, currentFolder)) folderFilters.current.delete(level);
      folderFilters.current.set(currentFolder, currentFilters);
      applyFilters(CLEARED_FILTERS);
    } else {
      applyFilters(folderFilters.current.get(path) ?? CLEARED_FILTERS);
    }
    setFolderHistory((history) => visitFolder(history, { folder: currentFolder, filters: currentFilters }));
    enterFolder(path);
  }

  /** A click on the open folder takes the filters off, like choosing it in the Go to window. */
  function openFromTree(path: string): void {
    if (path === currentFolder) { if (!browseBlocked) applyFilters(CLEARED_FILTERS); }
    else navigateFolder(path);
  }

  function enterFolder(path: string) {
    setCurrentFolder(path);
    folderChosen.current = true;
    if (library) rememberFolder(library.id, path);
    if (path) setRecentPlaces((recent) => withRecent(recent, `path:${path}`));
    setSelectedIds([]);
    setAnchorId(null);
    setBulkTargets(null);
    setPreviewTargetId(null);
    setContextTarget(null);
    setRecovery(null);
    setRemoval(null);
    ++reconnectRequest.current;
  }

  function changeFavorite(folder: string, favorite: boolean): void {
    if (library) void setFavorite(library.id, folder, favorite).then(setFavoriteError);
  }

  /** Opens the folder with these filters on, for what is below it too. */
  function openWithFilters(folder: Pick<Asset, "relativePath">, filters: Partial<SearchFilters>): void {
    const path = folder.relativePath === "." ? "" : folder.relativePath;
    if (browseBlocked || (path && !foldersByPath.has(path))) return;
    if (path !== currentFolder) navigateFolder(path);
    setSearchBelow(true);
    applyFilters({ ...CLEARED_FILTERS, ...filters });
  }

  /** Opens the folder a found item is in, without filters, and selects the item there. */
  function showInFolder(asset: Asset): void {
    const folder = parentFolder(asset.relativePath);
    setContextTarget(null);
    if (browseBlocked || (folder && !foldersByPath.has(folder))) return;
    if (folder === currentFolder) applyFilters(CLEARED_FILTERS);
    else navigateFolder(folder);
    setSelectedIds([asset.id]);
    setAnchorId(asset.id);
    setRevealId(asset.id);
  }

  /** What the Go to window offers to do: only what is possible right now, with the same handlers as the buttons and menus. */
  function commands(): Command[] {
    if (!library) return [];
    const chosen = selectedAssets.length === selectedIds.length ? selectedAssets : [];
    const forThem = chosen.length === 1 ? `For ${chosen[0]!.name}` : `For the ${chosen.length} selected items`;
    const folders = chosen.filter((asset) => asset.kind === "folder");
    const able = isDesktop && !busy;
    const here = foldersByPath.get(currentFolder || ".");
    const all: (Command & { when: boolean })[] = [
      { id: "tags", name: "Edit tags", when: able && chosen.length > 0 && chosen.every(canEditTags), within: forThem, run: () => tagByKey(null) },
      { id: "name-tags", name: "Tags from names", when: able && chosen.some(canEditTags), within: forThem, run: () => beginNameTags(chosen) },
      { id: "folder-tags", name: "Tag files by folder name", when: able && filesInside(assets, folders).length > 0, within: folders.length === 1 ? `For ${folders[0]!.name}` : `For the ${folders.length} selected folders`, run: () => beginFolderTags(folders) },
      { id: "notes", name: "Add notes to several items", when: able && chosen.length > 1, within: forThem, run: () => beginBulkNotes(chosen) },
      { id: "rename", name: "Rename", when: able && renameBlock(chosen) === null, within: forThem, run: () => beginRelocation("rename", chosen) },
      { id: "move", name: "Move to another folder", when: able && relocationBlock(chosen) === null, within: forThem, run: () => beginRelocation("move", chosen) },
      { id: "move-new", name: "Move to a new folder", when: able && relocationBlock(chosen) === null, within: forThem, run: () => beginRelocation("move", chosen, undefined, true) },
      { id: "sort", name: "Sort into folders by tag", words: "organize", when: able && chosen.length > 1 && sortBlock(chosen) === null, within: forThem, run: () => beginSort(chosen) },
      { id: "compare", name: "Compare side by side", when: able && compareBlock(chosen) === null, within: forThem, run: () => beginCompare(chosen) },
      { id: "unpack", name: "Unpack ZIP files", words: "extract unzip", when: able && chosen.length > 0 && chosen.every(isZip) && unpackBlock(chosen) === null, within: forThem, run: () => void beginUnpack(chosen) },
      { id: "restore", name: "Restore tags and notes from backup", when: able && chosen.length > 0, within: forThem, run: () => beginRestore(chosen) },
      { id: "new-folder", name: "New folder", words: "create", when: able && here !== undefined, run: beginNewFolder },
      { id: "add-files", name: "Add files", words: "import copy", when: able && here !== undefined, run: () => void chooseToAdd("files") },
      { id: "add-folders", name: "Add folders", words: "import copy", when: able && here !== undefined, run: () => void chooseToAdd("folders") },
      { id: "duplicates", name: "Find duplicates", words: "same copies", when: able && assets.length > 0, run: () => setDuplicatesOpen({ chosenFile: null }) },
      { id: "empty", name: "Find empty folders", when: able && assets.length > 0, run: () => setEmptyOpen(true) },
      { id: "similar", name: "Find similar tags", words: "merge", when: able && tagCounts.length > 1, run: () => setSimilarOpen(true) },
      { id: "validate", name: "Validate metadata", words: "check", when: able, run: () => void validateMetadata() },
      { id: "export", name: "Export JSON backup", words: "save", when: able, run: () => void exportMetadata() },
      { id: "import", name: "Import JSON backup", words: "load", when: able, run: () => { dismissError(); setBackupImportOpen(true); } },
      { id: "rescan", name: "Rescan the library", words: "refresh reload", when: !busy, run: () => void rescan() },
      { id: "list", name: "Show as list", words: "rows table", when: layout !== "list", run: () => setLayout("list") },
      { id: "cards", name: "Show as cards", words: "pictures grid thumbnails", when: layout !== "cards", run: () => setLayout("cards") },
      { id: "details", name: inspectorOpen ? "Hide details" : "Show details", words: "panel", when: true, run: () => setInspectorOpen(!inspectorOpen) },
      { id: "keys", name: "Keyboard shortcuts", words: "help", when: true, run: () => setShortcutsOpen(true) },
      ...themeOptions.filter((option) => option.value !== theme).map((option) => ({ id: `theme-${option.value}`, name: `Theme ${option.label}`, words: `color ${themeAppearance[option.value].mode}`, when: able, run: () => void setTheme(option.value) })),
    ];
    return all.filter(({ when }) => when);
  }

  /** Opens what was chosen in the Go to window. */
  function goTo(place: GoToPlace): void {
    setGoToOpen(false);
    if (place.kind === "command") {
      setRecentPlaces((recent) => withRecent(recent, place.key));
      // Once the window is closed and has given the focus back, so that what opens now keeps it.
      setTimeout(place.run);
      return;
    }
    if (browseBlocked) return;
    if (place.kind === "file") showInFolder(place.asset);
    else if (place.kind === "tag") openWithFilters({ relativePath: "." }, { query: addRequiredTag("", place.tag) });
    else if (place.kind === "search") loadSavedSearch(place.search);
    else if (place.asset.relativePath === currentFolder) applyFilters(CLEARED_FILTERS);
    else navigateFolder(place.asset.relativePath);
    // After the folder it may have led to, so that the place itself comes first the next time.
    setRecentPlaces((recent) => withRecent(recent, place.key));
    // The arrow keys go on in the list, not in what had the focus before and gets it back from the closing window.
    if (place.kind !== "file") setTimeout(() => setRevealId(""));
  }

  /** After leaving a folder for one above it, the folder that was left is selected and has the focus, as in a file manager. */
  function showLeftFolder(left: string, now: string): void {
    const next = left.slice(now === "" ? 0 : now.length + 1).split("/")[0]!;
    const child = isInsideFolder(left, now) ? foldersByPath.get(now === "" ? next : `${now}/${next}`) : undefined;
    if (child) { setSelectedIds([child.id]); setAnchorId(child.id); }
    setRevealId(child?.id ?? "");
  }

  /** `reveal` is off for a button pressed with the keyboard: it keeps the focus, to be pressed again. */
  function navigateUp(reveal: boolean) {
    if (!currentFolder || browseBlocked) return;
    const parent = parentFolder(currentFolder);
    navigateFolder(parent);
    if (reveal) showLeftFolder(currentFolder, parent);
  }

  const currentVisit = { folder: currentFolder, filters: currentFilters };
  const folderExists = (folder: string) => folder === "" || foldersByPath.has(folder);
  const canStep = (direction: "back" | "forward") => !browseBlocked && stepHistory(folderHistory, direction, currentVisit, folderExists) !== null;

  function navigateHistory(direction: "back" | "forward", reveal: boolean): void {
    const step = browseBlocked ? null : stepHistory(folderHistory, direction, currentVisit, folderExists);
    if (!step) return;
    trackUsage({ name: "folder_navigate" });
    const { folder, filters } = step.visit;
    if (isInsideFolder(folder, currentFolder)) folderFilters.current.set(currentFolder, currentFilters);
    setFolderHistory(step.history);
    applyFilters(filters);
    enterFolder(folder);
    if (reveal) showLeftFolder(currentFolder, folder);
  }

  /** Shift with a key that moves the focus: everything from the anchor to the new row. */
  function extendSelection(from: Asset, to: Asset): void {
    const anchor = anchorId !== null && selectedIdSet.has(from.id) && filtered.some((asset) => asset.id === anchorId) ? anchorId : from.id;
    setAnchorId(anchor);
    setSelectedIds(rangeIds(filtered, anchor, to.id));
  }

  function selectRow(event: MouseEvent<HTMLElement>, id: string) {
    if (event.shiftKey && anchorId) {
      const range = rangeIds(filtered, anchorId, id);
      if (range.length > 0) { setSelectedIds(range); return; }
    }
    if (event.metaKey || event.ctrlKey) setSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
    else setSelectedIds([id]);
    setAnchorId(id);
  }

  function openAsset(event: MouseEvent<HTMLElement>, asset: Asset) {
    if (event.target instanceof Element && event.target.closest("button, input, select, textarea")) return;
    openRow(asset);
  }

  function openRow(asset: Asset): void {
    if (asset.status === "missing") return;
    if (asset.kind === "folder") navigateFolder(asset.relativePath);
    else if (!busy && isDesktop) void runAction(asset, "open");
  }

  function chooseCard(asset: Asset, openPreview: boolean) {
    setSelectedIds([asset.id]);
    setAnchorId(asset.id);
    // Space also opens the preview window, like a list row.
    if (openPreview && previewKind(asset) !== null) setPreviewTargetId(asset.id);
  }

  function changeSort(key: SortKey) {
    trackUsage({ name: "sort_change" });
    if (sortKey === key && sortGroup === null) setSortDirection((current) => current === "asc" ? "desc" : "asc");
    else { setSortKey(key); setGroupSort(null); setSortDirection("asc"); }
  }

  function loadSavedSearch(search: SavedSearch) {
    if (search.libraryId !== library?.id) return;
    trackUsage({ name: "saved_search_apply" });
    setQuery(search.filters.query);
    setView(search.filters.view);
    setMatchMode(search.filters.matchMode);
    setKindFilter(search.filters.kind);
    setSelectedIds([]);
    setAnchorId(null);
  }

  /** Sidebar tags are on/off filters: a click requires the tag, or removes it when the search already requires it. */
  function toggleFilter(tag: string) {
    // Decide from the latest query, not this render's copy: two clicks can land before the next render.
    const current = latestQuery.current;
    const on = parseQuery(current).requiredTags.includes(tag.trim().toLowerCase());
    const next = on ? removeRequiredTag(current, tag) : addRequiredTag(current, tag);
    latestQuery.current = next;
    setQuery(next);
    if (on) return;
    trackUsage({ name: "tag_filter_click" });
    setView("all");
  }

  function clearFilters() {
    latestQuery.current = "";
    setQuery("");
    setMatchMode("all");
    setKindFilter("all");
  }

  /** Excludes the menu's tag, or stops excluding it, and closes the menu with focus back on the tag. */
  function toggleExclusion(tag: string) {
    const current = latestQuery.current;
    const next = parseQuery(current).excludedTags.includes(tag) ? removeExcludedTag(current, tag) : addExcludedTag(current, tag);
    latestQuery.current = next;
    setQuery(next);
    if (tagMenu) pendingTagFocus.current = tagMenu.originKey;
    setTagMenu(null);
  }

  /** Lists the items with or without any tag of a group, or stops that (null), and closes the menu. */
  function filterByGroup(group: string, only: "with" | "without" | null) {
    const current = latestQuery.current;
    const next = only === "with" ? addRequiredTag(current, group) : only === "without" ? addExcludedTag(current, group) : removeExcludedTag(removeRequiredTag(current, group), group);
    latestQuery.current = next;
    setQuery(next);
    if (only !== null) setView("all");
    if (tagMenu) pendingTagFocus.current = tagMenu.originKey;
    setTagMenu(null);
  }

  /** Rewrites this library's saved searches that look for folder paths to name text, one at a time. */
  async function migratePathSearches(searches: SavedSearch[]) {
    for (const search of searches) {
      if (!await saveSearch(search.name, { ...search.filters, query: migratePathText(search.filters.query) }, search.id)) return;
    }
  }

  async function toggleCategoryPin(category: string): Promise<void> {
    const pin = !pinnedSet.has(category);
    // The group moves; focus returns to the same header or tag once the list has been redrawn.
    if (tagMenu) pendingTagFocus.current = tagMenu.originKey;
    setTagMenu(null);
    if (await setCategoryPinned(category, pin)) setPinStatus(pin ? `Pinned category ${category}. It is now at the top of the tag list.` : `Unpinned category ${category}.`);
  }

  /** Colors a tag or a group written `status:`; the menu stays away, so the new color is in sight. */
  function chooseTagColor(key: string, color: TagColor | null): void {
    if (tagMenu) pendingTagFocus.current = tagMenu.originKey;
    setTagMenu(null);
    if (library) void setTagColor(library.id, key, color).then(setTagColorError);
  }

  function chooseTagKey(tag: string, key: string | null): void {
    if (tagMenu) pendingTagFocus.current = tagMenu.originKey;
    setTagMenu(null);
    if (library) void setTagKey(library.id, tag, key).then(setTagColorError);
  }

  /** `group` is written `status:`. Turning it on changes no item; it counts from the next tag that is added. */
  function chooseSingleGroup(group: string, single: boolean): void {
    if (tagMenu) pendingTagFocus.current = tagMenu.originKey;
    setTagMenu(null);
    if (library) void setSingleGroup(library.id, group, single).then(setTagColorError);
  }

  function chooseGroupColumn(group: string, shown: boolean): void {
    if (tagMenu) pendingTagFocus.current = tagMenu.originKey;
    setTagMenu(null);
    if (library) void setGroupColumn(library.id, group, shown).then(setTagColorError);
  }

  function toggleGroup(group: string) {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  const tagDot = (color: TagColor | null) => color && <i className="tag-dot" data-tag-color={color} aria-hidden="true" />;

  function sidebarTagButton(tag: string, count: number, label: string, menuGroup: string) {
    // The query holds tags trimmed and lowercased, as toggleFilter writes them.
    const value = tag.trim().toLowerCase();
    const state = queryTags.required.has(value) ? "on" : queryTags.excluded.has(value) ? "excluded" : "off";
    const wholeGroup = isGroupQueryTag(value) && !availableTags.includes(value);
    // An excluded tag keeps the number of items it hides; what is listed has none of them.
    const shownCount = !counted || !countedTags || state === "excluded" ? count : wholeGroup ? counted.length : countedTags.get(tag) ?? 0;
    const itsKey = wholeGroup ? null : keyOfTag(tagKeys, tag);
    const none = counted !== null && state === "off" && shownCount === 0;
    const title = wholeGroup ? state === "on" ? `Only items with any ${menuGroup} tag are listed. Click to stop` : `Only items with no ${menuGroup} tag are listed. Click for those with one instead`
      : state === "on" ? `Stop filtering by ${tag}` : state === "excluded" ? `Excluded from the filter. Click to filter by ${tag} instead` : none ? `Filter by ${tag}. No item found now has it` : `Filter by ${tag}`;
    return <button className={`tag-nav${none ? " tag-nav-none" : ""}${state === "on" ? " tag-nav-on" : state === "excluded" ? " tag-nav-excluded" : ""}`} key={tag} type="button" disabled={busy} aria-pressed={state === "on"} onClick={() => toggleFilter(tag)} title={title} {...(wholeGroup ? {} : { "data-drop-tag": value })} {...tagMenuProps(`exact:${tag}`, wholeGroup ? null : tag, menuGroup)}><i className="tag-check" aria-hidden="true" /><span>{wholeGroup ? "any tag" : label}</span>{!wholeGroup && tagDot(colorOf(tagColors, tag))}{itsKey !== null && <kbd className="tag-nav-key" title={`Key ${itsKey} adds this tag`}>{itsKey}</kbd>}<em>{shownCount}</em></button>;
  }

  function addFilter(tag: string) {
    trackUsage({ name: "tag_filter_click" });
    // Decide from the latest query, not this render's copy: two clicks can land before the next render.
    setQuery((current) => addRequiredTag(current, tag));
    setView("all");
  }

  /** Requires a tag in place of the typed text it matches. */
  function searchTag(tag: string): void {
    trackUsage({ name: "tag_filter_click" });
    changeSearchText(typedTags.rest);
    const next = addRequiredTag(latestQuery.current, tag);
    latestQuery.current = next;
    setQuery(next);
    setView("all");
    searchInputRef.current?.focus();
  }

  /** The search box edits only the text for names and notes; the query's tag tokens stay as they are. */
  function changeSearchText(text: string): void {
    const next = withNameText(latestQuery.current, text);
    latestQuery.current = next;
    setQuery(next);
    if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    searchTimer.current = null;
    if (text.length === 0) return;
    // Counts typing only, and only text that is still there after 2 s; the event never carries the text.
    searchTimer.current = window.setTimeout(() => {
      searchTimer.current = null;
      if (queryNameText(latestQuery.current).trim().length > 0) trackUsage({ name: "search_used" });
    }, 2000);
  }

  const showPreviewUsed = useCallback((): void => {
    const key = previewKeyRef.current;
    if (key === null || previewReported.current === key || !inspectorOpenRef.current) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1024px)").matches) return;
    previewReported.current = key;
    trackUsage({ name: "asset_preview" });
  }, [trackUsage]);

  function openUsageDialog(mode: "first" | "review"): void {
    setUsageMessage(null);
    setUsageStatus("");
    setUsageDialog(mode);
  }

  function closeUsageDialog(): void {
    if (savingUsage) return;
    if (usageDialog === "first") setFirstAskDone(true);
    setUsageMessage(null);
    setUsageDialog(null);
  }

  async function chooseUsage(requested: "granted" | "declined"): Promise<void> {
    const mode = usageDialog;
    const before = usage;
    if (!mode || !before || savingUsage) return;
    setUsageMessage(null);
    const result = await setUsageConsent(requested);
    if (result.status === "saved") {
      setUsageStatus(usageSavedText(before, result.usage?.consent === "granted" ? "granted" : result.usage?.consent === "declined" ? "declined" : requested));
      if (mode === "first") setFirstAskDone(true);
      setUsageDialog(null);
      return;
    }
    const id = usageMessageId(mode, before, requested, result);
    if (id) setUsageMessage({ id, attempt: ++usageAttempt.current });
  }

  function beginResize(event: MouseEvent<HTMLSpanElement>, key: string) {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const originalWidth = columnWidths[key];
    const onMove = (moveEvent: globalThis.MouseEvent) => {
      setColumnWidths((current) => ({ ...current, [key]: Math.max(82, originalWidth + moveEvent.clientX - startX) }));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  async function confirmRemoveLibrary(): Promise<void> {
    const target = libraryRemoval;
    setLibraryRemoval(null);
    if (target) await removeLibrary(target.id);
  }

  async function runAction(asset: Asset, action: "open" | "reveal" | "copyFullPath" | "copyRelativePath"): Promise<void> {
    setContextTarget(null);
    if (action === "open") setRecentPlaces((recent) => withRecent(recent, asset.id));
    await performAction(asset, action);
  }

  async function copyItems(targets: Asset[]): Promise<void> {
    setContextTarget(null);
    setClipboardText(null);
    if (!await copyFiles(targets)) return;
    const one = targets.length === 1;
    setClipboardText(`Copied ${one ? targets[0]!.name : `${targets.length} items`}. Paste ${one ? "it" : "them"} in ${fileManager}.`);
  }

  async function beginReconnect(asset: Asset): Promise<void> {
    setContextTarget(null);
    if (busy || !library || asset.status !== "missing" || asset.metadataState !== "valid" || !asset.metadataId || !asset.metadataRevision) return;
    const libraryId = library.id;
    const request = ++reconnectRequest.current;
    const targets = await getReconnectTargets(asset);
    const current = latestAssets.current.find((row) => row.id === asset.id && row.metadataId === asset.metadataId && row.metadataRevision === asset.metadataRevision && row.status === "missing");
    // Anything but a list means there is nothing to choose from: the call failed, or the entry changed and the list was updated.
    if (!Array.isArray(targets) || request !== reconnectRequest.current || latestLibraryId.current !== libraryId || !current) return;
    setRecovery({ source: current, targets, libraryId });
  }

  async function confirmReconnect(source: Asset, target: Asset): Promise<boolean> {
    if (!recovery || recovery.libraryId !== library?.id || recovery.source.id !== source.id || !recovery.targets.some((item) => item.id === target.id && item.metadataRevision === target.metadataRevision)) return false;
    const outcome = await reconnectAsset(source, target);
    if (outcome !== false) setRecovery(null);
    return outcome === true;
  }

  function beginRemoveMissing(asset: Asset): void {
    if (contextTarget) {
      const row = [...(tableScrollRef.current?.querySelectorAll<HTMLElement>("[data-asset-id]") ?? [])].find((item) => item.dataset.assetId === asset.id);
      row?.focus({ preventScroll: true });
    }
    setContextTarget(null);
    if (busy || !library || asset.status !== "missing" || asset.metadataState !== "valid" || !asset.metadataId || !asset.metadataRevision) return;
    dismissError();
    setRemoval({ asset, libraryId: library.id });
  }

  async function confirmRemoveMissing(): Promise<boolean> {
    if (!removal || removal.libraryId !== library?.id) return false;
    const current = latestAssets.current.find((row) => row.id === removal.asset.id && row.metadataId === removal.asset.metadataId && row.metadataRevision === removal.asset.metadataRevision && row.status === "missing");
    if (!current) return false;
    const outcome = await removeMissingEntry(current);
    if (outcome !== false) setRemoval(null);
    return outcome === true;
  }

  async function copyRelativePath(asset: Asset): Promise<void> {
    await performAction(asset, "copyRelativePath");
  }

  function openContextMenu(event: MouseEvent<HTMLElement>, asset: Asset): void {
    event.preventDefault();
    if (!busy) openRowMenu(asset, event.clientX, event.clientY);
  }

  function openRowMenu(asset: Asset, x: number, y: number): void {
    setTagMenu(null);
    if (!selectedIds.includes(asset.id) || selectedIds.length < 2) {
      setSelectedIds([asset.id]);
      setAnchorId(asset.id);
    }
    setContextTarget({ asset, x, y });
  }

  /** Remembers where to go on once these items' tags are changed, for when they leave the list. */
  function rememberNext(targets: readonly Asset[]): void {
    const listed = new Set(filtered.map((asset) => asset.id));
    setAfterTagging(targets.every((asset) => listed.has(asset.id)) ? { ids: targets.map((asset) => asset.id), next: rowAfter(targets) } : null);
  }

  /** Opens one item's tags beside `anchor`. The focus goes to the row or card first, so closing gives it back there. */
  function openTags(asset: Asset, anchor: HTMLElement): void {
    if (busy || !isDesktop || !canEditTags(asset)) return;
    const { left, top, bottom } = anchor.getBoundingClientRect();
    if (!anchor.closest(".inspector")) focusRow(asset);
    dismissError();
    rememberNext([asset]);
    setTagPopover({ assetId: asset.id, place: { left, top, bottom } });
  }

  /** Edit tags in the row menu: one item in the small box where the menu was, several in the bulk dialog. */
  function beginTagEdit(targets: Asset[]): void {
    const menu = contextTarget;
    if (menu) focusRow(menu.asset);
    setContextTarget(null);
    if (busy || !isDesktop || !menu || targets.length === 0 || !targets.every(canEditTags)) return;
    dismissError();
    rememberNext(targets);
    if (targets.length > 1) setBulkTargets([...targets]);
    else setTagPopover({ assetId: targets[0]!.id, place: { left: menu.x, top: menu.y, bottom: menu.y } });
  }

  /** The same dialog for the files in the chosen folders. Folders don't pass their own tags on. */
  function beginInsideTagEdit(folders: Asset[]): void {
    const menu = contextTarget;
    if (menu) focusRow(menu.asset);
    setContextTarget(null);
    const targets = filesInside(assets, folders);
    if (busy || !isDesktop || targets.length === 0) return;
    dismissError();
    setBulkTargets(targets);
  }

  /** The shortcut: the focused row, or all selected ones when it is one of them or nothing has the focus. */
  function tagByKey(focused: Asset | null): void {
    if (busy || !isDesktop || !library) return;
    const targets = focused && !selectedIds.includes(focused.id) ? [focused] : selectedAssets;
    if (targets.length > 1) {
      dismissError();
      rememberNext(targets);
      setBulkTargets([...targets]);
      return;
    }
    const scroll = tableScrollRef.current;
    if (!targets[0] || !scroll) return;
    const row = [...scroll.querySelectorAll<HTMLElement>("[data-asset-id]")].find((item) => item.dataset.assetId === targets[0]!.id);
    if (!selectedIds.includes(targets[0].id)) { setSelectedIds([targets[0].id]); setAnchorId(targets[0].id); }
    openTags(targets[0], row ?? scroll);
  }

  const addTag = (asset: Asset, tag: string) => editTags(asset, [tag], replacedTags(singleGroups, [asset], [tag]), noteTags);

  /** Without a question, for items dropped on a sidebar tag and for pasted tags; the line below the list offers Undo. */
  async function addTagsTo(targets: Asset[], added: string[]): Promise<void> {
    if (busy || !isDesktop || !targets.every(canEditTags)) return;
    const tags = oneOfEach(singleGroups, added);
    const replaced = replacedTags(singleGroups, targets, tags);
    dismissError();
    rememberNext(targets);
    if (targets.length === 1) await editTags(targets[0]!, tags, replaced, noteTags);
    else await bulkEditTags(targets, tags, replaced, noteTags);
  }

  /** A number key adds its tag, or takes it off when all of these items have it. Answers whether the key has a tag. */
  function pressTagKey(key: string, targets: Asset[]): boolean {
    const tag = tagKeys[key];
    if (!tag) return false;
    if (busy || !isDesktop || targets.length === 0) return true;
    if (!targets.every(canEditTags)) setClipboardText(targets.length === 1 ? `The tags of ${targets[0]!.name} can't be changed now.` : "Some of these items can't be tagged now.");
    else if (!keyTakesOff(targets, tag)) void addTagsTo(targets, [tag]);
    else void takeTagOff(targets, tag);
    return true;
  }

  /** As `addTagsTo`, the other way. */
  async function takeTagOff(targets: Asset[], tag: string): Promise<void> {
    if (busy || !isDesktop || targets.length === 0) return;
    dismissError();
    rememberNext(targets);
    if (targets.length === 1) await editTags(targets[0]!, [], [tag], noteTags);
    else await bulkEditTags(targets, [], [tag], noteTags);
  }

  /** In the app only, so the clipboard keeps what it has. */
  function copyTags(asset: Asset): void {
    setContextTarget(null);
    if (asset.tags.length === 0) return;
    setCopiedTags([...asset.tags]);
    setClipboardText(`Copied ${plural(asset.tags.length, "tag")} of ${asset.name}. Paste ${asset.tags.length === 1 ? "it" : "them"} on other items with ${isMac ? "⇧⌘V" : "Ctrl+Shift+V"}.`);
  }

  /** Adds the copied tags. An item keeps its own, and one that has them all is left alone. */
  function pasteTags(targets: Asset[]): void {
    if (contextTarget) focusRow(contextTarget.asset);
    setContextTarget(null);
    if (copiedTags.length === 0 || targets.length === 0) return;
    if (!targets.every(canEditTags)) { setClipboardText("Some of these items can't get tags. Nothing was pasted."); return; }
    const lacking = targets.filter((asset) => !hasCopiedTags(asset));
    if (lacking.length === 0) { setClipboardText(`${targets.length === 1 ? `${targets[0]!.name} has` : "These items have"} the copied tags already.`); return; }
    void addTagsTo(lacking, copiedTags);
  }
  const hasCopiedTags = (asset: Asset) => copiedTags.every((tag) => asset.tags.includes(tag));

  /** `tag` can be a whole group, written `status:` as in a query. */
  function beginTagRemoval(tag: string): void {
    const originKey = tagMenu?.originKey ?? "";
    pendingTagFocus.current = originKey;
    setTagMenu(null);
    if (busy || !isDesktop || !library) return;
    dismissError();
    setTagRemoval({ tag, originKey });
  }

  async function removeTagsEverywhere(targets: Asset[], tags: string[]): Promise<boolean> {
    if (await bulkEditTags(targets, [], tags, noteTags) !== true) return false;
    // A filter on a tag that nothing has any more would leave the list empty.
    const next = [...tags, ...tagRemoval && isGroupQueryTag(tagRemoval.tag) ? [tagRemoval.tag] : []].reduce((text, tag) => removeExcludedTag(removeRequiredTag(text, tag), tag), latestQuery.current);
    latestQuery.current = next;
    setQuery(next);
    closeTagRemoval();
    return true;
  }

  function closeTagRemoval(): void {
    pendingTagFocus.current = tagRemoval?.originKey ?? "";
    setTagRemoval(null);
  }

  function focusRow(asset: Asset): void {
    const row = [...(tableScrollRef.current?.querySelectorAll<HTMLElement>("[data-asset-id]") ?? [])].find((item) => item.dataset.assetId === asset.id);
    // A folder's menu can also come from the tree, and then the list may not show it.
    const line = row ?? [...document.querySelectorAll<HTMLElement>("[data-tree-folder]")].find((item) => item.dataset.treeFolder === asset.relativePath);
    line?.focus({ preventScroll: true });
  }

  function beginCompare(targets: readonly Asset[]): void {
    if (contextTarget) focusRow(contextTarget.asset);
    setContextTarget(null);
    if (busy || !isDesktop || compareBlock(targets) !== null) return;
    setPreviewTargetId(null);
    setComparedIds(targets.map((asset) => asset.id));
  }

  function requestDelete(asset: Asset, includeSelection: boolean): void {
    setContextTarget(null);
    if (busy || asset.relativePath === ".") return;
    const pool = includeSelection && selectedIds.length >= 2 && selectedIds.includes(asset.id) ? selectedAssets : [asset];
    const eligible = pool.filter((row) => row.relativePath !== "." && row.status !== "missing" && row.metadataState !== "blocked" && row.metadataRevision);
    if (eligible.length !== pool.length || eligible.length === 0 || nestedBlock(eligible) !== null) return;
    openDelete(eligible);
  }

  /** The files the preview window goes through: those of the list it can show. */
  const previewRows = useMemo(() => previewTargetId === null ? [] : filtered.filter((asset) => previewKind(asset) !== null), [filtered, previewTargetId !== null]);
  const previewIndex = previewRows.findIndex((asset) => asset.id === previewTargetId);
  if (previewIndex >= 0) previewSpot.current = previewIndex;
  // A file that was just tagged may have left the list; going on starts from where it was.
  const previewPlace = previewTargetId === null ? undefined : { index: previewIndex < 0 ? Math.min(previewSpot.current, previewRows.length) : previewIndex, total: previewRows.length, gone: previewIndex < 0 };

  function stepPreview(by: -1 | 1): void {
    if (!previewPlace) return;
    const next = previewRows[previewPlace.gone && by === 1 ? previewPlace.index : previewPlace.index + by];
    if (!next) return;
    previewStepped.current = true;
    setPreviewTargetId(next.id);
    setSelectedIds([next.id]);
    setAnchorId(next.id);
  }

  function closePreview(): void {
    setPreviewTargetId(null);
    if (previewPlace?.gone) {
      const next = previewRows[previewPlace.index] ?? previewRows[previewPlace.index - 1];
      setSelectedIds(next ? [next.id] : []);
      setAnchorId(next?.id ?? null);
      setRevealId(next?.id ?? "");
    }
    else if (previewStepped.current && previewTarget) setRevealId(previewTarget.id);
    previewStepped.current = false;
  }

  function openDelete(targets: Asset[]): void {
    setDeleteTargets({ assets: targets, subtitles: subtitlesOf(targets, assets, subtitleStays) });
  }

  /** A folder found together with something inside it; native refuses to move or delete both at once. */
  function nestedBlock(targets: Asset[]): string | null {
    return holdsAnother(targets) ? "Select either a folder or its contents, not both" : null;
  }

  /** Why these rows can't be renamed, or null. */
  function renameBlock(targets: Asset[]): string | null {
    return relocationBlock(targets) ?? (parentFolders(targets).size > 1 ? "Only items of one folder can be renamed together" : null);
  }

  /** Opens the dialog also for items that can't be changed, because it names them. A selection of several has no open notes field. */
  function beginBulkNotes(targets: Asset[]): void {
    if (contextTarget) focusRow(contextTarget.asset);
    setContextTarget(null);
    if (busy || !isDesktop || targets.length < 2) return;
    dismissError();
    notesAdded.current = null;
    setNotesTargetIds(targets.map(({ id }) => id));
  }

  /** Saves the notes and closes the dialog, or says why not all of them were saved. */
  async function addNotes(changes: NotesChangeRequest[]): Promise<string | null> {
    const outcome = await changeNotes(changes, (before, after) => {
      const notice = notesNotice(before, after, notesAdded.current);
      if (!notice) return;
      const joins = notesAdded.current !== null;
      notesAdded.current = notice.undo;
      noteUndo(notice, joins);
    });
    if (outcome.status === "refused") return refusal(outcome.error).problem;
    // The dialog says it, so the error bar behind it doesn't have to.
    if (outcome.status === "stale-refreshed") { dismissError(); return "Some items changed outside the app, so nothing was saved. The list is updated; check the numbers above and try again."; }
    if (outcome.status !== "done") return outcome.status === "stale" ? null : "The notes can't be saved right now. Try again.";
    const { assets: saved, error: stopped } = outcome.result;
    if (!stopped) { setNotesTargetIds(null); return null; }
    dismissError();
    const reason = outcome.refreshed ? "The rest changed outside the app, and the list is updated." : refusal({ message: stopped.details ?? stopped.message, details: stopped.path, path: null }).problem;
    return `Added notes to ${saved.length} of ${plural(changes.length, "item")}. ${reason} Choose Add notes again for the rest.`;
  }

  /** Looks for tags in the names of these items. Ones that can't be changed are left out in the dialog. */
  function beginNameTags(targets: Asset[]): void {
    if (contextTarget) focusRow(contextTarget.asset);
    setContextTarget(null);
    if (busy || !isDesktop || !targets.some(canEditTags)) return;
    dismissError();
    nameTagged.current = { before: new Map(), after: new Map() };
    rememberNext(targets);
    setNameTagIds(targets.map(({ id }) => id));
  }

  /** The files in these folders can get the folders' names as tags. */
  function beginFolderTags(folders: Asset[]): void {
    if (contextTarget) focusRow(contextTarget.asset);
    setContextTarget(null);
    if (busy || !isDesktop || filesInside(assets, folders).length === 0) return;
    dismissError();
    nameTagged.current = { before: new Map(), after: new Map() };
    setFolderTagIds(folders.map(({ id }) => id));
  }

  /** Saves the tags and closes the dialog, or says why not all of them were saved. */
  async function addNameTags(changes: TagChangeRequest[]): Promise<string | null> {
    const outcome = await changeTags(withReplaced(singleGroups, changes), (before, after) => {
      const { before: first, after: latest } = nameTagged.current;
      for (const asset of before) if (!first.has(asset.id)) first.set(asset.id, asset);
      for (const asset of after) latest.set(asset.id, asset);
      noteTags([...first.values()], [...latest.values()]);
    });
    if (outcome.status === "refused") return refusal(outcome.error).problem;
    if (outcome.status === "stale-refreshed") { dismissError(); return "Some items changed outside the app, so nothing was saved. The list is updated; check it and try again."; }
    if (outcome.status !== "done") return outcome.status === "stale" ? null : "The tags can't be saved right now. Try again.";
    const { assets: saved, error: stopped } = outcome.result;
    if (!stopped) { setNameTagIds(null); setFolderTagIds(null); return null; }
    dismissError();
    const reason = outcome.refreshed ? "The rest changed outside the app, and the list is updated." : refusal({ message: stopped.details ?? stopped.message, details: stopped.path, path: null }).problem;
    return `Added tags to ${saved.length} of ${plural(changes.length, "item")}. ${reason} Choose Add tags again for the rest.`;
  }

  /** Why these rows can't be renamed or moved, or null when they can. */
  function relocationBlock(targets: Asset[]): string | null {
    if (targets.length === 0) return "Select an item first";
    if (targets.some((row) => row.relativePath === "." || row.status === "missing")) return "Missing items and the library folder can't be renamed or moved";
    if (targets.some((row) => row.metadataState === "blocked")) return "Fix the metadata problem first";
    const affected = (path: string) => targets.some((row) => path === row.relativePath || (row.kind === "folder" && isInsideFolder(path, row.relativePath)));
    const drafts = Object.entries(tagDrafts).filter(([, draft]) => draft.trim() !== "").map(([id]) => id);
    if (notesDraft) drafts.push(notesDraft.assetId);
    // A draft belongs to a row ID, which changes with the path.
    if (drafts.some((id) => affected(assetsById.get(id)?.relativePath ?? ""))) return "Save or clear the typed tag or notes first";
    return nestedBlock(targets);
  }

  /** Why a subtitle file can't go along with its video, or null. */
  function subtitleStays(row: Asset): string | null {
    if (row.metadataState === "blocked") return "it has a metadata problem";
    return relocationBlock([row]) !== null ? "it has a typed tag or notes that aren't saved" : null;
  }

  function beginRelocation(kind: "rename" | "move", targets: Asset[], folder?: Asset, together = false): void {
    if (contextTarget) focusRow(contextTarget.asset);
    setContextTarget(null);
    if (busy || !isDesktop || !library || (kind === "rename" ? renameBlock(targets) : relocationBlock(targets)) !== null) return;
    dismissError();
    // An open preview could hold the file while its name changes.
    setPreviewTargetId(null);
    if (kind === "rename" && targets.length > 1) {
      // Numbers follow the list, not the order of the clicks.
      const place = new Map(filtered.map((asset, index) => [asset.id, index]));
      const inOrder = [...targets].sort((one, two) => (place.get(one.id) ?? Infinity) - (place.get(two.id) ?? Infinity) || 0);
      setRelocation({ kind, targets: inOrder, subtitles: batchSubtitles(inOrder, assets, subtitleStays), folder });
      return;
    }
    setRelocation({ kind, targets, subtitles: subtitlesOf(targets, assets, subtitleStays), folder, together });
  }

  /** A drag takes the whole selection when it starts on a part of it, and otherwise selects the row it starts on. */
  function beginDrag(asset: Asset): { targets: Asset[]; problem: string | null; canLeave: boolean; canTag: boolean } {
    setContextTarget(null);
    const targets = selectedIds.includes(asset.id) ? selectedAssets : [asset];
    if (!selectedIds.includes(asset.id)) {
      setSelectedIds([asset.id]);
      setAnchorId(asset.id);
    }
    return { targets, problem: relocationBlock(targets), canLeave: systemDrags() && targets.every((row) => row.relativePath !== "." && row.status !== "missing"), canTag: targets.every(canEditTags) };
  }

  function beginNewFolder(): void {
    const parent = foldersByPath.get(currentFolder || ".");
    if (busy || !isDesktop || !library || !parent) return;
    dismissError();
    setNewFolderIn(parent);
  }

  /** The folder open at the click is the target, whatever is on screen when the system's window closes. */
  async function chooseToAdd(kind: ChosenKind): Promise<void> {
    const folder = foldersByPath.get(currentFolder || ".");
    if (busy || !isDesktop || !library || !folder) return;
    dismissError();
    const dropId = await chooseFiles(kind);
    setFocusAddButton(true);
    if (dropId !== null) setDropped({ dropId, folder });
  }

  async function pasteToAdd(fromMenu: boolean): Promise<void> {
    const folder = foldersByPath.get(currentFolder || ".");
    if (busy || !isDesktop || !library || !folder) return;
    dismissError();
    setClipboardText(null);
    const pasted = await pasteFiles();
    if (fromMenu) setFocusAddButton(true);
    if (pasted === "none") setClipboardText(`No files to paste. Copy some in ${fileManager} first.`);
    else if (pasted !== "failed") setDropped({ dropId: pasted.dropId, folder });
  }

  /** The result goes beside the ZIP files, wherever the list shows them. `inside` is the one item to take out of the only ZIP. */
  async function beginUnpack(zips: Asset[], inside?: string): Promise<void> {
    if (contextTarget) focusRow(contextTarget.asset);
    setContextTarget(null);
    const folder = foldersByPath.get(zips[0] ? [...parentFolders(zips)][0] || "." : ".");
    if (busy || !isDesktop || !library || !folder || !zips.every(isZip) || unpackBlock(zips) !== null) return;
    dismissError();
    const dropId = await waitForUnpacking(zips, ...(inside === undefined ? [] : [inside]));
    if (dropId !== null) setDropped({ dropId, folder, zips, part: inside !== undefined });
  }
  const unpackPart = (zip: Asset) => !isDesktop || unpackBlock([zip]) !== null ? undefined : (inside: string) => { if (previewTarget) closePreview(); void beginUnpack([zip], inside); };

  async function makeFolder(parent: Asset, name: string): Promise<NewFolderOutcome> {
    const outcome = await createFolder(parent, name);
    if (outcome.status !== "done") return outcome;
    // The new row may not be drawn yet, so the filters are judged on what it will hold.
    const made: Asset = { ...parent, id: outcome.folderId, name, tags: [], status: "untagged", metadataState: "none" };
    if (!matchesAsset(made, parseQuery(query), view, matchMode, kindFilter)) applyFilters(CLEARED_FILTERS);
    setSelectedIds([made.id]);
    setAnchorId(made.id);
    setRevealId(made.id);
    return outcome;
  }

  async function addToFolder({ folder, dropId, zips, part }: { folder: Asset; dropId: string; zips?: Asset[]; part?: boolean }, unpack: boolean, onProgress: (progress: LibraryMoveProgress) => void, copy: boolean, tags: string[], trashZips: boolean): Promise<AddDroppedOutcome> {
    const outcome = await addDropped(folder, dropId, unpack, onProgress, zips && copy ? zips : [], tags, singleGroups);
    if (outcome.status !== "done" || !library) return outcome;
    const { result: { added }, assets: rows } = outcome;
    // One that added nothing leaves the notice of the action before it.
    const notice = addedNotice(added, rows, folder.relativePath === "." ? library.name : folder.relativePath);
    const sources = new Set(added.map((item) => item.source));
    const unpacked = zips?.filter((zip) => sources.has(zip.id)) ?? [];
    const unpackedText = `Unpacked ${part && added[0] ? added[0].name : unpacked.length === 1 ? unpacked[0]!.name : plural(unpacked.length, "ZIP file")}`;
    let gone: Asset[] = [];
    let undoId: string | null = null;
    // Only ZIP files whose contents are in the library, with everything that was to be taken over from them.
    if (trashZips && rows && !outcome.notSaved) {
      const going = rows.filter((row) => unpacked.some((zip) => zip.id === row.id));
      if (going.length > 0) await deleteAssets(going, (moved, id) => { gone = moved; undoId = id; });
    }
    if (notice) noteUndo(unpacked.length === 0 ? notice : gone.length === unpacked.length ? unpackedNotice(unpackedText, gone, undoId, notice.undo) : { ...notice, text: unpackedText });
    if (added.length > 0) {
      setFocusAddButton(false);
      showAdded(folder.relativePath === "." ? "" : folder.relativePath, added.map((item) => item.id), rows);
    }
    return trashZips && outcome.notSaved ? { ...outcome, notSaved: `${outcome.notSaved} Nothing was moved to Trash / Recycle Bin.` } : outcome;
  }

  /** Selects new items in `folder`, and opens it or clears the filters where they would not be on screen. */
  function showAdded(folder: string, ids: string[], rows: Asset[] | null): void {
    const isNew = new Set(ids);
    const parsed = parseQuery(query);
    const found = rows?.filter((row) => isNew.has(row.id)) ?? [];
    const pass = found.length === ids.length && found.every((row) => matchesAsset(row, parsed, view, matchMode, kindFilter, insideOf.get(row.id)));
    if (folder !== currentFolder && !(pass && isListed(`${folder}/x`, currentFolder))) { navigateFolder(folder); applyFilters(CLEARED_FILTERS); }
    else if (!pass) applyFilters(CLEARED_FILTERS);
    setSelectedIds(ids);
    setAnchorId(ids[0]!);
    setRevealId(ids[0]!);
  }

  /** The rows on screen just got new paths: the current folder, its filters and the selection go along. */
  function followRelocation(moves: { from: string; to: string }[]): void {
    const followId = (id: string) => { const row = assetsById.get(id); return row ? `path:${followMoves(row.relativePath, moves)}` : id; };
    const folder = followMoves(currentFolder, moves);
    setCurrentFolder(folder);
    if (library && folder !== currentFolder) rememberFolder(library.id, folder);
    if (library) void followFavorites(library.id, moves).then(setFavoriteError);
    if (library) void followFolderPictures(library.id, moves).then((failed) => { if (failed) setFavoriteError(failed); });
    if (library) void followCardViews(library.id, moves).then((failed) => { if (failed) setFavoriteError(failed); });
    setFolderHistory((history) => followHistory(history, (path) => followMoves(path, moves)));
    folderFilters.current = new Map([...folderFilters.current].map(([path, filters]) => [followMoves(path, moves), filters]));
    setSelectedIds((ids) => ids.map(followId));
    setAnchorId((id) => id === null ? null : followId(id));
    setRecentPlaces((recent) => recent.map(followId));
  }

  /** The row that takes the focus once `leaving` have left the list; empty for the list itself. */
  function rowAfter(leaving: readonly Asset[]): string {
    const gone = new Set(leaving.map((asset) => asset.id));
    const last = filtered.reduce((found, asset, index) => gone.has(asset.id) ? index : found, -1);
    const next = filtered.slice(last + 1).find((asset) => !gone.has(asset.id)) ?? filtered.slice(0, Math.max(0, last)).reverse().find((asset) => !gone.has(asset.id));
    return next?.id ?? "";
  }

  /** Why these items can't be sorted into folders, or null. */
  function sortBlock(targets: Asset[]): string | null {
    return relocationBlock(targets) ?? (parentFolders(targets).size > 1 ? "Only items of one folder can be sorted together" : groupsToSortBy(targets).length === 0 ? "None of them has a tag of a group, such as category:toys" : null);
  }

  function beginSort(targets: Asset[]): void {
    if (contextTarget) focusRow(contextTarget.asset);
    setContextTarget(null);
    if (busy || !isDesktop || !library || sortBlock(targets) !== null) return;
    dismissError();
    setPreviewTargetId(null);
    setSortTargets(targets);
  }

  /** One folder after the other, with the ordinary New folder and Move. What is done when something fails stays, and Undo takes it back. */
  async function sortIntoFolders(steps: SortStep[], onStep: (done: number) => void, stopped: () => boolean): Promise<SortOutcome> {
    const parent = assetsById.get(`path:${parentFolder(steps[0]!.items[0]!.relativePath) || "."}`);
    const next = rowAfter(steps.flatMap((step) => [...step.items, ...step.subtitles]));
    const folderIds = new Map<string, string>();
    const made: string[] = [];
    let result = NOTHING_MOVED;
    let failed = false;
    for (const [index, step] of steps.entries()) {
      if (failed || stopped()) { result = joinResults(result, notRun(step, null)); continue; }
      const fail = (outcome: { status: string; error?: AppError }) => {
        failed = true;
        result = joinResults(result, notRun(step, outcome.error ?? { message: outcome.status === "stale-refreshed" ? "The folder changed outside the app. The list is updated; try again." : "The items can't be moved right now. Try again.", path: null, details: null }));
      };
      const key = step.name.normalize("NFC").toLowerCase();
      let folderId = step.folder?.id ?? folderIds.get(key);
      if (folderId === undefined) {
        if (!parent) { fail({ status: "unavailable" }); continue; }
        const created = await createFolder(parent, step.name);
        if (created.status !== "done") { fail(created); continue; }
        folderId = created.folderId;
        folderIds.set(key, folderId);
        made.push(step.name);
      }
      const outcome = await moveAssets([...step.items, ...step.subtitles], folderId, followRelocation);
      if (outcome.status !== "done") { fail(outcome); continue; }
      result = joinResults(result, outcome.result);
      failed = outcome.result.error !== null;
      onStep(index + 1);
    }
    const done = { result, made, stopped: !failed && result.notMoved.length > 0 && stopped() };
    if (library && result.moved.length + result.leftElsewhere.length > 0) {
      const notice = sortNotice(steps, done, library.name);
      if (notice) noteUndo(notice);
      else setUndoNotice(null);
      setSelectedIds([]);
      setAnchorId(null);
      setRevealId(next);
    }
    return done;
  }

  /** Says what a rename or move did. One that changed nothing leaves the notice of the one before it. */
  function noteMove(kind: "rename" | "move", targets: Asset[], subtitles: Asset[], result: AssetMoveResult): void {
    if (library && result.moved.length + result.leftElsewhere.length > 0) {
      const notice = noticeOf(kind, targets, subtitles, result, library.name);
      if (notice) noteUndo(notice);
      else setUndoNotice(null);
    }
  }

  async function renameSelected(renames: RenameRequest[]): Promise<AssetMoveOutcome> {
    const outcome = await renameAssets(renames, followRelocation);
    if (outcome.status !== "done") return outcome;
    noteMove("rename", renames.map(({ asset }) => asset), renames.flatMap(({ subtitles }) => subtitles), outcome.result);
    if (outcome.result.moved[0]) setRevealId(outcome.result.moved[0].newId);
    return outcome;
  }

  /** Says what a tag edit did. One that changed nothing leaves the line as it is. */
  function noteTags(before: Asset[], after: Asset[]): void {
    const done = tagNotice(before, after);
    if (!done) return;
    noteUndo(done);
    setRecentTags((tags) => withRecentTags(tags, [...new Set(done.undo.items.flatMap((item) => item.added))]));
  }

  /** Says what a notes edit did. One that changed nothing leaves the line as it is. */
  function noteNotes(before: Asset, after: Asset): void {
    noteUndo(notesNotice([before], [after]));
  }

  /** Says what a tag rename did. One that finishes an unfinished rename adds to its undo. */
  function noteTagRename(change: RenameChange): void {
    const key = renameNoticeKey(change.mapping);
    const finishes = renameNotices.some((unfinished) => unfinished.key === key);
    noteUndo((notice) => renameTagNotice(change, finishes, notice?.undo), finishes);
    if (library) void Promise.all([followTagRename(library.id, change.mapping), followGroupRename(library.id, change.mapping), followKeyRename(library.id, change.mapping), followColumnRename(library.id, change.mapping)]).then((errors) => setTagColorError(errors.find((error) => error !== null) ?? null));
  }

  /** Says what a Delete moved, also one that stopped halfway. */
  function noteDelete(moved: Asset[], subtitles: Asset[], undoId: string | null, added: TagUndo | null = null): void {
    noteUndo(deleteNotice(moved, subtitles, undoId, added), added !== null);
  }

  /** Remembers the tags staying copies got. If the Delete then moves something, its own line takes them over. */
  function noteAdded(before: Asset[], after: Asset[]): void {
    const notice = tagNotice(before, after);
    if (!notice) return;
    const joins = addedBefore.current !== null;
    addedBefore.current = joinAdded(addedBefore.current, notice.undo);
    noteUndo(notice, joins);
  }

  /** Why Undo is off right now; what only shows on the disk or in the rows is said once it is tried. */
  function undoBlock(): string | null {
    if (!undoNotice?.undo) return null;
    if (busy) return "Wait until the current action is done";
    // Both would change the same text.
    if (undoNotice.undo.kind === "notes") return undoNotice.undo.items.some(({ id }) => id === notesDraft?.assetId) ? "Save or cancel the typed notes first" : null;
    // An entry the import added goes away, and its notes field with it.
    if (undoNotice.undo.kind === "import") return undoNotice.undo.items.some((item) => notesDraft?.assetId === `path:${item.path}`) ? "Save or cancel the typed notes first" : null;
    if (undoNotice.undo.kind !== "rename" && undoNotice.undo.kind !== "move") return null;
    const plan = planUndo(undoNotice.undo, assetsById);
    return "problem" in plan ? null : relocationBlock(plan.targets);
  }

  const refusal = (error: AppError): { problem: string } => ({ problem: [error.message, error.details].filter(Boolean).join(": ").replace(/[^.!?]$/, "$&.") });

  async function undoLatest(): Promise<void> {
    const undo = undoNotice?.undo;
    if (!undo || !isDesktop || undoBlock() !== null) return;
    await (undo.kind === "tags" ? undoTags(undo) : undo.kind === "notes" ? undoNotes(undo) : undo.kind === "tag-rename" ? undoRename(undo) : undo.kind === "delete" ? bringBack(undo) : undo.kind === "import" ? undoImport(undo) : undo.kind === "library-move" ? undoMoveAway(undo) : undo.kind === "added" ? undoAdded(undo) : undoMove(undo));
  }

  /** Puts items added from outside in the Trash. What goes wrong is said where every Delete says it. */
  async function undoAdded(undo: AddUndo): Promise<void> {
    const plan = planAddUndo(undo, assets);
    if ("problem" in plan) { setUndoFailure(plan); return; }
    dismissError();
    setPreviewTargetId(null);
    const { targets } = plan;
    const next = rowAfter(targets);
    let moved: Asset[] = [];
    await deleteAssets(targets, (gone) => { moved = gone; });
    if (moved.length === 0) return;
    const rest = remainingAddUndo(undo, moved);
    if (rest) setUndoNotice((notice) => notice && { ...notice, undo: rest });
    else undone(undo.doneText);
    const gone = new Set(moved.map((asset) => asset.id));
    setSelectedIds((ids) => ids.filter((id) => !gone.has(id)));
    setAnchorId((id) => id !== null && gone.has(id) ? null : id);
    setRevealId(next);
  }

  async function bringBack(undo: DeleteUndo): Promise<void> {
    dismissError();
    const outcome = await (undo.added ? undoDelete(undo.undoId, undo.added, () => latestAssets.current) : undoDelete(undo.undoId));
    if (outcome.status === "refused") setUndoFailure(refusal(outcome.error));
    if (outcome.status !== "done") return;
    const { result } = outcome;
    const { tags } = outcome;
    const rest = remainingDeleteUndo(undo, result);
    // The deleted copies are back without their tags, so the staying ones keep what they got.
    const kept = !rest && !tags ? undo.added?.items.map(({ id }) => ({ id, relativePath: id.slice("path:".length), reason: "The tags stay, because not every item got its own back." })) ?? [] : [];
    const tagsLeft = [...tags?.leftOut ?? [], ...kept];
    const doneText = tagsLeft.length > 0 ? broughtBack(undo) : undo.doneText;
    if (rest) setUndoNotice((notice) => notice && { ...notice, undo: rest });
    else if (tags?.left) setUndoNotice(addedLeftNotice(undo, tags.left));
    else if (undo.then) setUndoNotice({ text: doneText, undo: undo.then });
    else undone(doneText);
    if (result.error || rest || result.withoutTags.length > 0 || tagsLeft.length > 0) setUndoFailure({ kind: "delete", targets: undo.items, result, tagsLeft });
    const back = new Set(result.restored);
    selectReturned(undo.items.filter((item) => back.has(item.id) && isListed(item.relativePath, currentFolder)).map((item) => item.id));
  }

  /** Whether the list can show what is at `path` while `folder` is open; the filters may still leave it out. */
  function isListed(path: string, folder: string): boolean {
    return parentFolder(path) === folder || (showsBelow && isInsideFolder(path, folder));
  }

  /** After an undo the button is gone and the rows may be elsewhere: selects those on screen, or else focuses the list. */
  function selectReturned(visible: string[]): void {
    if (visible.length > 0) { setSelectedIds(visible); setAnchorId(visible[0]!); }
    setRevealId(visible[0] ?? "");
  }

  async function undoTags(undo: TagUndo): Promise<void> {
    const plan = planTagUndo(undo, assetsById);
    if ("problem" in plan) { setUndoFailure(plan); return; }
    dismissError();
    const { changes } = plan;
    if (changes.length > 0) {
      const outcome = await changeTags(changes);
      if (outcome.status === "refused") setUndoFailure(refusal(outcome.error));
      if (outcome.status !== "done") return;
      if (outcome.result.error) {
        const rest = remainingTagUndo(undo, changes, outcome.result);
        setUndoNotice((notice) => rest && notice ? { ...notice, undo: rest } : null);
        setUndoFailure({ kind: "tags", targets: changes.map(({ asset }) => asset), result: outcome.result });
        return;
      }
    }
    undone(undo.doneText);
  }

  /** Takes the tag colors and favorite folders of an import back, once everything else is. */
  async function undoLooks(undo: ImportUndo): Promise<LooksDone> {
    if (!undo.looks || !library) return NO_LOOKS_DONE;
    const done = await saveLooks(library.id, undo.looks, true);
    if (done.error !== null) setUndoFailure(refusal({ message: done.error, details: null, path: null }));
    return done;
  }

  async function undoImport(undo: ImportUndo): Promise<void> {
    dismissError();
    if (undo.undoId === null) {
      const looks = await undoLooks(undo);
      if (!looks.left) undone(importUndoneText({ undone: [], settings: { searches: 0, categories: 0, left: false } }, false, looks) ?? "Nothing to undo: changed since the import");
      return;
    }
    const outcome = await undoBackupImport(undo.undoId);
    if (outcome.status === "refused") setUndoFailure(refusal(outcome.error));
    if (outcome.status !== "done") return;
    const { result } = outcome;
    const rest = remainingImportUndo(undo, result);
    const looks = rest ? NO_LOOKS_DONE : await undoLooks(undo);
    const doneText = importUndoneText(result, undo.restored, looks);
    // With everything changed since, nothing was undone, and the offer stays.
    if (rest) setUndoNotice((notice) => notice && { ...notice, undo: rest });
    else if (looks.left) setUndoNotice((notice) => notice && { ...notice, undo: { ...undo, undoId: null, items: [], searches: 0, categories: 0 } });
    else if (doneText !== null) undone(doneText);
    if (result.error || result.leftAlone.length > 0 || result.keptSearches.length > 0) setUndoFailure({ kind: "import", undo, result, leftOut: importLeftOut(result, undo.restored) });
  }

  async function undoNotes(undo: NotesUndo): Promise<void> {
    const plan = planNotesUndo(undo, assetsById);
    if ("problem" in plan) { setUndoFailure(plan); return; }
    dismissError();
    const { changes } = plan;
    if (changes.length === 1) {
      const outcome = await restoreNotes(changes[0]!.asset, changes[0]!.notes);
      if (outcome.status === "refused") setUndoFailure(refusal(outcome.error));
      if (outcome.status !== "done") return;
    } else if (changes.length > 1) {
      const outcome = await changeNotes(changes);
      if (outcome.status === "refused") setUndoFailure(refusal(outcome.error));
      if (outcome.status !== "done") return;
      if (outcome.result.error) {
        const rest = remainingNotesUndo(undo, changes, outcome.result);
        setUndoNotice((notice) => rest && notice ? { ...notice, undo: rest } : null);
        setUndoFailure({ kind: "notes", targets: changes.map(({ asset }) => asset), result: outcome.result });
        return;
      }
    }
    undone(undo.doneText);
  }

  async function undoRename(undo: RenameUndo): Promise<void> {
    const plan = planRenameUndo(undo, assetsById);
    if ("problem" in plan) { setUndoFailure(plan); return; }
    dismissError();
    const { changes, leftOut } = plan;
    const doable = withoutLeftOut(undo, leftOut);
    const outcome = await undoTagRename(doable, changes, { read: () => latestQuery.current, write: setQuery });
    if (outcome.status === "refused") setUndoFailure(refusal(outcome.error));
    if (outcome.status !== "done") return;
    const { tags, keptSearches, error, rest } = outcome;
    if (rest) setUndoNotice((notice) => notice && { ...notice, undo: rest });
    else undone(`Undone: ${doable.what}`);
    if (error || leftOut.length > 0 || keptSearches.length > 0) setUndoFailure({ kind: "tag-rename", targets: changes.map(({ asset }) => asset), tags, leftOut, keptSearches, error });
    // Nothing is half renamed any more, so there is nothing left to finish.
    const key = renameNoticeKey(undo.mapping);
    if (!rest) setRenameNotices((current) => current.filter((unfinished) => unfinished.key !== key));
    // Keys and columns went on with the new name. They go back unless that name is still in use by itself.
    const { mode, source, destination } = undo.mapping;
    const isNew = (tag: string) => mode === "exact" ? tag.trim().toLowerCase() === destination : tag.trim().toLowerCase().startsWith(`${destination}:`);
    const taken = new Map(changes.map(({ asset, removeTags }) => [asset.id, new Set(removeTags)]));
    if (rest || !library || assets.some((asset) => asset.tags.some((tag) => isNew(tag) && !taken.get(asset.id)?.has(tag)))) return;
    const back = { mode, source: destination, destination: source };
    void Promise.all([followKeyRename(library.id, back), followColumnRename(library.id, back)]).then((errors) => setTagColorError(errors.find((problem) => problem !== null) ?? null));
  }

  async function undoMoveAway(undo: LibraryMoveUndo): Promise<void> {
    dismissError();
    setPreviewTargetId(null);
    setMovingBack({ percent: 0, finishing: false, stopping: false });
    const outcome = await undoLibraryMove(undo.undoId, (progress) => setMovingBack((current) => current && { ...current, percent: movePercent(progress), finishing: progress.finishing }));
    setMovingBack(null);
    if (outcome.status === "refused") setUndoFailure(refusal(outcome.error));
    if (outcome.status !== "done") return;
    const { result } = outcome;
    const rest = remainingLibraryUndo(undo, result);
    if (isLibraryMoveComplete(result)) undone(undo.doneText);
    else {
      setUndoNotice((notice) => rest && notice ? { ...notice, undo: rest } : null);
      setUndoFailure({ kind: "library-move", items: undo.items, result });
    }
    if (result.moved.length > 0) selectReturned(result.moved.filter(({ to }) => isListed(to, currentFolder)).map(({ to }) => `path:${to}`));
  }

  async function undoMove(undo: MoveUndo): Promise<void> {
    const plan = planUndo(undo, assetsById);
    if ("problem" in plan) { setUndoFailure(plan); return; }
    dismissError();
    setPreviewTargetId(null);
    const { targets } = plan;
    const outcome = plan.kind === "move" ? await moveAssets(targets, plan.folder.id, followRelocation) : await renameAssets(plan.renames, followRelocation);
    if (outcome.status === "refused") setUndoFailure(refusal(outcome.error));
    if (outcome.status !== "done") return;
    const { result } = outcome;
    if (isComplete(result)) undone(undo.doneText);
    else {
      const rest = remainingUndo(undo, result);
      setUndoNotice((notice) => rest && notice ? { ...notice, undo: rest } : null);
      setUndoFailure({ kind: undo.kind, targets, result });
    }
    if (result.moved.length === 0) return;
    const here = followMoves(currentFolder, result.moved);
    selectReturned(result.moved.filter((moved) => isListed(moved.to, here)).map((moved) => moved.newId));
  }

  function openTagMenu(origin: HTMLElement, originKey: string, tag: string | null, group: string, x: number, y: number): void {
    // The dialog is keyed by library, so a second request would reuse it with a draft and review for another rename.
    if (busy || tagRenameRequest !== null || !library) return;
    const exactSource = tag === null ? null : renameSource("exact", tag);
    const prefixSource = tag === null || tag.includes(":") ? renameSource("prefix", group) : null;
    const filterTag = tag !== null && isQueryTag(tag) ? tag.trim().toLowerCase() : null;
    const groupFilter = tag === null && prefixSource !== null && isQueryTag(group) ? `${group}:` : null;
    if (exactSource === null && prefixSource === null && filterTag === null) return;
    setContextTarget(null);
    setTagMenu({ origin, originKey, exactSource, prefixSource, filterTag, groupFilter, x, y });
  }

  function tagMenuProps(originKey: string, tag: string | null, group: string) {
    return {
      "data-tag-key": originKey,
      onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        const keyboard = keyboardTagMenu.current;
        if (keyboard && keyboard.origin === event.currentTarget && performance.now() - keyboard.at < 1000) return;
        keyboardTagMenu.current = null;
        openTagMenu(event.currentTarget, originKey, tag, group, event.clientX, event.clientY);
      },
      // A real pointer press means any later contextmenu event is not the keyboard duplicate.
      onMouseDown: () => { keyboardTagMenu.current = null; },
      onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => {
        const menuKey = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey);
        if (!menuKey) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        keyboardTagMenu.current = { origin: event.currentTarget, at: performance.now() };
        openTagMenu(event.currentTarget, originKey, tag, group, rect.left, rect.bottom);
      },
    };
  }

  function beginTagRename(mode: RenameMode, source: string): void {
    if (!tagMenu) return;
    const { origin, originKey } = tagMenu;
    // Focus the origin while the portal menu is still mounted, so the dialog mounted next captures a live element.
    if (origin.isConnected && !(origin instanceof HTMLButtonElement && origin.disabled)) origin.focus({ preventScroll: true });
    else pendingTagFocus.current = originKey;
    setTagMenu(null);
    if (busy || tagRenameRequest !== null || !library) return;
    // Start clean: the dialog shows any error raised while it is open, and closing it dismisses that error.
    dismissError();
    setTagRenameRequest({ libraryId: library.id, mode, source, originKey, origin });
  }

  /** Opens the rename that makes one tag of two similar ones. It shows what changes before anything is written. */
  function mergeSimilar({ mode }: SimilarPair, source: string, destination: string): void {
    if (busy || tagRenameRequest !== null || !library || !similarButtonRef.current) return;
    setSimilarOpen(false);
    dismissError();
    setTagRenameRequest({ libraryId: library.id, mode, source, originKey: "similar-tags", origin: similarButtonRef.current, destination });
  }

  /** Restores only these items from a backup. */
  function beginRestore(targets: Asset[]): void {
    setContextTarget(null);
    if (busy || !isDesktop || !library || targets.length === 0) return;
    dismissError();
    setRestoreTargets(targets);
    setBackupImportOpen(true);
  }

  async function importBackup(previewId: string, change: LooksChange): Promise<BackupImportOutcome> {
    const outcome = await applyBackupImport(previewId);
    if (outcome.status !== "applied" || !library) return outcome.status === "applied" ? { ...outcome, looks: NO_LOOKS_DONE } : outcome;
    // They come last, so importing the same file again continues with what is left.
    const waits = outcome.result.error !== null;
    const looks = waits || !hasLooks(change) ? { ...NO_LOOKS_DONE, left: hasLooks(change) } : await saveLooks(library.id, change);
    const saved: LooksChange = { colors: looks.colors > 0 ? change.colors : [], folders: looks.folders > 0 ? change.folders : [], groups: looks.groups > 0 ? change.groups : [] };
    noteUndo(importNotice(outcome.result, restoreTargets !== null, saved));
    return { ...outcome, looks };
  }

  function closeBackupImport(): void {
    pendingImportFocus.current = restoreTargets?.[0]?.id ?? "";
    dismissError();
    setBackupImportOpen(false);
    setRestoreTargets(null);
  }

  function closeTagRename(): void {
    if (!tagRenameRequest) return;
    // Focus falls back to the TAGS header when the renamed source no longer exists.
    if (tagRenameRequest.destination === undefined) pendingTagFocus.current = tagRenameRequest.originKey;
    else setSimilarOpen(true);
    dismissError();
    setTagRenameRequest(null);
  }

  const recordRenameOutcome = useCallback((report: RenameOutcomeReport): void => {
    // A result for a library that is no longer active belongs to nothing on screen.
    if (report.result.libraryId !== latestLibraryId.current) return;
    const key = renameNoticeKey(report.result.mapping);
    setRenameNotices((current) => {
      const others = current.filter((notice) => notice.key !== key);
      return report.result.outcome === "complete" ? others : [...others, { key, libraryId: report.result.libraryId, report }];
    });
  }, []);

  function resumeRename(notice: RenameNotice, trigger: HTMLElement): void {
    if (busy || !library || notice.libraryId !== library.id) return;
    dismissError();
    setTagRenameRequest({
      libraryId: library.id, mode: notice.report.mode, source: notice.report.result.mapping.source,
      originKey: `rename-notice:${notice.key}`, origin: trigger, resume: notice.report,
    });
  }

  function resolveRename(request: TagRenameRequest): void {
    if (request.resume) {
      const key = renameNoticeKey(request.resume.result.mapping);
      setRenameNotices((current) => current.filter((notice) => notice.key !== key));
    }
    closeTagRename();
  }

  function handleTagMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Tab" && tagMenu) { pendingTagFocus.current = tagMenu.originKey; setTagMenu(null); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const focused = document.activeElement as HTMLButtonElement;
      const choices = (item: Element) => item.closest(".tag-colors, .tag-keys");
      // All colors together are one stop, and so are all keys.
      const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")].filter((item) => item === focused || !choices(item) || (choices(item) !== choices(focused) && item.tabIndex === 0));
      const index = items.indexOf(focused);
      items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    }
  }

  function handleContextMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      // The arrow keys go on from the row the menu belonged to.
      if (contextTarget) focusRow(contextTarget.asset);
      setContextTarget(null);
      return;
    }
    if (event.key === "Tab") { setContextTarget(null); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")].filter((item) => !item.closest(`.${OPEN_WITH_LIST}`));
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    }
  }

  /** Keys for the list and its folders. True when the key meant something here. */
  function handleListShortcut(event: globalThis.KeyboardEvent, target: Element | null, nothingFocused: boolean, command: boolean): boolean {
    const plainAlt = event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey;
    if (command && event.key === "ArrowUp" || plainAlt && event.key === "ArrowUp") { navigateUp(true); return true; }
    if (command && event.key === "[" || plainAlt && event.key === "ArrowLeft") { navigateHistory("back", true); return true; }
    if (command && event.key === "]" || plainAlt && event.key === "ArrowRight") { navigateHistory("forward", true); return true; }
    if (command && event.key.toLowerCase() === "a") {
      setSelectedIds(filtered.map((asset) => asset.id));
      setAnchorId(filtered[0]?.id ?? null);
      return true;
    }
    if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) { setShortcutsOpen(true); return true; }

    // The rest belongs to the list: a row or card, the list itself, or nothing has the focus.
    const focused = target?.matches("[data-asset-id]") ? assetsById.get((target as HTMLElement).dataset.assetId ?? "") ?? null : null;
    if (!focused && !nothingFocused && target !== tableScrollRef.current && target !== tableRef.current) return false;
    const row = focused ?? (selectedIds.length > 0 ? selected : null);
    if (event.key === "Delete" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey || command && event.metaKey && event.key === "Backspace") {
      if (row && isDesktop && !event.repeat) requestDelete(row, true);
      return row !== null;
    }
    if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const element = target as HTMLElement;
      if (!focused) return false;
      const { left, top, height } = element.getBoundingClientRect();
      if (!busy && !event.repeat) openRowMenu(focused, left + 24, top + Math.min(height, 40));
      return true;
    }
    if (command && (event.key.toLowerCase() === "o" || event.key === "ArrowDown")) {
      if (row && !event.repeat && (focused || selectedIds.length === 1)) {
        openRow(row);
        // The rows of the new folder aren't known yet; from the list the arrow keys go to its first one.
        if (row.kind === "folder" && !browseBlocked && row.status !== "missing") setRevealId("");
      }
      return true;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    if (event.key === "Escape") {
      if (selectedIds.length === 0) return false;
      setSelectedIds([]);
      setAnchorId(null);
      return true;
    }
    if (!focused && filtered.length > 0 && ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(event.key)) {
      const chosen = event.key.startsWith("Arrow") && row && filtered.includes(row) ? row : null;
      setRevealId((chosen ?? (event.key === "End" || event.key === "ArrowUp" ? filtered[filtered.length - 1]! : filtered[0]!)).id);
      return true;
    }
    if (event.key.length !== 1 || event.key === " ") return false;
    const typed = typedName.current;
    const now = Date.now();
    // In the middle of a typed name a digit belongs to it.
    if (now - typed.at > TYPING_PAUSE_MS && tagKeys[event.key]) return event.repeat || pressTagKey(event.key, focused && !selectedIds.includes(focused.id) ? [focused] : selectedAssets);
    typed.text = now - typed.at > TYPING_PAUSE_MS ? event.key : typed.text + event.key;
    typed.at = now;
    const found = typedMatch(filtered, row ? filtered.indexOf(row) : -1, typed.text);
    if (found) setRevealId(found.id);
    return true;
  }

  const handleShortcut = useRef<(event: globalThis.KeyboardEvent) => void>(() => {});
  handleShortcut.current = (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    const nothingFocused = target === null || target === document.body || target === document.documentElement;
    const modals = document.querySelectorAll<HTMLElement>("[role='dialog'][aria-modal='true']");
    const modal = modals[modals.length - 1];
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
      // Always, so the web view's own find bar never opens. The PDF search in the preview window has its own handler.
      event.preventDefault();
      if (modal || installingUpdate) return;
      setContextTarget(null);
      setTagMenu(null);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
      return;
    }
    const command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
    if (event.key === "F5" || (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "r") {
      // Always: the web view would load the page again, and what is typed would be lost.
      event.preventDefault();
      if (!event.repeat && library && !busy && !modal && !contextTarget && !tagMenu) void rescan();
      return;
    }
    const inField = target?.closest("input:not([type='checkbox']), textarea, select") != null;
    const inMenu = contextTarget !== null || tagMenu !== null || columnMenuOpen || target?.closest("[role='menu'], [aria-expanded='true']") != null;
    if (!modal && !installingUpdate && !inField && !inMenu && library && handleListShortcut(event, target, nothingFocused, command)) { event.preventDefault(); return; }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z") {
      // A text field keeps its own undo, and without the notice nobody can see what this would do.
      if (!undoNotice?.undo || modal || contextTarget || tagMenu || installingUpdate || target?.closest("input, textarea, select")) return;
      event.preventDefault();
      if (!event.repeat) void undoLatest();
      return;
    }
    if (command && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (!modal && !installingUpdate && library && !browseBlocked && !event.repeat) { setContextTarget(null); setTagMenu(null); setGoToOpen(true); }
      return;
    }
    if (command && event.key.toLowerCase() === "t") {
      if (modal || inMenu || installingUpdate || inField) return;
      event.preventDefault();
      if (!event.repeat) tagByKey(assetsById.get(target?.closest<HTMLElement>("[data-asset-id]")?.dataset.assetId ?? "") ?? null);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.shiftKey && ["c", "v"].includes(event.key.toLowerCase())) {
      if (modal || inMenu || installingUpdate || inField || !library) return;
      event.preventDefault();
      if (event.repeat) return;
      const focused = assetsById.get(target?.closest<HTMLElement>("[data-asset-id]")?.dataset.assetId ?? "");
      const targets = focused && !selectedIds.includes(focused.id) ? [focused] : selectedAssets;
      if (event.key.toLowerCase() === "v") { if (!busy && isDesktop) pasteTags(targets); }
      else if (targets.length > 1) setClipboardText("Select one item to copy its tags.");
      else if (targets[0]) { if (targets[0].tags.length > 0) copyTags(targets[0]); else setClipboardText(`${targets[0].name} has no tags to copy.`); }
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "c") {
      if (!isDesktop || busy || modal || contextTarget || tagMenu || installingUpdate || target?.closest("input:not([type='checkbox']), textarea") || textIsMarked(tableScrollRef.current)) return;
      const focused = assetsById.get(target?.closest<HTMLElement>("[data-asset-id]")?.dataset.assetId ?? "");
      const targets = selectedAssets.length > 0 ? selectedAssets : focused ? [focused] : [];
      if (targets.length === 0) return;
      event.preventDefault();
      if (!event.repeat) void copyItems(targets);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "v") {
      if (!isDesktop || !library || busy || modal || contextTarget || tagMenu || installingUpdate || target?.closest("input:not([type='checkbox']), textarea")) return;
      event.preventDefault();
      if (!event.repeat) void pasteToAdd(false);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (previewTarget && modal?.matches(".preview-dialog") && !inField && tagKeys[event.key]) {
      event.preventDefault();
      if (!event.repeat) pressTagKey(event.key, [previewTarget]);
      return;
    }
    if (event.key === "Escape" && modal && nothingFocused) {
      // A click on an empty spot of a dialog takes the focus out of it. The dialog still decides what Escape does.
      event.preventDefault();
      modal.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      return;
    }
    if (event.key === "Escape" && !modal && columnMenuOpen) {
      event.preventDefault();
      setColumnMenuOpen(false);
      return;
    }
    if (event.key === "F2") {
      // On a focused row or card, or on the selected one when nothing has the focus; never inside a field.
      const row = target?.matches("[data-asset-id]") ? assetsById.get((target as HTMLElement).dataset.assetId ?? "") : nothingFocused && selectedIds.length > 0 ? selected : null;
      if (!row || modal || contextTarget || tagMenu || installingUpdate) return;
      event.preventDefault();
      if (event.repeat) return;
      if (selectedIds.length > 1 && selectedIds.includes(row.id)) { beginRelocation("rename", selectedAssets); return; }
      setSelectedIds([row.id]);
      setAnchorId(row.id);
      beginRelocation("rename", [row]);
      return;
    }
    if (event.key !== " ") return;
    if (previewTarget) {
      if (!nothingFocused) return;
      event.preventDefault();
      if (!event.repeat) closePreview();
      return;
    }
    // Space belongs to whatever control has the focus; rows and cards have their own handler.
    if (modal || contextTarget || tagMenu || installingUpdate || target?.closest("button, input, textarea, select, a[href], video, canvas, summary, [role], [data-asset-id]")) return;
    if (!selected || previewKind(selected) === null) return;
    event.preventDefault();
    if (!event.repeat) setPreviewTargetId(selected.id);
  };
  // The side buttons of a mouse, as in a browser.
  const handleSideButton = useRef<(event: globalThis.MouseEvent) => void>(() => {});
  handleSideButton.current = (event) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
    if (installingUpdate || contextTarget || tagMenu || document.querySelector("[role='dialog'][aria-modal='true']")) return;
    navigateHistory(event.button === 3 ? "back" : "forward", true);
  };
  useEffect(() => {
    const listener = (event: globalThis.MouseEvent) => handleSideButton.current(event);
    window.addEventListener("mouseup", listener);
    return () => window.removeEventListener("mouseup", listener);
  }, []);
  useEffect(() => {
    window.addEventListener("contextmenu", keepReloadAway);
    return () => window.removeEventListener("contextmenu", keepReloadAway);
  }, []);
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => handleShortcut.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  function changeGroupSort(group: string): void {
    trackUsage({ name: "sort_change" });
    if (sortGroup === group) setSortDirection((current) => current === "asc" ? "desc" : "asc");
    else { setGroupSort(group); setSortDirection("asc"); }
  }
  const groupColumn = (group: string) => {
    const on = sortGroup === group;
    const name = group.slice(0, -1);
    return <th key={group} scope="col" aria-label={name} aria-sort={on ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} style={{ width: GROUP_COLUMN_WIDTH, minWidth: GROUP_COLUMN_WIDTH }}>
      <button className="sort-button group-column-sort" onClick={() => changeGroupSort(group)} type="button" title={`Sort by ${name}`}><span>{name}</span> {on && (sortDirection === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</button>
    </th>;
  };
  const column = (key: SortKey, label: string, width: number) => (
    <th key={key} scope="col" aria-label={label} aria-sort={sortKey === key && sortGroup === null ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} style={{ width, minWidth: width }}>
      <button className="sort-button" onClick={() => changeSort(key)} type="button">
        {label} {sortKey === key && sortGroup === null && (sortDirection === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      </button>
      <span role="separator" aria-label={`Resize ${label} column`} className="column-resize" onMouseDown={(event) => beginResize(event, key)} />
    </th>
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    const previousTheme = root.dataset.theme;
    const variables = themeCssVariables(theme);
    const previousValues = new Map(Object.keys(variables).map((name) => [name, root.style.getPropertyValue(name)]));
    root.dataset.theme = theme;
    for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
    return () => {
      if (previousTheme === undefined) delete root.dataset.theme;
      else root.dataset.theme = previousTheme;
      for (const [name, value] of previousValues) {
        if (value) root.style.setProperty(name, value);
        else root.style.removeProperty(name);
      }
    };
  }, [theme]);

  /** Beside a name that lacks a searched word: where the notes hold it. */
  /** A file's own picture in the list; a folder shows one only when it was chosen for it. */
  const listPicture = (asset: Asset) => {
    const path = asset.kind === "folder" ? folderPictures.get(asset.relativePath) : undefined;
    const file = path === undefined ? asset : folderTree.get(asset.relativePath)?.find((child) => child.relativePath === path) ?? asset;
    return thumbnailKind(file) ? <FileThumbnail asset={file} thumbnails={thumbnails} iconSize={17} /> : <AssetIcon asset={asset} />;
  };
  const notesLine = (asset: Asset) => {
    const excerpt = searchExcerpt(asset, searchWords, insideOf.get(asset.id), 0);
    return excerpt && <NotesLine className="name-notes" excerpt={excerpt} />;
  };
  /** Why a file's copies can't be searched, or null. */
  const copiesBlock = (asset: Asset) => asset.metadataState === "blocked" ? "Not available while the file's metadata has an issue" : !asset.sizeBytes ? "An empty file has no copies" : null;
  /** What the row menu's Rename and Move act on: the selection when the row is part of it. */
  const filesInMenuFolders = useMemo(() => contextTarget?.asset.kind === "folder" ? filesInside(assets, selectedIds.length >= 2 && selectedIds.includes(contextTarget.asset.id) ? selectedAssets : [contextTarget.asset]).length : 0, [contextTarget, assets, selectedIds, selectedAssets]);
  const menuTargets = !contextTarget ? [] : selectedIds.length >= 2 && selectedIds.includes(contextTarget.asset.id) ? selectedAssets : [contextTarget.asset];
  const tagMenuExact = tagMenu?.exactSource ?? null;
  const tagMenuPrefix = tagMenu?.prefixSource ?? null;
  const tagMenuColor = tagMenu?.exactSource?.trim().toLowerCase() ?? (tagMenuPrefix === null ? null : `${tagMenuPrefix}:`);
  const tagMenuFilter = tagMenu?.filterTag ?? null;
  // Saved searches that look for folder paths, which search can't match; the offer to rewrite them is per session. It waits
  // for the scan, because only then is it known that no notes hold the text.
  const pathSearches = useMemo(() => scanning || assets.length === 0 ? [] : (savedSearches ?? []).filter((search) => search.libraryId === library?.id && findsOnlyPaths(search.filters.query, assets)), [scanning, assets, savedSearches, library?.id]);
  const showPathMigration = library !== null && pathSearches.length > 0 && !declinedPathMigration.has(library.id);
  const noLibrary = !library;
  const hasLibraryChildren = directChildren.length > 0;
  const isEmptyLibrary = Boolean(library) && !hasLibraryChildren && !scanning && !scanStopped && !error;
  const emptyHeadline = loading ? "Loading libraries…" : scanning ? "Scanning library…" : error ? "Scan could not complete" : scanStopped ? "Scan stopped" : noLibrary ? (isDesktop ? "Choose a library to begin" : "Desktop app required") : "No assets found";

  return (
    <TagColorsContext value={tagColors}><SearchWordsContext value={searchWords}>
    <SingleGroupsContext value={singleGroups}>
    <div ref={appShellRef} className="app-shell" inert={installingUpdate ? true : undefined} onKeyDown={(event) => {
      if (event.key === "Escape") {
        if (contextTarget) { setContextTarget(null); return; }
        if (!bulkEditing && !savingSearch) { if (bulkTargets) setBulkTargets(null); if (savedSearchDialogOpen) setSavedSearchDialogOpen(false); if (deleteTargets && !deleting) setDeleteTargets(null); }
      }
    }}>
      <aside className={`sidebar ${sidebarOpen ? "" : "sidebar-collapsed"}`} aria-label="Library navigation">
        <div className="brand-row">
          {sidebarOpen && <><img className="brand-mark" src={appIcon} alt="" /><div className="brand-copy">Tag-Based Asset Manager</div></>}
          <button className="icon-button sidebar-toggle" title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"} aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"} onClick={() => setSidebarOpen(!sidebarOpen)} type="button">
            {sidebarOpen ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}
          </button>
        </div>
        {sidebarOpen ? <>
          <div className="sidebar-scroll" data-drop-scroll="">
            <div className="library-heading">Library</div>
            <LibraryPicker libraries={state.libraries} activeLibraryId={state.activeLibraryId} disabled={!isDesktop || busy} onActivate={(libraryId) => void activateLibrary(libraryId)} onChoose={() => void chooseLibrary()} />
            <div className="nav-section-label">Browse</div>
            <nav className="nav-list" aria-label="Catalog views">
              <button type="button" className={`nav-item ${view === "all" ? "active" : ""}`} onClick={() => chooseView("all")} disabled={noLibrary}><LayoutList size={17} /> <span>All assets</span><em>{directChildren.length}</em></button>
              <button type="button" className={`nav-item ${view === "untagged" ? "active" : ""}`} onClick={() => chooseView("untagged")} disabled={noLibrary}><Tag size={17} /> <span>Untagged</span><em>{untaggedCount}</em></button>
              <button type="button" className={`nav-item ${view === "attention" ? "active" : ""}`} onClick={() => chooseView("attention")} disabled={noLibrary}><CircleAlert size={17} /> <span>Needs attention</span><em className="attention-count">{attentionCount}</em></button>
              <button type="button" className="nav-item" onClick={() => setGoToOpen(true)} disabled={noLibrary || browseBlocked} title="Open a folder, file, tag or saved search by its name"><CornerDownRight size={17} /> <span>Go to…</span><em aria-hidden="true">{navigator.platform.toLowerCase().includes("mac") ? "⌘K" : "Ctrl K"}</em></button>
            </nav>
            <FavoriteList folders={favorites} currentFolder={currentFolder} known={assets.length > 0} exists={folderExists} disabled={!library || browseBlocked} onOpen={navigateFolder} onAdd={(folder) => changeFavorite(folder, true)} onRemove={(folder) => changeFavorite(folder, false)} error={favoriteError} />
            {library && <FolderTree key={library.id} folders={foldersByPath} currentFolder={currentFolder} shown={folderTreeShown} onShownChange={setFolderTreeShown} disabled={browseBlocked} onOpen={openFromTree} onContextMenu={openContextMenu} onMenuKey={(folder, line) => {
              const { left, top, height } = line.getBoundingClientRect();
              if (!busy) openRowMenu(folder, left + 24, top + height);
            }} />}
            <div className="nav-section-label section-between">Saved searches <button type="button" className="tiny-icon" title="Save current filters" aria-label="Manage saved searches" disabled={!library || busy} onClick={() => setSavedSearchDialogOpen(true)}><Plus size={14} /></button></div>
            <button type="button" className="nav-hint saved-search-manage" disabled={!library || busy} onClick={() => setSavedSearchDialogOpen(true)}>Save current filters</button>
            {showPathMigration && <div className="saved-search-migration" role="status" aria-label="Saved searches with folder paths"><p>{pathSearches.length === 1 ? "1 saved search looks" : `${pathSearches.length} saved searches look`} for folder paths. Search now looks in names and notes only.</p><div><button className="quiet-button" type="button" disabled={busy} onClick={() => void migratePathSearches(pathSearches)}>Update to names</button><button className="quiet-button" type="button" onClick={() => setDeclinedPathMigration((current) => new Set(current).add(library.id))}>Not now</button></div></div>}
            {librarySavedSearches.length ? <nav className="saved-search-list" aria-label="Saved searches">{librarySavedSearches.map((search) => {
              const on = search.id === activeSearch;
              const count = savedSearchCounts.get(search.id);
              return <button key={search.id} className={`saved-search-item${on ? " saved-search-on" : ""}`} type="button" aria-pressed={on} aria-label={count === undefined ? search.name : `${search.name}, ${plural(count, "item")}`} onClick={() => on ? applyFilters(CLEARED_FILTERS) : loadSavedSearch(search)} disabled={busy} title={on ? `Turn off ${search.name}` : `Load ${search.name}`}><Search size={13} /><span>{search.name}</span>{count !== undefined && <em>{count.toLocaleString()}</em>}</button>;
            })}</nav> : <p className="nav-hint">No saved searches for this library.</p>}
            <div ref={tagsHeaderRef} tabIndex={-1} className="nav-section-label section-between tags-panel-header">Tags <span className="tags-panel-tools"><span className="section-note">{tagCounts.length}</span>{isDesktop && <button ref={similarButtonRef} className="tiny-icon" type="button" data-tag-key="similar-tags" disabled={!library || busy || availableTags.length < 2} onClick={() => setSimilarOpen(true)} aria-label="Find similar tags" title="Find tags written in two ways"><Combine size={14} /></button>}</span></div>
            {tagCounts.length > 0 && <p className="nav-hint">Click to filter, right-click for more, drop items to tag them.</p>}<div className="sr-only" aria-live="polite" aria-atomic="true">{pinStatus}</div>
            {tagColorError && <p className="nav-hint" role="alert">{tagColorError}.</p>}
            {showTagFind && <div className="tag-find"><Search size={14} aria-hidden="true" /><input type="text" aria-label="Find a tag" placeholder="Find a tag" autoComplete="off" spellCheck={false} value={tagFind} onChange={(event) => setTagFind(event.target.value)} onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape" && tagFind !== "") { event.preventDefault(); event.stopPropagation(); setTagFind(""); }
              const found = sidebarTagCounts.filter(([tag]) => tagFound(tag));
              if (event.key === "Enter" && findingTags !== "" && found.length === 1 && !busy) { event.preventDefault(); toggleFilter(found[0]![0]); }
            }} />{tagFind !== "" && <button type="button" className="tiny-icon" aria-label="Clear the tag search" title="Clear" onClick={(event) => { setTagFind(""); event.currentTarget.parentElement?.querySelector("input")?.focus(); }}><X size={13} /></button>}</div>}
            {findingTags !== "" && !sidebarTagCounts.some(([tag]) => tagFound(tag)) && <p className="nav-hint" role="status">No tag here contains “{tagFind.trim()}”.</p>}
            {plainTags.some(([tag]) => tagFound(tag)) && <div className="tag-group tag-group-plain">{plainTags.filter(([tag]) => tagFound(tag)).map(([tag, count]) => sidebarTagButton(tag, count, tag, tag))}</div>}
            {prefixGroups.map(([group, tags], index) => {
              // Only a group holding a colon-bearing tag is a prefix group; a lone plain tag stays exact-only.
              const groupSource = tags.some(([tag]) => tag.includes(":")) ? renameSource("prefix", group) : null;
              const groupKey = `prefix:${group}`;
              // While a tag is looked for, every match is in sight.
              const collapsed = findingTags === "" && collapsedGroups.has(group);
              const listId = `sidebar-tag-group-${index}`;
              const itemCount = groupItemCounts.get(group) ?? 0;
              const pinned = pinnedSet.has(group);
              // A collapsed group still shows the tags the search uses, so no filter is ever out of sight.
              const shown = collapsed ? tags.filter(([tag]) => queryTags.required.has(tag.trim().toLowerCase()) || queryTags.excluded.has(tag.trim().toLowerCase())) : tags.filter(([tag]) => tagFound(tag));
              if (findingTags !== "" && shown.length === 0) return null;
              return <div className="tag-group" key={group}>
                <div className="group-label"><button className="group-toggle" type="button" aria-label={`${group} group, ${itemCount} ${itemCount === 1 ? "item" : "items"}${pinned ? ", pinned" : ""}`} aria-expanded={!collapsed} aria-controls={listId} title={`${collapsed ? "Expand" : "Collapse"} ${group}`} onClick={() => { if (findingTags === "") toggleGroup(group); }} {...(groupSource === null ? {} : tagMenuProps(groupKey, null, group))}><ChevronRight className="group-chevron" size={14} aria-hidden="true" /><span>{group}</span>{pinned && <Pin className="group-pin" size={12} aria-hidden="true" />}{tagDot(chosenColor(tagColors, `${group}:`))}<em>{itemCount}</em></button></div>
                <div id={listId} role="group" aria-label={group}>{shown.map(([tag, count]) => sidebarTagButton(tag, count, tag.includes(":") ? tag.slice(tag.indexOf(":") + 1) : tag, group))}</div>
              </div>;
            })}
          </div>
          <div className="sidebar-bottom">
            <button className="sidebar-action" type="button" disabled={!library || busy || !isDesktop} onClick={() => void validateMetadata()} title={!isDesktop ? "Open in desktop app to validate metadata" : "Validate metadata: check every tag file of this library"}><ShieldCheck size={15} /> Validate metadata</button>
            <button className="sidebar-action" type="button" disabled={!library || busy || !isDesktop || assets.length === 0} onClick={() => setDuplicatesOpen({ chosenFile: null })} title={!isDesktop ? "Open in desktop app to find duplicates" : "Find duplicates: files with the same content"}><Files size={15} /> Find duplicates</button>
            <button className="sidebar-action" type="button" disabled={!library || busy || !isDesktop || assets.length === 0} onClick={() => setEmptyOpen(true)} title="Find empty folders: folders without a single file"><FolderX size={15} /> Find empty folders</button>
            {library && <button className="sidebar-action" type="button" disabled={busy} onClick={() => void exportMetadata()} title="Export JSON backup: this library's tags and notes in one file"><Download size={15} /> Export JSON backup</button>}
            {library && <button ref={importButtonRef} className="sidebar-action" type="button" disabled={busy || !isDesktop} onClick={() => { dismissError(); setBackupImportOpen(true); }} title="Import JSON backup: load tags and notes from one into this library"><Upload size={15} /> Import JSON backup</button>}
            {validation && validation.libraryId === library?.id && <section className={`validation-panel ${validation.issues.length ? "validation-issues" : "validation-clean"}`} aria-label="Metadata validation results"><div className="validation-heading"><strong>{validation.issues.length ? `${validation.issues.length} validation issue${validation.issues.length === 1 ? "" : "s"}` : "Metadata validation passed"}</strong><span>{validation.assetsChecked} checked · {formatDate(validation.validatedAt)}</span></div>{validation.issues.length ? <details><summary>Review validation issues</summary><ul>{validation.issues.map((item, index) => <li key={`${item.path}-${index}`}><strong>{item.message}</strong><code title={item.path}>{item.path}</code>{item.details && <details><summary>Technical details</summary><pre>{item.details}</pre></details>}</li>)}</ul></details> : <p>No metadata integrity problems found.</p>}</section>}
            {library && <button className="sidebar-action remove-library" type="button" disabled={busy} onClick={() => setLibraryRemoval(library)} title="Remove library registration: the app forgets this library, its files and tags stay"><FolderMinus size={15} /> Remove library registration</button>}
          </div>
        </> : <div className="collapsed-icons" aria-hidden="true"><LayoutList size={18} /><Tag size={18} /><CircleAlert size={18} /></div>}
      </aside>

      <main className="workspace">
        <header className="topbar">
          {!sidebarOpen && <span className="collapsed-library-context" title={library?.rootPath}>{library?.name ?? "No library selected"}</span>}
          <div className="topbar-right"><ThemeSettings theme={theme} saving={savingTheme} disabled={!isDesktop || busy} onThemeChange={setTheme} /><AppUpdates enabled={isDesktop} blockedReason={updateBlockedReason} getBlockedReason={getUpdateBlockedReason} onInstallingChange={setInstallingUpdate} onOpenChange={setUpdateDialogOpen} onBeforeInstall={cancelBackgroundRefresh} />{usage?.available && <button type="button" className="quiet-button" aria-haspopup="dialog" onClick={() => { if (usageDialog === null) openUsageDialog("review"); }}>{`Usage data: ${!usage.saved ? "Off (not saved)" : usage.consent === "granted" ? "On" : "Off"}`}</button>}<div className="sr-only" aria-live="polite" aria-atomic="true">{usageStatus}</div><button type="button" className="quiet-button icon-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" aria-haspopup="dialog" onClick={() => setShortcutsOpen(true)}><Keyboard size={16} aria-hidden="true" /></button><span className="topbar-version" aria-label={`Application version: ${appVersion}`}>{appVersion}</span><span className="topbar-info">{usage?.available && usage.consent === "granted" ? "Local files · sharing usage data" : <><span className="offline-dot" /> Local files · explicit actions only</>}</span></div>
        </header>

        <div className="page-content">
          <div className="page-heading">
            <div><h1>{noLibrary ? "Your library" : view === "all" ? "All assets" : view === "untagged" ? "Untagged" : "Needs attention"}</h1>{library ? <div className="summary-strip" aria-label="Library summary">
              <div><strong>{(showsBelow ? filtered : directChildren).length} <span>{(showsBelow ? filtered : directChildren).length === 1 ? "item" : "items"} {showsBelow ? "found in this folder and below" : "in this folder"}</span></strong></div>
              <div><small>Last scan</small><strong>{library.lastScanAt ? formatDate(library.lastScanAt) : "Not yet scanned"}</strong></div>
              <span className={statusCut ? "refresh-status refresh-status-cut" : "refresh-status"} role="status" title={statusCut ? refreshStatusText : undefined}>{refreshStatusText}</span>
              <button className="quiet-button rescan-button" type="button" disabled={busy} onClick={() => void rescan()} title={`Rescan this approved library (${isMac ? "⌘R" : "F5"})`}><RotateCw size={14} aria-hidden="true" /> Rescan</button>
            </div> : null}</div>
            {!state.libraries.length && <button type="button" className="primary-button" disabled={!isDesktop || busy} onClick={() => void chooseLibrary()} title={isDesktop ? "Choose a library folder" : "Open the desktop app to select a library"}><Plus size={17} /> Choose library folder</button>}
          </div>

          {!isDesktop && <div className="preview-banner"><CircleAlert size={17} /><div><strong>Desktop app required</strong><span>Library selection and scanning need the Tauri desktop app. No demo data is loaded in browser preview.</span></div></div>}
          {noLibrary && isDesktop && !loading && <div className="preview-banner"><FolderOpen size={17} /><div><strong>Choose a library folder</strong><span>Select a folder to register it locally and scan its files. Scanning will not modify files or folders.</span></div></div>}

          {error && !removal && !tagRenameRequest && !backupImportOpen && <section className="error-panel" role="alert"><div><CircleAlert size={17} /><strong>{error.message}</strong></div>{(error.path || error.details) && <details><summary>Technical details</summary>{error.path && <p className="error-path">{error.path}</p>}{error.details && <pre>{error.details}</pre>}</details>}<button type="button" onClick={dismissError} aria-label="Dismiss error"><X size={15} /></button></section>}
          {visibleIssues.length > 0 && library && <details className="issues-panel" key={currentFolder} open={view === "attention"}><summary><CircleAlert size={16} /> Scan issues in this folder{showsBelow && view === "attention" ? " and below" : ""} <span>{visibleIssues.length} issue{visibleIssues.length === 1 ? "" : "s"}</span></summary><ul>{visibleIssues.map((issue, index) => <li key={`${issue.path}-${index}`}><strong>{issue.message}</strong><code>{issue.path}</code>{issue.details && <details><summary>Details</summary><pre>{issue.details}</pre></details>}</li>)}</ul></details>}
          {isEmptyLibrary && <div className="empty-library-note"><FolderOpen size={16} /><span>This folder is empty. No files or folders at this level.</span></div>}

          <section className="catalog-panel" aria-label="Assets catalog">
            <div className="catalog-toolbar">
              <div className="toolbar-title">{library && <><button type="button" className="folder-step icon-button" onClick={(event) => navigateHistory("back", event.detail > 0)} disabled={!canStep("back")} aria-label="Back" title={`Back (${isMac ? "⌘[" : "Alt+←"})`}><ArrowLeft size={16} /></button><button type="button" className="folder-step icon-button" onClick={(event) => navigateHistory("forward", event.detail > 0)} disabled={!canStep("forward")} aria-label="Forward" title={`Forward (${isMac ? "⌘]" : "Alt+→"})`}><ArrowRight size={16} /></button></>}{library && <button type="button" className="folder-up icon-button" data-drop-folder={currentFolder ? parentFolder(currentFolder) || "." : undefined} onClick={(event) => navigateUp(event.detail > 0)} disabled={!currentFolder || browseBlocked} aria-label="Go up one folder" title={`Go up one folder (${isMac ? "⌘↑" : "Alt+↑"})`}><ArrowUp size={16} /></button>}{library && <nav className="folder-breadcrumbs" aria-label="Folder path"><button type="button" data-drop-folder="." onClick={() => navigateFolder("")} aria-current={!currentFolder ? "location" : undefined}>Library</button>{breadcrumbs.map((crumb) => <span key={crumb.path} className="breadcrumb-segment"><span aria-hidden="true">/</span><button type="button" data-drop-folder={crumb.path} onClick={() => navigateFolder(crumb.path)} aria-current={crumb.path === currentFolder ? "location" : undefined}>{crumb.name}</button></span>)}</nav>}</div>
              <div className="toolbar-actions">{library && isDesktop && <button className="quiet-button new-folder-button" type="button" onClick={beginNewFolder} disabled={busy || !foldersByPath.has(currentFolder || ".")}><FolderPlus size={16} aria-hidden="true" /> New folder</button>}{library && isDesktop && <AddMenu buttonRef={addButtonRef} disabled={busy || !foldersByPath.has(currentFolder || ".")} onChoose={(kind) => void chooseToAdd(kind)} onPaste={() => void pasteToAdd(true)} />}{library && <div className="view-toggle" role="group" aria-label="Catalog layout"><button type="button" className="view-toggle-button" aria-pressed={layout === "list"} onClick={() => setLayout("list")} aria-label="List" title="Show as a list"><List size={15} aria-hidden="true" /></button><button type="button" className="view-toggle-button" aria-pressed={layout === "cards"} onClick={() => setLayout("cards")} aria-label="Cards" title="Show as cards with thumbnails"><LayoutGrid size={15} aria-hidden="true" /></button></div>}{library && layout === "cards" && <div className="card-size" role="group" aria-label="Card size"><button type="button" className="quiet-button icon-button" disabled={cardSize === 0} onClick={() => setCardSize(cardSize - 1)} aria-label="Smaller cards" title="Smaller cards"><ZoomOut size={15} aria-hidden="true" /></button><button type="button" className="quiet-button icon-button" disabled={cardSize === CARD_WIDTHS.length - 1} onClick={() => setCardSize(cardSize + 1)} aria-label="Larger cards" title="Larger cards"><ZoomIn size={15} aria-hidden="true" /></button></div>}{library && layout === "cards" && <div className="card-sort"><SelectMenu className="filter-menu" label="Sort by" listLabel="Sort order" options={groupColumns.length === 0 ? SORT_OPTIONS : [...SORT_OPTIONS, ...groupColumns.map((group) => ({ value: group, label: `${group.slice(0, -1)} tag` }))]} value={sortGroup ?? sortKey} onChange={(value) => { if (value.endsWith(":")) setGroupSort(value); else { setGroupSort(null); setSortKey(value as SortKey); } trackUsage({ name: "sort_change" }); }} disabled={busy} /><button type="button" className="quiet-button icon-button" onClick={() => { setSortDirection((current) => current === "asc" ? "desc" : "asc"); trackUsage({ name: "sort_change" }); }} aria-label={sortDirection === "asc" ? "Sorted ascending, switch to descending" : "Sorted descending, switch to ascending"} title={sortDirection === "asc" ? "Ascending" : "Descending"}>{sortDirection === "asc" ? <ArrowUp size={15} /> : <ArrowDown size={15} />}</button></div>}{layout === "list" && <div className="column-menu-wrap"><button className="quiet-button icon-button" type="button" onClick={() => setColumnMenuOpen(!columnMenuOpen)} aria-expanded={columnMenuOpen} aria-label="Choose visible columns" title="Choose visible columns"><Columns3 size={16} aria-hidden="true" /></button>{columnMenuOpen && <div className="column-menu"><strong>Visible columns</strong><p>Name and Tags stay visible.</p>{(["path", "modified", "size", "status"] as const).map((key) => <label key={key}><input type="checkbox" checked={visibleColumns[key]} onChange={() => setVisibleColumns((current) => ({ ...current, [key]: !current[key] }))} /> {key[0].toUpperCase() + key.slice(1)}</label>)}{groupColumns.map((group) => <label key={group}><input type="checkbox" checked onChange={() => chooseGroupColumn(group, false)} /> {group.slice(0, -1)} tag</label>)}{isDesktop && <label className="column-menu-pictures"><input type="checkbox" checked={listPictures} onChange={() => setListPictures(!listPictures)} /> Pictures beside names</label>}{isDesktop && groupColumns.length === 0 && <p>Right-click a tag group in the sidebar to give it a column.</p>}</div>}</div>}</div>
            </div>
            <div className="filter-bar"><label className="search-field"><Search size={18} aria-hidden="true" /><span className="sr-only">Search names and notes</span><input ref={searchInputRef} title="Search names and notes (⌘F or Ctrl+F)" value={nameText} onChange={(event) => changeSearchText(event.target.value)} onKeyDown={(event) => { if (event.key !== "Escape" || event.nativeEvent.isComposing) return; event.preventDefault(); if (nameText) changeSearchText(""); else event.currentTarget.blur(); }} placeholder="Search names and notes" disabled={!library} />{nameText && <button className="clear-search" type="button" onClick={() => changeSearchText("")} aria-label="Clear search"><X size={15} /></button>}</label>{queryTags.required.size >= 2 && <div className="filter-selector"><span>Match</span><SelectMenu className="filter-menu" label="Required tag match" listLabel="Required tag matching" options={[{ value: "all", label: "All tags" }, { value: "any", label: "Any tag" }]} value={matchMode} onChange={(value) => { setMatchMode(value as TagMatchMode); trackUsage({ name: "filter_change" }); }} disabled={!library} /></div>}<div className="filter-selector"><span>In</span><SelectMenu className="filter-menu" label="Search in" listLabel="Where search and filters look" options={[{ value: "below", label: "Subfolders too" }, { value: "folder", label: "This folder only" }]} value={searchBelow ? "below" : "folder"} onChange={(value) => setSearchBelow(value === "below")} disabled={!library} /></div><div className="filter-selector"><span>Kind</span><SelectMenu className="filter-menu" label="Asset kind" listLabel="Asset kinds" options={[...KIND_FILTERS]} value={kindFilter} onChange={(value) => { setKindFilter(value as KindFilter); trackUsage({ name: "filter_change" }); }} disabled={!library} /></div>{(query || matchMode !== "all" || kindFilter !== "all") && <button className="quiet-button clear-filters-button" type="button" onClick={clearFilters}>Clear filters</button>}</div>
            {renameNotices.length > 0 && !tagRenameRequest && <section className="rename-pending" aria-label="Unfinished tag renames">{renameNotices.map((notice) => {
              const { from, to } = renameNames(notice.report);
              return <div className="rename-pending-item" key={notice.key}>
                <CircleAlert size={15} aria-hidden="true" />
                <p>{renameNoticeText(notice.report)}</p>
                <button type="button" className="quiet-button" data-tag-key={`rename-notice:${notice.key}`} disabled={busy} aria-label={`Review outcome and retry: ${from} to ${to}`} onClick={(event) => resumeRename(notice, event.currentTarget)}>Review outcome and retry</button>
              </div>;
            })}</section>}
            {library && <TagMatches tags={typedTags.tags} onChoose={searchTag} />}
            {library && isDesktop && searchWords.length > 0 && !zipNoteHidden && <ZipSearchLine zips={zipsInReach} search={zipSearch} disabled={scanning} onHide={() => { zipSearch.stop(); setZipNoteHidden(true); }} />}
            {library && selectedIds.length >= 2 && <div className="bulk-action-bar"><span><strong>{selectedIds.length}</strong> selected{selectedSize.files > 0 && <> · {formatSize(selectedSize.bytes)}</>}</span><button className="quiet-button" type="button" disabled={busy || selectedAssets.length !== selectedIds.length} onClick={() => { rememberNext(selectedAssets); setBulkTargets([...selectedAssets]); }}><Tag size={15} /> Edit tags in bulk</button>{compareBlock(selectedAssets) === null && <button className="quiet-button" type="button" disabled={busy || !isDesktop} onClick={() => beginCompare(selectedAssets)}><Columns2 size={15} /> Compare…</button>}<button className="quiet-button" type="button" disabled={busy || !isDesktop || selectedAssets.length !== selectedIds.length || !selectedAssets.some(canEditTags)} onClick={() => beginNameTags(selectedAssets)}><Tags size={15} /> Tags from names…</button><button className="quiet-button" type="button" disabled={busy || !isDesktop || selectedAssets.length !== selectedIds.length} onClick={() => beginBulkNotes(selectedAssets)}><NotebookPen size={15} /> Add notes…</button><button className="quiet-button" type="button" disabled={busy || !isDesktop || selectedAssets.length !== selectedIds.length || renameBlock(selectedAssets) !== null} title={renameBlock(selectedAssets) ?? undefined} onClick={() => beginRelocation("rename", selectedAssets)}><Pencil size={15} /> Rename…</button><button className="quiet-button" type="button" disabled={busy || !isDesktop || selectedAssets.length !== selectedIds.length || relocationBlock(selectedAssets) !== null} title={relocationBlock(selectedAssets) ?? undefined} onClick={() => beginRelocation("move", [...selectedAssets])}><FolderInput size={15} /> Move to…</button><button className="quiet-button bulk-delete-button" type="button" disabled={busy || !isDesktop || selectedAssets.some((asset) => asset.relativePath === "." || asset.status === "missing" || asset.metadataState === "blocked") || nestedBlock(selectedAssets) !== null} title={nestedBlock(selectedAssets) ?? undefined} onClick={() => { const deletable = selectedAssets.filter((asset) => asset.relativePath !== "." && asset.status !== "missing" && asset.metadataState !== "blocked"); if (deletable.length === selectedAssets.length && deletable.length > 0) openDelete(deletable); }}><Trash2 size={15} /> Delete selected</button></div>}
            {tagMenu && createPortal(<div ref={tagMenuRef} className="asset-context-menu tag-rename-menu" role="menu" aria-label={`Actions for ${tagMenu.exactSource !== null ? `tag ${tagMenu.exactSource}` : `prefix group ${tagMenu.prefixSource}:`}`} style={{ left: tagMenu.x, top: tagMenu.y }} onKeyDown={handleTagMenuKeyDown} onMouseDown={(event) => event.stopPropagation()} onContextMenu={keepWebMenuAway}>
              <div className="context-menu-title" title={tagMenu.exactSource ?? `${tagMenu.prefixSource}:`}>{tagMenu.exactSource !== null ? `Tag ${tagMenu.exactSource}` : `Prefix group ${tagMenu.prefixSource}:`}</div>
              {tagMenuFilter !== null && (queryTags.excluded.has(tagMenuFilter)
                ? <button role="menuitem" type="button" onClick={() => toggleExclusion(tagMenuFilter)}><Undo2 size={14} /><span>Stop excluding tag {tagMenuFilter}</span></button>
                : <button role="menuitem" type="button" onClick={() => toggleExclusion(tagMenuFilter)}><CircleMinus size={14} /><span>Exclude tag {tagMenuFilter}</span></button>)}
              {tagMenu.groupFilter !== null && !queryTags.required.has(tagMenu.groupFilter) && <button role="menuitem" type="button" onClick={() => filterByGroup(tagMenu.groupFilter!, "with")}><Tag size={14} /><span>List items with any {tagMenu.prefixSource} tag</span></button>}
              {tagMenu.groupFilter !== null && !queryTags.excluded.has(tagMenu.groupFilter) && <button role="menuitem" type="button" onClick={() => filterByGroup(tagMenu.groupFilter!, "without")}><CircleMinus size={14} /><span>List items with no {tagMenu.prefixSource} tag</span></button>}
              {tagMenu.groupFilter !== null && (queryTags.required.has(tagMenu.groupFilter) || queryTags.excluded.has(tagMenu.groupFilter)) && <button role="menuitem" type="button" onClick={() => filterByGroup(tagMenu.groupFilter!, null)}><Undo2 size={14} /><span>Stop filtering by {tagMenu.prefixSource}</span></button>}
              {tagMenuExact !== null && <button role="menuitem" type="button" onClick={() => beginTagRename("exact", tagMenuExact)}><Pencil size={14} /><span>Rename tag {tagMenu.exactSource}</span></button>}
              {tagMenu.exactSource !== null && <button role="menuitem" type="button" disabled={!isDesktop} onClick={() => beginTagRemoval(tagMenu.exactSource!.trim().toLowerCase())}><Tag size={14} /><span>Remove tag {tagMenu.exactSource} from all items…</span></button>}
              {tagMenuPrefix !== null && <button role="menuitem" type="button" onClick={() => beginTagRename("prefix", tagMenuPrefix)}><Pencil size={14} /><span>Rename prefix group {tagMenu.prefixSource}:</span></button>}
              {tagMenu.groupFilter !== null && <button role="menuitem" type="button" disabled={!isDesktop} onClick={() => beginTagRemoval(tagMenu.groupFilter!)}><Tag size={14} /><span>Remove all {tagMenu.prefixSource} tags from all items…</span></button>}
              {tagMenu.groupFilter !== null && isDesktop && <button role="menuitemcheckbox" aria-checked={singleGroups.includes(tagMenu.groupFilter)} type="button" onClick={() => chooseSingleGroup(tagMenu.groupFilter!, !singleGroups.includes(tagMenu.groupFilter!))}>{singleGroups.includes(tagMenu.groupFilter) ? <CircleCheck size={14} /> : <Circle size={14} />}<span>Only one {tagMenu.prefixSource} tag per item</span></button>}
              {tagMenu.groupFilter !== null && isDesktop && <button role="menuitemcheckbox" aria-checked={groupColumns.includes(tagMenu.groupFilter)} type="button" disabled={!groupColumns.includes(tagMenu.groupFilter) && groupColumns.length >= MAX_GROUP_COLUMNS} title={groupColumns.includes(tagMenu.groupFilter) || groupColumns.length < MAX_GROUP_COLUMNS ? "Shows each item's value in the list, to read and to sort by" : `The list has ${MAX_GROUP_COLUMNS} such columns already`} onClick={() => chooseGroupColumn(tagMenu.groupFilter!, !groupColumns.includes(tagMenu.groupFilter!))}><Columns3 size={14} /><span>{groupColumns.includes(tagMenu.groupFilter) ? "Hide column" : "Show as column"}</span></button>}
              {tagMenuPrefix !== null && (pinnedSet.has(tagMenuPrefix)
                ? <button role="menuitem" type="button" onClick={() => void toggleCategoryPin(tagMenuPrefix)}><PinOff size={14} /><span>Unpin category {tagMenuPrefix}</span></button>
                : <button role="menuitem" type="button" onClick={() => void toggleCategoryPin(tagMenuPrefix)}><Pin size={14} /><span>Pin category {tagMenuPrefix}</span></button>)}
              {tagMenu.exactSource !== null && isDesktop && <TagKeyChoice keys={tagKeys} chosen={keyOfTag(tagKeys, tagMenu.exactSource)} onChoose={(key) => chooseTagKey(tagMenu.exactSource!, key)} />}
              {tagMenuColor !== null && isDesktop && <TagColorChoice chosen={chosenColor(tagColors, tagMenuColor)} inherited={tagMenuColor.endsWith(":") ? null : groupColor(tagColors, tagMenuColor)} onChoose={(color) => chooseTagColor(tagMenuColor, color)} />}
            </div>, document.body)}
            {contextTarget && createPortal(<div ref={contextMenuRef} className="asset-context-menu" role="menu" aria-label={`Actions for ${contextTarget.asset.name}`} style={{ left: contextTarget.x, top: contextTarget.y }} onKeyDown={handleContextMenuKeyDown} onMouseDown={(event) => event.stopPropagation()} onContextMenu={keepWebMenuAway}><div className="context-menu-title" title={contextTarget.asset.relativePath}>{contextTarget.asset.name}</div>{contextTarget.asset.status === "missing" ? <><button role="menuitem" type="button" disabled title="Missing asset cannot be opened"><ExternalLink size={14} /> Open</button><button role="menuitem" type="button" disabled title="Missing asset cannot be revealed"><FolderSearch size={14} /> Reveal</button><button role="menuitem" type="button" disabled title="Full path unavailable for missing asset"><Copy size={14} /> Copy full path</button><button role="menuitem" type="button" disabled title="File actions unavailable for missing asset"><Copy size={14} /> Copy relative path</button><button role="menuitem" type="button" onClick={() => void beginReconnect(contextTarget.asset)} disabled={busy || contextTarget.asset.metadataState !== "valid" || !contextTarget.asset.metadataId || !contextTarget.asset.metadataRevision}><Wrench size={14} /> Reconnect metadata</button><button role="menuitem" type="button" className="context-danger" onClick={() => beginRemoveMissing(contextTarget.asset)} disabled={busy || contextTarget.asset.metadataState !== "valid" || !contextTarget.asset.metadataId || !contextTarget.asset.metadataRevision}><Trash2 size={14} /> Remove missing entry</button><p>Missing asset cannot be opened, revealed, or copied by its full path.</p></> : <><button role="menuitem" type="button" data-keys={menuTargets.length === 1 ? keyText("O") : undefined} disabled={busy || !isDesktop} onClick={() => void runAction(contextTarget.asset, "open")}><ExternalLink size={14} /> Open</button>{menuTargets.length === 2 && <button role="menuitem" type="button" disabled={busy || !isDesktop || compareBlock(menuTargets) !== null} title={compareBlock(menuTargets) ?? "Shows both side by side"} onClick={() => beginCompare(menuTargets)}><Columns2 size={14} /> Compare…</button>}<OpenWithMenu assets={menuTargets} disabled={busy || !isDesktop} onList={listPrograms} onOpen={(targets, program) => { setContextTarget(null); void openWith(targets, program); }} onChoose={(targets) => { setContextTarget(null); void chooseProgram(targets); }} /><button role="menuitem" type="button" disabled={busy || !isDesktop} onClick={() => void runAction(contextTarget.asset, "reveal")}><FolderSearch size={14} /> Reveal in {fileManager}</button><button role="menuitem" type="button" data-keys={keyText("C")} disabled={busy || !isDesktop} onClick={() => void copyItems(menuTargets)}><Copy size={14} /> Copy{menuTargets.length > 1 ? ` ${menuTargets.length} items` : ""}</button>{filtering && <button role="menuitem" type="button" disabled={browseBlocked} onClick={() => showInFolder(contextTarget.asset)}><FolderOpen size={14} /> Show in its folder</button>}<button role="menuitem" type="button" disabled={busy || !isDesktop} onClick={() => void runAction(contextTarget.asset, "copyFullPath")}><Copy size={14} /> Copy full path</button><button role="menuitem" type="button" disabled={busy} onClick={() => { void copyRelativePath(contextTarget.asset); setContextTarget(null); }}><Copy size={14} /> Copy relative path</button><hr /><button role="menuitem" type="button" data-keys={keyText("T")} disabled={busy || !isDesktop || !menuTargets.every(canEditTags)} onClick={() => beginTagEdit(menuTargets)}><Tag size={14} /> Edit tags{menuTargets.length > 1 ? ` of ${menuTargets.length} items` : ""}…</button>{menuTargets.every((asset) => asset.kind === "folder") && <button role="menuitem" type="button" disabled={busy || !isDesktop || filesInMenuFolders === 0} title={filesInMenuFolders === 0 ? "No file in it can be tagged" : "Adds or removes tags of the files, also in folders further down. The folder itself keeps its tags."} onClick={() => beginInsideTagEdit(menuTargets)}><Tag size={14} /> Edit tags of {filesInMenuFolders === 0 ? "files" : plural(filesInMenuFolders, "file")} inside…</button>}{contextTarget.asset.kind === "folder" && <button role="menuitem" type="button" disabled={busy || !isDesktop || filesInMenuFolders === 0} title={filesInMenuFolders === 0 ? "No file in it can be tagged" : "What is in the folder toys gets the tag toys, in a group of your choice"} onClick={() => beginFolderTags(menuTargets.filter((asset) => asset.kind === "folder"))}><Tags size={14} /> Tag files by folder name…</button>}{menuTargets.length === 1 && contextTarget.asset.tags.length > 0 && <button role="menuitem" type="button" data-keys={isMac ? "⇧⌘C" : "Ctrl+Shift+C"} onClick={() => { focusRow(contextTarget.asset); copyTags(contextTarget.asset); }}><CopyPlus size={14} /> Copy {plural(contextTarget.asset.tags.length, "tag")}</button>}{copiedTags.length > 0 && !menuTargets.every(hasCopiedTags) && <button role="menuitem" type="button" data-keys={isMac ? "⇧⌘V" : "Ctrl+Shift+V"} disabled={busy || !isDesktop || !menuTargets.every(canEditTags)} title={copiedTags.join(", ")} onClick={() => pasteTags(menuTargets)}><ClipboardPaste size={14} /> Paste {plural(copiedTags.length, "tag")}{menuTargets.length > 1 ? ` on ${menuTargets.length} items` : ""}</button>}<button role="menuitem" type="button" disabled={busy || !isDesktop || !menuTargets.some(canEditTags)} onClick={() => beginNameTags(menuTargets)}><Tags size={14} /> Tags from {menuTargets.length > 1 ? "names" : "name"}…</button>{menuTargets.length > 1 && <button role="menuitem" type="button" disabled={busy || !isDesktop} onClick={() => beginBulkNotes(menuTargets)}><NotebookPen size={14} /> Add notes to {menuTargets.length} items…</button>}<hr /><button role="menuitem" type="button" data-keys="F2" disabled={busy || !isDesktop || renameBlock(menuTargets) !== null} title={renameBlock(menuTargets) ?? undefined} onClick={() => beginRelocation("rename", menuTargets)}><Pencil size={14} /> Rename…</button><button role="menuitem" type="button" disabled={busy || !isDesktop || relocationBlock(menuTargets) !== null} title={relocationBlock(menuTargets) ?? undefined} onClick={() => beginRelocation("move", menuTargets)}><FolderInput size={14} /> Move{menuTargets.length > 1 ? ` ${menuTargets.length} items` : ""} to…</button><button role="menuitem" type="button" disabled={busy || !isDesktop || relocationBlock(menuTargets) !== null} title={relocationBlock(menuTargets) ?? "Makes a folder and moves them into it"} onClick={() => beginRelocation("move", menuTargets, undefined, true)}><FolderPlus size={14} /> Move to a new folder…</button>{menuTargets.length > 1 && <button role="menuitem" type="button" disabled={busy || !isDesktop || sortBlock(menuTargets) !== null} title={sortBlock(menuTargets) ?? "One folder for each tag of a group"} onClick={() => beginSort(menuTargets)}><FolderTreeIcon size={14} /> Sort into folders by tag…</button>}{contextTarget.asset.kind === "folder" && contextTarget.asset.relativePath !== "." && menuTargets.length === 1 && <button role="menuitem" type="button" disabled={!isDesktop} onClick={() => { changeFavorite(contextTarget.asset.relativePath, !favorites.includes(contextTarget.asset.relativePath)); setContextTarget(null); }}><Star size={14} /> {favorites.includes(contextTarget.asset.relativePath) ? "Remove from favorites" : "Add to favorites"}</button>}{menuTargets.length === 1 && contextTarget.asset.kind === "file" && parentFolder(contextTarget.asset.relativePath) !== "" && thumbnailKind(contextTarget.asset) !== null && <button role="menuitem" type="button" disabled={!isDesktop} title={`Shows it on the card of the folder ${parentFolder(contextTarget.asset.relativePath)}`} onClick={() => { const file = contextTarget.asset; focusRow(file); setContextTarget(null); if (library) void setFolderPicture(library.id, file.relativePath, !pictureFiles.includes(file.relativePath)).then(setFavoriteError); }}><ImageIcon size={14} /> {pictureFiles.includes(contextTarget.asset.relativePath) ? "No longer use as folder picture" : "Use as folder picture"}</button>}{menuTargets.every(isZip) && <button role="menuitem" type="button" disabled={busy || !isDesktop || unpackBlock(menuTargets) !== null} title={unpackBlock(menuTargets) ?? undefined} onClick={() => void beginUnpack(menuTargets)}><PackageOpen size={14} /> Unpack{menuTargets.length > 1 ? ` ${menuTargets.length} ZIP files` : ""}…</button>}<hr />{contextTarget.asset.kind === "file" && menuTargets.length === 1 && <button role="menuitem" type="button" disabled={busy || !isDesktop || copiesBlock(contextTarget.asset) !== null} title={copiesBlock(contextTarget.asset) ?? undefined} onClick={() => { const chosenFile = contextTarget.asset; setContextTarget(null); dismissError(); setDuplicatesOpen({ chosenFile }); }}><Files size={14} /> Find copies…</button>}<button role="menuitem" type="button" disabled={busy || !isDesktop} onClick={() => beginRestore(menuTargets)}><Upload size={14} /> Restore{menuTargets.length > 1 ? ` ${menuTargets.length} items` : ""} from backup…</button><ForgetPlaceItem libraryId={library?.id ?? null} assets={menuTargets} onResize={fitContextMenu} onDone={() => setContextTarget(null)} /><hr /><button role="menuitem" type="button" className="context-danger" data-keys={isMac ? "⌘⌫" : "Del"} onClick={() => requestDelete(contextTarget.asset, true)} disabled={busy || !isDesktop || nestedBlock(menuTargets) !== null} title={nestedBlock(menuTargets) ?? undefined}><Trash2 size={14} /> Delete{selectedIds.length >= 2 && selectedIds.includes(contextTarget.asset.id) ? ` ${selectedIds.length} items` : ""}</button></>}</div>, document.body)}
            {exportResult && <div className="operation-notice" role="status"><strong>JSON backup exported</strong><code title={exportResult.path}>{exportResult.path}</code><span>{exportResult.assetCount} metadata item{exportResult.assetCount === 1 ? "" : "s"} included.{exportResult.notIncluded.length > 0 && ` Not included, because this computer's copy can't be read: ${exportResult.notIncluded.join(" and ")}.`}</span></div>}
            {scanning && <div className="scan-progress" role="status"><span className="progress-spinner" /><span>Scanning library…</span>{earlierRows && assets.length > 0 && <span className="scan-earlier-rows">{earlierRows.kind === "saved" ? `Showing the catalog saved ${earlierRows.scannedAt ? formatDate(earlierRows.scannedAt) : "earlier"}; changes appear when the scan finishes` : "Showing the earlier results until the scan finishes"}</span>}<strong>{progress.toLocaleString()} entries visited</strong><button type="button" className="scan-cancel-button" onClick={() => void cancelScan()} aria-label="Stop scanning" title="Stop scanning"><X size={14} /> Stop</button></div>}
            <div className="table-scroll" tabIndex={-1} ref={tableScrollRef} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)} onInput={() => setRefreshBlocked(getRefreshBlocked())}>{layout === "cards" ? <CardGrid restoreFocus={cardFocus} assets={filtered} libraryId={library?.id ?? null} showFolders={showsBelow} searchWords={searchWords} insideOf={insideOf} selectedIds={selectedIds} size={cardSize} folderTree={folderTree} folderPictures={folderPictures} thumbnails={thumbnails} scrollRef={tableScrollRef} scrollTop={scrollTop} viewportHeight={tableHeight} onSelect={(event, asset) => { setContextTarget(null); selectRow(event, asset.id); }} onOpen={openAsset} onContextMenu={openContextMenu} onChoose={chooseCard} onExtend={extendSelection} onEditTags={busy || !isDesktop ? null : openTags} /> : <table ref={tableRef} tabIndex={-1} className="asset-table" aria-rowcount={filtered.length + 1}><thead><tr><th className="selection-header" scope="col"><span className="sr-only">Selection</span></th>{column("name", "Name", columnWidths.name)}{column("tags", "Tags", columnWidths.tags)}{groupColumns.map(groupColumn)}{column("type", "Type", columnWidths.type)}{visibleColumns.path && column("path", "Path", columnWidths.path)}{visibleColumns.modified && column("modified", "Modified", columnWidths.modified)}{visibleColumns.size && column("size", "Size", columnWidths.size)}{visibleColumns.status && column("status", "Status", columnWidths.status)}</tr></thead>
                <tbody>{windowStart > 0 && <tr aria-hidden="true" className="virtual-spacer"><td colSpan={columnCount} style={{ height: windowStart * rowHeight }} /></tr>}{mountedAssets.map((asset, index) => <tr key={asset.id} data-asset-id={asset.id} aria-rowindex={windowStart + index + 2} className={selectedIdSet.has(asset.id) ? "selected-row" : ""} tabIndex={0} onKeyDown={(event) => handleRowKeyDown(event, asset, windowStart + index)} onDoubleClick={(event) => openAsset(event, asset)} onContextMenu={(event) => openContextMenu(event, asset)} onClick={(event) => { setContextTarget(null); selectRow(event, asset.id); }} aria-selected={selectedIdSet.has(asset.id)} title={asset.relativePath}><td className="row-marker"><span /></td><td className="name-cell" style={{ width: columnWidths.name, maxWidth: columnWidths.name }}><div className="name-content">{listPictures ? <span className="row-picture">{listPicture(asset)}</span> : <AssetIcon asset={asset} />}<span className={asset.kind === "folder" ? "folder-name" : ""}>{asset.name}</span>{notesLine(asset)}{showsBelow && !visibleColumns.path && <span className="name-folder">{parentFolder(asset.relativePath) || "Library folder"}</span>}</div></td><td className="tags-cell" style={{ width: columnWidths.tags, maxWidth: columnWidths.tags }}><TagEditor tags={asset.tags} availableTags={availableTags} compact onFilter={addFilter} disabled={asset.metadataState === "blocked" || asset.status === "missing" || !asset.metadataRevision || busy} busy={editingAssetId === asset.id} onAdd={(tag) => addTag(asset, tag)} onRemove={(tag) => editTags(asset, [], [tag], noteTags)} value={tagDrafts[asset.id] ?? ""} onValueChange={(value) => setTagDraft(asset.id, value)} /></td>{groupColumns.map((group) => <td key={group} className="group-cell" style={{ width: GROUP_COLUMN_WIDTH, maxWidth: GROUP_COLUMN_WIDTH }}>{groupValues(asset, group).join(", ")}</td>)}<td className="type-cell" style={{ width: columnWidths.type, maxWidth: columnWidths.type }}>{asset.kind === "folder" ? "Folder" : asset.extension?.toUpperCase() ?? "File"}</td>{visibleColumns.path && <td className="path-cell" style={{ width: columnWidths.path, maxWidth: columnWidths.path }} title={asset.relativePath}>{asset.relativePath}</td>}{visibleColumns.modified && <td className="date-cell" style={{ width: columnWidths.modified, maxWidth: columnWidths.modified }}>{formatDate(asset.modifiedAt)}</td>}{visibleColumns.size && <td className="size-cell" style={{ width: columnWidths.size, maxWidth: columnWidths.size }}>{asset.kind === "folder" ? "—" : formatSize(asset.sizeBytes)}</td>}{visibleColumns.status && <td style={{ width: columnWidths.status, maxWidth: columnWidths.status }}><Status asset={asset} /></td>}</tr>)}{windowEnd < filtered.length && <tr aria-hidden="true" className="virtual-spacer"><td colSpan={columnCount} style={{ height: (filtered.length - windowEnd) * rowHeight }} /></tr>}</tbody></table>}{filtered.length === 0 && <div className="empty-results">{noLibrary || !hasLibraryChildren ? <FolderOpen size={22} /> : <Search size={22} />}{!scanning && <strong>{emptyHeadline}</strong>}<span>{noLibrary ? (isDesktop ? "Register a folder to scan its files." : "No sample or local data is available in this browser view.") : error ? "Review the scan error above, then retry the scan." : scanning ? "Catalog rows will appear after scanning finishes." : scanStopped ? "Choose another library folder or Rescan to start again. Partial results were discarded." : !hasLibraryChildren ? "No files or folders at this level." : "Try another name, tag, or browse view."}</span>{library && (query || view !== "all") && <button type="button" onClick={() => { setQuery(""); setView("all"); }}>Clear filters</button>}</div>}</div>
            <footer className="table-footer"><span>Showing <strong>{filtered.length}</strong> of {(showsBelow ? searchable : directChildren).length} items in this folder{showsBelow ? " and below" : ""}</span><span className="copy-notice" aria-live="polite" title={clipboardText ?? undefined}>{clipboardText}</span>{clipboardText && <span className="move-notice-actions"><button className="icon-button" type="button" aria-label="Close the clipboard message" onClick={() => setClipboardText(null)}><X size={14} /></button></span>}<span className="move-notice" aria-live="polite" title={undoNotice?.text}>{movingBack ? movingBack.finishing ? "Finishing…" : movingBack.stopping ? "Stopping…" : "Moving back…" : undoNotice?.text}</span>{!movingBack && undoNotice?.next && undoNotice.undo && <span className="move-notice earlier-notice" title={undoNotice.next}>Before that: {undoNotice.next}</span>}{movingBack ? <span className="move-notice-actions"><progress aria-label="Undo progress" max={100} value={movingBack.percent} /><button className="quiet-button" type="button" onClick={() => { setMovingBack((current) => current && { ...current, stopping: true }); stopLibraryMove(); }} disabled={movingBack.stopping || movingBack.finishing}>Stop</button></span> : undoNotice ? <span className="move-notice-actions">{undoNotice.undo && <button className="quiet-button" type="button" onClick={() => void undoLatest()} disabled={undoBlock() !== null} title={undoBlock() ?? (undoNotice.next ? `Undo “${undoNotice.next}” (⌘Z or Ctrl+Z)` : "Undo (⌘Z or Ctrl+Z)")}><Undo2 size={14} aria-hidden="true" /> Undo</button>}<button className="icon-button" type="button" aria-label="Close this message" onClick={() => setUndoNotice(null)}><X size={14} /></button></span> : !clipboardText && <span className="select-hint"><span className="keyboard-hint">⌘ / Ctrl</span> or <span className="keyboard-hint">Shift</span> to select multiple</span>}</footer>
          </section>
        </div>
      </main>

      {inspectorOpen && <aside className="inspector" aria-label="Asset details"><div className="inspector-top"><span>Details</span><button type="button" className="icon-button" onClick={() => { setInspectorOpen(false); trackUsage({ name: "details_panel_close" }); }} title="Hide details" aria-label="Hide details"><PanelRightClose size={17} /></button></div>{selected ? <div className="inspector-body" data-inspected-id={selected.id}>{selectedAssets.length > 1 && <><SelectionTags selected={selectedAssets} size={selectedSize.files > 0 ? formatSize(selectedSize.bytes) : null} availableTags={availableTags} disabled={!isDesktop || busy}
        value={tagDrafts[SELECTION_DRAFT] ?? ""} onValueChange={(value) => setTagDraft(SELECTION_DRAFT, value)} onAdd={(targets, tag) => void addTagsTo(targets, [tag])} onRemove={(targets, tag) => void takeTagOff(targets, tag)} onEscape={() => focusRow(selected)} /><div className="detail-divider" /><div className="detail-heading"><span>Selected last</span></div></>}<div className="inspector-icon"><AssetIcon asset={selected} size={26} /></div><div className="inspector-label">{selected.kind === "folder" ? "Folder" : `${selected.extension?.toUpperCase() ?? "Unknown"} file`}</div><h2 title={selected.name}>{selected.name}</h2><p className="inspector-description">{selected.relativePath}</p>{library && <AssetPreview key={`${library.id}:${selected.id}`} asset={selected} libraryId={library.id} disabled={!isDesktop || busy} load={previewAsset} loadModel={previewModel} loadPdf={previewPdf} loadDocument={previewDocument} loadModelFacts={loadModelFacts} loadPrint={loadPrint} loadZip={previewZip} loadZipItem={previewZipItem} onUnpackPart={unpackPart} onKeepNote={!notesEditorOpen && canEditTags(selected) && selectedIds.length <= 1 ? (text) => keepInNotes(selected, text) : undefined} loadVideo={previewVideo} loadSubtitles={previewSubtitles} loadInsideSubtitles={previewInsideSubtitles} onShown={showPreviewUsed} onOpen={previewKind(selected) !== null ? () => setPreviewTargetId(selected.id) : undefined} />}{selected.kind === "folder" && selected.status !== "missing" && selectedIds.length === 1 && <FolderContents folder={selected} assets={assets} disabled={browseBlocked} onOpen={(filters) => openWithFilters(selected, filters)} />}{related.length > 0 && <RelatedFilesList key={`related:${selected.id}`} asset={selected} related={related} disabled={browseBlocked} tagging={isDesktop && !busy} onShow={showInFolder} onTag={(targets) => void addTagsTo(targets, selected.tags)} />}<div className="detail-divider" /><div className="detail-heading"><span>Tags <span className="tag-count">{selected.tags.length}</span></span>{selectedIds.length <= 1 && canEditTags(selected) && <button type="button" className="notes-edit-button" disabled={!isDesktop || busy} onClick={(event) => openTags(selected, event.currentTarget)}>Edit tags</button>}</div><div className="inspector-tags">{selected.tags.length ? selected.tags.map((tag) => <button className="tag-chip" key={tag} data-tag-color={colorOf(tagColors, tag) ?? undefined} type="button" onClick={() => addFilter(tag)} title={`Filter by ${tag}`}>{tag}</button>) : <span className="empty-inspector-tags">{selected.metadataState === "blocked" ? "Tags unavailable while metadata has an issue." : "No tags yet."}</span>}</div>{isDesktop && <SuggestedTags suggestions={suggestions} disabled={busy} onAdd={(tag) => { rememberNext([selected]); void addTag(selected, tag); }} />}{selected.metadataState === "blocked" && <p className="metadata-warning" role="status"><CircleAlert size={13} /> Metadata needs attention. Tag editing is disabled until issue is resolved.</p>}{selected.metadataId && <p className="metadata-id">Metadata ID · {selected.metadataId}</p>}{<div className="notes-section"><div className="detail-heading notes-heading"><span>Notes</span>{!notesEditorOpen && canEditTags(selected) && selectedIds.length <= 1 && <button type="button" className="notes-edit-button" disabled={!isDesktop || busy} onClick={() => beginNotesEdit(selected)}>{selected.notes ? "Edit notes" : "Add notes"}</button>}</div>{notesEditorOpen && notesDraft ? <div className="notes-editor"><label className="sr-only" htmlFor="asset-notes-editor">Notes</label><textarea id="asset-notes-editor" aria-label="Notes" maxLength={64 * 1024} value={notesDraft.value} disabled={Boolean(editingNotesAssetId)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); cancelNotesEdit(); } }} onChange={(event) => { setNotesDraft({ ...notesDraft, value: event.target.value }); }} />{notesChangedMeanwhile && <p className="notes-changed" role="status">{NOTES_ALSO_CHANGED}</p>}<div className="notes-editor-meta"><span>{notesDraftBytes.toLocaleString()} / 65,536 UTF-8 bytes</span>{notesDraftBytes > 64 * 1024 && <span role="alert">Notes exceed the 64 KiB UTF-8 limit.</span>}</div><div className="notes-editor-actions"><button type="button" className="quiet-button" aria-label="Cancel notes" disabled={Boolean(editingNotesAssetId)} onClick={cancelNotesEdit}>Cancel</button><button type="button" className="primary-button" aria-label="Save notes" disabled={Boolean(editingNotesAssetId) || notesDraftBytes > 64 * 1024} onClick={() => void saveNotesEdit(selected)}>{editingNotesAssetId === selected.id ? "Saving…" : "Save"}</button></div></div> : selected.notes ? <NotesText key={selected.id} notes={selected.notes} /> : <p className="notes-empty">{selected.status === "missing" ? "Notes unavailable while asset is missing." : selected.metadataState === "blocked" ? "Notes unavailable while metadata has an issue." : "No notes yet."}</p>}</div>}<div className="detail-divider" /><div className="detail-heading">File details</div><dl className="detail-list"><div><dt>Location</dt><dd title={selected.relativePath}>{selected.relativePath}</dd></div><div><dt>Modified</dt><dd>{formatDate(selected.modifiedAt)}</dd></div><div><dt>Size</dt><dd>{selected.kind === "folder" ? selected.status === "missing" ? "—" : folderSizeText(selectedSize) : formatSize(selected.sizeBytes)}</dd></div><SourceDetail asset={selected} disabled={!isDesktop || busy} load={fileSource} onKeep={!notesEditorOpen && canEditTags(selected) && selectedIds.length <= 1 ? (url) => keepInNotes(selected, url) : undefined} /><div><dt>Scan state</dt><dd><Status asset={selected} /></dd></div></dl><div className="inspector-actions"><button type="button" disabled={busy || selected.status === "missing" || !isDesktop} title={selected.status === "missing" ? "Missing asset cannot be opened" : "Open with system default application"} onClick={() => void runAction(selected, "open")}><ExternalLink size={14} /> Open</button><button type="button" disabled={busy || selected.status === "missing" || !isDesktop} title={selected.status === "missing" ? "Missing asset cannot be revealed" : "Reveal in file manager"} onClick={() => void runAction(selected, "reveal")}><FolderSearch size={14} /> Reveal</button><button type="button" disabled={busy || selected.status === "missing" || !isDesktop} title={selected.status === "missing" ? "Full path unavailable for missing asset" : "Copy full path"} onClick={() => void runAction(selected, "copyFullPath")}><Copy size={14} /> Full path</button><button type="button" disabled={busy || selected.status === "missing" || !isDesktop} title={selected.status === "missing" ? "File actions unavailable for missing asset" : "Copy path relative to library"} onClick={() => void copyRelativePath(selected)}><Copy size={14} /> Relative path</button>{selected.status === "missing" && <button type="button" className="inspector-wide" disabled={busy || selected.metadataState !== "valid" || !selected.metadataId || !selected.metadataRevision} title="Move this entry's tags and notes to a renamed file in the same folder" onClick={() => void beginReconnect(selected)}><Wrench size={14} /> Reconnect metadata</button>}{selected.status === "missing" && <button type="button" className="inspector-danger" disabled={busy || selected.metadataState !== "valid" || !selected.metadataId || !selected.metadataRevision} title="Remove this entry's tags and notes from the folder's metadata" onClick={() => beginRemoveMissing(selected)}><Trash2 size={14} /> Remove missing entry</button>}{selected.relativePath !== "." && selected.status !== "missing" && <button type="button" className="inspector-danger" disabled={busy || !isDesktop || selected.metadataState === "blocked"} title="Move this item to Trash / Recycle Bin" onClick={() => requestDelete(selected, false)}><Trash2 size={14} /> Delete this item</button>}</div>{selected.status === "missing" && <p className="metadata-warning">This entry points to a missing file. Reconnect it to a renamed file, or remove the entry if the file was deleted on purpose. The app may move or remove this entry by itself once it knows what happened to the file. On some drives that takes 7 days.</p>}</div> : <OpenFolderPanel folder={assetsById.get(`path:${currentFolder || "."}`)} libraryName={library?.name ?? ""} assets={assets} disabled={browseBlocked} onOpen={openWithFilters} />}</aside>}
      {!inspectorOpen && <button className="show-inspector" type="button" onClick={() => setInspectorOpen(true)} title="Show details" aria-label="Show details"><PanelRightOpen size={18} /></button>}
      {tagPopover && tagTarget && <TagPopover key={tagTarget.id} asset={tagTarget} place={tagPopover.place} availableTags={availableTags} disabled={!isDesktop || !canEditTags(tagTarget) || (busy && editingAssetId === null)} saving={editingAssetId !== null} onAdd={(tag) => addTag(tagTarget, tag)} onRemove={(tag) => editTags(tagTarget, [], [tag], noteTags)} onClose={() => setTagPopover(null)} />}
      {notesTargetIds && notesTargets.length > 0 && <BulkNotesDialog assets={notesTargets} busy={bulkEditing} onCancel={() => setNotesTargetIds(null)} onConfirm={addNotes} />}
      {folderTagIds && folderTagTargets.length > 0 && <FolderTagsDialog folders={folderTagTargets} assets={assets} availableTags={availableTags} busy={bulkEditing} onCancel={() => setFolderTagIds(null)} onConfirm={addNameTags} />}
      {nameTagIds && nameTagTargets.length > 0 && <NameTagsDialog assets={nameTagTargets} availableTags={availableTags} busy={bulkEditing} onCancel={() => setNameTagIds(null)} onConfirm={addNameTags} />}
      {bulkTargets && <BulkTagDialog assets={bulkTargets} availableTags={availableTags} busy={bulkEditing} onCancel={() => setBulkTargets(null)} onConfirm={async (addTags, removeTags) => { const outcome = await bulkEditTags(bulkTargets, addTags, removeTags, noteTags); if (outcome === true || isStaleRefreshed(outcome)) setBulkTargets(null); return outcome === true; }} />}
      {tagRemoval && library && (() => {
        const meant = (tag: string) => tagMeets(tag.trim().toLowerCase(), tagRemoval.tag);
        const having = assets.filter((asset) => asset.tags.some(meant));
        const targets = having.filter(canEditTags);
        const tags = [...new Set(targets.flatMap((asset) => asset.tags.filter(meant).map((tag) => tag.trim().toLowerCase())))].sort(compareText);
        const using = librarySavedSearches.filter((search) => { const { requiredTags, excludedTags } = parseQuery(search.filters.query); return [...requiredTags, ...excludedTags].some((tag) => tag === tagRemoval.tag || meant(tag)); });
        return <RemoveTagDialog tag={tagRemoval.tag} group={isGroupQueryTag(tagRemoval.tag) ? tags : null} count={targets.length} skipped={having.length - targets.length} searches={using.map((search) => search.name)} busy={bulkEditing} error={error} onCancel={closeTagRemoval} onConfirm={() => removeTagsEverywhere(targets, tags)} />;
      })()}
      {savedSearchDialogOpen && <SavedSearchDialog filters={currentFilters} searches={librarySavedSearches} busy={savingSearch} onCancel={() => setSavedSearchDialogOpen(false)} onSave={saveSearch} onDelete={async (search) => { const deleted = await deleteSearch(search.id); if (deleted) setSavedSearchDialogOpen(false); return deleted; }} />}
      {libraryRemoval && <RemoveLibraryDialog library={libraryRemoval} savedSearchCount={(savedSearches ?? []).filter((search) => search.libraryId === libraryRemoval.id).length} onCancel={() => setLibraryRemoval(null)} onConfirm={() => void confirmRemoveLibrary()} />}
      {removal && <RemoveMissingEntryDialog asset={removal.asset} busy={recoveryBusy} error={error} onCancel={() => setRemoval(null)} onConfirm={confirmRemoveMissing} />}
      {recovery && <RecoveryDialog source={recovery.source} targets={recovery.targets} busy={recoveryBusy} onCancel={() => setRecovery(null)} onConfirm={confirmReconnect} />}
      {tagRenameRequest && tagRenameRequest.libraryId === library?.id && (
        <TagRenameDialog
          key={tagRenameRequest.libraryId}
          mode={tagRenameRequest.mode} source={tagRenameRequest.source} destination={tagRenameRequest.destination} libraryId={tagRenameRequest.libraryId}
          activeFilters={currentFilters} savedSearches={librarySavedSearches}
          previewing={renamePreviewing} applying={renameApplying} progress={renameProgress} error={error}
          onPreview={previewTagRename} onCancelPreview={cancelTagRenamePreview}
          onApply={async (previewId) => {
            const outcome = await applyTagRename(previewId, { read: () => latestQuery.current, write: setQuery }, noteTagRename);
            // The tags have another name now, or may have after a failure, so an earlier edit can't be taken back by name.
            if (outcome.status === "failed" || (outcome.status === "applied" && outcome.result.committed.length > 0)) tagsRenamed(outcome.status === "failed");
            return outcome;
          }}
          onClose={closeTagRename} onOutcome={recordRenameOutcome}
          resume={tagRenameRequest.resume} onResolve={tagRenameRequest.resume ? () => resolveRename(tagRenameRequest) : undefined}
        />
      )}
      {backupImportOpen && library && (
        <BackupImportDialog
          key={library.id} progress={importProgress} error={error} exportedTo={exportResult?.path ?? null}
          restore={restoreTargets} onPreview={() => restoreTargets ? previewBackupImport(restoreTargets.map((asset) => asset.id)) : previewBackupImport()} onCancelPreview={cancelBackupImportPreview} onApply={importBackup}
          looksOf={(backup) => planLooks(backup, tagColors, favorites, singleGroups, (folder) => foldersByPath.has(folder))}
          onExport={exportMetadata} onClose={closeBackupImport}
        />
      )}
      {usageDialog && usage && <UsageConsentDialog mode={usageDialog} usage={usage} saving={savingUsage} message={usageMessage} onChoose={(consent) => void chooseUsage(consent)} onClose={closeUsageDialog} />}
      {previewTarget && library && <PreviewDialog key={library.id} onUseOnCard={thumbnails.useView} tagKeys={tagKeys} onTagKey={canEditTags(previewTarget) ? (key) => pressTagKey(key, [previewTarget]) : undefined} tagging={isDesktop && canEditTags(previewTarget) ? { availableTags, saving: editingAssetId !== null, onAdd: (tag) => addTag(previewTarget, tag), onRemove: (tag) => editTags(previewTarget, [], [tag], noteTags), suggestions: suggestionsFor?.id === previewTarget.id ? suggestions : [] } : undefined} place={previewPlace} onStep={stepPreview} asset={previewTarget} libraryId={library.id} disabled={!isDesktop || busy} load={previewAsset} loadModel={previewModel} loadPdf={previewPdf} loadDocument={previewDocument} loadModelFacts={loadModelFacts} loadPrint={loadPrint} loadZip={previewZip} loadZipItem={previewZipItem} onUnpackPart={unpackPart} loadVideo={previewVideo} loadSubtitles={previewSubtitles} loadInsideSubtitles={previewInsideSubtitles} onClose={closePreview} />}
      {compared.length === 2 && library && <CompareDialog assets={[compared[0]!, compared[1]!]} libraryId={library.id} disabled={!isDesktop || busy} loaders={{ load: previewAsset, loadModel: previewModel, loadPdf: previewPdf, loadDocument: previewDocument, loadModelFacts: previewModelFacts, loadPrint: previewPrint, loadZip: previewZip, loadZipItem: previewZipItem, loadVideo: previewVideo, loadSubtitles: previewSubtitles, loadInsideSubtitles: previewInsideSubtitles }} formatSize={formatSize} onShow={(asset) => { setComparedIds(null); showInFolder(asset); }} onDelete={(asset) => { setComparedIds(null); requestDelete(asset, false); }} onClose={() => setComparedIds(null)} />}
      {goToOpen && library && <GoToDialog assets={assets} tags={availableTags} searches={librarySavedSearches} favorites={favorites} commands={commands()} recent={recentElsewhere} onGo={goTo} onClose={() => setGoToOpen(false)} />}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {library && <DragToFolder scrollRef={tableScrollRef} enabled={isDesktop && !busy && !otherDialogOpen && usageDialog === null && previewTargetId === null && !shortcutsOpen} assetsById={assetsById} libraryName={library.name} onStart={beginDrag} onDragging={setDragging} onDrop={(targets, folder) => beginRelocation("move", targets, folder)} onDropTag={(targets, tag) => void addTagsTo(targets, [tag])} onLeave={(targets) => void dragOut(targets)} />}
      {library && isDesktop && <DropFromOutside scrollRef={tableScrollRef} blocked={busy ? "Wait until the current action is done" : otherDialogOpen || usageDialog !== null || previewTargetId !== null || shortcutsOpen ? "Close the open window first" : null} assetsById={assetsById} openFolder={assetsById.get(`path:${currentFolder || "."}`)} libraryName={library.name} listen={watchDrops} onRefused={forgetDrop} onDrop={(dropId, folder) => { setContextTarget(null); dismissError(); setDropped({ dropId, folder }); }} />}
      {dropped && library && <AddDroppedDialog key={dropped.dropId} folderName={dropped.folder.relativePath === "." ? library.name : dropped.folder.relativePath} onPreview={() => previewDrop(dropped.folder, dropped.dropId)} unpacking={dropped.zips && { copies: dropped.zips.some(hasTagsOrNotes), part: dropped.part }} availableTags={availableTags} suggest={suggestForNew} onAdd={(unpack, onProgress, copy, tags, trashZips) => addToFolder(dropped, unpack, onProgress, copy, tags, trashZips)} onStop={stopLibraryMove} onClose={() => { forgetDrop(dropped.dropId); setDropped(null); }} />}
      {newFolderIn && library && <NewFolderDialog parentName={newFolderIn.relativePath === "." ? library.name : newFolderIn.relativePath} siblings={(folderTree.get(newFolderIn.relativePath === "." ? "" : newFolderIn.relativePath) ?? [])} busy={moving} onClose={() => setNewFolderIn(null)} onCreate={(name) => makeFolder(newFolderIn, name)} />}
      {undoFailure && <UndoMoveDialog failure={undoFailure} onClose={() => setUndoFailure(null)} />}
      {relocation?.kind === "rename" && relocation.targets.length > 1 && <BatchRenameDialog targets={relocation.targets} siblings={folderTree.get(parentFolder(relocation.targets[0]!.relativePath)) ?? []} subtitles={relocation.subtitles} busy={moving} onClose={() => setRelocation(null)} onRename={renameSelected} />}
      {relocation?.kind === "rename" && relocation.targets.length === 1 && <RenameAssetDialog asset={relocation.targets[0]!} siblings={folderTree.get(parentFolder(relocation.targets[0]!.relativePath)) ?? []} subtitles={relocation.subtitles} busy={moving} onClose={() => setRelocation(null)} onRename={async (newName, subtitles) => {
        const outcome = await renameAssets([{ asset: relocation.targets[0]!, newName, subtitles }], followRelocation);
        if (outcome.status === "done") noteMove("rename", relocation.targets, subtitles, outcome.result);
        if (outcome.status === "done" && outcome.result.moved[0]) setRevealId(outcome.result.moved[0].newId);
        return outcome;
      }} />}
      {sortTargets && library && <SortIntoFoldersDialog targets={sortTargets} folderName={parentFolder(sortTargets[0]!.relativePath) || library.name} siblings={folderTree.get(parentFolder(sortTargets[0]!.relativePath)) ?? []} contentOf={contentOfFolder} subtitleStays={subtitleStays} onSort={sortIntoFolders} onClose={() => setSortTargets(null)} />}
      {relocation?.kind === "move" && library && <MoveAssetsDialog assets={relocation.targets} folder={relocation.folder} together={relocation.together} folders={assets.filter((asset) => asset.kind === "folder" && asset.status !== "missing")} library={library} libraries={state.libraries} subtitles={relocation.subtitles} busy={moving} contentOf={contentOfFolder} onClose={() => setRelocation(null)} onCreateFolder={createFolder} onMove={async (targets, folder, subtitles) => {
        const all = [...targets, ...subtitles];
        const next = rowAfter(all);
        const outcome = await moveAssets(all, folder.id, followRelocation);
        if (outcome.status === "done") noteMove("move", targets, subtitles, outcome.result);
        if (outcome.status === "done" && outcome.result.moved.length > 0) setRevealId(next);
        return outcome;
      }} onListFolders={listMoveFolders} onCreateFolderThere={createMoveFolder} onStop={stopLibraryMove} onMoveToLibrary={async (targets, name, listingId, folder, subtitles, onProgress) => {
        const all = [...targets, ...subtitles];
        const next = rowAfter(all);
        const outcome = await moveToLibrary(all, listingId, folder.id, onProgress);
        if (outcome.status !== "done") return outcome;
        const { result } = outcome;
        // One that moved nothing leaves the notice of the action before it.
        noteUndo(libraryMoveNotice(subtitles, result, name));
        if (result.moved.length > 0) {
          const gone = new Set(result.moved.map((item) => item.assetId));
          setSelectedIds((ids) => ids.filter((id) => !gone.has(id)));
          setAnchorId((id) => id !== null && gone.has(id) ? null : id);
          setRevealId(next);
        }
        return outcome;
      }} />}
      {similarOpen && library && <SimilarTagsDialog pairs={similarPairs} onMerge={mergeSimilar} onHide={(pair) => setNotSimilar((now) => new Set([...now, pair.key]))} onClose={() => { pendingTagFocus.current = "similar-tags"; setSimilarOpen(false); }} />}
      {emptyOpen && library && <EmptyFoldersDialog folders={foldersWithoutFiles} covered={deleteTargets !== null} onShow={(folder) => { setEmptyOpen(false); showInFolder(folder); }} onDelete={openDelete} onClose={() => setEmptyOpen(false)} />}
      {duplicatesOpen && library && <DuplicatesDialog
        key={library.id} assetsById={assetsById} chosenFile={duplicatesOpen.chosenFile} folder={foldersByPath.get(currentFolder) ?? null} onNetwork={liveReason === "volume-non-local"} covered={deleteTargets !== null} thumbnails={thumbnails}
        onSearch={findDuplicates} onStop={cancelFindDuplicates} onShow={(asset) => { setDuplicatesOpen(null); showInFolder(asset); }}
        onDelete={(targets, keep, additions) => { addedBefore.current = null; setDeleteTargets({ assets: targets, subtitles: subtitlesOf(targets, assets, subtitleStays), staying: { keep, additions } }); }} onClose={() => setDuplicatesOpen(null)}
      />}
      {deleteTargets && <DeleteAssetsDialog assets={deleteTargets.assets} subtitles={deleteTargets.subtitles} subtitlesToo={!deleteTargets.staying} addedText={additionText(additionChanges(deleteTargets.staying?.additions ?? [], assetsById))} busy={deleting} onCancel={() => setDeleteTargets(null)} onConfirm={async (assets, along) => { const { staying } = deleteTargets; const outcome = await deleteAssets([...assets, ...along], (moved, undoId) => noteDelete(moved, along, undoId, staying ? addedBefore.current : null), ...(staying ? [{ keep: staying.keep, changes: additionChanges(staying.additions, assetsById), onAdded: noteAdded }] : [])); if (outcome === true || isStaleRefreshed(outcome)) { setDuplicatesOpen(null); setEmptyOpen(false); } if (outcome === true) { setDeleteTargets(null); setSelectedIds([]); setAnchorId(null); } else if (isStaleRefreshed(outcome)) { setDeleteTargets(null); return false; } return outcome; }} />}
    </div>
    </SingleGroupsContext>
    </SearchWordsContext></TagColorsContext>
  );
}

export default App;
