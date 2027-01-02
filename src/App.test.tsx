// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import * as appUpdatesModule from "./appUpdates";
import { DEVELOPMENT_VERSION, getAppVersion } from "./appVersion";
import { keepFoldersOf, lastFolder, rememberFolder } from "./lastFolders";
import { useRememberedLayout } from "./layoutPrefs";
import { forgetDrop, watchDrops } from "./native";
import { useLibrary } from "./useLibrary";
import { openWebLink } from "./webLink";
import { filmOf, keepPlace, knownPlace } from "./watchPlace";
import { watchWindowVisibility } from "./windowVisibility";
import { deriveRenameMigration } from "./tagRename";
import { themePalettes } from "./themes";
import { decodeModelMesh, encodeModelMesh } from "./modelMesh";
import { usageMessageText } from "./components/UsageConsentDialog";
import { openPdf } from "./pdfPages";
import type { UsageMessageId } from "./components/UsageConsentDialog";
import type { RenameMigration } from "./tagRename";
import type { StaleRefreshed } from "./useLibrary";
import type { Asset, LibraryState, LibrarySummary, RenameApplyResult, RenameMapping, RenamePreview, RenameSkippedRow, RenameTargetSummary, SavedSearch, ScanIssue } from "./types";

vi.mock("./useLibrary", () => ({ useLibrary: vi.fn() }));
// jsdom has no WebGL; the viewer draws through this stand-in.
vi.mock("./modelScene", () => ({ createModelScene: vi.fn(() => ({ reach: 1, setReach: vi.fn(), show: vi.fn(), onView: vi.fn(), direction: vi.fn((): [number, number, number] => [0, 0, 1]), resetView: vi.fn(), lookFrom: vi.fn(), turnTo: vi.fn(), measure: vi.fn(), resize: vi.fn(), dispose: vi.fn() })) }));
vi.mock("./pdfPages", () => {
  class PdfPasswordError extends Error {}
  return { MAX_PDF_PAGES: 50, PdfPasswordError, openPdf: vi.fn(async () => ({ pageCount: 3, text: vi.fn(async () => []), textLayer: vi.fn(async () => ({ elements: [] })), links: vi.fn(async () => []), render: vi.fn(async () => {}), cancel: vi.fn(), destroy: vi.fn() })) };
});
vi.mock("./windowVisibility", async (importActual) => {
  const actual = await importActual<typeof import("./windowVisibility")>();
  return { watchWindowVisibility: vi.fn(actual.watchWindowVisibility) };
});
vi.mock("./native", async (importActual) => ({ ...await importActual<typeof import("./native")>(), watchDrops: vi.fn(), forgetDrop: vi.fn() }));
vi.mock("./webLink", async (importActual) => ({ ...await importActual<typeof import("./webLink")>(), openWebLink: vi.fn(async () => {}) }));
vi.mock("./lastFolders", () => ({ lastFolder: vi.fn(async () => ""), rememberFolder: vi.fn(), keepFoldersOf: vi.fn() }));
vi.mock("./layoutPrefs", () => ({ useRememberedLayout: vi.fn() }));
vi.mock("./appVersion", () => ({ DEVELOPMENT_VERSION: "Development build · version unavailable", getAppVersion: vi.fn() }));
vi.mock("./appUpdates", () => ({
  checkForUpdates: vi.fn(),
  installUpdate: vi.fn(),
}));

afterEach(cleanup);

type OnMoved = (moves: { from: string; to: string }[]) => void;
const library: LibrarySummary = {
  id: "library-1", name: "Workshop", rootPath: "/Users/test/Workshop", assetCount: 2, lastScanAt: "2026-10-05T10:00:00.000Z",
};
const secondLibrary: LibrarySummary = {
  id: "library-2", name: "Archive", rootPath: "/Users/test/Archive", assetCount: 0, lastScanAt: null,
};
const assets: Asset[] = [
  { id: "asset-1", name: "Gear.stl", relativePath: "Gear.stl", kind: "file", extension: "stl", modifiedAt: "2026-10-01T10:00:00.000Z", sizeBytes: 1024, tags: [], status: "untagged", metadataRevision: "rev-1" },
  { id: "asset-2", name: "Models", relativePath: "Models", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged", metadataRevision: "rev-2" },
];
const issue: ScanIssue = { message: "Could not read directory", path: "Private", details: "Permission denied" };

const libraryState: LibraryState = { libraries: [library, secondLibrary], activeLibraryId: library.id };
/** Thumbnails the card view asks for. Nothing has a thumbnail unless a test sets `keyFor` and `get`. */
const idleThumbnail: import("./thumbnails").ThumbnailState = { status: "idle" };
const thumbnailApi = {
  keyFor: vi.fn<(asset: Asset) => string | null>(() => null),
  get: vi.fn<(key: string) => import("./thumbnails").ThumbnailState>(() => idleThumbnail),
  subscribe: vi.fn<(key: string, listener: () => void) => () => void>(() => () => {}),
  request: vi.fn<(asset: Asset) => () => void>(() => () => {}),
  useView: vi.fn<import("./thumbnailApi").ThumbnailApi["useView"]>(async () => null), live: vi.fn<() => boolean>(() => true),
};
const actions = {
  setTheme: vi.fn<(_: import("./themes").AppTheme) => Promise<boolean>>(),
  editTags: vi.fn<ReturnType<typeof useLibrary>["editTags"]>(),
  editNotes: vi.fn<ReturnType<typeof useLibrary>["editNotes"]>(),
  restoreNotes: vi.fn<ReturnType<typeof useLibrary>["restoreNotes"]>(),
  bulkEditTags: vi.fn<ReturnType<typeof useLibrary>["bulkEditTags"]>(),
  changeTags: vi.fn<ReturnType<typeof useLibrary>["changeTags"]>(),
  changeNotes: vi.fn<ReturnType<typeof useLibrary>["changeNotes"]>(),
  saveSearch: vi.fn<(_: string, __: import("./types").SearchFilters, ___?: string) => Promise<boolean>>(),
  deleteSearch: vi.fn<(_: string) => Promise<boolean>>(),
  setCategoryPinned: vi.fn<(_: string, __: boolean) => Promise<boolean>>(),
  chooseLibrary: vi.fn<() => Promise<void>>(),
  activateLibrary: vi.fn<(_: string) => Promise<void>>(),
  removeLibrary: vi.fn<(_: string) => Promise<void>>(),
  rescan: vi.fn<() => Promise<void>>(),
  cancelScan: vi.fn<() => Promise<boolean>>(),
  dismissError: vi.fn<() => void>(),
  performAction: vi.fn<(_: Asset, __: import("./types").AssetAction) => Promise<boolean>>(),
  listPrograms: vi.fn<ReturnType<typeof useLibrary>["listPrograms"]>(),
  copyFiles: vi.fn<ReturnType<typeof useLibrary>["copyFiles"]>(async () => true),
  dragOut: vi.fn<ReturnType<typeof useLibrary>["dragOut"]>(async () => true), openWith: vi.fn<ReturnType<typeof useLibrary>["openWith"]>(),
  chooseProgram: vi.fn<ReturnType<typeof useLibrary>["chooseProgram"]>(),
  validateMetadata: vi.fn<() => Promise<boolean>>(),
  exportMetadata: vi.fn<() => Promise<boolean>>(),
  getReconnectTargets: vi.fn<(_: Asset) => Promise<Asset[] | StaleRefreshed | null>>(),
  reconnectAsset: vi.fn<(_: Asset, __: Asset) => Promise<boolean | StaleRefreshed>>(),
  removeMissingEntry: vi.fn<(_: Asset) => Promise<boolean | StaleRefreshed>>(),
  undoBackupImport: vi.fn<ReturnType<typeof useLibrary>["undoBackupImport"]>(),
  undoDelete: vi.fn<ReturnType<typeof useLibrary>["undoDelete"]>(),
  findDuplicates: vi.fn<ReturnType<typeof useLibrary>["findDuplicates"]>(),
  cancelFindDuplicates: vi.fn<() => void>(),
  deleteAssets: vi.fn<(_: Asset[], onDeleted?: import("./useLibrary").AssetsDeleted, staying?: import("./useLibrary").StayingCopies) => Promise<boolean | "nothing-moved" | import("./useLibrary").StaleRefreshed>>(),
  renameAssets: vi.fn<ReturnType<typeof useLibrary>["renameAssets"]>(),
  moveAssets: vi.fn<(_: Asset[], __: string, ___: OnMoved) => Promise<import("./useLibrary").AssetMoveOutcome>>(),
  listMoveFolders: vi.fn<ReturnType<typeof useLibrary>["listMoveFolders"]>(),
  createMoveFolder: vi.fn<ReturnType<typeof useLibrary>["createMoveFolder"]>(),
  moveToLibrary: vi.fn<ReturnType<typeof useLibrary>["moveToLibrary"]>(),
  undoLibraryMove: vi.fn<ReturnType<typeof useLibrary>["undoLibraryMove"]>(),
  stopLibraryMove: vi.fn<() => void>(),
  chooseFiles: vi.fn<ReturnType<typeof useLibrary>["chooseFiles"]>(async () => null),
  pasteFiles: vi.fn<ReturnType<typeof useLibrary>["pasteFiles"]>(async () => "none"),
  waitForUnpacking: vi.fn<ReturnType<typeof useLibrary>["waitForUnpacking"]>(),
  previewDrop: vi.fn<ReturnType<typeof useLibrary>["previewDrop"]>(),
  addDropped: vi.fn<ReturnType<typeof useLibrary>["addDropped"]>(),
  createFolder: vi.fn<(_: Asset, __: string) => Promise<import("./useLibrary").NewFolderOutcome>>(),
  previewAsset: vi.fn<(_: Asset) => Promise<import("./types").PreviewResult | null>>(),
  previewModel: vi.fn<(_: Asset) => Promise<import("./modelMesh").ModelMesh | null>>(),
  previewPdf: vi.fn<(_: Asset) => Promise<ArrayBuffer | null>>(),
  readZipNames: vi.fn<(libraryId: string, assetIds: string[]) => Promise<import("./zipSearch").ZipNames[]>>(async () => []),
  previewZip: vi.fn<(_: Asset) => Promise<import("./zipContents").ZipContents | null>>(async () => null),
  previewModelFacts: vi.fn<(_: Asset) => Promise<import("./modelFacts").ModelFacts | null>>(async () => null),
  previewPrint: vi.fn<(_: Asset) => Promise<import("./printFacts").PrintFacts | null>>(async () => null),
  fileSource: vi.fn<(_: Asset) => Promise<import("./types").FileSource | null>>(async () => null),
  previewZipItem: vi.fn<(_: Asset, inside: string) => Promise<import("./zipContents").ZipItem | null>>(async () => null),
  previewDocument: vi.fn<(_: Asset) => Promise<import("./documentPreview").DocumentPreview | null>>(),
  previewVideo: vi.fn<(_: Asset) => Promise<import("./videoSource").VideoSource | null>>(),
  previewSubtitles: vi.fn(async () => null),
  previewInsideSubtitles: vi.fn(async () => null),
  previewTagRename: vi.fn<(_: import("./useLibrary").RenamePreviewInput) => Promise<import("./useLibrary").RenamePreviewResult>>(),
  cancelTagRenamePreview: vi.fn<() => Promise<boolean>>(),
  previewBackupImport: vi.fn<() => Promise<import("./useLibrary").BackupImportPreviewResult>>(),
  cancelBackupImportPreview: vi.fn<() => Promise<void>>(),
  applyBackupImport: vi.fn<(_: string) => Promise<import("./useLibrary").BackupImportApplyResult>>(),
  undoTagRename: vi.fn<ReturnType<typeof import("./useLibrary").useLibrary>["undoTagRename"]>(),
  applyTagRename: vi.fn<(_: string, __: import("./useLibrary").ActiveQueryBinding, ___?: import("./useLibrary").TagsRenamed) => Promise<import("./useLibrary").RenameApplyHookResult>>(),
};

function setLibraryResult(overrides: Partial<{
  state: LibraryState;
  library: LibrarySummary | null;
  assets: Asset[];
  issues: ScanIssue[];
  loading: boolean;
  scanning: boolean;
  scanStopped: boolean;
  earlierRows: import("./useLibrary").EarlierRows | null;
  progress: number;
  error: { message: string; path: string | null; details: string | null } | null;
  isDesktop: boolean;
  editingAssetId: string | null;
  editingNotesAssetId: string | null;
  bulkEditing: boolean;
  savingSearch: boolean;
  savedSearches: import("./types").SavedSearch[];
  pinnedCategories: string[];
  actionBusy: boolean;
  recoveryBusy: boolean;
  validation: import("./types").ValidationReport | null;
  exportResult: import("./types").ExportResult | null;
  theme: import("./themes").AppTheme;
  savingTheme: boolean;
  setTheme: (theme: import("./themes").AppTheme) => Promise<boolean>;
  renamePreviewing: boolean;
  renameApplying: boolean;
  renameProgress: number;
  importPreviewing: boolean;
  importApplying: boolean;
  importProgress: number;
  cancelBackgroundRefresh: () => Promise<void>;
  liveStatus: "live" | "polling";
  liveReason: import("./types").WatchDegradeReason | null;
  paused: boolean;
  refreshProblem: string | null;
  refreshHeld: boolean;
  cleanupNotice: import("./cleanupNotice").CleanupNotice | null;
}> = {}) {
  vi.mocked(useLibrary).mockReturnValue({
    state: libraryState,
    library,
    assets,
    issues: [],
    loading: false,
    scanning: false,
    scanStopped: false,
    earlierRows: null,
    progress: 0,
    error: null,
    chooseLibrary: actions.chooseLibrary,
    activateLibrary: actions.activateLibrary,
    removeLibrary: actions.removeLibrary,
    rescan: actions.rescan,
    cancelScan: actions.cancelScan,
    dismissError: actions.dismissError,
    editTags: actions.editTags,
    editNotes: actions.editNotes,
    restoreNotes: actions.restoreNotes,
    editingNotesAssetId: null,
    bulkEditTags: actions.bulkEditTags,
    changeTags: actions.changeTags, changeNotes: actions.changeNotes,
    bulkEditing: false,
    savedSearches: [],
    pinnedCategories: [],
    cleanupNotice: null,
    setCategoryPinned: actions.setCategoryPinned,
    savingSearch: false,
    saveSearch: actions.saveSearch,
    deleteSearch: actions.deleteSearch,
    performAction: actions.performAction, listPrograms: actions.listPrograms, dragOut: actions.dragOut, copyFiles: actions.copyFiles, openWith: actions.openWith, chooseProgram: actions.chooseProgram,
    actionBusy: false,
    validateMetadata: actions.validateMetadata,
    validation: null,
    exportMetadata: actions.exportMetadata,
    exportResult: null,
    getReconnectTargets: actions.getReconnectTargets,
    reconnectAsset: actions.reconnectAsset,
    removeMissingEntry: actions.removeMissingEntry,
    findDuplicates: actions.findDuplicates,
    cancelFindDuplicates: actions.cancelFindDuplicates,
    deleteAssets: actions.deleteAssets,
    undoDelete: actions.undoDelete,
    undoBackupImport: actions.undoBackupImport,
    previewAsset: actions.previewAsset,
    previewModel: actions.previewModel,
    previewPdf: actions.previewPdf,
    previewDocument: actions.previewDocument,
    readZipNames: actions.readZipNames,
    previewZip: actions.previewZip,
    previewZipItem: actions.previewZipItem,
    previewModelFacts: actions.previewModelFacts,
    previewPrint: actions.previewPrint,
    fileSource: actions.fileSource,
    previewVideo: actions.previewVideo,
    previewSubtitles: actions.previewSubtitles,
    previewInsideSubtitles: actions.previewInsideSubtitles,
    thumbnails: thumbnailApi,
    theme: "workshop",
    savingTheme: false,
    setTheme: actions.setTheme,
    savingUsage: false,
    setUsageConsent: vi.fn<(_: "granted" | "declined") => Promise<import("./types").UsageConsentResult>>().mockResolvedValue({ status: "saved" }),
    trackUsage: vi.fn<(_: import("./usage").UsageEvent) => void>(),
    deleting: false,
    renameAssets: actions.renameAssets,
    moveAssets: actions.moveAssets,
    listMoveFolders: actions.listMoveFolders,
    createMoveFolder: actions.createMoveFolder,
    moveToLibrary: actions.moveToLibrary,
    undoLibraryMove: actions.undoLibraryMove,
    stopLibraryMove: actions.stopLibraryMove,
    chooseFiles: actions.chooseFiles,
    pasteFiles: actions.pasteFiles,
    waitForUnpacking: actions.waitForUnpacking,
    previewDrop: actions.previewDrop,
    addDropped: actions.addDropped,
    createFolder: actions.createFolder,
    moving: false,
    recoveryBusy: false,
    editingAssetId: null,
    isDesktop: true,
    previewTagRename: actions.previewTagRename,
    cancelTagRenamePreview: actions.cancelTagRenamePreview,
    previewBackupImport: actions.previewBackupImport,
    cancelBackupImportPreview: actions.cancelBackupImportPreview,
    applyBackupImport: actions.applyBackupImport,
    importPreviewing: false,
    importApplying: false,
    importProgress: 0,
    applyTagRename: actions.applyTagRename,
    undoTagRename: actions.undoTagRename,
    renamePreviewing: false,
    renameApplying: false,
    renameProgress: 0,
    setRefreshBlocked: vi.fn(),
    setGetRefreshBlocked: vi.fn(),
    setRefreshVisible: vi.fn(),
    notifyRefreshFocus: vi.fn(),
    cancelBackgroundRefresh: vi.fn().mockResolvedValue(undefined),
    liveStatus: "live",
    liveReason: null,
    paused: false,
    refreshProblem: null,
    refreshHeld: false,
    ...overrides,
  });
}

function assetRows() {
  return within(screen.getByRole("table")).getAllByRole("row").slice(1);
}

function chooseFilter(label: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAppVersion).mockResolvedValue("Version 0.2.0");
  vi.mocked(appUpdatesModule.checkForUpdates).mockResolvedValue({ status: "disabled", reason: "Disabled in test default" });
  vi.mocked(appUpdatesModule.installUpdate).mockResolvedValue();
  actions.setTheme.mockResolvedValue(true);
  actions.previewAsset.mockResolvedValue({ kind: "unsupported", content: null, mimeType: null, truncated: false, message: "No preview available." });
  actions.previewModel.mockResolvedValue(null);
  setLibraryResult();
});

describe("scanned library UI", () => {
  it("shows the runtime app version in the persistent topbar", async () => {
    render(<App />);
    expect(await screen.findByText("Version 0.2.0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByText("Version 0.2.0")).toBeTruthy();
  });

  it("restores a remembered arrangement and reports the current one for saving", async () => {
    render(<App />);
    const saved = JSON.parse(readFileSync(resolve("fixtures/layout-prefs.json"), "utf8"));
    await act(async () => { vi.mocked(useRememberedLayout).mock.lastCall![1](saved); });
    expect(vi.mocked(useRememberedLayout).mock.lastCall![0]).toEqual(saved);
    expect(screen.getByRole("button", { name: "Cards" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(vi.mocked(useRememberedLayout).mock.lastCall![0]).toEqual({ ...saved, layout: "list" });
    expect(screen.queryByRole("columnheader", { name: "Path" })).toBeNull();
  });

  it("shows the development fallback in browser preview", async () => {
    vi.mocked(getAppVersion).mockResolvedValue(DEVELOPMENT_VERSION);
    setLibraryResult({ isDesktop: false });
    render(<App />);
    expect(await screen.findByText(DEVELOPMENT_VERSION)).toBeTruthy();
  });

  it("shows labeled theme picker in topbar, including with collapsed sidebar and no library", async () => {
    setLibraryResult({ state: { libraries: [], activeLibraryId: null }, library: null, assets: [] });
    render(<App />);
    const trigger = screen.getByRole<HTMLButtonElement>("button", { name: "Color theme" });
    expect(trigger.textContent).toContain("Workshop");
    expect(trigger.disabled).toBe(false);
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Color theme choices" });
    const group = within(dialog).getByRole("group", { name: "Color themes" });
    expect(within(group).getAllByRole("button")).toHaveLength(20);
    expect(within(group).getByRole("button", { name: "Workshop, light" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(group).getByRole("button", { name: "Coral, light" }));
    expect(actions.setTheme).toHaveBeenCalledWith("coral");
    expect(trigger.textContent).toContain("Workshop");
    expect(screen.getByRole("dialog", { name: "Color theme choices" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("button", { name: "Color theme" })).toBeTruthy();
  });

  it("disables theme persistence in browser preview and while theme save is pending", () => {
    setLibraryResult({ state: { libraries: [], activeLibraryId: null }, library: null, assets: [], isDesktop: false });
    const { rerender } = render(<App />);
    const browserTrigger = screen.getByRole<HTMLButtonElement>("button", { name: "Color theme" });
    expect(browserTrigger.getAttribute("aria-disabled")).toBe("true");
    expect(browserTrigger.disabled).toBe(false);
    expect(browserTrigger.title).toBe("Theme setting unavailable");
    browserTrigger.focus();
    expect(document.activeElement).toBe(browserTrigger);
    fireEvent.click(browserTrigger);
    expect(screen.queryByRole("dialog", { name: "Color theme choices" })).toBeNull();
    expect(actions.setTheme).not.toHaveBeenCalled();

    setLibraryResult({ savingTheme: true });
    rerender(<App />);
    const savingTrigger = screen.getByRole<HTMLButtonElement>("button", { name: "Color theme" });
    expect(savingTrigger.getAttribute("aria-disabled")).toBe("true");
    expect(savingTrigger.disabled).toBe(false);
    fireEvent.click(savingTrigger);
    expect(screen.queryByRole("dialog", { name: "Color theme choices" })).toBeNull();
    expect(actions.setTheme).not.toHaveBeenCalled();
    expect(screen.getAllByRole("status").some((status) => status.textContent?.includes("Saving theme"))).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Rescan$/ }).disabled).toBe(true);
  });

  it("filters filename text entered with native smart quotes", () => {
    render(<App />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: '“Gear"' } });
    expect(assetRows().map((row) => row.getAttribute("title"))).toEqual(["Gear.stl"]);
  });

  it("keeps smart-quoted text required in Any mode", () => {
    setLibraryResult({ assets: [{ ...assets[0], tags: ["category:gear", "favorite"] }, assets[1]] });
    render(<App />);
    const sidebar = within(screen.getByRole("complementary", { name: "Library navigation" }));
    fireEvent.click(sidebar.getByRole("button", { name: "gear1" }));
    fireEvent.click(sidebar.getByRole("button", { name: "favorite1" }));
    chooseFilter("Required tag match", "Any tag");
    fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: '“Missing Phrase"' } });
    expect(assetRows()).toEqual([]);
  });

  it("keeps folder, query, selection and applies committed theme tokens without unrelated actions", () => {
    const root: Asset = { id: "root", name: "Workshop", relativePath: ".", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    const folder: Asset = { ...assets[1], id: "folder", relativePath: "Models" };
    const nested = { ...assets[0], id: "gear", relativePath: "Models/Gear.stl", tags: ["favorite"] };
    setLibraryResult({ assets: [root, folder, nested] });
    const { rerender } = render(<App />);
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
    const search = screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
    fireEvent.change(search, { target: { value: "Gear" } });
    const row = assetRows()[0];
    fireEvent.click(row);
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toContain("Models");
    expect(search.value).toBe("Gear");
    expect(row.getAttribute("aria-selected")).toBe("true");

    const trigger = screen.getByRole<HTMLButtonElement>("button", { name: "Color theme" });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Color theme choices" });
    const option = within(dialog).getByRole("button", { name: "Aurora, dark" });
    fireEvent.click(option);
    expect(actions.setTheme).toHaveBeenCalledWith("aurora");
    expect(option.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getAllByRole("status").some((status) => status.textContent?.includes("Saving Aurora"))).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Rescan$/ }).disabled).toBe(false);

    setLibraryResult({ assets: [root, folder, nested], theme: "aurora", loading: false });
    rerender(<App />);

    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toContain("Models");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("Gear");
    expect(assetRows()[0].getAttribute("aria-selected")).toBe("true");
    expect(document.documentElement.dataset.theme).toBe("aurora");
    expect(document.documentElement.style.getPropertyValue("--floor")).toBe(themePalettes.aurora.floor);
    expect(document.documentElement.style.getPropertyValue("--paper")).toBe(themePalettes.aurora.paper);
    expect(document.documentElement.style.getPropertyValue("--theme-mode")).toBe("dark");
    expect(dialog.parentElement).toBe(document.body);
    expect(screen.getByRole("dialog", { name: "Color theme choices" })).toBe(dialog);
    expect(actions.rescan).not.toHaveBeenCalled();
    expect(actions.editTags).not.toHaveBeenCalled();
    expect(actions.deleteAssets).not.toHaveBeenCalled();
    expect(actions.exportMetadata).not.toHaveBeenCalled();
  });

  it("preserves popover focus through committed parent rerender", () => {
    const { rerender } = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Color theme" }));
    const dialog = screen.getByRole("dialog", { name: "Color theme choices" });
    const aurora = within(dialog).getByRole("button", { name: "Aurora, dark" });
    aurora.focus();
    fireEvent.click(aurora);
    setLibraryResult({ theme: "aurora" });
    rerender(<App />);
    expect(screen.getByRole("dialog", { name: "Color theme choices" })).toBe(dialog);
    expect(screen.getByRole("button", { name: "Aurora, dark" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Color theme" }).textContent).toContain("Aurora");
    expect(document.activeElement).toBe(aurora);
  });

  it("prevents duplicate save while pending and makes same-current tile a no-op", async () => {
    let resolve: ((result: boolean) => void) | undefined;
    actions.setTheme.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Color theme" }));
    const dialog = screen.getByRole("dialog", { name: "Color theme choices" });
    const aurora = within(dialog).getByRole("button", { name: "Aurora, dark" });
    fireEvent.click(aurora);
    fireEvent.click(aurora);
    expect(actions.setTheme).toHaveBeenCalledTimes(1);
    expect(aurora.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Workshop, light" }));
    expect(actions.setTheme).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve?.(true);
      await Promise.resolve();
    });
    expect(screen.queryByText("Saving Aurora")).toBeNull();
  });

  it("uses global theme persistence error only and keeps committed selection", async () => {
    const failure = { message: "Theme setting could not be saved", path: null, details: null };
    actions.setTheme.mockResolvedValueOnce(false);
    setLibraryResult({ error: failure });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Color theme" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Color theme choices" })).getByRole("button", { name: "Aurora, dark" }));
    expect((await screen.findByRole("alert")).textContent).toContain(failure.message);
    expect(within(screen.getByRole("dialog", { name: "Color theme choices" })).getByRole("button", { name: "Workshop, light" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(failure.message, { selector: ".dialog-error" })).toBeNull();
  });

  it("keeps picker enabled with no library and dismisses choices", () => {
    setLibraryResult({ state: { libraries: [], activeLibraryId: null }, library: null, assets: [] });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Color theme" }));
    expect(screen.getByRole("dialog", { name: "Color theme choices" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close theme choices" }));
    expect(screen.queryByRole("dialog", { name: "Color theme choices" })).toBeNull();
    expect((screen.getByRole("button", { name: "Color theme" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows only immediate child files and folders, never recursive descendants at root", () => {
    const folder: Asset = { id: "folder", name: "Models", relativePath: "Models", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    const nested: Asset = { ...assets[0], id: "nested", relativePath: "Models/Nested.stl", name: "Nested.stl" };
    const root: Asset = { id: "root", name: "Workshop", relativePath: ".", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    setLibraryResult({ assets: [root, folder, nested] });
    render(<App />);
    expect(assetRows()).toHaveLength(1);
    expect(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" })).toBeTruthy();
    expect(within(screen.getByRole("table")).queryByText("Nested.stl")).toBeNull();
  });
  it("navigates double-clicked folders, restores parent filter, and scopes saved query rows", () => {
    const root: Asset = { id: "root", name: "Workshop", relativePath: ".", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    const folder: Asset = { id: "folder", name: "Models", relativePath: "Models", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    const directGear: Asset = { ...assets[0], id: "gear", name: "DirectGear.stl", relativePath: "Gear.stl" };
    const nestedGear: Asset = { ...assets[0], id: "nested-gear", name: "Gear.stl", relativePath: "Models/Gear.stl" };
    const nestedFolder: Asset = { ...folder, id: "nested-folder", name: "Parts", relativePath: "Models/Parts" };
    const deepFile: Asset = { ...assets[0], id: "deep", name: "Deep.stl", relativePath: "Models/Parts/Deep.stl" };
    const saved: import("./types").SavedSearch = { id: "saved-nested", libraryId: library.id, name: "Nested gear", filters: { query: '"Gear.stl"', view: "all", matchMode: "all", kind: "file" } };
    setLibraryResult({ assets: [root, folder, directGear, nestedGear, nestedFolder, deepFile], savedSearches: [saved] });
    render(<App />);
    expect(assetRows()).toHaveLength(2);
    expect(within(screen.getByRole("table")).getByText("DirectGear.stl")).toBeTruthy();
    expect(within(screen.getByRole("table")).queryByText("Gear.stl", { selector: ".name-content span" })).toBeNull();
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toContain("Models");
    expect(screen.getByRole("button", { name: "Go up one folder" })).toBeTruthy();
    expect(assetRows()).toHaveLength(2);
    expect(within(screen.getByRole("table")).getByText("Gear.stl", { selector: ".name-content span" })).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("Parts", { selector: ".folder-name" })).toBeTruthy();
    expect(within(screen.getByRole("table")).queryByText("Deep.stl")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Nested gear/ }));
    expect(assetRows()).toHaveLength(1);
    expect(within(screen.getByRole("table")).getByText("Gear.stl", { selector: ".name-content span" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(assetRows()).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Go up one folder" }));
    expect(assetRows()).toHaveLength(2);
    expect(within(screen.getByRole("table")).queryByText("Gear.stl", { selector: ".name-content span" })).toBeNull();
  });
  describe("filters across folder navigation", () => {
    // A folder found by its tag used to open empty: the tag filter kept applying to its untagged contents.
    const kitFolder: Asset = { id: "kit", name: "Models", relativePath: "Models", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: ["kit"], status: "ready" };
    const otherFolder: Asset = { ...kitFolder, id: "other", name: "Other", relativePath: "Other", tags: [], status: "untagged" };
    const nestedFile: Asset = { ...assets[0], id: "nested-gear", name: "Gear.stl", relativePath: "Models/Gear.stl", tags: [], status: "untagged" };
    const partsFolder: Asset = { ...kitFolder, id: "parts", name: "Parts", relativePath: "Models/Parts", tags: ["parts"] };
    const deepFile: Asset = { ...assets[0], id: "deep", name: "Deep.stl", relativePath: "Models/Parts/Deep.stl", tags: [], status: "untagged" };
    const search = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
    const rowNames = () => assetRows().map((row) => within(row).getAllByText(/./)[0].textContent);
    const open = (name: string) => fireEvent.doubleClick(within(screen.getByRole("table")).getByText(name, { selector: ".folder-name" }));
    const crumb = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Folder path" })).getByRole("button", { name }));

    beforeEach(() => { setLibraryResult({ assets: [kitFolder, otherFolder, nestedFile, partsFolder, deepFile] }); });

    const sidebarTag = (name: string) => within(screen.getByRole("complementary", { name: "Library navigation" })).getByRole("button", { name });
    const checked = (name: string) => sidebarTag(name).getAttribute("aria-pressed") === "true";
    const clearFilters = () => screen.queryByRole("button", { name: "Clear filters" });

    it("opens a folder found by its tag with its contents shown and no filter applied", () => {
      render(<App />);
      fireEvent.click(sidebarTag("kit1"));
      expect(rowNames()).toEqual(["Models"]);
      open("Models");
      expect(search().value).toBe("");
      expect(clearFilters()).toBeNull();
      expect(rowNames().sort()).toEqual(["Gear.stl", "Parts"]);
    });

    it("brings the filter back when going up to the folder it was set in", () => {
      render(<App />);
      fireEvent.click(sidebarTag("kit1"));
      fireEvent.change(search(), { target: { value: "mod" } });
      open("Models");
      expect(search().value).toBe("");
      fireEvent.click(screen.getByRole("button", { name: "Go up one folder" }));
      expect(search().value).toBe("mod");
      expect(checked("kit1")).toBe(true);
      expect(rowNames()).toEqual(["Models"]);
    });

    it("restores the view, match mode and kind with the query", () => {
      const saved: import("./types").SavedSearch = { id: "kit-folders", libraryId: library.id, name: "Kit folders", filters: { query: "kit", view: "all", matchMode: "any", kind: "folder" } };
      setLibraryResult({ assets: [kitFolder, otherFolder, nestedFile, partsFolder, deepFile], savedSearches: [saved] });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /Kit folders/ }));
      open("Models");
      expect(clearFilters()).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Go up one folder" }));
      expect(checked("kit1")).toBe(true);
      // One required tag: the match menu is hidden, and the restored Any mode still counts as a filter.
      expect(screen.queryByRole("combobox", { name: "Required tag match" })).toBeNull();
      expect(clearFilters()).not.toBeNull();
      expect(screen.getByRole("combobox", { name: "Asset kind" }).textContent).toContain("Folders");
      expect(rowNames()).toEqual(["Models"]);
    });

    it("restores the right level from a breadcrumb two levels down, and opens the level in between unfiltered", () => {
      render(<App />);
      fireEvent.click(sidebarTag("kit1"));
      open("Models");
      fireEvent.click(sidebarTag("parts1"));
      expect(rowNames()).toEqual(["Parts"]);
      open("Parts");
      expect(clearFilters()).toBeNull();
      expect(rowNames()).toEqual(["Deep.stl"]);
      crumb("Library");
      expect(checked("kit1")).toBe(true);
      expect(rowNames()).toEqual(["Models"]);
      open("Models");
      expect(checked("parts1")).toBe(false);
      expect(rowNames().sort()).toEqual(["Gear.stl", "Parts"]);
    });

    it("keeps a filter set inside a folder while staying there", () => {
      render(<App />);
      open("Models");
      fireEvent.click(sidebarTag("parts1"));
      expect(rowNames()).toEqual(["Parts"]);
      fireEvent.click(screen.getByRole("button", { name: "Go up one folder" }));
      expect(clearFilters()).toBeNull();
      expect(rowNames().sort()).toEqual(["Models", "Other"]);
    });

    it("forgets remembered filters when the library changes", () => {
      const { rerender } = render(<App />);
      fireEvent.click(sidebarTag("kit1"));
      open("Models");
      setLibraryResult({ library: secondLibrary, assets: [] });
      rerender(<App />);
      setLibraryResult({ assets: [kitFolder, otherFolder, nestedFile, partsFolder, deepFile] });
      rerender(<App />);
      open("Models");
      fireEvent.click(screen.getByRole("button", { name: "Go up one folder" }));
      expect(clearFilters()).toBeNull();
      expect(rowNames().sort()).toEqual(["Models", "Other"]);
    });
  });

  describe("name search", () => {
    const flexi: Asset = { ...assets[0], id: "flexi", name: "Flexi Dragon.stl", relativePath: "Flexi Dragon.stl", tags: ["favorite", "printed"], status: "ready" };
    const cat: Asset = { ...assets[0], id: "cat", name: "Flexi Cat.stl", relativePath: "Flexi Cat.stl", tags: [], status: "untagged" };
    const sidebar = () => screen.getByRole("complementary", { name: "Library navigation" });
    const box = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
    const tag = (name: string) => within(sidebar()).getByRole("button", { name });
    const rowIds = () => assetRows().map((row) => row.getAttribute("data-asset-id"));

    beforeEach(() => { setLibraryResult({ assets: [flexi, cat] }); });

    it("searches names, every word in any order, and keeps tags out of the box", () => {
      render(<App />);
      expect(box().placeholder).toBe("Search names and notes");
      fireEvent.change(box(), { target: { value: "dragon flexi" } });
      expect(rowIds()).toEqual(["flexi"]);
      fireEvent.change(box(), { target: { value: "flexi" } });
      expect(rowIds().sort()).toEqual(["cat", "flexi"]);
      fireEvent.click(tag("favorite1"));
      expect(box().value).toBe("flexi");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("true");
      expect(rowIds()).toEqual(["flexi"]);
    });

    it("clears only the name text from the box, and every filter from Clear filters", () => {
      render(<App />);
      expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
      fireEvent.click(tag("favorite1"));
      fireEvent.change(box(), { target: { value: "dragon" } });
      fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
      expect(box().value).toBe("");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("true");
      fireEvent.change(box(), { target: { value: "dragon" } });
      fireEvent.click(tag("printed1"));
      chooseFilter("Required tag match", "Any tag");
      chooseFilter("Asset kind", "Files");
      fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
      expect(box().value).toBe("");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("false");
      expect(screen.queryByRole("combobox", { name: "Required tag match" })).toBeNull();
      expect(screen.getByRole("combobox", { name: "Asset kind" }).textContent).toBe("Files & folders");
      expect(rowIds().sort()).toEqual(["cat", "flexi"]);
      // Requiring two tags again shows the menu, reset to All tags.
      fireEvent.click(tag("favorite1"));
      fireEvent.click(tag("printed1"));
      expect(screen.getByRole("combobox", { name: "Required tag match" }).textContent).toBe("All tags");
    });

    it("shows the match menu only while two or more tags are required, and keeps its choice while hidden", () => {
      render(<App />);
      const match = () => screen.queryByRole("combobox", { name: "Required tag match" });
      expect(match()).toBeNull();
      fireEvent.click(tag("favorite1"));
      expect(match()).toBeNull();
      fireEvent.click(tag("printed1"));
      expect(match()).not.toBeNull();
      chooseFilter("Required tag match", "Any tag");
      fireEvent.click(tag("printed1"));
      expect(match()).toBeNull();
      // Excluded tags and name text never count.
      fireEvent.change(box(), { target: { value: "dragon" } });
      expect(match()).toBeNull();
      fireEvent.click(tag("printed1"));
      expect(match()?.textContent).toBe("Any tag");
    });

    it("shows no filter line under the search; the sidebar and the box show the filters", () => {
      render(<App />);
      fireEvent.click(tag("favorite1"));
      expect(document.querySelector(".active-query")).toBeNull();
    });

    it("excludes a tag from its right-click menu and stops excluding it the same way", () => {
      render(<App />);
      fireEvent.contextMenu(tag("favorite1"));
      fireEvent.click(within(screen.getByRole("menu", { name: "Actions for tag favorite" })).getByRole("menuitem", { name: "Exclude tag favorite" }));
      expect(screen.queryByRole("menu")).toBeNull();
      expect(tag("favorite1").classList.contains("tag-nav-excluded")).toBe(true);
      expect(rowIds()).toEqual(["cat"]);
      fireEvent.contextMenu(tag("favorite1"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Stop excluding tag favorite" }));
      expect(tag("favorite1").classList.contains("tag-nav-excluded")).toBe(false);
      expect(rowIds().sort()).toEqual(["cat", "flexi"]);
    });

    it("lists a tag the search uses even when nothing in the folder has it, so it can be turned off", () => {
      const saved: import("./types").SavedSearch = { id: "printed", libraryId: library.id, name: "Printed", filters: { query: "status:printed", view: "all", matchMode: "all", kind: "all" } };
      setLibraryResult({ assets: [{ ...flexi, tags: ["favorite"] }, cat], savedSearches: [saved] });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /Printed/ }));
      expect(rowIds()).toEqual([]);
      const printed = tag("printed0");
      expect(printed.getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(printed);
      expect(rowIds().sort()).toEqual(["cat", "flexi"]);
      expect(within(sidebar()).queryByRole("button", { name: "printed0" })).toBeNull();
    });

    it("checks a tag stored with spaces or capitals in place, without listing it twice", () => {
      setLibraryResult({ assets: [{ ...flexi, tags: [" Mixed:Case "] }, cat] });
      render(<App />);
      fireEvent.click(tag("Case1"));
      expect(tag("Case1").getAttribute("aria-pressed")).toBe("true");
      expect(within(sidebar()).queryByRole("button", { name: "case0" })).toBeNull();
      expect(rowIds()).toEqual(["flexi"]);
    });

    it("offers to move saved searches with folder paths to name text", async () => {
      const old: import("./types").SavedSearch = { id: "old", libraryId: library.id, name: "Old gear", filters: { query: 'favorite "Models/Gear"', view: "all", matchMode: "any", kind: "file" } };
      const plain: import("./types").SavedSearch = { id: "plain", libraryId: library.id, name: "Plain", filters: { query: '"gear"', view: "all", matchMode: "all", kind: "all" } };
      actions.saveSearch.mockResolvedValue(true);
      setLibraryResult({ assets: [flexi, cat], savedSearches: [old, plain] });
      render(<App />);
      const notice = within(sidebar()).getByRole("status", { name: "Saved searches with folder paths" });
      expect(notice.textContent).toContain("1 saved search looks for folder paths. Search now looks in names and notes only.");
      await act(async () => { fireEvent.click(within(notice).getByRole("button", { name: "Update to names" })); });
      expect(actions.saveSearch).toHaveBeenCalledTimes(1);
      expect(actions.saveSearch).toHaveBeenCalledWith("Old gear", { query: 'favorite "Gear"', view: "all", matchMode: "any", kind: "file" }, "old");
    });

    it("finds notes, shows the place, and follows a saved edit", () => {
      const noted = { ...cat, notes: "Printed in PETG" };
      setLibraryResult({ assets: [flexi, noted] });
      const view = render(<App />);
      fireEvent.change(box(), { target: { value: "cat petg" } });
      expect(rowIds()).toEqual(["cat"]);
      expect(assetRows()[0].querySelector(".name-notes")!.textContent).toBe("Notes: …PETG");
      expect(assetRows()[0].querySelector("mark")!.textContent).toBe("PETG");
      fireEvent.change(box(), { target: { value: "cat" } });
      expect(assetRows()[0].querySelector(".name-notes")).toBeNull();
      fireEvent.change(box(), { target: { value: "petg" } });
      setLibraryResult({ assets: [{ ...flexi, notes: "petg too" }, { ...cat, notes: "PLA" }] });
      view.rerender(<App />);
      expect(rowIds()).toEqual(["flexi"]);
    });

    it("doesn't take text with a slash that notes hold for a folder path, and waits for the scan", () => {
      const ratio: import("./types").SavedSearch = { id: "ratio", libraryId: library.id, name: "Ratio", filters: { query: '"0.2/0.4"', view: "all", matchMode: "all", kind: "all" } };
      const offer = () => within(sidebar()).queryByRole("status", { name: "Saved searches with folder paths" });
      setLibraryResult({ assets: [flexi, { ...cat, notes: "nozzle 0.2/0.4" }], savedSearches: [ratio] });
      const view = render(<App />);
      expect(offer()).toBeNull();
      setLibraryResult({ assets: [flexi, cat], savedSearches: [ratio], scanning: true });
      view.rerender(<App />);
      expect(offer()).toBeNull();
      setLibraryResult({ assets: [flexi, cat], savedSearches: [ratio] });
      view.rerender(<App />);
      expect(offer()).not.toBeNull();
    });

    it("hides the migration offer for the session when declined", () => {
      const old: import("./types").SavedSearch = { id: "old", libraryId: library.id, name: "Old gear", filters: { query: '"Models/Gear"', view: "all", matchMode: "all", kind: "all" } };
      setLibraryResult({ assets: [flexi, cat], savedSearches: [old] });
      render(<App />);
      fireEvent.click(within(sidebar()).getByRole("button", { name: "Not now" }));
      expect(within(sidebar()).queryByRole("status", { name: "Saved searches with folder paths" })).toBeNull();
      expect(actions.saveSearch).not.toHaveBeenCalled();
    });
  });

  describe("sidebar tag groups", () => {
    const pla: Asset = { ...assets[0], id: "pla", name: "Pla.stl", relativePath: "Pla.stl", tags: ["material:pla", "favorite"], status: "ready" };
    const petg: Asset = { ...assets[0], id: "petg", name: "Petg.stl", relativePath: "Petg.stl", tags: ["material:petg", "status:printed"], status: "ready" };
    const sidebar = () => screen.getByRole("complementary", { name: "Library navigation" });
    const search = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
    const header = (group: string) => [...sidebar().querySelectorAll<HTMLButtonElement>(".group-toggle")].find((button) => button.querySelector("span")?.textContent === group)!;
    const shownTags = () => [...sidebar().querySelectorAll(".tag-nav")].map((button) => button.textContent);

    beforeEach(() => { setLibraryResult({ assets: [pla, petg] }); });

    it("heads each group with an expanded toggle that names the group and its item count, with no colour swatch", () => {
      // Like every count in the panel, the header counts items: one carrying two of its tags counts once.
      const both: Asset = { ...pla, id: "both", name: "Both.stl", relativePath: "Both.stl", tags: ["material:pla", "material:petg"] };
      setLibraryResult({ assets: [pla, petg, both] });
      render(<App />);
      const material = header("material");
      expect(material.getAttribute("aria-expanded")).toBe("true");
      expect(material.textContent).toBe("material3");
      // A plain tag can share its group's name, so the header carries its own accessible name.
      expect(within(sidebar()).getByRole("button", { name: "material group, 3 items" })).toBe(material);
      expect(within(sidebar()).getByRole("button", { name: "pla2" })).toBeTruthy();
      const list = document.getElementById(material.getAttribute("aria-controls")!)!;
      expect(list.getAttribute("role")).toBe("group");
      expect(list.getAttribute("aria-label")).toBe("material");
      expect(sidebar().querySelector(".group-swatch")).toBeNull();
    });

    it("collapses and expands a group on click", () => {
      render(<App />);
      fireEvent.click(header("material"));
      expect(header("material").getAttribute("aria-expanded")).toBe("false");
      expect(header("material").title).toBe("Expand material");
      expect(shownTags()).not.toContain("pla1");
      expect(shownTags()).toContain("printed1");
      fireEvent.click(header("material"));
      expect(header("material").getAttribute("aria-expanded")).toBe("true");
      expect(header("material").title).toBe("Collapse material");
      expect(shownTags()).toEqual(expect.arrayContaining(["pla1", "petg1"]));
    });

    it("keeps checked and excluded tags in view while their group is collapsed", () => {
      render(<App />);
      const tagButton = (name: string) => within(sidebar()).getByRole("button", { name });
      fireEvent.click(tagButton("pla1"));
      fireEvent.click(header("material"));
      expect(shownTags()).toContain("pla1");
      expect(shownTags()).not.toContain("petg1");
      fireEvent.click(header("material"));
      fireEvent.click(tagButton("pla1"));
      fireEvent.contextMenu(tagButton("petg1"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Exclude tag material:petg" }));
      fireEvent.click(header("material"));
      expect(shownTags()).toContain("petg1");
      expect(shownTags()).not.toContain("pla1");
      expect(search().value).toBe("");
    });

    it("opens the prefix rename menu from right-click on the header, not from a click", () => {
      render(<App />);
      fireEvent.click(header("material"));
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.contextMenu(header("material"));
      expect(within(screen.getByRole("menu", { name: "Actions for prefix group material:" })).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["List items with any material tag", "List items with no material tag", "Rename prefix group material:", "Remove all material tags from all items…", "Pin category material"]);
    });

    it("expands every group again when the library changes", () => {
      const { rerender } = render(<App />);
      fireEvent.click(header("material"));
      setLibraryResult({ library: secondLibrary, assets: [] });
      rerender(<App />);
      setLibraryResult({ assets: [pla, petg] });
      rerender(<App />);
      expect(header("material").getAttribute("aria-expanded")).toBe("true");
    });
  });

  it("keeps folder Up navigation in the catalog toolbar, outside the sidebar", () => {
    const folder: Asset = { ...assets[1], id: "folder-codes", name: "Codes", relativePath: "Codes" };
    const nested: Asset = { ...assets[0], id: "nested", name: "Example.ts", relativePath: "Codes/Example.ts" };
    setLibraryResult({ assets: [folder, nested] });
    render(<App />);
    const sidebar = screen.getByRole("complementary", { name: "Library navigation" });
    expect(within(sidebar).queryByRole("button", { name: "Go up one folder" })).toBeNull();
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Codes", { selector: ".folder-name" }));
    const catalog = screen.getByRole("region", { name: "Assets catalog" });
    expect(within(catalog).getByRole("button", { name: "Go up one folder" })).toBeTruthy();
    fireEvent.click(within(catalog).getByRole("button", { name: "Go up one folder" }));
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).not.toContain("Codes");
    expect(within(sidebar).queryByRole("button", { name: "Go up one folder" })).toBeNull();
  });
  it("returns to library root when a rescan clears all folders", () => {
    const root: Asset = { id: "root", name: "Workshop", relativePath: ".", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    const folder: Asset = { ...assets[1], id: "nested-folder", relativePath: "Models" };
    const child: Asset = { ...assets[0], id: "nested-file", relativePath: "Models/Gear.stl" };
    setLibraryResult({ assets: [root, folder, child] });
    const { rerender } = render(<App />);
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toContain("Models");
    setLibraryResult({ assets: [] });
    rerender(<App />);
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).not.toContain("Models");
    expect(assetRows()).toHaveLength(0);
  });
  it("folder Open stays in native file action context while double-click enters", () => {
    const folder: Asset = { ...assets[1], relativePath: "Models" };
    const root: Asset = { id: "root", name: "Workshop", relativePath: ".", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    const nested: Asset = { ...assets[0], id: "nested", relativePath: "Models/Nested.stl", name: "Nested.stl" };
    setLibraryResult({ assets: [root, folder, nested] });
    render(<App />);
    fireEvent.click(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(actions.performAction).toHaveBeenCalledWith(folder, "open");
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).not.toContain("Models");
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toContain("Models");
  });
  function syntheticAssets(count: number): Asset[] {
    return Array.from({ length: count }, (_, index) => ({ ...assets[0], id: `synthetic-${index}`, name: `synthetic-${String(index).padStart(6, "0")}.stl`, relativePath: `synthetic-${String(index).padStart(6, "0")}.stl` }));
  }

  it("bounds mounted rows while retaining full catalog counts and last-row access", () => {
    const catalog = syntheticAssets(500);
    setLibraryResult({ assets: catalog });
    render(<App />);
    expect(assetRows().length).toBeLessThan(80);
    expect(screen.getByText("500", { selector: ".table-footer strong" })).toBeTruthy();
    const scroll = screen.getByRole("table").parentElement!;
    fireEvent.scroll(scroll, { target: { scrollTop: 500 * 40 } });
    expect(assetRows().length).toBeLessThan(80);
    expect(within(screen.getByRole("table")).getByText(catalog[499].name, { selector: ".name-content span" })).toBeTruthy();
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText(catalog[499].name, { selector: ".name-content span" }));
    expect(actions.performAction).toHaveBeenCalledWith(catalog[499], "open");
    fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: '"synthetic-000001"' } });
    expect(assetRows()).toHaveLength(1);
    expect(within(assetRows()[0]).getByText(catalog[1].name, { selector: ".name-content span" })).toBeTruthy();
  });

  it("mounts only the current folder window, not nested descendants", () => {
    const root: Asset = { id: "root", name: "Library", relativePath: ".", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    const folder: Asset = { id: "folder", name: "Folder", relativePath: "Folder", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged" };
    const nested: Asset = { ...assets[0], id: "nested", name: "Nested.stl", relativePath: "Folder/Nested.stl" };
    const deep: Asset = { ...assets[0], id: "deep", name: "Deep.stl", relativePath: "Folder/Deep.stl" };
    setLibraryResult({ assets: [root, folder, nested, deep] });
    render(<App />);
    expect(screen.getAllByRole("row").length).toBe(2);
    expect(screen.getByText("Folder", { selector: ".folder-name" })).toBeTruthy();
    expect(screen.queryByText("Nested.stl")).toBeNull();
    fireEvent.doubleClick(screen.getByText("Folder", { selector: ".folder-name" }));
    expect(screen.getAllByRole("row").length).toBe(3);
    expect(screen.getByText("Nested.stl", { selector: ".name-content span" })).toBeTruthy();
    expect(screen.getByText("Deep.stl", { selector: ".name-content span" })).toBeTruthy();
  });

  it("preserves catalog session state across committed theme change", () => {
    const catalog = syntheticAssets(500);
    setLibraryResult({ assets: catalog });
    const { rerender } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: /^Untagged/ }));
    chooseFilter("Asset kind", "Files");
    fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
    fireEvent.click(screen.getByRole("button", { name: "Choose visible columns" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Path" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose visible columns" }));

    const scroll = screen.getByRole("table").parentElement!;
    fireEvent.scroll(scroll, { target: { scrollTop: 1200 } });
    expect(scroll.scrollTop).toBe(1200);
    expect(screen.getByRole("columnheader", { name: /^Name/ }).getAttribute("aria-sort")).toBe("descending");
    expect(screen.queryByRole("columnheader", { name: "Path" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Color theme" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Color theme choices" })).getByRole("button", { name: "Aurora, dark" }));
    expect(actions.setTheme).toHaveBeenCalledExactlyOnceWith("aurora");
    setLibraryResult({ assets: catalog, theme: "aurora" });
    rerender(<App />);

    expect(screen.getByRole("heading", { name: "Untagged" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Asset kind" }).textContent).toBe("Files");
    expect(screen.getByRole("columnheader", { name: /^Name/ }).getAttribute("aria-sort")).toBe("descending");
    expect(screen.queryByRole("columnheader", { name: "Path" })).toBeNull();
    expect(scroll.scrollTop).toBe(1200);
    expect(assetRows().length).toBeLessThan(80);
  });

  it("keeps scrolled row visible after tag data refresh and resets for sort changes", () => {
    const catalog = syntheticAssets(500);
    setLibraryResult({ assets: catalog });
    const { rerender } = render(<App />);
    const scroll = screen.getByRole("table").parentElement!;
    fireEvent.scroll(scroll, { target: { scrollTop: 500 * 40 } });
    setLibraryResult({ assets: catalog.map((asset, index) => index === 499 ? { ...asset, tags: ["favorite"], metadataRevision: "updated" } : asset) });
    rerender(<App />);
    expect(within(screen.getByRole("table")).getByText(catalog[499].name, { selector: ".name-content span" })).toBeTruthy();
    expect(scroll.scrollTop).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
    expect(scroll.scrollTop).toBe(0);
  });

  it("preserves full range selection across unmounted rows", () => {
    const catalog = syntheticAssets(500);
    setLibraryResult({ assets: catalog });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.scroll(screen.getByRole("table").parentElement!, { target: { scrollTop: 500 * 40 } });
    fireEvent.click(within(screen.getByRole("table")).getByText(catalog[499].name, { selector: ".name-content span" }), { shiftKey: true });
    expect(screen.getByText("500 items selected")).toBeTruthy();
    expect(assetRows().every((row) => row.getAttribute("aria-selected") === "true")).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Edit tags in bulk" }).disabled).toBe(false);
  });

  it("moves keyboard focus across virtual windows without selecting tag input events", () => {
    const catalog = syntheticAssets(500);
    setLibraryResult({ assets: catalog });
    render(<App />);
    const first = assetRows()[0];
    first.focus();
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement?.getAttribute("title")).toBe(catalog[499].relativePath);
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(document.activeElement?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement?.getAttribute("title")).toBe(catalog[0].relativePath);
    const input = within(assetRows()[0]).getByRole("combobox", { name: "Add tag" });
    fireEvent.keyDown(input, { key: "End" });
    expect(within(screen.getByRole("table")).getByText(catalog[0].name, { selector: ".name-content span" })).toBeTruthy();
  });
  it("applies search terms to blocked rows in Needs attention", () => {
    setLibraryResult({ assets: [{ ...assets[0], metadataState: "blocked", status: "warning" }], issues: [] });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Needs attention/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: '"not-this-file"' } });
    expect(assetRows()).toHaveLength(0);
  });
  it("shows library identity and root path only in the sidebar", () => {
    render(<App />);
    const sidebar = screen.getByRole("complementary", { name: "Library navigation" });
    const picker = within(sidebar).getByRole("combobox", { name: "Active library" });
    expect(picker.textContent).toContain("Workshop");
    expect(within(picker).getByText(library.rootPath)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Color theme" })).toBeTruthy();
    expect(screen.getAllByText(library.rootPath)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Local app; no account needed" })).toBeNull();
    const summary = screen.getByLabelText("Library summary");
    expect(within(summary).getByText("items in this folder", { exact: false })).toBeTruthy();
    expect(within(summary).getByText("Last scan")).toBeTruthy();
    expect(within(summary).queryByText("Library")).toBeNull();
    expect(within(summary).queryByText("LOCATION")).toBeNull();
  });

  it("shows one scan status and one rescan action", () => {
    setLibraryResult({ scanning: true, progress: 165539, assets: [] });
    const { rerender } = render(<App />);
    // The background refresh status region is separate and empty here.
    expect(screen.getAllByRole("status").filter((node) => !node.classList.contains("refresh-status"))).toHaveLength(1);
    expect(screen.getAllByText(`${(165539).toLocaleString()} entries visited`)).toHaveLength(1);
    expect(screen.getAllByText("Scanning library…")).toHaveLength(1);
    expect(within(screen.getByRole("region", { name: "Assets catalog" })).getByRole("status")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Rescan$/ })).toHaveLength(1);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Rescan$/ }).disabled).toBe(true);
    const stop = screen.getByRole<HTMLButtonElement>("button", { name: "Stop scanning" });
    expect(stop.disabled).toBe(false);
    fireEvent.click(stop);
    expect(actions.cancelScan).toHaveBeenCalledOnce();
    setLibraryResult();
    rerender(<App />);
    expect(screen.queryAllByRole("status").filter((node) => !node.classList.contains("refresh-status"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /^Rescan$/ }));
    expect(actions.rescan).toHaveBeenCalledOnce();
  });

  it("unlocks library controls after Stop without describing an incomplete scan as empty", () => {
    setLibraryResult({ assets: [], scanStopped: true });
    render(<App />);
    expect(screen.getByText("Scan stopped")).toBeTruthy();
    expect(screen.queryByText(/This folder is empty/)).toBeNull();
    const picker = screen.getByRole<HTMLButtonElement>("combobox", { name: "Active library" });
    expect(picker.disabled).toBe(false);
    fireEvent.click(picker);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add library folder…" }).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Stop scanning" })).toBeNull();
  });

  it("retains active library context when sidebar is collapsed", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByText("Workshop", { selector: ".collapsed-library-context" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Color theme" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(within(screen.getByRole("complementary", { name: "Library navigation" })).getByRole("combobox", { name: "Active library" }).textContent).toContain("Workshop");
  });
  it("shows actionable first-run state without mock data", () => {
    setLibraryResult({ state: { libraries: [], activeLibraryId: null }, library: null, assets: [] });
    render(<App />);
    expect(assetRows()).toHaveLength(0);
    expect(screen.getByText("Choose a library folder")).toBeTruthy();
    expect(screen.getAllByRole<HTMLButtonElement>("button", { name: "Choose library folder" })).toHaveLength(1);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Choose library folder" }).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Choose library folder" }));
    expect(actions.chooseLibrary).toHaveBeenCalledOnce();
  });

  it("shows scanned root directory while clearly identifying empty library", () => {
    const root: Asset = { id: "root-asset", name: "Workshop", relativePath: ".", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "ready" };
    setLibraryResult({ assets: [root] });
    render(<App />);
    expect(within(screen.getByRole("table")).queryByText("Workshop")).toBeNull();
    expect(screen.getByText(/This folder is empty/)).toBeTruthy();
    expect(screen.getByText("0", { selector: ".table-footer strong" })).toBeTruthy();
  });

  it("requires the desktop app instead of silently showing demo assets in browser", () => {
    setLibraryResult({ state: { libraries: [], activeLibraryId: null }, library: null, assets: [], isDesktop: false });
    render(<App />);
    expect(assetRows()).toHaveLength(0);
    expect(screen.getByText(/No demo data is loaded in browser preview/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Choose library folder" }).disabled).toBe(true);
  });

  it("opens the native folder chooser from the library dropdown instead of a duplicate header button", () => {
    render(<App />);
    expect(screen.queryByRole("button", { name: "Choose library folder" })).toBeNull();
    const picker = screen.getByRole("combobox", { name: "Active library" });
    fireEvent.click(picker);
    const add = within(screen.getByRole("complementary", { name: "Library navigation" })).getByRole("button", { name: "Add library folder…" });
    expect(screen.queryByRole("option", { name: "Add library folder…" })).toBeNull();
    fireEvent.click(add);
    expect(actions.chooseLibrary).toHaveBeenCalledExactlyOnceWith();
    expect(actions.activateLibrary).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox", { name: "Libraries" })).toBeNull();
    expect(picker.textContent).toContain("Workshop");
  });

  it("offers adding a folder without a duplicate header when registered libraries have no active selection", () => {
    setLibraryResult({ state: { libraries: [secondLibrary], activeLibraryId: null }, library: null, assets: [] });
    render(<App />);
    expect(screen.queryByRole("button", { name: "Choose library folder" })).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "Active library" }));
    fireEvent.click(screen.getByRole("button", { name: "Add library folder…" }));
    expect(actions.chooseLibrary).toHaveBeenCalledExactlyOnceWith();
    expect(actions.activateLibrary).not.toHaveBeenCalled();
  });

  it("disables the library chooser while a native operation is busy", () => {
    const { rerender } = render(<App />);
    const picker = screen.getByRole<HTMLButtonElement>("combobox", { name: "Active library" });
    fireEvent.click(picker);
    expect(screen.getByRole("button", { name: "Add library folder…" })).toBeTruthy();
    setLibraryResult({ actionBusy: true });
    rerender(<App />);
    expect(picker.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Add library folder…" })).toBeNull();
    expect(actions.chooseLibrary).not.toHaveBeenCalled();
  });

  it("disables the dropdown chooser outside the desktop app", () => {
    setLibraryResult({ isDesktop: false });
    render(<App />);
    const picker = screen.getByRole<HTMLButtonElement>("combobox", { name: "Active library" });
    expect(picker.disabled).toBe(true);
    fireEvent.click(picker);
    expect(screen.queryByRole("button", { name: "Add library folder…" })).toBeNull();
    expect(actions.chooseLibrary).not.toHaveBeenCalled();
  });

  it("lists registered libraries and activates selected library", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("combobox", { name: "Active library" }));
    const libraries = screen.getByRole("listbox", { name: "Libraries" });
    expect(within(libraries).getByRole("option", { name: "Workshop /Users/test/Workshop" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(libraries).getByRole("option", { name: "Archive /Users/test/Archive" }));
    expect(actions.activateLibrary).toHaveBeenCalledWith(secondLibrary.id);
    expect(screen.queryByRole("listbox", { name: "Libraries" })).toBeNull();
    expect(screen.getAllByText(library.rootPath).length).toBeGreaterThan(0);
    expect(screen.getByText("2", { selector: ".summary-strip strong" })).toBeTruthy();
  });

  it("allows activating a remaining library when no library is active", () => {
    setLibraryResult({ state: { libraries: [secondLibrary], activeLibraryId: null }, library: null, assets: [] });
    render(<App />);
    const picker = screen.getByRole("combobox", { name: "Active library" });
    expect(picker.textContent).toContain("Choose a library");
    fireEvent.click(picker);
    fireEvent.click(screen.getByRole("option", { name: "Archive /Users/test/Archive" }));
    expect(actions.activateLibrary).toHaveBeenCalledWith(secondLibrary.id);
  });

  it("resets filters and selection when active library changes", () => {
    const { rerender } = render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "Gear" } });
    setLibraryResult({ state: { libraries: [library, secondLibrary], activeLibraryId: secondLibrary.id }, library: secondLibrary, assets: [] });
    rerender(<App />);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("");
    expect(screen.queryByText("Gear.stl")).toBeNull();
    expect(screen.getAllByText("Archive").length).toBeGreaterThan(0);
  });

  it("confirms registration removal in-app and states that files remain untouched", () => {
    // tauri-plugin-dialog replaces window.confirm with an async function, so a synchronous caller always sees a truthy Promise.
    const confirm = vi.spyOn(window, "confirm").mockImplementation((() => Promise.resolve(false)) as unknown as typeof window.confirm);
    const own = (id: string, name: string): SavedSearch => ({ id, libraryId: library.id, name, filters: { query: "", view: "all", matchMode: "all", kind: "all" } });
    setLibraryResult({ savedSearches: [own("s1", "One"), own("s2", "Two"), { ...own("s3", "Other"), libraryId: "other-library" }] });
    render(<App />);
    const removeButton = screen.getByRole("button", { name: "Remove library registration" });
    const dialogName = `Remove “${library.name}” from this app?`;
    removeButton.focus(); // keyboard activation; focus returns here on cancel
    fireEvent.click(removeButton);
    const dialog = screen.getByRole("dialog", { name: dialogName });
    expect(within(dialog).getByText(/Files and folders will not be changed\. Its 2 saved searches will be deleted from this app\./)).toBeDefined();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(actions.removeLibrary).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(document.activeElement).toBe(removeButton);
    fireEvent.click(removeButton);
    fireEvent.keyDown(screen.getByRole("dialog", { name: dialogName }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(actions.removeLibrary).not.toHaveBeenCalled();
    fireEvent.click(removeButton);
    fireEvent.click(within(screen.getByRole("dialog", { name: dialogName })).getByRole("button", { name: "Remove library" }));
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(actions.removeLibrary).toHaveBeenCalledOnce();
    expect(actions.removeLibrary).toHaveBeenCalledWith(library.id);
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("states when a library being removed has no saved searches", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Remove library registration" }));
    expect(within(screen.getByRole("dialog", { name: `Remove “${library.name}” from this app?` })).getByText(/This library has no saved searches\./)).toBeDefined();
  });

  it("does not mislabel cleared rows as an empty library during scan or failure", () => {
    setLibraryResult({ assets: [], scanning: true });
    const { rerender } = render(<App />);
    expect(screen.getAllByText("Scanning library…").length).toBeGreaterThan(0);
    expect(screen.queryByText(/This folder is empty/)).toBeNull();
    setLibraryResult({ assets: [], error: { message: "Scan failed", path: null, details: null } });
    rerender(<App />);
    expect(screen.getByText("Scan could not complete")).toBeTruthy();
    expect(screen.queryByText(/This folder is empty/)).toBeNull();
  });

  it("shows scan progress and runs rescan", () => {
    setLibraryResult({ scanning: true, progress: 37 });
    render(<App />);
    expect(screen.getAllByText(/37/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole<HTMLButtonElement>("button", { name: /Rescan/ }).every((button) => button.disabled)).toBe(true);
    cleanup();
    setLibraryResult();
    render(<App />);
    fireEvent.click(screen.getAllByRole("button", { name: /Rescan/ })[0]);
    expect(actions.rescan).toHaveBeenCalledTimes(1);
  });

  it("shows scan errors with path and expandable technical details", () => {
    setLibraryResult({ error: { message: "Library scan failed", path: "Models", details: "OS error 13" } });
    render(<App />);
    expect(screen.getByRole("alert").textContent).toContain("Library scan failed");
    expect(screen.getAllByText("Models").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText("Technical details"));
    expect(screen.getByText("OS error 13")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));
    expect(actions.dismissError).toHaveBeenCalledOnce();
  });

  it("keeps scan issues in one disclosure without a duplicate instructional banner", () => {
    setLibraryResult({ issues: [issue] });
    render(<App />);
    const summary = screen.getByText("Scan issues in this folder").closest("summary")!;
    const disclosure = summary.parentElement as HTMLDetailsElement;
    expect(summary.textContent).toContain("1 issue");
    expect(disclosure.open).toBe(false);
    expect(screen.queryByText(/issue.*need attention/)).toBeNull();
    expect(screen.queryByText(/Tags and notes are stored in per-directory/)).toBeNull();
    fireEvent.click(summary);
    expect(disclosure.open).toBe(true);
    expect(within(disclosure).getByText(issue.message)).toBeTruthy();
    expect(within(disclosure).getByText(issue.details)).toBeTruthy();
  });

  it("keeps error paths inside collapsed technical details", () => {
    const failure = { message: "Source exists again; rescan before removing it", path: "/Users/test/Workshop/Gear.stl", details: "Fresh source check rejected removal" };
    setLibraryResult({ error: failure, issues: [issue] });
    render(<App />);
    const alert = screen.getByRole("alert");
    expect(screen.getAllByText(failure.message)).toHaveLength(1);
    const path = within(alert).getByText(failure.path);
    const disclosure = path.closest("details")!;
    expect(disclosure).not.toBeNull();
    expect(disclosure.open).toBe(false);
    fireEvent.click(within(alert).getByText("Technical details"));
    expect(disclosure.open).toBe(true);
    expect(within(disclosure).getByText(failure.details)).toBeTruthy();
  });

  it("offers technical details when an error has only a path", () => {
    setLibraryResult({ error: { message: "Folder unavailable", path: "/Users/test/Workshop", details: null } });
    render(<App />);
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("/Users/test/Workshop").closest("details")).not.toBeNull();
    expect(within(alert).getByText("Technical details")).toBeTruthy();
  });

  it("renders actual hook assets, filters, selection and summary counts", () => {
    render(<App />);
    expect(assetRows()).toHaveLength(2);
    expect(screen.getByText("2", { selector: ".summary-strip strong" })).toBeTruthy();
    expect(screen.getAllByText("items in this folder", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByText("2", { selector: ".table-footer strong" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Untagged2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Needs attention0" })).toBeTruthy();
    expect(screen.getAllByRole("combobox", { name: "Add tag" })).toHaveLength(2);
    fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "Gear" } });
    expect(assetRows()).toHaveLength(1);
    expect(within(screen.getByRole("table")).getByText("Gear.stl", { selector: ".name-cell .name-content span" })).toBeTruthy();
    fireEvent.click(assetRows()[0]);
    expect(assetRows()[0].getAttribute("aria-selected")).toBe("true");
  });

  it("derives sidebar groups from tag prefixes while keeping exact filters", () => {
    const tagged: Asset = { ...assets[0], tags: ["oole:identity", "oole:identity:brand", "material:pla", "favorite", "other:custom"], status: "ready" };
    const different: Asset = { ...assets[1], tags: ["oole:identity:brand", "material:petg"], status: "ready" };
    setLibraryResult({ assets: [tagged, different] });
    render(<App />);
    const sidebar = screen.getByRole("complementary", { name: "Library navigation" });
    // A plain tag that would only repeat its own name as a heading lists flat, ahead of the prefix groups.
    expect([...sidebar.querySelectorAll(".group-toggle span")].map((label) => label.textContent)).toEqual(["material", "oole", "other"]);
    expect([...sidebar.querySelectorAll(".tag-group-plain .tag-nav")].map((button) => button.textContent)).toEqual(["favorite1"]);
    expect(within(sidebar).queryByText("Other")).toBeNull();
    expect(within(sidebar).getByRole("button", { name: "favorite1" })).toBeTruthy();
    expect(within(sidebar).getByRole("button", { name: "pla1" })).toBeTruthy();
    expect(within(sidebar).getByRole("button", { name: "petg1" })).toBeTruthy();
    expect(within(sidebar).getByRole("button", { name: "identity:brand2" })).toBeTruthy();
    expect(within(sidebar).getByRole("button", { name: "custom1" })).toBeTruthy();
    const filter = within(sidebar).getByRole("button", { name: "identity1" });
    expect(filter.title).toBe("Filter by oole:identity");
    fireEvent.click(filter);
    expect(filter.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("");
    expect(assetRows()).toHaveLength(1);
    expect(assetRows()[0].getAttribute("data-asset-id")).toBe(tagged.id);
  });
  it("adds a tag clicked in a row to the search once, even when two clicks land before a render", () => {
    setLibraryResult({ assets: [{ ...assets[0], tags: ["favorite"], status: "ready" }] });
    render(<App />);
    const search = screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
    const sidebarFavorite = () => within(screen.getByRole("complementary", { name: "Library navigation" })).getByRole("button", { name: "favorite1" });
    const chip = within(assetRows()[0]).getByRole("button", { name: "favorite" });
    act(() => { chip.click(); chip.click(); });
    expect(sidebarFavorite().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(assetRows()[0]).getByRole("button", { name: "favorite" }));
    expect(sidebarFavorite().getAttribute("aria-pressed")).toBe("true");
    expect(search.value).toBe("");
  });

  describe("sidebar tag toggles", () => {
    const pla: Asset = { ...assets[0], id: "pla", name: "Pla.stl", relativePath: "Pla.stl", tags: ["favorite", "material:pla"], status: "ready" };
    const petg: Asset = { ...assets[0], id: "petg", name: "Petg.stl", relativePath: "Petg.stl", tags: ["material:petg"], status: "ready" };
    const sidebar = () => screen.getByRole("complementary", { name: "Library navigation" });
    const search = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
    const tag = (name: string) => within(sidebar()).getByRole("button", { name });
    const rowIds = () => assetRows().map((row) => row.getAttribute("data-asset-id"));
    const exclude = (name: string, value: string) => {
      fireEvent.contextMenu(tag(name));
      fireEvent.click(screen.getByRole("menuitem", { name: `Exclude tag ${value}` }));
    };

    beforeEach(() => { setLibraryResult({ assets: [pla, petg] }); });

    it("turns a tag's filter on with one click and off with the next, showing its state", () => {
      render(<App />);
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(tag("favorite1"));
      expect(search().value).toBe("");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("true");
      expect(tag("favorite1").title).toBe("Stop filtering by favorite");
      expect(rowIds()).toEqual(["pla"]);
      fireEvent.click(tag("favorite1"));
      expect(search().value).toBe("");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("false");
      expect(tag("favorite1").title).toBe("Filter by favorite");
      expect(rowIds().sort()).toEqual(["petg", "pla"]);
    });

    it("filters by the whole tag when it holds a space and another tag is its first word", () => {
      setLibraryResult({ assets: [{ ...pla, tags: ["households:desk clamp"] }, { ...petg, tags: ["households:desk"] }] });
      render(<App />);
      fireEvent.click(tag("desk clamp1"));
      expect(tag("desk clamp1").getAttribute("aria-pressed")).toBe("true");
      expect(tag("desk0").getAttribute("aria-pressed")).toBe("false");
      expect(rowIds()).toEqual(["pla"]);
      exclude("desk clamp1", "households:desk clamp");
      expect(rowIds()).toEqual(["petg"]);
      fireEvent.click(tag("desk clamp1"));
      expect(rowIds()).toEqual(["pla"]);
      expect(search().value).toBe("");
    });

    it("shows a saved search's tags as on, and turning one off keeps the rest of the search", () => {
      const saved: import("./types").SavedSearch = { id: "pla-favorites", libraryId: library.id, name: "Pla favourites", filters: { query: 'Material:PLA favorite "Pla"', view: "all", matchMode: "all", kind: "all" } };
      setLibraryResult({ assets: [pla, petg], savedSearches: [saved] });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /Pla favourites/ }));
      expect(tag("pla1").getAttribute("aria-pressed")).toBe("true");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("true");
      expect(tag("petg0").getAttribute("aria-pressed")).toBe("false");
      expect(search().value).toBe("Pla");
      fireEvent.click(tag("pla1"));
      expect(search().value).toBe("Pla");
      expect(tag("pla1").getAttribute("aria-pressed")).toBe("false");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("true");
    });

    it("marks an excluded tag and turns it into a filter when clicked", () => {
      render(<App />);
      exclude("favorite1", "favorite");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("false");
      expect(tag("favorite1").classList.contains("tag-nav-excluded")).toBe(true);
      expect(tag("favorite1").title).toBe("Excluded from the filter. Click to filter by favorite instead");
      fireEvent.click(tag("favorite1"));
      expect(search().value).toBe("");
      expect(tag("favorite1").classList.contains("tag-nav-excluded")).toBe(false);
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("true");
    });

    it("toggles on then off when two clicks land before a render", () => {
      render(<App />);
      const favorite = tag("favorite1");
      act(() => { favorite.click(); favorite.click(); });
      expect(search().value).toBe("");
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("false");
    });

    it("keeps the current view when turning a filter off", () => {
      const warned: Asset = { ...pla, status: "warning" };
      const saved: import("./types").SavedSearch = { id: "attention-favorites", libraryId: library.id, name: "Attention favorites", filters: { query: "favorite", view: "attention", matchMode: "all", kind: "all" } };
      setLibraryResult({ assets: [warned, petg], savedSearches: [saved] });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /Attention favorites/ }));
      expect(tag("favorite1").getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(tag("favorite1"));
      expect(search().value).toBe("");
      expect(screen.getByRole("button", { name: /Needs attention/ }).className).toContain("active");
    });

    it("explains the toggle in the sidebar hint", () => {
      render(<App />);
      expect(within(sidebar()).getByText("Click to filter, right-click for more, drop items to tag them.")).toBeTruthy();
    });

    it("shows each tag's state as a checkbox mark hidden from screen readers", () => {
      render(<App />);
      const mark = (name: string) => tag(name).querySelector(".tag-check")!;
      expect(mark("favorite1").getAttribute("aria-hidden")).toBe("true");
      fireEvent.click(tag("favorite1"));
      exclude("petg0", "material:petg");
      expect(tag("favorite1").classList.contains("tag-nav-on")).toBe(true);
      expect(tag("petg1").classList.contains("tag-nav-excluded")).toBe(true);
      expect(tag("pla1").className).toBe("tag-nav");
      // The mark is drawn by CSS on the box itself, so it adds no element and no text to the button.
      for (const name of ["favorite1", "petg1", "pla1"]) expect(mark(name).childNodes).toHaveLength(0);
      expect(tag("favorite1").textContent).toBe("favorite1");
    });

    it("draws the tick and the minus centred in the box", () => {
      const css = readFileSync(resolve(process.cwd(), "src/App.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      const box = /\.tag-check \{[^}]*\bwidth:\s*(\d+)px;[^}]*\bheight:\s*(\d+)px/.exec(css)!;
      const size = Number(box[1]);
      expect(Number(box[2])).toBe(size);
      const markOf = (selector: string) => {
        const block = css.split("}").find((part) => part.trim().startsWith(selector + " {") || part.includes("\n" + selector + " {"))!;
        const svg = decodeURIComponent(/url\("data:image\/svg\+xml,([^"]+)"\)/.exec(block)![1]!);
        const viewBox = /viewBox='0 0 (\d+) (\d+)'/.exec(svg)!;
        const stroke = Number(/stroke-width='([\d.]+)'/.exec(svg)![1]);
        const numbers = /d='M([^']+)'/.exec(svg)![1]!.trim().split(/[\s,]+/).map(Number);
        const xs = numbers.filter((_, index) => index % 2 === 0), ys = numbers.filter((_, index) => index % 2 === 1);
        // Round caps and joins reach half the stroke past every point, so the ink's edges are the points' box plus that.
        const centre = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
        return { viewBox: [Number(viewBox[1]), Number(viewBox[2])], cx: centre(xs), cy: centre(ys), stroke, block };
      };
      const tick = markOf(".tag-nav.tag-nav-on .tag-check::after");
      const minus = markOf(".tag-nav.tag-nav-excluded .tag-check::after");
      for (const mark of [tick, minus]) {
        expect(mark.viewBox).toEqual([size, size]);
        expect(mark.block).toMatch(new RegExp(`mask-size:\\s*${size}px ${size}px`));
        expect(Math.abs(mark.cx - size / 2)).toBeLessThan(0.01);
      }
      // A tick's ink sits low in its box, so it is raised a fifth of a pixel to look centred; the minus is exact.
      expect(size / 2 - tick.cy).toBeGreaterThan(0.1);
      expect(size / 2 - tick.cy).toBeLessThan(0.3);
      expect(Math.abs(minus.cy - size / 2)).toBeLessThan(0.01);
    });

    it("marks on and excluded tags without a row fill or a weight change", () => {
      const css = readFileSync(resolve(process.cwd(), "src/App.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selectors: match[1]!.split(",").map((part) => part.trim()), body: match[2]! }));
      // Rules on the row itself (its state classes, with or without :hover/:disabled), not on its children.
      const rowRules = blocks.filter((block) => block.selectors.some((selector) => /^\.tag-nav\.tag-nav-(on|excluded)(:[^\s]+)*$/.test(selector)));
      for (const { body } of rowRules) expect(body).not.toMatch(/background|box-shadow|font-weight/);
      const checkOn = blocks.filter((block) => block.selectors.includes(".tag-nav.tag-nav-on .tag-check"));
      expect(checkOn.map((block) => block.body).join(" ")).toMatch(/background:\s*var\(--accent\)/);
    });
  });
  it("updates prefix groups for the current folder and live tag changes", () => {
    const folder: Asset = { ...assets[1], tags: ["category:model"] };
    const nested: Asset = { ...assets[0], relativePath: "Models/Gear.stl", tags: ["material:pla"] };
    setLibraryResult({ assets: [folder, nested] });
    const { rerender } = render(<App />);
    const labels = () => [...screen.getByRole("complementary", { name: "Library navigation" }).querySelectorAll(".group-toggle span")].map((label) => label.textContent);
    expect(labels()).toEqual(["category", "material"]);
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
    expect(labels()).toEqual(["material"]);
    setLibraryResult({ assets: [folder, { ...nested, tags: ["author:someone"] }] });
    rerender(<App />);
    expect(labels()).toEqual(["author"]);
    setLibraryResult({ assets: [folder, { ...nested, tags: [] }] });
    rerender(<App />);
    expect(labels()).toEqual([]);
  });
  it("keeps untagged view and sidebar counts based on live tags", () => {
    const tagged: Asset = { ...assets[0], tags: ["category:gear"], metadataRevision: "rev-1" };
    setLibraryResult({ assets: [tagged, assets[1]] });
    render(<App />);
    expect(screen.getByRole("button", { name: "Untagged1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Untagged1" }));
    expect(assetRows()).toHaveLength(1);
    expect(within(assetRows()[0]).getByText("Models", { selector: ".folder-name" })).toBeTruthy();
  });

  it("keeps tag editing in each single asset row and stops row selection", () => {
    const tagged: Asset = { ...assets[0], tags: ["category:gear"], metadataRevision: "rev-1" };
    setLibraryResult({ assets: [tagged, assets[1]] });
    render(<App />);
    const row = screen.getByRole("table").querySelector<HTMLTableRowElement>('tr[data-asset-id="asset-1"]')!;
    fireEvent.click(within(row).getByRole("button", { name: "Remove tag category:gear" }));
    expect(actions.editTags).toHaveBeenCalledWith(tagged, [], ["category:gear"], expect.any(Function));
    expect(row.getAttribute("aria-selected")).toBe("false");
  });

  it("shows blocked metadata warning and disables its tag editor", () => {
    const blocked: Asset = { ...assets[0], tags: ["category:gear"], metadataRevision: "rev-1", metadataState: "blocked" };
    setLibraryResult({ assets: [blocked] });
    render(<App />);
    expect(screen.getAllByText("Metadata issue").length).toBeGreaterThan(0);
    fireEvent.click(assetRows()[0]);
    expect(screen.getByText(/Metadata needs attention\. Tag editing is disabled/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Remove tag category:gear" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("combobox", { name: "Add tag" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getAllByRole("button", { name: "category:gear" }).every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Needs attention/ }));
    expect(assetRows()).toHaveLength(1);
  });

  it("shows sidecar metadata identity and notes as read-only inspector content", () => {
    const noted: Asset = { ...assets[0], tags: ["style:flexi"], metadataId: "meta-uuid", metadataRevision: "rev-1", notes: "Print slowly." };
    setLibraryResult({ assets: [noted] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    expect(screen.getByText("Metadata ID · meta-uuid")).toBeTruthy();
    expect(screen.getByText("Print slowly.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Remove tag style:flexi" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "style:flexi" })).toHaveLength(2);
    expect(screen.queryByText(/Tags and notes are stored in per-directory/)).toBeNull();
  });

  it("opens a web address in the notes only after asking", async () => {
    vi.mocked(openWebLink).mockClear();
    setLibraryResult({ assets: [{ ...assets[0], metadataId: "m", metadataRevision: "r", notes: "From https://example.com/thing:1, scaled." }] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    const link = screen.getByRole("link", { name: "https://example.com/thing:1" });
    expect(link.parentElement!.textContent).toBe("From https://example.com/thing:1, scaled.");
    fireEvent.click(link);
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Open web link" })).toBeNull();
    expect(document.activeElement).toBe(link);
    fireEvent.keyDown(link, { key: "Enter" });
    expect(openWebLink).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open in browser" }));
    expect(openWebLink).toHaveBeenCalledWith("https://example.com/thing:1");
    await act(async () => {});
  });

  it("shows where a file was downloaded from and keeps the address in the notes", async () => {
    const noted: Asset = { ...assets[0], metadataId: "m", metadataRevision: "r", notes: "Print slowly." };
    setLibraryResult({ assets: [noted, assets[1]] });
    actions.fileSource.mockResolvedValue({ page: "https://www.example.com/thing/1", file: null });
    render(<App />);
    fireEvent.click(assetRows().find((row) => row.textContent!.includes("Gear.stl"))!);
    const link = await screen.findByRole("link", { name: "example.com" });
    expect(link.title).toBe("https://www.example.com/thing/1");
    fireEvent.click(screen.getByRole("button", { name: "Add to notes" }));
    expect(actions.editNotes).toHaveBeenLastCalledWith(noted, "Print slowly.\nhttps://www.example.com/thing/1", "Print slowly.", expect.any(Function));
    actions.fileSource.mockClear();
    fireEvent.click(assetRows().find((row) => row.textContent!.includes("Models"))!);
    await act(async () => {});
    expect(actions.fileSource).not.toHaveBeenCalled();
    expect(screen.queryByText("Downloaded from")).toBeNull();
    actions.fileSource.mockResolvedValue(null);
  });

  it("edits notes with explicit Save and Cancel; empty Save clears optional notes", async () => {
    const noted: Asset = { ...assets[0], notes: "Print slowly.", metadataId: "notes-uuid", metadataRevision: "revision-notes", metadataState: "valid" };
    setLibraryResult({ assets: [noted] });
    actions.editNotes.mockResolvedValue(true);
    render(<App />);
    fireEvent.click(assetRows()[0]);
    expect(screen.getByText("Print slowly.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const editor = screen.getByRole("textbox", { name: "Notes" }) as HTMLTextAreaElement;
    expect(editor.value).toBe("Print slowly.");
    fireEvent.change(editor, { target: { value: "  Keep exact spaces.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel notes" }));
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save notes" })); });
    expect(actions.editNotes).toHaveBeenCalledWith(noted, "", noted.notes ?? "", expect.any(Function));
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
  });

  it("retains notes draft on save failure and cancels with Escape", async () => {
    const noted: Asset = { ...assets[0], notes: "Original", metadataId: "notes-uuid", metadataRevision: "revision-notes", metadataState: "valid" };
    setLibraryResult({ assets: [noted] });
    actions.editNotes.mockResolvedValue(false);
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Draft" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save notes" })); });
    expect((screen.getByRole("textbox", { name: "Notes" }) as HTMLTextAreaElement).value).toBe("Draft");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Notes" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    expect(screen.getByText("Original")).toBeTruthy();
  });

  it("discards notes draft immediately when selection moves to another valid asset", async () => {
    const first: Asset = { ...assets[0], notes: "First", metadataId: "notes-uuid-1", metadataRevision: "revision-one", metadataState: "valid" };
    const second: Asset = { ...assets[0], id: "asset-2", name: "Second.stl", relativePath: "Second.stl", notes: "Second", metadataId: "notes-uuid-2", metadataRevision: "revision-two", metadataState: "valid" };
    setLibraryResult({ assets: [first, second] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Draft" } });
    fireEvent.click(assetRows()[1]);
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    expect(screen.queryByText("Draft")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit notes" })).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Second", { selector: ".notes-text" })).toBeTruthy());
  });

  it("does not restore a discarded notes draft after switching away and back", async () => {
    const first: Asset = { ...assets[0], notes: "First", metadataId: "notes-uuid-1", metadataRevision: "revision-one", metadataState: "valid" };
    const second: Asset = { ...assets[0], id: "asset-2", name: "Second.stl", relativePath: "Second.stl", notes: "Second", metadataId: "notes-uuid-2", metadataRevision: "revision-two", metadataState: "valid" };
    setLibraryResult({ assets: [first, second] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Draft" } });
    fireEvent.click(assetRows()[1]);
    await waitFor(() => expect(screen.getByText("Second", { selector: ".notes-text" })).toBeTruthy());
    fireEvent.click(assetRows()[0]);
    await waitFor(() => expect(screen.getByText("First", { selector: ".notes-text" })).toBeTruthy());
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    expect(screen.queryByText("Draft")).toBeNull();
  });

  it("enforces the byte limit on notes editor", () => {
    const noted: Asset = { ...assets[0], notes: "First", metadataId: "notes-uuid-1", metadataRevision: "revision-one", metadataState: "valid" };
    setLibraryResult({ assets: [noted] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const editor = screen.getByRole("textbox", { name: "Notes" }) as HTMLTextAreaElement;
    expect(editor.maxLength).toBe(64 * 1024);
    fireEvent.change(editor, { target: { value: "n".repeat(64 * 1024) } });
    expect((screen.getByRole("button", { name: "Save notes" }) as HTMLButtonElement).disabled).toBe(false);
    expect(editor.value.length).toBe(64 * 1024);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(editor, { target: { value: "é".repeat(32 * 1024 + 1) } });
    expect(editor.value.length).toBe(32 * 1024 + 1);
    expect(screen.getByRole("alert").textContent).toContain("UTF-8 limit");
    expect((screen.getByRole("button", { name: "Save notes" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps notes read-only for missing and blocked metadata", () => {
    const missing = { ...assets[0], status: "missing", metadataState: "valid", notes: "Historical" } as Asset;
    const blocked = { ...assets[1], status: "warning", metadataState: "blocked", notes: "Blocked note" } as Asset;
    setLibraryResult({ assets: [missing, blocked] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    expect(screen.queryByRole("button", { name: "Edit notes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add notes" })).toBeNull();
    fireEvent.click(assetRows()[1]);
    expect(screen.queryByRole("button", { name: "Edit notes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add notes" })).toBeNull();
  });

  describe("notes for an item without metadata", () => {
    const bare = (over: Partial<Asset> = {}): Asset => ({ ...assets[0], tags: [], notes: undefined, metadataId: undefined, metadataState: "none", metadataRevision: "rev-none", ...over });
    const notesBox = () => screen.queryByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    function type(text: string) {
      setLibraryResult({ assets: [bare()] });
      const view = render(<App />);
      fireEvent.click(assetRows()[0]);
      expect(screen.getByText("No notes yet.")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Add notes" }));
      fireEvent.change(notesBox()!, { target: { value: text } });
      return (over: Partial<Asset>) => { setLibraryResult({ assets: [bare(over)] }); view.rerender(<App />); };
    }

    it("saves the first notes and offers Undo", async () => {
      const show = type("First");
      const saved = { metadataId: "new-id", metadataState: "valid" as const, metadataRevision: "rev-1", notes: "First" };
      actions.editNotes.mockImplementation(async (asset, _notes, _base, onSaved) => { show(saved); onSaved?.(asset, bare(saved)); return true; });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save notes" })); });
      expect(actions.editNotes).toHaveBeenCalledExactlyOnceWith(bare(), "First", "", expect.any(Function));
      expect(notesBox()).toBeNull();
      expect(screen.getByText("First", { selector: ".notes-text" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Edit notes" })).toBeTruthy();
      actions.restoreNotes.mockResolvedValue({ status: "done" });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })); });
      expect(actions.restoreNotes).toHaveBeenCalledExactlyOnceWith(bare(saved), "");
    });

    it("closes without a write when nothing was typed", async () => {
      type("");
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save notes" })); });
      expect(actions.editNotes).not.toHaveBeenCalled();
      expect(notesBox()).toBeNull();
    });

    it("keeps the text when the item gets its first tag, and drops it when another item then takes its place", () => {
      const show = type("typed");
      show({ tags: ["flexi"], metadataId: "new-id", metadataState: "valid", metadataRevision: "rev-1" });
      expect(notesBox()!.value).toBe("typed");
      show({ tags: ["flexi"], metadataId: "other", metadataState: "valid", metadataRevision: "rev-2" });
      expect(notesBox()).toBeNull();
    });

    it.each<[string, Partial<Asset>]>([["blocked", { metadataState: "blocked" }], ["missing", { status: "missing" }]])("drops the text when the item is %s", (_why, over) => {
      const show = type("typed");
      show(over);
      expect(notesBox()).toBeNull();
    });
  });

  it("disables edits across rows while one metadata edit is in flight", () => {
    setLibraryResult({ editingAssetId: "asset-1", assets: [{ ...assets[0], tags: ["category:gear"] }, { ...assets[1], tags: ["category:gear"] }] });
    render(<App />);
    expect(screen.getAllByRole("combobox", { name: "Add tag" }).every((input) => (input as HTMLInputElement).disabled)).toBe(true);
    expect(screen.getAllByRole("button", { name: /^Remove tag/ }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.getByText("Saving…")).toBeTruthy();
    expect(screen.getAllByText("Saving…")).toHaveLength(1);
  });

  it("supports keyboard and range selection", () => {
    render(<App />);
    const rows = assetRows();
    fireEvent.keyDown(rows[0], { key: "Enter" });
    expect(rows[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.click(rows[1], { shiftKey: true });
    expect(assetRows().filter((row) => row.getAttribute("aria-selected") === "true")).toHaveLength(2);
  });

  it("combines Any required tags with kind filter and resets filters on library switch", () => {
    const first = { ...assets[0], tags: ["category:gear"], metadataRevision: "rev-1" };
    const second = { ...assets[1], tags: ["style:flexi"], metadataRevision: "rev-2" };
    setLibraryResult({ assets: [first, second] });
    const { rerender } = render(<App />);
    const sidebarTag = (name: string) => within(screen.getByRole("complementary", { name: "Library navigation" })).getByRole("button", { name });
    fireEvent.click(sidebarTag("gear1"));
    fireEvent.click(sidebarTag("flexi0"));
    chooseFilter("Required tag match", "Any tag");
    chooseFilter("Asset kind", "Folders");
    expect(assetRows()).toHaveLength(1);
    expect(within(assetRows()[0]).getByText("Models", { selector: ".folder-name" })).toBeTruthy();
    const storedSearch: import("./types").SavedSearch = { id: "saved-1", libraryId: secondLibrary.id, name: "Gear OR flexi folders", filters: { query: "category:gear style:flexi", view: "all", matchMode: "any", kind: "folder" } };
    setLibraryResult({ state: { ...libraryState, activeLibraryId: secondLibrary.id }, library: secondLibrary, assets: [], savedSearches: [storedSearch] });
    rerender(<App />);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("");
    expect(screen.queryByRole("combobox", { name: "Required tag match" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Asset kind" }).textContent).toBe("Files & folders");
    fireEvent.click(screen.getByRole("button", { name: /Gear OR flexi folders/ }));
    // The stored query holds only tags: the box stays empty and the sidebar shows both as checked.
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("");
    expect(sidebarTag("gear0").getAttribute("aria-pressed")).toBe("true");
    expect(sidebarTag("flexi0").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Required tag match" }).textContent).toBe("Any tag");
    expect(screen.getByRole("combobox", { name: "Asset kind" }).textContent).toBe("Folders");
  });

  it("opens bulk dialog with exact currently selected rows and confirms once", async () => {
    const confirm = actions.bulkEditTags.mockResolvedValue(true);
    setLibraryResult({ assets: [{ ...assets[0], tags: ["category:gear"] }, assets[1]] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(assetRows()[1], { metaKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Edit tags in bulk" }));
    expect(screen.getByText("2 selected assets")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Add tags" }), { target: { value: "style:flexi" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Add tags" }), { key: "Enter" });
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
    expect(confirm).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: "asset-1" }), expect.objectContaining({ id: "asset-2" })]), ["style:flexi"], [], expect.any(Function));
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("disables library mutation controls while bulk edit or saved search persistence is busy", () => {
    setLibraryResult({ bulkEditing: true, assets: [{ ...assets[0], metadataRevision: "rev-1" }, { ...assets[1], metadataRevision: "rev-2" }] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(assetRows()[1], { metaKey: true });
    expect((screen.getByRole("button", { name: "Edit tags in bulk" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /^Rescan$/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("combobox", { name: "Active library" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getAllByRole("combobox", { name: "Add tag" })[0] as HTMLInputElement).disabled).toBe(true);
    cleanup();
    setLibraryResult({ savingSearch: true });
    render(<App />);
    expect((screen.getByRole("button", { name: "Save current filters" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /^Rescan$/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("manages saved searches through create and explicit update controls", () => {
    const saved: import("./types").SavedSearch = { id: "saved-1", libraryId: library.id, name: "Gear", filters: { query: "category:gear", view: "all", matchMode: "all", kind: "all" } };
    setLibraryResult({ assets: [{ ...assets[0], tags: ["category:gear", "favorite"] }, assets[1]], savedSearches: [saved] });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Save current filters" }));
    const sidebar = within(screen.getByRole("complementary", { name: "Library navigation" }));
    fireEvent.click(sidebar.getByRole("button", { name: "gear1" }));
    fireEvent.click(sidebar.getByRole("button", { name: "favorite1" }));
    chooseFilter("Required tag match", "Any tag");
    fireEvent.click(screen.getByRole("button", { name: "Manage saved searches" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Existing saved search" }), { target: { value: saved.id } });
    expect((screen.getByRole("button", { name: "Update search" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("Tag matching: Any required tag")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Search name" }), { target: { value: "Gear OR" } });
    fireEvent.click(screen.getByRole("button", { name: "Update search" }));
    expect(actions.saveSearch).toHaveBeenCalledWith("Gear OR", { query: "category:gear favorite", view: "all", matchMode: "any", kind: "all" }, saved.id);
  });

  it("opens existing row on double-click through native action API", () => {
    const existing = { ...assets[0], status: "ready" as const };
    setLibraryResult({ assets: [existing] });
    render(<App />);
    fireEvent.doubleClick(assetRows()[0]);
    expect(actions.performAction).toHaveBeenCalledWith(existing, "open");
  });

  it("exposes safe context actions for clicked row without applying to bulk selection", () => {
    const existing = { ...assets[0], status: "ready" as const };
    setLibraryResult({ assets: [existing, assets[1]] });
    render(<App />);
    fireEvent.contextMenu(screen.getByRole("table").querySelector('tr[data-asset-id="asset-2"]')!);
    const menu = screen.getByRole("menu", { name: "Actions for Models" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Open" }));
    expect(actions.performAction).toHaveBeenCalledWith(assets[1], "open");
    expect(actions.performAction).toHaveBeenCalledOnce();
  });

  describe("Open with", () => {
    const programs = [{ id: "p1", name: "Slicer", isDefault: false }, { id: "p2", name: "Viewer", isDefault: true }];
    const files: Asset[] = [1, 2, 3].map((index) => ({ ...assets[0], id: `file-${index}`, name: `Part ${index}.stl`, relativePath: `Part ${index}.stl`, status: "ready" }));
    const entry = () => screen.queryByRole("menuitem", { name: /^Open (\d+ files )?with$/ }) as HTMLButtonElement | null;

    it("lists programs for the clicked file and opens it in the chosen one", async () => {
      actions.listPrograms.mockResolvedValue(programs);
      setLibraryResult({ assets: files });
      render(<App />);
      fireEvent.contextMenu(assetRows()[0]);
      expect(actions.listPrograms).not.toHaveBeenCalled();
      fireEvent.click(entry()!);
      const list = screen.getByRole("menu", { name: "Programs" });
      expect(actions.listPrograms).toHaveBeenCalledWith([files[0]]);
      expect(await within(list).findByRole("menuitem", { name: "Viewer (default)" })).toBeTruthy();
      expect(document.activeElement).toBe(within(list).getByRole("menuitem", { name: "Slicer" }));
      fireEvent.wheel(list);
      fireEvent.click(within(list).getByRole("menuitem", { name: "Slicer" }));
      expect(actions.openWith).toHaveBeenCalledExactlyOnceWith([files[0]], programs[0]);
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("keeps its keys apart from the row menu's", async () => {
      actions.listPrograms.mockResolvedValue(programs);
      setLibraryResult({ assets: files });
      render(<App />);
      fireEvent.contextMenu(assetRows()[0]);
      const menu = screen.getByRole("menu");
      fireEvent.keyDown(menu, { key: "ArrowDown" });
      expect(document.activeElement).toBe(entry());
      fireEvent.keyDown(entry()!, { key: "ArrowRight" });
      const first = await screen.findByRole("menuitem", { name: "Slicer" });
      expect(document.activeElement).toBe(first);
      fireEvent.keyDown(first, { key: "ArrowUp" });
      const last = screen.getByRole("menuitem", { name: "Choose another program…" });
      expect(document.activeElement).toBe(last);
      fireEvent.keyDown(last, { key: "ArrowDown" });
      expect(document.activeElement).toBe(first);
      fireEvent.keyDown(first, { key: "Escape" });
      expect(screen.getAllByRole("menu")).toEqual([menu]);
      expect(document.activeElement).toBe(entry());
      fireEvent.click(entry()!);
      await screen.findByRole("menuitem", { name: "Slicer" });
      entry()!.focus();
      fireEvent.keyDown(entry()!, { key: "ArrowDown" });
      expect(document.activeElement?.textContent).toContain("Reveal");
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("takes the whole selection, but not with a folder or a missing entry in it", async () => {
      actions.listPrograms.mockResolvedValue([]);
      const folder: Asset = { ...assets[1], status: "ready" };
      const missing: Asset = { ...files[0], id: "gone", name: "Gone.stl", relativePath: "Gone.stl", status: "missing" };
      const row = (id: string) => screen.getByRole("table").querySelector(`tr[data-asset-id="${id}"]`)!;
      const select = (id: string) => fireEvent.click(row(id), { ctrlKey: true });
      setLibraryResult({ assets: [folder, ...files, missing] });
      render(<App />);
      fireEvent.contextMenu(row(folder.id));
      expect(entry()).toBeNull();
      fireEvent.contextMenu(row("gone"));
      expect(entry()).toBeNull();
      fireEvent.click(row("file-1")); select("file-2");
      fireEvent.contextMenu(row("file-1"));
      expect(entry()!.textContent).toBe(" Open 2 files with");
      fireEvent.click(entry()!);
      expect(actions.listPrograms.mock.lastCall![0].map((asset) => asset.id)).toEqual(["file-1", "file-2"]);
      expect(await screen.findByText("No program found for all of these files")).toBeTruthy();
      fireEvent.click(screen.getByRole("menuitem", { name: "Choose another program…" }));
      expect(actions.chooseProgram.mock.lastCall![0]).toHaveLength(2);
      select(folder.id);
      fireEvent.contextMenu(row("file-1"));
      expect(entry()).toBeNull();
    });
  });

  it("disables file actions for missing assets and starts explicit metadata recovery", async () => {
    const missing: Asset = { ...assets[0], name: "Old Fox.stl", relativePath: "Old Fox.stl", status: "missing", metadataState: "valid", metadataId: "metadata-uuid", metadataRevision: "missing-revision", tags: ["theme:fox"], notes: "Keep supports." };
    actions.getReconnectTargets.mockResolvedValueOnce([assets[0]]);
    actions.reconnectAsset.mockResolvedValueOnce(true);
    setLibraryResult({ assets: [missing] });
    render(<App />);
    fireEvent.contextMenu(assetRows()[0]);
    const menu = screen.getByRole("menu", { name: "Actions for Old Fox.stl" });
    expect((within(menu).getByRole("menuitem", { name: "Open" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(menu).getByRole("menuitem", { name: "Copy full path" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Reconnect metadata" }));
    expect(await screen.findByRole("dialog", { name: "Reconnect metadata" })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Existing file in same folder" }), { target: { value: assets[0].id } });
    fireEvent.click(screen.getByRole("button", { name: "Review reconnect" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm reconnect" }));
    expect(actions.reconnectAsset).toHaveBeenCalledWith(missing, assets[0]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Reconnect metadata" })).toBeNull());
    expect(screen.queryByText(/Could not reconnect/)).toBeNull();
  });

  it("deletes a confirmed row through the destructive dialog and not before", async () => {
    const confirm = actions.deleteAssets.mockResolvedValue(true);
    setLibraryResult({ assets: [{ ...assets[0], status: "ready", tags: ["favorite"] }] });
    render(<App />);
    fireEvent.contextMenu(assetRows()[0]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: /Delete Gear.stl/ });
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Review delete" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete item" }));
    expect(confirm).toHaveBeenCalledWith([expect.objectContaining({ id: "asset-1" })], expect.any(Function));
  });

  it("labels inspector delete as single-item when multiple rows are selected", async () => {
    const targets: Asset[] = [{ ...assets[0], name: "First.stl", relativePath: "First.stl", status: "ready" }, { ...assets[0], id: "asset-2", name: "Second.stl", relativePath: "Second.stl", status: "ready" }];
    actions.deleteAssets.mockResolvedValue(true);
    setLibraryResult({ assets: targets });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(assetRows()[1], { metaKey: true });
    const inspector = screen.getByRole("complementary", { name: "Asset details" });
    const deleteItem = within(inspector).getByRole("button", { name: "Delete this item" });
    expect(deleteItem.getAttribute("title")).toBe("Move this item to Trash / Recycle Bin");
    expect(screen.getByRole("button", { name: "Delete selected" })).toBeTruthy();
    fireEvent.click(deleteItem);
    const dialog = await screen.findByRole("dialog", { name: `Delete ${targets[1].name}` });
    expect(within(dialog).queryByText(targets[0].relativePath)).toBeNull();
    expect(actions.deleteAssets).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Review delete" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete item" }));
    expect(actions.deleteAssets).toHaveBeenCalledExactlyOnceWith([targets[1]], expect.any(Function));
  });

  it("offers bulk delete for the exact selection and keeps the folder row protected", () => {
    const root: Asset = { id: "path:.", name: "Workshop", relativePath: ".", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "ready", metadataRevision: "rev-root" };
    setLibraryResult({ assets: [root, { ...assets[0], status: "ready" }] });
    render(<App />);
    expect(assetRows()).toHaveLength(1);
    fireEvent.click(assetRows()[0]);
    expect(screen.queryByRole("button", { name: "Delete selected" })).toBeNull();
    expect(within(screen.getByRole("table")).queryByText("Workshop")).toBeNull();
    cleanup();
    setLibraryResult({ assets: [{ ...assets[0], status: "ready" }, { ...assets[1], status: "ready" }] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(assetRows()[1], { metaKey: true });
    const bulk = screen.getByRole("button", { name: "Delete selected" });
    expect((bulk as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(bulk);
    expect(screen.getByRole("dialog", { name: /Delete 2 items/ })).toBeTruthy();
  });

  it("routes full and relative path copy through native action enums", () => {
    setLibraryResult({ assets: [{ ...assets[0], status: "ready" }] });
    render(<App />);
    fireEvent.click(screen.getByText("Gear.stl", { selector: ".name-cell .name-content span" }));
    fireEvent.click(screen.getByRole("button", { name: /Relative path/ }));
    fireEvent.click(screen.getByRole("button", { name: /Full path/ }));
    expect(actions.performAction).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: "asset-1" }), "copyRelativePath");
    expect(actions.performAction).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: "asset-1" }), "copyFullPath");
  });

  it("shows validation result paths and JSON export result", () => {
    const validation: import("./types").ValidationReport = { libraryId: library.id, assetsChecked: 12, validatedAt: "2026-10-05T10:00:00.000Z", issues: [{ message: "Malformed sidecar manifest", path: "Models/.asset-tags.json", details: "Unexpected token" }] };
    const exportResult: import("./types").ExportResult = { path: "/Users/test/backup.json", assetCount: 12, notIncluded: [] };
    setLibraryResult({ validation, exportResult });
    render(<App />);
    expect(screen.getByText("1 validation issue")).toBeTruthy();
    expect(screen.getByText("Malformed sidecar manifest")).toBeTruthy();
    expect(screen.getByText("Models/.asset-tags.json")).toBeTruthy();
    expect(screen.getByText("/Users/test/backup.json")).toBeTruthy();
    fireEvent.click(screen.getByText("Review validation issues"));
    expect(screen.getByText("Unexpected token")).toBeTruthy();
  });

  it("closes a pending recovery target request when active library changes", async () => {
    let resolveTargets: ((value: Asset[]) => void) | undefined;
    actions.getReconnectTargets.mockImplementationOnce(() => new Promise((resolve) => { resolveTargets = resolve; }));
    const missing = { ...assets[0], status: "missing" as const, metadataState: "valid" as const, metadataId: "metadata-uuid" };
    setLibraryResult({ assets: [missing] });
    const { rerender } = render(<App />);
    fireEvent.contextMenu(assetRows()[0]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Reconnect metadata" }));
    setLibraryResult({ state: { libraries: [library, secondLibrary], activeLibraryId: secondLibrary.id }, library: secondLibrary, assets: [] });
    rerender(<App />);
    await Promise.resolve();
    resolveTargets?.([assets[1]]);
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.queryByRole("dialog", { name: "Reconnect metadata" })).toBeNull();
  });

  it("removes a missing entry only after explicit confirmation", async () => {
    const missing: Asset = { ...assets[0], name: "Old Fox.stl", relativePath: "Old Fox.stl", status: "missing", metadataState: "valid", metadataId: "metadata-uuid", metadataRevision: "missing-revision", tags: ["theme:fox"] };
    actions.removeMissingEntry.mockResolvedValue(true);
    setLibraryResult({ assets: [missing] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    expect(screen.queryByRole("button", { name: /Delete this item/ })).toBeNull();
    expect(screen.getByText(/remove the entry if the file was deleted on purpose/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Remove missing entry/ }));
    let dialog = await screen.findByRole("dialog", { name: "Remove entry for Old Fox.stl" });
    expect(within(dialog).getByText(/No asset files are changed/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Remove entry for Old Fox.stl" })).toBeNull();
    expect(actions.removeMissingEntry).not.toHaveBeenCalled();

    fireEvent.contextMenu(assetRows()[0]);
    fireEvent.click(within(screen.getByRole("menu", { name: "Actions for Old Fox.stl" })).getByRole("menuitem", { name: "Remove missing entry" }));
    dialog = await screen.findByRole("dialog", { name: "Remove entry for Old Fox.stl" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove entry" }));
    await waitFor(() => expect(actions.removeMissingEntry).toHaveBeenCalledWith(missing));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Remove entry for Old Fox.stl" })).toBeNull());
  });

  it("reconcile: closes the Reconnect and Remove dialogs when the entry had changed", async () => {
    const missing: Asset = { ...assets[0], name: "Old Fox.stl", relativePath: "Old Fox.stl", status: "missing", metadataState: "valid", metadataId: "metadata-uuid", metadataRevision: "missing-revision" };
    const stale = { status: "stale-refreshed" } as const;
    actions.getReconnectTargets.mockResolvedValueOnce(stale).mockResolvedValueOnce([assets[0]]);
    actions.reconnectAsset.mockResolvedValueOnce(stale);
    actions.removeMissingEntry.mockResolvedValueOnce(stale);
    setLibraryResult({ assets: [missing] });
    render(<App />);
    const choose = (item: string) => {
      fireEvent.contextMenu(assetRows()[0]);
      fireEvent.click(within(screen.getByRole("menu", { name: "Actions for Old Fox.stl" })).getByRole("menuitem", { name: item }));
    };
    choose("Reconnect metadata");
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    choose("Reconnect metadata");
    await screen.findByRole("dialog", { name: "Reconnect metadata" });
    fireEvent.change(screen.getByRole("combobox", { name: "Existing file in same folder" }), { target: { value: assets[0].id } });
    fireEvent.click(screen.getByRole("button", { name: "Review reconnect" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm reconnect" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    choose("Remove missing entry");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove entry" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each(["Cancel", "Escape"])("returns focus to the missing row after context-menu removal %s", async (dismiss) => {
    const missing: Asset = { ...assets[0], status: "missing", metadataState: "valid", metadataId: "metadata-uuid" };
    setLibraryResult({ assets: [missing] });
    render(<App />);
    const row = assetRows()[0];
    row.focus();
    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove missing entry" }));
    const dialog = await screen.findByRole("dialog");
    if (dismiss === "Cancel") fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    else fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it("shows removal failure once inside the dialog and retains it after Cancel", async () => {
    const missing: Asset = { ...assets[0], status: "missing", metadataState: "valid", metadataId: "metadata-uuid" };
    const failure = { message: "Source exists again; rescan before removing it", path: "/Users/test/Workshop/Gear.stl", details: "File returned after the last scan" };
    actions.removeMissingEntry.mockResolvedValue(false);
    setLibraryResult({ assets: [missing] });
    const { rerender } = render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Remove missing entry" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove entry" }));
    await waitFor(() => expect(actions.removeMissingEntry).toHaveBeenCalledWith(missing));
    setLibraryResult({ assets: [missing], error: failure });
    rerender(<App />);
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toContain(failure.message));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getAllByText(failure.message)).toHaveLength(1);
    expect(within(dialog).queryByText(/Review the library error/)).toBeNull();
    const details = within(dialog).getByText(failure.path).closest("details")!;
    expect(details.open).toBe(false);
    fireEvent.click(within(dialog).getByText("Technical details"));
    expect(details.open).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(failure.message);
  });

  it("clears an earlier operation error before opening removal confirmation", () => {
    const missing: Asset = { ...assets[0], status: "missing", metadataState: "valid", metadataId: "metadata-uuid" };
    setLibraryResult({ assets: [missing], error: { message: "Earlier operation failed", path: null, details: null } });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Remove missing entry" }));
    expect(actions.dismissError).toHaveBeenCalledOnce();
  });

  it("keeps missing entry removal unavailable without valid metadata", () => {
    const blocked: Asset = { ...assets[0], status: "missing", metadataState: "blocked", metadataId: "metadata-uuid", metadataRevision: "missing-revision" };
    setLibraryResult({ assets: [blocked] });
    render(<App />);
    fireEvent.click(assetRows()[0]);
    expect((screen.getByRole("button", { name: /Remove missing entry/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps missing asset file actions, including path copies, disabled", () => {
    const missing = { ...assets[0], status: "missing" as const, metadataState: "valid" as const, metadataId: "metadata-uuid" };
    setLibraryResult({ assets: [missing] });
    render(<App />);
    fireEvent.contextMenu(assetRows()[0]);
    const menu = screen.getByRole("menu", { name: "Actions for Gear.stl" });
    expect((within(menu).getByRole("menuitem", { name: "Copy full path" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(menu).getByRole("menuitem", { name: "Copy relative path" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Relative path/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(actions.performAction).not.toHaveBeenCalled();
  });

  it("shows successful metadata validation with clean result", () => {
    const validation: import("./types").ValidationReport = { libraryId: library.id, assetsChecked: 12, validatedAt: "2026-10-05T10:00:00.000Z", issues: [] };
    setLibraryResult({ validation });
    render(<App />);
    expect(screen.getByText("Metadata validation passed")).toBeTruthy();
    expect(screen.getByText("No metadata integrity problems found.")).toBeTruthy();
  });

  it("fits the complete missing-entry menu inside the viewport", () => {
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { x: 0, y: 0, top: 0, left: 0, right: 224, bottom: this.classList.contains("asset-context-menu") ? 310 : 0, width: 224, height: this.classList.contains("asset-context-menu") ? 310 : 0, toJSON: () => ({}) };
    });
    try {
      const missing: Asset = { ...assets[0], status: "missing", metadataState: "valid", metadataId: "metadata-uuid" };
      setLibraryResult({ assets: [missing] });
      render(<App />);
      fireEvent.contextMenu(assetRows()[0], { clientX: window.innerWidth - 1, clientY: window.innerHeight - 1 });
      const menu = screen.getByRole("menu");
      expect(Number.parseFloat(menu.style.top) + 310).toBeLessThanOrEqual(window.innerHeight - 8);
      expect(Number.parseFloat(menu.style.left) + 224).toBeLessThanOrEqual(window.innerWidth - 8);
    } finally {
      measure.mockRestore();
    }
  });

  it("keeps portal context menu open on layout scroll and closes on user wheel", () => {
    render(<App />);
    fireEvent.contextMenu(assetRows()[0], { clientX: 420, clientY: 520 });
    const menu = screen.getByRole("menu");
    expect(menu.parentElement).toBe(document.body);
    fireEvent.scroll(screen.getByRole("table").parentElement!);
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.wheel(window);
    expect(screen.queryByRole("menu")).toBeNull();
  });
  it("runs validation and export from UI actions", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Validate metadata" }));
    fireEvent.click(screen.getByRole("button", { name: "Export JSON backup" }));
    expect(actions.validateMetadata).toHaveBeenCalledOnce();
    expect(actions.exportMetadata).toHaveBeenCalledOnce();
  });

  it("does not open asset when double-click originates in tag controls", () => {
    const existing = { ...assets[0], tags: ["category:gear"], status: "ready" as const };
    setLibraryResult({ assets: [existing] });
    render(<App />);
    fireEvent.doubleClick(screen.getByRole("button", { name: "category:gear" }));
    expect(actions.performAction).not.toHaveBeenCalled();
  });

  it("supports sortable selectable rows and optional columns", () => {
    render(<App />);
    const rows = assetRows();
    fireEvent.click(rows[0]);
    fireEvent.click(rows[1], { metaKey: true });
    expect(screen.getByText("2 items selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose visible columns" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Path" }));
    expect(screen.queryByRole("columnheader", { name: "Path" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
    expect(screen.getByRole("columnheader", { name: /^Name/ }).getAttribute("aria-sort")).toBe("descending");
  });

  describe("in-app updates integration", () => {
    it("performs silent background update check on mount when on desktop, disabled on browser", async () => {
      const checkSpy = vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({
        status: "available",
        version: "0.5.0",
        notes: "New release available",
      });

      render(<App />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /update available/i })).toBeDefined();
      });
      expect(checkSpy).toHaveBeenCalled();

      cleanup();
      checkSpy.mockClear();

      setLibraryResult({ isDesktop: false });
      render(<App />);

      const button = screen.getByRole("button", { name: /check for updates/i });
      expect((button as HTMLButtonElement).disabled).toBe(true);
      expect(checkSpy).not.toHaveBeenCalled();
    });

    it("allows manual offer confirmation and invokes installUpdate", async () => {
      vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({
        status: "available",
        version: "0.5.0",
        notes: "Release notes",
      });
      const installSpy = vi.spyOn(appUpdatesModule, "installUpdate").mockReturnValue(new Promise(() => {}));

      render(<App />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /update available/i })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      const dialog = screen.getByRole("dialog");
      expect(dialog).toBeDefined();

      const installBtn = within(dialog).getByRole("button", { name: /download and install/i });
      fireEvent.click(installBtn);

      // Install first waits for a running background refresh to stop.
      await waitFor(() => expect(installSpy).toHaveBeenCalledWith("0.5.0", expect.any(Function)));
    });

    it("blocks install when busy with scans, editing notes, or open dialogs", async () => {
      vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({
        status: "available",
        version: "0.5.0",
        notes: "Release notes",
      });

      // 1. Scanning
      setLibraryResult({ scanning: true });
      const { rerender } = render(<App />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /update available/i })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      let dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText(/scan in progress/i)).toBeDefined();
      let installBtn = within(dialog).getByRole("button", { name: /download and install/i });
      expect((installBtn as HTMLButtonElement).disabled).toBe(true);

      fireEvent.click(within(dialog).getByRole("button", { name: /later/i }));

      // 2. Editing notes
      setLibraryResult({ scanning: false, editingNotesAssetId: "asset-1" });
      rerender(<App />);

      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText(/notes edit in progress/i)).toBeDefined();
      installBtn = within(dialog).getByRole("button", { name: /download and install/i });
      expect((installBtn as HTMLButtonElement).disabled).toBe(true);

      fireEvent.click(within(dialog).getByRole("button", { name: /later/i }));

      // 3. Delete confirmation open
      setLibraryResult({ editingNotesAssetId: null });
      rerender(<App />);

      fireEvent.click(assetRows()[0]);
      fireEvent.click(screen.getByRole("button", { name: /delete this item/i }));
      expect(screen.getByRole("dialog", { name: /delete/i })).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      const dialogs = screen.getAllByRole("dialog");
      const updateDialog = dialogs.find((d) => within(d).queryByRole("button", { name: /download and install/i }));
      expect(updateDialog).toBeDefined();
      expect(within(updateDialog!).getByText(/delete confirmation open/i)).toBeDefined();
      installBtn = within(updateDialog!).getByRole("button", { name: /download and install/i });
      expect((installBtn as HTMLButtonElement).disabled).toBe(true);
    });

    it("synchronously blocks install via getBlockedReason if an inline tag-add-input has unconfirmed text", async () => {
      vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({
        status: "available",
        version: "0.5.0",
        notes: "Release notes",
      });
      const installSpy = vi.spyOn(appUpdatesModule, "installUpdate");

      render(<App />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /update available/i })).toBeDefined();
      });

      const tagInputs = screen.getAllByRole("combobox", { name: "Add tag" });
      fireEvent.change(tagInputs[0], { target: { value: "unconfirmed-tag-draft" } });

      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      const dialog = screen.getByRole("dialog");

      const installBtn = within(dialog).getByRole("button", { name: /download and install/i });
      expect((installBtn as HTMLButtonElement).disabled).toBe(false);

      fireEvent.click(installBtn);

      expect(installSpy).not.toHaveBeenCalled();
      expect(within(dialog).getByText(/unsaved tag input draft/i)).toBeDefined();
    });

    it("sets .app-shell inert during installation while update dialog portal remains interactive", async () => {
      vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({
        status: "available",
        version: "0.5.0",
        notes: "Release notes",
      });

      let progressCb: ((p: any) => void) | undefined;
      vi.spyOn(appUpdatesModule, "installUpdate").mockImplementation((_v, cb) => {
        progressCb = cb;
        return new Promise(() => {});
      });

      const { container } = render(<App />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /update available/i })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      const dialog = screen.getByRole("dialog");

      const installBtn = within(dialog).getByRole("button", { name: /download and install/i });
      fireEvent.click(installBtn);

      const appShell = container.querySelector(".app-shell");
      await waitFor(() => expect(appShell?.hasAttribute("inert")).toBe(true));

      expect(appShell?.contains(dialog)).toBe(false);
      expect(document.body.contains(dialog)).toBe(true);
      expect(dialog.closest("[inert]")).toBeNull();

      act(() => {
        progressCb?.({ phase: "downloading", downloaded: 1000, total: 2000 });
      });
      expect(within(dialog).getByText(/50%/)).toBeDefined();
    });

    it("removes inert on install failure with literal native string rejection without clearing selection, query, or drafts", async () => {
      vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({
        status: "available",
        version: "0.5.0",
        notes: "Release notes",
      });

      const nativeError = "Update download or signature verification failed: invalid checksum";
      vi.spyOn(appUpdatesModule, "installUpdate").mockRejectedValue(nativeError);

      const { container } = render(<App />);

      const searchInput = screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
      fireEvent.change(searchInput, { target: { value: "Gear" } });
      fireEvent.click(assetRows()[0]);
      expect(assetRows()[0].getAttribute("aria-selected")).toBe("true");

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /update available/i })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      const dialog = screen.getByRole("dialog");

      const installBtn = within(dialog).getByRole("button", { name: /download and install/i });
      fireEvent.click(installBtn);

      const appShell = container.querySelector(".app-shell");

      await waitFor(() => {
        expect(within(dialog).getByText(nativeError)).toBeDefined();
      });

      expect(appShell?.hasAttribute("inert")).toBe(false);
      expect(searchInput.value).toBe("Gear");
      expect(assetRows()[0].getAttribute("aria-selected")).toBe("true");
    });
  });
});

describe("tag rename menus", () => {
  const renameTags = ["status", "status:printed", "oole:identity", "favorite"];
  const taggedAsset: Asset = { ...assets[0], tags: renameTags, status: "ready" };
  let rectSpy: ReturnType<typeof vi.spyOn> | null = null;

  function sidebar(): HTMLElement {
    return screen.getByRole("complementary", { name: "Library navigation" });
  }
  function tagButton(name: string): HTMLButtonElement {
    return within(sidebar()).getByRole<HTMLButtonElement>("button", { name });
  }
  function groupButton(group: string): HTMLButtonElement {
    return [...sidebar().querySelectorAll<HTMLButtonElement>(".group-toggle")].find((button) => button.querySelector("span")?.textContent === group)!;
  }
  function renameRequest(): { mode: string | null; source: string | null } {
    const dialog = screen.queryByRole("dialog", { name: /^Rename (tag|prefix group)$/ });
    if (!dialog) return { mode: null, source: null };
    const current = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Current name" }).value;
    return within(dialog).queryByRole("heading", { name: "Rename prefix group" })
      ? { mode: "prefix", source: current.replace(/:$/, "") }
      : { mode: "exact", source: current };
  }
  function menuItems(menu: HTMLElement): string[] {
    return within(menu).getAllByRole("menuitem").map((item) => item.textContent ?? "");
  }
  function mockRects(): void {
    rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const box = (left: number, top: number, width: number, height: number) => ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) });
      if (this.classList.contains("tag-nav") || this.classList.contains("group-toggle")) return box(40, 180, 200, 26);
      if (this.classList.contains("asset-context-menu")) return box(0, 0, 224, 90);
      return box(0, 0, 0, 0);
    });
  }

  beforeEach(() => {
    setLibraryResult({ assets: [taggedAsset] });
  });
  afterEach(() => {
    rectSpy?.mockRestore();
    rectSpy = null;
  });

  it("opens a pointer menu with the exact action and the prefix action for a colon-bearing tag", () => {
    render(<App />);
    fireEvent.contextMenu(tagButton("identity1"), { clientX: 120, clientY: 220 });
    const menu = screen.getByRole("menu", { name: "Actions for tag oole:identity" });
    expect(menu.parentElement).toBe(document.body);
    expect(within(menu).getByText("Tag oole:identity")).toBeTruthy();
    expect(menuItems(menu)).toEqual(["Exclude tag oole:identity", "Rename tag oole:identity", "Remove tag oole:identity from all items…", "Rename prefix group oole:", "Pin category oole"]);
    expect(menu.className).toContain("asset-context-menu");
  });

  it("offers only the exact action for a plain tag", () => {
    render(<App />);
    fireEvent.contextMenu(tagButton("favorite1"));
    expect(menuItems(screen.getByRole("menu", { name: "Actions for tag favorite" }))).toEqual(["Exclude tag favorite", "Rename tag favorite", "Remove tag favorite from all items…"]);
    expect(groupButton("favorite")).toBeUndefined();
  });

  it("keeps a plain tag exact-only when a colon-bearing tag shares its first segment", () => {
    render(<App />);
    fireEvent.contextMenu(tagButton("status1"));
    expect(menuItems(screen.getByRole("menu", { name: "Actions for tag status" }))).toEqual(["Exclude tag status", "Rename tag status", "Remove tag status from all items…"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(tagButton("printed1"));
    expect(menuItems(screen.getByRole("menu", { name: "Actions for tag status:printed" }))).toEqual(["Exclude tag status:printed", "Rename tag status:printed", "Remove tag status:printed from all items…", "Rename prefix group status:", "Pin category status"]);
  });

  it("offers the prefix action from the group action and never an exact action there", () => {
    render(<App />);
    fireEvent.contextMenu(groupButton("status"));
    const menu = screen.getByRole("menu", { name: "Actions for prefix group status:" });
    expect(within(menu).getByText("Prefix group status:")).toBeTruthy();
    expect(menuItems(menu)).toEqual(["List items with any status tag", "List items with no status tag", "Rename prefix group status:", "Remove all status tags from all items…", "Pin category status"]);
  });

  function groupOrder(): (string | null | undefined)[] {
    return [...sidebar().querySelectorAll<HTMLButtonElement>(".group-toggle")].map((button) => button.querySelector("span")?.textContent);
  }

  it("pins a category from the group menu, closes the menu and says where it went", async () => {
    actions.setCategoryPinned.mockResolvedValue(true);
    render(<App />);
    fireEvent.contextMenu(groupButton("status"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin category status" }));
    expect(actions.setCategoryPinned).toHaveBeenCalledWith("status", true);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(await screen.findByText("Pinned category status. It is now at the top of the tag list.")).toBeTruthy();
  });

  it("pins from a tag's own menu too, and says nothing when the save failed", async () => {
    actions.setCategoryPinned.mockResolvedValue(false);
    render(<App />);
    fireEvent.contextMenu(tagButton("identity1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin category oole" }));
    expect(actions.setCategoryPinned).toHaveBeenCalledWith("oole", true);
    // Let the rejected save settle and React flush, then check that nothing was announced.
    await act(async () => { await actions.setCategoryPinned.mock.results[0]?.value; });
    expect(screen.queryByText(/Pinned category/)).toBeNull();
  });

  it("lists pinned categories first, marks them by text, and offers Unpin", () => {
    actions.setCategoryPinned.mockResolvedValue(true);
    setLibraryResult({ assets: [taggedAsset], pinnedCategories: ["status"] });
    render(<App />);
    expect(groupOrder()).toEqual(["status", "oole"]);
    expect(groupButton("status").getAttribute("aria-label")).toBe("status group, 1 item, pinned");
    expect(groupButton("oole").getAttribute("aria-label")).toBe("oole group, 1 item");
    expect(groupButton("status").querySelector(".group-pin")).not.toBeNull();
    expect(groupButton("oole").querySelector(".group-pin")).toBeNull();
    fireEvent.contextMenu(groupButton("status"));
    expect(menuItems(screen.getByRole("menu", { name: "Actions for prefix group status:" }))).toEqual(["List items with any status tag", "List items with no status tag", "Rename prefix group status:", "Remove all status tags from all items…", "Unpin category status"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Unpin category status" }));
    expect(actions.setCategoryPinned).toHaveBeenCalledWith("status", false);
  });

  it("keeps alphabetical order inside the pinned and the unpinned part", () => {
    const wide: Asset = { ...taggedAsset, tags: ["alpha:a", "beta:b", "gamma:c", "delta:d"] };
    setLibraryResult({ assets: [wide], pinnedCategories: ["gamma", "beta"] });
    render(<App />);
    expect(groupOrder()).toEqual(["beta", "gamma", "alpha", "delta"]);
  });

  it("shows no group for a pinned category that nothing in this folder carries", () => {
    setLibraryResult({ assets: [taggedAsset], pinnedCategories: ["ghost"] });
    render(<App />);
    expect(groupOrder()).toEqual(["oole", "status"]);
    expect(screen.queryByText("ghost")).toBeNull();
  });

  it("does not offer a pin for a plain tag", () => {
    render(<App />);
    fireEvent.contextMenu(tagButton("favorite1"));
    expect(menuItems(screen.getByRole("menu", { name: "Actions for tag favorite" })).some((item) => /pin/i.test(item))).toBe(false);
  });

  it("collapses the group on a click on its header instead of opening the menu", () => {
    render(<App />);
    fireEvent.click(groupButton("oole"));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(groupButton("oole").getAttribute("aria-expanded")).toBe("false");
  });

  it("labels the full normalized name and mode, not the displayed suffix or raw casing", () => {
    setLibraryResult({ assets: [{ ...assets[0], tags: [" Mixed:Case "], status: "ready" }] });
    render(<App />);
    fireEvent.contextMenu(tagButton("Case1"));
    const menu = screen.getByRole("menu", { name: "Actions for tag mixed:case" });
    expect(menuItems(menu)).toEqual(["Exclude tag mixed:case", "Rename tag mixed:case", "Remove tag mixed:case from all items…", "Rename prefix group mixed:", "Pin category mixed"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Rename tag mixed:case" }));
    expect(renameRequest()).toEqual({ mode: "exact", source: "mixed:case" });
  });

  it.each([
    ["ContextMenu", { key: "ContextMenu" }],
    ["Shift+F10", { key: "F10", shiftKey: true }],
  ])("opens the menu with %s, prevents the default, and anchors to the element rect", (_name, init) => {
    mockRects();
    render(<App />);
    const button = tagButton("identity1");
    button.focus();
    expect(fireEvent.keyDown(button, init)).toBe(false);
    const menu = screen.getByRole("menu", { name: "Actions for tag oole:identity" });
    expect(menu.style.left).toBe("40px");
    expect(menu.style.top).toBe("206px");
  });

  it("does not open a menu for F10 without Shift or for other keys", () => {
    render(<App />);
    const button = tagButton("identity1");
    expect(fireEvent.keyDown(button, { key: "F10" })).toBe(true);
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens the group menu from the keyboard", () => {
    render(<App />);
    const button = groupButton("status");
    expect(fireEvent.keyDown(button, { key: "F10", shiftKey: true })).toBe(false);
    expect(menuItems(screen.getByRole("menu"))).toEqual(["List items with any status tag", "List items with no status tag", "Rename prefix group status:", "Remove all status tags from all items…", "Pin category status"]);
  });

  it("ignores the duplicate keyboard-origin contextmenu event", () => {
    mockRects();
    render(<App />);
    const button = tagButton("identity1");
    fireEvent.keyDown(button, { key: "ContextMenu" });
    const duplicate = fireEvent.contextMenu(button, { clientX: 700, clientY: 500 });
    expect(duplicate).toBe(false);
    const menus = screen.getAllByRole("menu");
    expect(menus).toHaveLength(1);
    expect(menus[0].style.left).toBe("40px");
    expect(menus[0].style.top).toBe("206px");
  });

  it("still opens a pointer menu after a keyboard-opened one once a real mouse press happens", () => {
    mockRects();
    render(<App />);
    const button = tagButton("identity1");
    fireEvent.keyDown(button, { key: "ContextMenu" });
    fireEvent.mouseDown(button);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(button, { clientX: 300, clientY: 400 });
    expect(screen.getByRole("menu").style.left).toBe("300px");
  });

  it("focuses the first menu item on open and moves between items with the arrow keys", () => {
    render(<App />);
    fireEvent.contextMenu(tagButton("identity1"));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(document.activeElement).toBe(items[0]);
    expect(items).toHaveLength(5);
    fireEvent.keyDown(items[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(items[2], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[3]);
    fireEvent.keyDown(items[3], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[4]);
    // The keys and the colors at the end are one stop each.
    const [key, color] = within(screen.getByRole("menu")).getAllByRole("menuitemradio", { checked: true });
    fireEvent.keyDown(items[4], { key: "ArrowDown" });
    expect(document.activeElement).toBe(key);
    fireEvent.keyDown(key!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(color);
    fireEvent.keyDown(color!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "ArrowUp" });
    expect(document.activeElement).toBe(color);
  });

  it.each([
    ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
    ["outside click", () => fireEvent.mouseDown(document.body)],
    ["wheel", () => fireEvent.wheel(window)],
    ["Tab", () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Tab" })],
  ])("dismisses on %s and returns focus to the originating tag", (_name, dismiss) => {
    render(<App />);
    const button = tagButton("identity1");
    button.focus();
    fireEvent.contextMenu(button);
    expect(document.activeElement).not.toBe(button);
    dismiss();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(renameRequest()).toEqual({ mode: null, source: null });
  });

  it("returns focus to the group action after dismissing its menu", () => {
    render(<App />);
    const button = groupButton("oole");
    fireEvent.contextMenu(button);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(button);
  });

  it("keeps the tag menu inside the viewport", () => {
    rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const big = this.classList.contains("asset-context-menu");
      return { x: 0, y: 0, left: 0, top: 0, right: big ? 224 : 0, bottom: big ? 310 : 0, width: big ? 224 : 0, height: big ? 310 : 0, toJSON: () => ({}) };
    });
    render(<App />);
    fireEvent.contextMenu(tagButton("identity1"), { clientX: window.innerWidth - 1, clientY: window.innerHeight - 1 });
    const menu = screen.getByRole("menu");
    expect(Number.parseFloat(menu.style.top) + 310).toBeLessThanOrEqual(window.innerHeight - 8);
    expect(Number.parseFloat(menu.style.left) + 224).toBeLessThanOrEqual(window.innerWidth - 8);
  });

  it("focuses the originating tag before the menu closes and records the request", () => {
    render(<App />);
    const button = tagButton("identity1");
    const menuMountedWhenFocused: boolean[] = [];
    button.addEventListener("focus", () => menuMountedWhenFocused.push(document.querySelector(".asset-context-menu") !== null));
    fireEvent.contextMenu(button);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename prefix group oole:" }));
    expect(menuMountedWhenFocused).toEqual([true]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(renameRequest()).toEqual({ mode: "prefix", source: "oole" });
    // The dialog now takes focus, and returns it to the originating tag when it closes.
    expect(document.activeElement).toBe(within(screen.getByRole("dialog", { name: "Rename prefix group" })).getByRole("textbox", { name: /^New name for/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(button);
  });

  it("records an exact request from the exact action and a prefix request from the group action", () => {
    render(<App />);
    fireEvent.contextMenu(tagButton("printed1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename tag status:printed" }));
    expect(renameRequest()).toEqual({ mode: "exact", source: "status:printed" });
    // A second request is only possible once the first dialog is closed; see "second rename request while a dialog is open".
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(renameRequest()).toEqual({ mode: null, source: null });
    const group = groupButton("status");
    fireEvent.contextMenu(group);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename prefix group status:" }));
    expect(renameRequest()).toEqual({ mode: "prefix", source: "status" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(group);
  });

  it("falls back to the TAGS header when the source tag is gone at dismissal", () => {
    const { rerender } = render(<App />);
    fireEvent.contextMenu(tagButton("favorite1"));
    setLibraryResult({ assets: [{ ...taggedAsset, tags: ["status", "status:printed", "oole:identity"] }] });
    rerender(<App />);
    fireEvent.keyDown(document, { key: "Escape" });
    const header = within(sidebar()).getByText("Tags", { selector: ".nav-section-label" });
    expect(header.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(header);
  });

  it("restores focus to the tag after busy clears, not while its buttons are disabled", () => {
    const { rerender } = render(<App />);
    const button = tagButton("identity1");
    fireEvent.contextMenu(button);
    setLibraryResult({ assets: [taggedAsset], scanning: true });
    rerender(<App />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).not.toBe(button);
    setLibraryResult({ assets: [taggedAsset] });
    rerender(<App />);
    expect(document.activeElement).toBe(tagButton("identity1"));
  });

  it("does not open a menu or record a request while busy", () => {
    setLibraryResult({ assets: [taggedAsset], scanning: true });
    render(<App />);
    fireEvent.contextMenu(tagButton("identity1"));
    fireEvent.keyDown(groupButton("oole"), { key: "ContextMenu" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(renameRequest()).toEqual({ mode: null, source: null });
  });

  it("keeps a filter click as a filter and never starts a rename", () => {
    render(<App />);
    fireEvent.click(tagButton("identity1"));
    expect(tagButton("identity1").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(renameRequest()).toEqual({ mode: null, source: null });
  });

  it("does not nest buttons in the tag sidebar", () => {
    render(<App />);
    expect(sidebar().querySelectorAll("button button")).toHaveLength(0);
  });

  it("shows one menu at a time across row and tag menus", () => {
    render(<App />);
    fireEvent.contextMenu(assetRows()[0]);
    fireEvent.contextMenu(tagButton("identity1"));
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    expect(screen.getByRole("menu", { name: "Actions for tag oole:identity" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.contextMenu(assetRows()[0]);
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    expect(screen.getByRole("menu", { name: "Actions for Gear.stl" })).toBeTruthy();
  });

  it("drops an open menu and a recorded request when the library changes", () => {
    const { rerender } = render(<App />);
    fireEvent.contextMenu(tagButton("favorite1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename tag favorite" }));
    expect(renameRequest().source).toBe("favorite");
    fireEvent.contextMenu(tagButton("identity1"));
    setLibraryResult({ assets: [taggedAsset], library: secondLibrary, state: { ...libraryState, activeLibraryId: secondLibrary.id } });
    rerender(<App />);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(renameRequest()).toEqual({ mode: null, source: null });
  });
});

describe("tag rename integration", () => {
  const exact: RenameMapping = { mode: "exact", source: "status:printed", destination: "state:printed" };
  const prefix: RenameMapping = { mode: "prefix", source: "status", destination: "state" };

  function file(relativePath: string, tags: string[], metadataRevision = "rev-a"): Asset {
    return {
      id: relativePath, name: relativePath.split("/").pop() ?? relativePath, relativePath, kind: "file", extension: "stl",
      modifiedAt: "2026-10-01T10:00:00.000Z", sizeBytes: 1024, tags, status: tags.length ? "ready" : "untagged", metadataRevision,
    };
  }
  function folder(relativePath: string, tags: string[] = [], metadataRevision = "rev-a"): Asset {
    return { ...file(relativePath, tags, metadataRevision), kind: "folder", extension: null, modifiedAt: null, sizeBytes: null };
  }
  // The sidebar counts everything below the open folder: status:printed four times in the library, twice inside Models.
  const catalog: Asset[] = [
    file("Gear.stl", ["status:printed", "favorite"]),
    folder("Models", ["status:printed"]),
    file("Models/Dragon.stl", ["status:printed"]),
    file("Models/Elf.stl", ["favorite"]),
    folder("Models/Deep"),
    file("Models/Deep/Knight.stl", ["status:printed"]),
  ];
  function renamedCatalog(): Asset[] {
    return catalog.map((asset) => ({ ...asset, metadataRevision: "rev-b", tags: asset.tags.map((tag) => tag === "status:printed" ? "state:printed" : tag) }));
  }
  function target(relativePath: string): RenameTargetSummary {
    return { assetId: relativePath, relativePath, kind: "file", sidecarOwner: ".", duplicatesCollapsed: 0 };
  }
  function skippedRow(relativePath: string): RenameSkippedRow {
    return { assetId: relativePath, relativePath, kind: "file", reason: "missing", message: null };
  }
  function previewFor(overrides: Partial<RenamePreview> = {}): RenamePreview {
    const mapping = overrides.mapping ?? exact;
    return {
      previewId: "preview-1", libraryId: library.id, scanId: "scan-1", mapping,
      scan: { libraryId: library.id, scanId: "scan-1", assets: catalog.map((asset) => ({ ...asset, metadataRevision: "rev-scan" })), issues: [], scannedAt: "2026-11-04T00:00:00Z", catalogToken: "token-scan-1" },
      targets: [target("Gear.stl"), target("Models/Dragon.stl"), target("Models/Deep/Knight.stl")],
      fileCount: 3, folderCount: 1, sidecarCount: 3, destinationExists: false, collisions: [], duplicatesCollapsed: 0,
      skipped: [], uninspectable: [], savedSearchUpdateCount: 0, settingsRetry: false,
      ...overrides,
    };
  }
  function resultFor(overrides: Partial<RenameApplyResult> = {}): RenameApplyResult {
    return {
      previewId: "preview-1", libraryId: library.id, mapping: exact, committed: renamedCatalog().filter((asset) => asset.tags.includes("state:printed")),
      failed: [], unattempted: [], failingSidecar: null, skipped: [], uninspectable: [], savedSearches: [], error: null, outcome: "complete", queryMigrated: true,
      ...overrides,
    };
  }
  function savedSearch(id: string, name: string, query: string, libraryId = library.id): SavedSearch {
    return { id, libraryId, name, filters: { query, view: "all", matchMode: "all", kind: "all" } };
  }
  function deferred<T = void>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
  }

  let lastMigration: RenameMigration | null = null;
  let searches: SavedSearch[] = [];

  /** Preview mock that derives the migration with the real canonical helper, as the hook does. */
  function wirePreview(preview: RenamePreview = previewFor()): void {
    actions.previewTagRename.mockImplementation(async (input) => {
      lastMigration = deriveRenameMigration({ libraryId: library.id, activeFilters: input.activeFilters, savedSearches: searches, mapping: preview.mapping });
      return { status: "ready", preview, migration: lastMigration };
    });
  }
  /** Apply mock that mirrors the hook's compare-and-set through the binding it is given. */
  function wireApply(result: RenameApplyResult, gate?: Promise<void>): void {
    actions.applyTagRename.mockImplementation(async (_previewId, binding) => {
      if (gate) await gate;
      const { before, after, changed } = lastMigration!.activeQuery;
      let queryUpdated = false;
      if (result.outcome === "complete" && result.queryMigrated && changed && binding.read() === before) { binding.write(after); queryUpdated = true; }
      return { status: "applied", result, queryUpdated };
    });
  }

  function sidebar(): HTMLElement {
    return screen.getByRole("complementary", { name: "Library navigation" });
  }
  function tagButton(name: string): HTMLButtonElement {
    return within(sidebar()).getByRole<HTMLButtonElement>("button", { name });
  }
  function renameDialog(): HTMLElement {
    return screen.getByRole("dialog", { name: /^Rename (tag|prefix group)$/ });
  }
  function searchBox(): HTMLInputElement {
    return screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
  }
  function notices(): HTMLElement | null {
    return screen.queryByRole("region", { name: "Unfinished tag renames" });
  }
  function typeNewName(value: string): void {
    fireEvent.change(within(renameDialog()).getByRole("textbox", { name: /^New name for/ }), { target: { value } });
  }
  async function pressIn(root: HTMLElement, name: string | RegExp): Promise<void> {
    await act(async () => { fireEvent.click(within(root).getByRole("button", { name })); });
  }
  async function press(name: string | RegExp): Promise<void> {
    await pressIn(renameDialog(), name);
  }
  function openRename(tag: string, item: string): void {
    fireEvent.contextMenu(tagButton(tag));
    fireEvent.click(screen.getByRole("menuitem", { name: item }));
  }
  async function toConfirm(destination = "state:printed"): Promise<void> {
    typeNewName(destination);
    await press("Preview");
    await press("Review rename");
  }
  async function runRename(destination = "state:printed"): Promise<void> {
    await toConfirm(destination);
    await press("Confirm rename");
  }
  async function closeWithEscape(): Promise<void> {
    await act(async () => { fireEvent.keyDown(renameDialog(), { key: "Escape" }); });
  }
  /** Opens the in-app update dialog; the available-update mock must be set before App renders. */
  async function openUpdateDialog(): Promise<HTMLElement> {
    fireEvent.click(await screen.findByRole("button", { name: /update available/i }));
    const updateDialog = screen.getAllByRole("dialog").find((candidate) => within(candidate).queryByRole("button", { name: /download and install/i }));
    expect(updateDialog).toBeDefined();
    return updateDialog!;
  }
  function offerUpdate(): void {
    vi.mocked(appUpdatesModule.checkForUpdates).mockResolvedValue({ status: "available", version: "0.5.0", notes: "Release notes" });
  }
  function installButton(dialog: HTMLElement): HTMLButtonElement {
    return within(dialog).getByRole<HTMLButtonElement>("button", { name: /download and install/i });
  }
  function switchLibrary(rerender: (ui: React.ReactElement) => void): void {
    setLibraryResult({ assets: catalog, library: secondLibrary, state: { ...libraryState, activeLibraryId: secondLibrary.id } });
    rerender(<App />);
  }

  beforeEach(() => {
    actions.previewTagRename.mockReset();
    actions.applyTagRename.mockReset();
    actions.cancelTagRenamePreview.mockReset();
    actions.cancelTagRenamePreview.mockResolvedValue(false);
    lastMigration = null;
    searches = [];
    setLibraryResult({ assets: catalog });
    wirePreview();
    wireApply(resultFor());
  });

  describe("dialog mounting", () => {
    it("mounts the real dialog for the recorded request and no longer leaks the request into data attributes", () => {
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      const dialog = renameDialog();
      expect(within(dialog).getByRole("textbox", { name: "Current name" })).toHaveProperty("value", "status:printed");
      expect(document.querySelector(".app-shell")!.hasAttribute("data-rename-mode")).toBe(false);
      expect(document.querySelector(".app-shell")!.hasAttribute("data-rename-source")).toBe(false);
    });

    it("mounts a prefix dialog from the group action", () => {
      render(<App />);
      openRename("printed4", "Rename prefix group status:");
      expect(screen.getByRole("dialog", { name: "Rename prefix group" })).toBeTruthy();
      expect(within(renameDialog()).getByRole("textbox", { name: "Current name" })).toHaveProperty("value", "status:");
    });

    it("passes hook flags, scan progress and the live filters and library searches to the dialog", async () => {
      searches = [savedSearch("s1", "Printed models", "status:printed"), savedSearch("s9", "Elsewhere", "status:printed", secondLibrary.id)];
      setLibraryResult({ assets: catalog, savedSearches: searches.filter((search) => search.libraryId === library.id) });
      const { rerender } = render(<App />);
      fireEvent.click(tagButton("printed4"));
      openRename("printed4", "Rename tag status:printed");
      typeNewName("state:printed");
      await press("Preview");
      expect(actions.previewTagRename).toHaveBeenCalledExactlyOnceWith({
        mode: "exact", source: "status:printed", destination: "state:printed",
        activeFilters: { query: "status:printed", view: "all", matchMode: "all", kind: "all" },
      });
      expect(within(renameDialog()).getByText("Printed models")).toBeTruthy();
      expect(within(renameDialog()).queryByText("Elsewhere")).toBeNull();

      typeNewName("state:printed2");
      setLibraryResult({ assets: catalog, savedSearches: [], renamePreviewing: true, renameProgress: 42 });
      rerender(<App />);
      expect(renameDialog().textContent).toMatch(/42 items visited/);
    });

    it("keeps the dialog open and never mounts a second one for the same request across hook updates", () => {
      const { rerender } = render(<App />);
      openRename("printed4", "Rename tag status:printed");
      typeNewName("state:printed");
      setLibraryResult({ assets: renamedCatalog() });
      rerender(<App />);
      expect(screen.getAllByRole("dialog", { name: "Rename tag" })).toHaveLength(1);
      expect(within(renameDialog()).getByRole<HTMLInputElement>("textbox", { name: /^New name for/ }).value).toBe("state:printed");
    });
  });

  describe("second rename request while a dialog is open", () => {
    function noTagMenu(): void {
      expect(screen.queryByRole("menu", { name: /^Actions for (tag|prefix group)/ })).toBeNull();
    }

    it("never opens a tag menu from the page behind the dialog, so the open dialog cannot receive new props", async () => {
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      typeNewName("state:printed");
      await press("Preview");
      expect(within(renameDialog()).getByRole("region", { name: "Rename preview" })).toBeTruthy();

      // Focus has left the dialog (Shift+Tab from body text is not trapped); the page behind it is still reachable.
      const other = tagButton("favorite2");
      other.focus();
      fireEvent.keyDown(other, { key: "F10", shiftKey: true });
      noTagMenu();
      fireEvent.keyDown(other, { key: "ContextMenu" });
      noTagMenu();
      fireEvent.contextMenu(other, { clientX: 40, clientY: 40 });
      noTagMenu();
      fireEvent.contextMenu(within(sidebar()).getByRole("button", { name: /^status group, / }));
      noTagMenu();

      expect(screen.getAllByRole("dialog", { name: /^Rename/ })).toHaveLength(1);
      expect(screen.getByRole("dialog", { name: "Rename tag" })).toBeTruthy();
      expect(within(renameDialog()).getByRole("textbox", { name: "Current name" })).toHaveProperty("value", "status:printed");
      expect(within(renameDialog()).getByRole<HTMLInputElement>("textbox", { name: /^New name for/ }).value).toBe("state:printed");
      expect(within(renameDialog()).getByRole("region", { name: "Rename preview" })).toBeTruthy();
    });

    it("opens tag menus again once the dialog is closed", async () => {
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await closeWithEscape();
      fireEvent.contextMenu(tagButton("favorite2"), { clientX: 40, clientY: 40 });
      expect(screen.getByRole("menu", { name: "Actions for tag favorite" })).toBeTruthy();
    });
  });

  describe("whole-library counts (UA-6)", () => {
    it.each([["the library root", false, "printed4"], ["a subfolder where the sidebar is scoped to that folder", true, "printed2"]])("shows whole-library counts from %s", async (_where, intoModels, sidebarName) => {
      render(<App />);
      if (intoModels) fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
      openRename(sidebarName, "Rename tag status:printed");
      typeNewName("state:printed");
      await press("Preview");
      const review = within(renameDialog()).getByRole("region", { name: "Rename preview" });
      const count = (label: string) => within(review).getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
      expect([count("Files"), count("Folders"), count("Sidecar files")]).toEqual(["3", "1", "3"]);
      expect(review.textContent).toMatch(/whole active library, including subfolders, not only the folder you are viewing/);
      // The sidebar stays scoped to the open folder and what is below it; only the dialog is whole-library.
      expect(within(sidebar()).getByRole("button", { name: sidebarName }).textContent).toContain(sidebarName.slice(-1));
    });
  });

  describe("session preservation", () => {
    it("keeps selection, folder, sort and column layout through preview and apply", async () => {
      const { rerender } = render(<App />);
      fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
      fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
      fireEvent.click(screen.getByRole("button", { name: "Choose visible columns" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Path" }));
      fireEvent.click(screen.getByRole("button", { name: "Choose visible columns" }));
      fireEvent.mouseDown(screen.getByRole("separator", { name: "Resize Name column" }), { clientX: 100 });
      fireEvent.mouseMove(window, { clientX: 160 });
      fireEvent.mouseUp(window);
      const dragon = () => assetRows().find((row) => row.textContent?.includes("Dragon.stl"))!;
      fireEvent.click(dragon());
      const snapshot = () => ({
        folder: screen.getByRole("navigation", { name: "Folder path" }).textContent,
        sort: screen.getByRole("columnheader", { name: /^Name/ }).getAttribute("aria-sort"),
        path: screen.queryByRole("columnheader", { name: "Path" }),
        width: (screen.getByRole("columnheader", { name: /^Name/ }) as HTMLElement).style.width,
        selected: dragon().getAttribute("aria-selected"),
        order: assetRows().map((row) => row.getAttribute("title")),
      });
      const before = snapshot();
      expect(before).toMatchObject({ sort: "descending", path: null, width: "315px", selected: "true" });
      expect(before.folder).toContain("Models");

      openRename("printed2", "Rename tag status:printed");
      typeNewName("state:printed");
      await press("Preview");
      // The hook replaces the catalog behind the modal with the fresh scan.
      setLibraryResult({ assets: previewFor().scan.assets });
      rerender(<App />);
      expect(snapshot()).toEqual(before);

      await press("Review rename");
      await press("Confirm rename");
      setLibraryResult({ assets: renamedCatalog() });
      rerender(<App />);
      expect(snapshot()).toEqual(before);
      expect(within(renameDialog()).getByRole("heading", { name: "Rename complete" })).toBeTruthy();
    });
  });

  describe("active query", () => {
    // Makes the query 'status:printed "Flexi status:printed Dragon"': the tag from the sidebar, the name text from the box.
    const nameText = "Flexi status:printed Dragon";
    function setQuery(): void {
      fireEvent.click(tagButton("printed4"));
      fireEvent.change(searchBox(), { target: { value: nameText } });
    }
    // No item has this name, so every tag shows 0 meanwhile; a tag is told apart by its value.
    const byValue = (tag: string) => sidebar().querySelector(`[data-drop-tag="${tag}"]`);

    it("migrates the active query on complete success and preserves the name text", async () => {
      render(<App />);
      setQuery();
      openRename("printed0", "Rename tag status:printed");
      await runRename();
      expect(lastMigration!.activeQuery.before).toBe('status:printed "Flexi status:printed Dragon"');
      expect(lastMigration!.activeQuery.after).toBe('state:printed "Flexi status:printed Dragon"');
      expect(searchBox().value).toBe(nameText);
      // The catalog behind the dialog still has the old tag, so the new one is listed with no items, and checked.
      expect(byValue("state:printed")!.getAttribute("aria-pressed")).toBe("true");
      expect(byValue("status:printed")!.getAttribute("aria-pressed")).toBe("false");
      expect(within(renameDialog()).getByText("Active query updated.")).toBeTruthy();
    });

    it.each([[true, "drops"], [false, "keeps"]])("a rename that wrote something (%s) %s the undo of a tag edit", async (wrote) => {
      const done = resultFor();
      wireApply(wrote ? done : { ...done, committed: [] });
      render(<App />);
      actions.editTags.mockImplementation(async (asset, _add, _remove, onChanged) => { onChanged?.([asset], [{ ...asset, tags: [...asset.tags, "flexi"] }]); return true; });
      const box = screen.getAllByRole("combobox", { name: "Add tag" })[0]!;
      fireEvent.change(box, { target: { value: "flexi" } });
      await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
      expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
      openRename("printed4", "Rename tag status:printed");
      await toConfirm();
      await act(async () => { fireEvent.click(within(renameDialog()).getByRole("button", { name: "Confirm rename" })); });
      expect(screen.queryByRole("button", { name: "Undo" }) === null).toBe(wrote);
    });

    it("hands the hook a binding that reads the live query at completion, so a mid-flight edit is never overwritten", async () => {
      const gate = deferred();
      wireApply(resultFor(), gate.promise);
      render(<App />);
      setQuery();
      openRename("printed0", "Rename tag status:printed");
      await toConfirm();
      await act(async () => { fireEvent.click(within(renameDialog()).getByRole("button", { name: "Confirm rename" })); });
      expect(actions.applyTagRename).toHaveBeenCalledOnce();
      expect(actions.applyTagRename.mock.calls[0]?.[0]).toBe("preview-1");
      fireEvent.change(searchBox(), { target: { value: "my own search" } });
      await act(async () => { gate.resolve(); });
      expect(searchBox().value).toBe("my own search");
      expect(within(renameDialog()).getByText(/edited while the rename ran, so it was left as you typed it/)).toBeTruthy();
    });

    it.each([
      ["partial", () => resultFor({ outcome: "partial", queryMigrated: false, committed: [renamedCatalog()[0]!], failed: [target("Models/Dragon.stl")], unattempted: [target("Models/Deep/Knight.stl")], failingSidecar: "Models", error: { message: "Disk full", path: null, details: null } })],
      ["settings-failed", () => resultFor({ outcome: "settings-failed", queryMigrated: false, error: { message: "Settings file is read-only", path: null, details: null } })],
    ])("leaves the active query alone after a %s outcome and shows the old-query limitation", async (_name, build) => {
      wireApply(build());
      render(<App />);
      setQuery();
      openRename("printed0", "Rename tag status:printed");
      await runRename();
      expect(searchBox().value).toBe(nameText);
      expect(byValue("status:printed")!.getAttribute("aria-pressed")).toBe("true");
      expect(byValue("state:printed")).toBeNull();
      expect(renameDialog().textContent).toMatch(/active query/i);
      expect(renameDialog().textContent).toMatch(/still use the old name|were not changed|not updated/);
    });
  });

  describe("undo", () => {
    type Undone = Extract<import("./useLibrary").UndoTagRenameOutcome, { status: "done" }>;
    const printed = catalog.filter((asset) => asset.tags.includes("status:printed"));
    const renamedRows = renamedCatalog().filter((asset) => asset.tags.includes("state:printed"));
    const undoButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Undo" });
    const line = () => document.querySelector(".move-notice")!.textContent;
    const undone = (over: Partial<Undone> = {}): Undone => ({ status: "done", tags: null, keptSearches: [], error: null, rest: null, ...over });
    const diskFull = { message: "Disk full", path: null, details: null };
    const partial = (committed: Asset[]) => resultFor({ outcome: "partial", queryMigrated: false, committed, failed: [target("Models/Dragon.stl")], error: diskFull });

    /** Like the hook: reports what was written, and the list then holds the new rows. */
    function wireRename(view: { rerender: (ui: React.ReactElement) => void }, result: RenameApplyResult): void {
      actions.applyTagRename.mockImplementation(async (_id, _binding, onRenamed) => {
        const now = new Map(result.committed.map((asset) => [asset.id, asset]));
        setLibraryResult({ assets: catalog.map((asset) => now.get(asset.id) ?? asset) });
        view.rerender(<App />);
        onRenamed?.({ mapping: result.mapping, before: printed, after: result.committed, searches: [], query: null, pin: null });
        return { status: "applied", result, queryUpdated: false };
      });
    }
    async function renameAndClose(result = resultFor()) {
      const view = render(<App />);
      wireRename(view, result);
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      await closeWithEscape();
      return view;
    }
    const clickUndo = () => act(async () => { fireEvent.click(undoButton()!); });

    it("takes the rename back with Cmd+Z and says so", async () => {
      actions.undoTagRename.mockReset().mockResolvedValue(undone());
      await renameAndClose();
      expect(line()).toBe("Renamed status:printed to state:printed on 4 items");
      await act(async () => { fireEvent.keyDown(document.body, { key: "z", metaKey: true }); });
      const [undo, changes] = actions.undoTagRename.mock.calls[0]!;
      expect(undo.total).toBe(4);
      expect(changes.map(({ asset, addTags, removeTags }) => [asset.relativePath, addTags, removeTags])).toEqual(printed.map((asset) => [asset.relativePath, ["status:printed"], ["state:printed"]]));
      expect(line()).toBe("Undone: renamed status:printed to state:printed on 4 items");
      expect(undoButton()).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("lists the items left out and the searches kept, and counts only the others", async () => {
      actions.undoTagRename.mockReset().mockResolvedValue(undone({ keptSearches: ["Printed models"] }));
      const view = await renameAndClose();
      setLibraryResult({ assets: renamedCatalog().filter((asset) => asset.name !== "Gear.stl") });
      view.rerender(<App />);
      await clickUndo();
      const dialog = screen.getByRole("dialog", { name: "Undone, with exceptions" });
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Gear.stl No longer there", "Printed models"]);
      expect(line()).toBe("Undone: renamed status:printed to state:printed on 3 items");
    });

    it("refuses when every item is gone, and keeps the offer", async () => {
      actions.undoTagRename.mockReset();
      const view = await renameAndClose();
      setLibraryResult({ assets: [folder("Else")] });
      view.rerender(<App />);
      await clickUndo();
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("Nothing was changed.");
      expect(actions.undoTagRename).not.toHaveBeenCalled();
      expect(undoButton()).toBeTruthy();
    });

    it("keeps the offer for the rest when a saved search couldn't be saved", async () => {
      await renameAndClose();
      actions.undoTagRename.mockReset().mockImplementation(async (undo) => undone({ error: diskFull, rest: { ...undo, items: [] } }));
      await clickUndo();
      const dialog = screen.getByRole("dialog", { name: "Undo didn't finish" });
      expect(dialog.textContent).toContain("The tags are back, but not every saved search, filter or pin.");
      expect(dialog.textContent).toContain("Disk full");
      await pressIn(dialog, "Close");
      actions.undoTagRename.mockResolvedValue(undone());
      await clickUndo();
      expect(actions.undoTagRename.mock.calls[1]![1]).toEqual([]);
      expect(line()).toBe("Undone: renamed status:printed to state:printed on 4 items");
    });

    it("undoes a rename that stopped halfway, and its unfinished notice goes away", async () => {
      actions.undoTagRename.mockReset().mockResolvedValue(undone());
      await renameAndClose(partial(renamedRows.slice(0, 1)));
      expect(notices()).toBeTruthy();
      await clickUndo();
      expect(actions.undoTagRename.mock.calls[0]![1].map(({ asset }) => asset.name)).toEqual(["Gear.stl"]);
      expect(notices()).toBeNull();
    });

    it.each([[true, "covers both parts"], [false, "gives no Undo once the first part's was closed"]])("finishing a rename (first undo still there: %s) %s", async (kept) => {
      const view = await renameAndClose(partial(renamedRows.slice(0, 1)));
      if (!kept) fireEvent.click(screen.getByRole("button", { name: "Close this message" }));
      wirePreview(previewFor({ previewId: "preview-2" }));
      wireRename(view, resultFor({ previewId: "preview-2", committed: renamedRows.slice(1) }));
      await pressIn(notices()!, /^Review outcome and retry/);
      await press("Preview remaining rows");
      await press("Review rename");
      await press("Confirm rename");
      await closeWithEscape();
      expect(notices()).toBeNull();
      expect(line()).toBe(`Renamed status:printed to state:printed on ${kept ? 4 : 3} items`);
      expect(undoButton() !== null).toBe(kept);
    });
  });

  describe("skipped rows", () => {
    it("warns before confirming and after completing that skipped rows may keep the old tag", async () => {
      wirePreview(previewFor({ skipped: [skippedRow("Gone/Old.stl")] }));
      wireApply(resultFor({ skipped: [skippedRow("Gone/Old.stl")] }));
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await toConfirm();
      expect(within(renameDialog()).getByRole("region", { name: "Confirm rename" }).textContent).toMatch(/1 skipped row keeps its old tag/);
      await press("Confirm rename");
      expect(within(renameDialog()).getByText(/1 skipped row may still have the old tag/)).toBeTruthy();
    });
  });

  describe("persistent outcome notice (UA-2)", () => {
    const partial = () => resultFor({
      outcome: "partial", queryMigrated: false, committed: [renamedCatalog()[0]!], failed: [target("Models/Dragon.stl")], unattempted: [target("Models/Deep/Knight.stl")],
      failingSidecar: "Models", error: { message: "Disk full", path: null, details: null },
    });
    const settingsFailed = () => resultFor({ outcome: "settings-failed", queryMigrated: false, error: { message: "Settings file is read-only", path: null, details: null } });

    it("shows no notice for a complete outcome", async () => {
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      await closeWithEscape();
      expect(notices()).toBeNull();
    });

    it.each([
      ["partial", "Escape", partial, /1 of 3 rows were renamed/],
      ["settings-failed", "Escape", settingsFailed, /saved searches were not updated/i],
      ["partial", "backdrop", partial, /1 of 3 rows were renamed/],
      ["settings-failed", "backdrop", settingsFailed, /saved searches were not updated/i],
    ] as const)("keeps a %s notice with retry access after %s dismissal, near the active filter", async (_name, how, build, text) => {
      wireApply(build());
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      if (how === "Escape") await closeWithEscape();
      else fireEvent.mouseDown(renameDialog().parentElement!);
      expect(screen.queryByRole("dialog", { name: /^Rename/ })).toBeNull();
      const region = notices()!;
      expect(region).toBeTruthy();
      expect(region.textContent).toMatch(text);
      expect(region.textContent).toMatch(/status:printed to state:printed/);
      expect(region.textContent).toMatch(/still use the old name/);
      expect(within(region).getByRole("button", { name: /^Review outcome and retry/ })).toBeTruthy();
      const filterBar = document.querySelector(".filter-bar")!;
      expect(filterBar.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(region.closest(".catalog-panel")).toBeTruthy();
    });

    it("reopens on the outcome from the notice and finishes with a complete retry, which clears the notice", async () => {
      wireApply(partial());
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      await closeWithEscape();

      wirePreview(previewFor({ previewId: "preview-2", targets: [target("Models/Dragon.stl"), target("Models/Deep/Knight.stl")] }));
      wireApply(resultFor({ previewId: "preview-2" }));
      await pressIn(notices()!, /^Review outcome and retry/);
      expect(within(renameDialog()).getByRole("heading", { name: "Rename partly applied" })).toBeTruthy();
      await press("Preview remaining rows");
      expect(actions.previewTagRename).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "exact", source: "status:printed", destination: "state:printed" }));
      await press("Review rename");
      await press("Confirm rename");
      expect(within(renameDialog()).getByRole("heading", { name: "Rename complete" })).toBeTruthy();
      expect(notices()).toBeNull();
    });

    it("keeps one notice per rename so a later failure never hides an earlier one", async () => {
      wireApply(settingsFailed());
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      await closeWithEscape();
      wirePreview(previewFor({ mapping: prefix }));
      wireApply(resultFor({ mapping: prefix, outcome: "settings-failed", queryMigrated: false, error: { message: "Settings file is read-only", path: null, details: null } }));
      openRename("printed4", "Rename prefix group status:");
      await runRename("state");
      await closeWithEscape();
      expect(within(notices()!).getAllByRole("button", { name: /^Review outcome and retry/ })).toHaveLength(2);
      // Completing one leaves the other.
      wirePreview(previewFor({ previewId: "preview-3", targets: [], fileCount: 0, folderCount: 0, sidecarCount: 0, settingsRetry: true, savedSearchUpdateCount: 1 }));
      wireApply(resultFor({ previewId: "preview-3", committed: [] }));
      await pressIn(notices()!, /^Review outcome and retry: status:printed to state:printed/);
      await press("Preview settings retry");
      await press("Review rename");
      await press("Confirm rename");
      await closeWithEscape();
      expect(within(notices()!).getAllByRole("button", { name: /^Review outcome and retry/ })).toHaveLength(1);
      expect(notices()!.textContent).toMatch(/status: to state:/);
    });

    it("clears the notice, and closes any dialog, when the library changes", async () => {
      wireApply(settingsFailed());
      const { rerender } = render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      await closeWithEscape();
      expect(notices()).toBeTruthy();
      switchLibrary(rerender);
      expect(notices()).toBeNull();
      expect(screen.queryByRole("dialog", { name: /^Rename/ })).toBeNull();
    });

    it("ignores an outcome reported for a library that is no longer active", async () => {
      const gate = deferred();
      wireApply(settingsFailed(), gate.promise);
      const { rerender } = render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await toConfirm();
      await act(async () => { fireEvent.click(within(renameDialog()).getByRole("button", { name: "Confirm rename" })); });
      switchLibrary(rerender);
      await act(async () => { gate.resolve(); });
      expect(notices()).toBeNull();
    });

    it("keeps a notice when an unrelated rename later completes", async () => {
      wireApply(settingsFailed());
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      await closeWithEscape();
      wirePreview(previewFor({ previewId: "preview-9", mapping: { mode: "exact", source: "favorite", destination: "starred" } }));
      wireApply(resultFor({ previewId: "preview-9", mapping: { mode: "exact", source: "favorite", destination: "starred" } }));
      openRename("favorite2", "Rename tag favorite");
      await runRename("starred");
      await closeWithEscape();
      expect(notices()).toBeTruthy();
    });
  });

  describe("zero-target retry and nothing left to migrate (UA2-3)", () => {
    const settingsFailed = () => resultFor({
      outcome: "settings-failed", queryMigrated: false, error: { message: "Settings file is read-only", path: null, details: null },
      savedSearches: [savedSearch("s1", "Printed models", "status:printed")],
    });

    async function reachNotice(): Promise<void> {
      searches = [savedSearch("s1", "Printed models", "status:printed")];
      setLibraryResult({ assets: catalog, savedSearches: searches });
      wireApply(settingsFailed());
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      await closeWithEscape();
    }

    it("completes a settings-only retry with zero targets, migrates the saved search and clears the notice", async () => {
      render(<App />);
      await reachNotice();
      wirePreview(previewFor({ previewId: "preview-2", targets: [], fileCount: 0, folderCount: 0, sidecarCount: 0, settingsRetry: true, savedSearchUpdateCount: 1 }));
      wireApply(resultFor({ previewId: "preview-2", committed: [], savedSearches: [savedSearch("s1", "Printed models", "state:printed")] }));
      await pressIn(notices()!, /^Review outcome and retry/);
      await press("Preview settings retry");
      expect(within(renameDialog()).getByText(/finishes the saved-search and active-query update from a rename already saved/i)).toBeTruthy();
      await press("Review rename");
      await press("Confirm rename");
      expect(actions.applyTagRename).toHaveBeenLastCalledWith("preview-2", expect.anything(), expect.any(Function));
      expect(within(renameDialog()).getByText(/Finished the saved-search update/)).toBeTruthy();
      expect(notices()).toBeNull();
    });

    it("lets the user dismiss the notice when no saved search is left to migrate", async () => {
      render(<App />);
      await reachNotice();
      wirePreview(previewFor({ previewId: "preview-2", targets: [], fileCount: 0, folderCount: 0, sidecarCount: 0, settingsRetry: true, savedSearchUpdateCount: 0 }));
      await pressIn(notices()!, /^Review outcome and retry/);
      await press("Preview settings retry");
      expect(within(renameDialog()).getByText(/nothing remains to migrate/i)).toBeTruthy();
      expect(within(renameDialog()).queryByRole("button", { name: "Review rename" })).toBeNull();
      await press("Dismiss notice");
      expect(notices()).toBeNull();
      expect(screen.queryByRole("dialog", { name: /^Rename/ })).toBeNull();
    });

    it("explains a rejected retry proof as 'saved searches changed; correct them manually' and lets the user dismiss it", async () => {
      const { rerender } = render(<App />);
      await reachNotice();
      wirePreview(previewFor({ previewId: "preview-2", targets: [], fileCount: 0, folderCount: 0, sidecarCount: 0, settingsRetry: true, savedSearchUpdateCount: 1 }));
      const gate = deferred();
      actions.applyTagRename.mockImplementation(async () => {
        await gate.promise;
        return { status: "failed" };
      });
      await pressIn(notices()!, /^Review outcome and retry/);
      await press("Preview settings retry");
      await press("Review rename");
      await act(async () => { fireEvent.click(within(renameDialog()).getByRole("button", { name: "Confirm rename" })); });
      // The hook records the native rejection before the call settles.
      setLibraryResult({ assets: catalog, savedSearches: searches, error: { message: "No editable rename targets and no verified settings retry; preview again", path: null, details: null } });
      rerender(<App />);
      await act(async () => { gate.resolve(); });
      expect(within(renameDialog()).getByRole("alert").textContent).toMatch(/saved searches changed; correct them manually/i);
      await press("Dismiss notice");
      expect(notices()).toBeNull();
      expect(screen.queryByRole("dialog", { name: /^Rename/ })).toBeNull();
    });
  });

  describe("updater blockers (UA-1, UA-9)", () => {
    it("allows installation when no rename state exists", async () => {
      offerUpdate();
      render(<App />);
      expect(installButton(await openUpdateDialog()).disabled).toBe(false);
    });

    it("blocks installation while the rename dialog is open, even before any preview", async () => {
      offerUpdate();
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      const updateDialog = await openUpdateDialog();
      expect(within(updateDialog).getByText(/tag rename dialog open/i)).toBeTruthy();
      expect(installButton(updateDialog).disabled).toBe(true);
      fireEvent.click(installButton(updateDialog));
      expect(vi.mocked(appUpdatesModule.installUpdate)).not.toHaveBeenCalled();
    });

    it("blocks installation once a preview is ready and while the apply is confirmed", async () => {
      offerUpdate();
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await toConfirm();
      const updateDialog = await openUpdateDialog();
      expect(within(updateDialog).getByText(/tag rename dialog open/i)).toBeTruthy();
      expect(installButton(updateDialog).disabled).toBe(true);
    });

    it.each([
      ["previewing", { renamePreviewing: true }],
      ["applying", { renameApplying: true }],
    ] as const)("blocks installation with the in-progress reason while the hook reports %s", async (_name, flags) => {
      offerUpdate();
      const { rerender } = render(<App />);
      openRename("printed4", "Rename tag status:printed");
      setLibraryResult({ assets: catalog, ...flags });
      rerender(<App />);
      const updateDialog = await openUpdateDialog();
      expect(within(updateDialog).getByText(/tag rename in progress/i)).toBeTruthy();
      expect(installButton(updateDialog).disabled).toBe(true);
    });

    it("blocks installation while an unresolved retry notice remains after the dialog closed, and unblocks once it is resolved", async () => {
      offerUpdate();
      wireApply(resultFor({ outcome: "settings-failed", queryMigrated: false, error: { message: "Settings file is read-only", path: null, details: null } }));
      render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await runRename();
      await closeWithEscape();
      let updateDialog = await openUpdateDialog();
      expect(within(updateDialog).getByText(/tag rename not finished/i)).toBeTruthy();
      expect(installButton(updateDialog).disabled).toBe(true);
      fireEvent.click(within(updateDialog).getByRole("button", { name: /later/i }));

      wirePreview(previewFor({ previewId: "preview-2", targets: [], fileCount: 0, folderCount: 0, sidecarCount: 0, settingsRetry: true, savedSearchUpdateCount: 0 }));
      await pressIn(notices()!, /^Review outcome and retry/);
      await press("Preview settings retry");
      await press("Dismiss notice");
      updateDialog = await openUpdateDialog();
      expect(installButton(updateDialog).disabled).toBe(false);
    });

    it("keeps the fixed update checks ahead of the rename reasons", async () => {
      offerUpdate();
      setLibraryResult({ assets: catalog, scanning: true });
      render(<App />);
      const updateDialog = await openUpdateDialog();
      expect(within(updateDialog).getByText(/scan in progress/i)).toBeTruthy();
    });
  });

  describe("busy controls and the hook error", () => {
    it("disables the library picker and sidebar tag actions while a preview or apply runs", () => {
      const { rerender } = render(<App />);
      expect(tagButton("favorite2").disabled).toBe(false);
      for (const flags of [{ renamePreviewing: true }, { renameApplying: true }]) {
        setLibraryResult({ assets: catalog, ...flags });
        rerender(<App />);
        expect(tagButton("favorite2").disabled).toBe(true);
        expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Rescan$/ }).disabled).toBe(true);
      }
    });

    it("shows the hook error once, inside the dialog, and dismisses it when the dialog closes", async () => {
      const { rerender } = render(<App />);
      openRename("printed4", "Rename tag status:printed");
      actions.dismissError.mockClear();
      setLibraryResult({ assets: catalog, error: { message: "Preview exploded", path: null, details: null } });
      rerender(<App />);
      expect(screen.queryByRole("button", { name: "Dismiss error" })).toBeNull();
      await act(async () => { fireEvent.click(within(renameDialog()).getByRole("button", { name: "Cancel" })); });
      expect(actions.dismissError).toHaveBeenCalledOnce();
    });

    it("clears an error that predates the dialog when it opens", () => {
      setLibraryResult({ assets: catalog, error: { message: "Older failure", path: null, details: null } });
      render(<App />);
      actions.dismissError.mockClear();
      openRename("printed4", "Rename tag status:printed");
      expect(actions.dismissError).toHaveBeenCalledOnce();
    });
  });

  describe("stale work and focus", () => {
    it("closes the dialog and cancels a running preview when the library changes", () => {
      const { rerender } = render(<App />);
      openRename("printed4", "Rename tag status:printed");
      actions.cancelTagRenamePreview.mockClear();
      switchLibrary(rerender);
      expect(screen.queryByRole("dialog", { name: /^Rename/ })).toBeNull();
      expect(actions.cancelTagRenamePreview).toHaveBeenCalledOnce();
    });

    it("cancels a running preview natively and leaves the catalog, selection and notices untouched", async () => {
      const gate = deferred<import("./useLibrary").RenamePreviewResult>();
      actions.previewTagRename.mockImplementation(() => gate.promise);
      render(<App />);
      fireEvent.click(assetRows()[0]!);
      openRename("printed4", "Rename tag status:printed");
      typeNewName("state:printed");
      await press("Preview");
      await act(async () => { fireEvent.keyDown(renameDialog(), { key: "Escape" }); });
      expect(actions.cancelTagRenamePreview).toHaveBeenCalledOnce();
      await act(async () => { gate.resolve({ status: "cancelled" }); });
      expect(within(renameDialog()).getByText(/Preview cancelled\. Nothing was changed/)).toBeTruthy();
      expect(assetRows()[0]!.getAttribute("aria-selected")).toBe("true");
      expect(actions.applyTagRename).not.toHaveBeenCalled();
      await act(async () => { fireEvent.keyDown(renameDialog(), { key: "Escape" }); });
      expect(notices()).toBeNull();
    });

    it("ignores an apply result that arrives after the app unmounted", async () => {
      const gate = deferred();
      wireApply(resultFor({ outcome: "settings-failed", queryMigrated: false, error: { message: "Settings file is read-only", path: null, details: null } }), gate.promise);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const view = render(<App />);
      openRename("printed4", "Rename tag status:printed");
      await toConfirm();
      await act(async () => { fireEvent.click(within(renameDialog()).getByRole("button", { name: "Confirm rename" })); });
      view.unmount();
      await act(async () => { gate.resolve(); });
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    });

    it("does not reopen the dialog for the new library", () => {
      const { rerender } = render(<App />);
      openRename("printed4", "Rename tag status:printed");
      switchLibrary(rerender);
      setLibraryResult({ assets: catalog });
      rerender(<App />);
      expect(screen.queryByRole("dialog", { name: /^Rename/ })).toBeNull();
    });

    it("returns focus to the originating tag when the dialog is cancelled", async () => {
      render(<App />);
      const origin = tagButton("favorite2");
      origin.focus();
      openRename("favorite2", "Rename tag favorite");
      expect(document.activeElement).toBe(within(renameDialog()).getByRole("textbox", { name: /^New name for/ }));
      await act(async () => { fireEvent.click(within(renameDialog()).getByRole("button", { name: "Cancel" })); });
      expect(document.activeElement).toBe(tagButton("favorite2"));
    });

    it("falls back to the TAGS header when the renamed tag has disappeared at close", async () => {
      const { rerender } = render(<App />);
      const favorite = { mode: "exact", source: "favorite", destination: "starred" } as const;
      wirePreview(previewFor({ mapping: favorite }));
      wireApply(resultFor({ mapping: favorite }));
      openRename("favorite2", "Rename tag favorite");
      await runRename("starred");
      setLibraryResult({ assets: catalog.map((asset) => ({ ...asset, tags: asset.tags.map((tag) => tag === "favorite" ? "starred" : tag) })) });
      rerender(<App />);
      await act(async () => { fireEvent.click(within(renameDialog()).getByRole("button", { name: "Close" })); });
      const header = within(sidebar()).getByText("Tags", { selector: ".nav-section-label" });
      expect(document.activeElement).toBe(header);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Usage analytics: consent dialog, topbar, events and install gate (T13)
// ---------------------------------------------------------------------------------------------------------------------
type UsageSummaryValue = import("./types").UsageSummary;
type ConsentResultValue = import("./types").UsageConsentResult;
const sharingUsage: UsageSummaryValue = { available: true, consent: "granted", saved: true };
const offUsage: UsageSummaryValue = { available: true, consent: "declined", saved: true };
const notSavedUsage: UsageSummaryValue = { available: true, consent: "declined", saved: false };
const undecidedUsage: UsageSummaryValue = { available: true, consent: "undecided", saved: true };

function usageMocks(result: ConsentResultValue = { status: "saved", usage: offUsage }) {
  return {
    setUsageConsent: vi.fn<(_: "granted" | "declined") => Promise<ConsentResultValue>>().mockResolvedValue(result),
    trackUsage: vi.fn<(_: import("./usage").UsageEvent) => void>(),
  };
}
type UsageMocks = ReturnType<typeof usageMocks>;
type UsageSetup = NonNullable<Parameters<typeof setLibraryResult>[0]> & { usage?: UsageSummaryValue; savingUsage?: boolean; mocks?: UsageMocks };
/** setLibraryResult plus the usage fields it doesn't know about. Call it again with the same mocks to change the hook state in place. */
function setUsage({ usage, savingUsage = false, mocks, ...rest }: UsageSetup = {}) {
  const base = rest.state ?? libraryState;
  setLibraryResult({ ...rest, state: usage ? { ...base, usage } : base });
  const current = vi.mocked(useLibrary)();
  vi.mocked(useLibrary).mockReturnValue({ ...current, savingUsage, ...(mocks ?? {}) });
}

const firstAskDialog = () => screen.getByRole("dialog", { name: "Share usage data?" });
const reviewDialog = () => screen.getByRole("dialog", { name: "Usage data" });
const anyUsageDialog = () => screen.queryByRole("dialog", { name: /^(Share usage data\?|Usage data)$/ });
const topbarUsageButton = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Usage data: / });
const statusRegion = () => {
  const region = document.querySelector<HTMLElement>('.topbar-right > [aria-live="polite"]');
  if (!region) throw new Error("Usage status region is missing");
  return region;
};
const actionLabels = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>(".dialog-actions button")].map((button) => button.textContent);
const describedText = (dialog: HTMLElement) => (dialog.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
async function click(element: HTMLElement) {
  await act(async () => { fireEvent.click(element); });
}
async function press(dialog: HTMLElement, name: string) {
  await click(within(dialog).getByRole("button", { name }));
}
/** Answers the first ask with a busy result, closes it and clears the call history, leaving the review dialog reachable. */
async function dismissFirstAsk(mocks: UsageMocks) {
  mocks.setUsageConsent.mockResolvedValueOnce({ status: "busy" });
  await press(firstAskDialog(), "No thanks");
  await press(firstAskDialog(), "Close");
  mocks.setUsageConsent.mockClear();
}

const narrowQuery = "(max-width: 1024px)";
function stubMatchMedia(narrow: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({ matches: narrow && query === narrowQuery, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() })),
  });
}
const scrollIntoView = vi.fn();

describe("usage consent", () => {
  beforeEach(() => {
    stubMatchMedia(false);
    scrollIntoView.mockClear();
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scrollIntoView });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  describe("when the first ask opens", () => {
    it("opens once when undecided on desktop and does not reopen after it is answered", async () => {
      const mocks = usageMocks();
      setUsage({ usage: undecidedUsage, mocks });
      const { rerender } = render(<App />);
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(firstAskDialog()).toBeTruthy();
      rerender(<App />);
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      await press(firstAskDialog(), "No thanks");
      expect(anyUsageDialog()).toBeNull();
      // The mocked state still reports undecided; the session already answered, so it stays closed.
      rerender(<App />);
      expect(anyUsageDialog()).toBeNull();
    });

    it("does not open when usage is unavailable", () => {
      setUsage({ usage: { available: false, consent: "undecided", saved: true }, mocks: usageMocks() });
      render(<App />);
      expect(anyUsageDialog()).toBeNull();
    });

    it.each([
      ["sharing", sharingUsage],
      ["not sharing and saved", offUsage],
      ["stopped and not saved", notSavedUsage],
    ])("does not open when the choice is already made (%s)", (_name, usage) => {
      setUsage({ usage, mocks: usageMocks() });
      render(<App />);
      expect(anyUsageDialog()).toBeNull();
    });

    it("does not reopen after the user dismissed it with Close", async () => {
      const mocks = usageMocks({ status: "busy" });
      setUsage({ usage: undecidedUsage, mocks });
      const { rerender } = render(<App />);
      await press(firstAskDialog(), "No thanks");
      await press(firstAskDialog(), "Close");
      expect(anyUsageDialog()).toBeNull();
      rerender(<App />);
      expect(anyUsageDialog()).toBeNull();
      expect(mocks.setUsageConsent).toHaveBeenCalledTimes(1);
    });

    it("waits while the update dialog is open and opens once it closes", async () => {
      vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({ status: "available", version: "0.5.0", notes: "Release notes" });
      const mocks = usageMocks();
      setUsage({ mocks });
      const { rerender } = render(<App />);
      await waitFor(() => expect(screen.getByRole("button", { name: /update available/i })).toBeDefined());
      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      const updateDialog = screen.getByRole("dialog");
      setUsage({ usage: undecidedUsage, mocks });
      rerender(<App />);
      expect(anyUsageDialog()).toBeNull();
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      fireEvent.click(within(updateDialog).getByRole("button", { name: /later/i }));
      expect(firstAskDialog()).toBeTruthy();
    });

    it("does not open while the backend has sent no usage", () => {
      setUsage({ mocks: usageMocks() });
      render(<App />);
      expect(anyUsageDialog()).toBeNull();
      expect(screen.queryByRole("button", { name: /^Usage data: / })).toBeNull();
    });

    it("does not open in browser mode", () => {
      setUsage({ usage: undecidedUsage, isDesktop: false, mocks: usageMocks() });
      render(<App />);
      expect(anyUsageDialog()).toBeNull();
    });

    it("still opens when a scan error is showing at load", () => {
      setUsage({ usage: undecidedUsage, error: { message: "Scan failed", path: null, details: null }, mocks: usageMocks() });
      render(<App />);
      expect(firstAskDialog()).toBeTruthy();
    });
  });

  describe("buttons and focus", () => {
    it("gives both choice buttons identical classes and type", () => {
      setUsage({ usage: undecidedUsage, mocks: usageMocks() });
      render(<App />);
      const [no, share] = [...firstAskDialog().querySelectorAll<HTMLButtonElement>(".dialog-actions button")];
      expect(no?.textContent).toBe("No thanks");
      expect(share?.textContent).toBe("Share usage data");
      expect(no?.className).toBe(share?.className);
      expect(no?.className).toBe("secondary-button");
      expect(no?.type).toBe("button");
      expect(share?.type).toBe("button");
    });

    it("focuses the dialog container on open and cycles Tab through the container and both buttons", () => {
      setUsage({ usage: undecidedUsage, mocks: usageMocks() });
      render(<App />);
      const dialog = firstAskDialog();
      expect(document.activeElement).toBe(dialog);
      fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Share usage data" }));
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Tab" });
      expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "No thanks" }));
    });

    it("sends Tab from the container to the first button", () => {
      setUsage({ usage: undecidedUsage, mocks: usageMocks() });
      render(<App />);
      const dialog = firstAskDialog();
      fireEvent.keyDown(dialog, { key: "Tab" });
      expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "No thanks" }));
    });

    it("describes the first ask by its body only", () => {
      setUsage({ usage: undecidedUsage, mocks: usageMocks() });
      render(<App />);
      const dialog = firstAskDialog();
      const ids = (dialog.getAttribute("aria-describedby") ?? "").split(" ");
      expect(ids).toHaveLength(1);
      const text = describedText(dialog);
      expect(text).toContain("Nothing is sent unless you choose Share usage data.");
      expect(text).toContain("Never sent:");
      expect(text).toContain("Google Analytics");
      expect(text).toContain("at the top of the app");
    });

    it("describes the review dialog by the Currently line and the body", () => {
      setUsage({ usage: sharingUsage, mocks: usageMocks() });
      render(<App />);
      fireEvent.click(topbarUsageButton());
      const dialog = reviewDialog();
      const ids = (dialog.getAttribute("aria-describedby") ?? "").split(" ");
      expect(ids).toHaveLength(2);
      expect(document.getElementById(ids[0]!)?.textContent).toBe("Currently: sharing usage data");
      expect(document.getElementById(ids[1]!)?.textContent).toContain("Never sent:");
    });
  });

  describe("first ask", () => {
    it("saves declined on Escape", async () => {
      const mocks = usageMocks();
      setUsage({ usage: undecidedUsage, mocks });
      render(<App />);
      await act(async () => { fireEvent.keyDown(firstAskDialog(), { key: "Escape" }); });
      expect(mocks.setUsageConsent).toHaveBeenCalledExactlyOnceWith("declined");
    });

    it("ignores an outside mouse-down (prevented, no native call) but not a mouse-down on the body text", () => {
      const mocks = usageMocks();
      setUsage({ usage: undecidedUsage, mocks });
      render(<App />);
      const dialog = firstAskDialog();
      expect(fireEvent.mouseDown(dialog.parentElement!)).toBe(false);
      expect(mocks.setUsageConsent).not.toHaveBeenCalled();
      expect(firstAskDialog()).toBe(dialog);
      const bodyText = dialog.querySelector<HTMLElement>(".usage-consent-body p");
      expect(bodyText).toBeTruthy();
      expect(fireEvent.mouseDown(bodyText!)).toBe(true);
      expect(mocks.setUsageConsent).not.toHaveBeenCalled();
    });

    it.each<[UsageMessageId, ConsentResultValue]>([
      ["busyAsk", { status: "busy" }],
      ["failedAsk", { status: "failed" }],
    ])("keeps the dialog open with the first-ask text after a %s result and moves focus to Close", async (id, result) => {
      const mocks = usageMocks(result);
      setUsage({ usage: undecidedUsage, mocks });
      render(<App />);
      await press(firstAskDialog(), "Share usage data");
      const dialog = firstAskDialog();
      expect(mocks.setUsageConsent).toHaveBeenCalledExactlyOnceWith("granted");
      expect(within(dialog).getByRole("alert").textContent).toBe(usageMessageText(id));
      expect(describedText(dialog)).toContain("Nothing is sent unless you choose Share usage data.");
      expect(actionLabels(dialog)).toEqual(["No thanks", "Share usage data"]);
      const close = within(dialog).getByRole("button", { name: "Close" });
      expect(document.activeElement).toBe(close);
      // Close comes before the choice buttons, so those don't move.
      const noThanks = within(dialog).getByRole("button", { name: "No thanks" });
      expect(close.compareDocumentPosition(noThanks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(statusRegion().textContent).toBe("");
    });

    it("leaves the app usable after Close", async () => {
      const mocks = usageMocks({ status: "busy" });
      setUsage({ usage: undecidedUsage, mocks });
      render(<App />);
      await press(firstAskDialog(), "No thanks");
      await press(firstAskDialog(), "Close");
      expect(anyUsageDialog()).toBeNull();
      fireEvent.click(assetRows()[0]!);
      expect(assetRows()[0]!.getAttribute("aria-selected")).toBe("true");
      expect(topbarUsageButton().textContent).toBe("Usage data: Off");
      expect(statusRegion().textContent).toBe("");
    });
  });
});

function useUsageEnvironment(narrow = false) {
  beforeEach(() => {
    stubMatchMedia(narrow);
    scrollIntoView.mockClear();
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scrollIntoView });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });
}
/** Renders with the given effective choice and opens the review dialog (after dismissing the first ask when undecided). */
async function openReview(usage: UsageSummaryValue, mocks: UsageMocks) {
  setUsage({ usage, mocks });
  const view = render(<App />);
  if (usage.consent === "undecided") await dismissFirstAsk(mocks);
  fireEvent.click(topbarUsageButton());
  return { ...view, dialog: reviewDialog() };
}

describe("usage consent review", () => {
  useUsageEnvironment();

  describe("review states", () => {
    it("sharing: Currently line, Turn off and Keep sharing", async () => {
      const { dialog } = await openReview(sharingUsage, usageMocks());
      expect(dialog.querySelector("h2")?.textContent).toBe("Usage data");
      expect(dialog.querySelector(".usage-consent-current")?.textContent).toBe("Currently: sharing usage data");
      expect(actionLabels(dialog)).toEqual(["Turn off", "Keep sharing"]);
    });

    it("not sharing and saved: Currently line, Turn on and Keep off", async () => {
      const { dialog } = await openReview(offUsage, usageMocks());
      expect(dialog.querySelector("h2")?.textContent).toBe("Usage data");
      expect(dialog.querySelector(".usage-consent-current")?.textContent).toBe("Currently: not sharing usage data");
      expect(actionLabels(dialog)).toEqual(["Turn on", "Keep off"]);
    });

    it("not sharing and not saved: names the unsaved choice, offers Save \"off\" and Turn on", async () => {
      const { dialog } = await openReview(notSavedUsage, usageMocks());
      expect(dialog.querySelector("h2")?.textContent).toBe("Usage data");
      expect(dialog.querySelector(".usage-consent-current")?.textContent).toBe("Currently: not sharing usage data. This choice isn't saved yet, so sharing will resume the next time the app opens.");
      expect(actionLabels(dialog)).toEqual(['Save "off"', "Turn on"]);
    });

    it("undecided after the first ask was closed: No thanks and Share usage data", async () => {
      const { dialog } = await openReview(undecidedUsage, usageMocks());
      expect(dialog.querySelector("h2")?.textContent).toBe("Usage data");
      expect(dialog.querySelector(".usage-consent-current")?.textContent).toBe("Currently: not sharing usage data. You haven't chosen yet.");
      expect(actionLabels(dialog)).toEqual(["No thanks", "Share usage data"]);
    });

    it.each([
      ["sharing", sharingUsage],
      ["not sharing and saved", offUsage],
      ["not sharing and not saved", notSavedUsage],
      ["undecided", undecidedUsage],
    ])("describes the recipient in the %s row without pointing at the topbar", async (_name, usage) => {
      const { dialog } = await openReview(usage, usageMocks());
      const text = describedText(dialog);
      expect(text).toContain("Google Analytics");
      expect(text).not.toContain("at the top of the app");
      expect(text).toContain("Currently:");
    });
  });

  describe("undecided review", () => {
    it.each<[string, ConsentResultValue]>([
      ["busy", { status: "busy" }],
      ["failed", { status: "failed" }],
    ])("keeps focus on the pressed button after a %s result and has exactly one close control", async (_name, result) => {
      const mocks = usageMocks();
      const { dialog } = await openReview(undecidedUsage, mocks);
      mocks.setUsageConsent.mockResolvedValue(result);
      const share = within(dialog).getByRole("button", { name: "Share usage data" });
      share.focus();
      await click(share);
      expect(mocks.setUsageConsent).toHaveBeenCalledExactlyOnceWith("granted");
      expect(within(dialog).getByRole("alert")).toBeTruthy();
      expect(document.activeElement).toBe(share);
      expect(within(dialog).getAllByRole("button", { name: /close/i })).toHaveLength(1);
      expect(within(dialog).queryByRole("button", { name: "Close" })).toBeNull();
    });
  });

  describe("scrolling the pressed button into view", () => {
    it("calls scrollIntoView with block nearest on the pressed button when focus stays on it", async () => {
      const mocks = usageMocks({ status: "busy" });
      const { dialog } = await openReview(offUsage, mocks);
      const turnOn = within(dialog).getByRole("button", { name: "Turn on" });
      turnOn.focus();
      scrollIntoView.mockClear();
      await click(turnOn);
      expect(document.activeElement).toBe(turnOn);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
      expect(scrollIntoView.mock.contexts).toContain(turnOn);
    });

    it("scrolls Save \"off\" into view after each stopped-not-saved result, including a repeat", async () => {
      // Native acceptance at 820×600 found the buttons half hidden after a repeated failure.
      const mocks = usageMocks({ status: "stoppedNotSaved", reason: "failed", usage: notSavedUsage });
      const { dialog } = await openReview(notSavedUsage, mocks);
      const saveOff = within(dialog).getByRole("button", { name: 'Save "off"' });
      saveOff.focus();
      scrollIntoView.mockClear();
      await click(saveOff);
      const focused = within(dialog).getByRole("button", { name: 'Save "off"' });
      expect(document.activeElement).toBe(focused);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
      expect(scrollIntoView.mock.contexts).toContain(focused);
      scrollIntoView.mockClear();
      await click(focused);
      expect(scrollIntoView.mock.contexts).toContain(within(dialog).getByRole("button", { name: 'Save "off"' }));
    });

    it("scrolls Close into view when the first ask can't save", async () => {
      const mocks = usageMocks({ status: "busy" });
      setUsage({ usage: undecidedUsage, mocks });
      render(<App />);
      const dialog = firstAskDialog();
      scrollIntoView.mockClear();
      await click(within(dialog).getByRole("button", { name: "No thanks" }));
      const close = within(dialog).getByRole("button", { name: "Close" });
      expect(document.activeElement).toBe(close);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
      expect(scrollIntoView.mock.contexts).toContain(close);
    });

    it("also scrolls it into view when focus had moved away from the pressed button", async () => {
      const mocks = usageMocks({ status: "failed" });
      const { dialog } = await openReview(offUsage, mocks);
      const turnOn = within(dialog).getByRole("button", { name: "Turn on" });
      scrollIntoView.mockClear();
      await click(turnOn);
      expect(document.activeElement).toBe(turnOn);
      expect(scrollIntoView.mock.contexts).toContain(turnOn);
    });
  });

  describe("dismissing without a choice", () => {
    it.each([
      ["sharing", sharingUsage],
      ["not sharing and saved", offUsage],
      ["not sharing and not saved", notSavedUsage],
      ["undecided", undecidedUsage],
    ])("makes no native call for Escape, an outside click or the close button (%s)", async (_name, usage) => {
      const mocks = usageMocks();
      const view = await openReview(usage, mocks);
      await act(async () => { fireEvent.keyDown(view.dialog, { key: "Escape" }); });
      expect(anyUsageDialog()).toBeNull();

      fireEvent.click(topbarUsageButton());
      fireEvent.mouseDown(reviewDialog().parentElement!);
      expect(anyUsageDialog()).toBeNull();

      fireEvent.click(topbarUsageButton());
      await click(within(reviewDialog()).getByRole("button", { name: "Close usage data" }));
      expect(anyUsageDialog()).toBeNull();
      expect(mocks.setUsageConsent).not.toHaveBeenCalled();
      expect(statusRegion().textContent).toBe("");
    });

    it.each([
      ["Keep sharing", sharingUsage],
      ["Keep off", offUsage],
    ])("%s closes the dialog without a native call", async (name, usage) => {
      const mocks = usageMocks();
      const { dialog } = await openReview(usage, mocks);
      await press(dialog, name);
      expect(anyUsageDialog()).toBeNull();
      expect(mocks.setUsageConsent).not.toHaveBeenCalled();
      expect(statusRegion().textContent).toBe("");
    });
  });

  describe("stopped, not saved", () => {
    it("moves focus to Save \"off\", which saves declined when pressed again", async () => {
      const mocks = usageMocks();
      mocks.setUsageConsent.mockImplementationOnce(async () => {
        setUsage({ usage: notSavedUsage, mocks });
        return { status: "stoppedNotSaved", reason: "busy", usage: notSavedUsage };
      });
      const { dialog, rerender } = await openReview(sharingUsage, mocks);
      const turnOff = within(dialog).getByRole("button", { name: "Turn off" });
      turnOff.focus();
      await click(turnOff);
      rerender(<App />);
      expect(within(dialog).getByRole("alert").textContent).toBe(usageMessageText("stoppedBusy"));
      expect(actionLabels(dialog)).toEqual(['Save "off"', "Turn on"]);
      const saveOff = within(dialog).getByRole("button", { name: 'Save "off"' });
      expect(document.activeElement).toBe(saveOff);
      expect(within(dialog).queryByRole("button", { name: /try again/i })).toBeNull();
      expect(statusRegion().textContent).toBe("");

      mocks.setUsageConsent.mockResolvedValueOnce({ status: "saved", usage: offUsage });
      await click(document.activeElement as HTMLElement);
      expect(mocks.setUsageConsent.mock.calls).toEqual([["declined"], ["declined"]]);
      expect(anyUsageDialog()).toBeNull();
      expect(statusRegion().textContent).toBe("Usage data turned off.");
    });

    it("sends Turn on to native as granted", async () => {
      const mocks = usageMocks({ status: "saved", usage: sharingUsage });
      const { dialog } = await openReview(notSavedUsage, mocks);
      await press(dialog, "Turn on");
      expect(mocks.setUsageConsent).toHaveBeenCalledExactlyOnceWith("granted");
      expect(statusRegion().textContent).toBe("Usage data turned on.");
    });

    it.each<[UsageMessageId, "busy" | "failed"]>([
      ["stoppedBusy", "busy"],
      ["stoppedFailed", "failed"],
    ])("a repeated stopped-not-saved (%s) keeps Save \"off\" focused and never offers Try again", async (id, reason) => {
      const mocks = usageMocks({ status: "stoppedNotSaved", reason, usage: notSavedUsage });
      const { dialog } = await openReview(notSavedUsage, mocks);
      const saveOff = within(dialog).getByRole("button", { name: 'Save "off"' });
      saveOff.focus();
      await click(saveOff);
      expect(within(dialog).getByRole("alert").textContent).toBe(usageMessageText(id));
      expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: 'Save "off"' }));
      expect(within(dialog).queryByRole("button", { name: /try again/i })).toBeNull();
    });
  });

  describe.each<["first" | "review"]>([["first"], ["review"]])("while saving (%s)", (mode) => {
    async function startSave() {
      const pending = deferredResult<ConsentResultValue>();
      const mocks = usageMocks();
      mocks.setUsageConsent.mockImplementation(() => pending.promise);
      let dialog: HTMLElement;
      let rerender: ReturnType<typeof render>["rerender"];
      let pressed: HTMLElement;
      if (mode === "first") {
        setUsage({ usage: undecidedUsage, mocks });
        ({ rerender } = render(<App />));
        dialog = firstAskDialog();
        pressed = within(dialog).getByRole("button", { name: "No thanks" });
      } else {
        ({ dialog, rerender } = await openReview(sharingUsage, mocks));
        pressed = within(dialog).getByRole("button", { name: "Turn off" });
      }
      pressed.focus();
      await click(pressed);
      // The hook reports the pending save the way the real one does.
      setUsage({ usage: mode === "first" ? undecidedUsage : sharingUsage, savingUsage: true, mocks });
      rerender(<App />);
      return { dialog, pressed, mocks, pending, rerender };
    }

    it("marks both choice buttons aria-disabled, shows Saving and keeps focus on the pressed button", async () => {
      const { dialog, pressed } = await startSave();
      const buttons = [...dialog.querySelectorAll<HTMLElement>(".dialog-actions button")];
      expect(buttons).toHaveLength(2);
      for (const button of buttons) expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(within(dialog).getByText("Saving…")).toBeTruthy();
      expect(document.activeElement).toBe(pressed);
    });

    it("ignores clicks on either choice button: no second native call", async () => {
      const { dialog, mocks } = await startSave();
      for (const button of dialog.querySelectorAll<HTMLElement>(".dialog-actions button")) await click(button);
      expect(mocks.setUsageConsent).toHaveBeenCalledTimes(1);
      expect(anyUsageDialog()).toBe(dialog);
    });

    it("ignores Escape and an outside click", async () => {
      const { dialog, mocks } = await startSave();
      await act(async () => { fireEvent.keyDown(dialog, { key: "Escape" }); });
      expect(fireEvent.mouseDown(dialog.parentElement!)).toBe(false);
      expect(mocks.setUsageConsent).toHaveBeenCalledTimes(1);
      expect(anyUsageDialog()).toBe(dialog);
    });

    it("ignores the close button while saving (review only)", async () => {
      const { dialog } = await startSave();
      const close = dialog.querySelector<HTMLElement>('button[aria-label="Close usage data"]');
      if (mode === "first") { expect(close).toBeNull(); return; }
      expect(close?.getAttribute("aria-disabled")).toBe("true");
      await click(close!);
      expect(anyUsageDialog()).toBe(dialog);
    });
  });
});
function deferredResult<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

interface MessageCase {
  name: string;
  mode: "first" | "review";
  usage: UsageSummaryValue;
  press: string;
  result: ConsentResultValue;
  alert: UsageMessageId | null;
  status: string;
}
const messageRows: MessageCase[] = [
  { name: "saved turn off from sharing", mode: "review", usage: sharingUsage, press: "Turn off", result: { status: "saved", usage: offUsage }, alert: null, status: "Usage data turned off." },
  { name: "saved turn on from not sharing", mode: "review", usage: offUsage, press: "Turn on", result: { status: "saved", usage: sharingUsage }, alert: null, status: "Usage data turned on." },
  { name: "saved Save \"off\" from not saved", mode: "review", usage: notSavedUsage, press: "Save \"off\"", result: { status: "saved", usage: offUsage }, alert: null, status: "Usage data turned off." },
  { name: "saved Turn on from not saved", mode: "review", usage: notSavedUsage, press: "Turn on", result: { status: "saved", usage: sharingUsage }, alert: null, status: "Usage data turned on." },
  { name: "saved share from the first ask", mode: "first", usage: undecidedUsage, press: "Share usage data", result: { status: "saved", usage: sharingUsage }, alert: null, status: "Usage data is on." },
  { name: "saved No thanks from the first ask", mode: "first", usage: undecidedUsage, press: "No thanks", result: { status: "saved", usage: offUsage }, alert: null, status: "Usage data is off." },
  { name: "saved share from an undecided review", mode: "review", usage: undecidedUsage, press: "Share usage data", result: { status: "saved", usage: sharingUsage }, alert: null, status: "Usage data is on." },
  { name: "saved No thanks from an undecided review", mode: "review", usage: undecidedUsage, press: "No thanks", result: { status: "saved", usage: offUsage }, alert: null, status: "Usage data is off." },
  { name: "busy in the first ask", mode: "first", usage: undecidedUsage, press: "Share usage data", result: { status: "busy" }, alert: "busyAsk", status: "" },
  { name: "busy in an undecided review", mode: "review", usage: undecidedUsage, press: "Share usage data", result: { status: "busy" }, alert: "busyAsk", status: "" },
  { name: "busy turning on from not sharing", mode: "review", usage: offUsage, press: "Turn on", result: { status: "busy" }, alert: "busyTurnOn", status: "" },
  { name: "failed in the first ask", mode: "first", usage: undecidedUsage, press: "No thanks", result: { status: "failed" }, alert: "failedAsk", status: "" },
  { name: "failed in an undecided review", mode: "review", usage: undecidedUsage, press: "No thanks", result: { status: "failed" }, alert: "failedAsk", status: "" },
  { name: "failed turning on from not sharing", mode: "review", usage: offUsage, press: "Turn on", result: { status: "failed" }, alert: "failedTurnOn", status: "" },
  { name: "stopped, not saved, because busy", mode: "review", usage: sharingUsage, press: "Turn off", result: { status: "stoppedNotSaved", reason: "busy", usage: notSavedUsage }, alert: "stoppedBusy", status: "" },
  { name: "stopped, not saved, because the write failed", mode: "review", usage: sharingUsage, press: "Turn off", result: { status: "stoppedNotSaved", reason: "failed", usage: notSavedUsage }, alert: "stoppedFailed", status: "" },
  { name: "native side unreachable while turning off", mode: "review", usage: sharingUsage, press: "Turn off", result: { status: "failed" }, alert: "unreachableTurnOff", status: "" },
];
async function openForCase(row: Pick<MessageCase, "mode" | "usage">, mocks: UsageMocks) {
  if (row.mode === "review") return openReview(row.usage, mocks);
  setUsage({ usage: row.usage, mocks });
  const view = render(<App />);
  return { ...view, dialog: firstAskDialog() };
}

describe("usage consent messages", () => {
  useUsageEnvironment();

  it.each(messageRows)("$name", async (row) => {
    const mocks = usageMocks();
    const { dialog } = await openForCase(row, mocks);
    mocks.setUsageConsent.mockResolvedValue(row.result);
    await press(dialog, row.press);
    expect(mocks.setUsageConsent).toHaveBeenCalledTimes(1);
    if (row.alert === null) {
      // A saved result closes the dialog; the polite region carries the one sentence.
      expect(anyUsageDialog()).toBeNull();
    } else {
      expect(anyUsageDialog()).toBe(dialog);
      expect(within(dialog).getByRole("alert").textContent).toBe(usageMessageText(row.alert));
    }
    expect(statusRegion().textContent).toBe(row.status);
  });

  it("puts nothing in the polite region for busy, failed and not-saved rows (only saved rows announce)", async () => {
    for (const row of messageRows.filter((candidate) => candidate.alert !== null)) {
      const mocks = usageMocks();
      const { dialog, unmount } = await openForCase(row, mocks);
      mocks.setUsageConsent.mockResolvedValue(row.result);
      await press(dialog, row.press);
      expect(statusRegion().textContent, row.name).toBe("");
      unmount();
    }
  });

  it("clears the message when a save starts", async () => {
    const mocks = usageMocks({ status: "busy" });
    const { dialog } = await openReview(offUsage, mocks);
    await press(dialog, "Turn on");
    expect(within(dialog).getByRole("alert").textContent).toBe(usageMessageText("busyTurnOn"));
    const pending = deferredResult<ConsentResultValue>();
    mocks.setUsageConsent.mockImplementation(() => pending.promise);
    await press(dialog, "Turn on");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await act(async () => { pending.resolve({ status: "failed" }); });
    expect(within(dialog).getByRole("alert").textContent).toBe(usageMessageText("failedTurnOn"));
  });

  it("clears the message when the dialog reopens", async () => {
    const mocks = usageMocks({ status: "busy" });
    const { dialog } = await openReview(offUsage, mocks);
    await press(dialog, "Turn on");
    expect(within(dialog).getByRole("alert")).toBeTruthy();
    await act(async () => { fireEvent.keyDown(dialog, { key: "Escape" }); });
    expect(anyUsageDialog()).toBeNull();
    fireEvent.click(topbarUsageButton());
    expect(within(reviewDialog()).queryByRole("alert")).toBeNull();
  });

  it("re-mounts the alert for a second identical failure", async () => {
    const mocks = usageMocks({ status: "failed" });
    const { dialog } = await openReview(offUsage, mocks);
    await press(dialog, "Turn on");
    const first = within(dialog).getByRole("alert");
    await press(dialog, "Turn on");
    const second = within(dialog).getByRole("alert");
    expect(second.textContent).toBe(first.textContent);
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(mocks.setUsageConsent).toHaveBeenCalledTimes(2);
  });

  it("clears the status region when the dialog is opened after \"Usage data turned on.\"", async () => {
    const mocks = usageMocks({ status: "saved", usage: sharingUsage });
    const { dialog } = await openReview(offUsage, mocks);
    await press(dialog, "Turn on");
    expect(statusRegion().textContent).toBe("Usage data turned on.");
    fireEvent.click(topbarUsageButton());
    expect(statusRegion().textContent).toBe("");
    expect(reviewDialog()).toBeTruthy();
  });

  it("keeps the status region outside the topbar info text that is hidden at narrow widths", () => {
    setUsage({ usage: sharingUsage, mocks: usageMocks() });
    render(<App />);
    expect(statusRegion().closest(".topbar-info")).toBeNull();
    expect(statusRegion().getAttribute("role")).toBeNull();
    expect(statusRegion().getAttribute("aria-atomic")).toBe("true");
  });
});

describe("usage topbar", () => {
  useUsageEnvironment();

  it.each([
    ["sharing", sharingUsage, "Usage data: On"],
    ["not sharing and saved", offUsage, "Usage data: Off"],
    ["not sharing and not saved", notSavedUsage, "Usage data: Off (not saved)"],
    ["undecided", undecidedUsage, "Usage data: Off"],
  ])("reads from the effective choice and saved flag (%s)", (_name, usage, label) => {
    setUsage({ usage, mocks: usageMocks() });
    render(<App />);
    const button = topbarUsageButton();
    expect(button.textContent).toBe(label);
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.className).toContain("quiet-button");
  });

  it("is absent when usage is unavailable", () => {
    setUsage({ usage: { available: false, consent: "declined", saved: true }, mocks: usageMocks() });
    render(<App />);
    expect(screen.queryByRole("button", { name: /^Usage data: / })).toBeNull();
  });

  it("stays enabled during a pending scan and other operations", () => {
    setUsage({ usage: offUsage, scanning: true, actionBusy: true, mocks: usageMocks() });
    render(<App />);
    const button = topbarUsageButton();
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(button);
    expect(reviewDialog()).toBeTruthy();
  });

  it("shows the sharing status text and hides the offline dot only when available and granted", () => {
    setUsage({ usage: sharingUsage, mocks: usageMocks() });
    const { container, rerender } = render(<App />);
    const info = () => container.querySelector(".topbar-info");
    expect(info()?.textContent).toBe("Local files · sharing usage data");
    expect(info()?.querySelector(".offline-dot")).toBeNull();

    for (const usage of [offUsage, undecidedUsage, notSavedUsage]) {
      setUsage({ usage, mocks: usageMocks() });
      rerender(<App />);
      expect(info()?.textContent).toContain("Local files · explicit actions only");
      expect(info()?.querySelector(".offline-dot")).toBeTruthy();
      expect(container.textContent).not.toContain("sharing usage data");
    }
  });

  it("does not show the sharing text when granted but unavailable", () => {
    setUsage({ usage: { available: false, consent: "granted", saved: true }, mocks: usageMocks() });
    const { container } = render(<App />);
    const info = container.querySelector(".topbar-info");
    expect(info?.textContent).toContain("Local files · explicit actions only");
    expect(info?.querySelector(".offline-dot")).toBeTruthy();
    expect(container.textContent).not.toContain("sharing usage data");
  });
});

describe("usage events from the app", () => {
  useUsageEnvironment();
  const tagged: Asset = { ...assets[0]!, tags: ["favorite"], metadataState: "valid", metadataId: "uuid-1", metadataRevision: "rev-1" };
  const gearRow = () => assetRows().find((row) => row.getAttribute("title") === "Gear.stl")!;
  const tracked = (mocks: UsageMocks) => mocks.trackUsage.mock.calls.map(([event]) => event);
  const searchBox = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
  const sidebarTag = (container: HTMLElement) => container.querySelector<HTMLElement>('.tag-nav[title="Filter by favorite"]')!;
  // Tag filters show in the sidebar, never in the name box.
  const checkedTags = () => [...document.querySelectorAll('.tag-nav[aria-pressed="true"]')].map((button) => button.textContent);
  const savedSearch: SavedSearch = { id: "s1", libraryId: library.id, name: "Gear search", filters: { query: "favorite", view: "all", matchMode: "any", kind: "file" } };

  describe("search_used", () => {
    afterEach(() => { vi.useRealTimers(); });

    it("fires once after 2 s of non-empty typing and carries no query text", () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const mocks = usageMocks();
      setUsage({ mocks });
      render(<App />);
      fireEvent.change(searchBox(), { target: { value: "secret" } });
      act(() => { vi.advanceTimersByTime(1000); });
      fireEvent.change(searchBox(), { target: { value: "secret term" } });
      act(() => { vi.advanceTimersByTime(1999); });
      expect(mocks.trackUsage).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(1); });
      expect(mocks.trackUsage).toHaveBeenCalledWith({ name: "search_used" });
      expect(mocks.trackUsage.mock.calls).toEqual([[{ name: "search_used" }]]);
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(mocks.trackUsage).toHaveBeenCalledTimes(1);
    });

    it("does not fire when the text is cleared within 2 s", () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const mocks = usageMocks();
      setUsage({ mocks });
      render(<App />);
      fireEvent.change(searchBox(), { target: { value: "gear" } });
      act(() => { vi.advanceTimersByTime(1500); });
      fireEvent.change(searchBox(), { target: { value: "" } });
      act(() => { vi.advanceTimersByTime(5000); });
      expect(mocks.trackUsage).not.toHaveBeenCalled();
    });
  });

  describe("tag_filter_click", () => {
    it("sends one tag_filter_click and no search_used from the sidebar", () => {
      const mocks = usageMocks();
      setUsage({ assets: [tagged, assets[1]!], mocks });
      const { container } = render(<App />);
      fireEvent.click(sidebarTag(container));
      expect(checkedTags()).toEqual(["favorite1"]);
      expect(searchBox().value).toBe("");
      expect(tracked(mocks)).toEqual([{ name: "tag_filter_click" }]);
    });

    it("sends nothing when a sidebar tag's filter is turned off", () => {
      const mocks = usageMocks();
      setUsage({ assets: [tagged, assets[1]!], mocks });
      const { container } = render(<App />);
      fireEvent.click(sidebarTag(container));
      fireEvent.click(container.querySelector<HTMLElement>('.tag-nav[aria-pressed="true"]')!);
      expect(checkedTags()).toEqual([]);
      expect(tracked(mocks)).toEqual([{ name: "tag_filter_click" }]);
    });

    it("sends one tag_filter_click and no search_used from a row's tag list", () => {
      const mocks = usageMocks();
      setUsage({ assets: [tagged, assets[1]!], mocks });
      render(<App />);
      fireEvent.click(within(gearRow()).getByRole("button", { name: "favorite" }));
      expect(checkedTags()).toEqual(["favorite1"]);
      expect(searchBox().value).toBe("");
      expect(tracked(mocks)).toEqual([{ name: "tag_filter_click" }]);
    });

    it("sends one tag_filter_click and no search_used from the details panel", () => {
      const mocks = usageMocks();
      setUsage({ assets: [tagged, assets[1]!], mocks });
      render(<App />);
      fireEvent.click(gearRow());
      fireEvent.click(within(screen.getByRole("complementary", { name: "Asset details" })).getByRole("button", { name: "favorite" }));
      expect(checkedTags()).toEqual(["favorite1"]);
      expect(searchBox().value).toBe("");
      expect(tracked(mocks)).toEqual([{ name: "tag_filter_click" }]);
    });
  });

  describe("filter_change", () => {
    it("is not sent when loading a saved search that changes the match mode and kind", () => {
      const mocks = usageMocks();
      setUsage({ assets: [tagged, assets[1]!], savedSearches: [savedSearch], mocks });
      render(<App />);
      fireEvent.click(screen.getByTitle("Load Gear search"));
      expect(checkedTags()).toEqual(["favorite1"]);
      expect(tracked(mocks)).toEqual([{ name: "saved_search_apply" }]);
    });

    it("shows how many items a saved search finds, marks the one in use and turns it off again", () => {
      setUsage({ assets: [tagged, assets[1]!], savedSearches: [savedSearch], mocks: usageMocks() });
      render(<App />);
      const item = () => screen.getByRole("button", { name: /^Gear search, / });
      expect(item().textContent).toBe("Gear search1");
      expect(item().getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(item());
      expect(item().getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(item());
      expect(item().getAttribute("aria-pressed")).toBe("false");
      expect(checkedTags()).toEqual([]);
    });

    it("is not sent by Clear filters", () => {
      const mocks = usageMocks();
      setUsage({ assets: [tagged, assets[1]!], mocks });
      const { container } = render(<App />);
      fireEvent.click(sidebarTag(container));
      fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
      expect(searchBox().value).toBe("");
      expect(tracked(mocks)).toEqual([{ name: "tag_filter_click" }]);
    });

    it("is not sent when changing view", () => {
      const mocks = usageMocks();
      setUsage({ mocks });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /^Untagged/ }));
      fireEvent.click(screen.getByRole("button", { name: /^All assets/ }));
      expect(tracked(mocks)).toEqual([]);
    });

    it("is not sent when the library switches and resets the filters", () => {
      const mocks = usageMocks();
      setUsage({ assets: [tagged, assets[1]!], mocks });
      const { container, rerender } = render(<App />);
      fireEvent.click(sidebarTag(container));
      expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
      setUsage({ assets: [tagged, assets[1]!], library: secondLibrary, state: { ...libraryState, activeLibraryId: secondLibrary.id }, mocks });
      rerender(<App />);
      expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
      expect(tracked(mocks)).toEqual([{ name: "tag_filter_click" }]);
    });

    it("is sent once when the kind filter changes", () => {
      const mocks = usageMocks();
      setUsage({ mocks });
      render(<App />);
      chooseFilter("Asset kind", "Files");
      expect(tracked(mocks)).toEqual([{ name: "filter_change" }]);
    });

    it("is sent once when the match mode changes", () => {
      const mocks = usageMocks();
      setUsage({ assets: [{ ...assets[0]!, tags: ["favorite", "printed"] }, assets[1]!], mocks });
      const { container } = render(<App />);
      fireEvent.click(container.querySelector<HTMLElement>('.tag-nav[title="Filter by favorite"]')!);
      fireEvent.click(container.querySelector<HTMLElement>('.tag-nav[title="Filter by printed"]')!);
      mocks.trackUsage.mockClear();
      chooseFilter("Required tag match", "Any tag");
      expect(tracked(mocks)).toEqual([{ name: "filter_change" }]);
    });
  });

  describe("asset_preview", () => {
    const textPreview = { kind: "text" as const, content: "hello preview", mimeType: "text/plain", truncated: false, message: null };
    // A text file: model files go through the model preview instead.
    const notes: Asset = { ...assets[0]!, id: "notes", name: "Notes.txt", relativePath: "Notes.txt", extension: "txt" };
    const notesRow = () => assetRows().find((row) => row.getAttribute("title") === "Notes.txt")!;

    it("is sent once when a text preview shows", async () => {
      actions.previewAsset.mockResolvedValue(textPreview);
      const mocks = usageMocks();
      setUsage({ assets: [notes, assets[1]!], mocks });
      render(<App />);
      fireEvent.click(notesRow());
      expect(await screen.findByText("hello preview")).toBeTruthy();
      // Reported from the preview's shown callback, which can run a tick after the text renders.
      await waitFor(() => expect(tracked(mocks)).toEqual([{ name: "asset_preview" }]));
    });

    it("is not sent for an unsupported preview", async () => {
      const mocks = usageMocks();
      setUsage({ assets: [notes, assets[1]!], mocks });
      render(<App />);
      fireEvent.click(notesRow());
      expect(await screen.findByText("No preview available.")).toBeTruthy();
      expect(actions.previewAsset).toHaveBeenCalledTimes(1);
      expect(tracked(mocks)).toEqual([]);
    });

    it("is not sent, and nothing loads, while the details panel is hidden", async () => {
      actions.previewAsset.mockResolvedValue(textPreview);
      const mocks = usageMocks();
      setUsage({ assets: [notes, assets[1]!], mocks });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: "Hide details" }));
      fireEvent.click(notesRow());
      await act(async () => { await Promise.resolve(); });
      expect(screen.queryByText("hello preview")).toBeNull();
      expect(actions.previewAsset).not.toHaveBeenCalled();
      expect(tracked(mocks)).toEqual([{ name: "details_panel_close" }]);
    });

    describe("in a narrow window", () => {
      beforeEach(() => { stubMatchMedia(true); });

      it("shows the preview but sends no event", async () => {
        actions.previewAsset.mockResolvedValue(textPreview);
        const mocks = usageMocks();
        setUsage({ assets: [notes, assets[1]!], mocks });
        render(<App />);
        fireEvent.click(notesRow());
        expect(await screen.findByText("hello preview")).toBeTruthy();
        expect(window.matchMedia).toHaveBeenCalledWith(narrowQuery);
        expect(tracked(mocks)).toEqual([]);
      });
    });

    it("is not repeated for the same item, and re-rendering or scrolling does not reload the preview", async () => {
      actions.previewAsset.mockResolvedValue(textPreview);
      const mocks = usageMocks();
      setUsage({ assets: [notes, assets[1]!], mocks });
      const { rerender } = render(<App />);
      fireEvent.click(notesRow());
      expect(await screen.findByText("hello preview")).toBeTruthy();
      expect(tracked(mocks)).toEqual([{ name: "asset_preview" }]);

      fireEvent.click(notesRow());
      setUsage({ assets: [notes, assets[1]!], mocks });
      rerender(<App />);
      fireEvent.scroll(screen.getByRole("table").parentElement!);
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByText("hello preview")).toBeTruthy();
      expect(actions.previewAsset).toHaveBeenCalledTimes(1);
      expect(tracked(mocks)).toEqual([{ name: "asset_preview" }]);
    });

    it("is sent once when a 3D model is drawn, and not again from the preview window", async () => {
      actions.previewModel.mockResolvedValue(decodeModelMesh(encodeModelMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2])));
      const mocks = usageMocks();
      setUsage({ assets: [tagged, assets[1]!], mocks });
      render(<App />);
      fireEvent.click(gearRow());
      await waitFor(() => expect(tracked(mocks)).toEqual([{ name: "asset_preview" }]));
      fireEvent.keyDown(gearRow(), { key: " " });
      expect(await screen.findByRole("dialog", { name: "Gear.stl" })).toBeTruthy();
      await act(async () => { await Promise.resolve(); });
      expect(tracked(mocks)).toEqual([{ name: "asset_preview" }]);
      expect(actions.previewAsset).not.toHaveBeenCalled();
    });
  });
});

describe("usage install gate", () => {
  useUsageEnvironment();
  const installButton = () => {
    const dialog = screen.getAllByRole("dialog").find((candidate) => within(candidate).queryByRole("button", { name: /download and install/i }));
    expect(dialog).toBeDefined();
    return { dialog: dialog!, button: within(dialog!).getByRole<HTMLButtonElement>("button", { name: /download and install/i }) };
  };
  async function openUpdate() {
    vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({ status: "available", version: "0.5.0", notes: "Release notes" });
    await waitFor(() => expect(screen.getByRole("button", { name: /update available/i })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: /update available/i }));
  }

  it("blocks during a consent save and while the opt-out is not saved, then allows again once saved", async () => {
    const mocks = usageMocks();
    vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({ status: "available", version: "0.5.0", notes: "Release notes" });
    setUsage({ usage: sharingUsage, mocks });
    const { rerender } = render(<App />);
    await openUpdate();
    expect(installButton().button.disabled).toBe(false);

    setUsage({ usage: sharingUsage, savingUsage: true, mocks });
    rerender(<App />);
    expect(installButton().button.disabled).toBe(true);
    expect(within(installButton().dialog).getByText(/Saving usage data choice/)).toBeTruthy();

    setUsage({ usage: sharingUsage, mocks });
    rerender(<App />);
    expect(installButton().button.disabled).toBe(false);

    setUsage({ usage: notSavedUsage, mocks });
    rerender(<App />);
    const blocked = installButton();
    expect(blocked.button.disabled).toBe(true);
    expect(blocked.dialog.textContent).toContain('Save "off"');
    expect(blocked.dialog.textContent).toContain("Usage data is off but not saved");

    setUsage({ usage: offUsage, mocks });
    rerender(<App />);
    expect(installButton().button.disabled).toBe(false);
  });

  it("blocks while the consent dialog is open", async () => {
    const mocks = usageMocks();
    vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({ status: "available", version: "0.5.0", notes: "Release notes" });
    setUsage({ usage: undecidedUsage, mocks });
    render(<App />);
    expect(firstAskDialog()).toBeTruthy();
    await openUpdate();
    expect(installButton().button.disabled).toBe(true);
    expect(installButton().dialog.textContent).toContain("Usage data dialog open");
  });
});

// Background refresh (T13): the App side of the contract, against the mocked hook.

function last<T>(items: readonly T[]): T | undefined {
  return items[items.length - 1];
}

function hookValue(): ReturnType<typeof useLibrary> {
  return last(vi.mocked(useLibrary).mock.results)!.value as ReturnType<typeof useLibrary>;
}
function refreshGetter(): () => boolean {
  return last(vi.mocked(hookValue().setGetRefreshBlocked).mock.calls)![0];
}
function lastBlockedPush(): boolean | undefined {
  return last(vi.mocked(hookValue().setRefreshBlocked).mock.calls)?.[0];
}
function catalogRows(count: number, prefix = "synthetic"): Asset[] {
  return Array.from({ length: count }, (_, index) => ({ ...assets[0], id: `${prefix}-${index}`, name: `${prefix}-${String(index).padStart(6, "0")}.stl`, relativePath: `${prefix}-${String(index).padStart(6, "0")}.stl`, metadataRevision: `rev-${prefix}-${index}` }));
}
function rowNode(id: string): HTMLTableRowElement | null {
  return document.querySelector<HTMLTableRowElement>(`tr[data-asset-id="${id}"]`);
}
function tableScroll(): HTMLElement {
  return screen.getByRole("table").parentElement!;
}
function refreshStatus(): HTMLElement {
  return document.querySelector<HTMLElement>(".refresh-status")!;
}
function tagInputOf(id: string): HTMLInputElement {
  return within(rowNode(id)!).getByRole<HTMLInputElement>("combobox", { name: "Add tag" });
}

describe("background refresh", () => {
  describe("blocked table", () => {
    it("is not blocked with nothing open", () => {
      render(<App />);
      expect(refreshGetter()()).toBe(false);
      expect(lastBlockedPush()).toBe(false);
    });

    it.each([
      ["scanning", { scanning: true }],
      ["loading", { loading: true }],
      ["a tag save", { editingAssetId: "asset-1" }],
      ["a notes save", { editingNotesAssetId: "asset-1" }],
      ["a bulk edit", { bulkEditing: true }],
      ["a recovery", { recoveryBusy: true }],
      ["a file action", { actionBusy: true }],
      ["a theme save", { savingTheme: true }],
      ["a search save", { savingSearch: true }],
      ["a rename preview", { renamePreviewing: true }],
      ["a rename apply", { renameApplying: true }],
    ])("blocks while %s runs", (_label, flags) => {
      setLibraryResult(flags);
      render(<App />);
      expect(refreshGetter()()).toBe(true);
      expect(lastBlockedPush()).toBe(true);
    });

    it("blocks while a row menu is open, then unblocks", () => {
      render(<App />);
      fireEvent.contextMenu(assetRows()[0]);
      expect(refreshGetter()()).toBe(true);
      expect(lastBlockedPush()).toBe(true);
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      expect(refreshGetter()()).toBe(false);
      expect(lastBlockedPush()).toBe(false);
    });

    it("blocks while a sidebar tag menu is open", () => {
      setLibraryResult({ assets: [{ ...assets[0], tags: ["favorite"], metadataId: "meta", metadataState: "valid" }] });
      render(<App />);
      fireEvent.contextMenu(screen.getByTitle("Filter by favorite"));
      expect(screen.getByRole("menu")).toBeTruthy();
      expect(refreshGetter()()).toBe(true);
    });

    it("blocks while the bulk tag dialog, delete dialog or saved search dialog is open", () => {
      render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(assetRows()[1], { metaKey: true });
      fireEvent.click(screen.getByRole("button", { name: "Edit tags in bulk" }));
      expect(refreshGetter()()).toBe(true);
      fireEvent.keyDown(document.querySelector(".app-shell")!, { key: "Escape" });
      expect(refreshGetter()()).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
      expect(refreshGetter()()).toBe(true);
      fireEvent.keyDown(document.querySelector(".app-shell")!, { key: "Escape" });
      expect(refreshGetter()()).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Save current filters" }));
      expect(refreshGetter()()).toBe(true);
    });

    it("blocks while a notes draft is open", () => {
      const noted: Asset = { ...assets[0], notes: "Print slowly.", metadataId: "notes-uuid", metadataRevision: "revision-notes", metadataState: "valid" };
      setLibraryResult({ assets: [noted] });
      render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
      expect(refreshGetter()()).toBe(true);
      expect(lastBlockedPush()).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Cancel notes" }));
      expect(refreshGetter()()).toBe(false);
    });

    it("blocks while a tag input holds text, and the input event pushes it at once", () => {
      render(<App />);
      const before = vi.mocked(hookValue().setRefreshBlocked).mock.calls.length;
      fireEvent.input(tagInputOf("asset-1"), { target: { value: "draft" } });
      expect(vi.mocked(hookValue().setRefreshBlocked).mock.calls.slice(before).some(([blocked]) => blocked)).toBe(true);
      expect(refreshGetter()()).toBe(true);
    });

    it("unblocks after Enter adds the typed tag, with no further input event", async () => {
      actions.editTags.mockResolvedValue(true);
      render(<App />);
      fireEvent.change(tagInputOf("asset-1"), { target: { value: "draft" } });
      expect(refreshGetter()()).toBe(true);
      await act(async () => { fireEvent.keyDown(tagInputOf("asset-1"), { key: "Enter" }); });
      expect(actions.editTags).toHaveBeenCalledWith(assets[0], ["draft"], [], expect.any(Function));
      expect(tagInputOf("asset-1").value).toBe("");
      expect(refreshGetter()()).toBe(false);
      expect(lastBlockedPush()).toBe(false);
    });
  });

  describe("status region", () => {
    it("exists and is empty when healthy", () => {
      render(<App />);
      expect(refreshStatus().getAttribute("role")).toBe("status");
      expect(refreshStatus().textContent).toBe("");
    });

    it("changes between the problem and polling texts in the same node", () => {
      setLibraryResult({ refreshProblem: "Library folder unavailable, showing last scan" });
      const { rerender } = render(<App />);
      const node = refreshStatus();
      expect(node.textContent).toBe("Library folder unavailable, showing last scan");
      setLibraryResult({ liveStatus: "polling", liveReason: "volume-no-alerts" });
      rerender(<App />);
      expect(refreshStatus()).toBe(node);
      expect(node.textContent).toBe("Live updates unavailable for this folder; checking every minute");
    });

    it("is not inside the toolbar actions", () => {
      render(<App />);
      expect(refreshStatus().closest(".toolbar-actions")).toBeNull();
      expect(refreshStatus().closest(".summary-strip")).not.toBeNull();
    });

    it("stays empty while paused, even when polling", () => {
      setLibraryResult({ paused: true, liveStatus: "polling", liveReason: "watch-error" });
      render(<App />);
      expect(refreshStatus().textContent).toBe("");
    });

    it("says live updates are off when the watcher is disabled", () => {
      setLibraryResult({ liveStatus: "polling", liveReason: "watcher-disabled" });
      render(<App />);
      expect(refreshStatus().textContent).toBe("Live updates are off in this version; checking every minute");
    });

    it("says live updates are paused when a held refresh waits only on a typed tag", () => {
      setLibraryResult({ refreshHeld: true });
      render(<App />);
      fireEvent.change(tagInputOf("asset-1"), { target: { value: "draft" } });
      expect(refreshStatus().textContent).toBe("Live updates paused until the typed tag is added or cleared");
    });

    it("says nothing about a typed tag while no refresh is held", () => {
      render(<App />);
      fireEvent.change(tagInputOf("asset-1"), { target: { value: "draft" } });
      expect(refreshStatus().textContent).toBe("");
    });

    it("does not blame a typed tag whose row is scrolled out of view", () => {
      const catalog = catalogRows(200);
      setLibraryResult({ assets: catalog, refreshHeld: true });
      render(<App />);
      fireEvent.change(tagInputOf("synthetic-0"), { target: { value: "draft" } });
      expect(refreshStatus().textContent).toBe("Live updates paused until the typed tag is added or cleared");
      fireEvent.scroll(tableScroll(), { target: { scrollTop: 150 * 40 } });
      expect(rowNode("synthetic-0")).toBeNull();
      expect(refreshStatus().textContent).toBe("");
    });

    it("says live updates are paused when a held refresh waits only on a notes draft, even with Details closed", () => {
      const noted: Asset = { ...assets[0], notes: "Print slowly.", metadataId: "notes-uuid", metadataRevision: "revision-notes", metadataState: "valid" };
      setLibraryResult({ assets: [noted], refreshHeld: true });
      render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
      expect(refreshStatus().textContent).toBe("Live updates paused until the notes edit is saved or cancelled");
      fireEvent.click(screen.getByRole("button", { name: "Hide details" }));
      expect(refreshStatus().textContent).toBe("Live updates paused until the notes edit is saved or cancelled");
    });

    it("names neither draft when a notes draft and a typed tag both hold the refresh", () => {
      const noted: Asset = { ...assets[0], notes: "Print slowly.", metadataId: "notes-uuid", metadataRevision: "revision-notes", metadataState: "valid" };
      setLibraryResult({ assets: [noted], refreshHeld: true });
      render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
      fireEvent.change(tagInputOf("asset-1"), { target: { value: "draft" } });
      expect(refreshStatus().textContent).toBe("");
    });

    it("gives no draft text when a draft is not the only blocker", () => {
      setLibraryResult({ refreshHeld: true, actionBusy: true });
      render(<App />);
      fireEvent.change(tagInputOf("asset-1"), { target: { value: "draft" } });
      expect(refreshStatus().textContent).toBe("");
    });

    it("keeps the empty status region in the accessibility tree", () => {
      const css = readFileSync(resolve(process.cwd(), "src/App.css"), "utf8");
      const rules = [...css.matchAll(/\.refresh-status[^{},]*\{([^}]*)\}/g)].map((match) => match[1]!);
      expect(rules.length).toBeGreaterThan(0);
      for (const rule of rules) expect(rule).not.toMatch(/display\s*:\s*none|visibility\s*:\s*hidden/);
    });
  });

  describe("tag chip padding", () => {
    // The chip gives up its right padding for the remove button; at rest the button is hidden, so the chip
    // must get it back, or the label looks clipped on the right (6 px left, 1 px right before the fix).
    const css = () => readFileSync(resolve(process.cwd(), "src/App.css"), "utf8");
    const rule = (selector: RegExp) => [...css().matchAll(new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`, "g"))].map((match) => match[1]!);

    it("gives a resting table chip the same right padding as its left", () => {
      const [small] = rule(/\n\.tag-small/);
      const left = /padding:\s*0\s+(\d+px)/.exec(small!)?.[1];
      const resting = rule(/:not\(:hover\):not\(:focus-within\):not\(\.selected-row\) \.tag-editor-compact \.tag-small/);
      expect(left).toBe("6px");
      expect(resting.map((body) => /padding-right:\s*(\d+px)/.exec(body)?.[1])).toEqual([left]);
    });

    it("tightens the right padding only while the remove button can show", () => {
      expect(css()).not.toMatch(/\.tag-(chip|small):has\(\.tag-remove\)\s*\{/);
      expect(rule(/\.tag-small:has\(\.tag-remove:not\(:disabled\)\)/)).toHaveLength(1);
      expect(rule(/\.tag-chip:has\(\.tag-remove:not\(:disabled\)\)/)).toHaveLength(1);
    });
  });

  describe("anchoring", () => {
    it("keeps the anchor row's offset when 40 rows are inserted above", () => {
      const catalog = catalogRows(100);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      fireEvent.scroll(tableScroll(), { target: { scrollTop: 1200 } });
      setLibraryResult({ assets: [...catalogRows(40, "aaa"), ...catalog] });
      rerender(<App />);
      expect(tableScroll().scrollTop).toBe(1200 + 40 * 40);
    });

    it("stays at the top after a sort change at the top and then new rows", () => {
      const catalog = catalogRows(100);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
      expect(tableScroll().scrollTop).toBe(0);
      setLibraryResult({ assets: [...catalog, ...catalogRows(40, "zzz")] });
      rerender(<App />);
      expect(tableScroll().scrollTop).toBe(0);
    });

    it("stays at the top for a row inserted first while focus is in row 0, keeping that focus", () => {
      const catalog = catalogRows(100);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      const first = rowNode("synthetic-0")!;
      act(() => first.focus());
      setLibraryResult({ assets: [...catalogRows(1, "aaa"), ...catalog] });
      rerender(<App />);
      expect(tableScroll().scrollTop).toBe(0);
      expect(assetRows()[0]!.getAttribute("data-asset-id")).toBe("aaa-0");
      expect(document.activeElement).toBe(first);
    });

    it("stays at the top after a query change and then new rows", () => {
      const catalog = catalogRows(100);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: '"synthetic"' } });
      setLibraryResult({ assets: [...catalogRows(40, "synthetic-a"), ...catalog] });
      rerender(<App />);
      expect(tableScroll().scrollTop).toBe(0);
    });

    it("writes no scrollTop when the rows are unchanged", () => {
      const catalog = catalogRows(100);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      fireEvent.scroll(tableScroll(), { target: { scrollTop: 1200 } });
      const setter = vi.spyOn(tableScroll(), "scrollTop", "set");
      setLibraryResult({ assets: catalog.map((asset) => ({ ...asset })) });
      rerender(<App />);
      expect(setter).not.toHaveBeenCalled();
      setter.mockRestore();
    });

    it("anchors on a focused row near the top and keeps its focus when 40 rows are inserted above", async () => {
      const catalog = catalogRows(100);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      act(() => rowNode("synthetic-3")!.focus());
      setLibraryResult({ assets: [...catalogRows(40, "aaa"), ...catalog] });
      rerender(<App />);
      expect(tableScroll().scrollTop).toBe(43 * 40 - 3 * 40);
      await waitFor(() => expect((document.activeElement as HTMLElement).dataset.assetId).toBe("synthetic-3"));
    });
  });

  describe("focus", () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it("leaves focus in the search box when a row is removed", () => {
      const catalog = catalogRows(10);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      const search = screen.getByRole("textbox", { name: "Search names and notes" });
      act(() => search.focus());
      setLibraryResult({ assets: catalog.slice(1) });
      rerender(<App />);
      expect(document.activeElement).toBe(search);
    });

    it("does not restore focus after the user left the row deliberately", async () => {
      vi.spyOn(document, "hasFocus").mockReturnValue(true);
      const catalog = catalogRows(10);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      const row = rowNode("synthetic-2")!;
      act(() => row.focus());
      await act(async () => { row.blur(); });
      setLibraryResult({ assets: catalog.filter((asset) => asset.id !== "synthetic-2") });
      rerender(<App />);
      expect(document.activeElement).toBe(document.body);
    });

    it("focuses the row now at the removed row's index after a window blur", async () => {
      const catalog = catalogRows(10);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      const row = rowNode("synthetic-2")!;
      act(() => row.focus());
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      await act(async () => { row.blur(); });
      setLibraryResult({ assets: catalog.filter((asset) => asset.id !== "synthetic-2") });
      rerender(<App />);
      expect((document.activeElement as HTMLElement).dataset.assetId).toBe("synthetic-3");
    });

    it("focuses the new last row when the focused last row is removed", () => {
      const catalog = catalogRows(5);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      act(() => rowNode("synthetic-4")!.focus());
      setLibraryResult({ assets: catalog.slice(0, 4) });
      rerender(<App />);
      expect((document.activeElement as HTMLElement).dataset.assetId).toBe("synthetic-3");
    });

    it("focuses the table, not the page, when all rows are removed", () => {
      const catalog = catalogRows(3);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      act(() => rowNode("synthetic-1")!.focus());
      setLibraryResult({ assets: [] });
      rerender(<App />);
      expect(document.activeElement).toBe(screen.getByRole("table"));
    });

    it("keeps following focus it restored itself, even without focusin events", () => {
      const catalog = catalogRows(10);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      act(() => rowNode("synthetic-2")!.focus());
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const suppress = (event: Event) => event.stopPropagation();
      window.addEventListener("focusin", suppress, true);
      try {
        setLibraryResult({ assets: catalog.filter((asset) => asset.id !== "synthetic-2") });
        rerender(<App />);
        expect((document.activeElement as HTMLElement).dataset.assetId).toBe("synthetic-3");
        setLibraryResult({ assets: catalog.filter((asset) => asset.id !== "synthetic-2" && asset.id !== "synthetic-3") });
        rerender(<App />);
        expect((document.activeElement as HTMLElement).dataset.assetId).toBe("synthetic-4");
      } finally {
        window.removeEventListener("focusin", suppress, true);
      }
    });

    it("keeps the record when focus is still inside the row after a focusout", async () => {
      vi.spyOn(document, "hasFocus").mockReturnValue(true);
      const catalog = catalogRows(10);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      const row = rowNode("synthetic-2")!;
      act(() => row.focus());
      await act(async () => { fireEvent.focusOut(row, { relatedTarget: null }); });
      expect(document.activeElement).toBe(row);
      setLibraryResult({ assets: catalog.filter((asset) => asset.id !== "synthetic-2") });
      rerender(<App />);
      expect((document.activeElement as HTMLElement).dataset.assetId).toBe("synthetic-3");
    });

    it("does not restore focus to a row that was scrolled out of view and back", () => {
      const catalog = catalogRows(200);
      setLibraryResult({ assets: catalog });
      const { rerender } = render(<App />);
      act(() => rowNode("synthetic-0")!.focus());
      fireEvent.scroll(tableScroll(), { target: { scrollTop: 150 * 40 } });
      expect(rowNode("synthetic-0")).toBeNull();
      fireEvent.scroll(tableScroll(), { target: { scrollTop: 0 } });
      expect(rowNode("synthetic-0")).not.toBeNull();
      setLibraryResult({ assets: catalog.map((asset) => asset.id === "synthetic-5" ? { ...asset, tags: ["new"] } : asset) });
      rerender(<App />);
      expect(document.activeElement).toBe(document.body);
    });
  });

  describe("drafts", () => {
    it("keeps a row's tag draft when the row gets a new revision", () => {
      const { rerender } = render(<App />);
      fireEvent.change(tagInputOf("asset-1"), { target: { value: "half typed" } });
      setLibraryResult({ assets: [{ ...assets[0], metadataRevision: "rev-outside" }, assets[1]!] });
      rerender(<App />);
      expect(tagInputOf("asset-1").value).toBe("half typed");
    });

    it("keeps the typed tag when a stale recovery inserts 9 rows above and remounts the row", async () => {
      const catalog = catalogRows(100);
      setLibraryResult({ assets: catalog });
      const pending = { resolve: (_value: boolean) => {} };
      actions.editTags.mockImplementation(() => new Promise<boolean>((resolve) => { pending.resolve = resolve; }));
      const { rerender } = render(<App />);
      const lastMounted = last(assetRows())!.getAttribute("data-asset-id")!;
      const input = tagInputOf(lastMounted);
      fireEvent.change(input, { target: { value: "keep me" } });
      await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
      setLibraryResult({ assets: [...catalogRows(9, "aaa"), ...catalog.map((asset) => asset.id === lastMounted ? { ...asset, metadataRevision: "rev-outside" } : asset)] });
      rerender(<App />);
      await act(async () => pending.resolve(false));
      expect(rowNode(lastMounted)).toBeNull();
      fireEvent.scroll(tableScroll(), { target: { scrollTop: 30 * 40 } });
      const remounted = tagInputOf(lastMounted);
      expect(remounted).not.toBe(input);
      expect(remounted.value).toBe("keep me");
    });

    it("keeps notes text under the new revision after a stale save, and saves against it", async () => {
      const noted: Asset = { ...assets[0], notes: "Original", metadataId: "notes-uuid", metadataRevision: "revision-notes", metadataState: "valid" };
      const refreshed: Asset = { ...noted, notes: "Changed elsewhere", metadataRevision: "revision-outside" };
      setLibraryResult({ assets: [noted] });
      let finish!: (value: { status: "stale-refreshed"; asset: Asset }) => void;
      actions.editNotes.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      const { rerender } = render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "My text" } });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save notes" })); });
      expect(actions.editNotes).toHaveBeenLastCalledWith(noted, "My text", "Original", expect.any(Function));
      // The recovery refresh lands first (the row has a new revision while the save is still running).
      setLibraryResult({ assets: [refreshed], editingNotesAssetId: noted.id });
      await act(async () => { rerender(<App />); });
      setLibraryResult({ assets: [refreshed] });
      await act(async () => { rerender(<App />); finish({ status: "stale-refreshed", asset: refreshed }); });
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("My text");
      actions.editNotes.mockResolvedValue(true);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save notes" })); });
      expect(actions.editNotes).toHaveBeenLastCalledWith(refreshed, "My text", "Changed elsewhere", expect.any(Function));
    });

    it("keeps typed notes when only the item's tags change, and says when its notes changed too", async () => {
      const noted: Asset = { ...assets[0], notes: "Original", metadataId: "notes-uuid", metadataRevision: "rev-1", metadataState: "valid" };
      setLibraryResult({ assets: [noted] });
      const { rerender } = render(<App />);
      const show = (over: Partial<Asset>) => { setLibraryResult({ assets: [{ ...noted, ...over }] }); rerender(<App />); };
      fireEvent.click(assetRows()[0]);
      fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
      const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
      fireEvent.change(box, { target: { value: "My text" } });
      show({ tags: ["added"], metadataRevision: "rev-2" });
      // The same field, so the cursor stays where it was.
      expect(screen.getByRole("textbox", { name: "Notes" })).toBe(box);
      expect(box.value).toBe("My text");
      expect(screen.queryByText(/also changed outside the app/)).toBeNull();
      show({ notes: "Elsewhere", metadataRevision: "rev-3" });
      expect(box.value).toBe("My text");
      expect(screen.getByText(/also changed outside the app/)).toBeTruthy();
      actions.editNotes.mockResolvedValue(true);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save notes" })); });
      expect(actions.editNotes.mock.lastCall![0].metadataRevision).toBe("rev-3");
      expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    });

    it.each<[string, Partial<Asset>]>([["another item took its place", { metadataId: "other" }], ["its metadata is blocked", { metadataState: "blocked" }], ["it is missing", { status: "missing" }]])("closes the notes field when %s", (_why, over) => {
      const noted: Asset = { ...assets[0], notes: "Original", metadataId: "notes-uuid", metadataRevision: "rev-1", metadataState: "valid" };
      setLibraryResult({ assets: [noted] });
      const { rerender } = render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
      setLibraryResult({ assets: [{ ...noted, ...over }] });
      rerender(<App />);
      expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    });

    it("passes empty base notes for an item with no notes field", async () => {
      const bare: Asset = { ...assets[0], metadataId: "notes-uuid", metadataRevision: "revision-notes", metadataState: "valid" };
      setLibraryResult({ assets: [bare] });
      actions.editNotes.mockResolvedValue(false);
      render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(screen.getByRole("button", { name: "Add notes" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Typed" } });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save notes" })); });
      expect(actions.editNotes).toHaveBeenLastCalledWith(bare, "Typed", "", expect.any(Function));
    });

    it("shows the also-changed text with the outside notes under Technical details", () => {
      setLibraryResult({ error: { message: "Notes for this item also changed outside the app. Your text is kept; Save will replace them.", path: null, details: "Changed elsewhere" } });
      render(<App />);
      const alert = screen.getByRole("alert");
      expect(within(alert).getByText("Notes for this item also changed outside the app. Your text is kept; Save will replace them.")).toBeTruthy();
      expect(within(alert).getByText("Technical details")).toBeTruthy();
      expect(within(alert).getByText("Changed elsewhere")).toBeTruthy();
    });

    it("closes the delete dialog on a stale refresh and keeps the selection", async () => {
      actions.deleteAssets.mockResolvedValue({ status: "stale-refreshed" });
      render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(assetRows()[1], { metaKey: true });
      fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Review delete" }));
      await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Delete 2 items" })); });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(assetRows().filter((row) => row.getAttribute("aria-selected") === "true")).toHaveLength(2);
    });

    it("closes the bulk tag dialog on a stale refresh", async () => {
      actions.bulkEditTags.mockResolvedValue({ status: "stale-refreshed" });
      render(<App />);
      fireEvent.click(assetRows()[0]);
      fireEvent.click(assetRows()[1], { metaKey: true });
      fireEvent.click(screen.getByRole("button", { name: "Edit tags in bulk" }));
      const dialog = screen.getByRole("dialog");
      const input = within(dialog).getByRole("combobox", { name: "Add tags" });
      fireEvent.change(input, { target: { value: "favorite" } });
      fireEvent.keyDown(input, { key: "Enter" });
      await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Confirm changes" })); });
      expect(actions.bulkEditTags).toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("visibility and install", () => {
    afterEach(() => { vi.useRealTimers(); });

    async function openInstall() {
      vi.spyOn(appUpdatesModule, "checkForUpdates").mockResolvedValue({ status: "available", version: "0.5.0", notes: "Release notes" });
      const installSpy = vi.spyOn(appUpdatesModule, "installUpdate").mockReturnValue(new Promise(() => {}));
      render(<App />);
      await waitFor(() => expect(screen.getByRole("button", { name: /update available/i })).toBeDefined());
      fireEvent.click(screen.getByRole("button", { name: /update available/i }));
      const button = within(screen.getByRole("dialog")).getByRole("button", { name: /download and install/i });
      return { installSpy, button };
    }

    it("reports visibility changes and window focus", () => {
      render(<App />);
      const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(hookValue().setRefreshVisible).toHaveBeenLastCalledWith(false);
      hidden.mockReturnValue("visible");
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(hookValue().setRefreshVisible).toHaveBeenLastCalledWith(true);
      act(() => { window.dispatchEvent(new Event("focus")); });
      expect(hookValue().notifyRefreshFocus).toHaveBeenCalled();
      hidden.mockRestore();
    });

    it("treats a minimized window as hidden even while the page says visible", () => {
      // WebView2 on Windows keeps visibilityState "visible" when minimized (T18, REFRESH-10).
      let report!: (visible: boolean) => void;
      const stop = vi.fn();
      vi.mocked(watchWindowVisibility).mockImplementationOnce((onChange) => { report = onChange; return stop; });
      const { unmount } = render(<App />);
      act(() => report(false));
      expect(document.visibilityState).toBe("visible");
      expect(hookValue().setRefreshVisible).toHaveBeenLastCalledWith(false);
      act(() => report(true));
      expect(hookValue().setRefreshVisible).toHaveBeenLastCalledWith(true);
      unmount();
      expect(stop).toHaveBeenCalledTimes(1);
    });

    it("waits for the background refresh to stop before installing", async () => {
      let stopped!: () => void;
      setLibraryResult({ cancelBackgroundRefresh: () => new Promise<void>((resolve) => { stopped = resolve; }) });
      const { installSpy, button } = await openInstall();
      fireEvent.click(button);
      await act(async () => {});
      expect(installSpy).not.toHaveBeenCalled();
      await act(async () => stopped());
      expect(installSpy).toHaveBeenCalledTimes(1);
    });

    it("installs once on a double click", async () => {
      let stopped!: () => void;
      setLibraryResult({ cancelBackgroundRefresh: () => new Promise<void>((resolve) => { stopped = resolve; }) });
      const { installSpy, button } = await openInstall();
      fireEvent.click(button);
      fireEvent.click(button);
      await act(async () => stopped());
      expect(installSpy).toHaveBeenCalledTimes(1);
    });

    it("installs after 10 s when the background refresh never stops", async () => {
      setLibraryResult({ cancelBackgroundRefresh: () => new Promise<void>(() => {}) });
      const { installSpy, button } = await openInstall();
      vi.useFakeTimers();
      fireEvent.click(button);
      await act(async () => { await vi.advanceTimersByTimeAsync(9_999); });
      expect(installSpy).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(installSpy).toHaveBeenCalledTimes(1);
    });

    it("says it is preparing to install while the background refresh stops", async () => {
      let stopped!: () => void;
      setLibraryResult({ cancelBackgroundRefresh: () => new Promise<void>((resolve) => { stopped = resolve; }) });
      const { installSpy, button } = await openInstall();
      await act(async () => { fireEvent.click(button); });
      expect(button.textContent).toBe("Preparing to install…");
      expect(installSpy).not.toHaveBeenCalled();
      await act(async () => stopped());
      expect(installSpy).toHaveBeenCalledTimes(1);
    });

    it("refuses to install while a typed tag waits in a row scrolled out of view", async () => {
      const catalog = catalogRows(200);
      setLibraryResult({ assets: catalog });
      const { installSpy, button } = await openInstall();
      fireEvent.change(tagInputOf("synthetic-0"), { target: { value: "typed" } });
      fireEvent.scroll(tableScroll(), { target: { scrollTop: 150 * 40 } });
      expect(rowNode("synthetic-0")).toBeNull();
      await act(async () => { fireEvent.click(button); });
      expect(installSpy).not.toHaveBeenCalled();
      expect(within(screen.getByRole("dialog")).getByText(/Unsaved tag input draft/)).toBeTruthy();
    });

    it("shows a blocked reason that appeared during the wait, and installs on a later click", async () => {
      let stopped!: () => void;
      const cancel = vi.fn<() => Promise<void>>()
        .mockImplementationOnce(() => new Promise<void>((resolve) => { stopped = resolve; }))
        .mockResolvedValue(undefined);
      setLibraryResult({ cancelBackgroundRefresh: cancel });
      const { installSpy, button } = await openInstall();
      fireEvent.click(button);
      fireEvent.change(tagInputOf("asset-1"), { target: { value: "typed" } });
      await act(async () => stopped());
      expect(installSpy).not.toHaveBeenCalled();
      expect(within(screen.getByRole("dialog")).getByText(/Unsaved tag input draft/)).toBeTruthy();
      expect(within(screen.getByRole("dialog")).getByRole("button", { name: /download and install/i }).textContent).toBe("Download and install");
      fireEvent.change(tagInputOf("asset-1"), { target: { value: "" } });
      await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /download and install/i })); });
      await waitFor(() => expect(installSpy).toHaveBeenCalledTimes(1));
    });
  });
});

describe("preview window", () => {
  const textFile: Asset = { ...assets[0], id: "notes", name: "Notes.txt", relativePath: "Notes.txt", extension: "txt" };
  const model: Asset = { ...assets[0], id: "dragon", name: "Dragon.3mf", relativePath: "Dragon.3mf", extension: "3mf", modifiedAt: "2026-12-01T00:00:00.000Z" };
  const drawing: Asset = { ...assets[0], id: "drawing", name: "Bracket.iges", relativePath: "Bracket.iges", extension: "iges" };
  const spec: Asset = { ...assets[0], id: "spec", name: "Spec.pdf", relativePath: "Spec.pdf", extension: "pdf", modifiedAt: "2026-12-02T00:00:00.000Z" };
  const clip: Asset = { ...assets[0], id: "clip", name: "Clip.mp4", relativePath: "Clip.mp4", extension: "mp4", modifiedAt: "2026-12-02T00:00:00.000Z" };
  const oldVideo: Asset = { ...assets[0], id: "oldvideo", name: "Old.mkv", relativePath: "Old.mkv", extension: "mkv", modifiedAt: "2026-12-02T00:00:00.000Z" };
  const logo: Asset = { ...assets[0], id: "logo", name: "Logo.svg", relativePath: "Logo.svg", extension: "svg", modifiedAt: "2026-12-02T00:00:00.000Z" };
  const brief: Asset = { ...assets[0], id: "brief", name: "Brief.docx", relativePath: "Brief.docx", extension: "docx", modifiedAt: "2026-12-02T00:00:00.000Z" };
  const folder = assets[1];
  const mesh = () => decodeModelMesh(encodeModelMesh([0, 0, 0, 40, 0, 0, 0, 20, 10], [0, 1, 2]));
  const row = (title: string) => assetRows().find((item) => item.getAttribute("title") === title)!;
  const previewWindow = () => screen.queryByRole("dialog", { name: /^(Notes\.txt|Dragon\.3mf|Spec\.pdf|Brief\.docx|Clip\.mp4|Old\.mkv)$/ });

  beforeEach(() => {
    setLibraryResult({ assets: [textFile, model, drawing, spec, brief, clip, oldVideo, logo, folder] });
    actions.previewAsset.mockResolvedValue({ kind: "text", content: "print at 0.2 mm", mimeType: "text/plain", truncated: false, message: null });
    actions.previewModel.mockResolvedValue(mesh());
    // Reset by the global `vi.clearAllMocks()`, so it is set here for every test of this block.
    vi.mocked(openPdf).mockImplementation(async () => ({ pageCount: 3, text: vi.fn(async () => []), textLayer: vi.fn(async () => ({ elements: [] })), links: vi.fn(async () => []), render: vi.fn(async () => {}), cancel: vi.fn(), destroy: vi.fn() }));
  });

  it("opens with Space on a previewable row, selecting it first; Enter only selects", async () => {
    render(<App />);
    fireEvent.keyDown(row("Notes.txt"), { key: "Enter" });
    expect(row("Notes.txt").getAttribute("aria-selected")).toBe("true");
    expect(previewWindow()).toBeNull();
    fireEvent.keyDown(row("Dragon.3mf"), { key: " " });
    expect(row("Dragon.3mf").getAttribute("aria-selected")).toBe("true");
    const dialog = await screen.findByRole("dialog", { name: "Dragon.3mf" });
    expect(await within(dialog).findByText("40 × 20 × 10 mm")).toBeTruthy();
    expect(within(dialog).getByText("1 triangle")).toBeTruthy();
    expect(actions.previewModel).toHaveBeenCalledWith(model);
  });

  describe("app-wide keys", () => {
    const search = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });

    it("opens the preview of the selected file with Space when nothing has the focus, and closes it with Space", async () => {
      render(<App />);
      fireEvent.click(row("Notes.txt"));
      (document.activeElement as HTMLElement | null)?.blur();
      fireEvent.keyDown(document.body, { key: " " });
      const dialog = await screen.findByRole("dialog", { name: "Notes.txt" });
      fireEvent.keyDown(dialog, { key: " ", repeat: true });
      expect(previewWindow()).not.toBeNull();
      fireEvent.keyDown(document.body, { key: " " });
      expect(previewWindow()).toBeNull();
    });

    it("doesn't reopen the preview while Space is held down", () => {
      render(<App />);
      fireEvent.keyDown(row("Notes.txt"), { key: " ", repeat: true });
      expect(previewWindow()).toBeNull();
    });

    it("leaves Space alone in text fields, on buttons, without a selection and for a folder", () => {
      render(<App />);
      fireEvent.keyDown(document.body, { key: " " });
      expect(previewWindow()).toBeNull();
      fireEvent.click(row("Notes.txt"));
      expect(fireEvent.keyDown(search(), { key: " " })).toBe(true);
      expect(fireEvent.keyDown(screen.getByRole("button", { name: "Hide details" }), { key: " " })).toBe(true);
      expect(previewWindow()).toBeNull();
      fireEvent.click(row("Models"));
      expect(fireEvent.keyDown(document.body, { key: " " })).toBe(true);
      expect(previewWindow()).toBeNull();
    });

    it.each([{ metaKey: true }, { ctrlKey: true }])("goes to the search box with %o+F and selects its text", (modifier) => {
      render(<App />);
      fireEvent.change(search(), { target: { value: "dragon" } });
      fireEvent.contextMenu(row("Dragon.3mf"));
      expect(screen.getByRole("menu")).toBeTruthy();
      expect(fireEvent.keyDown(document.activeElement ?? document.body, { key: "f", ...modifier })).toBe(false);
      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(search());
      expect(search().selectionEnd! - search().selectionStart!).toBe(search().value.length);
    });

    it("stays in an open dialog with Cmd+F, and keeps the web view's find bar away", async () => {
      render(<App />);
      fireEvent.keyDown(row("Notes.txt"), { key: " " });
      await screen.findByRole("dialog", { name: "Notes.txt" });
      expect(fireEvent.keyDown(document.activeElement!, { key: "f", metaKey: true })).toBe(false);
      expect(document.activeElement).not.toBe(search());
    });

    it("clears the search with Escape, then leaves the box", () => {
      render(<App />);
      search().focus();
      fireEvent.change(search(), { target: { value: "dragon" } });
      fireEvent.keyDown(search(), { key: "Escape" });
      expect(search().value).toBe("");
      expect(document.activeElement).toBe(search());
      fireEvent.keyDown(search(), { key: "Escape" });
      expect(document.activeElement).toBe(document.body);
    });

    it("cancels a dialog with Escape after a click took the focus out of it", () => {
      render(<App />);
      fireEvent.click(row("Notes.txt"));
      fireEvent.click(row("Dragon.3mf"), { metaKey: true });
      fireEvent.click(screen.getByRole("button", { name: "Edit tags in bulk" }));
      (document.activeElement as HTMLElement).blur();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("shows the larger text preview for a text file", async () => {
    render(<App />);
    fireEvent.keyDown(row("Notes.txt"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Notes.txt" });
    expect(await within(dialog).findByText("print at 0.2 mm")).toBeTruthy();
  });

  it("only selects files it can't preview, and folders", () => {
    render(<App />);
    fireEvent.keyDown(row("Bracket.iges"), { key: " " });
    expect(row("Bracket.iges").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(row("Models"), { key: " " });
    expect(row("Models").getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a Word file's text with Space and shows it in the details panel on selection", async () => {
    actions.previewDocument.mockResolvedValue({ kind: "text", truncated: false, picturesLeftOut: 0, blocks: [{ style: "heading", level: 1, text: "Quarterly report" }] });
    render(<App />);
    fireEvent.click(row("Brief.docx"));
    const details = screen.getByRole("complementary", { name: "Asset details" });
    expect(await within(details).findByRole("heading", { name: "Quarterly report" })).toBeTruthy();
    expect(actions.previewAsset).not.toHaveBeenCalledWith(brief);
    fireEvent.keyDown(row("Brief.docx"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Brief.docx" });
    expect(await within(dialog).findByRole("heading", { name: "Quarterly report" })).toBeTruthy();
    expect(actions.previewDocument).toHaveBeenCalledWith(brief);
  });

  it("lists what is in a ZIP file in the details panel and the preview window", async () => {
    const pack: Asset = { ...brief, id: "pack", name: "Pack.zip", relativePath: "Pack.zip", extension: "zip" };
    setLibraryResult({ assets: [textFile, pack] });
    actions.previewZip.mockResolvedValue({ entries: [{ path: "wing.stl", isFolder: false, sizeBytes: 12 }], protected: false });
    render(<App />);
    fireEvent.click(row("Pack.zip"));
    expect(await within(screen.getByRole("complementary", { name: "Asset details" })).findByText("wing.stl")).toBeTruthy();
    fireEvent.keyDown(row("Pack.zip"), { key: " " });
    expect(await within(await screen.findByRole("dialog", { name: "Pack.zip" })).findByText("wing.stl")).toBeTruthy();
    expect(actions.previewAsset).not.toHaveBeenCalledWith(pack);
  });

  it("shows a file of a ZIP, and says why it can't", async () => {
    const pack: Asset = { ...brief, id: "pack", name: "Pack.zip", relativePath: "Pack.zip", extension: "zip" };
    setLibraryResult({ assets: [pack] });
    const entries = ["front.png", "read me.txt", "broken.txt"].map((path) => ({ path, isFolder: false, sizeBytes: 12 }));
    actions.previewZip.mockResolvedValue({ entries, protected: false });
    actions.previewZipItem.mockImplementation(async (_, inside) => {
      if (inside === "broken.txt") throw { message: "This file in the ZIP is damaged.", path: null, details: null };
      const image = inside === "front.png";
      return { kind: "file", preview: { kind: image ? "image" : "text", content: image ? "data:image/png;base64,AA==" : "Print slowly", mimeType: null, truncated: false, message: null } };
    });
    render(<App />);
    fireEvent.click(row("Pack.zip"));
    const details = within(screen.getByRole("complementary", { name: "Asset details" }));
    fireEvent.click(await details.findByRole("button", { name: /^front\.png/ }));
    expect(actions.previewZipItem).toHaveBeenLastCalledWith(pack, "front.png");
    expect((await details.findByRole("img", { name: "Preview of front.png" })).getAttribute("src")).toBe("data:image/png;base64,AA==");
    fireEvent.click(details.getByRole("button", { name: /^read me/ }));
    expect(await details.findByText("Print slowly")).toBeTruthy();
    expect(details.queryByRole("img", { name: "Preview of front.png" })).toBeNull();
    fireEvent.click(details.getByRole("button", { name: /^broken/ }));
    expect((await details.findByRole("alert")).textContent).toBe("This file in the ZIP is damaged.");
  });

  it("opens a PDF with Space and gives the viewer the file's bytes", async () => {
    actions.previewPdf.mockResolvedValue(new ArrayBuffer(8));
    render(<App />);
    fireEvent.keyDown(row("Spec.pdf"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Spec.pdf" });
    expect(await within(dialog).findByText("Page 1 of 3")).toBeTruthy();
    expect(actions.previewPdf).toHaveBeenCalledWith(spec);
    expect(actions.previewAsset).not.toHaveBeenCalledWith(spec);
  });

  it("opens a video with Space, plays nothing by itself, and keeps Space for the player", async () => {
    actions.previewVideo.mockResolvedValue({ kind: "playable", url: "tam-media://localhost/0123456789abcdef0123456789abcdef", mimeType: "video/mp4", sounds: [] });
    render(<App />);
    fireEvent.click(row("Clip.mp4"));
    const details = screen.getByRole("complementary", { name: "Asset details" });
    expect(await within(details).findByLabelText("Video Clip.mp4")).toBeTruthy();
    fireEvent.keyDown(row("Clip.mp4"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Clip.mp4" });
    const video = await within(dialog).findByLabelText("Video Clip.mp4");
    expect((video as HTMLVideoElement).autoplay).toBe(false);
    // Space on the focused player toggles playback instead of closing the window; Escape closes it.
    fireEvent.keyDown(video, { key: " " });
    expect(previewWindow()).not.toBeNull();
    fireEvent.keyDown(video, { key: "Escape" });
    expect(previewWindow()).toBeNull();
    expect(actions.previewAsset).not.toHaveBeenCalledWith(clip);
  });

  it("closes on Escape when the player keeps the key press to itself, as WebKit does once a video has played", async () => {
    actions.previewVideo.mockResolvedValue({ kind: "playable", url: "tam-media://localhost/0123456789abcdef0123456789abcdef", mimeType: "video/mp4", sounds: [] });
    render(<App />);
    fireEvent.keyDown(row("Clip.mp4"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Clip.mp4" });
    const video = await within(dialog).findByLabelText("Video Clip.mp4");
    video.addEventListener("keydown", (event) => event.stopPropagation());
    fireEvent.keyDown(video, { key: "Escape" });
    expect(previewWindow()).toBeNull();
  });

  it("says why a video that can't play can't, in the window and the panel", async () => {
    actions.previewVideo.mockResolvedValue({ kind: "unsupported", message: "This video format (.mkv) can't be played here." });
    render(<App />);
    fireEvent.keyDown(row("Old.mkv"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Old.mkv" });
    expect(await within(dialog).findByText("This video format (.mkv) can't be played here.")).toBeTruthy();
  });

  it("shows the new image formats through the generic image reader", async () => {
    actions.previewAsset.mockResolvedValue({ kind: "image", content: "data:image/svg+xml;base64,PHN2Zy8+", mimeType: "image/svg+xml", truncated: false, message: null });
    render(<App />);
    fireEvent.click(row("Logo.svg"));
    const details = screen.getByRole("complementary", { name: "Asset details" });
    expect(((await within(details).findByRole("img", { name: "Preview of Logo.svg" })) as HTMLImageElement).src).toContain("data:image/svg+xml");
    expect(actions.previewAsset).toHaveBeenCalledWith(logo);
  });

  it("keeps Space for the page buttons that have focus inside a PDF window", async () => {
    actions.previewPdf.mockResolvedValue(new ArrayBuffer(8));
    render(<App />);
    fireEvent.keyDown(row("Spec.pdf"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Spec.pdf" });
    const next = await within(dialog).findByRole("button", { name: "Next page" });
    fireEvent.keyDown(next, { key: " " });
    expect(previewWindow()).not.toBeNull();
  });

  it.each([["Space", " "], ["Escape", "Escape"]])("closes with %s and gives focus back to the row", async (_name, key) => {
    render(<App />);
    row("Notes.txt").focus();
    fireEvent.keyDown(row("Notes.txt"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Notes.txt" });
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key });
    expect(previewWindow()).toBeNull();
    expect(document.activeElement).toBe(row("Notes.txt"));
  });

  it("keeps Space for the button that has focus inside the window", async () => {
    render(<App />);
    fireEvent.keyDown(row("Dragon.3mf"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Dragon.3mf" });
    const reset = await within(dialog).findByRole("button", { name: "Reset view" });
    fireEvent.keyDown(reset, { key: " " });
    expect(previewWindow()).not.toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close preview" }));
    expect(previewWindow()).toBeNull();
  });

  it("opens from the details panel button, which unsupported files and folders don't get", async () => {
    render(<App />);
    fireEvent.click(row("Bracket.iges"));
    expect(screen.queryByRole("button", { name: "Open larger preview" })).toBeNull();
    fireEvent.click(row("Models"));
    expect(screen.queryByRole("button", { name: "Open larger preview" })).toBeNull();
    fireEvent.click(row("Dragon.3mf"));
    fireEvent.click(screen.getByRole("button", { name: "Open larger preview" }));
    expect(await screen.findByRole("dialog", { name: "Dragon.3mf" })).toBeTruthy();
  });

  it("shows the model in the details panel on selection", async () => {
    render(<App />);
    fireEvent.click(row("Dragon.3mf"));
    const details = screen.getByRole("complementary", { name: "Asset details" });
    expect(await within(details).findByText("40 × 20 × 10 mm")).toBeTruthy();
    expect(actions.previewAsset).not.toHaveBeenCalledWith(model);
  });

  it("closes when its row leaves the catalog or the library changes", async () => {
    const { rerender } = render(<App />);
    fireEvent.keyDown(row("Notes.txt"), { key: " " });
    expect(await screen.findByRole("dialog", { name: "Notes.txt" })).toBeTruthy();
    setLibraryResult({ assets: [model, drawing, folder] });
    rerender(<App />);
    expect(previewWindow()).toBeNull();
    setLibraryResult({ assets: [textFile, model, drawing, folder] });
    rerender(<App />);
    fireEvent.keyDown(row("Notes.txt"), { key: " " });
    expect(await screen.findByRole("dialog", { name: "Notes.txt" })).toBeTruthy();
    setLibraryResult({ assets: [textFile, model], library: secondLibrary, state: { ...libraryState, activeLibraryId: secondLibrary.id } });
    rerender(<App />);
    expect(previewWindow()).toBeNull();
  });

  it("waits while another operation runs", async () => {
    setLibraryResult({ assets: [textFile, model, drawing, folder], scanning: true });
    render(<App />);
    fireEvent.keyDown(row("Dragon.3mf"), { key: " " });
    const dialog = await screen.findByRole("dialog", { name: "Dragon.3mf" });
    expect(within(dialog).getByText("Preview unavailable while another operation is running.")).toBeTruthy();
    expect(actions.previewModel).not.toHaveBeenCalled();
  });
});

describe("search below the open folder", () => {
  const row = (relativePath: string, extra: Partial<Asset> = {}): Asset => ({
    ...assets[0], id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, tags: [], metadataState: "valid", metadataRevision: "rev-1", ...extra,
  });
  const dir = (relativePath: string, extra: Partial<Asset> = {}) => row(relativePath, { kind: "folder", extension: null, sizeBytes: null, modifiedAt: null, ...extra });
  const catalog = [
    dir("."), dir("A", { tags: ["kit"] }), dir("A/B"), dir("A/B/C"), dir("Other"),
    row("top.stl", { tags: ["done"] }), row("A/dragon.stl", { tags: ["done"] }), row("A/B/dragon wing.stl"), row("A/B/C/tail.stl", { tags: ["done", "deep"] }),
    row("Other/Dragon.txt", { extension: "txt", tags: ["done"] }), row("Other/gone.stl", { status: "missing", tags: ["x"] }),
  ];
  const paths = () => assetRows().map((item) => item.getAttribute("title"));
  const find = (text: string) => fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: text } });
  const open = (name: string) => fireEvent.doubleClick(within(screen.getByRole("table")).getByText(name, { selector: ".folder-name" }));
  const line = (path: string) => assetRows().find((item) => item.getAttribute("title") === path)!;
  const sidebar = () => within(screen.getByRole("complementary", { name: "Library navigation" }));
  const item = (name: RegExp | string) => screen.getByRole<HTMLButtonElement>("menuitem", { name });
  const only = (value: string) => {
    fireEvent.click(screen.getByRole("combobox", { name: "Search in" }));
    fireEvent.click(screen.getByRole("option", { name: value }));
  };
  const pick = (...items: string[]) => items.forEach((path, index) => fireEvent.click(line(path), { metaKey: index > 0 }));

  beforeEach(() => { setLibraryResult({ assets: catalog }); actions.previewModel.mockResolvedValue(null); });

  it("finds names below the open folder, nothing beside it, and shows the folder itself without a search", () => {
    render(<App />);
    expect(paths()).toEqual(["A", "Other", "top.stl"]);
    find("dragon");
    expect(paths()).toEqual(["A/B/dragon wing.stl", "A/dragon.stl", "Other/Dragon.txt"]);
    expect(screen.getByLabelText("Library summary").textContent).toContain("3 items found in this folder and below");
    expect(document.querySelector(".table-footer")!.textContent).toContain("Showing 3 of 10 items in this folder and below");
    find("");
    open("A");
    expect(paths()).toEqual(["A/B", "A/dragon.stl"]);
    find("dragon");
    expect(paths()).toEqual(["A/B/dragon wing.stl", "A/dragon.stl"]);
  });

  it("counts in the sidebar what a click finds, for tags and views", () => {
    render(<App />);
    fireEvent.click(sidebar().getByRole("button", { name: /^done4/ }));
    expect(paths()).toHaveLength(4);
    fireEvent.click(sidebar().getByRole("button", { name: "Needs attention1" }));
    expect(paths()).toEqual(["Other/gone.stl"]);
    fireEvent.click(sidebar().getByRole("button", { name: "Untagged4" }));
    expect(paths()).toEqual(["A/B", "A/B/C", "Other", "A/B/dragon wing.stl"]);
  });

  it("goes by the switch, and hands it over to be remembered", () => {
    render(<App />);
    find("dragon");
    only("This folder only");
    expect(paths()).toEqual([]);
    expect(sidebar().getByRole("button", { name: /^done0/ })).toBeTruthy();
    expect(vi.mocked(useRememberedLayout).mock.lastCall![0].searchBelow).toBe(false);
    only("Subfolders too");
    expect(paths()).toHaveLength(3);
  });

  it("shows scan issues from below with Needs attention only", () => {
    setLibraryResult({ assets: catalog, issues: [{ ...issue, path: "A/B" }] });
    render(<App />);
    expect(screen.queryByText(/Scan issues/)).toBeNull();
    fireEvent.click(sidebar().getByRole("button", { name: "Needs attention2" }));
    expect(screen.getByText(/Scan issues in this folder and below/)).toBeTruthy();
  });

  it("opens a found folder without filters and brings the search back, but no old filters of a folder in between", () => {
    render(<App />);
    open("A");
    find("wing");
    open_("A/B/dragon wing.stl");
    function open_(path: string) { fireEvent.contextMenu(line(path)); fireEvent.click(item("Show in its folder")); }
    // Now in A/B, with a search remembered for A.
    expect(paths()).toEqual(["A/B/C", "A/B/dragon wing.stl"]);
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "C" } });
    fireEvent.doubleClick(within(line("A/B/C")).getByText("C"));
    expect(paths()).toEqual(["A/B/C/tail.stl"]);
    const up = () => fireEvent.click(screen.getByRole("button", { name: "Go up one folder" }));
    up();
    up();
    expect(paths()).toEqual(["A/B", "A/dragon.stl"]);
    up();
    expect(paths()).toContain("A/B/C");
  });

  it("shows an item in its folder, selected, also when that folder is open already", () => {
    render(<App />);
    fireEvent.contextMenu(line("top.stl"));
    expect(screen.queryByRole("menuitem", { name: "Show in its folder" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    find("t");
    fireEvent.contextMenu(line("top.stl"));
    fireEvent.click(item("Show in its folder"));
    expect(paths()).toEqual(["A", "Other", "top.stl"]);
    expect(line("top.stl").getAttribute("aria-selected")).toBe("true");
    find("tail");
    fireEvent.contextMenu(line("A/B/C/tail.stl"));
    fireEvent.click(item("Show in its folder"));
    expect(paths()).toEqual(["A/B/C/tail.stl"]);
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toBe("Library/A/B/C");
    expect(line("A/B/C/tail.stl").getAttribute("aria-selected")).toBe("true");
  });

  it("says where an item is: on the card, and after the name when the Path column is hidden", () => {
    render(<App />);
    find("dragon");
    expect(document.querySelectorAll(".name-folder")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Choose visible columns" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Path" }));
    expect([...document.querySelectorAll(".name-folder")].map((node) => node.textContent)).toEqual(["A/B", "A", "Other"]);
    fireEvent.click(screen.getByRole("button", { name: "Cards" }));
    expect([...document.querySelectorAll(".card-folder")].map((node) => node.textContent)).toEqual(["A/B", "A", "Other"]);
    find("");
    expect(document.querySelector(".card-folder")).toBeNull();
  });

  it("renames only items of one folder together, and refuses a folder with something inside it", () => {
    render(<App />);
    fireEvent.click(sidebar().getByRole("button", { name: /^done4/ }));
    pick("A/dragon.stl", "top.stl");
    fireEvent.contextMenu(line("top.stl"));
    expect([item("Rename…").disabled, item("Rename…").title]).toEqual([true, "Only items of one folder can be renamed together"]);
    expect(item("Move 2 items to…").disabled).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(line("top.stl"), { key: "F2" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    find("a");
    pick("A", "A/dragon.stl");
    fireEvent.contextMenu(line("A"));
    for (const name of ["Rename…", "Move 2 items to…", "Delete 2 items"]) expect([name, item(name).disabled, item(name).title]).toEqual([name, true, "Select either a folder or its contents, not both"]);
  });

  it("gathers results in a folder that holds one of them already, and says Undo won't be there", async () => {
    actions.moveAssets.mockResolvedValue({ status: "refused", error: { message: "no", path: null, details: null } });
    render(<App />);
    fireEvent.click(sidebar().getByRole("button", { name: /^done4/ }));
    pick("A/dragon.stl", "top.stl", "Other/Dragon.txt");
    fireEvent.contextMenu(line("top.stl"));
    fireEvent.click(item("Move 3 items to…"));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/Undo won't be offered/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("radio", { name: "A" }));
    expect(dialog.getByText("1 item is in this folder already and stays there.")).toBeTruthy();
    await act(async () => { fireEvent.click(dialog.getByRole("button", { name: "Move 2 items" })); });
    expect(actions.moveAssets.mock.lastCall![0].map((asset: Asset) => asset.relativePath).sort()).toEqual(["Other/Dragon.txt", "top.stl"]);
    expect(actions.moveAssets.mock.lastCall![1]).toBe("path:A");
  });
});

describe("card view", () => {
  const file = (name: string, extra: Partial<Asset> = {}): Asset => ({
    ...assets[0], id: `id-${name}`, name, relativePath: name, extension: name.includes(".") ? name.split(".").pop()!.toLowerCase() : null,
    sizeBytes: 100, tags: [], metadataRevision: `rev-${name}`, ...extra,
  });
  const alpha = file("Alpha.stl", { sizeBytes: 300 });
  const beta = file("Beta.txt", { sizeBytes: 100 });
  const gamma = file("Gamma.png", { sizeBytes: 200 });
  const models = { ...assets[1], id: "models", name: "Models", relativePath: "Models" };
  const cards = () => screen.getAllByRole("option");
  const useCards = () => fireEvent.click(screen.getByRole("button", { name: "Cards" }));

  beforeEach(() => {
    setLibraryResult({ assets: [alpha, beta, gamma, models] });
    thumbnailApi.keyFor.mockImplementation((asset) => (asset.name.endsWith(".png") || asset.name.endsWith(".stl") ? `key:${asset.id}` : null));
  });

  it("starts as the list, switches to cards and back, and says which one is showing", () => {
    render(<App />);
    const list = screen.getByRole("button", { name: "List" });
    const cardsButton = screen.getByRole("button", { name: "Cards" });
    expect(list.getAttribute("aria-pressed")).toBe("true");
    expect(cardsButton.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.queryByRole("listbox", { name: "Assets" })).toBeNull();
    fireEvent.click(cardsButton);
    expect(cardsButton.getAttribute("aria-pressed")).toBe("true");
    expect(list.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("listbox", { name: "Assets" })).toBeTruthy();
    // Folders come first, like the list.
    expect(cards().map((card) => card.getAttribute("data-asset-id"))).toEqual(["models", alpha.id, beta.id, gamma.id]);
    fireEvent.click(list);
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("offers a sort menu and no column chooser in the card view, and the other way round in the list", () => {
    render(<App />);
    expect(screen.getByRole("button", { name: "Choose visible columns" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Sort by" })).toBeNull();
    useCards();
    expect(screen.queryByRole("button", { name: "Choose visible columns" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Sort by" })).toBeTruthy();
  });

  it("sorts cards by the chosen field and flips the direction", () => {
    render(<App />);
    useCards();
    fireEvent.click(screen.getByRole("button", { name: /Sorted ascending/ }));
    expect(cards().map((card) => card.getAttribute("data-asset-id"))).toEqual(["models", gamma.id, beta.id, alpha.id]);
    fireEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
    fireEvent.click(screen.getByRole("option", { name: "Size" }));
    // Descending by size: folder first, then 300, 200, 100.
    expect(cards().map((card) => card.getAttribute("data-asset-id"))).toEqual(["models", alpha.id, gamma.id, beta.id]);
    expect(screen.getByRole("button", { name: /Sorted descending/ })).toBeTruthy();
  });

  it("selects with click, adds with Ctrl and ranges with Shift, as the list does", () => {
    render(<App />);
    useCards();
    const card = (item: Asset) => cards().find((node) => node.getAttribute("data-asset-id") === item.id)!;
    fireEvent.click(card(alpha));
    expect(card(alpha).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(card(gamma), { ctrlKey: true });
    expect(card(alpha).getAttribute("aria-selected")).toBe("true");
    expect(card(gamma).getAttribute("aria-selected")).toBe("true");
    expect(card(beta).getAttribute("aria-selected")).toBe("false");
    fireEvent.click(card(alpha));
    fireEvent.click(card(gamma), { shiftKey: true });
    expect(cards().filter((node) => node.getAttribute("aria-selected") === "true")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Edit tags in bulk" })).toBeTruthy();
  });

  describe("tags", () => {
    const cardOf = (item: Asset) => cards().find((node) => node.getAttribute("data-asset-id") === item.id)!;
    const box = () => screen.queryByRole("dialog", { name: /^Tags of / });
    const entry = (name: string) => screen.getByRole<HTMLButtonElement>("menuitem", { name });
    const enter = async (tag: string) => {
      const input = within(box()!).getByRole("combobox", { name: "Add tag" });
      fireEvent.change(input, { target: { value: tag } });
      await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    };

    it.each([["a file", alpha], ["a folder", models]])("tags %s from its card and gives the focus back to the card", async (_what, item) => {
      actions.editTags.mockResolvedValue(true);
      render(<App />);
      useCards();
      fireEvent.click(cardOf(item).querySelector(".card-edit-tags")!);
      expect(box()!.textContent).toContain(`Tags of ${item.name}`);
      await enter("New");
      expect(actions.editTags.mock.lastCall!.slice(0, 3)).toEqual([item, ["new"], []]);
      fireEvent.keyDown(within(box()!).getByRole("combobox", { name: "Add tag" }), { key: "Escape" });
      expect(box()).toBeNull();
      expect(document.activeElement).toBe(cardOf(item));
    });

    it("opens from the menu for one item, and in the bulk dialog for a selection", () => {
      render(<App />);
      useCards();
      fireEvent.contextMenu(cardOf(alpha));
      fireEvent.click(entry("Edit tags…"));
      expect(box()!.textContent).toContain("Tags of Alpha.stl");
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.click(within(box()!).getByRole("button", { name: "Close tags" }));
      fireEvent.click(cardOf(alpha));
      fireEvent.click(cardOf(models), { ctrlKey: true });
      fireEvent.contextMenu(cardOf(models));
      fireEvent.click(entry("Edit tags of 2 items…"));
      expect(box()).toBeNull();
      expect(within(screen.getByRole("dialog", { name: "Review tag changes" })).getByText("2 selected assets")).toBeTruthy();
    });

    it("opens from the details panel and returns there", () => {
      render(<App />);
      useCards();
      fireEvent.click(cardOf(alpha));
      const button = screen.getByRole("button", { name: "Edit tags" });
      button.focus();
      fireEvent.click(button);
      fireEvent.click(within(box()!).getByRole("button", { name: "Done" }));
      expect(document.activeElement).toBe(button);
    });

    it("offers nothing for an item whose tags can't be changed, or while something runs", () => {
      const blocked = { ...alpha, metadataState: "blocked" as const };
      setLibraryResult({ assets: [blocked, beta] });
      const view = render(<App />);
      useCards();
      expect(cardOf(blocked).querySelector(".card-edit-tags")).toBeNull();
      fireEvent.click(cardOf(blocked));
      expect(screen.queryByRole("button", { name: "Edit tags" })).toBeNull();
      fireEvent.contextMenu(cardOf(blocked));
      expect(entry("Edit tags…").disabled).toBe(true);
      setLibraryResult({ assets: [blocked, beta], actionBusy: true });
      view.rerender(<App />);
      expect(document.querySelector(".card-edit-tags")).toBeNull();
    });

    it("holds back a refresh while it is open, and closes when its item goes away", () => {
      const view = render(<App />);
      useCards();
      fireEvent.click(cardOf(alpha).querySelector(".card-edit-tags")!);
      expect(lastBlockedPush()).toBe(true);
      setLibraryResult({ assets: [beta] });
      view.rerender(<App />);
      expect(box()).toBeNull();
      expect(lastBlockedPush()).toBe(false);
    });
  });

  it("keeps the selection when switching layout", () => {
    render(<App />);
    useCards();
    fireEvent.click(cards()[1]);
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(assetRows().filter((row) => row.getAttribute("aria-selected") === "true")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Alpha.stl" })).toBeTruthy();
  });

  it("opens a folder in the app on double click, and a file with the system's app", () => {
    render(<App />);
    useCards();
    fireEvent.doubleClick(cards()[0]);
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toContain("Models");
    cleanup();
    setLibraryResult({ assets: [alpha, models] });
    render(<App />);
    useCards();
    const fileCard = cards().find((node) => node.getAttribute("data-asset-id") === alpha.id)!;
    fireEvent.doubleClick(fileCard);
    expect(actions.performAction).toHaveBeenCalledWith(alpha, "open");
  });

  it("opens the same context menu from a card", () => {
    render(<App />);
    useCards();
    fireEvent.contextMenu(cards()[1]);
    const menu = screen.getByRole("menu", { name: "Actions for Alpha.stl" });
    expect(within(menu).getByRole("menuitem", { name: /Reveal/ })).toBeTruthy();
    expect(cards()[1].getAttribute("aria-selected")).toBe("true");
  });

  describe("forgetting where a film stopped", () => {
    const films = [file("One.mkv", { sizeBytes: 9001 }), file("Two.mp4", { sizeBytes: 9002 }), file("Three.mp4", { sizeBytes: 9003 })];
    const [one, two, three] = films.map((item) => filmOf(library.id, item)!);
    const node = (item: Asset) => cards().find((card) => card.getAttribute("data-asset-id") === item.id)!;
    const bars = () => document.querySelectorAll(".card-progress").length;
    const entry = () => screen.queryByRole("menuitem", { name: /^Forget/ });
    beforeEach(() => {
      setLibraryResult({ assets: [alpha, ...films] });
      actions.previewVideo.mockResolvedValue(null);
      actions.previewModel.mockResolvedValue(null);
      keepPlace(one!, { at: 300, length: 1000 });
      keepPlace(two!, { at: 300, length: 1000 });
      keepPlace(three!, null);
    });

    it("is offered only for a film with a place", () => {
      render(<App />);
      useCards();
      expect(bars()).toBe(2);
      for (const item of [alpha, films[2]!]) {
        fireEvent.contextMenu(node(item));
        expect(entry()).toBeNull();
      }
      fireEvent.contextMenu(node(films[0]!));
      expect(entry()!.textContent).toBe(" Forget where it stopped");
      fireEvent.click(entry()!);
      expect(screen.queryByRole("menu")).toBeNull();
      expect([knownPlace(one!), knownPlace(two!)?.at, bars()]).toEqual([null, 300, 1]);
    });

    it("counts for all films of the selection", () => {
      render(<App />);
      useCards();
      fireEvent.click(node(alpha));
      for (const item of films) fireEvent.click(node(item), { metaKey: true });
      fireEvent.contextMenu(node(alpha));
      expect(entry()!.textContent).toBe(" Forget where 2 films stopped");
      fireEvent.click(entry()!);
      expect([knownPlace(one!), knownPlace(two!), bars()]).toEqual([null, null, 0]);
    });

    it("works from the list, and puts the menu in place again when the entry comes late", () => {
      keepPlace(one!, null);
      const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        const height = this.querySelectorAll("button").length * 30;
        return { x: 0, y: 0, left: 0, top: 0, right: 224, bottom: height, width: 224, height, toJSON: () => ({}) };
      });
      render(<App />);
      fireEvent.contextMenu(document.querySelector(`[data-asset-id="${films[0]!.id}"]`)!, { clientX: 10, clientY: window.innerHeight - 1 });
      const top = () => Number.parseFloat(screen.getByRole("menu").style.top);
      const before = top();
      act(() => keepPlace(one!, { at: 300, length: 1000 }));
      expect(entry()).not.toBeNull();
      expect(top()).toBe(before - 30);
      rect.mockRestore();
    });
  });

  it("selects with Enter and opens the preview window with Space, only for previewable files", async () => {
    actions.previewAsset.mockResolvedValue({ kind: "text", content: "hello", mimeType: "text/plain", truncated: false, message: null });
    render(<App />);
    useCards();
    const card = (item: Asset) => cards().find((node) => node.getAttribute("data-asset-id") === item.id)!;
    fireEvent.keyDown(card(beta), { key: "Enter" });
    expect(card(beta).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("dialog", { name: "Beta.txt" })).toBeNull();
    fireEvent.keyDown(card(beta), { key: " " });
    expect(await screen.findByRole("dialog", { name: "Beta.txt" })).toBeTruthy();
  });

  it("asks for thumbnails only while in the card view, for files that can have one", () => {
    render(<App />);
    expect(thumbnailApi.request).not.toHaveBeenCalled();
    useCards();
    const asked = thumbnailApi.request.mock.calls.map(([asset]) => asset.name).sort();
    expect(asked).toEqual(["Alpha.stl", "Gamma.png"]);
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(thumbnailApi.request.mock.results.length).toBe(2);
  });

  it("shows the thumbnail once it is drawn, and the icon for a file without one", () => {
    const ready = { status: "ready", url: "data:image/png;base64,iVBOR" } as const;
    thumbnailApi.get.mockImplementation((key) => (key === `key:${gamma.id}` ? ready : idleThumbnail));
    render(<App />);
    useCards();
    const card = (item: Asset) => cards().find((node) => node.getAttribute("data-asset-id") === item.id)!;
    expect(card(gamma).querySelector("img")?.getAttribute("src")).toBe(ready.url);
    expect(card(beta).querySelector("img")).toBeNull();
    expect(card(beta).querySelector(".card-icon svg")).not.toBeNull();
  });

  it("shows the empty state in the card view when the folder has nothing", () => {
    setLibraryResult({ assets: [] });
    render(<App />);
    useCards();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getAllByText(/No files or folders at this level/).length).toBeGreaterThan(0);
  });
});

describe("rows shown while scanning", () => {
  const folder: Asset = { ...assets[1], id: "models", relativePath: "Models" };
  const inside: Asset = { ...assets[0], id: "inside", name: "Inner.stl", relativePath: "Models/Inner.stl" };
  const top: Asset = { ...assets[0], id: "top", name: "Top.stl", relativePath: "Top.stl" };
  const status = () => within(screen.getByRole("region", { name: "Assets catalog" })).getByRole("status");

  it("says the rows are the saved catalog, from when, until the scan finishes", () => {
    setLibraryResult({ scanning: true, assets: [folder, inside, top], earlierRows: { kind: "saved", scannedAt: "2026-12-01T08:00:00Z" } });
    render(<App />);
    expect(status().textContent).toContain("Showing the catalog saved");
    expect(status().textContent).toContain("changes appear when the scan finishes");
    expect(assetRows()).toHaveLength(2);
  });

  it("says the rows are the earlier results during a Rescan", () => {
    setLibraryResult({ scanning: true, assets: [folder, inside, top], earlierRows: { kind: "previous", scannedAt: null } });
    render(<App />);
    expect(status().textContent).toContain("Showing the earlier results until the scan finishes");
  });

  it("shows no note while scanning with nothing on screen", () => {
    setLibraryResult({ scanning: true, assets: [], earlierRows: { kind: "saved", scannedAt: null } });
    render(<App />);
    expect(status().textContent).not.toContain("Showing");
  });

  it("lets folders be browsed during the scan, but nothing be opened, edited or changed", () => {
    setLibraryResult({ scanning: true, assets: [folder, inside, top], earlierRows: { kind: "saved", scannedAt: null } });
    render(<App />);
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toContain("Models");
    expect(assetRows().map((row) => row.getAttribute("title"))).toEqual(["Models/Inner.stl"]);
    const up = screen.getByRole<HTMLButtonElement>("button", { name: "Go up one folder" });
    expect(up.disabled).toBe(false);
    fireEvent.doubleClick(assetRows()[0]);
    expect(actions.performAction).not.toHaveBeenCalled();
    fireEvent.click(up);
    expect(assetRows()).toHaveLength(2);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Rescan$/ }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Export JSON backup" }).disabled).toBe(true);
  });

  it("keeps folder browsing closed while the app is still loading", () => {
    setLibraryResult({ loading: true, scanning: true, assets: [folder, inside] });
    render(<App />);
    fireEvent.doubleClick(within(screen.getByRole("table")).getByText("Models", { selector: ".folder-name" }));
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).not.toContain("Models");
  });
});

describe("reconcile status line", () => {
  type Notice = import("./cleanupNotice").CleanupNotice;
  const moved = "At 14:32: Moved tags from a.stl to b.stl.";
  const success: Notice = { at: 0, outcomes: [{ failed: false, text: moved }], moreText: null };
  const writeFailed = "Couldn't update tags in Figures. Check that the folder can be written to.";
  const copyFailed = "Couldn't save a copy of the tags on this computer, so those tags were not changed.";
  const failure: Notice = { at: 0, outcomes: [{ failed: true, text: writeFailed }, { failed: true, text: copyFailed }], moreText: "2 more changes." };
  const cut = () => refreshStatus().classList.contains("refresh-status-cut");

  it("reconcile: shows one outcome, cut off with its full text as the tooltip", () => {
    setLibraryResult({ cleanupNotice: success });
    render(<App />);
    expect(refreshStatus().textContent).toBe(moved);
    expect(refreshStatus().getAttribute("title")).toBe(moved);
    expect(refreshStatus().closest(".summary-strip")).not.toBeNull();
    expect(cut()).toBe(true);
  });

  it("reconcile: reads several sentences as one text", () => {
    setLibraryResult({ cleanupNotice: { at: 0, outcomes: [success.outcomes[0]!, { failed: false, text: "Removed the entry for c.stl." }], moreText: "1 more change." } });
    render(<App />);
    expect(refreshStatus().textContent).toBe(`${moved} Removed the entry for c.stl. 1 more change.`);
    expect(refreshStatus().getAttribute("title")).toBe(refreshStatus().textContent);
  });

  it("reconcile: wraps a notice that holds a failure, so both failures read in full", () => {
    setLibraryResult({ cleanupNotice: failure });
    render(<App />);
    expect(refreshStatus().textContent).toBe(`${writeFailed} ${copyFailed} 2 more changes.`);
    expect(cut()).toBe(false);
    expect(refreshStatus().hasAttribute("title")).toBe(false);
  });

  it("reconcile: keeps the notice for an item outside the current folder", () => {
    const text = "At 14:32: Removed the entry for Elsewhere.stl.";
    setLibraryResult({ cleanupNotice: { at: 0, outcomes: [{ failed: false, text }], moreText: null } });
    render(<App />);
    fireEvent.doubleClick(rowNode("asset-2")!);
    expect(screen.getByRole("navigation", { name: "Folder path" }).textContent).toContain("Models");
    expect(refreshStatus().textContent).toBe(text);
  });

  it("reconcile: comes before the polling text, which returns once the notice clears", () => {
    setLibraryResult({ cleanupNotice: success, liveStatus: "polling", liveReason: "volume-no-alerts" });
    const { rerender } = render(<App />);
    const node = refreshStatus();
    expect(node.textContent).toBe(moved);
    setLibraryResult({ liveStatus: "polling", liveReason: "volume-no-alerts" });
    rerender(<App />);
    expect(refreshStatus()).toBe(node);
    expect(node.textContent).toBe("Live updates unavailable for this folder; checking every minute");
    expect(cut()).toBe(false);
  });

  it("reconcile: comes after a refresh problem and a draft pause, which are never cut off", () => {
    setLibraryResult({ cleanupNotice: success, refreshProblem: "Couldn't check for changes, showing last scan" });
    const view = render(<App />);
    expect(refreshStatus().textContent).toBe("Couldn't check for changes, showing last scan");
    expect(cut()).toBe(false);
    expect(refreshStatus().hasAttribute("title")).toBe(false);
    setLibraryResult({ cleanupNotice: success, refreshHeld: true });
    view.rerender(<App />);
    fireEvent.change(tagInputOf("asset-1"), { target: { value: "draft" } });
    expect(refreshStatus().textContent).toBe("Live updates paused until the typed tag is added or cleared");
    expect(cut()).toBe(false);
    expect(refreshStatus().hasAttribute("title")).toBe(false);
  });

  it("reconcile: gives the status its own line with a reserved height, and cuts only the marked text", () => {
    const css = readFileSync(resolve(process.cwd(), "src/App.css"), "utf8");
    const rule = (selector: string) => [...css.matchAll(new RegExp(`\\n\\${selector}\\s*\\{([^}]*)\\}`, "g"))].map((match) => match[1]!).join(" ");
    const base = rule(".refresh-status");
    expect(base).toMatch(/flex:\s*0 0 100%/);
    expect(base).toMatch(/order:\s*1/);
    expect(base).toMatch(/line-height:\s*1\.5/);
    expect(base).toMatch(/min-height:\s*1\.5em/);
    expect(base).toMatch(/min-width:\s*0/);
    expect(base).not.toMatch(/nowrap|ellipsis/);
    const cutRule = rule(".refresh-status-cut");
    for (const declaration of [/white-space:\s*nowrap/, /overflow:\s*hidden/, /text-overflow:\s*ellipsis/]) expect(cutRule).toMatch(declaration);
  });
});

describe("reconcile focus after rows change", () => {
  const rows = () => catalogRows(3);
  const card = (id: string) => document.querySelector<HTMLElement>(`.card-grid [data-asset-id="${id}"]`);
  const showCards = () => fireEvent.click(screen.getByRole("button", { name: "Cards" }));
  const panelButton = (name: string) => within(screen.getByRole("complementary", { name: "Asset details" })).getByRole("button", { name });

  it.each([
    ["at the same index", "synthetic-1", "synthetic-2"],
    ["before it when it was last", "synthetic-2", "synthetic-1"],
  ])("reconcile: in Cards focuses the card %s", (_where, gone, expected) => {
    setLibraryResult({ assets: rows() });
    const { rerender } = render(<App />);
    showCards();
    act(() => card(gone)!.focus());
    setLibraryResult({ assets: rows().filter((row) => row.id !== gone) });
    rerender(<App />);
    expect(document.activeElement).toBe(card(expected));
  });

  it("reconcile: in the list focuses the row at that index when a details button loses its row", () => {
    setLibraryResult({ assets: rows() });
    const { rerender } = render(<App />);
    fireEvent.click(rowNode("synthetic-1")!);
    act(() => panelButton("Reveal").focus());
    setLibraryResult({ assets: rows().filter((row) => row.id !== "synthetic-1") });
    rerender(<App />);
    expect(document.activeElement).toBe(rowNode("synthetic-2"));
  });

  it("reconcile: in Cards focuses the card at that index when a details button loses its row", () => {
    setLibraryResult({ assets: rows() });
    const { rerender } = render(<App />);
    showCards();
    fireEvent.click(card("synthetic-2")!);
    act(() => panelButton("Reveal").focus());
    setLibraryResult({ assets: rows().slice(0, 2) });
    rerender(<App />);
    expect(document.activeElement).toBe(card("synthetic-1"));
  });

  it("reconcile: scrolls to a row far from the view when a details button loses it", () => {
    const catalog = catalogRows(200);
    setLibraryResult({ assets: catalog });
    const { rerender } = render(<App />);
    fireEvent.click(rowNode("synthetic-0")!);
    fireEvent.scroll(tableScroll(), { target: { scrollTop: 150 * 40 } });
    act(() => panelButton("Reveal").focus());
    setLibraryResult({ assets: catalog.slice(1) });
    rerender(<App />);
    expect(document.activeElement).toBe(rowNode("synthetic-1"));
  });

  it("reconcile: leaves focus alone while the details button's row is still there", () => {
    setLibraryResult({ assets: rows() });
    const { rerender } = render(<App />);
    fireEvent.click(rowNode("synthetic-1")!);
    const reveal = panelButton("Reveal");
    act(() => reveal.focus());
    setLibraryResult({ assets: rows().slice(1) });
    rerender(<App />);
    expect(document.activeElement).toBe(reveal);
  });

  it("reconcile: moves no focus when a details button goes away but its row stays", () => {
    const missing = rows().map((row) => row.id === "synthetic-1" ? { ...row, status: "missing" as const, metadataState: "valid" as const, metadataId: "metadata-uuid", metadataRevision: "rev1" } : row);
    setLibraryResult({ assets: missing });
    const { rerender } = render(<App />);
    fireEvent.click(rowNode("synthetic-1")!);
    const reconnect = panelButton("Reconnect metadata");
    act(() => reconnect.focus());
    setLibraryResult({ assets: rows() });
    rerender(<App />);
    expect(reconnect.isConnected).toBe(false);
    expect(rowNode("synthetic-1")).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it.each(["list", "cards"])("reconcile: takes no focus from an input when rows go (%s)", (layout) => {
    setLibraryResult({ assets: rows() });
    const { rerender } = render(<App />);
    if (layout === "cards") showCards();
    fireEvent.click(layout === "cards" ? card("synthetic-1")! : rowNode("synthetic-1")!);
    const search = screen.getByRole("textbox", { name: "Search names and notes" });
    act(() => search.focus());
    setLibraryResult({ assets: rows().filter((row) => row.id !== "synthetic-1") });
    rerender(<App />);
    expect(document.activeElement).toBe(search);
  });
});

describe("reconcile dialog texts", () => {
  it("reconcile: tells on a Missing row that the app may act by itself", () => {
    const missing: Asset = { ...assets[0], status: "missing", metadataState: "valid", metadataId: "metadata-uuid" };
    setLibraryResult({ assets: [missing, assets[1]] });
    render(<App />);
    const text = /The app may move or remove this entry by itself once it knows what happened to the file\. On some drives that takes 7 days\./;
    // Folders sort first.
    fireEvent.click(assetRows()[0]);
    expect(screen.queryByText(text)).toBeNull();
    fireEvent.click(assetRows()[1]);
    expect(screen.getByText(text)).toBeTruthy();
  });
});

describe("backup import", () => {
  const importButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Import JSON backup" });
  const importDialog = () => screen.queryByRole("dialog", { name: "Import JSON backup" });
  const never = () => new Promise<never>(() => {});
  async function open(): Promise<void> { await act(async () => { fireEvent.click(importButton()!); }); }

  it("is offered under the export, and off while busy, without the desktop app or without a library", () => {
    const { rerender } = render(<App />);
    expect(importButton()!.disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Export JSON backup" }).nextElementSibling).toBe(importButton());
    setLibraryResult({ actionBusy: true });
    rerender(<App />);
    expect(importButton()!.disabled).toBe(true);
    setLibraryResult({ isDesktop: false });
    rerender(<App />);
    expect(importButton()!.disabled).toBe(true);
    setLibraryResult({ library: null, state: { libraries: [], activeLibraryId: null } });
    rerender(<App />);
    expect(importButton()).toBeNull();
  });

  it("asks for the file, closes when none is chosen and gives the button its focus back, with no usage event", async () => {
    actions.previewBackupImport.mockResolvedValue({ status: "closed" });
    render(<App />);
    await open();
    expect(actions.previewBackupImport).toHaveBeenCalledTimes(1);
    expect(importDialog()).toBeNull();
    expect(document.activeElement).toBe(importButton());
    expect(hookValue().trackUsage).not.toHaveBeenCalled();
  });

  it("waits with the focus until the button is enabled again", async () => {
    let settle!: (value: { status: "closed" }) => void;
    actions.previewBackupImport.mockReturnValue(new Promise((done) => { settle = done; }));
    const { rerender } = render(<App />);
    await open();
    setLibraryResult({ importPreviewing: true });
    rerender(<App />);
    await act(async () => { settle({ status: "closed" }); });
    expect(importDialog()).toBeNull();
    expect(document.activeElement).not.toBe(importButton());
    setLibraryResult();
    rerender(<App />);
    expect(document.activeElement).toBe(importButton());
  });

  it("holds background refresh and cleanup while it is open", async () => {
    actions.previewBackupImport.mockImplementation(never);
    render(<App />);
    expect(refreshGetter()()).toBe(false);
    await open();
    expect(refreshGetter()()).toBe(true);
    expect(lastBlockedPush()).toBe(true);
  });

  it("blocks an update while it is open", async () => {
    vi.mocked(appUpdatesModule.checkForUpdates).mockResolvedValue({ status: "available", version: "0.5.0", notes: "Release notes" });
    actions.previewBackupImport.mockImplementation(never);
    render(<App />);
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /update available/i }));
    const install = screen.getByRole<HTMLButtonElement>("button", { name: /download and install/i });
    expect(install.disabled).toBe(true);
    expect(screen.getByText("Backup import open. Finish or close it before updating.")).toBeTruthy();
  });

  describe("undo", () => {
    const withLooks = (JSON.parse(readFileSync(resolve("fixtures/backup-import-preview.json"), "utf8")) as { preview: import("./types").BackupImportPreview }).preview;
    const golden = { ...withLooks, looks: { tagColors: {}, favoriteFolders: [], singleGroups: [] } };
    const written = [{ path: "Gear.stl", kind: "file" as const }, { path: "sub/c.stl", kind: "file" as const }];
    const back = (over: Partial<import("./types").UndoImportResult> = {}) => ({ status: "done" as const, result: { libraryId: "root1", undone: written, leftAlone: [], notUndone: [], error: null, settings: { searches: 0, categories: 0, left: false }, keptSearches: [], libraryState: null, ...over } });
    const line = () => document.querySelector(".move-notice")?.textContent;
    const undoButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Undo" });
    const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

    async function importIt(over: Partial<import("./types").BackupImportResult> = {}, preview: import("./types").BackupImportPreview = golden) {
      actions.previewBackupImport.mockResolvedValue({ status: "ready", preview });
      actions.applyBackupImport.mockResolvedValue({ status: "applied", result: { libraryId: "root1", written, failed: [], unattempted: [], failingSidecar: null, error: null, undoId: "undo-1", settings: { searches: 0, categories: 0, left: false }, libraryState: null, ...over } });
      const view = render(<App />);
      await open();
      const dialog = within(importDialog()!);
      await act(async () => { fireEvent.click(dialog.getByRole("button", { name: /^(Review import|Import)/ })); });
      await act(async () => { fireEvent.click(within(importDialog()!).getByRole("button", { name: "Confirm import" })); });
      await act(async () => { fireEvent.click(within(importDialog()!).getByRole("button", { name: "Close" })); });
      return view;
    }

    it("restores the row, or the selection it is part of, and speaks of a restore", async () => {
      const noSettings = { newSearches: [], differing: [], newCategories: [], upToDate: 0, skipped: [] };
      actions.previewBackupImport.mockResolvedValue({ status: "ready", preview: { ...golden, settings: noSettings } });
      actions.applyBackupImport.mockResolvedValue({ status: "applied", result: { libraryId: "root1", written, failed: [], unattempted: [], failingSidecar: null, error: null, undoId: "undo-1", settings: { searches: 0, categories: 0, left: false }, libraryState: null } });
      render(<App />);
      // Folders sort first: Models, then Gear.stl.
      const choose = async (index: number, name: string) => {
        fireEvent.contextMenu(assetRows()[index]!);
        await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name })); });
      };
      await choose(1, "Restore from backup…");
      expect(actions.previewBackupImport).toHaveBeenLastCalledWith(["asset-1"]);
      expect(screen.getByRole("dialog", { name: "Restore from backup" }).textContent).toContain("Only Gear.stl.");
      await press("Cancel");
      expect(document.activeElement).toBe(assetRows()[1]);

      fireEvent.click(assetRows()[0]!);
      fireEvent.click(assetRows()[1]!, { metaKey: true });
      await choose(1, "Restore 2 items from backup…");
      expect(actions.previewBackupImport.mock.lastCall).toEqual([expect.arrayContaining(["asset-1", "asset-2"])]);
      await press("Restore");
      await press("Replace and restore");
      await press("Close");
      expect(line()).toBe("Restored 2 items from a backup");
      actions.undoBackupImport.mockReset().mockResolvedValue(back());
      await press("Undo");
      expect(line()).toBe("Undone: restored 2 items from a backup");

      // The sidebar still imports into the whole library.
      await open();
      expect(actions.previewBackupImport).toHaveBeenLastCalledWith();
      expect(importDialog()).toBeTruthy();
    });

    it("takes the import back with Cmd+Z", async () => {
      await importIt();
      expect(line()).toBe("Imported a backup into 2 items");
      actions.undoBackupImport.mockReset().mockResolvedValue(back());
      await act(async () => { fireEvent.keyDown(document.body, { key: "z", metaKey: true }); });
      expect(actions.undoBackupImport).toHaveBeenCalledExactlyOnceWith("undo-1");
      expect(line()).toBe("Undone: imported a backup into 2 items");
      expect(undoButton()).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    describe("with tag colors and favorite folders", () => {
      const tagged: Asset = { ...assets[0]!, tags: ["status:todo"] };
      const looks = { tagColors: { "status:": "blue" }, favoriteFolders: ["Models", "Gone"], singleGroups: ["status:"] };
      const color = () => document.querySelector('tr .tag[data-tag-color], tr [data-tag-color]')?.getAttribute("data-tag-color") ?? null;
      const favorite = () => screen.queryByRole("navigation", { name: "Favorite folders" })?.textContent ?? "";

      it("gives them after the rest and takes them back after the rest", async () => {
        setLibraryResult({ assets: [tagged, assets[1]!] });
        await importIt({}, { ...golden, looks });
        expect(line()).toBe("Imported a backup: 2 items, 1 tag color, 1 favorite folder, 1 group with one tag per item");
        expect(color()).toBe("blue");
        expect(favorite()).toContain("Models");
        // A stopped undo leaves them for the next one.
        actions.undoBackupImport.mockReset().mockResolvedValueOnce(back({ undone: [written[0]!], notUndone: [written[1]!], error: { message: "Stopped", path: null, details: null } }));
        await press("Undo");
        expect(color()).toBe("blue");
        await press("Close");
        actions.undoBackupImport.mockResolvedValueOnce(back({ undone: [written[1]!] }));
        await press("Undo");
        expect(line()).toBe("Undone: imported a backup: 1 item, 1 tag color, 1 favorite folder, 1 group with one tag per item");
        expect([color(), favorite().includes("Models")]).toEqual([null, false]);
      });

      it("undoes an import of only these without native code, and waits when the rest failed", async () => {
        setLibraryResult({ assets: [tagged, assets[1]!] });
        const view = await importIt({ written: [], undoId: null }, { ...golden, looks });
        expect(line()).toBe("Imported a backup: 1 tag color, 1 favorite folder, 1 group with one tag per item");
        actions.undoBackupImport.mockReset();
        await press("Undo");
        expect(actions.undoBackupImport).not.toHaveBeenCalled();
        expect(line()).toBe("Undone: imported a backup: 1 tag color, 1 favorite folder, 1 group with one tag per item");
        expect(color()).toBeNull();
        view.unmount();
        await importIt({ error: { message: "Writing stopped", path: null, details: null } }, { ...golden, looks });
        expect(line()).toBe("Imported a backup into 2 items");
        expect([color(), favorite().includes("Models")]).toEqual([null, false]);
      });
    });

    it("says nothing after an import that wrote nothing", async () => {
      await importIt({ written: [], undoId: null });
      expect(line() || null).toBeNull();
      expect(undoButton()).toBeNull();
    });

    it("lists what it left alone and counts the rest", async () => {
      await importIt();
      actions.undoBackupImport.mockReset().mockResolvedValue(back({ undone: [written[1]!], leftAlone: [{ path: "Gear.stl", reason: "changed" }] }));
      await press("Undo");
      const dialog = screen.getByRole("dialog", { name: "Undone, with exceptions" });
      expect(dialog.textContent).toContain("1 of 2 items changed back.");
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Gear.stl Changed since the import"]);
      expect(line()).toBe("Undone: imported a backup into c.stl");
    });

    it("covers saved searches and pins, and names those changed since", async () => {
      await importIt({ written: [], settings: { searches: 2, categories: 1, left: false } });
      expect(line()).toBe("Imported a backup: 2 saved searches, 1 pinned category");
      actions.undoBackupImport.mockReset().mockResolvedValueOnce(back({ undone: [], settings: { searches: 0, categories: 0, left: true }, error: { message: "The saved searches and pinned categories could not be changed back", path: null, details: "disk full" } }));
      await press("Undo");
      expect(screen.getByRole("dialog", { name: "Undo didn't finish" }).textContent).toContain("Choose Undo again for them.");
      await press("Close");
      actions.undoBackupImport.mockResolvedValueOnce(back({ undone: [], settings: { searches: 1, categories: 1, left: false }, keptSearches: ["To print"] }));
      await press("Undo");
      const dialog = screen.getByRole("dialog", { name: "Undone, with exceptions" });
      expect(dialog.textContent).toContain("1 of 2 saved searches changed back.");
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["To print"]);
      expect(line()).toBe("Undone: imported a backup: 1 saved search, 1 pinned category");
      expect(undoButton()).toBeNull();
    });

    it("keeps the offer when nothing could go back", async () => {
      await importIt();
      actions.undoBackupImport.mockReset().mockResolvedValue(back({ undone: [], leftAlone: written.map(({ path }) => ({ path, reason: "gone" as const })) }));
      await press("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("Nothing was changed.");
      await press("Close");
      expect(line()).toBe("Imported a backup into 2 items");
      expect(undoButton()).toBeTruthy();
    });

    it("continues after a failed write, and shows a refusal", async () => {
      await importIt();
      const full = { message: "The undo stopped: 1 of 2 metadata files were written", path: "/x/.asset-tags.json", details: "disk full" };
      actions.undoBackupImport.mockReset().mockResolvedValueOnce(back({ undone: [written[0]!], notUndone: [written[1]!], error: full }));
      await press("Undo");
      const dialog = screen.getByRole("dialog", { name: "Undo didn't finish" });
      expect(dialog.textContent).toContain("disk full");
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["sub/c.stl"]);
      await press("Close");
      actions.undoBackupImport.mockResolvedValueOnce({ status: "refused", error: { message: "This import can no longer be undone", path: null, details: null } });
      await press("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("This import can no longer be undone. Nothing was changed.");
      await press("Close");
      actions.undoBackupImport.mockResolvedValueOnce(back({ undone: [written[1]!] }));
      await press("Undo");
      expect(actions.undoBackupImport).toHaveBeenLastCalledWith("undo-1");
      expect(line()).toBe("Undone: imported a backup into c.stl");
    });

    it("is off while notes of an imported item are typed", async () => {
      const noted: Asset = { ...assets[0]!, id: "path:Gear.stl", relativePath: "Gear.stl", notes: "n", metadataId: "id", metadataRevision: "r", metadataState: "valid" };
      setLibraryResult({ assets: [noted] });
      await importIt();
      fireEvent.click(assetRows()[0]!);
      await press("Edit notes");
      expect(undoButton()!.disabled).toBe(true);
      expect(undoButton()!.title).toBe("Save or cancel the typed notes first");
      await press("Cancel notes");
      expect(undoButton()!.disabled).toBe(false);
    });

    it("takes the place of an earlier edit, and gives way to a later one", async () => {
      const noted: Asset = { ...assets[0]!, notes: "n", metadataId: "id", metadataRevision: "r", metadataState: "valid" };
      setLibraryResult({ assets: [noted] });
      await importIt();
      actions.editNotes.mockImplementation(async (asset, notes, _base, onSaved) => { onSaved?.(asset, { ...asset, notes }); return true; });
      fireEvent.click(assetRows()[0]!);
      await press("Edit notes");
      fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "later" } });
      await press("Save notes");
      expect(line()).toBe(`Changed the notes of ${noted.name}`);
      await open();
      await act(async () => { fireEvent.click(within(importDialog()!).getByRole("button", { name: /^(Review import|Import)/ })); });
      await act(async () => { fireEvent.click(within(importDialog()!).getByRole("button", { name: "Confirm import" })); });
      expect(line()).toBe("Imported a backup into 2 items");
    });
  });

  it("shows its errors in the dialog only, and closes on a library switch", async () => {
    actions.previewBackupImport.mockResolvedValue({ status: "failed" });
    const { rerender } = render(<App />);
    await open();
    setLibraryResult({ error: { message: "This file is not a metadata backup.", path: null, details: null } });
    rerender(<App />);
    expect(screen.getAllByText("This file is not a metadata backup.")).toHaveLength(1);
    expect(within(importDialog()!).getByRole("alert").textContent).toContain("This file is not a metadata backup.");
    setLibraryResult({ library: secondLibrary, state: { ...libraryState, activeLibraryId: secondLibrary.id } });
    rerender(<App />);
    expect(importDialog()).toBeNull();
  });
});

describe("rename and move", () => {
  const row = (relativePath: string, over: Partial<Asset> = {}): Asset => {
    const name = relativePath.split("/").pop()!;
    const kind = over.kind ?? "file";
    return { id: `path:${relativePath}`, name, relativePath, kind, extension: kind === "file" ? "stl" : null, modifiedAt: null, sizeBytes: 1, tags: [], status: "untagged", metadataState: "none", metadataRevision: `rev-${relativePath}`, ...over };
  };
  const dir = (path: string) => row(path, { kind: "folder", extension: null, sizeBytes: null });
  const tree = [row(".", { kind: "folder", name: "Workshop" }), dir("Models"), dir("Models/In"), row("Models/In/x.stl"), row("Models/a.stl"), row("Models/z.stl"), dir("Other"), row("Gear.stl")];
  const moved = (from: string, to: string) => ({ assetId: `path:${from}`, from, to, newId: `path:${to}` });
  const result = (moves: ReturnType<typeof moved>[], over = {}) => ({ status: "done" as const, result: { moved: moves, notMoved: [], leftElsewhere: [], oldEntriesLeft: false, error: null, ...over } });
  const follow = (path: string, from: string, to: string) => path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
  const at = (rows: Asset[], from: string, to: string) => rows.map((asset) => { const path = follow(asset.relativePath, from, to); return path === asset.relativePath ? asset : { ...asset, id: `path:${path}`, relativePath: path, name: path.split("/").pop()! }; });
  /** Native's part: new rows and the callback in one step, as the hook does it. */
  function willMove(mock: { mockImplementation: (run: (...args: never[]) => Promise<ReturnType<typeof result>>) => unknown }, view: () => { rerender: (ui: React.ReactElement) => void }, from: string, to: string, over = {}) {
    mock.mockImplementation(async (...args: unknown[]) => {
      setLibraryResult({ assets: at(tree, from, to) });
      (args[args.length - 1] as OnMoved)([moved(from, to)]);
      view().rerender(<App />);
      return result([moved(from, to)], over);
    });
  }
  const rowNamed = (name: string) => assetRows().find((item) => item.dataset.assetId?.split(/[:/]/).pop() === name)!;
  const menu = (name: string) => { fireEvent.contextMenu(rowNamed(name)); return within(screen.getByRole("menu")); };
  const path = () => screen.getByRole("navigation", { name: "Folder path" }).textContent;
  const submit = async (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

  it("F2 on a focused row renames it, keeps it selected and focuses it in its new place", async () => {
    setLibraryResult({ assets: tree });
    const view = render(<App />);
    fireEvent.doubleClick(rowNamed("Models"));
    willMove(actions.renameAssets as never, () => view, "Models/a.stl", "Models/zz.stl");
    rowNamed("a.stl").focus();
    fireEvent.keyDown(rowNamed("a.stl"), { key: "F2" });
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: /^Name/ });
    expect(field.value).toBe("a");
    fireEvent.change(field, { target: { value: "zz" } });
    await submit("Rename");
    expect(actions.renameAssets.mock.calls[0]![0]).toEqual([{ asset: tree[4], newName: "zz", subtitles: [] }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(rowNamed("zz.stl").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(rowNamed("zz.stl"));
    expect(path()).toContain("Models");
  });

  it("F2 does nothing in a text field, for a missing row or while busy", () => {
    setLibraryResult({ assets: [...tree, row("gone.stl", { status: "missing" })] });
    const view = render(<App />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Search names and notes" }), { key: "F2" });
    fireEvent.keyDown(rowNamed("gone.stl"), { key: "F2" });
    expect(screen.queryByRole("dialog")).toBeNull();
    setLibraryResult({ assets: tree, actionBusy: true });
    view.rerender(<App />);
    fireEvent.keyDown(rowNamed("Gear.stl"), { key: "F2" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers the actions for a normal row, not for a missing or a blocked one", () => {
    setLibraryResult({ assets: [...tree, row("gone.stl", { status: "missing" }), row("bad.stl", { metadataState: "blocked" })] });
    render(<App />);
    const normal = menu("Gear.stl");
    expect(normal.getByRole<HTMLButtonElement>("menuitem", { name: "Rename…" }).disabled).toBe(false);
    expect(normal.getByRole<HTMLButtonElement>("menuitem", { name: "Move to…" }).disabled).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    const blocked = menu("bad.stl");
    expect(blocked.getByRole<HTMLButtonElement>("menuitem", { name: "Rename…" }).disabled).toBe(true);
    expect(blocked.getByRole("menuitem", { name: "Move to…" }).title).toBe("Fix the metadata problem first");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(menu("gone.stl").queryByRole("menuitem", { name: "Rename…" })).toBeNull();
  });

  it.each([
    ["the current folder", "Models/In", "Models/In2", "Models/In2"],
    ["a folder above it", "Models", "Models2", "Models2/In"],
  ])("stays in the folder after %s got a new path", async (_what, from, to, expected) => {
    setLibraryResult({ assets: tree });
    const view = render(<App />);
    willMove(actions.moveAssets as never, () => view, from, to);
    // What native reports is made up here: from inside a folder the app itself can't rename that folder.
    fireEvent.doubleClick(rowNamed("Models"));
    fireEvent.doubleClick(rowNamed("In"));
    fireEvent.contextMenu(rowNamed("x.stl"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }));
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    await submit("Move 1 item");
    expect(path()?.replace(/\s/g, "")).toContain(expected.split("/").pop()!);
    expect(rowNamed("x.stl").getAttribute("aria-selected")).toBe("true");
  });

  it("shows the keys in the row menu without naming them, and a menu higher than the window scrolls instead of closing", () => {
    setLibraryResult({ assets: tree });
    render(<App />);
    const items = menu("Gear.stl");
    expect(items.getByRole("menuitem", { name: "Rename…" }).dataset.keys).toBe("F2");
    expect(items.getByRole("menuitem", { name: "Copy" }).dataset.keys).toMatch(/^(?:⌘|Ctrl\+)C$/);
    const entry = items.getByRole("menuitem", { name: "Rename…" });
    const box = entry.closest<HTMLElement>("[role='menu']")!;
    Object.defineProperty(box, "scrollHeight", { value: 700, configurable: true });
    Object.defineProperty(box, "clientHeight", { value: 500, configurable: true });
    fireEvent.wheel(entry);
    expect(screen.queryByRole("menu")).toBe(box);
    Object.defineProperty(box, "scrollHeight", { value: 500, configurable: true });
    fireEvent.wheel(entry);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the web view's own menu with Reload away, except in a text field and for marked text", () => {
    setLibraryResult({ assets: tree });
    render(<App />);
    // False means that the page took the event.
    const opens = (target: Element) => fireEvent.contextMenu(target);
    const title = screen.getByRole("heading", { level: 1 });
    expect(opens(title)).toBe(false);
    expect(opens(screen.getByRole("textbox", { name: "Search names and notes" }))).toBe(true);
    window.getSelection()!.selectAllChildren(title);
    expect(opens(title)).toBe(true);
    window.getSelection()!.removeAllRanges();
  });

  it("offers a file with a picture as the picture of its folder, and takes it back", async () => {
    setLibraryResult({ assets: [...tree, row("top.stl")] });
    render(<App />);
    expect(menu("top.stl").queryByRole("menuitem", { name: /folder picture/ })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.doubleClick(rowNamed("Models"));
    fireEvent.click(menu("a.stl").getByRole("menuitem", { name: "Use as folder picture" }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    fireEvent.click(menu("a.stl").getByRole("menuitem", { name: "No longer use as folder picture" }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(menu("a.stl").getByRole("menuitem", { name: "Use as folder picture" })).toBeTruthy();
  });

  it("offers a new folder named after the selected files", () => {
    setLibraryResult({ assets: [...tree, row("wing_left.stl"), row("wing_right.stl")] });
    render(<App />);
    fireEvent.click(rowNamed("wing_left.stl"));
    fireEvent.click(rowNamed("wing_right.stl"), { metaKey: true });
    fireEvent.click(menu("wing_right.stl").getByRole("menuitem", { name: "Move to a new folder…" }));
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "New folder name" });
    expect([field.value, document.activeElement === field]).toEqual(["wing", true]);
    expect(actions.moveAssets).not.toHaveBeenCalled();
  });

  it("moves the whole selection from the bar", async () => {
    setLibraryResult({ assets: tree });
    render(<App />);
    fireEvent.doubleClick(rowNamed("Models"));
    fireEvent.click(rowNamed("a.stl"));
    fireEvent.click(rowNamed("z.stl"), { metaKey: true });
    actions.moveAssets.mockResolvedValue(result([]));
    fireEvent.click(screen.getByRole("button", { name: "Move to…" }));
    fireEvent.click(screen.getByRole("radio", { name: "Workshop (library folder)" }));
    await submit("Move 2 items");
    expect(actions.moveAssets.mock.calls[0]![0].map((asset) => asset.id)).toEqual(["path:Models/a.stl", "path:Models/z.stl"]);
    expect(actions.moveAssets.mock.calls[0]![1]).toBe("path:.");
  });

  it("focuses the next row after a move, and judges a later rename in the item's own folder", async () => {
    const all = [...tree, row("Other/taken.stl")];
    setLibraryResult({ assets: all });
    const view = render(<App />);
    fireEvent.doubleClick(rowNamed("Models"));
    actions.moveAssets.mockImplementation(async (_items, _folder, onMoved) => {
      setLibraryResult({ assets: at(all, "Models/a.stl", "Other/a.stl") });
      onMoved([moved("Models/a.stl", "Other/a.stl")]);
      view.rerender(<App />);
      return result([moved("Models/a.stl", "Other/a.stl")]);
    });
    fireEvent.click(menu("a.stl").getByRole("menuitem", { name: "Move to…" }));
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    await submit("Move 1 item");
    expect(document.activeElement).toBe(rowNamed("z.stl"));
    // The moved file is still selected, though its folder isn't the one on screen.
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "F2" });
    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), { target: { value: "z" } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Rename" }).disabled).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), { target: { value: "taken" } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Rename" }).disabled).toBe(true);
  });

  it.each(["List", "Cards"])("focuses the list itself when a move empties the folder: %s", async (layout) => {
    setLibraryResult({ assets: tree });
    const view = render(<App />);
    fireEvent.doubleClick(rowNamed("Models"));
    fireEvent.doubleClick(rowNamed("In"));
    fireEvent.click(rowNamed("x.stl"));
    if (layout === "Cards") fireEvent.click(screen.getByRole("button", { name: "Cards" }));
    willMove(actions.moveAssets as never, () => view, "Models/In/x.stl", "Other/x.stl");
    const item = document.querySelector<HTMLElement>("[data-asset-id='path:Models/In/x.stl']")!;
    fireEvent.contextMenu(item);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }));
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    await submit("Move 1 item");
    expect((document.activeElement as HTMLElement).className).toContain("table-scroll");
  });

  it("keeps refresh and updates waiting while a dialog is open", () => {
    setLibraryResult({ assets: tree });
    render(<App />);
    const blocked = () => vi.mocked(vi.mocked(useLibrary).mock.results.slice(-1)[0]!.value.setRefreshBlocked as (blocked: boolean) => void);
    fireEvent.click(menu("Gear.stl").getByRole("menuitem", { name: "Rename…" }));
    expect(blocked()).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(blocked()).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(rowNamed("Gear.stl"));
  });

  it("waits for a typed tag inside the folder", () => {
    setLibraryResult({ assets: tree });
    render(<App />);
    const input = within(rowNamed("Gear.stl")).getByRole("combobox");
    fireEvent.change(input, { target: { value: "dra" } });
    const items = menu("Gear.stl");
    expect(items.getByRole<HTMLButtonElement>("menuitem", { name: "Rename…" }).disabled).toBe(true);
    expect(items.getByRole("menuitem", { name: "Rename…" }).title).toBe("Save or clear the typed tag or notes first");
  });

  describe("subtitles of a video", () => {
    const films = [row(".", { kind: "folder", name: "Workshop" }), dir("G"), row("film.mp4", { extension: "mp4" }), row("film.srt", { extension: "srt" }), row("film.en.srt", { extension: "srt" }), row("film.de.srt", { extension: "srt", metadataState: "blocked" })];
    const names = (calls: Asset[]) => calls.map((asset) => asset.name);
    beforeEach(() => { actions.previewVideo.mockResolvedValue(null); });

    it("go along with a rename, and back with Undo", async () => {
      setLibraryResult({ assets: films });
      const view = render(<App />);
      const pairs = [["film.mp4", "trip.mp4"], ["film.srt", "trip.srt"], ["film.en.srt", "trip.en.srt"]] as const;
      actions.renameAssets.mockImplementation(async (_renames, onMoved) => {
        setLibraryResult({ assets: pairs.reduce((rows, [from, to]) => at(rows, from, to), films) });
        onMoved(pairs.map(([from, to]) => moved(from, to)));
        view.rerender(<App />);
        return result(pairs.map(([from, to]) => moved(from, to)));
      });
      fireEvent.click(menu("film.mp4").getByRole("menuitem", { name: "Rename…" }));
      expect(screen.getByText("film.de.srt stays, because it has a metadata problem.")).toBeTruthy();
      fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), { target: { value: "trip" } });
      await submit("Rename");
      expect(names(actions.renameAssets.mock.calls[0]![0][0]!.subtitles)).toEqual(["film.srt", "film.en.srt"]);
      expect(screen.getByText("Renamed film.mp4 to trip.mp4 with 2 subtitle files")).toBeTruthy();
      actions.renameAssets.mockResolvedValue(result(pairs.map(([from, to]) => moved(to, from))));
      await submit("Undo");
      expect(actions.renameAssets.mock.calls[1]![0].map(({ asset, newName, subtitles }) => [asset.name, newName, subtitles])).toEqual([["trip.mp4", "film", []], ["trip.srt", "film", []], ["trip.en.srt", "film.en", []]]);
      expect(screen.getByText("Renamed trip.mp4 back to film.mp4 with 2 subtitle files")).toBeTruthy();
    });

    it("go along with a move", async () => {
      setLibraryResult({ assets: films });
      render(<App />);
      actions.moveAssets.mockResolvedValue(result([]));
      fireEvent.click(menu("film.mp4").getByRole("menuitem", { name: "Move to…" }));
      fireEvent.click(screen.getByRole("radio", { name: "G" }));
      await submit("Move 3 items");
      expect(names(actions.moveAssets.mock.calls[0]![0])).toEqual(["film.mp4", "film.srt", "film.en.srt"]);
    });

    describe("on Delete", () => {
      /** The hook hands over everything it was asked to delete, as after native's answer. */
      function willDelete(view: { rerender: (ui: React.ReactElement) => void }, rows: Asset[]) {
        actions.deleteAssets.mockImplementation(async (targets, onDeleted) => {
          onDeleted?.(targets, "undo-1");
          setLibraryResult({ assets: rows.filter((item) => !targets.some((target) => target.id === item.id)) });
          view.rerender(<App />);
          return true;
        });
      }

      it("go along, and back with Undo", async () => {
        setLibraryResult({ assets: films });
        const view = render(<App />);
        willDelete(view, films);
        fireEvent.click(menu("film.mp4").getByRole("menuitem", { name: /^Delete/ }));
        expect(screen.getByText("film.de.srt stays, because it has a metadata problem.")).toBeTruthy();
        await submit("Review delete");
        await submit("Delete 3 items");
        expect(names(actions.deleteAssets.mock.calls[0]![0])).toEqual(["film.mp4", "film.srt", "film.en.srt"]);
        expect(screen.getByText("Moved film.mp4 to Trash / Recycle Bin with 2 subtitle files")).toBeTruthy();
        const back = ["path:film.mp4", "path:film.srt", "path:film.en.srt"];
        actions.undoDelete.mockImplementation(async () => {
          setLibraryResult({ assets: films });
          view.rerender(<App />);
          return { status: "done" as const, result: { restored: back, notRestored: [], withoutTags: [], error: null } };
        });
        await submit("Undo");
        expect(screen.getByText("Brought back film.mp4 with 2 subtitle files")).toBeTruthy();
      });

      it("go along with several selected videos, but not when another one uses them", async () => {
        const rows = [...films, row("film.mkv", { extension: "mkv" }), row("other.mp4", { extension: "mp4" }), row("other.vtt", { extension: "vtt" })];
        setLibraryResult({ assets: rows });
        const view = render(<App />);
        willDelete(view, rows);
        fireEvent.click(rowNamed("film.mp4"));
        fireEvent.click(rowNamed("other.mp4"), { metaKey: true });
        fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
        expect(screen.getByRole("checkbox", { name: "Also delete their subtitles" })).toBeTruthy();
        expect(screen.getByText("film.srt stays, because another video uses it.")).toBeTruthy();
        await submit("Review delete");
        await submit("Delete 3 items");
        expect(names(actions.deleteAssets.mock.calls[0]![0])).toEqual(["film.mp4", "other.mp4", "other.vtt"]);
        expect(screen.getByText("Moved 3 items to Trash / Recycle Bin")).toBeTruthy();
      });

      it("close the dialog when one of them changes meanwhile", () => {
        setLibraryResult({ assets: films });
        const view = render(<App />);
        fireEvent.click(menu("film.mp4").getByRole("menuitem", { name: /^Delete/ }));
        expect(screen.getByRole("dialog", { name: "Delete film.mp4" })).toBeTruthy();
        setLibraryResult({ assets: films.map((item) => item.name === "film.srt" ? { ...item, metadataRevision: "changed" } : item) });
        view.rerender(<App />);
        expect(screen.queryByRole("dialog", { name: "Delete film.mp4" })).toBeNull();
      });
    });
  });

  describe("undo", () => {
    /** Moves Models/a.stl to Other through the dialog; afterwards the hook's mock answers for the way back. */
    async function moveAway() {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      fireEvent.doubleClick(rowNamed("Models"));
      willMove(actions.moveAssets as never, () => view, "Models/a.stl", "Other/a.stl");
      fireEvent.click(menu("a.stl").getByRole("menuitem", { name: "Move to…" }));
      fireEvent.click(screen.getByRole("radio", { name: "Other" }));
      await submit("Move 1 item");
      actions.moveAssets.mockClear();
      return view;
    }
    function willGoBack(view: { rerender: (ui: React.ReactElement) => void }) {
      actions.moveAssets.mockImplementation(async (_items, _folder, onMoved) => {
        setLibraryResult({ assets: tree });
        onMoved([moved("Other/a.stl", "Models/a.stl")]);
        view.rerender(<App />);
        return result([moved("Other/a.stl", "Models/a.stl")]);
      });
    }
    const undoButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Undo" });
    const key = (init: object = {}, target: Element = document.body) => act(async () => { fireEvent.keyDown(target, { key: "z", metaKey: true, ...init }); });

    it("moves the items back, selects them and stays in the folder", async () => {
      const view = await moveAway();
      expect(screen.getByText("Moved a.stl to Other")).toBeTruthy();
      willGoBack(view);
      await submit("Undo");
      expect(actions.moveAssets.mock.calls[0]![0].map((asset) => asset.id)).toEqual(["path:Other/a.stl"]);
      expect(actions.moveAssets.mock.calls[0]![1]).toBe("path:Models");
      expect(screen.getByText("Moved a.stl back to Models")).toBeTruthy();
      expect(undoButton()).toBeNull();
      expect(rowNamed("a.stl").getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(rowNamed("a.stl"));
      expect(path()).toContain("Models");
    });

    describe("of a move to another library", () => {
      const done = (over: Partial<import("./types").LibraryMoveResult>) => ({ status: "done" as const, result: { moved: [], notMoved: [], inBoth: [], tagsLeftThere: [], oldEntriesLeft: false, error: null, undoId: "undo-1", ...over } });
      /** Moves Models/a.stl to the folder Dragons of the second library. */
      async function sendAway() {
        setLibraryResult({ assets: tree });
        const view = render(<App />);
        fireEvent.doubleClick(rowNamed("Models"));
        actions.listMoveFolders.mockResolvedValue({ status: "listed", listingId: "list-1", otherDrive: false, folders: [{ id: "path:.", name: "x", relativePath: "." }, { id: "path:Dragons", name: "Dragons", relativePath: "Dragons" }] });
        actions.moveToLibrary.mockImplementation(async () => {
          setLibraryResult({ assets: tree.filter((item) => item.relativePath !== "Models/a.stl") });
          view.rerender(<App />);
          return done({ moved: [{ assetId: "path:Models/a.stl", from: "Models/a.stl", to: "Dragons/a.stl" }] });
        });
        fireEvent.click(menu("a.stl").getByRole("menuitem", { name: "Move to…" }));
        await act(async () => { fireEvent.change(screen.getByRole("combobox", { name: "Library" }), { target: { value: secondLibrary.id } }); });
        fireEvent.click(screen.getByRole("radio", { name: "Dragons" }));
        await submit("Move 1 item");
        return view;
      }

      it("goes to a folder made there, without reading that library again", async () => {
        setLibraryResult({ assets: tree });
        render(<App />);
        fireEvent.doubleClick(rowNamed("Models"));
        actions.listMoveFolders.mockResolvedValue({ status: "listed", listingId: "list-1", otherDrive: false, folders: [{ id: "path:.", name: "x", relativePath: "." }] });
        actions.createMoveFolder.mockResolvedValue({ status: "done", folder: { id: "path:New folder", name: "New folder", relativePath: "New folder" } });
        actions.moveToLibrary.mockResolvedValue(done({ moved: [{ assetId: "path:Models/a.stl", from: "Models/a.stl", to: "New folder/a.stl" }] }));
        fireEvent.click(menu("a.stl").getByRole("menuitem", { name: "Move to…" }));
        await act(async () => { fireEvent.change(screen.getByRole("combobox", { name: "Library" }), { target: { value: secondLibrary.id } }); });
        fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "New folder" }));
        await submit("Make folder");
        expect(actions.createMoveFolder).toHaveBeenCalledExactlyOnceWith("list-1", "path:.", "New folder");
        await submit("Move 1 item");
        expect(actions.moveToLibrary.mock.calls[0]!.slice(1, 3)).toEqual(["list-1", "path:New folder"]);
        expect(actions.listMoveFolders).toHaveBeenCalledOnce();
        expect(screen.getByText(`Moved a.stl to ${secondLibrary.name} / New folder`)).toBeTruthy();
      });

      it("names the library, moves the focus on and brings the item back", async () => {
        const view = await sendAway();
        expect(actions.listMoveFolders).toHaveBeenCalledWith(secondLibrary.id, expect.any(Function));
        expect(actions.moveToLibrary.mock.calls[0]!.slice(1, 3)).toEqual(["list-1", "path:Dragons"]);
        expect(screen.getByText(`Moved a.stl to ${secondLibrary.name} / Dragons`)).toBeTruthy();
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(rowNamed("a.stl")).toBeUndefined();
        expect(document.activeElement?.getAttribute("data-asset-id")).toMatch(/^path:Models\//);
        let settle!: () => void;
        let report!: (progress: import("./types").LibraryMoveProgress) => void;
        actions.undoLibraryMove.mockImplementation((_id, onProgress) => { report = onProgress; return new Promise((resolve) => { settle = () => { setLibraryResult({ assets: tree }); view.rerender(<App />); resolve(done({ undoId: null, moved: [{ assetId: "path:Dragons/a.stl", from: "Dragons/a.stl", to: "Models/a.stl" }] })); }; }); });
        await submit("Undo");
        expect(actions.undoLibraryMove).toHaveBeenCalledWith("undo-1", expect.any(Function));
        act(() => report({ runId: "r", doneBytes: 1, totalBytes: 4, finishing: false }));
        expect(screen.getByRole<HTMLProgressElement>("progressbar", { name: "Undo progress" }).value).toBe(25);
        await submit("Stop");
        expect(actions.stopLibraryMove).toHaveBeenCalledTimes(1);
        await act(async () => settle());
        expect(screen.getByText(`Moved a.stl back from ${secondLibrary.name}`)).toBeTruthy();
        expect(undoButton()).toBeNull();
        expect(rowNamed("a.stl").getAttribute("aria-selected")).toBe("true");
      });

      it("keeps the offer after a stop and after a refusal, and shows what is left after a failure", async () => {
        await sendAway();
        actions.undoLibraryMove.mockResolvedValueOnce({ status: "cancelled" });
        await submit("Undo");
        expect(undoButton()).not.toBeNull();
        expect(screen.queryByRole("dialog")).toBeNull();
        actions.undoLibraryMove.mockResolvedValueOnce({ status: "refused", error: { message: "The name is taken", path: null, details: null } });
        await submit("Undo");
        expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("The name is taken. Nothing was changed.");
        await submit("Close");
        actions.undoLibraryMove.mockResolvedValueOnce(done({ notMoved: ["path:Dragons/a.stl"], error: { message: "Disk full", path: null, details: null } }));
        await submit("Undo");
        const dialog = screen.getByRole("dialog", { name: "Undo didn't finish" });
        expect(dialog.textContent).toContain("0 of 1 item moved back.");
        expect(dialog.textContent).toContain("Not moved, still in the other library");
        expect(dialog.textContent).toContain("Models/a.stl");
        await submit("Close");
        expect(undoButton()).not.toBeNull();
      });
    });

    it("takes a rename back with Cmd+Z or Ctrl+Z", async () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      willMove(actions.renameAssets as never, () => view, "Gear.stl", "Cog.stl");
      fireEvent.click(menu("Gear.stl").getByRole("menuitem", { name: "Rename…" }));
      fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), { target: { value: "Cog" } });
      await submit("Rename");
      actions.renameAssets.mockClear();
      actions.renameAssets.mockResolvedValue(result([moved("Cog.stl", "Gear.stl")]));
      await key({ metaKey: false, ctrlKey: true });
      expect(actions.renameAssets.mock.calls[0]![0]).toEqual([{ asset: expect.objectContaining({ id: "path:Cog.stl" }), newName: "Gear", subtitles: [] }]);
      expect(screen.getByText("Renamed Cog.stl back to Gear.stl")).toBeTruthy();
      await key();
      expect(actions.renameAssets).toHaveBeenCalledTimes(1);
    });

    it("leaves the key alone in a text field, on repeat, with Shift, with a menu open and without the notice", async () => {
      await moveAway();
      await key({}, screen.getByRole("textbox", { name: "Search names and notes" }));
      await key({ repeat: true });
      await key({ shiftKey: true });
      menu("z.stl");
      await key();
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.click(screen.getByRole("button", { name: "Close this message" }));
      expect(undoButton()).toBeNull();
      await key();
      expect(actions.moveAssets).not.toHaveBeenCalled();
    });

    it("is off while busy", async () => {
      const view = await moveAway();
      setLibraryResult({ assets: at(tree, "Models/a.stl", "Other/a.stl"), actionBusy: true });
      view.rerender(<App />);
      expect(undoButton()!.disabled).toBe(true);
      await key();
      expect(actions.moveAssets).not.toHaveBeenCalled();
    });

    it("says why it can't, changes nothing and keeps the offer", async () => {
      const view = await moveAway();
      setLibraryResult({ assets: tree.filter((asset) => asset.name !== "a.stl") });
      view.rerender(<App />);
      await submit("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("“a.stl” is no longer where it was put. Nothing was changed.");
      expect(actions.moveAssets).not.toHaveBeenCalled();
      await submit("Close");
      expect(undoButton()).toBeTruthy();
    });

    it("shows native's refusal", async () => {
      await moveAway();
      actions.moveAssets.mockResolvedValue({ status: "refused", error: { message: "This name is already used in the folder", details: "“a.stl”" } } as never);
      await submit("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("This name is already used in the folder: “a.stl”. Nothing was changed.");
    });

    it("lists what didn't go back and still offers it", async () => {
      await moveAway();
      actions.moveAssets.mockResolvedValue(result([], { notMoved: ["path:Other/a.stl"], error: { message: "Disk is full" } }) as never);
      await submit("Undo");
      const dialog = screen.getByRole("dialog", { name: "Undo didn't finish" });
      expect(dialog.textContent).toContain("0 of 1 item moved back");
      expect(dialog.textContent).toContain("Not moved back, still where they were");
      await submit("Close");
      expect(undoButton()).toBeTruthy();
    });

    it("is forgotten with another library", async () => {
      const view = await moveAway();
      setLibraryResult({ assets: tree, library: secondLibrary, state: { ...libraryState, activeLibraryId: secondLibrary.id } });
      view.rerender(<App />);
      expect(undoButton()).toBeNull();
    });
  });

  describe("several items at once", () => {
    const files = [row(".", { kind: "folder", name: "Workshop" }), row("a_v1.stl"), row("b_v1.stl"), row("c.stl")];
    const pairs = [["a_v1.stl", "a.stl"], ["b_v1.stl", "b.stl"]] as const;
    const dialog = () => screen.getByRole("dialog", { name: "Rename 3 items" });
    const selectAll = () => ["c.stl", "b_v1.stl", "a_v1.stl"].forEach((name, index) => fireEvent.click(rowNamed(name), { metaKey: index > 0 }));
    const type = (name: string, value: string) => fireEvent.change(within(dialog()).getByRole("textbox", { name }), { target: { value } });
    const listed = () => within(within(dialog()).getByRole("region", { name: "Current and new names" })).getAllByRole("listitem").map((item) => [...item.children].map((part) => part.textContent));
    const sent = (call = 0) => actions.renameAssets.mock.calls[call]![0].map(({ asset, newName }) => [asset.name, newName]);
    function start() {
      setLibraryResult({ assets: files });
      const view = render(<App />);
      selectAll();
      return view;
    }

    it("shows every name, renames in the order of the list, keeps the selection and goes back with one Undo", async () => {
      const view = start();
      fireEvent.click(within(document.querySelector<HTMLElement>(".bulk-action-bar")!).getByRole("button", { name: "Rename…" }));
      expect(within(dialog()).getByRole<HTMLButtonElement>("button", { name: "Rename" }).disabled).toBe(true);
      type("Find", "_V1");
      expect(listed()).toEqual([["a_v1.stl", "a.stl"], ["b_v1.stl", "b.stl"], ["c.stl", "stays the same"]]);
      expect(within(dialog()).getByText("2 of 3 names change.")).toBeTruthy();
      actions.renameAssets.mockImplementation(async (_renames, onMoved) => {
        setLibraryResult({ assets: pairs.reduce((rows, [from, to]) => at(rows, from, to), files) });
        onMoved(pairs.map(([from, to]) => moved(from, to)));
        view.rerender(<App />);
        return result(pairs.map(([from, to]) => moved(from, to)));
      });
      await submit("Rename 2 items");
      expect(sent()).toEqual([["a_v1.stl", "a"], ["b_v1.stl", "b"]]);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(assetRows().map((item) => item.getAttribute("aria-selected"))).toEqual(["true", "true", "true"]);
      expect(screen.getByText("Renamed 2 items")).toBeTruthy();
      actions.renameAssets.mockResolvedValue(result(pairs.map(([from, to]) => moved(to, from))));
      await submit("Undo");
      expect(sent(1)).toEqual([["a.stl", "a_v1"], ["b.stl", "b_v1"]]);
      expect(screen.getByText("Renamed 2 items back")).toBeTruthy();
    });

    it("opens with F2 and from the row menu, and numbers the items", async () => {
      start();
      fireEvent.keyDown(rowNamed("b_v1.stl"), { key: "F2" });
      fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
      fireEvent.click(menu("c.stl").getByRole("menuitem", { name: "Rename…" }));
      fireEvent.change(within(dialog()).getByRole("combobox", { name: "Change" }), { target: { value: "number" } });
      type("New name", "Model");
      expect(listed().map(([, next]) => next)).toEqual(["Model 1.stl", "Model 2.stl", "Model 3.stl"]);
      type("Start at", "x");
      expect(within(dialog()).getByText("Start at a whole number.")).toBeTruthy();
      expect(within(dialog()).getByRole<HTMLButtonElement>("button", { name: "Rename 3 items" }).disabled).toBe(true);
      type("Start at", "9");
      fireEvent.change(within(dialog()).getByRole("combobox", { name: "Format" }), { target: { value: "current" } });
      actions.renameAssets.mockResolvedValue({ status: "refused", error: { message: "Asset changed", path: null, details: "“c.stl”" } });
      await submit("Rename 3 items");
      expect(sent()).toEqual([["a_v1.stl", "09 a_v1"], ["b_v1.stl", "10 b_v1"], ["c.stl", "11 c"]]);
      expect(within(dialog()).getByRole("alert").textContent).toBe("Asset changed “c.stl”");
    });

    it("stays off while a name is a problem, and lists what a run that stopped left", async () => {
      start();
      fireEvent.keyDown(rowNamed("c.stl"), { key: "F2" });
      type("Find", "b_v1");
      type("Replace with", "C");
      expect(listed()[0]).toEqual(["b_v1.stl", "C.stl", "Another item in this folder already has this name."]);
      expect(within(dialog()).getByRole<HTMLButtonElement>("button", { name: "Rename 1 item" }).disabled).toBe(true);
      type("Find", "_v1");
      type("Replace with", "");
      actions.renameAssets.mockResolvedValue(result([moved("a_v1.stl", "a.stl")], { notMoved: ["path:b_v1.stl"], error: { message: "The item is open in another program", path: null, details: null } }));
      await submit("Rename 2 items");
      expect(dialog().textContent).toContain("1 of 2 items renamed");
      expect(dialog().textContent).toContain("The item is open in another program");
    });
  });

  describe("find copies of a file", () => {
    const file = (name: string, extra: Partial<Asset> = {}): Asset => ({ ...assets[0], id: `path:${name}`, name, relativePath: name, kind: "file", sizeBytes: 100, status: "ready", metadataState: "valid", metadataRevision: "rev", ...extra });
    const rows = [file("a.stl"), file("b.stl"), file("empty.stl", { sizeBytes: 0 }), file("blocked.stl", { metadataState: "blocked" }), file("gone.stl", { status: "missing" }), file("Box", { kind: "folder", extension: null, sizeBytes: null })];
    const menu = (id: string) => {
      fireEvent.contextMenu(assetRows().find((row) => row.getAttribute("data-asset-id") === `path:${id}`)!, { clientX: 5, clientY: 5 });
      return screen.queryByRole<HTMLButtonElement>("menuitem", { name: "Find copies…" });
    };

    it("is there for one file that can be compared", () => {
      setLibraryResult({ assets: rows });
      render(<App />);
      expect(menu("a.stl")!.disabled).toBe(false);
      expect([menu("empty.stl")!.disabled, menu("empty.stl")!.title]).toEqual([true, "An empty file has no copies"]);
      expect(menu("blocked.stl")!.disabled).toBe(true);
      expect(menu("gone.stl")).toBeNull();
      expect(menu("Box")).toBeNull();
      const line = (id: string) => assetRows().find((row) => row.getAttribute("data-asset-id") === `path:${id}`)!;
      fireEvent.click(line("a.stl"));
      fireEvent.click(line("b.stl"), { metaKey: true });
      expect(menu("a.stl")).toBeNull();
    });

    it("opens the dialog for that file and closes the menu", async () => {
      setLibraryResult({ assets: rows });
      actions.findDuplicates.mockResolvedValue({ status: "found", result: { groups: [{ sizeBytes: 100, assetIds: ["path:b.stl", "path:a.stl"] }], groupsLeftOut: 0, onlineOnly: 0, changed: 0, unreadable: 0, chosenLeftOut: null } });
      render(<App />);
      const entry = menu("b.stl")!;
      await act(async () => { fireEvent.click(entry); });
      expect(screen.queryByRole("menu")).toBeNull();
      const dialog = screen.getByRole("dialog", { name: "Copies of b.stl" });
      expect(actions.findDuplicates).toHaveBeenCalledExactlyOnceWith("path:.", expect.any(Function), "path:b.stl");
      fireEvent.click(within(dialog).getByRole("button", { name: "Choose all others" }));
      fireEvent.click(within(dialog).getByRole("button", { name: /^Delete 1 item/ }));
      expect(within(screen.getByRole("dialog", { name: /^Delete|^Move/ })).getByText("a.stl")).toBeTruthy();
    });
  });

  it("deletes chosen empty folders through the usual question and closes the list", async () => {
    const rows = [row("old", { kind: "folder", extension: null }), row("kept", { kind: "folder", extension: null, tags: ["status:todo"] }), row("a.stl")];
    setLibraryResult({ assets: rows });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Find empty folders" }));
    const list = screen.getByRole("dialog", { name: "Empty folders" });
    expect(within(list).getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked)).toEqual([false, true]);
    fireEvent.click(within(list).getByRole("button", { name: "Delete 1 folder…" }));
    actions.deleteAssets.mockResolvedValueOnce(true);
    await submit("Review delete");
    await submit("Delete item");
    expect(actions.deleteAssets.mock.calls[0]![0]).toEqual([rows[0]]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  describe("find duplicates", () => {
    const before = [row("a.stl", { sizeBytes: 100 }), row("b.stl", { sizeBytes: 100 }), row("c.stl", { sizeBytes: 100 }), row("d.stl", { sizeBytes: 9 })];
    const finder = () => screen.queryByRole("dialog", { name: "Find duplicates" });
    const press = (name: string | RegExp) => fireEvent.click(within(finder()!).getByRole("button", { name }));

    async function search(rows: Asset[] = before) {
      actions.findDuplicates.mockResolvedValue({ status: "found", result: { groups: [{ sizeBytes: 100, assetIds: ["path:a.stl", "path:b.stl", "path:c.stl"] }], groupsLeftOut: 0, onlineOnly: 0, changed: 0, unreadable: 0 } });
      setLibraryResult({ assets: rows });
      const view = render(<App />);
      fireEvent.click(screen.getByRole("button", { name: "Find duplicates" }));
      await act(async () => { press("Start"); });
      return view;
    }

    it("hands exactly the chosen copies and one that stays to Delete, then closes both and offers Undo", async () => {
      const view = await search();
      expect(actions.findDuplicates).toHaveBeenCalledExactlyOnceWith("path:.", expect.any(Function));
      press("Choose all but one in every group");
      press(/^Delete 2 items/);
      expect(actions.deleteAssets).not.toHaveBeenCalled();
      actions.deleteAssets.mockImplementation(async (targets, onDeleted) => {
        onDeleted?.(targets, "undo-1");
        setLibraryResult({ assets: [before[0]!, before[3]!] });
        view.rerender(<App />);
        return true;
      });
      await submit("Review delete");
      await submit("Delete 2 items");
      expect(actions.deleteAssets).toHaveBeenCalledExactlyOnceWith([before[1], before[2]], expect.any(Function), { keep: ["path:a.stl"], changes: [], onAdded: expect.any(Function) });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.querySelector(".move-notice")!.textContent).toBe("Moved 2 items to Trash / Recycle Bin");
      expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    });

    describe("keeping their tags", () => {
      const tagged = [row("a.stl", { sizeBytes: 100, tags: ["one"] }), row("b.stl", { sizeBytes: 100, tags: ["project:lamp"] }), row("c.stl", { sizeBytes: 100, tags: ["one"] })];
      const [stays] = tagged as [Asset];
      const after = { ...stays, tags: ["one", "project:lamp"], metadataRevision: "rev-added" };
      const line = () => document.querySelector(".move-notice")?.textContent;
      const show = (view: { rerender: (ui: React.ReactElement) => void }, rows: Asset[]) => { setLibraryResult({ assets: rows }); view.rerender(<App />); };

      /** Chooses b.stl and c.stl and goes to the last step of Delete. */
      async function review() {
        const view = await search(tagged);
        press("Choose all but one in every group");
        press(/^Delete 2 items/);
        await submit("Review delete");
        return view;
      }
      /** The hook adds the tag and moves the files. */
      const deletes = (view: Awaited<ReturnType<typeof review>>) => actions.deleteAssets.mockImplementation(async (targets, onDeleted, staying) => {
        if (staying!.changes.length > 0) staying!.onAdded([stays], [after]);
        onDeleted?.(targets, "undo-1");
        show(view, [after]);
        return true;
      });
      const everything = { restored: ["path:b.stl", "path:c.stl"], notRestored: [], withoutTags: [], error: null };

      it("adds what would be lost, says so, and hands it to the one Undo", async () => {
        const view = await review();
        expect(screen.getByText("project:lamp is added to a.stl, which stays.")).toBeTruthy();
        deletes(view);
        await submit("Delete 2 items");
        expect(actions.deleteAssets.mock.calls[0]![2]!.changes).toEqual([{ asset: stays, addTags: ["project:lamp"], removeTags: [] }]);
        expect(line()).toContain("Moved 2 items to Trash / Recycle Bin and added project:lamp to a.stl");
        actions.undoDelete.mockImplementation(async (_id, _added, rows) => { expect(rows!()).toEqual([after]); show(view, tagged); return { status: "done", result: everything, tags: { left: null, leftOut: [] } }; });
        await submit("Undo");
        expect(actions.undoDelete.mock.calls[0]![1]!.items).toMatchObject([{ id: "path:a.stl", added: ["project:lamp"] }]);
        expect(line()).toBe("Brought back 2 items and removed project:lamp from a.stl");
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      it("adds nothing when the box is off", async () => {
        await search(tagged);
        press("Choose all but one in every group");
        fireEvent.click(screen.getByRole("checkbox", { name: "Add to a.stl: project:lamp" }));
        press(/^Delete 2 items/);
        expect(screen.queryByText(/which stays/)).toBeNull();
        actions.deleteAssets.mockResolvedValue("nothing-moved");
        await submit("Review delete");
        await submit("Delete 2 items");
        expect(actions.deleteAssets.mock.calls[0]![2]!.changes).toEqual([]);
      });

      it("offers to remove the tags when nothing was moved, and doesn't add them again in the next try", async () => {
        const view = await review();
        actions.deleteAssets.mockImplementationOnce(async (_targets, _onDeleted, staying) => { staying!.onAdded([stays], [after]); show(view, [after, ...tagged.slice(1)]); return "nothing-moved"; });
        await submit("Delete 2 items");
        expect(line()).toContain("Added project:lamp to a.stl");
        deletes(view);
        await submit("Delete 2 items");
        expect(actions.deleteAssets.mock.calls[1]![2]!.changes).toEqual([]);
        // The Undo still covers the first try.
        expect(line()).toContain("and added project:lamp to a.stl");
      });

      it("offers the rest when the files are back and the tags are not off yet", async () => {
        const view = await review();
        deletes(view);
        await submit("Delete 2 items");
        actions.undoDelete.mockImplementation(async (_id, added) => { show(view, [after, ...tagged.slice(1)]); return { status: "done", result: everything, tags: { left: added!, leftOut: [{ id: "path:a.stl", relativePath: "a.stl", reason: "Disk is full" }] } }; });
        await submit("Undo");
        const failure = screen.getByRole("dialog", { name: "Undo didn't finish" });
        expect(failure.textContent).toContain("Added tags not removed");
        expect(failure.textContent).toContain("Disk is full");
        fireEvent.click(within(failure).getByRole("button", { name: "Close" }));
        expect(line()).toContain("Brought back 2 items. Still added: project:lamp to a.stl");
        actions.changeTags.mockResolvedValue({ status: "done", refreshed: false, result: { assets: [stays], error: null } });
        await submit("Undo");
        expect(actions.changeTags).toHaveBeenCalledExactlyOnceWith([{ asset: after, addTags: [], removeTags: ["project:lamp"] }]);
        expect(line()).toBe("Removed project:lamp from a.stl");
      });

      it("says that the tags stay when a file came back without its own", async () => {
        const view = await review();
        deletes(view);
        await submit("Delete 2 items");
        actions.undoDelete.mockImplementation(async () => { show(view, [after, ...tagged.slice(1)]); return { status: "done", result: { ...everything, withoutTags: ["path:b.stl"] } }; });
        await submit("Undo");
        expect(screen.getByRole("dialog", { name: "Undo didn't finish" }).textContent).toContain("The tags stay, because not every item got its own back.");
        expect(line()).toBe("Brought back 2 items");
      });
    });

    it("comes back with the same choice after Cancel, and after a Delete that moved nothing", async () => {
      await search();
      fireEvent.click(screen.getByRole("checkbox", { name: "Delete b.stl" }));
      press(/^Delete 1 item/);
      const confirmation = screen.getByRole("dialog", { name: "Delete b.stl" });
      expect(finder()!.closest("[inert]")).toBeTruthy();
      actions.deleteAssets.mockResolvedValue("nothing-moved");
      await submit("Review delete");
      await submit("Delete item");
      expect(confirmation.textContent).toContain("Nothing was moved");
      fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
      expect(finder()!.closest("[inert]")).toBeNull();
      expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Delete b.stl" }).checked).toBe(true);
    });

    it("closes both when the list was read again, because the result is out of date", async () => {
      await search();
      fireEvent.click(screen.getByRole("checkbox", { name: "Delete b.stl" }));
      press(/^Delete 1 item/);
      actions.deleteAssets.mockResolvedValue({ status: "stale-refreshed" });
      await submit("Review delete");
      await submit("Delete item");
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("shows a copy in the list", async () => {
      await search();
      press("Show c.stl in its folder");
      expect(finder()).toBeNull();
      expect(rowNamed("c.stl").getAttribute("aria-selected")).toBe("true");
    });
  });

  describe("undo of Delete", () => {
    const before = [row("a.stl"), row("b.stl"), row("c.stl")];
    const undoButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Undo" });
    const line = () => document.querySelector(".move-notice")!.textContent;
    const show = (view: { rerender: (ui: React.ReactElement) => void }, rows: Asset[], over = {}) => { setLibraryResult({ assets: rows, ...over }); view.rerender(<App />); };
    const done = (over: Partial<import("./types").UndoDeleteResult> = {}) => ({ status: "done" as const, result: { restored: ["path:a.stl", "path:b.stl"], notRestored: [], withoutTags: [], error: null, ...over } });

    /** Deletes a.stl and b.stl through the dialog; the hook hands over what moved, as after native's answer. */
    async function deleteTwo(undoId: string | null = "undo-1", moved = before.slice(0, 2), answer = true) {
      setLibraryResult({ assets: before });
      const view = render(<App />);
      fireEvent.click(rowNamed("a.stl"));
      fireEvent.click(rowNamed("b.stl"), { metaKey: true });
      actions.deleteAssets.mockImplementation(async (_targets, onDeleted) => {
        if (moved.length > 0) onDeleted?.(moved, undoId);
        show(view, before.filter((item) => !moved.includes(item)));
        return answer;
      });
      fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
      await submit("Review delete");
      await submit("Delete 2 items");
      return view;
    }

    it("brings the items back with Cmd+Z, once, and selects them", async () => {
      const view = await deleteTwo();
      expect(line()).toBe("Moved 2 items to Trash / Recycle Bin");
      actions.undoDelete.mockImplementation(async () => { show(view, before); return done(); });
      const pressZ = () => act(async () => { fireEvent.keyDown(document.body, { key: "z", metaKey: true }); });
      await pressZ();
      await pressZ();
      expect(actions.undoDelete.mock.calls).toEqual([["undo-1"]]);
      expect(line()).toBe("Brought back 2 items");
      expect(undoButton()).toBeNull();
      expect(["a.stl", "b.stl", "c.stl"].map((name) => rowNamed(name).getAttribute("aria-selected"))).toEqual(["true", "true", "false"]);
    });

    it("only says what was deleted when native can't bring it back", async () => {
      await deleteTwo(null);
      expect(line()).toBe("Moved 2 items to Trash / Recycle Bin");
      expect(undoButton()).toBeNull();
    });

    it("covers what a stopped Delete moved", async () => {
      await deleteTwo("undo-1", before.slice(0, 1), false);
      expect(line()).toBe("Moved a.stl to Trash / Recycle Bin");
      expect(undoButton()).toBeTruthy();
    });

    it("says why it can't, and keeps the offer", async () => {
      await deleteTwo();
      actions.undoDelete.mockResolvedValue({ status: "refused", error: { message: "“a.stl” is no longer in Trash / Recycle Bin", path: null, details: null } });
      await submit("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("“a.stl” is no longer in Trash / Recycle Bin. Nothing was changed.");
      await submit("Close");
      expect(undoButton()).toBeTruthy();
    });

    it("says what a partial undo left, and offers only the rest", async () => {
      const view = await deleteTwo();
      actions.undoDelete.mockImplementationOnce(async () => {
        show(view, [before[0]!, before[2]!]);
        return done({ restored: ["path:a.stl"], notRestored: ["path:b.stl"], error: { message: "This name is already used in the folder", path: "b.stl", details: null } });
      });
      await submit("Undo");
      const dialog = screen.getByRole("dialog", { name: "Undo didn't finish" });
      expect(dialog.textContent).toContain("1 of 2 items brought back.");
      expect(dialog.textContent).toContain("already used in the folder");
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["b.stl"]);
      await submit("Close");
      actions.undoDelete.mockImplementationOnce(async () => { show(view, before); return done({ restored: ["path:b.stl"] }); });
      await submit("Undo");
      expect(line()).toBe("Brought back b.stl");
    });

    it("names items that came back without their tags and has nothing left to undo", async () => {
      const view = await deleteTwo();
      actions.undoDelete.mockImplementation(async () => { show(view, before); return done({ withoutTags: ["path:b.stl"] }); });
      await submit("Undo");
      const dialog = screen.getByRole("dialog", { name: "Undo didn't finish" });
      expect(dialog.textContent).toContain("2 of 2 items brought back.");
      expect(dialog.textContent).toContain("Back without their tags and notes");
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["b.stl"]);
      await submit("Close");
      expect(undoButton()).toBeNull();
    });

    it("is off while busy", async () => {
      const view = await deleteTwo();
      show(view, before.slice(2), { actionBusy: true });
      expect(undoButton()!.disabled).toBe(true);
      await act(async () => { fireEvent.keyDown(document.body, { key: "z", metaKey: true }); });
      expect(actions.undoDelete).not.toHaveBeenCalled();
    });
  });

  describe("undo of tag edits", () => {
    const tagged = (path: string, tags: string[], over: Partial<Asset> = {}) => row(path, { tags, status: tags.length ? "ready" : "untagged", metadataId: `id-${path}`, metadataState: "valid", ...over });
    const undoButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Undo" });
    const pressZ = (target: Element = document.body) => act(async () => { fireEvent.keyDown(target, { key: "z", metaKey: true }); });
    const show = (view: { rerender: (ui: React.ReactElement) => void }, rows: Asset[], over = {}) => { setLibraryResult({ assets: rows, ...over }); view.rerender(<App />); };
    const done = (rows: Asset[], error: import("./types").AppError | null = null) => ({ status: "done" as const, result: { assets: rows, error }, refreshed: false });
    const failure = { message: "Bulk tag edit partially applied", path: "/x/.asset-tags.json", details: "Disk is full" };

    /** Types a tag into the row of a.stl; the hook answers with the saved row, as native does. */
    async function addTag(tag = "flexi") {
      const before = [tagged("a.stl", ["old"]), tagged("b.stl", [])];
      setLibraryResult({ assets: before });
      const view = render(<App />);
      const after = tagged("a.stl", ["old", tag]);
      actions.editTags.mockImplementation(async (asset, _add, _remove, onChanged) => { show(view, [after, before[1]!]); onChanged?.([asset], [after]); return true; });
      const box = within(rowNamed("a.stl")).getByRole("combobox", { name: "Add tag" });
      fireEvent.change(box, { target: { value: tag } });
      await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
      return { view, before, after };
    }

    /** Adds flexi to a.stl and b.stl through the bulk dialog; b.stl had it before. c.stl stands for an item the edit didn't reach. */
    async function bulkAdd(names = ["a.stl", "b.stl", "c.stl"], answer: { rows: Asset[]; ok: boolean } = { rows: [tagged("a.stl", ["flexi"]), tagged("b.stl", ["flexi"]), tagged("c.stl", ["flexi"])], ok: true }) {
      setLibraryResult({ assets: [tagged("a.stl", []), tagged("b.stl", ["flexi"]), tagged("c.stl", [])] });
      const view = render(<App />);
      names.forEach((name, index) => fireEvent.click(rowNamed(name), { metaKey: index > 0 }));
      actions.bulkEditTags.mockImplementation(async (targets, _add, _remove, onChanged) => {
        show(view, [tagged("a.stl", []), tagged("b.stl", ["flexi"]), tagged("c.stl", [])].map((old) => answer.rows.find((item) => item.id === old.id) ?? old));
        onChanged?.(targets, answer.rows);
        return answer.ok;
      });
      fireEvent.click(screen.getByRole("button", { name: /^Edit tags/ }));
      const dialog = within(screen.getByRole("dialog"));
      const box = dialog.getAllByRole("combobox")[0]!;
      fireEvent.change(box, { target: { value: "flexi" } });
      fireEvent.keyDown(box, { key: "Enter" });
      await act(async () => { fireEvent.click(dialog.getByRole("button", { name: "Confirm changes" })); });
      return view;
    }

    it("takes one added tag back with Cmd+Z and keeps the selection", async () => {
      const { after } = await addTag();
      expect(screen.getByText("Added flexi to a.stl")).toBeTruthy();
      fireEvent.click(rowNamed("b.stl"));
      actions.changeTags.mockResolvedValue(done([tagged("a.stl", ["old"])]));
      await pressZ();
      expect(actions.changeTags).toHaveBeenCalledWith([{ asset: after, addTags: [], removeTags: ["flexi"] }]);
      expect(screen.getByText("Undone: added flexi to a.stl")).toBeTruthy();
      expect(undoButton()).toBeNull();
      expect(rowNamed("b.stl").getAttribute("aria-selected")).toBe("true");
      await pressZ();
      expect(actions.changeTags).toHaveBeenCalledOnce();
    });

    it("adds and takes off tags of a whole selection in the details panel", async () => {
      const before = [tagged("a.stl", ["pla", "old"]), tagged("b.stl", ["pla"]), tagged("c.stl", [])];
      setLibraryResult({ assets: before });
      const view = render(<App />);
      fireEvent.click(rowNamed("a.stl"));
      expect(screen.queryByRole("region", { name: "Tags of the selection" })).toBeNull();
      fireEvent.click(rowNamed("b.stl"), { metaKey: true });
      const panel = within(screen.getByRole("region", { name: "Tags of the selection" }));
      actions.bulkEditTags.mockImplementationOnce(async (targets, _add, _remove, onChanged) => { const after = [tagged("a.stl", ["old"]), tagged("b.stl", [])]; show(view, [...after, before[2]!]); onChanged?.(targets, after); return true; });
      await act(async () => { fireEvent.click(panel.getByRole("button", { name: "Remove pla from all" })); });
      expect(actions.bulkEditTags.mock.lastCall!.slice(0, 3)).toEqual([before.slice(0, 2), [], ["pla"]]);
      expect(screen.getByText("Removed pla from 2 items")).toBeTruthy();
      // The typed text outlives new rows, and one item alone goes the way of one item.
      fireEvent.change(panel.getByRole("combobox"), { target: { value: "ol" } });
      show(view, [tagged("a.stl", ["old"]), tagged("b.stl", []), before[2]!]);
      expect(panel.getByRole<HTMLInputElement>("combobox").value).toBe("ol");
      actions.editTags.mockResolvedValueOnce(true);
      await act(async () => { fireEvent.click(panel.getByRole("button", { name: "Add old to all" })); });
      expect(actions.editTags.mock.lastCall!.slice(0, 2)).toEqual([expect.objectContaining({ name: "b.stl" }), ["old"]]);
    });

    it("takes several edits back one after the other, and names each before it does", async () => {
      const { view, after } = await addTag();
      const both = tagged("a.stl", ["old", "flexi", "pla"]);
      const other = tagged("b.stl", []);
      actions.editTags.mockImplementationOnce(async (asset, _add, _remove, onChanged) => { show(view, [both, other]); onChanged?.([asset], [both]); return true; });
      const box = within(rowNamed("a.stl")).getByRole("combobox", { name: "Add tag" });
      fireEvent.change(box, { target: { value: "pla" } });
      await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
      expect(screen.getByText("Added pla to a.stl")).toBeTruthy();
      actions.changeTags.mockImplementationOnce(async () => { show(view, [after, other]); return done([after]); });
      await pressZ();
      expect(screen.getByText("Undone: added pla to a.stl")).toBeTruthy();
      expect(screen.getByText("Before that: Added flexi to a.stl")).toBeTruthy();
      expect(undoButton()!.title).toContain("Added flexi to a.stl");
      actions.changeTags.mockImplementationOnce(async () => { const first = tagged("a.stl", ["old"]); show(view, [first, other]); return done([first]); });
      await submit("Undo");
      expect(actions.changeTags).toHaveBeenLastCalledWith([{ asset: after, addTags: [], removeTags: ["flexi"] }]);
      expect(screen.getByText("Undone: added flexi to a.stl")).toBeTruthy();
      expect(screen.queryByText(/^Before that/)).toBeNull();
      expect(undoButton()).toBeNull();
    });

    it("leaves a tag that an item had before a bulk edit", async () => {
      await bulkAdd();
      expect(screen.getByText("Added flexi to 2 items")).toBeTruthy();
      actions.changeTags.mockResolvedValue(done([tagged("a.stl", []), tagged("c.stl", [])]));
      await submit("Undo");
      expect(actions.changeTags.mock.calls[0]![0].map(({ asset, removeTags }) => [asset.name, removeTags])).toEqual([["a.stl", ["flexi"]], ["c.stl", ["flexi"]]]);
    });

    it("covers what a bulk edit did before it stopped", async () => {
      await bulkAdd(undefined, { rows: [tagged("a.stl", ["flexi"])], ok: false });
      expect(document.querySelector(".move-notice")!.textContent).toBe("Added flexi to a.stl");
    });

    it("keeps tags that came from elsewhere, and writes nothing when the tag is already gone", async () => {
      const { view, before } = await addTag();
      show(view, [tagged("a.stl", ["old", "flexi", "synced"]), before[1]!]);
      actions.changeTags.mockResolvedValue({ status: "stale-refreshed" });
      await submit("Undo");
      expect(actions.changeTags.mock.calls[0]![0][0]).toMatchObject({ addTags: [], removeTags: ["flexi"] });
      expect(undoButton()).toBeTruthy();
      show(view, [tagged("a.stl", ["old"]), before[1]!]);
      await submit("Undo");
      expect(actions.changeTags).toHaveBeenCalledOnce();
      expect(screen.getByText("Undone: added flexi to a.stl")).toBeTruthy();
    });

    it("says why it can't, and keeps the offer", async () => {
      const { view, before, after } = await addTag();
      show(view, [before[1]!]);
      await submit("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("“a.stl” is no longer where it was. Nothing was changed.");
      expect(actions.changeTags).not.toHaveBeenCalled();
      await submit("Close");
      show(view, [after, before[1]!]);
      actions.changeTags.mockResolvedValue({ status: "refused", error: { message: "Library folder unavailable", path: null, details: null } });
      await submit("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("Library folder unavailable. Nothing was changed.");
      await submit("Close");
      expect(undoButton()).toBeTruthy();
    });

    it("says what a partial undo left, and offers only the rest", async () => {
      const view = await bulkAdd();
      actions.changeTags.mockImplementation(async () => {
        show(view, [tagged("a.stl", []), tagged("b.stl", ["flexi"]), tagged("c.stl", ["flexi"])]);
        return done([tagged("a.stl", [])], failure);
      });
      await submit("Undo");
      const dialog = screen.getByRole("dialog", { name: "Undo didn't finish" });
      expect(dialog.textContent).toContain("1 of 2 items changed back.");
      expect(dialog.textContent).toContain("Disk is full");
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["c.stl"]);
      await submit("Close");
      actions.changeTags.mockClear();
      actions.changeTags.mockResolvedValue(done([tagged("c.stl", [])]));
      await submit("Undo");
      expect(actions.changeTags.mock.calls[0]![0].map(({ asset }) => asset.name)).toEqual(["c.stl"]);
    });

    it("is off while busy, but not for a typed tag", async () => {
      const { view, before, after } = await addTag();
      fireEvent.change(within(rowNamed("a.stl")).getByRole("combobox", { name: "Add tag" }), { target: { value: "draft" } });
      expect(undoButton()!.disabled).toBe(false);
      show(view, [after, before[1]!], { actionBusy: true });
      expect(undoButton()!.disabled).toBe(true);
      await pressZ();
      expect(actions.changeTags).not.toHaveBeenCalled();
    });

    it("gives way to a later rename, and a rename to a later tag edit", async () => {
      const { view, after, before } = await addTag();
      const renamed = tagged("c.stl", []);
      actions.renameAssets.mockImplementation(async (_renames, onMoved) => { show(view, [after, renamed]); onMoved([moved("b.stl", "c.stl")]); return result([moved("b.stl", "c.stl")]); });
      fireEvent.click(menu("b.stl").getByRole("menuitem", { name: "Rename…" }));
      fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), { target: { value: "c" } });
      await submit("Rename");
      expect(document.querySelector(".move-notice")!.textContent).toBe("Renamed b.stl to c.stl");
      actions.editTags.mockImplementation(async (asset, _add, _remove, onChanged) => { show(view, [before[0]!, renamed]); onChanged?.([asset], [before[0]!]); return true; });
      await act(async () => { fireEvent.click(within(rowNamed("a.stl")).getByRole("button", { name: "Remove tag flexi" })); });
      expect(document.querySelector(".move-notice")!.textContent).toBe("Removed flexi from a.stl");
    });

    it("stays when an edit changed nothing", async () => {
      const { after } = await addTag();
      actions.editTags.mockImplementation(async (asset, _add, _remove, onChanged) => { onChanged?.([asset], [after]); return true; });
      await act(async () => { fireEvent.click(within(rowNamed("a.stl")).getByRole("button", { name: "Remove tag old" })); });
      expect(screen.getByText("Added flexi to a.stl")).toBeTruthy();
    });
  });

  describe("undo of notes edits", () => {
    const noted = (notes?: string, over: Partial<Asset> = {}) => row("a.stl", { tags: [], metadataId: "id-a", metadataState: "valid", metadataRevision: "r1", ...(notes === undefined ? {} : { notes }), ...over });
    const other = row("b.stl", { tags: [], metadataId: "id-b", metadataState: "valid" });
    const undoButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Undo" });
    const line = () => document.querySelector(".move-notice")!.textContent;
    const pressZ = (target: Element = document.body) => act(async () => { fireEvent.keyDown(target, { key: "z", metaKey: true }); });
    const show = (view: { rerender: (ui: React.ReactElement) => void }, first: Asset | null, over = {}) => { setLibraryResult({ assets: first ? [first, other] : [other], ...over }); view.rerender(<App />); };

    /** Saves `after` as the notes of a.stl in the details panel; the hook answers with the saved row, as native does. */
    async function saveNotes(before: string | undefined, after: string) {
      setLibraryResult({ assets: [noted(before), other] });
      const view = render(<App />);
      const saved = noted(after || undefined, { metadataRevision: "r2" });
      actions.editNotes.mockImplementation(async (asset, _notes, _base, onSaved) => { show(view, saved); onSaved?.(asset, saved); return true; });
      fireEvent.click(rowNamed("a.stl"));
      await submit(before ? "Edit notes" : "Add notes");
      fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: after } });
      await submit("Save notes");
      return { view, saved };
    }

    it("gives a cleared note back exactly with Cmd+Z", async () => {
      const { saved } = await saveNotes("Dòng một\r\ntwo ", "");
      expect(line()).toBe("Removed the notes of a.stl");
      actions.restoreNotes.mockResolvedValue({ status: "done" });
      await pressZ();
      expect(actions.restoreNotes).toHaveBeenCalledExactlyOnceWith(saved, "Dòng một\r\ntwo ");
      expect(line()).toBe("Undone: removed the notes of a.stl");
      expect(undoButton()).toBeNull();
      expect(rowNamed("a.stl").getAttribute("aria-selected")).toBe("true");
      await pressZ();
      expect(actions.restoreNotes).toHaveBeenCalledOnce();
    });

    it("refuses when the notes changed since, and keeps the offer", async () => {
      const { view } = await saveNotes("old", "new");
      show(view, noted("elsewhere"));
      await submit("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("The notes of “a.stl” have changed since. Nothing was changed.");
      expect(actions.restoreNotes).not.toHaveBeenCalled();
      await submit("Close");
      expect(undoButton()).toBeTruthy();
    });

    it("says why native refused, and works with the fresh row afterwards", async () => {
      const { view } = await saveNotes("old", "new");
      const synced = noted("new", { tags: ["synced"], metadataRevision: "r3" });
      actions.restoreNotes.mockImplementationOnce(async () => { show(view, synced); return { status: "refused", error: { message: "This item changed outside the app. The list is updated; try again.", path: null, details: null } }; });
      await submit("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("try again. Nothing was changed.");
      await submit("Close");
      actions.restoreNotes.mockResolvedValue({ status: "done" });
      await submit("Undo");
      expect(actions.restoreNotes).toHaveBeenLastCalledWith(synced, "old");
      expect(line()).toBe("Undone: changed the notes of a.stl");
    });

    it("writes nothing when the old notes are already back", async () => {
      const { view } = await saveNotes(undefined, "new");
      expect(line()).toBe("Added notes to a.stl");
      show(view, noted());
      await submit("Undo");
      expect(actions.restoreNotes).not.toHaveBeenCalled();
      expect(line()).toBe("Undone: added notes to a.stl");
    });

    it("is off while that item's notes are typed, and leaves Cmd+Z to the field", async () => {
      await saveNotes("old", "new");
      await submit("Edit notes");
      expect(undoButton()!.disabled).toBe(true);
      expect(undoButton()!.title).toBe("Save or cancel the typed notes first");
      await pressZ(screen.getByRole("textbox", { name: "Notes" }));
      await pressZ();
      expect(actions.restoreNotes).not.toHaveBeenCalled();
      await submit("Cancel notes");
      expect(undoButton()!.disabled).toBe(false);
      fireEvent.click(rowNamed("b.stl"));
      await submit("Add notes");
      expect(undoButton()!.disabled).toBe(false);
    });

    it("gives way to a later tag edit, and stays when a save changed nothing", async () => {
      const { view, saved } = await saveNotes("old", "new");
      actions.editNotes.mockImplementation(async (asset, _notes, _base, onSaved) => { onSaved?.(asset, saved); return true; });
      await submit("Edit notes");
      await submit("Save notes");
      expect(line()).toBe("Changed the notes of a.stl");
      const after = { ...saved, tags: ["flexi"], metadataRevision: "r3" };
      actions.editTags.mockImplementation(async (asset, _add, _remove, onChanged) => { show(view, after); onChanged?.([asset], [after]); return true; });
      const box = within(rowNamed("a.stl")).getByRole("combobox", { name: "Add tag" });
      fireEvent.change(box, { target: { value: "flexi" } });
      await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
      expect(line()).toBe("Added flexi to a.stl");
      actions.editNotes.mockImplementation(async (asset, _notes, _base, onSaved) => { onSaved?.(asset, { ...after, notes: "newer" }); return true; });
      await submit("Edit notes");
      await submit("Save notes");
      expect(line()).toBe("Changed the notes of a.stl");
    });

    it("keeps typed notes when a tag edit of the same item is undone", async () => {
      setLibraryResult({ assets: [noted("old"), other] });
      const view = render(<App />);
      const after = noted("old", { tags: ["flexi"], metadataRevision: "r2" });
      actions.editTags.mockImplementation(async (asset, _add, _remove, onChanged) => { show(view, after); onChanged?.([asset], [after]); return true; });
      fireEvent.click(rowNamed("a.stl"));
      await submit("Edit notes");
      fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "typed" } });
      const box = within(rowNamed("a.stl")).getByRole("combobox", { name: "Add tag" });
      fireEvent.change(box, { target: { value: "flexi" } });
      await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
      const back = noted("old", { metadataRevision: "r3" });
      actions.changeTags.mockImplementation(async () => { show(view, back); return { status: "done", result: { assets: [back], error: null }, refreshed: false }; });
      await submit("Undo");
      expect(line()).toBe("Undone: added flexi to a.stl");
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("typed");
    });
  });

  describe("notes for several items", () => {
    const withNotes = (name: string, notes?: string, over: Partial<Asset> = {}) => row(name, { metadataRevision: `r-${notes ?? ""}`, ...(notes === undefined ? {} : { notes, metadataId: `id-${name}`, metadataState: "valid" }), ...over });
    const start = [withNotes("a.stl", "old"), withNotes("b.stl"), withNotes("c.stl")];
    const dialog = () => screen.queryByRole("dialog", { name: /^Add notes to / });
    const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Text to add" });
    const save = () => within(dialog()!).getByRole<HTMLButtonElement>("button", { name: "Add notes" });
    const type = (value: string) => fireEvent.change(field(), { target: { value } });
    const line = () => document.querySelector(".move-notice")!.textContent;
    const sent = (call: number) => actions.changeNotes.mock.calls[call]![0].map(({ asset, notes }) => [asset.name, notes]);
    const noted = (names: string[]) => start.map((item) => names.includes(item.name) ? withNotes(item.name, item.notes ? `${item.notes}\nnew` : "new") : item);
    const reason = { message: "Bulk notes edit partially applied", path: "/lib/.asset-tags.json", details: "Disk is full" };

    function open(rows = start) {
      setLibraryResult({ assets: rows });
      const view = render(<App />);
      const show = (next: Asset[], over = {}) => { setLibraryResult({ assets: next, ...over }); view.rerender(<App />); };
      /** Saves the notes of the items named, as the hook does. */
      const saving = (names: string[], error: typeof reason | null = null) => actions.changeNotes.mockImplementationOnce(async (changes, onChanged) => {
        const after = noted(names);
        const saved = after.filter((item) => changes.some(({ asset }) => asset.id === item.id) && item.notes?.endsWith("new"));
        show(after);
        onChanged?.(changes.map(({ asset }) => asset), saved);
        return { status: "done", result: { assets: saved, error }, refreshed: false };
      });
      fireEvent.click(rowNamed(rows[0]!.name));
      for (const item of rows.slice(1)) fireEvent.click(rowNamed(item.name), { ctrlKey: true });
      return { show, saving };
    }
    const openFromMenu = (name = "a.stl") => fireEvent.click(menu(name).getByRole("menuitem", { name: "Add notes to 3 items…" }));

    it("adds the text below the old notes, says so, and one Undo takes it back", async () => {
      const { saving } = open();
      openFromMenu();
      expect(document.activeElement).toBe(field());
      expect(save().disabled).toBe(true);
      type("  new\n");
      expect(dialog()!.textContent).toContain("2 items get their first notes. 1 item keeps its notes and gets this text below them.");
      saving(["a.stl", "b.stl", "c.stl"]);
      await act(async () => { fireEvent.click(save()); });
      expect(sent(0)).toEqual([["a.stl", "old\nnew"], ["b.stl", "new"], ["c.stl", "new"]]);
      expect(dialog()).toBeNull();
      expect(line()).toBe("Added notes to 3 items");
      actions.changeNotes.mockResolvedValueOnce({ status: "done", result: { assets: start, error: null }, refreshed: false });
      await act(async () => { fireEvent.keyDown(document.body, { key: "z", metaKey: true }); });
      expect(sent(1)).toEqual([["a.stl", "old"], ["b.stl", ""], ["c.stl", ""]]);
      expect(line()).toBe("Undone: added notes to 3 items");
    });

    it("stays open after a stop halfway, sends only the rest, and still undoes everything", async () => {
      const { saving } = open();
      fireEvent.click(screen.getByRole("button", { name: "Add notes…" }));
      type("new");
      saving(["a.stl"], reason);
      await act(async () => { fireEvent.click(save()); });
      expect(within(dialog()!).getByRole("alert").textContent).toBe("Added notes to 1 of 3 items. Disk is full: /lib/.asset-tags.json. Choose Add notes again for the rest.");
      expect(field().value).toBe("new");
      expect(dialog()!.textContent).toContain("1 item already has this text and stays as it is.");
      saving(["a.stl", "b.stl", "c.stl"]);
      await act(async () => { fireEvent.click(save()); });
      expect(sent(1).map(([name]) => name)).toEqual(["b.stl", "c.stl"]);
      expect(line()).toBe("Added notes to 3 items");
      actions.changeNotes.mockResolvedValueOnce({ status: "done", result: { assets: start.slice(0, 1), error: reason }, refreshed: false });
      await submit("Undo");
      expect(sent(2)).toHaveLength(3);
      const failed = screen.getByRole("dialog", { name: "Undo didn't finish" });
      expect(failed.textContent).toContain("1 of 3 items changed back.");
      expect(failed.textContent).toContain("Notes not changed back");
      await submit("Close");
      actions.changeNotes.mockResolvedValueOnce({ status: "stale" });
      await submit("Undo");
      expect(sent(3).map(([name]) => name)).toEqual(["b.stl", "c.stl"]);
    });

    it("keeps the typed text when items changed outside, and works with the fresh rows", async () => {
      const { show } = open();
      openFromMenu();
      type("new");
      actions.changeNotes.mockImplementationOnce(async () => { show([start[0]!, withNotes("b.stl", "synced"), start[2]!]); return { status: "stale-refreshed" }; });
      await act(async () => { fireEvent.click(save()); });
      expect(within(dialog()!).getByRole("alert").textContent).toContain("Some items changed outside the app, so nothing was saved.");
      expect(dialog()!.textContent).toContain("2 items keep their notes");
      actions.changeNotes.mockResolvedValueOnce({ status: "refused", error: { message: "Library folder unavailable", path: null, details: null } });
      await act(async () => { fireEvent.click(save()); });
      expect(sent(1)[1]).toEqual(["b.stl", "synced\nnew"]);
      expect(within(dialog()!).getByRole("alert").textContent).toBe("Library folder unavailable.");
      expect(document.activeElement).toBe(field());
    });

    it("names items that can't be changed and saves nothing", () => {
      open([start[0]!, start[1]!, withNotes("c.stl", undefined, { metadataState: "blocked" })]);
      openFromMenu();
      type("new");
      expect(within(dialog()!).getByRole("region", { name: /can't be changed/ }).textContent).toBe("c.stl");
      expect(save().disabled).toBe(true);
      fireEvent.keyDown(field(), { key: "Escape" });
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(rowNamed("a.stl"));
    });

    it("never meets a typed note, because selecting several items closes the field", async () => {
      open([start[0]!, start[1]!]);
      fireEvent.click(rowNamed("a.stl"));
      await submit("Edit notes");
      fireEvent.click(rowNamed("b.stl"), { ctrlKey: true });
      expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add notes…" }).disabled).toBe(false);
    });

    it("is off while every item has the text, and isn't offered for one item", () => {
      const { show } = open();
      openFromMenu();
      show(start.map((item) => withNotes(item.name, "new")));
      type("new");
      expect(dialog()!.textContent).toContain("3 items already have this text");
      expect(save().disabled).toBe(true);
      fireEvent.click(within(dialog()!).getByRole("button", { name: "Cancel" }));
      fireEvent.click(rowNamed("b.stl"));
      expect(menu("b.stl").queryByRole("menuitem", { name: /^Add notes/ })).toBeNull();
    });

    it("holds refresh back while it is open, and closes when a scan starts", () => {
      const { show } = open();
      expect(lastBlockedPush()).toBe(false);
      openFromMenu();
      expect(lastBlockedPush()).toBe(true);
      expect(dialog()).not.toBeNull();
      show(start, { scanning: true });
      expect(dialog()).toBeNull();
    });
  });

  describe("tags from names", () => {
    const named = (name: string, tags: string[] = [], over: Partial<Asset> = {}) => row(name, { tags, metadataRevision: `r-${tags.join()}`, ...(tags.length > 0 ? { metadataId: `id-${name}`, metadataState: "valid", status: "ready" } : { status: "untagged" }), ...over });
    const known = named("known.stl", ["material:pla", "status:printed", "status:todo"]);
    const start = [named("Dragon_PLA.stl"), named("lamp pla.stl"), named("pla printed.stl", ["status:todo"]), known];
    const chosen = start.slice(0, 3);
    const dialog = () => screen.queryByRole("dialog", { name: /^Tags from the name/ });
    const inDialog = () => within(dialog()!);
    const box = (name: string) => inDialog().getByRole<HTMLInputElement>("checkbox", { name });
    const save = () => inDialog().getByRole<HTMLButtonElement>("button", { name: "Add tags" });
    const line = () => document.querySelector(".move-notice")?.textContent ?? null;
    const sent = (call: number) => actions.changeTags.mock.calls[call]![0].map(({ asset, addTags, removeTags }) => [asset.name, addTags, removeTags]);
    const reason = { message: "Bulk tag edit partially applied", path: "/lib/.asset-tags.json", details: "Disk is full" };

    beforeEach(() => { actions.changeTags.mockReset(); });

    function open(rows = start, pick = chosen) {
      let now = rows;
      setLibraryResult({ assets: rows });
      const view = render(<App />);
      const show = (next: Asset[], over = {}) => { now = next; setLibraryResult({ assets: next, ...over }); view.rerender(<App />); };
      /** Saves the first `count` changes, as the hook does. */
      const saving = (count = Infinity, error: typeof reason | null = null) => actions.changeTags.mockImplementationOnce(async (changes, onChanged) => {
        const saved = changes.slice(0, count).map(({ asset, addTags, removeTags }) => named(asset.name, [...asset.tags.filter((tag) => !removeTags.includes(tag)), ...addTags]));
        show(now.map((asset) => saved.find((after) => after.id === asset.id) ?? asset));
        onChanged?.(changes.map(({ asset }) => asset), saved);
        return { status: "done", result: { assets: saved, error }, refreshed: false };
      });
      fireEvent.click(rowNamed(pick[0]!.name));
      for (const item of pick.slice(1)) fireEvent.click(rowNamed(item.name), { ctrlKey: true });
      return { show, saving };
    }
    const openFromMenu = (name: string, item = "Tags from names…") => fireEvent.click(menu(name).getByRole("menuitem", { name: item }));

    it("adds what was found, leaves unclear ones unticked, and one Undo takes it back", async () => {
      const { saving } = open();
      openFromMenu("lamp pla.stl");
      expect(document.activeElement).toBe(box("Add material:pla"));
      expect(box("Add material:pla").checked).toBe(true);
      expect(box("Add status:printed").checked).toBe(false);
      expect(dialog()!.textContent).toContain("has status:todo");
      expect(dialog()!.textContent).toContain("3 items get tags.");
      saving();
      await act(async () => { fireEvent.click(save()); });
      expect(sent(0)).toEqual(chosen.map(({ name }) => [name, ["material:pla"], []]));
      expect(dialog()).toBeNull();
      expect(line()).toContain("Added material:pla to 3 items");
      saving();
      await submit("Undo");
      expect(sent(1)).toEqual(chosen.map(({ name }) => [name, [], ["material:pla"]]));
    });

    it("takes single items out, shows the half-filled box, and ticks all with the next click", async () => {
      const { saving } = open();
      fireEvent.click(screen.getByRole("button", { name: "Tags from names…" }));
      fireEvent.click(inDialog().getByRole("button", { name: "3 items for material:pla" }));
      expect([...dialog()!.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["PLA", "pla", "pla"]);
      fireEvent.click(box("Add material:pla to lamp pla.stl"));
      expect(box("Add material:pla").indeterminate).toBe(true);
      expect(inDialog().getByRole("button", { name: "2 of 3 items for material:pla" })).toBeTruthy();
      expect(dialog()!.textContent).toContain("2 items get tags. 1 item gets none.");
      fireEvent.click(box("Add material:pla"));
      expect(box("Add material:pla to lamp pla.stl").checked).toBe(true);
      fireEvent.click(box("Add material:pla"));
      expect(save().disabled).toBe(true);
      fireEvent.click(box("Add status:printed"));
      saving();
      await act(async () => { fireEvent.click(save()); });
      expect(sent(0)).toEqual([["pla printed.stl", ["status:printed"], []]]);
    });

    it("stays open after a stop halfway, keeps the choices, sends the rest, and undoes both", async () => {
      const { saving } = open();
      openFromMenu("lamp pla.stl");
      fireEvent.click(box("Add status:printed"));
      saving(1, reason);
      await act(async () => { fireEvent.click(save()); });
      expect(inDialog().getByRole("alert").textContent).toBe("Added tags to 1 of 3 items. Disk is full: /lib/.asset-tags.json. Choose Add tags again for the rest.");
      expect(document.activeElement).toBe(save());
      expect(box("Add status:printed").checked).toBe(true);
      saving();
      await act(async () => { fireEvent.click(save()); });
      expect(sent(1)).toHaveLength(2);
      expect(line()).toContain("to 3 items");
      saving();
      await submit("Undo");
      expect(sent(2)).toHaveLength(3);
    });

    it("keeps the dialog when items changed outside, and works with the fresh rows", async () => {
      const { show } = open();
      openFromMenu("lamp pla.stl");
      actions.changeTags.mockImplementationOnce(async () => { show([start[0]!, named("lamp pla.stl", ["material:pla"]), start[2]!, known]); return { status: "stale-refreshed" }; });
      await act(async () => { fireEvent.click(save()); });
      expect(inDialog().getByRole("alert").textContent).toContain("Some items changed outside the app, so nothing was saved.");
      expect(dialog()!.textContent).toContain("2 items get tags.");
      actions.changeTags.mockResolvedValueOnce({ status: "refused", error: { message: "Library folder unavailable", path: null, details: null } });
      await act(async () => { fireEvent.click(save()); });
      expect(inDialog().getByRole("alert").textContent).toBe("Library folder unavailable.");
    });

    it("works for one item, and selects the next one when it leaves the list", async () => {
      const { saving } = open(start, [start[0]!]);
      fireEvent.click(screen.getByRole("button", { name: /^Untagged/ }));
      openFromMenu("Dragon_PLA.stl", "Tags from name…");
      expect(screen.getByRole("dialog", { name: "Tags from the name" })).toBeTruthy();
      expect(dialog()!.querySelector("mark")!.textContent).toBe("PLA");
      saving();
      await act(async () => { fireEvent.click(save()); });
      expect(document.querySelector("tr[aria-selected='true']")!.getAttribute("data-asset-id")).toBe("path:lamp pla.stl");
    });

    it("leaves out items that can't be changed, and is off when none can", () => {
      const bad = named("pla bad.stl", [], { metadataState: "blocked" });
      open([...start, bad], [start[0]!, bad]);
      openFromMenu("Dragon_PLA.stl");
      expect(dialog()!.textContent).toContain("1 item gets tags. 1 item can't be changed and is left out.");
      fireEvent.keyDown(box("Add material:pla"), { key: "Escape" });
      expect(dialog()).toBeNull();
      fireEvent.click(rowNamed("pla bad.stl"));
      expect(menu("pla bad.stl").getByRole<HTMLButtonElement>("menuitem", { name: "Tags from name…" }).disabled).toBe(true);
    });

    it("says when nothing was found", () => {
      open(start, [known]);
      openFromMenu("known.stl", "Tags from name…");
      expect(dialog()!.textContent).toContain("No further tag found. Only tags that this library already uses are looked for.");
      expect(inDialog().queryByRole("button", { name: "Add tags" })).toBeNull();
      expect(document.activeElement).toBe(inDialog().getByRole("button", { name: "Close" }));
    });

    it("holds refresh back while it is open, and closes when a scan starts", () => {
      const { show } = open();
      openFromMenu("lamp pla.stl");
      expect(lastBlockedPush()).toBe(true);
      show(start, { scanning: true });
      expect(dialog()).toBeNull();
    });
  });

  describe("copying files", () => {
    const item = (name: string) => document.querySelector<HTMLElement>(`[data-asset-id='path:${name}']`)!;
    const press = (target: Element = document.body, init = {}) => fireEvent.keyDown(target, { key: "c", metaKey: true, ...init });
    const copied = () => actions.copyFiles.mock.calls.map(([targets]) => targets.map((target) => target.name));
    const line = () => document.querySelector(".copy-notice")!.textContent;
    const settle = () => act(async () => {});
    beforeEach(() => { actions.copyFiles.mockReset(); actions.copyFiles.mockResolvedValue(true); setLibraryResult({ assets: tree }); });
    afterEach(() => { window.getSelection()?.removeAllRanges(); });

    it.each(["List", "Cards"])("copies the selection with Cmd or Ctrl+C: %s", async (layout) => {
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: layout }));
      fireEvent.click(item("Gear.stl"));
      fireEvent.click(item("Models"), { metaKey: true });
      // False: the web view's own copy is prevented.
      expect(press(item("Other"))).toBe(false);
      await settle();
      expect(copied()).toEqual([["Gear.stl", "Models"]]);
      expect(line()).toMatch(/^Copied 2 items\. Paste them in (Finder|File Explorer)\.$/);
      fireEvent.click(screen.getByRole("button", { name: "Close the clipboard message" }));
      expect(line()).toBe("");
      press(document.body, { metaKey: false, ctrlKey: true });
      await settle();
      expect(copied()).toHaveLength(2);
    });

    it("copies the focused row when nothing is selected, and else nothing", async () => {
      render(<App />);
      expect(press()).toBe(true);
      expect(copied()).toEqual([]);
      press(item("Gear.stl"));
      await settle();
      expect(copied()).toEqual([["Gear.stl"]]);
      expect(line()).toMatch(/^Copied Gear\.stl\. Paste it in /);
    });

    it("leaves text alone: in a field, and marked outside the list", () => {
      render(<App />);
      fireEvent.click(item("Gear.stl"));
      expect(press(screen.getByRole("textbox", { name: "Search names and notes" }))).toBe(true);
      window.getSelection()!.selectAllChildren(document.querySelector(".inspector")!);
      expect(press()).toBe(true);
      expect(copied()).toEqual([]);
      // Shift-click marks the text of the rows between.
      window.getSelection()!.selectAllChildren(item("Gear.stl"));
      expect(press()).toBe(false);
      expect(copied()).toEqual([["Gear.stl"]]);
    });

    it("copies once while the keys are held, and not with Shift, Alt, a dialog, a menu or another action", async () => {
      const { rerender } = render(<App />);
      fireEvent.click(item("Gear.stl"));
      press(document.body, { shiftKey: true });
      press(document.body, { altKey: true });
      expect(press(document.body, { repeat: true })).toBe(false);
      fireEvent.contextMenu(item("Gear.stl"));
      press();
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      fireEvent.click(screen.getByRole("button", { name: "New folder" }));
      expect(screen.getByRole("dialog")).toBeTruthy();
      press();
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
      setLibraryResult({ assets: tree, actionBusy: true });
      rerender(<App />);
      press();
      expect(copied()).toEqual([]);
      setLibraryResult({ assets: tree });
      rerender(<App />);
      press();
      await settle();
      expect(copied()).toEqual([["Gear.stl"]]);
    });

    it("copies from the row menu, and says nothing when it failed", async () => {
      actions.copyFiles.mockResolvedValue(false);
      render(<App />);
      fireEvent.contextMenu(item("Gear.stl"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy" }));
      await settle();
      expect(screen.queryByRole("menu")).toBeNull();
      expect(line()).toBe("");
      fireEvent.click(item("Models"), { metaKey: true });
      fireEvent.contextMenu(item("Models"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy 2 items" }));
      await settle();
      expect(copied()).toEqual([["Gear.stl"], ["Gear.stl", "Models"]]);
    });

    it("drops the message when another folder opens", async () => {
      render(<App />);
      fireEvent.click(item("Gear.stl"));
      press();
      await settle();
      expect(line()).not.toBe("");
      fireEvent.doubleClick(item("Models"));
      expect(line()).toBe("");
    });
  });

  describe("dragging", () => {
    const pointer = (type: "pointerDown" | "pointerMove" | "pointerUp", target: Element, x: number, y: number, over = {}) => fireEvent[type](target, { clientX: x, clientY: y, button: 0, buttons: type === "pointerUp" ? 0 : 1, pointerType: "mouse", ...over });
    /** Presses on `from` and moves over `to`, with the button still down. */
    const drag = (from: Element, to: Element) => { pointer("pointerDown", from, 10, 10); pointer("pointerMove", from, 12, 11); pointer("pointerMove", from, 40, 40); pointer("pointerMove", to, 60, 60); };
    const drop = (to: Element) => { pointer("pointerUp", to, 60, 60); fireEvent.click(to); };
    const label = () => document.querySelector(".drag-label")?.textContent ?? null;
    const over = () => document.querySelectorAll("[data-drop-over]").length;
    const blocked = () => vi.mocked(vi.mocked(useLibrary).mock.results.slice(-1)[0]!.value.setRefreshBlocked as (blocked: boolean) => void);

    it.each(["List", "Cards"])("drops a row on a folder, and asks before it moves: %s", async (layout) => {
      setLibraryResult({ assets: tree });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: layout }));
      const item = (id: string) => document.querySelector<HTMLElement>(`[data-asset-id='path:${id}']`)!;
      drag(item("Gear.stl"), item("Models"));
      expect(label()).toBe("Gear.stlMove to Models");
      expect(item("Models").hasAttribute("data-drop-over")).toBe(true);
      expect(item("Gear.stl").getAttribute("aria-selected")).toBe("true");
      expect(blocked()).toHaveBeenLastCalledWith(true);
      drop(item("Models"));
      expect(label()).toBeNull();
      expect(over()).toBe(0);
      expect(document.body.className).not.toContain("dragging");
      // The click after the drop must not select the folder.
      expect(item("Gear.stl").getAttribute("aria-selected")).toBe("true");
      expect(actions.moveAssets).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move 1 item" }));
      actions.moveAssets.mockResolvedValue(result([]));
      await submit("Move 1 item");
      expect(actions.moveAssets.mock.calls[0]!.slice(0, 2)).toEqual([[tree[7]], "path:Models"]);
    });

    it("takes the whole selection along, to the folder above or a part of the path", () => {
      setLibraryResult({ assets: tree });
      render(<App />);
      fireEvent.doubleClick(rowNamed("Models"));
      fireEvent.click(rowNamed("a.stl"));
      fireEvent.click(rowNamed("z.stl"), { metaKey: true });
      const up = screen.getByRole("button", { name: "Go up one folder" });
      drag(rowNamed("z.stl"), up);
      expect(label()).toBe("2 itemsMove to Workshop");
      const crumbs = within(screen.getByRole("navigation", { name: "Folder path" }));
      pointer("pointerMove", crumbs.getByRole("button", { name: "Models" }), 60, 60);
      expect(label()).toBe("2 itemsDrop on a folder, or outside to copy");
      const library = crumbs.getByRole("button", { name: "Library" });
      pointer("pointerMove", library, 60, 60);
      drop(library);
      // The click did not navigate either.
      expect(path()).toContain("Models");
      expect(document.querySelector(".move-target")!.textContent).toBe("To Workshop");
      expect(screen.getByRole("button", { name: "Move 2 items" })).toBeTruthy();
    });

    it("has no target in a file, the folder itself or empty space", () => {
      setLibraryResult({ assets: tree });
      render(<App />);
      drag(rowNamed("Models"), rowNamed("Models"));
      expect(over()).toBe(0);
      pointer("pointerMove", rowNamed("Gear.stl"), 60, 60);
      expect(over()).toBe(0);
      pointer("pointerMove", rowNamed("Other"), 60, 60);
      expect(over()).toBe(1);
      pointer("pointerMove", document.body, 60, 60);
      expect(over()).toBe(0);
      drop(document.body);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("says why items can't be moved, and drops nothing", () => {
      setLibraryResult({ assets: [...tree, row("bad.stl", { metadataState: "blocked" })] });
      render(<App />);
      drag(rowNamed("bad.stl"), rowNamed("Models"));
      expect(label()).toBe("bad.stlFix the metadata problem first. Drop outside to copy");
      drop(rowNamed("Models"));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it.each([["left", -1, 60], ["top", 60, -1], ["right", window.innerWidth, 60], ["bottom", 60, window.innerHeight]])("hands the selection to the system once the pointer leaves on the %s", (_side, x, y) => {
      actions.dragOut.mockClear();
      setLibraryResult({ assets: tree });
      render(<App />);
      fireEvent.click(rowNamed("Gear.stl"));
      fireEvent.click(rowNamed("Models"), { metaKey: true });
      drag(rowNamed("Gear.stl"), rowNamed("Other"));
      expect(over()).toBe(1);
      expect(actions.dragOut).not.toHaveBeenCalled();
      pointer("pointerMove", document.body, x, y);
      pointer("pointerMove", document.body, x, y);
      expect(actions.dragOut).toHaveBeenCalledTimes(1);
      expect(actions.dragOut.mock.calls[0]![0].map((target) => target.id).sort()).toEqual(["path:Gear.stl", "path:Models"]);
      expect(label()).toBeNull();
      expect(over()).toBe(0);
      expect(document.body.className).not.toContain("dragging");
      // Back in the window, the drag belongs to the system: a folder doesn't take it any more.
      pointer("pointerMove", rowNamed("Other"), 60, 60);
      expect(over()).toBe(0);
      drop(rowNamed("Other"));
      expect(screen.queryByRole("dialog")).toBeNull();
      drag(rowNamed("Gear.stl"), rowNamed("Other"));
      expect(over()).toBe(1);
    });

    it("keeps a drag inside the window on Windows", () => {
      const agent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0");
      try {
        actions.dragOut.mockClear();
        setLibraryResult({ assets: tree });
        render(<App />);
        drag(rowNamed("Gear.stl"), document.body);
        expect(label()).toBe("Gear.stlDrop on a folder");
        pointer("pointerMove", document.body, -5, 60);
        expect(actions.dragOut).not.toHaveBeenCalled();
        pointer("pointerMove", rowNamed("Other"), 60, 60);
        drop(rowNamed("Other"));
        expect(screen.getByRole("dialog")).toBeTruthy();
      } finally { agent.mockRestore(); }
    });

    it("drags out what can't be moved, but nothing when an entry is missing", () => {
      actions.dragOut.mockClear();
      setLibraryResult({ assets: [...tree, row("bad.stl", { metadataState: "blocked" }), row("gone.stl", { status: "missing" })] });
      render(<App />);
      drag(rowNamed("bad.stl"), document.body);
      pointer("pointerMove", document.body, -5, 60);
      expect(actions.dragOut).toHaveBeenCalledTimes(1);
      drop(document.body);
      fireEvent.click(rowNamed("Gear.stl"));
      fireEvent.click(rowNamed("gone.stl"), { metaKey: true });
      drag(rowNamed("Gear.stl"), document.body);
      expect(label()).toBe("2 itemsMissing items and the library folder can't be renamed or moved");
      pointer("pointerMove", document.body, -5, 60);
      expect(actions.dragOut).toHaveBeenCalledTimes(1);
      expect(label()).not.toBeNull();
    });

    it.each<[string, () => void]>([
      ["Escape", () => { fireEvent.keyDown(document.body, { key: "Escape" }); }],
      ["the window losing the focus", () => { fireEvent.blur(window); }],
      ["a release outside the window", () => { pointer("pointerMove", document.body, 70, 70, { buttons: 0 }); }],
      ["the system", () => { fireEvent.pointerCancel(document.body); }],
    ])("is cancelled by %s", (_what, cancel) => {
      setLibraryResult({ assets: tree });
      render(<App />);
      drag(rowNamed("Gear.stl"), rowNamed("Models"));
      cancel();
      expect(label()).toBeNull();
      expect(over()).toBe(0);
      expect(blocked()).toHaveBeenLastCalledWith(false);
      drop(rowNamed("Models"));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("leaves clicks, modifier clicks, tag boxes and a busy app alone", () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      const gear = rowNamed("Gear.stl");
      pointer("pointerDown", gear, 10, 10);
      pointer("pointerMove", gear, 13, 12);
      pointer("pointerUp", gear, 13, 12);
      fireEvent.click(gear);
      expect(gear.getAttribute("aria-selected")).toBe("true");
      pointer("pointerDown", gear, 10, 10, { shiftKey: true });
      pointer("pointerMove", rowNamed("Models"), 60, 60);
      expect(label()).toBeNull();
      drag(gear.querySelector("input, button")!, rowNamed("Models"));
      expect(label()).toBeNull();
      setLibraryResult({ assets: tree, actionBusy: true });
      view.rerender(<App />);
      drag(rowNamed("Gear.stl"), rowNamed("Models"));
      expect(label()).toBeNull();
    });
  });

  describe("tagging", () => {
    const pointer = (type: "pointerDown" | "pointerMove" | "pointerUp", target: Element, x: number, y: number) => fireEvent[type](target, { clientX: x, clientY: y, button: 0, buttons: type === "pointerUp" ? 0 : 1, pointerType: "mouse" });
    const drag = (from: Element, to: Element) => { pointer("pointerDown", from, 10, 10); pointer("pointerMove", from, 40, 40); pointer("pointerMove", to, 60, 60); };
    const label = () => document.querySelector(".drag-label")?.textContent ?? null;
    const tagNav = (tag: string) => document.querySelector<HTMLElement>(`[data-drop-tag='${tag}']`)!;
    const withTags = (tags: Record<string, string[]>) => tree.map((asset) => tags[asset.relativePath] ? { ...asset, tags: tags[asset.relativePath]! } : asset);
    const settle = async () => { await act(async () => {}); };
    const options = () => screen.queryAllByRole("option").map((option) => option.getAttribute("aria-label"));
    const addBox = (scope: HTMLElement) => within(scope).getByRole<HTMLInputElement>("combobox", { name: /^Add tags?$/ });

    beforeEach(() => { actions.editTags.mockReset().mockResolvedValue(true); actions.bulkEditTags.mockReset().mockResolvedValue(true); });

    it("lists similar tags and hands the chosen name to the rename, then comes back", async () => {
      setLibraryResult({ assets: withTags({ Models: ["petg", "category:toy"], "Gear.stl": ["pet-g", "petg", "category:toys"] }) });
      render(<App />);
      const open = screen.getByRole("button", { name: "Find similar tags" });
      open.focus();
      fireEvent.click(open);
      const dialog = () => screen.queryByRole("dialog", { name: "Similar tags" });
      const pairs = () => [...dialog()!.querySelectorAll(".similar-list > li")].map((pair) => [...pair.querySelectorAll(".tag-chip")].map((chip) => chip.textContent));
      expect(pairs()).toEqual([["petg", "pet-g"], ["category:toy", "category:toys"]]);
      fireEvent.click(screen.getByRole("button", { name: "Keep petg instead of pet-g" }));
      expect(dialog()).toBeNull();
      const rename = screen.getByRole("dialog", { name: /Rename/ });
      expect(rename.textContent).toContain('"pet-g" becomes "petg"');
      fireEvent.keyDown(rename, { key: "Escape" });
      await settle();
      // Otherwise the next key would go to the button behind the dialog.
      expect(dialog()!.contains(document.activeElement)).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Not the same: petg and pet-g" }));
      expect(pairs()).toEqual([["category:toy", "category:toys"]]);
      fireEvent.click(screen.getByRole("button", { name: "Keep category:toys instead of category:toy" }));
      expect(screen.getByRole("dialog", { name: /Rename/ }).textContent).toContain('"category:toy" becomes "category:toys"');
      fireEvent.keyDown(screen.getByRole("dialog", { name: /Rename/ }), { key: "Escape" });
      await settle();
      fireEvent.keyDown(dialog()!, { key: "Escape" });
      await settle();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(open);
      // Left out until the app is closed.
      fireEvent.click(open);
      expect(pairs()).toHaveLength(1);
    });

    it("offers tags that match the typed text and filters by one in its place", async () => {
      setLibraryResult({ assets: withTags({ Models: ["petg", "status:printed"], "Gear.stl": ["petg", "pet toy"] }) });
      render(<App />);
      const box = screen.getByPlaceholderText<HTMLInputElement>("Search names and notes");
      const offered = () => [...document.querySelectorAll(".tag-matches button")].map((button) => button.getAttribute("aria-label"));
      const type = (value: string) => fireEvent.change(box, { target: { value } });
      type("p");
      expect(offered()).toEqual([]);
      type("pet");
      expect(offered()).toEqual(["Filter by tag pet toy, 1 item", "Filter by tag petg, 2 items"]);
      type("gear pet");
      fireEvent.click(screen.getByRole("button", { name: "Filter by tag petg, 2 items" }));
      expect(box.value).toBe("gear");
      expect(document.activeElement).toBe(box);
      expect(tagNav("petg").getAttribute("aria-pressed")).toBe("true");
      expect(assetRows().map((row) => row.textContent?.includes("Gear.stl"))).toEqual([true]);
      // A tag that is a filter already is not offered again.
      type("gear pet");
      expect(offered()).toEqual(["Filter by tag pet toy, 1 item"]);
      fireEvent.click(screen.getByRole("button", { name: "Filter by tag pet toy, 1 item" }));
      expect(box.value).toBe("gear");
      expect(assetRows()).toHaveLength(1);
      await settle();
    });

    it("counts how many of the found items have a tag while a filter is on, and all items otherwise", () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:printed", "material:pla"], "Other": ["status:printed"], "Models/a.stl": ["status:todo"] }) });
      render(<App />);
      const number = (tag: string) => tagNav(tag).querySelector("em")!.textContent;
      const numbers = () => ["status:printed", "status:todo", "material:pla"].map(number);
      expect(numbers()).toEqual(["2", "1", "1"]);
      fireEvent.click(tagNav("status:printed"));
      expect(numbers()).toEqual(["2", "0", "1"]);
      expect(screen.getByRole("button", { name: "status group, 2 items" })).toBeTruthy();
      expect(tagNav("status:todo").classList.contains("tag-nav-none")).toBe(true);
      expect(tagNav("status:todo").title).toBe("Filter by status:todo. No item found now has it");
      // The number is what the click gives.
      fireEvent.click(tagNav("material:pla"));
      expect(numbers()).toEqual(["1", "0", "1"]);
      expect(rowNamed("Gear.stl")).toBeTruthy();
      // With Any, a further tag adds items, so the numbers don't follow.
      fireEvent.click(screen.getByRole("combobox", { name: "Required tag match" }));
      fireEvent.click(screen.getByRole("option", { name: "Any tag" }));
      expect(numbers()).toEqual(["2", "1", "1"]);
    });

    it("keeps the number of items an excluded tag hides", () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:printed", "favorite"], "Other": ["favorite"] }) });
      render(<App />);
      fireEvent.contextMenu(tagNav("status:printed"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Exclude tag status:printed" }));
      expect(tagNav("status:printed").querySelector("em")!.textContent).toBe("1");
      expect(tagNav("favorite").querySelector("em")!.textContent).toBe("1");
    });

    it("suggests tags from the whole library, in every folder", () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:printed"] }) });
      render(<App />);
      fireEvent.doubleClick(rowNamed("Models"));
      const box = addBox(rowNamed("a.stl"));
      fireEvent.change(box, { target: { value: "prin" } });
      expect(options()).toEqual(["status:printed"]);
    });

    it("offers the tag added last first, then the most used ones, before anything is typed", async () => {
      const assets = withTags({ "Gear.stl": ["common", "rare"], "Other": ["common"] });
      actions.editTags.mockImplementation(async (asset, added, _removed, onChanged) => { onChanged?.([asset], [{ ...asset, tags: [...asset.tags, ...added] }]); return true; });
      setLibraryResult({ assets });
      render(<App />);
      const box = addBox(rowNamed("Models"));
      box.focus();
      expect(options()).toEqual([]);
      fireEvent.click(box);
      expect(options()).toEqual(["common", "rare"]);
      fireEvent.click(screen.getByRole("option", { name: "rare" }));
      await settle();
      expect(actions.editTags).toHaveBeenCalledWith(expect.objectContaining({ id: "path:Models" }), ["rare"], [], expect.any(Function));
      fireEvent.click(addBox(rowNamed("Models")));
      expect(options()).toEqual(["rare", "common"]);
    });

    it("opens the tags of the focused row, or of the whole selection, with the shortcut", () => {
      setLibraryResult({ assets: tree });
      render(<App />);
      fireEvent.click(rowNamed("Gear.stl"));
      fireEvent.keyDown(document.body, { key: "t", metaKey: true });
      expect(screen.getByRole("dialog", { name: "Tags of Gear.stl" })).toBeTruthy();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      fireEvent.click(rowNamed("Models"), { metaKey: true });
      // A row outside the selection is meant itself.
      rowNamed("Other").focus();
      fireEvent.keyDown(rowNamed("Other"), { key: "t", ctrlKey: true });
      expect(screen.getByRole("dialog", { name: "Tags of Other" })).toBeTruthy();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      fireEvent.click(rowNamed("Gear.stl"), { metaKey: true });
      fireEvent.keyDown(document.body, { key: "t", metaKey: true });
      expect(screen.getByRole("dialog", { name: "Review tag changes" }).textContent).toContain("2 selected assets");
    });

    it("leaves the shortcut to a field", () => {
      setLibraryResult({ assets: tree });
      render(<App />);
      fireEvent.click(rowNamed("Gear.stl"));
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Search names and notes" }), { key: "t", metaKey: true });
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("goes on to the next item once a tagged one has left Untagged", async () => {
      const files = ["a.stl", "b.stl", "c.stl"].map((name) => row(name));
      setLibraryResult({ assets: [tree[0]!, ...files] });
      const view = render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /^Untagged/ }));
      fireEvent.click(rowNamed("b.stl"));
      fireEvent.keyDown(document.body, { key: "t", metaKey: true });
      setLibraryResult({ assets: [tree[0]!, files[0]!, { ...files[1]!, tags: ["x"] }, files[2]!] });
      view.rerender(<App />);
      expect(screen.getByRole("dialog", { name: "Tags of b.stl" })).toBeTruthy();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await settle();
      expect(rowNamed("c.stl").getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(rowNamed("c.stl"));
      // Closed without a change, the item stays selected.
      fireEvent.keyDown(rowNamed("c.stl"), { key: "t", metaKey: true });
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await settle();
      expect(rowNamed("c.stl").getAttribute("aria-selected")).toBe("true");
    });

    it("adds a tag to what is dropped on it, and not again to items that have it", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["printed"] }) });
      render(<App />);
      drag(rowNamed("Gear.stl"), tagNav("printed"));
      expect(label()).toBe("Gear.stlDrop on a folder, or outside to copy");
      pointer("pointerUp", tagNav("printed"), 60, 60);
      await settle();
      expect(actions.editTags).not.toHaveBeenCalled();
      drag(rowNamed("Models"), tagNav("printed"));
      expect(label()).toBe("ModelsAdd tag printed");
      pointer("pointerUp", tagNav("printed"), 60, 60);
      fireEvent.click(tagNav("printed"));
      await settle();
      expect(actions.editTags).toHaveBeenCalledWith(expect.objectContaining({ id: "path:Models" }), ["printed"], [], expect.any(Function));
      // The click after the drop is no filter click.
      expect(tagNav("printed").getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(rowNamed("Gear.stl"), { metaKey: true });
      drag(rowNamed("Gear.stl"), tagNav("printed"));
      pointer("pointerUp", tagNav("printed"), 60, 60);
      await settle();
      expect(actions.bulkEditTags).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: "path:Models" }), expect.objectContaining({ id: "path:Gear.stl" })]), ["printed"], [], expect.any(Function));
    });

    it("adds no tag to an item with a metadata problem", async () => {
      setLibraryResult({ assets: [...withTags({ "Gear.stl": ["printed"] }), row("bad.stl", { metadataState: "blocked" })] });
      render(<App />);
      drag(rowNamed("bad.stl"), tagNav("printed"));
      expect(document.querySelectorAll("[data-drop-over]")).toHaveLength(0);
      expect(document.body.className).toContain("dragging-refused");
      pointer("pointerUp", tagNav("printed"), 60, 60);
      await settle();
      expect(actions.editTags).not.toHaveBeenCalled();
    });

    it("removes a tag from every item of the library after a question, and stops filtering by it", async () => {
      const assets = [...withTags({ "Gear.stl": ["Printed", "keep"], "Models/a.stl": ["printed"] }), row("bad.stl", { metadataState: "blocked", tags: ["printed"] })];
      setLibraryResult({ assets });
      render(<App />);
      fireEvent.click(tagNav("printed"));
      const open = () => { fireEvent.contextMenu(tagNav("printed")); fireEvent.click(screen.getByRole("menuitem", { name: /^Remove tag .* from all items…$/ })); };
      open();
      const dialog = screen.getByRole("dialog", { name: "Remove tag printed" });
      expect(dialog.textContent).toContain("1 item keeps it");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(actions.bulkEditTags).not.toHaveBeenCalled();
      open();
      actions.bulkEditTags.mockResolvedValueOnce(false);
      fireEvent.click(screen.getByRole("button", { name: "Remove from 2 items" }));
      await settle();
      expect(screen.getByRole("alert").textContent).toContain("The number above is what is left.");
      expect(tagNav("printed").getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(screen.getByRole("button", { name: "Remove from 2 items" }));
      await settle();
      const [targets, added, removed] = actions.bulkEditTags.mock.calls[1]!;
      expect(targets.map((asset) => asset.id).sort()).toEqual(["path:Gear.stl", "path:Models/a.stl"]);
      expect([added, removed]).toEqual([[], ["printed"]]);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(tagNav("printed").getAttribute("aria-pressed")).toBe("false");
    });

    it("removes all tags of a group, and only those, and stops filtering by them", async () => {
      const assets = [...withTags({ "Gear.stl": ["Status:Printed", "status", "keep"], "Models/a.stl": ["status:todo", "status:printed"], "Other": ["statuses:x"] }), row("bad.stl", { metadataState: "blocked", tags: ["status:old"] })];
      const search = (id: string, query: string): import("./types").SavedSearch => ({ id, libraryId: library.id, name: id, filters: { query, view: "all", matchMode: "all", kind: "all" } });
      setLibraryResult({ assets, savedSearches: [search("Group", "-status:"), search("One", "status:todo"), search("Else", "status keep")] });
      render(<App />);
      fireEvent.click(tagNav("status:printed"));
      fireEvent.click(tagNav("keep"));
      fireEvent.contextMenu(screen.getByRole("button", { name: /^status group/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Remove all status tags from all items…" }));
      const dialog = screen.getByRole("dialog", { name: "Remove all status tags" });
      expect(dialog.textContent).toContain("Takes 2 tags off 2 items");
      expect(dialog.textContent).toContain("status:printed, status:todo");
      expect(dialog.textContent).toContain("1 item keeps them");
      expect(dialog.textContent).toContain("stay as they are: Group, One.");
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove from 2 items" }));
      await settle();
      const [targets, added, removed] = actions.bulkEditTags.mock.calls[0]!;
      expect(targets.map((asset) => asset.id).sort()).toEqual(["path:Gear.stl", "path:Models/a.stl"]);
      expect([added, removed]).toEqual([[], ["status:printed", "status:todo"]]);
      expect(tagNav("status:printed").getAttribute("aria-pressed")).toBe("false");
      expect(tagNav("keep").getAttribute("aria-pressed")).toBe("true");
    });

    it("copies the tags of one item onto others with the keys, without the system's clipboard", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:printed", "petg"], "Other": ["petg", "own"], "Models": ["petg"] }) });
      render(<App />);
      const keys = (target: Element, key: string) => fireEvent.keyDown(target, { key, metaKey: true, shiftKey: true });
      const said = () => document.querySelector(".copy-notice")!.textContent;
      keys(rowNamed("Gear.stl"), "v");
      expect(actions.editTags).not.toHaveBeenCalled();
      keys(rowNamed("Gear.stl"), "c");
      expect(said()).toMatch(/^Copied 2 tags of Gear\.stl\. Paste them on other items/);
      expect(actions.copyFiles).not.toHaveBeenCalled();
      keys(rowNamed("Other"), "v");
      await settle();
      expect(actions.editTags.mock.calls[0]!.slice(0, 3)).toEqual([expect.objectContaining({ name: "Other" }), ["status:printed", "petg"], []]);
      // The one that has them all is left alone.
      keys(rowNamed("Gear.stl"), "v");
      expect(said()).toBe("Gear.stl has the copied tags already.");
      fireEvent.keyDown(document.body, { key: "a", metaKey: true });
      keys(document.body, "c");
      expect(said()).toBe("Select one item to copy its tags.");
      keys(document.body, "v");
      await settle();
      const [targets, added] = actions.bulkEditTags.mock.calls[0]!;
      expect(targets.map((asset) => asset.name)).not.toContain("Gear.stl");
      expect(targets.map((asset) => asset.name)).toContain("Other");
      expect(added).toEqual(["status:printed", "petg"]);
      // A text field keeps the keys.
      actions.editTags.mockClear();
      expect(keys(screen.getByRole("textbox", { name: "Search names and notes" }), "v")).toBe(true);
      expect(actions.editTags).not.toHaveBeenCalled();
    });

    it("copies and pastes tags in the row menu", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["petg"] }) });
      render(<App />);
      fireEvent.contextMenu(rowNamed("Other"));
      expect(screen.queryByRole("menuitem", { name: /^(Copy|Paste) \d+ tag/ })).toBeNull();
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.contextMenu(rowNamed("Gear.stl"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy 1 tag" }));
      fireEvent.contextMenu(rowNamed("Gear.stl"));
      expect(screen.queryByRole("menuitem", { name: /^Paste/ })).toBeNull();
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.contextMenu(rowNamed("Other"));
      const paste = screen.getByRole("menuitem", { name: "Paste 1 tag" });
      expect(paste.title).toBe("petg");
      fireEvent.click(paste);
      await settle();
      expect(actions.editTags.mock.calls[0]!.slice(0, 3)).toEqual([expect.objectContaining({ name: "Other" }), ["petg"], []]);
    });

    it("gives a tag its own color or that of its group, in the sidebar, the list and the cards", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:printed", "plain"], "Other": ["status:todo"] }) });
      const { unmount } = render(<App />);
      await settle();
      const color = async (item: Element, name: string) => { fireEvent.contextMenu(item); fireEvent.click(screen.getByRole("menuitemradio", { name })); await settle(); };
      const header = () => screen.getByRole("button", { name: /^status group/ });
      const dot = (item: Element) => item.querySelector(".tag-dot")?.getAttribute("data-tag-color") ?? null;
      const chips = () => Object.fromEntries([...document.querySelectorAll(".page-content .tag-chip")].map((chip) => [chip.getAttribute("title"), chip.getAttribute("data-tag-color")]));
      expect(dot(header())).toBeNull();
      await color(header(), "Gray");
      await color(tagNav("status:printed"), "Green");
      expect([dot(header()), dot(tagNav("status:printed")), dot(tagNav("status:todo")), dot(tagNav("plain"))]).toEqual(["gray", "green", "gray", null]);
      expect(chips()).toEqual({ "status:printed": "green", "status:todo": "gray", plain: null });
      // The menu shows what is chosen, and takes it back.
      fireEvent.contextMenu(tagNav("status:todo"));
      expect(screen.getAllByRole("menuitemradio", { checked: true }).map((choice) => choice.getAttribute("aria-label"))).toEqual(["No key", "As the group (gray)"]);
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.click(screen.getByRole("row", { name: /^Gear\.stl/ }));
      const details = screen.getByRole("complementary", { name: "Asset details" });
      expect([...details.querySelectorAll(".tag-chip")].map((chip) => chip.getAttribute("data-tag-color"))).toEqual(["green", null]);
      fireEvent.click(screen.getByRole("button", { name: "Cards" }));
      expect(chips()["status:printed"]).toBe("green");
      await color(tagNav("status:printed"), "As the group (gray)");
      expect(chips()["status:printed"]).toBe("gray");
      await color(header(), "No color");
      expect(document.querySelectorAll(".app-shell [data-tag-color]")).toHaveLength(0);
      unmount();
    });

    it("adds a suggested tag with one click, in the details panel and in the preview window", async () => {
      const file = (name: string, tags: string[]) => ({ ...tree.find((asset) => asset.name === "Gear.stl")!, id: name, name, relativePath: name, extension: "txt", tags });
      setLibraryResult({ assets: [file("petg clip.txt", []), file("other.txt", ["material:petg"])] });
      render(<App />);
      await settle();
      const clip = screen.getByRole("row", { name: /^petg clip/ });
      fireEvent.click(clip);
      const offer = () => screen.getAllByRole("button", { name: "Add material:petg, in its name" });
      fireEvent.click(offer()[0]!);
      await settle();
      expect(actions.editTags).toHaveBeenLastCalledWith(expect.objectContaining({ id: "petg clip.txt" }), ["material:petg"], [], expect.any(Function));
      fireEvent.keyDown(clip, { key: " " });
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add material:petg, in its name" }));
      await settle();
      expect(actions.editTags).toHaveBeenCalledTimes(2);
    });

    it("makes the cards smaller and larger and remembers it", async () => {
      setLibraryResult({ assets });
      render(<App />);
      await settle();
      expect(screen.queryByRole("group", { name: "Card size" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Cards" }));
      const width = () => Number.parseInt(screen.getAllByRole("option")[0]!.style.width, 10);
      const usual = width();
      fireEvent.click(screen.getByRole("button", { name: "Larger cards" }));
      expect(width()).toBeGreaterThan(usual);
      fireEvent.click(screen.getByRole("button", { name: "Larger cards" }));
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Larger cards" }).disabled).toBe(true);
      expect(vi.mocked(useRememberedLayout).mock.lastCall![0].cardSize).toBe(3);
      for (let times = 0; times < 3; ++times) fireEvent.click(screen.getByRole("button", { name: "Smaller cards" }));
      expect(width()).toBeLessThan(usual);
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Smaller cards" }).disabled).toBe(true);
    });

    it("shows pictures beside the names once asked to, for files that have one", async () => {
      setLibraryResult({ assets: [assets[1]!, { ...assets[0]!, tags: [] }] });
      render(<App />);
      await settle();
      expect(document.querySelectorAll(".row-picture")).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: "Choose visible columns" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Pictures beside names" }));
      // The folder keeps its icon in the same space, so the names stay in line.
      expect(document.querySelectorAll(".row-picture")).toHaveLength(assetRows().length);
      expect(document.querySelectorAll(".row-picture .card-icon")).toHaveLength(1);
      expect(vi.mocked(useRememberedLayout).mock.lastCall![0].listPictures).toBe(true);
    });

    it("gives a tag group a column and sorts by it", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:todo", "plain"], "Other": ["status:failed"] }) });
      const { unmount } = render(<App />);
      await settle();
      const choose = async (name: string) => {
        fireEvent.contextMenu(screen.getByRole("button", { name: /^status group/ }));
        // The web view's own menu stays away from the app's menu: macOS asks for it after Shift+F10.
        expect(fireEvent.contextMenu(screen.getByRole("menuitemcheckbox", { name }))).toBe(false);
        fireEvent.click(screen.getByRole("menuitemcheckbox", { name }));
        await settle();
      };
      const heading = () => screen.queryByRole("columnheader", { name: "status" });
      const names = () => assetRows().map((row) => row.dataset.assetId);
      expect(heading()).toBeNull();
      await choose("Show as column");
      expect([...document.querySelectorAll(".group-cell")].map((cell) => cell.textContent).sort()).toEqual(["", "failed", "todo"]);
      expect(names()).toEqual(["path:Models", "path:Other", "path:Gear.stl"]);
      fireEvent.click(within(heading()!).getByRole("button"));
      expect(heading()!.getAttribute("aria-sort")).toBe("ascending");
      expect(screen.getByRole("columnheader", { name: "Name" }).getAttribute("aria-sort")).toBe("none");
      // The folder without a value is last of the folders.
      expect(names()).toEqual(["path:Other", "path:Models", "path:Gear.stl"]);
      await choose("Hide column");
      expect(heading()).toBeNull();
      expect(names()).toEqual(["path:Models", "path:Other", "path:Gear.stl"]);
      unmount();
    });

    it("replaces the other tag of a group that allows one tag per item", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:todo", "plain"], "Other": ["status:failed"] }) });
      render(<App />);
      await settle();
      const choose = async () => {
        fireEvent.contextMenu(screen.getByRole("button", { name: /^status group/ }));
        const item = screen.getByRole("menuitemcheckbox", { name: "Only one status tag per item" });
        const was = item.getAttribute("aria-checked");
        fireEvent.click(item);
        await settle();
        return was;
      };
      const add = async (tag: string) => {
        const box = within(rowNamed("Gear.stl")).getByRole("combobox", { name: "Add tag" });
        fireEvent.change(box, { target: { value: tag } });
        fireEvent.keyDown(box, { key: "Enter" });
        await settle();
        return actions.editTags.mock.calls.slice(-1)[0]!.slice(1, 3);
      };
      expect(await add("status:printed")).toEqual([["status:printed"], []]);
      expect(await choose()).toBe("false");
      expect(await add("status:printed")).toEqual([["status:printed"], ["status:todo"]]);
      expect(await add("other")).toEqual([["other"], []]);
      // The dialog for several items says what goes.
      fireEvent.click(rowNamed("Gear.stl"));
      fireEvent.click(rowNamed("Other"), { metaKey: true });
      fireEvent.click(screen.getByRole("button", { name: "Edit tags in bulk" }));
      fireEvent.change(screen.getByRole("combobox", { name: "Add tags" }), { target: { value: "status:printed" } });
      expect(screen.getByText("This takes status:todo, status:failed off, because an item has only one tag of that group.")).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
      await settle();
      expect(actions.bulkEditTags.mock.calls[0]!.slice(1, 3)).toEqual([["status:printed"], ["status:todo", "status:failed"]]);
      expect(await choose()).toBe("true");
    });

    it("reaches the colors with the keys: one stop going down, then left and right", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["plain"] }) });
      render(<App />);
      await settle();
      fireEvent.contextMenu(tagNav("plain"));
      const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
      const at = () => document.activeElement!.getAttribute("aria-label") ?? document.activeElement!.textContent;
      const first = at();
      press("ArrowUp");
      expect(at()).toBe("No color");
      press("ArrowRight");
      press("ArrowRight");
      expect(at()).toBe("Orange");
      press("ArrowDown");
      expect(at()).toBe(first);
      press("ArrowUp");
      press("ArrowLeft");
      expect(at()).toBe("Gray");
      press("ArrowUp");
      expect(at()).toBe("No key");
      press("ArrowRight");
      expect(at()).toBe("Key 1");
      press("ArrowUp");
      expect(at()).toBe("Remove tag plain from all items…");
    });

    it("adds the tag of a number key to what is selected, and takes it off when all have it", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:printed", "plain"], "Models": ["plain"] }) });
      const { unmount } = render(<App />);
      await settle();
      const give = async (tag: string, name: string) => { fireEvent.contextMenu(tagNav(tag)); fireEvent.click(screen.getByRole("menuitemradio", { name })); await settle(); };
      await give("plain", "Key 1");
      await give("status:printed", "Key 2");
      expect(tagNav("plain").querySelector("kbd")!.textContent).toBe("1");
      const gear = screen.getByRole("row", { name: /^Gear\.stl/ });
      const models = screen.getByRole("row", { name: /^Models/ });
      fireEvent.click(gear);
      fireEvent.keyDown(gear, { key: "1" });
      expect(actions.editTags).toHaveBeenLastCalledWith(expect.objectContaining({ id: gear.dataset.assetId }), [], ["plain"], expect.any(Function));
      await settle();
      fireEvent.click(models, { metaKey: true });
      fireEvent.keyDown(models, { key: "2" });
      expect(actions.bulkEditTags).toHaveBeenLastCalledWith([expect.anything(), expect.anything()], ["status:printed"], [], expect.any(Function));
      await settle();
      // A key without a tag, and a digit in the middle of a name, look for a name as before.
      fireEvent.keyDown(models, { key: "3" });
      fireEvent.keyDown(models, { key: "1" });
      expect(actions.editTags).toHaveBeenCalledOnce();
      expect(actions.bulkEditTags).toHaveBeenCalledOnce();
      // Taken over by another tag, and taken back.
      await give("plain", "Key 2, now status:printed");
      expect([...document.querySelectorAll(".tag-nav kbd")].map((key) => key.textContent)).toEqual(["2"]);
      await give("plain", "No key");
      expect(document.querySelector(".tag-nav kbd")).toBeNull();
      unmount();
    });

    it("tags with the number keys in the preview window and goes on from where a tagged file was", async () => {
      const files = ["a.txt", "b.txt", "c.txt"].map((name) => ({ ...tree.find((asset) => asset.name === "Gear.stl")!, id: name, name, relativePath: name, extension: "txt", tags: name === "a.txt" ? ["seen"] : [] }));
      setLibraryResult({ assets: files });
      const { rerender, unmount } = render(<App />);
      await settle();
      fireEvent.contextMenu(tagNav("seen"));
      fireEvent.click(screen.getByRole("menuitemradio", { name: "Key 1" }));
      await settle();
      fireEvent.click(screen.getByRole("button", { name: /^Untagged/ }));
      fireEvent.keyDown(screen.getByRole("row", { name: /^b\.txt/ }), { key: " " });
      const dialog = screen.getByRole("dialog", { name: "b.txt" });
      const quick = () => within(dialog).getByRole("button", { name: /seen/ });
      expect(quick().getAttribute("aria-pressed")).toBe("false");
      fireEvent.keyDown(dialog, { key: "1" });
      expect(actions.editTags).toHaveBeenLastCalledWith(expect.objectContaining({ id: "b.txt" }), ["seen"], [], expect.any(Function));
      await settle();
      setLibraryResult({ assets: files.map((file) => file.name === "b.txt" ? { ...file, tags: ["seen"] } : file) });
      rerender(<App />);
      await settle();
      expect(quick().getAttribute("aria-pressed")).toBe("true");
      expect(dialog.textContent).toContain("No longer in the list · 1 left");
      // The list must not take the focus: the arrow keys belong to the window.
      expect(dialog.contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(dialog, { key: "ArrowRight" });
      await settle();
      expect(screen.getByRole("dialog", { name: "c.txt" })).toBeTruthy();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      fireEvent.contextMenu(tagNav("seen"));
      fireEvent.click(screen.getByRole("menuitemradio", { name: "No key" }));
      await settle();
      unmount();
    });

    it("adds typed tags in the preview window, and Enter in the empty field goes on to the next file", async () => {
      const files = ["a.txt", "b.txt", "c.txt"].map((name) => ({ ...tree.find((asset) => asset.name === "Gear.stl")!, id: name, name, relativePath: name, extension: "txt", tags: name === "a.txt" ? ["seen"] : [] }));
      setLibraryResult({ assets: files });
      render(<App />);
      await settle();
      fireEvent.keyDown(screen.getByRole("row", { name: /^a\.txt/ }), { key: " " });
      const shown = () => screen.getByRole("dialog");
      const field = () => within(shown()).getByRole<HTMLInputElement>("combobox", { name: "Add tag" });
      fireEvent.keyDown(shown(), { key: "t", metaKey: true });
      expect(document.activeElement).toBe(field());
      // A digit in the field is text, not a key for a tag.
      fireEvent.change(field(), { target: { value: "red 1" } });
      fireEvent.keyDown(field(), { key: "1" });
      expect(actions.editTags).not.toHaveBeenCalled();
      actions.editTags.mockResolvedValueOnce(false);
      fireEvent.keyDown(field(), { key: "Enter" });
      await settle();
      expect([field().value, within(shown()).getByRole("alert").textContent]).toEqual(["red 1", "The tags were not changed. The message above the list says why."]);
      actions.editTags.mockResolvedValueOnce(true);
      fireEvent.keyDown(field(), { key: "Enter" });
      await settle();
      expect(actions.editTags).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a.txt" }), ["red 1"], [], expect.any(Function));
      expect([field().value, within(shown()).queryByRole("alert")]).toEqual(["", null]);
      fireEvent.keyDown(field(), { key: "Enter", repeat: true });
      expect(screen.getByRole("dialog", { name: "a.txt" })).toBeTruthy();
      fireEvent.keyDown(field(), { key: "Enter" });
      await settle();
      expect(screen.getByRole("dialog", { name: "b.txt" })).toBeTruthy();
      expect(document.activeElement).toBe(field());
      fireEvent.click(within(shown()).getByRole("button", { name: "Previous file" }));
      fireEvent.click(within(shown()).getByRole("button", { name: "Remove tag seen" }));
      await settle();
      expect(actions.editTags).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a.txt" }), [], ["seen"], expect.any(Function));
      // Escape leaves the field first, then closes the window.
      fireEvent.change(field(), { target: { value: "half" } });
      field().focus();
      fireEvent.keyDown(field(), { key: "Escape" });
      if (field().value) fireEvent.keyDown(field(), { key: "Escape" });
      expect([field().value, document.activeElement === shown()]).toEqual(["", true]);
      fireEvent.keyDown(shown(), { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("says what is in the selected folder, and opens it with a filter on", () => {
      setLibraryResult({ assets: withTags({ "Models/a.stl": ["red"], "Models/In/x.stl": ["red", "status:printed"] }).map((asset) => asset.name.endsWith(".stl") ? { ...asset, kind: "file" as const, extension: "stl" } : asset) });
      render(<App />);
      const names = () => [...document.querySelectorAll("tr[data-asset-id]")].map((item) => item.getAttribute("data-asset-id"));
      fireEvent.click(screen.getByRole("row", { name: /^Models/ }));
      const inside = () => screen.getByRole("region", { name: "Folder contents" });
      expect(inside().textContent).toBe("Inside3 files, 1 folder3D models3Without a tag2red 2status:printed 1");
      fireEvent.click(within(inside()).getByRole("button", { name: "red 2" }));
      expect(names()).toEqual(["path:Models/a.stl", "path:Models/In/x.stl"]);
      // Nothing is selected now, so the panel shows the open folder.
      const panel = screen.getByRole("complementary", { name: "Asset details" });
      expect(within(panel).getByRole("heading", { name: "Models" })).toBeTruthy();
      fireEvent.click(within(panel).getByRole("button", { name: "status:printed 1" }));
      expect(names()).toEqual(["path:Models/In/x.stl"]);
    });

    it("edits the tags of all files in a folder, not of the folder", async () => {
      setLibraryResult({ assets: tree });
      render(<App />);
      fireEvent.contextMenu(screen.getByRole("row", { name: /^Models/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Edit tags of 3 files inside…" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(addBox(dialog), { target: { value: "toy" } });
      fireEvent.submit(dialog.querySelector("form")!);
      await settle();
      expect(actions.bulkEditTags.mock.calls[0]![0].map((asset: Asset) => asset.id)).toEqual(["path:Models/In/x.stl", "path:Models/a.stl", "path:Models/z.stl"]);
      expect(actions.bulkEditTags.mock.calls[0]!.slice(1, 3)).toEqual([["toy"], []]);
    });

    it("tags files by the name of their folder, or of the folders inside", async () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["place:in"] }) });
      actions.changeTags.mockResolvedValue({ status: "done", result: { assets: [], error: null }, refreshed: false } as never);
      render(<App />);
      fireEvent.contextMenu(screen.getByRole("row", { name: /^Models/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Tag files by folder name…" }));
      const dialog = within(screen.getByRole("dialog", { name: "Tag files by their folder" }));
      const group = dialog.getByRole<HTMLInputElement>("combobox", { name: "Tag group" });
      expect([group.value, document.activeElement === group, dialog.getByRole("status").textContent]).toEqual(["", true, "3 files get a tag."]);
      fireEvent.click(dialog.getByRole("checkbox", { name: "Use the 1 folder inside it instead" }));
      expect([group.value, dialog.getByRole("status").textContent]).toEqual(["place", "1 file gets a tag."]);
      fireEvent.click(dialog.getByRole("button", { name: "Add tags" }));
      await settle();
      expect(actions.changeTags.mock.calls[0]![0]).toEqual([{ asset: expect.objectContaining({ id: "path:Models/In/x.stl" }), addTags: ["place:in"], removeTags: [] }]);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("lists the items with no tag of a group, with any, and stops again", () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["status:printed"], "Other": ["status:queued", "red"], "Models": ["red"] }) });
      render(<App />);
      const names = () => [...document.querySelectorAll("tr[data-asset-id]")].map((item) => item.getAttribute("data-asset-id"));
      const choose = (name: string) => { fireEvent.contextMenu(screen.getByRole("button", { name: /^status group/ })); fireEvent.click(screen.getByRole("menuitem", { name })); };
      choose("List items with no status tag");
      expect(names()).toContain("path:Models");
      expect(names()).not.toContain("path:Gear.stl");
      expect(names()).not.toContain("path:Other");
      // The group's own row shows the filter and can turn it round.
      const whole = screen.getByRole("button", { name: /^any tag/ });
      expect(whole.textContent).toBe("any tag2");
      expect(whole.className).toContain("tag-nav-excluded");
      expect(whole.hasAttribute("data-drop-tag")).toBe(false);
      fireEvent.contextMenu(whole);
      expect(screen.getByRole("menu", { name: "Actions for prefix group status:" })).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.click(screen.getByRole("button", { name: /^any tag/ }));
      expect(names().sort()).toEqual(["path:Gear.stl", "path:Other"]);
      choose("Stop filtering by status");
      expect(screen.queryByRole("button", { name: /^any tag/ })).toBeNull();
      expect(names()).toContain("path:Models");
    });

    it("finds a tag in a long list, also in a closed group", () => {
      const many = Array.from({ length: 12 }, (_, index) => `kind:n${index}`);
      setLibraryResult({ assets: withTags({ "Gear.stl": [...many, "plain"] }) });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /^kind group/ }));
      expect(tagNav("kind:n7")).toBeNull();
      const box = screen.getByRole("textbox", { name: "Find a tag" });
      fireEvent.change(box, { target: { value: " N7 " } });
      expect(tagNav("kind:n7")).toBeTruthy();
      expect(tagNav("plain")).toBeNull();
      fireEvent.keyDown(box, { key: "Enter" });
      expect(tagNav("kind:n7").getAttribute("aria-pressed")).toBe("true");
      fireEvent.change(box, { target: { value: "zzz" } });
      expect(screen.getByText("No tag here contains “zzz”.")).toBeTruthy();
      fireEvent.keyDown(box, { key: "Escape" });
      expect((box as HTMLInputElement).value).toBe("");
      expect(tagNav("plain")).toBeTruthy();
      expect(tagNav("kind:n6")).toBeNull();
    });

    it("has no box to find a tag while the list is short", () => {
      setLibraryResult({ assets: withTags({ "Gear.stl": ["one", "two"] }) });
      render(<App />);
      expect(screen.queryByRole("textbox", { name: "Find a tag" })).toBeNull();
    });
  });

  describe("searching inside ZIP files", () => {
    const zip = (name: string, more: Partial<Asset> = {}): Asset => ({ ...tree[0]!, id: `path:${name}`, name, relativePath: name, kind: "file", extension: "zip", tags: [], sizeBytes: 10, modifiedAt: "2027-01-01T00:00:00Z", ...more });
    const search = (text: string) => fireEvent.change(screen.getByPlaceholderText("Search names and notes"), { target: { value: text } });
    const names = () => [...document.querySelectorAll(".asset-table .name-content")].map((cell) => cell.textContent);
    const line = () => document.querySelector(".zip-search")?.textContent ?? null;
    const settle = async () => { await act(async () => {}); };
    const inside: Record<string, string[] | null> = { "path:October.zip": ["Dragon/left wing.stl", "Dragon/body.stl"], "path:November.zip": ["Castle/wall.stl", "Dragon.txt"], "path:broken.zip": null };

    beforeEach(() => {
      actions.readZipNames.mockReset().mockImplementation(async (_, ids) => ids.map((assetId) => ({ assetId, paths: inside[assetId] ?? null, onlyInCloud: assetId === "path:cloud.zip" })));
    });

    it("reads them only when asked, and then finds them by a path that holds all the words", async () => {
      setLibraryResult({ assets: [zip("October.zip"), zip("November.zip"), zip("gone.zip", { status: "missing" })] });
      render(<App />);
      expect(line()).toBeNull();
      search("dragon wing");
      expect(names()).toEqual([]);
      expect(line()).toContain("2 ZIP files are searched only by name.");
      expect(actions.readZipNames).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Look inside" }));
      await settle();
      expect(actions.readZipNames.mock.calls[0]![1]).toEqual(["path:November.zip", "path:October.zip"]);
      expect(names()).toEqual(["October.zipIn ZIP: Dragon/left wing.stl"]);
      expect(line()).toBeNull();
      // Later searches need no further reading, and a word may be in the name.
      search("november castle");
      expect(names()).toEqual(["November.zipIn ZIP: Castle/wall.stl"]);
      expect(actions.readZipNames).toHaveBeenCalledTimes(1);
      // A changed file counts as not looked into.
      setLibraryResult({ assets: [zip("October.zip"), zip("November.zip", { sizeBytes: 11 })] });
      search("castle");
      expect(names()).toEqual([]);
      expect(line()).toContain("1 ZIP file is searched only by name.");
    });

    it("says which could not be read, tries them again, and can be hidden", async () => {
      setLibraryResult({ assets: [zip("broken.zip"), zip("cloud.zip")] });
      render(<App />);
      search("dragon");
      fireEvent.click(screen.getByRole("button", { name: "Look inside" }));
      await settle();
      expect(line()).toContain("1 ZIP file is only in the cloud. 1 ZIP file could not be read.");
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await settle();
      expect(actions.readZipNames.mock.calls[1]![1]).toEqual(["path:cloud.zip", "path:broken.zip"]);
      fireEvent.click(screen.getByRole("button", { name: "Hide the note about ZIP files" }));
      search("castle");
      expect(line()).toBeNull();
    });

    it("reads 20 at a time and stops in between", async () => {
      setLibraryResult({ assets: Array.from({ length: 45 }, (_, index) => zip(`pack ${index}.zip`)) });
      const answers: ((names: import("./zipSearch").ZipNames[]) => void)[] = [];
      actions.readZipNames.mockReset().mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
      render(<App />);
      search("dragon");
      fireEvent.click(screen.getByRole("button", { name: "Look inside" }));
      await act(async () => { answers[0]!(actions.readZipNames.mock.calls[0]![1].map((assetId) => ({ assetId, paths: ["Dragon.stl"], onlyInCloud: false }))); });
      expect(line()).toContain("Looking into ZIP files: 20 of 45");
      expect(names().length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      await act(async () => { answers[1]!([]); });
      expect(actions.readZipNames).toHaveBeenCalledTimes(2);
      expect(line()).toContain("25 ZIP files are searched only by name.");
    });

    it("ends with the library and keeps nothing of it", async () => {
      setLibraryResult({ assets: [zip("October.zip")] });
      const { rerender } = render(<App />);
      search("dragon");
      fireEvent.click(screen.getByRole("button", { name: "Look inside" }));
      await settle();
      expect(names()).toHaveLength(1);
      setLibraryResult({ assets: [zip("October.zip")], library: { ...library, id: "other" } });
      rerender(<App />);
      await settle();
      search("dragon");
      expect(names()).toEqual([]);
    });
  });

  describe("files dropped from another program", () => {
    let under: Element | null = null;
    beforeEach(() => { document.elementFromPoint = () => under; });
    afterEach(() => { Reflect.deleteProperty(document, "elementFromPoint"); });
    const undoButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Undo" });
    const signal = (phase: "over" | "dropped", target: Element) => act(async () => { under = target; vi.mocked(watchDrops).mock.calls.slice(-1)[0]![0]({ phase, x: 5, y: 300, viewHeight: window.innerHeight, count: 1, dropId: "d1" } as import("./types").DropSignal); });
    const label = () => document.querySelector("[data-testid='outside-drop']")?.textContent ?? null;
    const now = (path: string) => row(path, { status: "untagged", tags: [] });
    /** Native's part: the rows are there when the call resolves. */
    function willAdd(view: { rerender: (ui: React.ReactElement) => void }, ...paths: string[]) {
      actions.previewDrop.mockResolvedValue({ status: "ready", items: paths.map((path) => ({ name: path.split("/").pop()!, kind: "file", newName: null, files: 1, sizeBytes: 5, problem: null, from: null, note: null })), unpacked: null });
      actions.addDropped.mockImplementation(async () => {
        const assets = [...tree, ...paths.map(now)];
        setLibraryResult({ assets });
        view.rerender(<App />);
        return { status: "done", assets, result: { added: paths.map((path) => ({ id: `path:${path}`, name: path.split("/").pop()!, source: null })), notAdded: [] } };
      });
    }

    it.each(["List", "Cards"])("adds them to a folder, opens it and selects them: %s", async (layout) => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      fireEvent.click(screen.getByRole("button", { name: layout }));
      willAdd(view, "Models/new.stl", "Models/b new.stl");
      const target = document.querySelector("[data-asset-id='path:Models']")!;
      await signal("over", target);
      expect(label()).toBe("1 itemAdd to Models");
      await signal("dropped", target);
      expect(actions.previewDrop).toHaveBeenCalledWith(tree[1], "d1");
      expect(actions.addDropped).not.toHaveBeenCalled();
      fireEvent.change(screen.getByRole("combobox", { name: "Tags for the new items" }), { target: { value: "gift" } });
      await submit("Add 2 items");
      expect(actions.addDropped).toHaveBeenCalledWith(tree[1], "d1", true, expect.any(Function), [], ["gift"], []);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(forgetDrop).toHaveBeenCalledWith("d1");
      expect(path()).toContain("Models");
      const chosen = [...document.querySelectorAll<HTMLElement>("[data-asset-id][aria-selected='true']")].map((item) => item.dataset.assetId);
      expect(chosen.sort()).toEqual(["path:Models/b new.stl", "path:Models/new.stl"]);
      await waitFor(() => expect(document.activeElement?.getAttribute("data-asset-id")).toBe("path:Models/new.stl"));
      expect(screen.getByText("Added 2 items to Models")).toBeTruthy();
    });

    it("adds to the open folder elsewhere in the list, and clears a search that would hide the new item", async () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "gear" } });
      willAdd(view, "new.stl");
      await signal("dropped", rowNamed("Gear.stl"));
      expect(actions.previewDrop).toHaveBeenCalledWith(tree[0], "d1");
      await submit("Add 1 item");
      expect(screen.getByText(`Added new.stl to ${library.name}`)).toBeTruthy();
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("");
      expect(rowNamed("new.stl").getAttribute("aria-selected")).toBe("true");
    });

    it("stays in search results that show the new item", async () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "models" } });
      willAdd(view, "Models/models new.stl");
      await signal("dropped", rowNamed("Models"));
      await submit("Add 1 item");
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("models");
      expect(path()).not.toContain("Models");
      expect(rowNamed("models new.stl").getAttribute("aria-selected")).toBe("true");
    });

    it("puts exactly the added items in the Trash on Undo", async () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      willAdd(view, "new.stl");
      await signal("dropped", rowNamed("Gear.stl"));
      await submit("Add 1 item");
      actions.deleteAssets.mockImplementation(async (targets, onDeleted) => { onDeleted?.(targets, "trash-1"); setLibraryResult({ assets: tree }); view.rerender(<App />); return true; });
      await submit("Undo");
      expect(actions.deleteAssets.mock.calls[0]![0].map((asset) => asset.id)).toEqual(["path:new.stl"]);
      expect(screen.getByText("Moved new.stl to Trash / Recycle Bin")).toBeTruthy();
      expect(undoButton()).toBeNull();
    });

    it("deletes nothing on Undo once an added item has changed", async () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      willAdd(view, "new.stl");
      await signal("dropped", rowNamed("Gear.stl"));
      await submit("Add 1 item");
      setLibraryResult({ assets: [...tree, { ...now("new.stl"), sizeBytes: 999 }] });
      view.rerender(<App />);
      await submit("Undo");
      expect(screen.getByRole("dialog", { name: "Can't undo" }).textContent).toContain("“new.stl” has changed since it was added.");
      expect(actions.deleteAssets).not.toHaveBeenCalled();
    });

    it("keeps the offer when the Delete moved nothing", async () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      willAdd(view, "new.stl");
      await signal("dropped", rowNamed("Gear.stl"));
      await submit("Add 1 item");
      actions.deleteAssets.mockResolvedValue("nothing-moved");
      await submit("Undo");
      expect(screen.getByText(`Added new.stl to ${library.name}`)).toBeTruthy();
      expect(undoButton()).not.toBeNull();
    });

    describe("Add…", () => {
      const addButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Add…" });
      const entry = (name: string) => screen.getByRole("menuitem", { name });
      beforeEach(() => { actions.chooseFiles.mockReset().mockResolvedValue(null); });

      it.each<["files" | "folders", string]>([["files", "Files…"], ["folders", "Folders…"]])("adds chosen %s to the open folder, also during a search", async (kind, name) => {
        setLibraryResult({ assets: tree });
        const view = render(<App />);
        fireEvent.doubleClick(rowNamed("Models"));
        fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "zzz" } });
        willAdd(view, "Models/new.stl");
        actions.chooseFiles.mockResolvedValue("c1");
        fireEvent.click(addButton());
        await act(async () => { fireEvent.click(entry(name)); });
        expect(actions.chooseFiles).toHaveBeenCalledWith(kind);
        expect(screen.queryByRole("menu")).toBeNull();
        expect(actions.previewDrop).toHaveBeenCalledWith(tree[1], "c1");
        await submit("Add 1 item");
        expect(actions.addDropped).toHaveBeenCalledWith(tree[1], "c1", true, expect.any(Function), [], [], []);
        expect(forgetDrop).toHaveBeenCalledWith("c1");
        expect(screen.getByText("Added new.stl to Models")).toBeTruthy();
        expect(rowNamed("new.stl").getAttribute("aria-selected")).toBe("true");
        await waitFor(() => expect(document.activeElement?.getAttribute("data-asset-id")).toBe("path:Models/new.stl"));
      });

      it("works with the keyboard and gives the focus back", async () => {
        setLibraryResult({ assets: tree });
        const view = render(<App />);
        addButton().focus();
        fireEvent.keyDown(addButton(), { key: "ArrowDown" });
        expect(document.activeElement).toBe(entry("Files…"));
        fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
        expect(document.activeElement).toBe(entry("Folders…"));
        fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
        expect(document.activeElement).toBe(entry("Paste"));
        fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
        expect(document.activeElement).toBe(entry("Files…"));
        fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
        expect(document.activeElement).toBe(entry("Paste"));
        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
        expect(screen.queryByRole("menu")).toBeNull();
        expect(document.activeElement).toBe(addButton());
        // Cancel in the system's window.
        fireEvent.click(addButton());
        await act(async () => { fireEvent.click(entry("Files…")); });
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(document.activeElement).toBe(addButton());
        // Cancel in the dialog.
        willAdd(view, "new.stl");
        actions.chooseFiles.mockResolvedValue("c2");
        fireEvent.click(addButton());
        await act(async () => { fireEvent.click(entry("Files…")); });
        await submit("Cancel");
        expect(forgetDrop).toHaveBeenCalledWith("c2");
        expect(actions.addDropped).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(addButton());
      });

      it("closes on a press elsewhere, and is off while busy", () => {
        setLibraryResult({ assets: tree });
        const view = render(<App />);
        fireEvent.click(addButton());
        fireEvent.pointerDown(document.body);
        expect(screen.queryByRole("menu")).toBeNull();
        fireEvent.click(addButton());
        setLibraryResult({ assets: tree, actionBusy: true });
        view.rerender(<App />);
        expect(screen.queryByRole("menu")).toBeNull();
        expect(addButton().disabled).toBe(true);
        expect(actions.chooseFiles).not.toHaveBeenCalled();
      });
    });

    describe("unpacking a ZIP of the library", () => {
      const zip = (path: string, over: Partial<Asset> = {}) => row(path, { extension: "zip", tags: [], status: "untagged", ...over });
      const one = zip("Models/one.zip", { tags: ["x"], status: "ready" });
      const two = zip("Models/two.zip");
      const entry = () => screen.queryByRole<HTMLButtonElement>("menuitem", { name: /^Unpack/ });
      const settle = () => act(async () => {});
      const inModels = () => fireEvent.doubleClick(rowNamed("Models"));
      const unpacks = (view: { rerender: (ui: React.ReactElement) => void }, zips: Asset[]) => {
        actions.waitForUnpacking.mockReset().mockResolvedValue("z1");
        actions.previewDrop.mockResolvedValue({ status: "ready", items: zips.map((item) => ({ name: item.name.replace(".zip", ""), kind: "folder", newName: null, files: 1, sizeBytes: 5, problem: null, from: item.name, note: null })), unpacked: null });
        actions.addDropped.mockReset().mockImplementation(async () => {
          const made = zips.map((item) => ({ id: item.id.replace(".zip", ""), name: item.name.replace(".zip", ""), source: item.id }));
          const assets = [...tree, one, two, ...made.map((item) => row(item.id.slice(5), { kind: "folder", tags: [], status: "untagged" }))];
          setLibraryResult({ assets });
          view.rerender(<App />);
          return { status: "done", assets, result: { added: made, notAdded: [] } };
        });
      };

      it.each(["List", "Cards"])("unpacks it beside itself and hands on its tags: %s", async (layout) => {
        setLibraryResult({ assets: [...tree, one, two] });
        const view = render(<App />);
        fireEvent.click(screen.getByRole("button", { name: layout }));
        // Found from above: the result still goes to the folder of the ZIP.
        fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "one.zip" } });
        unpacks(view, [one]);
        fireEvent.contextMenu(document.querySelector(`[data-asset-id='${one.id}']`)!);
        fireEvent.click(entry()!);
        await settle();
        expect(actions.waitForUnpacking).toHaveBeenCalledWith([one]);
        expect(actions.previewDrop).toHaveBeenCalledWith(expect.objectContaining({ id: "path:Models" }), "z1");
        expect(screen.getByRole("dialog", { name: "Unpack ZIP files" })).toBeTruthy();
        await submit("Unpack 1 ZIP file");
        expect(actions.addDropped).toHaveBeenCalledWith(expect.objectContaining({ id: "path:Models" }), "z1", true, expect.any(Function), [one], [], []);
        expect(screen.getByText("Unpacked one.zip")).toBeTruthy();
        expect(undoButton()).toBeTruthy();
        expect(document.querySelector("[data-asset-id='path:Models/one']")!.getAttribute("aria-selected")).toBe("true");
      });

      it.each(["details", "preview window"])("takes one item out of it from the %s", async (place) => {
        setLibraryResult({ assets: [...tree, one, two] });
        actions.previewZip.mockResolvedValue({ entries: [{ path: "Pack/wing.stl", isFolder: false, sizeBytes: 12 }], protected: false });
        const view = render(<App />);
        inModels();
        unpacks(view, [one]);
        fireEvent.click(rowNamed("one.zip"));
        if (place === "preview window") fireEvent.keyDown(rowNamed("one.zip"), { key: " " });
        await settle();
        const scope = place === "details" ? screen.getByRole("complementary", { name: "Asset details" }) : screen.getByRole("dialog", { name: "one.zip" });
        fireEvent.click(within(scope).getByRole("button", { name: "Unpack wing.stl…" }));
        await settle();
        expect(actions.waitForUnpacking).toHaveBeenCalledWith([one], "Pack/wing.stl");
        // The preview window gives way to the question.
        expect(screen.getAllByRole("dialog")).toHaveLength(1);
        expect(screen.getByRole("dialog", { name: "Unpack one item" })).toBeTruthy();
        await submit("Unpack one");
        expect(actions.addDropped).toHaveBeenCalledWith(expect.objectContaining({ id: "path:Models" }), "z1", true, expect.any(Function), [one], [], []);
        expect(screen.getByText("Unpacked one")).toBeTruthy();
        expect(undoButton()).toBeTruthy();
      });

      it("unpacks several, without their tags when that is turned off", async () => {
        setLibraryResult({ assets: [...tree, one, two] });
        const view = render(<App />);
        inModels();
        unpacks(view, [one, two]);
        fireEvent.click(rowNamed("one.zip"));
        fireEvent.click(rowNamed("two.zip"), { metaKey: true });
        fireEvent.contextMenu(rowNamed("two.zip"));
        expect(entry()!.textContent).toContain("Unpack 2 ZIP files…");
        fireEvent.click(entry()!);
        await settle();
        fireEvent.click(screen.getByRole("checkbox", { name: "Copy tags and notes from the ZIP files" }));
        await submit("Unpack 2 ZIP files");
        expect(actions.addDropped.mock.calls[0]!.slice(4)).toEqual([[], [], []]);
        expect(screen.getByText("Unpacked 2 ZIP files")).toBeTruthy();
      });

      it("moves the ZIP to the Trash afterwards when asked, and undoes both one after the other", async () => {
        setLibraryResult({ assets: [...tree, one, two] });
        const view = render(<App />);
        inModels();
        unpacks(view, [one]);
        fireEvent.contextMenu(rowNamed("one.zip"));
        fireEvent.click(entry()!);
        await settle();
        fireEvent.click(screen.getByRole("checkbox", { name: "Move the ZIP file to Trash / Recycle Bin afterwards" }));
        actions.deleteAssets.mockReset().mockImplementation(async (targets, onDeleted) => { onDeleted?.(targets, "undo-1"); return true; });
        await submit("Unpack 1 ZIP file");
        expect(actions.deleteAssets.mock.calls.map(([targets]) => targets.map((item: Asset) => item.id))).toEqual([[one.id]]);
        expect(screen.getByText("Unpacked one.zip and moved it to Trash / Recycle Bin")).toBeTruthy();
        actions.undoDelete.mockReset().mockResolvedValue({ status: "done", result: { restored: [one.id], notRestored: [], withoutTags: [], error: null } });
        fireEvent.click(undoButton()!);
        await settle();
        expect(actions.undoDelete).toHaveBeenCalledWith("undo-1");
        expect(screen.getByText("Brought back one.zip")).toBeTruthy();
        fireEvent.click(undoButton()!);
        await settle();
        expect(actions.deleteAssets.mock.calls[1]![0].map((item: Asset) => item.id)).toEqual(["path:Models/one"]);
        expect(undoButton()).toBeNull();
      });

      it("keeps the ZIP when its tags could not be handed on", async () => {
        setLibraryResult({ assets: [...tree, one, two] });
        const view = render(<App />);
        inModels();
        unpacks(view, [one]);
        const unpack = actions.addDropped.getMockImplementation()!;
        actions.addDropped.mockImplementation(async (...args) => ({ ...await unpack(...args), notSaved: "The tags were not saved." } as Awaited<ReturnType<typeof unpack>>));
        actions.deleteAssets.mockClear();
        fireEvent.contextMenu(rowNamed("one.zip"));
        fireEvent.click(entry()!);
        await settle();
        fireEvent.click(screen.getByRole("checkbox", { name: "Move the ZIP file to Trash / Recycle Bin afterwards" }));
        await submit("Unpack 1 ZIP file");
        expect(actions.deleteAssets).not.toHaveBeenCalled();
        expect(screen.getByText("The tags were not saved. Nothing was moved to Trash / Recycle Bin.")).toBeTruthy();
      });

      it("is not there for other files, and off for a ZIP with a metadata problem", async () => {
        setLibraryResult({ assets: [...tree, zip("bad.zip", { metadataState: "blocked" })] });
        render(<App />);
        fireEvent.contextMenu(rowNamed("Gear.stl"));
        expect(entry()).toBeNull();
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
        fireEvent.contextMenu(rowNamed("bad.zip"));
        expect(entry()!.disabled).toBe(true);
        expect(entry()!.title).toBe("Fix the metadata problem first");
      });

      it("opens nothing when the ZIP can't be used", async () => {
        setLibraryResult({ assets: [...tree, one] });
        render(<App />);
        inModels();
        actions.waitForUnpacking.mockReset().mockResolvedValue(null);
        fireEvent.contextMenu(rowNamed("one.zip"));
        fireEvent.click(entry()!);
        await settle();
        expect(screen.queryByRole("dialog")).toBeNull();
      });
    });

    describe("pasting", () => {
      const press = (target: Element = document.body, init = {}) => fireEvent.keyDown(target, { key: "v", metaKey: true, ...init });
      const line = () => document.querySelector(".copy-notice")!.textContent;
      const settle = () => act(async () => {});
      const search = () => screen.getByRole("textbox", { name: "Search names and notes" });
      beforeEach(() => { actions.pasteFiles.mockReset().mockResolvedValue("none"); setLibraryResult({ assets: tree }); });

      it.each(["List", "Cards"])("adds the files to the open folder, not to the selected one, also during a search: %s", async (layout) => {
        const view = render(<App />);
        fireEvent.click(screen.getByRole("button", { name: layout }));
        fireEvent.change(search(), { target: { value: "models" } });
        const row = document.querySelector<HTMLElement>("[data-asset-id='path:Models']")!;
        fireEvent.click(row);
        row.focus();
        willAdd(view, "new.stl");
        actions.pasteFiles.mockResolvedValue({ dropId: "p1" });
        // False: the web view doesn't paste as well.
        expect(press(row)).toBe(false);
        await settle();
        expect(actions.previewDrop).toHaveBeenCalledWith(expect.objectContaining({ id: "path:." }), "p1");
        await submit("Cancel");
        expect(forgetDrop).toHaveBeenCalledWith("p1");
        expect(actions.addDropped).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(row);
        press(document.body, { metaKey: false, ctrlKey: true });
        await settle();
        await submit("Add 1 item");
        expect(actions.addDropped).toHaveBeenCalledWith(expect.objectContaining({ id: "path:." }), "p1", true, expect.any(Function), [], [], []);
        expect(screen.getByText(`Added new.stl to ${library.name}`)).toBeTruthy();
      });

      it("says when there are no files, and nothing after an error", async () => {
        render(<App />);
        press();
        await settle();
        expect(line()).toMatch(/^No files to paste\. Copy some in (Finder|File Explorer) first\.$/);
        expect(screen.queryByRole("dialog")).toBeNull();
        actions.pasteFiles.mockResolvedValue("failed");
        press();
        await settle();
        expect(line()).toBe("");
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      it("pastes from the menu and gives the focus back to the button", async () => {
        render(<App />);
        const button = screen.getByRole("button", { name: "Add…" });
        fireEvent.click(button);
        const entry = screen.getByRole("menuitem", { name: "Paste" });
        // Keys meant for the open menu paste nothing.
        press(entry);
        expect(actions.pasteFiles).not.toHaveBeenCalled();
        await act(async () => { fireEvent.click(entry); });
        expect(actions.pasteFiles).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole("menu")).toBeNull();
        expect(line()).toMatch(/^No files to paste/);
        expect(document.activeElement).toBe(button);
      });

      it("leaves text fields alone, and does nothing with Shift, Alt, a held key, a dialog, a menu or another action", async () => {
        const view = render(<App />);
        expect(press(search())).toBe(true);
        press(document.body, { shiftKey: true });
        press(document.body, { altKey: true });
        expect(press(document.body, { repeat: true })).toBe(false);
        fireEvent.contextMenu(rowNamed("Gear.stl"));
        press();
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
        fireEvent.click(screen.getByRole("button", { name: "New folder" }));
        press();
        await submit("Cancel");
        setLibraryResult({ assets: tree, actionBusy: true });
        view.rerender(<App />);
        press();
        expect(actions.pasteFiles).not.toHaveBeenCalled();
      });
    });

    it("takes nothing while busy or while a dialog is open, and blocks refresh while its own is", async () => {
      setLibraryResult({ assets: tree, actionBusy: true });
      const view = render(<App />);
      await signal("over", rowNamed("Models"));
      expect(label()).toBe("1 itemWait until the current action is done");
      await signal("dropped", rowNamed("Models"));
      expect(forgetDrop).toHaveBeenCalledWith("d1");
      expect(screen.queryByRole("dialog")).toBeNull();
      setLibraryResult({ assets: tree });
      view.rerender(<App />);
      willAdd(view, "new.stl");
      await signal("dropped", rowNamed("Models"));
      expect(screen.getByRole("dialog", { name: "Add to library" })).toBeTruthy();
      expect(vi.mocked(useLibrary).mock.results.slice(-1)[0]!.value.setRefreshBlocked).toHaveBeenLastCalledWith(true);
      await signal("over", rowNamed("Other"));
      expect(label()).toBe("1 itemClose the open window first");
      await submit("Cancel");
      expect(actions.addDropped).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("sort into folders", () => {
    const tagged = (path: string, ...tags: string[]) => row(path, { tags, status: "ready", metadataState: "valid" });
    const items = [row(".", { kind: "folder", name: "Workshop" }), dir("toys"), tagged("car.stl", "category:toys"), tagged("cup.stl", "category:home"), row("odd.stl")];
    /** Native's part: each step changes the rows before it answers. */
    function disk(view: { rerender: (ui: React.ReactElement) => void }) {
      let rows = items;
      const show = (next: Asset[]) => { rows = next; setLibraryResult({ assets: rows }); view.rerender(<App />); };
      actions.createFolder.mockImplementation(async (_parent, name) => { show([...rows, dir(name)]); return { status: "done", folderId: `path:${name}` }; });
      actions.moveAssets.mockImplementation(async (targets, folderId, onMoved) => {
        const into = folderId === "path:." ? "" : `${folderId.slice(5)}/`;
        const moves = targets.map((asset) => moved(asset.relativePath, into + asset.name));
        const next = moves.reduce((all, move) => at(all, move.from, move.to), rows);
        onMoved(moves);
        show(next);
        return result(moves);
      });
    }
    const openIt = () => {
      fireEvent.click(rowNamed("car.stl"));
      for (const name of ["cup.stl", "odd.stl"]) fireEvent.click(rowNamed(name), { metaKey: true, ctrlKey: true });
      fireEvent.click(menu("car.stl").getByRole("menuitem", { name: "Sort into folders by tag…" }));
      return within(screen.getByRole("dialog", { name: "Sort 3 items into folders" }));
    };

    it("makes the folders it needs, moves the items and takes all of it back with one Undo", async () => {
      setLibraryResult({ assets: items });
      const view = render(<App />);
      disk(view);
      const dialog = openIt();
      expect(dialog.getByRole("status").textContent).toBe("2 items into 2 folders.");
      expect(dialog.getByText("odd.stl").parentElement!.textContent).toContain("no category: tag");
      fireEvent.change(dialog.getByRole("textbox", { name: "Folder for category:home" }), { target: { value: "Household" } });
      await submit("Move 2 items");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(actions.createFolder.mock.calls.map(([, name]) => name)).toEqual(["Household"]);
      expect(actions.moveAssets.mock.calls.map(([rows, folderId]) => [rows.map((asset) => asset.name), folderId])).toEqual([[["cup.stl"], "path:Household"], [["car.stl"], "path:toys"]]);
      expect(screen.getByText("Moved 2 items into 2 folders")).toBeTruthy();
      await submit("Undo");
      expect(actions.moveAssets.mock.calls.slice(2).flatMap(([rows, folderId]) => rows.map((asset) => [asset.relativePath, folderId])).sort()).toEqual([["Household/cup.stl", "path:."], ["toys/car.stl", "path:."]]);
      expect(rowNamed("car.stl")).toBeTruthy();
    });

    it("stops at the first folder that can't be made and says what stayed", async () => {
      setLibraryResult({ assets: items });
      const view = render(<App />);
      disk(view);
      actions.createFolder.mockResolvedValueOnce({ status: "refused", error: { message: "The disk is full", path: null, details: null } });
      const dialog = openIt();
      await submit("Move 2 items");
      expect(dialog.getByText(/The disk is full/)).toBeTruthy();
      expect(actions.moveAssets).not.toHaveBeenCalled();
      await act(async () => { fireEvent.click(dialog.getByText("Close")); });
      expect(rowNamed("cup.stl")).toBeTruthy();
    });

    it("is off when none of them has a tag of a group", () => {
      setLibraryResult({ assets: tree });
      render(<App />);
      fireEvent.click(rowNamed("Models"));
      fireEvent.click(rowNamed("Gear.stl"), { metaKey: true, ctrlKey: true });
      const entry = menu("Gear.stl").getByRole<HTMLButtonElement>("menuitem", { name: "Sort into folders by tag…" });
      expect([entry.disabled, entry.title]).toEqual([true, "None of them has a tag of a group, such as category:toys"]);
    });
  });

  describe("new folder", () => {
    const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "New folder" });
    /** Native's part: the row is there when the call resolves. */
    function willMake(view: { rerender: (ui: React.ReactElement) => void }, made: Asset) {
      actions.createFolder.mockImplementation(async () => {
        setLibraryResult({ assets: [...tree, made] });
        view.rerender(<App />);
        return { status: "done", folderId: made.id };
      });
    }

    it.each(["List", "Cards"])("makes one in the folder on screen, selects and focuses it: %s", async (layout) => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      fireEvent.doubleClick(rowNamed("Models"));
      fireEvent.click(screen.getByRole("button", { name: layout }));
      fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "nothing has this name" } });
      willMake(view, dir("Models/New folder"));
      button().focus();
      fireEvent.click(button());
      expect(screen.getByText("In Models")).toBeTruthy();
      expect(blockedNow()).toBe(true);
      await submit("Make folder");
      expect(actions.createFolder.mock.calls[0]).toEqual([tree[1], "New folder"]);
      expect(screen.queryByRole("dialog")).toBeNull();
      // The search would have hidden it.
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("");
      const item = document.querySelector<HTMLElement>("[data-asset-id='path:Models/New folder']")!;
      expect(item.getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(item);
    });

    it("makes one from the Move dialog and keeps the selection and the filters", async () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      const search = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" });
      fireEvent.change(search(), { target: { value: "gear" } });
      fireEvent.click(rowNamed("Gear.stl"));
      fireEvent.click(menu("Gear.stl").getByRole("menuitem", { name: "Move to…" }));
      const dialog = within(screen.getByRole("dialog"));
      willMake(view, dir("New folder"));
      fireEvent.click(dialog.getByRole("button", { name: "New folder" }));
      await act(async () => { fireEvent.click(dialog.getByRole("button", { name: "Make folder" })); });
      expect(actions.createFolder.mock.calls[0]).toEqual([expect.objectContaining({ relativePath: "." }), "New folder"]);
      expect(dialog.getByRole<HTMLInputElement>("radio", { name: "New folder" }).checked).toBe(true);
      expect(search().value).toBe("gear");
      expect(rowNamed("Gear.stl").getAttribute("aria-selected")).toBe("true");
    });

    it("keeps filters that show the folder", async () => {
      setLibraryResult({ assets: tree });
      const view = render(<App />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "new" } });
      willMake(view, dir("New folder"));
      fireEvent.click(button());
      expect(screen.getByText("In Workshop")).toBeTruthy();
      await submit("Make folder");
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("new");
    });

    it("is off while busy, and absent in the browser", () => {
      setLibraryResult({ assets: tree, actionBusy: true });
      const view = render(<App />);
      expect(button().disabled).toBe(true);
      setLibraryResult({ assets: tree, isDesktop: false });
      view.rerender(<App />);
      expect(screen.queryByRole("button", { name: "New folder" })).toBeNull();
    });
    const blockedNow = () => vi.mocked(vi.mocked(useLibrary).mock.results.slice(-1)[0]!.value.setRefreshBlocked as (blocked: boolean) => void).mock.lastCall?.[0];
  });
});

describe("keys for the list and its folders", () => {
  const item = (path: string, extra: Partial<Asset> = {}): Asset => ({
    ...assets[0], id: `path:${path}`, name: path.split("/").pop()!, relativePath: path, extension: path.split(".").pop()!, sizeBytes: 1024, tags: [], metadataRevision: `rev-${path}`, ...extra,
  });
  const folderAt = (path: string): Asset => ({ ...assets[1], id: `path:${path}`, name: path.split("/").pop()!, relativePath: path });
  const rows = [folderAt("Models"), folderAt("Models/Old"), item("Models/Inner.txt"), item("Models/Old/Deep.txt"), item("Bolt.txt"), item("Bracket.txt"), item("Clip.txt"), item("Đèn.txt"), item("Part.iges")];
  const row = (title: string) => assetRows().find((entry) => entry.getAttribute("title") === title)!;
  const shown = () => assetRows().map((entry) => entry.getAttribute("title"));
  const chosen = () => assetRows().filter((entry) => entry.getAttribute("aria-selected") === "true").map((entry) => entry.getAttribute("title"));
  const focused = () => document.activeElement?.getAttribute("title");
  const press = (key: string, extra: object = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...extra });
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

  beforeEach(() => {
    setLibraryResult({ assets: rows });
    vi.mocked(lastFolder).mockResolvedValue("");
    actions.previewAsset.mockResolvedValue({ kind: "text", content: "text", mimeType: "text/plain", truncated: false, message: null });
  });

  it("selects several rows with Shift and the arrows, also back over the anchor", () => {
    render(<App />);
    fireEvent.click(row("Bracket.txt"));
    row("Bracket.txt").focus();
    press("ArrowDown", { shiftKey: true });
    press("ArrowDown", { shiftKey: true });
    expect(chosen()).toEqual(["Bracket.txt", "Clip.txt", "Đèn.txt"]);
    for (let step = 0; step < 3; step += 1) press("ArrowUp", { shiftKey: true });
    expect(chosen()).toEqual(["Bolt.txt", "Bracket.txt"]);
    // From a row outside the selection a new one starts.
    press("End");
    press("ArrowUp", { shiftKey: true });
    expect(chosen()).toEqual(["Đèn.txt", "Part.iges"]);
  });

  it("selects everything in the list with Cmd+A and nothing with Escape, and says how large it is", () => {
    render(<App />);
    expect(press("a", { metaKey: true })).toBe(false);
    expect(chosen()).toEqual(shown());
    expect(document.querySelector(".bulk-action-bar > span")?.textContent).toBe("6 selected · 7.0 KB");
    press("Escape");
    expect(chosen()).toEqual([]);
  });

  it("keeps favorite folders in the sidebar, opens them from anywhere, and shows one that is gone", async () => {
    const view = render(<App />);
    const menu = async (title: string, name: string) => {
      fireEvent.contextMenu(row(title));
      await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name })); });
    };
    fireEvent.contextMenu(row("Bolt.txt"));
    expect(screen.queryByRole("menuitem", { name: "Add to favorites" })).toBeNull();
    await menu("Models", "Add to favorites");
    const favorites = () => within(screen.getByRole("navigation", { name: "Favorite folders" }));
    fireEvent.click(favorites().getByRole("button", { name: "Models" }));
    expect(shown()).toEqual(["Models/Old", "Models/Inner.txt"]);
    expect(button("Add the open folder to favorites").disabled).toBe(true);
    fireEvent.doubleClick(row("Models/Old"));
    await act(async () => { fireEvent.click(button("Add the open folder to favorites")); });
    expect(favorites().getAllByRole("button").map((entry) => entry.textContent).filter(Boolean)).toEqual(["Models", "Old"]);
    expect(document.querySelector("[data-drop-folder='Models/Old']")).toBeTruthy();
    setLibraryResult({ assets: rows.filter((entry) => !entry.relativePath.startsWith("Models/Old")) });
    view.rerender(<App />);
    expect(favorites().getByRole<HTMLButtonElement>("button", { name: "Old not found" }).disabled).toBe(true);
    await act(async () => { fireEvent.click(button("Remove Old from favorites")); });
    await act(async () => { fireEvent.click(button("Remove Models from favorites")); });
    expect(screen.queryByRole("navigation", { name: "Favorite folders" })).toBeNull();
  });

  it("compares two selected files side by side, reading one after the other", async () => {
    const two = [
      { ...rows.find((entry) => entry.relativePath === "Bolt.txt")!, tags: ["steel", "m3"], sizeBytes: 900 },
      { ...rows.find((entry) => entry.relativePath === "Clip.txt")!, tags: ["steel"], sizeBytes: 1000 },
    ];
    setLibraryResult({ assets: two });
    let first!: (value: import("./types").PreviewResult) => void;
    const settle = () => act(async () => {});
    actions.previewAsset.mockImplementation((asset: Asset) => asset.name === "Bolt.txt" ? new Promise((done) => { first = done; }) : Promise.resolve({ kind: "text", content: "the clip", mimeType: "text/plain", truncated: false, message: null }));
    render(<App />);
    fireEvent.click(row("Bolt.txt"));
    await settle();
    first({ kind: "text", content: "", mimeType: "text/plain", truncated: false, message: null });
    await settle();
    expect(screen.queryByRole("button", { name: "Compare…" })).toBeNull();
    fireEvent.click(row("Clip.txt"), { metaKey: true });
    actions.previewAsset.mockClear();
    fireEvent.click(button("Compare…"));
    const dialog = within(screen.getByRole("dialog", { name: "Compare two files" }));
    await settle();
    expect(actions.previewAsset).toHaveBeenCalledTimes(1);
    first({ kind: "text", content: "the bolt", mimeType: "text/plain", truncated: false, message: null });
    expect(await dialog.findByText("the clip")).toBeTruthy();
    expect(dialog.getByText("the bolt")).toBeTruthy();
    const side = (name: string) => within(dialog.getByRole("region", { name }));
    expect(side("Bolt.txt").getByText("smaller")).toBeTruthy();
    expect(side("Bolt.txt").getByTitle("Only this one has it").textContent).toContain("m3");
    expect(side("Clip.txt").queryByTitle("Only this one has it")).toBeNull();
    fireEvent.click(side("Clip.txt").getByRole("button", { name: "Show in its folder" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(chosen()).toEqual(["Clip.txt"]);
  });

  it("shows all folders as a tree in the sidebar, which follows the open folder", () => {
    render(<App />);
    expect(screen.queryByRole("tree")).toBeNull();
    fireEvent.click(button("Folders"));
    expect(vi.mocked(useRememberedLayout).mock.lastCall![0].folderTree).toBe(true);
    const names = () => screen.getAllByRole("treeitem").map((item) => item.getAttribute("aria-label"));
    const item = (name: string) => screen.getByRole("treeitem", { name });
    expect(names()).not.toContain("Old");
    // Opening a folder elsewhere unfolds the way to it.
    fireEvent.doubleClick(row("Models"));
    expect(item("Models").getAttribute("aria-selected")).toBe("true");
    fireEvent.doubleClick(row("Models/Old"));
    expect(names()).toContain("Old");
    expect(item("Old").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(item("Models"));
    expect(shown()).toEqual(["Models/Old", "Models/Inner.txt"]);
    item("Models").focus();
    press("ArrowRight");
    expect(document.activeElement).toBe(item("Old"));
    press("ArrowLeft");
    press("ArrowLeft");
    expect(names()).not.toContain("Old");
    press("F10", { shiftKey: true });
    expect(screen.getByRole("menu", { name: "Actions for Models" })).toBeTruthy();
    expect(chosen()).toEqual([]);
  });

  it("leaves these keys to text fields, menus and dialogs", () => {
    render(<App />);
    const search = screen.getByRole("textbox", { name: "Search names and notes" });
    search.focus();
    for (const key of ["a", "ArrowUp", "["]) expect(press(key, { metaKey: true })).toBe(true);
    expect(press("Delete")).toBe(true);
    expect(press("?")).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.contextMenu(row("Bolt.txt"));
    press("Escape");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(chosen()).toEqual(["Bolt.txt"]);
  });

  it("jumps to a name by its first letters, without accents, and goes on from the top", () => {
    render(<App />);
    row("Models").focus();
    press("b");
    expect(focused()).toBe("Bolt.txt");
    press("r");
    expect(focused()).toBe("Bracket.txt");
    // After a pause a new name starts.
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
    press("d");
    later.mockRestore();
    expect(focused()).toBe("Đèn.txt");
    expect(chosen()).toEqual([]);
  });

  it("goes into the list with an arrow key when nothing has the focus", () => {
    render(<App />);
    press("ArrowDown");
    expect(focused()).toBe("Models");
  });

  it("asks before deleting with Delete or Cmd+Backspace, for the whole selection", () => {
    render(<App />);
    fireEvent.click(row("Bolt.txt"));
    fireEvent.click(row("Clip.txt"), { metaKey: true });
    row("Clip.txt").focus();
    expect(press("Delete", { shiftKey: true })).toBe(true);
    expect(press("Backspace")).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    press("Backspace", { metaKey: true });
    expect(within(screen.getByRole("dialog")).getByText("Clip.txt")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByText("Bolt.txt")).toBeTruthy();
    expect(actions.deleteAssets).not.toHaveBeenCalled();
  });

  it("goes to a folder, a file and a tag by typing a part of the name", async () => {
    setLibraryResult({ assets: [...rows.slice(0, -1), item("Part.iges", { tags: ["kind:part"] })] });
    render(<App />);
    const go = (text: string) => {
      press("k", { metaKey: true });
      const box = screen.getByRole("combobox", { name: /^Go to/ });
      expect(document.activeElement).toBe(box);
      fireEvent.change(box, { target: { value: text } });
      press("Enter");
      expect(screen.queryByRole("dialog")).toBeNull();
    };
    go("old");
    expect(shown()).toEqual(["Models/Old/Deep.txt"]);
    go("inner");
    expect([shown(), chosen(), focused()]).toEqual([["Models/Old", "Models/Inner.txt"], ["Models/Inner.txt"], "Models/Inner.txt"]);
    const search = screen.getByRole("textbox", { name: "Search names and notes" });
    search.focus();
    go("kind:");
    expect(shown()).toEqual(["Part.iges"]);
    // The window gave the focus back to the search box; the list takes it from there.
    await waitFor(() => expect(document.activeElement).not.toBe(search));
    press("ArrowDown");
    expect(focused()).toBe("Part.iges");
    press("k", { ctrlKey: true });
    // What was opened before comes first, except the folder that is open.
    expect(screen.getAllByRole("option").map((option) => option.querySelector("span")!.textContent)).toEqual(["kind:part", "Inner.txt", "Models", "Old"]);
    press("Escape");
    expect([screen.queryByRole("dialog"), focused()]).toEqual([null, "Part.iges"]);
  });

  it("runs a command from the Go to window, for the selection too, and offers only what is possible", async () => {
    render(<App />);
    const names = (text: string) => {
      press("k", { metaKey: true });
      fireEvent.change(screen.getByRole("combobox", { name: /^Go to/ }), { target: { value: text } });
      return screen.queryAllByRole("option").map((option) => option.textContent);
    };
    expect(names("move to")).toEqual([]);
    press("Escape");
    expect(names("empty fold")).toEqual(["Find empty foldersCommand"]);
    press("Enter");
    await act(async () => { await new Promise((done) => setTimeout(done)); });
    const dialog = screen.getByRole("dialog", { name: "Empty folders" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    press("Escape");
    fireEvent.click(row("Bolt.txt"));
    expect(names("move to")).toEqual(["Move to a new folderFor Bolt.txt", "Move to another folderFor Bolt.txt"]);
    press("Escape");
    expect(names("bulk")).toEqual([]);
    press("Escape");
  });

  it("opens the menu of the row with Shift+F10 or the menu key, and gives the focus back", () => {
    render(<App />);
    for (const [key, extra] of [["F10", { shiftKey: true }], ["ContextMenu", {}]] as const) {
      row("Bracket.txt").focus();
      press(key, extra);
      const menu = screen.getByRole("menu", { name: "Actions for Bracket.txt" });
      expect(menu.contains(document.activeElement)).toBe(true);
      press("Escape");
      expect(screen.queryByRole("menu")).toBeNull();
      expect([focused(), chosen()]).toEqual(["Bracket.txt", ["Bracket.txt"]]);
    }
    press("F10");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens with Cmd+O or Cmd+Down, goes up again, and shows the folder it came from", () => {
    render(<App />);
    row("Bolt.txt").focus();
    press("o", { ctrlKey: true });
    expect(actions.performAction).toHaveBeenCalledWith(rows[4], "open");
    row("Models").focus();
    press("ArrowDown", { metaKey: true });
    expect(shown()).toEqual(["Models/Old", "Models/Inner.txt"]);
    press("ArrowDown");
    expect(focused()).toBe("Models/Old");
    press("ArrowDown", { metaKey: true });
    expect(shown()).toEqual(["Models/Old/Deep.txt"]);
    press("ArrowUp", { altKey: true });
    expect([focused(), chosen()]).toEqual(["Models/Old", ["Models/Old"]]);
    press("ArrowUp", { metaKey: true });
    expect([focused(), chosen()]).toEqual(["Models", ["Models"]]);
  });

  it("goes back and forward through the folders with their filters, by key, button and mouse", () => {
    render(<App />);
    expect(button("Back").disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Search names and notes" }), { target: { value: "models" } });
    fireEvent.doubleClick(row("Models"));
    fireEvent.doubleClick(row("Models/Old"));
    press("[", { metaKey: true });
    expect(shown()).toEqual(["Models/Old", "Models/Inner.txt"]);
    fireEvent.click(button("Back"), { detail: 1 });
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Search names and notes" }).value).toBe("models");
    expect(chosen()).toEqual(["Models"]);
    expect(button("Back").disabled).toBe(true);
    fireEvent(window, new MouseEvent("mouseup", { button: 4, cancelable: true }));
    press("ArrowRight", { altKey: true });
    expect(shown()).toEqual(["Models/Old/Deep.txt"]);
    expect(button("Forward").disabled).toBe(true);
  });

  it.each([["F5", {}], ["r", { metaKey: true }], ["r", { ctrlKey: true, shiftKey: true }]])("rescans with %s and never lets the web view load the page again", (key, extra) => {
    render(<App />);
    expect(press(key, extra)).toBe(false);
    expect(actions.rescan).toHaveBeenCalledTimes(1);
    press("?");
    expect(press(key, extra)).toBe(false);
    expect(actions.rescan).toHaveBeenCalledTimes(1);
  });

  it("shows the shortcuts with ? or the button and closes them with Escape", () => {
    render(<App />);
    press("?");
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
    press("Escape");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button("Keyboard shortcuts"));
    expect(screen.getByText("Jump to a name by typing its start")).toBeTruthy();
  });

  it("says how much a folder holds", () => {
    render(<App />);
    fireEvent.click(row("Models"));
    expect(within(screen.getByRole("complementary", { name: "Asset details" })).getByText("2.0 KB in 2 files")).toBeTruthy();
  });

  it("goes through the files it can show with the arrow keys in the preview, and ends on the last one shown", async () => {
    render(<App />);
    row("Bolt.txt").focus();
    press(" ");
    const dialog = await screen.findByRole("dialog", { name: "Bolt.txt" });
    expect(within(dialog).getByText("1 of 4")).toBeTruthy();
    expect(button("Previous file").disabled).toBe(true);
    expect(document.activeElement).toBe(dialog);
    press("ArrowLeft");
    press("ArrowRight");
    press("ArrowRight");
    expect(screen.getByRole("dialog", { name: "Clip.txt" })).toBe(dialog);
    expect(chosen()).toEqual(["Clip.txt"]);
    button("Next file").focus();
    fireEvent.click(button("Next file"));
    expect(within(dialog).getByText("4 of 4")).toBeTruthy();
    // The button reached the end; the window keeps the focus and its keys.
    expect(document.activeElement).toBe(dialog);
    press("ArrowLeft");
    press(" ");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(focused()).toBe("Clip.txt");
  });

  it("works the same on cards", async () => {
    render(<App />);
    fireEvent.click(button("Cards"));
    const card = (title: string) => screen.getAllByRole("option").find((entry) => entry.getAttribute("title")?.startsWith(title) || entry.textContent?.includes(title))!;
    card("Bolt.txt").focus();
    press("ArrowRight", { shiftKey: true });
    expect(screen.getAllByRole("option", { selected: true })).toHaveLength(2);
    press("c");
    expect(document.activeElement).toBe(card("Clip.txt"));
    press(" ");
    await screen.findByRole("dialog", { name: "Clip.txt" });
    press("ArrowLeft");
    press("Escape");
    expect(document.activeElement).toBe(card("Bracket.txt"));
  });

  it("opens the library in the folder it was left in and remembers the next one", async () => {
    vi.mocked(lastFolder).mockResolvedValue("Models");
    render(<App />);
    await waitFor(() => expect(shown()).toEqual(["Models/Old", "Models/Inner.txt"]));
    expect(rememberFolder).not.toHaveBeenCalled();
    fireEvent.doubleClick(row("Models/Old"));
    expect(rememberFolder).toHaveBeenLastCalledWith(expect.any(String), "Models/Old");
    fireEvent.click(button("Library"));
    expect(rememberFolder).toHaveBeenLastCalledWith(expect.any(String), "");
    expect(keepFoldersOf).toHaveBeenCalled();
  });

  it("gives way to the folder above when the remembered one is gone, and to a folder opened meanwhile", async () => {
    vi.mocked(lastFolder).mockResolvedValue("Models/Gone/Deeper");
    const first = render(<App />);
    await waitFor(() => expect(shown()).toEqual(["Models/Old", "Models/Inner.txt"]));
    first.unmount();
    let answer = (_: string) => {};
    vi.mocked(lastFolder).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<App />);
    fireEvent.doubleClick(row("Models"));
    await act(async () => answer("Models/Old"));
    expect(shown()).toEqual(["Models/Old", "Models/Inner.txt"]);
  });
});
