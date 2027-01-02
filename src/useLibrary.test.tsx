// @vitest-environment jsdom
import { planRenameUndo, renameTagNotice } from "./renameUndo";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FOCUS_THROTTLE_MS, MIN_GAP_MS } from "./backgroundRefresh";
import { useLibrary } from "./useLibrary";
import { encodeModelMesh } from "./modelMesh";
import type { RefreshClock, StaleRefreshed } from "./useLibrary";
import type { LibraryClient } from "./native";
import type { LibraryFoldersOutcome, LibraryMoveOutcome, LibraryMoveProgress, LibraryMoveResult, MoveFolder } from "./types";
import type { AppTheme, BackupImportPreview, BackupImportResult, LibraryState, RefreshOutcome, RenameApplyResult, RenamePreviewOutcome, ScanProgress, ScanResult, WatchArm } from "./types";
import type { TagUndo } from "./tagUndo";
import type { Asset, BulkTagResult, DuplicateProgress, DuplicatesOutcome, ReconcileResult, ReconcileTally, TrashResult, WatchSignal } from "./types";

const registered: LibraryState = {
  libraries: [{ id: "root1", name: "Library", rootPath: "/selected/library", assetCount: 0, lastScanAt: null }],
  activeLibraryId: "root1",
};
const scanResult: ScanResult = {
  libraryId: "root1", scanId: "unused", assets: [{ id: "path:a.stl", name: "a.stl", relativePath: "a.stl", kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 5, tags: [], status: "untagged", metadataRevision: "rev1", metadataState: "none", metadataId: null }], issues: [], scannedAt: "2026-10-05T12:00:00Z", catalogToken: "token-root1",
};
function client(overrides: Partial<LibraryClient> = {}): LibraryClient {
  return {
    isDesktop: true,
    load: vi.fn().mockResolvedValue(registered), choose: vi.fn().mockResolvedValue(null),
    setTheme: vi.fn(async (theme) => ({ ...registered, theme })),
    activate: vi.fn().mockResolvedValue(registered), remove: vi.fn().mockResolvedValue({ libraries: [], activeLibraryId: null }),
    scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId })), cancelScan: vi.fn().mockResolvedValue(true),
    loadSavedCatalog: vi.fn().mockResolvedValue(null),
    refresh: vi.fn().mockResolvedValue({ status: "unchanged", committed: false, result: null } satisfies RefreshOutcome),
    reconcileMissing: vi.fn(async () => reconciled({ status: "nothing" })),
    watchLibrary: vi.fn().mockResolvedValue({ token: 1, healthy: true, reason: null } satisfies WatchArm),
    unwatchLibrary: vi.fn().mockResolvedValue(undefined),
    editTags: vi.fn(async (_libraryId, _assetId, _revision, addTags) => ({ ...scanResult.assets[0], tags: addTags, metadataId: "new-uuid", metadataRevision: "rev2", metadataState: "valid" as const, status: "ready" as const })),
    editNotes: vi.fn(async (_libraryId, _assetId, _revision, notes) => ({ ...scanResult.assets[0], notes: notes || undefined, metadataId: "new-uuid", metadataRevision: "rev-notes", metadataState: "valid" as const, status: "ready" as const })),
    bulkEditTags: vi.fn().mockResolvedValue({ assets: [], error: null }),
    changeTags: vi.fn().mockResolvedValue({ assets: [], error: null }),
    changeNotes: vi.fn().mockResolvedValue({ assets: [], error: null }),
    saveSearch: vi.fn().mockResolvedValue(registered), deleteSearch: vi.fn().mockResolvedValue(registered),
    setCategoryPinned: vi.fn().mockResolvedValue(registered), renamePinnedCategory: vi.fn().mockResolvedValue(registered),
    performAction: vi.fn().mockResolvedValue(undefined),
    dragOut: vi.fn(async () => true), copyFiles: vi.fn().mockResolvedValue(undefined), listPrograms: vi.fn().mockResolvedValue([]), openWith: vi.fn().mockResolvedValue(undefined), chooseProgram: vi.fn().mockResolvedValue(false),
    validateMetadata: vi.fn().mockResolvedValue({ libraryId: "root1", assetsChecked: 1, issues: [], validatedAt: "2026-10-06T00:00:00Z" }),
    exportMetadata: vi.fn().mockResolvedValue(null),
    getReconnectTargets: vi.fn().mockResolvedValue([]),
    reconnectAsset: vi.fn().mockResolvedValue({ ...scanResult, scanId: "repair" }),
    removeMissingEntry: vi.fn().mockResolvedValue({ ...scanResult, scanId: "removal", assets: [] }),
    findDuplicates: vi.fn().mockResolvedValue({ status: "cancelled" }),
    deleteAssets: vi.fn().mockResolvedValue({ completedIds: ["path:a.stl"], error: null }),
    undoDelete: vi.fn().mockResolvedValue({ restored: [], notRestored: [], withoutTags: [], error: null }),
    renameAssets: vi.fn().mockRejectedValue(new Error("no rename in this test")), moveAssets: vi.fn().mockRejectedValue(new Error("no move in this test")), createFolder: vi.fn().mockRejectedValue(new Error("no new folder in this test")),
    listMoveFolders: vi.fn().mockResolvedValue({ status: "cancelled" }), createMoveFolder: vi.fn().mockResolvedValue({ id: "path:New", name: "New", relativePath: "New" }), moveToLibrary: vi.fn().mockResolvedValue({ status: "cancelled" }), undoLibraryMove: vi.fn().mockResolvedValue({ status: "cancelled" }),
    chooseFiles: vi.fn().mockResolvedValue(null), pasteFiles: vi.fn().mockResolvedValue(null), waitForUnpacking: vi.fn().mockResolvedValue("z1"), previewDrop: vi.fn().mockResolvedValue({ status: "cancelled" }), addDropped: vi.fn().mockResolvedValue({ status: "cancelled" }),
    previewAsset: vi.fn().mockResolvedValue({ kind: "text", content: "preview", mimeType: "text/plain", truncated: false, message: null }),
    previewModel: vi.fn().mockResolvedValue(encodeModelMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2])),
    previewModelThumbnail: vi.fn().mockResolvedValue(encodeModelMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2])),
    previewPdf: vi.fn().mockResolvedValue(new ArrayBuffer(8)),
    zipNames: vi.fn().mockResolvedValue([]),
    previewModelFacts: vi.fn().mockResolvedValue({}),
    previewPrint: vi.fn().mockResolvedValue({ materials: [] }),
    fileSource: vi.fn().mockResolvedValue(null),
    previewZip: vi.fn().mockResolvedValue({ entries: [], protected: false }),
    previewZipItem: vi.fn().mockResolvedValue({ kind: "text", content: "hello", mimeType: "text/plain", truncated: false, message: null }),
    previewZipModel: vi.fn().mockResolvedValue(encodeModelMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2])),
    previewDocument: vi.fn().mockResolvedValue({ kind: "text", blocks: [], truncated: false, picturesLeftOut: 0 }),
    prepareVideo: vi.fn().mockResolvedValue({ kind: "playable", url: "tam-media://localhost/abc", mimeType: "video/mp4", sounds: [] }),
    loadSubtitles: vi.fn().mockResolvedValue({ tracks: [], failed: [], inside: { tracks: [], pictures: 0, unsupported: 0 } }),
    loadInsideSubtitles: vi.fn().mockResolvedValue({ kind: "stopped" }),
    loadSavedThumbnail: vi.fn().mockResolvedValue(null), saveThumbnail: vi.fn().mockResolvedValue(true),
    prepareVideoThumbnail: vi.fn().mockResolvedValue({ kind: "playable", url: "tam-media://localhost/thumb", mimeType: "video/mp4", sounds: [] }),
    previewTagRename: vi.fn().mockResolvedValue({ status: "cancelled" } satisfies RenamePreviewOutcome),
    applyTagRename: vi.fn().mockResolvedValue({
      previewId: "preview-1", libraryId: "root1", mapping: { mode: "exact", source: "old", destination: "new" },
      committed: [], failed: [], unattempted: [], failingSidecar: null, skipped: [], uninspectable: [],
      savedSearches: [], error: null, outcome: "complete", queryMigrated: true,
    } satisfies RenameApplyResult),
    previewBackupImport: vi.fn().mockResolvedValue(null),
    applyBackupImport: vi.fn(async (libraryId) => ({ libraryId, written: [], failed: [], unattempted: [], failingSidecar: null, error: null, undoId: null, settings: { searches: 0, categories: 0, left: false }, libraryState: null })),
    undoBackupImport: vi.fn(async (libraryId) => ({ libraryId, undone: [], leftAlone: [], notUndone: [], error: null, settings: { searches: 0, categories: 0, left: false }, keptSearches: [], libraryState: null })),
    setUsageConsent: vi.fn().mockResolvedValue({ status: "saved", usage: { available: true, consent: "declined", saved: true } }),
    trackUsage: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}
const noItems: ReconcileTally = { count: 0, first: null };
function tally(count: number, path: string, to?: string): ReconcileTally {
  return { count, first: to === undefined ? { path } : { path, to } };
}
function reconciled(overrides: Partial<ReconcileResult> = {}): ReconcileResult {
  return { status: "done", moved: noItems, removed: noItems, restored: noItems, failedWrites: noItems, failedCopies: noItems, ...overrides };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
afterEach(cleanup);

describe("app theme preference", () => {
  it("defaults legacy settings to workshop", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.theme).toBe("workshop");
  });
  it("loads stored theme without an active library", async () => {
    const api = client({ load: vi.fn().mockResolvedValue({ libraries: [], activeLibraryId: null, theme: "midnight" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.theme).toBe("midnight");
    expect(api.scan).not.toHaveBeenCalled();
  });
  it("loads stored Aurora without an active library", async () => {
    const api = client({ load: vi.fn().mockResolvedValue({ libraries: [], activeLibraryId: null, theme: "aurora" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.theme).toBe("aurora");
    expect(api.scan).not.toHaveBeenCalled();
  });
  it("commits Aurora while preserving catalog and unknown library state", async () => {
    const aurora: AppTheme = "aurora";
    const searches = [{ id: "s1", libraryId: "root1", name: "Saved", filters: { query: "favorite", view: "all" as const, matchMode: "all" as const, kind: "all" as const } }];
    const extension = { source: "future-settings" };
    const initialState = { ...registered, savedSearches: searches, extension };
    const api = client({
      load: vi.fn().mockResolvedValue(initialState),
      setTheme: vi.fn().mockResolvedValue({ ...registered, theme: aurora }),
    });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    const rows = result.current.assets;
    const library = result.current.library;

    await act(async () => { expect(await result.current.setTheme(aurora)).toBe(true); });

    expect(api.setTheme).toHaveBeenCalledOnce();
    expect(api.setTheme).toHaveBeenCalledWith(aurora);
    expect(result.current.theme).toBe(aurora);
    expect(result.current.assets).toBe(rows);
    expect(result.current.library).toBe(library);
    expect(result.current.savedSearches).toEqual(searches);
    expect(result.current.state).toMatchObject({ extension });
    expect(api.scan).toHaveBeenCalledTimes(1);
    expect(api.choose).not.toHaveBeenCalled();
    expect(api.activate).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
    expect(api.editTags).not.toHaveBeenCalled();
    expect(api.bulkEditTags).not.toHaveBeenCalled();
    expect(api.deleteAssets).not.toHaveBeenCalled();
    expect(api.exportMetadata).not.toHaveBeenCalled();
  });
  it("rejects Aurora neutrally while a different native action owns operation lock", async () => {
    const aurora: AppTheme = "aurora";
    const pending = deferred<void>();
    const api = client({ setTheme: vi.fn(), performAction: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let action!: Promise<boolean>;
    act(() => { action = result.current.performAction(result.current.assets[0], "open"); });
    expect(result.current.actionBusy).toBe(true);

    await act(async () => {
      expect(await result.current.setTheme(aurora)).toBe(false);
    });

    expect(result.current.theme).toBe("workshop");
    expect(result.current.error).toBeNull();
    expect(api.setTheme).not.toHaveBeenCalled();
    await act(async () => { pending.resolve(); await action; });
    expect(result.current.actionBusy).toBe(false);
  });
  it("commits theme without rescanning or replacing catalog settings", async () => {
    const setTheme = vi.fn().mockResolvedValue({ ...registered, theme: "coral" });
    const searches = [{ id: "s1", libraryId: "root1", name: "Saved", filters: { query: "favorite", view: "all" as const, matchMode: "all" as const, kind: "all" as const } }];
    const api = client({ load: vi.fn().mockResolvedValue({ ...registered, savedSearches: searches }), setTheme });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    const rows = result.current.assets;
    const library = result.current.library;
    expect(result.current.setTheme).toBeTypeOf("function");
    await act(async () => { expect(await result.current.setTheme("coral")).toBe(true); });
    expect(setTheme).toHaveBeenCalledWith("coral");
    expect(result.current.theme).toBe("coral");
    expect(result.current.assets).toBe(rows);
    expect(result.current.library).toBe(library);
    expect(result.current.savedSearches).toEqual(searches);
    expect(api.scan).toHaveBeenCalledTimes(1);
  });
  it("saves theme without a library and holds other mutations while pending", async () => {
    const pending = deferred<LibraryState>();
    const setTheme = vi.fn(() => pending.promise);
    const api = client({ load: vi.fn().mockResolvedValue({ libraries: [], activeLibraryId: null }), setTheme });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.setTheme).toBeTypeOf("function");
    let saved!: Promise<boolean>;
    act(() => { saved = result.current.setTheme("midnight"); });
    expect(result.current.savingTheme).toBe(true);
    expect(result.current.theme).toBe("workshop");
    await act(async () => { expect(await result.current.setTheme("mint")).toBe(false); await result.current.chooseLibrary(); });
    expect(setTheme).toHaveBeenCalledTimes(1);
    expect(api.choose).not.toHaveBeenCalled();
    await act(async () => { pending.resolve({ libraries: [], activeLibraryId: null, theme: "midnight" }); await saved; });
    expect(result.current.theme).toBe("midnight");
    expect(result.current.savingTheme).toBe(false);
  });
  it("preserves committed theme when Aurora persistence fails", async () => {
    const aurora: AppTheme = "aurora";
    const failure = { message: "Settings write failed", path: null, details: "injected" };
    const api = client({ setTheme: vi.fn().mockRejectedValue(failure) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { expect(await result.current.setTheme(aurora)).toBe(false); });

    expect(result.current.theme).toBe("workshop");
    expect(result.current.error).toEqual(failure);
    expect(result.current.savingTheme).toBe(false);
  });
  it("preserves committed theme when persistence fails", async () => {
    const failure = { message: "Settings write failed", path: null, details: "injected" };
    const api = client({ setTheme: vi.fn().mockRejectedValue(failure) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.setTheme).toBeTypeOf("function");
    await act(async () => { expect(await result.current.setTheme("coral")).toBe(false); });
    expect(result.current.theme).toBe("workshop");
    expect(result.current.error).toEqual(failure);
    expect(result.current.savingTheme).toBe(false);
  });
  it("rejects theme responses that change active library", async () => {
    const api = client({ setTheme: vi.fn().mockResolvedValue({ ...registered, activeLibraryId: null, theme: "mint" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.setTheme).toBeTypeOf("function");
    await act(async () => { expect(await result.current.setTheme("mint")).toBe(false); });
    expect(result.current.theme).toBe("workshop");
    expect(result.current.library?.id).toBe("root1");
    expect(result.current.error?.details).toContain("Theme response");
  });
  it("never invokes theme settings from browser or while loading", async () => {
    const load = deferred<LibraryState>();
    const api = client({ load: vi.fn(() => load.promise), setTheme: vi.fn() });
    const { result, unmount } = renderHook(() => useLibrary(api));
    expect(result.current.setTheme).toBeTypeOf("function");
    await act(async () => { expect(await result.current.setTheme("mint")).toBe(false); });
    expect(api.setTheme).not.toHaveBeenCalled();
    unmount();
    const browser = client({ isDesktop: false, setTheme: vi.fn() });
    const hook = renderHook(() => useLibrary(browser));
    await act(async () => { expect(await hook.result.current.setTheme("mint")).toBe(false); });
    expect(browser.setTheme).not.toHaveBeenCalled();
  });
  it("blocks theme persistence while scan is pending", async () => {
    const pending = deferred<ScanResult>();
    const api = client({ scan: vi.fn(() => pending.promise), setTheme: vi.fn() });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.scanning).toBe(true);
    await act(async () => { expect(await result.current.setTheme("mint")).toBe(false); });
    expect(api.setTheme).not.toHaveBeenCalled();
  });
  it("ignores pending theme result after unmount", async () => {
    const pending = deferred<LibraryState>();
    const api = client({ setTheme: vi.fn(() => pending.promise) });
    const { result, unmount } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.setTheme).toBeTypeOf("function");
    let saved!: Promise<boolean>;
    act(() => { saved = result.current.setTheme("coral"); });
    unmount();
    pending.resolve({ ...registered, theme: "coral" });
    expect(await saved).toBe(false);
    expect(result.current.theme).toBe("workshop");
  });
});

describe("native library lifecycle", () => {
  it("does not invoke native filesystem from browser", async () => {
    const api = client({ isDesktop: false });
    const { result } = renderHook(() => useLibrary(api));
    expect(result.current.isDesktop).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(api.load).not.toHaveBeenCalled();
    await act(() => result.current.chooseLibrary());
    expect(api.choose).not.toHaveBeenCalled();
  });
  it("loads persisted active library and scans it", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    expect(result.current.library?.id).toBe("root1");
    expect(result.current.library?.assetCount).toBe(1);
    expect(result.current.library?.lastScanAt).toBe(scanResult.scannedAt);
  });
  it("picker cancellation leaves existing library untouched", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(() => result.current.chooseLibrary());
    expect(result.current.assets).toHaveLength(1);
    expect(result.current.library?.id).toBe("root1");
  });
  it("shows startup error rather than treating malformed settings as empty", async () => {
    const api = client({ load: vi.fn().mockRejectedValue({ message: "Settings unreadable", path: "/app/settings.json", details: "invalid JSON" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toEqual({ message: "Settings unreadable", path: "/app/settings.json", details: "invalid JSON" });
  });
  it("cancels the active scan, discards partial results and ignores its late completion", async () => {
    const pending = deferred<ScanResult>();
    const api = client({ scan: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.scanning).toBe(true));
    await act(async () => { expect(await result.current.cancelScan()).toBe(true); });
    expect(api.cancelScan).toHaveBeenCalledWith("root1", expect.any(String));
    expect(result.current.scanning).toBe(false);
    expect(result.current.scanStopped).toBe(true);
    expect(result.current.assets).toEqual([]);
    await act(async () => { pending.resolve(scanResult); });
    expect(result.current.assets).toEqual([]);
    expect(result.current.scanning).toBe(false);
  });
  it("ignores late progress and cancellation errors after a new library is chosen", async () => {
    const oldScan = deferred<ScanResult>();
    const cancellation = deferred<boolean>();
    let report!: (value: ScanProgress) => void;
    let oldId = "";
    const otherState = { libraries: [...registered.libraries, { ...registered.libraries[0], id: "root2" }], activeLibraryId: "root2" };
    const api = client({
      scan: vi.fn((libraryId, scanId, progress) => {
        if (libraryId === "root1") { report = progress; oldId = scanId; return oldScan.promise; }
        return Promise.resolve({ ...scanResult, libraryId, scanId });
      }),
      cancelScan: vi.fn(() => cancellation.promise),
      choose: vi.fn().mockResolvedValue(otherState),
    });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.scanning).toBe(true));
    let stop!: Promise<boolean>;
    act(() => { stop = result.current.cancelScan(); });
    await act(() => result.current.chooseLibrary());
    await waitFor(() => expect(result.current.library?.id).toBe("root2"));
    act(() => report({ libraryId: "root1", scanId: oldId, visited: 99999 }));
    await act(async () => { cancellation.reject(new Error("old cancel failed")); await stop; oldScan.resolve(scanResult); });
    expect(result.current.error).toBeNull();
    expect(result.current.library?.id).toBe("root2");
    expect(result.current.progress).not.toBe(99999);
  });
  it("cancels native scan on unmount", async () => {
    const api = client({ scan: vi.fn(() => new Promise<ScanResult>(() => {})) });
    const { result, unmount } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.scanning).toBe(true));
    unmount();
    expect(api.cancelScan).toHaveBeenCalledWith("root1", expect.any(String));
  });
  it("deletes confirmed assets through the native command and applies the fresh scan", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.deleteAssets(result.current.assets)).toBe(true); });
    expect(api.deleteAssets).toHaveBeenCalledWith("root1", [{ assetId: "path:a.stl", expectedRevision: "rev1" }]);
    expect(result.current.assets).toEqual([]);
    expect(result.current.deleting).toBe(false);
  });
  it("refuses to delete the library root or blocked rows without calling native", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => {
      expect(await result.current.deleteAssets([{ ...result.current.assets[0], relativePath: "." }])).toBe("nothing-moved");
      expect(await result.current.deleteAssets([{ ...result.current.assets[0], metadataState: "blocked" }])).toBe("nothing-moved");
      expect(await result.current.deleteAssets([{ ...result.current.assets[0], status: "missing" }])).toBe("nothing-moved");
    });
    expect(api.deleteAssets).not.toHaveBeenCalled();
  });
  it("applies completed trash targets even when a later target fails", async () => {
    const second = { ...scanResult.assets[0], id: "path:b.stl", name: "b.stl", relativePath: "b.stl" };
    const api = client({
      scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [scanResult.assets[0], second] })),
      deleteAssets: vi.fn().mockResolvedValue({ completedIds: ["path:a.stl"], error: { message: "1 of 2 items moved to Trash", path: "b.stl", details: "denied" } }),
    });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(2));
    await act(async () => { expect(await result.current.deleteAssets(result.current.assets)).toBe(false); });
    expect(result.current.assets.map((asset) => asset.id)).toEqual(["path:b.stl"]);
    expect(result.current.error?.message).toContain("1 of 2 items moved to Trash / Recycle Bin.");
  });
  it("does not claim that nothing moved when native can't be sure", async () => {
    const api = client({ deleteAssets: vi.fn().mockResolvedValue({ completedIds: [], error: { message: "Could not move asset", path: null, details: null }, maybeMoved: true }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.deleteAssets(result.current.assets)).toBe(false); });
    expect(result.current.error?.message).toBe("Some items may be in Trash / Recycle Bin. Could not move asset");
  });
  it("drops cached descendants when their selected parent is trashed", async () => {
    const folder = { ...scanResult.assets[0], id: "path:Folder", name: "Folder", relativePath: "Folder", kind: "folder" as const };
    const child = { ...scanResult.assets[0], id: "path:Folder/a.stl", relativePath: "Folder/a.stl" };
    const api = client({
      scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [folder, child] })),
      deleteAssets: vi.fn().mockResolvedValue({ completedIds: [folder.id], error: null }),
    });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(2));
    await act(async () => { expect(await result.current.deleteAssets([folder])).toBe(true); });
    expect(result.current.assets).toEqual([]);
  });
  it("ignores stale scan results after library removal", async () => {
    const pending = deferred<ScanResult>();
    const api = client({ scan: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.scanning).toBe(true));
    await act(() => result.current.removeLibrary("root1"));
    await act(async () => pending.resolve(scanResult));
    expect(result.current.library).toBeNull();
    expect(result.current.assets).toEqual([]);
  });
  it("ignores progress from another scan", async () => {
    let report!: (progress: ScanProgress) => void;
    let requestId = "";
    const pending = deferred<ScanResult>();
    const api = client({ scan: vi.fn((_libraryId, scanId, onProgress) => { report = onProgress; requestId = scanId; return pending.promise; }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.scanning).toBe(true));
    act(() => report({ libraryId: "root1", scanId: "old", visited: 999 }));
    expect(result.current.progress).toBe(0);
    act(() => report({ libraryId: "root1", scanId: requestId, visited: 128 }));
    expect(result.current.progress).toBe(128);
    await act(async () => pending.resolve({ ...scanResult, scanId: requestId }));
  });
  it("discards rows when rescan fails instead of presenting stale data as current", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    api.scan = vi.fn().mockRejectedValue({ message: "Library unavailable", path: "/selected/library", details: "not found" });
    await act(() => result.current.rescan());
    expect(result.current.assets).toEqual([]);
    expect(result.current.error?.message).toBe("Library unavailable");
    expect(result.current.scanning).toBe(false);
  });
  it("keeps the newer library when previous scan finishes later", async () => {
    const previous = deferred<ScanResult>();
    const nextState: LibraryState = { libraries: [...registered.libraries, { ...registered.libraries[0], id: "root2", name: "Second" }], activeLibraryId: "root2" };
    const api = client({
      activate: vi.fn().mockResolvedValue(nextState),
      scan: vi.fn((libraryId, scanId) => libraryId === "root1" ? previous.promise : Promise.resolve({ ...scanResult, libraryId, scanId, assets: [{ ...scanResult.assets[0], name: "new.stl" }] })),
    });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.scanning).toBe(true));
    await act(() => result.current.activateLibrary("root2"));
    await waitFor(() => expect(result.current.assets[0]?.name).toBe("new.stl"));
    await act(async () => previous.resolve(scanResult));
    expect(result.current.library?.id).toBe("root2");
    expect(result.current.assets[0].name).toBe("new.stl");
  });
  it("rejects mismatched response identifiers", async () => {
    const api = client({ scan: vi.fn().mockResolvedValue(scanResult) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.assets).toEqual([]);
    expect(result.current.scanning).toBe(false);
  });
  it("does not launch duplicate pickers while registration operation is pending", async () => {
    const pending = deferred<LibraryState | null>();
    const api = client({ choose: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let first!: Promise<void>;
    act(() => { first = result.current.chooseLibrary(); });
    await act(() => result.current.chooseLibrary());
    expect(api.choose).toHaveBeenCalledOnce();
    await act(async () => { pending.resolve(null); await first; });
  });
  it("applies confirmed tag result with revision and durable metadata identity", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.editTags(result.current.assets[0], ["category:animal"], [])).toBe(true); });
    expect(api.editTags).toHaveBeenCalledWith("root1", "path:a.stl", "rev1", ["category:animal"], []);
    expect(result.current.assets[0].tags).toEqual(["category:animal"]);
    expect(result.current.assets[0].metadataId).toBe("new-uuid");
  });
  it("applies notes only from a committed backend row and forwards revision", async () => {
    const initial = { ...scanResult.assets[0], notes: "old" };
    const committed = { ...initial, notes: " exact note ", metadataRevision: "rev-notes" };
    const api = client({ scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [initial] })), editNotes: vi.fn().mockResolvedValue(committed) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets[0].notes).toBe("old"));
    await act(async () => { expect(await result.current.editNotes(result.current.assets[0], " exact note ")).toBe(true); });
    expect(api.editNotes).toHaveBeenCalledWith("root1", "path:a.stl", "rev1", " exact note ");
    expect(result.current.assets[0]).toEqual(committed);
    expect(result.current.editingNotesAssetId).toBeNull();
  });
  it("holds shared metadata operation lock while notes save is pending", async () => {
    const pending = deferred<ScanResult["assets"][number]>();
    const initial = { ...scanResult.assets[0], notes: "old" };
    const api = client({ scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [initial] })), editNotes: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets[0].notes).toBe("old"));
    let saving!: Promise<boolean | StaleRefreshed>;
    act(() => { saving = result.current.editNotes(result.current.assets[0], "new"); });
    expect(result.current.editingNotesAssetId).toBe("path:a.stl");
    await act(async () => { expect(await result.current.editTags(result.current.assets[0], ["favorite"], [])).toBe(false); await result.current.chooseLibrary(); });
    expect(api.editTags).not.toHaveBeenCalled();
    expect(api.choose).not.toHaveBeenCalled();
    expect(result.current.assets[0].notes).toBe("old");
    await act(async () => { pending.resolve({ ...initial, notes: "new" }); await saving; });
    expect(result.current.assets[0].notes).toBe("new");
    expect(result.current.editingNotesAssetId).toBeNull();
  });
  it("retains notes on failure and rejects missing or blocked rows", async () => {
    const initial = { ...scanResult.assets[0], notes: "old" };
    const api = client({ scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [initial] })), editNotes: vi.fn().mockRejectedValue({ message: "Metadata changed", path: "/library/.asset-tags.json", details: "Rescan" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets[0].notes).toBe("old"));
    await act(async () => { expect(await result.current.editNotes(result.current.assets[0], "new")).toBe(false); });
    expect(result.current.assets[0].notes).toBe("old");
    await act(async () => {
      expect(await result.current.editNotes({ ...initial, status: "missing" }, "x")).toBe(false);
      expect(await result.current.editNotes({ ...initial, metadataState: "blocked" }, "x")).toBe(false);
    });
    expect(api.editNotes).toHaveBeenCalledTimes(1);
  });
  it("reports a saved note with the rows before and after, and gives the old one back", async () => {
    const initial = { ...scanResult.assets[0], notes: "old" };
    const saved = { ...initial, notes: "new", metadataRevision: "rev2" };
    const back = { ...initial, metadataRevision: "rev3" };
    const editNotes = vi.fn().mockResolvedValueOnce(saved).mockResolvedValueOnce(back);
    const api = client({ scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [initial] })), editNotes });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets[0].notes).toBe("old"));
    const onSaved = vi.fn();
    await act(async () => { await result.current.editNotes(result.current.assets[0], "new", "old", onSaved); });
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(initial, saved);
    await act(async () => { expect(await result.current.restoreNotes(result.current.assets[0], "old")).toEqual({ status: "done" }); });
    expect(editNotes).toHaveBeenLastCalledWith("root1", "path:a.stl", "rev2", "old");
    expect(result.current.assets[0]).toEqual(back);
    expect(result.current.editingNotesAssetId).toBeNull();
  });
  it("hands a refused restore to the caller, and updates the list first when the row was stale", async () => {
    const initial = { ...scanResult.assets[0], notes: "new" };
    const fresh = { ...initial, tags: ["synced"], metadataRevision: "rev9" };
    const full = { message: "Could not write metadata", path: "/library/.asset-tags.json", details: "Disk is full" };
    const editNotes = vi.fn().mockRejectedValueOnce(full).mockRejectedValueOnce({ message: "Metadata changed since scan; rescan before editing", path: null, details: null });
    const refresh = vi.fn(async (libraryId: string, scanId: string) => ({ status: "changed" as const, committed: true, result: { ...scanResult, libraryId, scanId, assets: [fresh] } }));
    const api = client({ scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [initial] })), editNotes, refresh: refresh as unknown as LibraryClient["refresh"] });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets[0].notes).toBe("new"));
    refresh.mockClear();
    await act(async () => { expect(await result.current.restoreNotes(result.current.assets[0], "old")).toEqual({ status: "refused", error: full }); });
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => { expect(await result.current.restoreNotes(result.current.assets[0], "old")).toEqual({ status: "refused", error: { message: "This item changed outside the app. The list is updated; try again.", path: null, details: null } }); });
    expect(refresh).toHaveBeenCalledOnce();
    expect(result.current.assets[0]).toEqual(fresh);
    expect(result.current.error).toBeNull();
    await act(async () => { expect(await result.current.restoreNotes({ ...fresh, status: "missing" }, "old")).toEqual({ status: "unavailable" }); });
  });
  it("ignores pending notes completion after unmount", async () => {
    const pending = deferred<ScanResult["assets"][number]>();
    const initial = { ...scanResult.assets[0], notes: "old" };
    const api = client({ scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [initial] })), editNotes: vi.fn(() => pending.promise) });
    const { result, unmount } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets[0].notes).toBe("old"));
    let editing!: Promise<boolean | StaleRefreshed>;
    act(() => { editing = result.current.editNotes(result.current.assets[0], "new"); });
    unmount();
    await act(async () => { pending.resolve({ ...initial, notes: "new" }); expect(await editing).toBe(false); });
  });

  it("retains tags and shows error if backend edit fails", async () => {
    const api = client({ editTags: vi.fn().mockRejectedValue({ message: "Metadata changed", path: "/selected/.asset-tags.json", details: "Rescan first" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.editTags(result.current.assets[0], ["favorite"], [])).toBe(false); });
    expect(result.current.assets[0].tags).toEqual([]);
    expect(result.current.error?.message).toBe("Metadata changed");
  });
  it("blocks missing or malformed metadata rows without native writes", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => {
      expect(await result.current.editTags({ ...result.current.assets[0], status: "missing" }, ["favorite"], [])).toBe(false);
      expect(await result.current.editTags({ ...result.current.assets[0], metadataState: "blocked" }, ["favorite"], [])).toBe(false);
    });
    expect(api.editTags).not.toHaveBeenCalled();
  });
  it("does not optimistically mutate tags or launch concurrent registration during edit", async () => {
    const pending = deferred<ScanResult["assets"][number]>();
    const api = client({ editTags: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let edit!: Promise<boolean>;
    act(() => { edit = result.current.editTags(result.current.assets[0], ["favorite"], []); });
    expect(result.current.editingAssetId).toBe("path:a.stl");
    expect(result.current.assets[0].tags).toEqual([]);
    await act(() => result.current.chooseLibrary());
    expect(api.choose).not.toHaveBeenCalled();
    await act(async () => { pending.resolve({ ...scanResult.assets[0], tags: ["favorite"] }); await edit; });
    expect(result.current.assets[0].tags).toEqual(["favorite"]);
    expect(result.current.editingAssetId).toBeNull();
  });
  it("blocks tag edits while scan is in progress", async () => {
    const pending = deferred<ScanResult>();
    const api = client({ scan: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.scanning).toBe(true));
    await act(async () => { expect(await result.current.editTags(scanResult.assets[0], ["favorite"], [])).toBe(false); });
    expect(api.editTags).not.toHaveBeenCalled();
  });
  it("ignores pending edit completion after unmount", async () => {
    const pending = deferred<ScanResult["assets"][number]>();
    const api = client({ editTags: vi.fn(() => pending.promise) });
    const { result, unmount } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let edit!: Promise<boolean>;
    act(() => { edit = result.current.editTags(result.current.assets[0], ["favorite"], []); });
    unmount();
    await act(async () => { pending.resolve({ ...scanResult.assets[0], tags: ["favorite"] }); expect(await edit).toBe(false); });
  });
  it("rejects mismatched tag response without replacing another row", async () => {
    const api = client({ editTags: vi.fn().mockResolvedValue({ ...scanResult.assets[0], id: "path:other.stl" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.editTags(result.current.assets[0], ["favorite"], [])).toBe(false); });
    expect(result.current.assets[0].id).toBe("path:a.stl");
    expect(result.current.error?.details).toContain("Metadata response did not match");
  });
  it("applies committed bulk rows while preserving explicit partial failure", async () => {
    const committed = { ...scanResult.assets[0], tags: ["favorite"], metadataRevision: "rev2" };
    const api = client({ bulkEditTags: vi.fn().mockResolvedValue({ assets: [committed], error: { message: "Only some changes saved", path: "/second/.asset-tags.json", details: "Write denied" } }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.bulkEditTags(result.current.assets, ["favorite"], [])).toBe(false); });
    expect(result.current.assets[0].tags).toEqual(["favorite"]);
    expect(result.current.error?.message).toBe("Only some changes saved");
    expect(api.bulkEditTags).toHaveBeenCalledWith("root1", [{ assetId: "path:a.stl", expectedRevision: "rev1" }], ["favorite"], []);
  });
  it("rejects blocked selection before bulk command rather than silently skipping rows", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.bulkEditTags([{ ...result.current.assets[0], metadataState: "blocked" }], ["favorite"], [])).toBe(false); });
    expect(api.bulkEditTags).not.toHaveBeenCalled();
  });
  it("saves search preferences without rescanning or clearing catalog selection data", async () => {
    const filters = { query: 'category:animal "猫"', view: "all" as const, matchMode: "any" as const, kind: "folder" as const };
    const next = { ...registered, savedSearches: [{ id: "search1", libraryId: "root1", name: "Animals", filters }] };
    const api = client({ saveSearch: vi.fn().mockResolvedValue(next) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.saveSearch("Animals", filters)).toBe(true); });
    expect(result.current.savedSearches).toEqual(next.savedSearches);
    expect(result.current.assets).toHaveLength(1);
    expect(api.scan).toHaveBeenCalledTimes(1);
    expect(api.saveSearch).toHaveBeenCalledWith("root1", "Animals", filters, null);
  });
  it("keeps existing searches if preferences write fails", async () => {
    const api = client({ saveSearch: vi.fn().mockRejectedValue({ message: "Settings write failed", path: "/app/settings.json", details: "Denied" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.saveSearch("Search", { query: "", view: "all", matchMode: "all", kind: "all" })).toBe(false); });
    expect(result.current.savedSearches).toEqual([]);
    expect(result.current.assets).toHaveLength(1);
    expect(result.current.error?.message).toBe("Settings write failed");
  });
  it("deletes saved search registration without rescanning assets", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.deleteSearch("search1")).toBe(true); });
    expect(api.deleteSearch).toHaveBeenCalledWith("root1", "search1");
    expect(api.scan).toHaveBeenCalledTimes(1);
  });
  it("locks registration and single edits while bulk request is pending", async () => {
    const pending = deferred<{ assets: typeof scanResult.assets; error: null }>();
    const api = client({ bulkEditTags: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let bulk!: Promise<boolean | StaleRefreshed>;
    act(() => { bulk = result.current.bulkEditTags(result.current.assets, ["favorite"], []); });
    expect(result.current.bulkEditing).toBe(true);
    await act(() => result.current.chooseLibrary());
    await act(async () => { expect(await result.current.editTags(result.current.assets[0], ["favorite"], [])).toBe(false); });
    expect(api.choose).not.toHaveBeenCalled();
    expect(api.editTags).not.toHaveBeenCalled();
    await act(async () => { pending.resolve({ assets: [{ ...scanResult.assets[0], tags: ["favorite"] }], error: null }); expect(await bulk).toBe(true); });
    expect(result.current.bulkEditing).toBe(false);
  });
  it("ignores saved-search completion after unmount", async () => {
    const pending = deferred<LibraryState>();
    const api = client({ saveSearch: vi.fn(() => pending.promise) });
    const { result, unmount } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let save!: Promise<boolean>;
    act(() => { save = result.current.saveSearch("Search", { query: "", view: "all", matchMode: "all", kind: "all" }); });
    unmount();
    await act(async () => { pending.resolve(registered); expect(await save).toBe(false); });
  });
  it("dispatches native actions by approved asset ID and safe enum", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.performAction(result.current.assets[0], "reveal")).toBe(true); });
    expect(api.performAction).toHaveBeenCalledWith("root1", "path:a.stl", "reveal");
    await act(async () => { expect(await result.current.performAction({ ...result.current.assets[0], status: "missing" }, "open")).toBe(false); });
    expect(api.performAction).toHaveBeenCalledTimes(1);
  });
  it("stores fresh validation without clearing scanned assets", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.validateMetadata()).toBe(true); });
    expect(result.current.validation?.assetsChecked).toBe(1);
    expect(result.current.assets).toHaveLength(1);
    expect(api.scan).toHaveBeenCalledTimes(1);
  });
  it("export cancellation is neutral and clears old success result", async () => {
    const api = client({ exportMetadata: vi.fn().mockResolvedValueOnce({ path: "/chosen/backup.json", assetCount: 1 }).mockResolvedValueOnce(null) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.exportMetadata()).toBe(true); });
    expect(result.current.exportResult?.path).toBe("/chosen/backup.json");
    await act(async () => { expect(await result.current.exportMetadata()).toBe(false); });
    expect(result.current.exportResult).toBeNull();
    expect(result.current.error).toBeNull();
  });
  it("requests reconnect choices only for valid missing metadata", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    const missing = { ...result.current.assets[0], status: "missing" as const, metadataState: "valid" as const, metadataId: "uuid" };
    await act(async () => { expect(await result.current.getReconnectTargets(missing)).toEqual([]); });
    expect(api.getReconnectTargets).toHaveBeenCalledWith("root1", "path:a.stl", "rev1");
    await act(async () => { expect(await result.current.getReconnectTargets({ ...missing, metadataState: "blocked" })).toBeNull(); });
    expect(api.getReconnectTargets).toHaveBeenCalledTimes(1);
  });
  it("applies confirmed repair as fresh scan and clears obsolete validation", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(() => result.current.validateMetadata());
    const source = { ...result.current.assets[0], status: "missing" as const, metadataState: "valid" as const, metadataId: "uuid" };
    await act(async () => { expect(await result.current.reconnectAsset(source, result.current.assets[0])).toBe(true); });
    expect(api.reconnectAsset).toHaveBeenCalledWith("root1", "path:a.stl", "rev1", "path:a.stl");
    expect(result.current.validation).toBeNull();
    expect(result.current.recoveryBusy).toBe(false);
  });
  it("applies confirmed missing-entry removal as fresh scan and only for valid missing metadata", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(() => result.current.validateMetadata());
    const present = result.current.assets[0];
    await act(async () => { expect(await result.current.removeMissingEntry(present)).toBe(false); });
    await act(async () => { expect(await result.current.removeMissingEntry({ ...present, status: "missing", metadataState: "blocked", metadataId: "uuid" })).toBe(false); });
    expect(api.removeMissingEntry).not.toHaveBeenCalled();
    const missing = { ...present, status: "missing" as const, metadataState: "valid" as const, metadataId: "uuid" };
    await act(async () => { expect(await result.current.removeMissingEntry(missing)).toBe(true); });
    expect(api.removeMissingEntry).toHaveBeenCalledWith("root1", "path:a.stl", "rev1");
    expect(result.current.assets).toEqual([]);
    expect(result.current.validation).toBeNull();
    expect(result.current.state.libraries.find((item) => item.id === "root1")?.assetCount).toBe(0);
    expect(result.current.recoveryBusy).toBe(false);
  });
  it("opens files with a listed or chosen program by row ID, one operation at a time, and never as a usage event", async () => {
    const pending = deferred<boolean>();
    const program = { id: "p1", name: "Slicer", isDefault: false };
    const failure = { message: "Could not open with Slicer", path: null, details: "gone" };
    const api = client({ listPrograms: vi.fn().mockResolvedValueOnce([program]).mockRejectedValueOnce(failure), chooseProgram: vi.fn(() => pending.promise), openWith: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    const usage = vi.mocked(api.trackUsage).mock.calls.length;
    const targets = result.current.assets;
    expect(await result.current.listPrograms(targets)).toEqual([program]);
    expect(await result.current.listPrograms(targets)).toEqual(failure);
    expect(result.current.error).toBeNull();
    expect(api.listPrograms).toHaveBeenCalledWith("root1", ["path:a.stl"]);
    let choosing!: Promise<boolean>;
    act(() => { choosing = result.current.chooseProgram(targets); });
    await act(async () => { expect(await result.current.openWith(targets, program)).toBe(false); });
    expect(api.openWith).not.toHaveBeenCalled();
    await act(async () => { pending.resolve(false); expect(await choosing).toBe(false); });
    await act(async () => { expect(await result.current.openWith(targets, program)).toBe(true); });
    expect(api.openWith).toHaveBeenCalledWith("root1", ["path:a.stl"], "p1");
    await act(async () => { expect(await result.current.openWith(targets, program)).toBe(false); });
    expect(result.current.error).toEqual(failure);
    expect(vi.mocked(api.trackUsage).mock.calls).toHaveLength(usage);
  });
  it("lets nothing change the items while they are dragged out, and shows an error", async () => {
    const pending = deferred<boolean>();
    const failure = { message: "Asset is unavailable", path: "/lib/a.stl", details: null };
    const api = client({ dragOut: vi.fn().mockReturnValueOnce(pending.promise).mockRejectedValueOnce(failure) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    const usage = vi.mocked(api.trackUsage).mock.calls.length;
    const targets = result.current.assets;
    let dragging!: Promise<boolean>;
    act(() => { dragging = result.current.dragOut(targets); });
    expect(api.dragOut).toHaveBeenCalledWith("root1", ["path:a.stl"]);
    expect(result.current.actionBusy).toBe(true);
    await act(async () => { expect(await result.current.performAction(targets[0], "open")).toBe(false); });
    expect(api.performAction).not.toHaveBeenCalled();
    // Dropped on nothing is no error.
    await act(async () => { pending.resolve(false); expect(await dragging).toBe(true); });
    expect(result.current.actionBusy).toBe(false);
    expect(result.current.error).toBeNull();
    await act(async () => { expect(await result.current.dragOut(targets)).toBe(false); });
    expect(result.current.error).toEqual(failure);
    expect(vi.mocked(api.trackUsage).mock.calls).toHaveLength(usage);
  });
  it("copies files as an operation, reports no usage and shows an error", async () => {
    const pending = deferred<void>();
    const failure = { message: "Asset is unavailable", path: "/lib/a.stl", details: null };
    const api = client({ copyFiles: vi.fn().mockReturnValueOnce(pending.promise).mockRejectedValueOnce(failure) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    const usage = vi.mocked(api.trackUsage).mock.calls.length;
    const targets = result.current.assets;
    let copying!: Promise<boolean>;
    act(() => { copying = result.current.copyFiles(targets); });
    expect(api.copyFiles).toHaveBeenCalledWith("root1", ["path:a.stl"]);
    expect(result.current.actionBusy).toBe(true);
    await act(async () => { pending.resolve(); expect(await copying).toBe(true); });
    await act(async () => { expect(await result.current.copyFiles(targets)).toBe(false); });
    expect(result.current.error).toEqual(failure);
    expect(vi.mocked(api.trackUsage).mock.calls).toHaveLength(usage);
  });
  it("holds other mutations while native operation is pending", async () => {
    const pending = deferred<void>();
    const api = client({ performAction: vi.fn(() => pending.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let action!: Promise<boolean>;
    act(() => { action = result.current.performAction(result.current.assets[0], "open"); });
    expect(result.current.actionBusy).toBe(true);
    await act(() => result.current.chooseLibrary());
    expect(api.choose).not.toHaveBeenCalled();
    await act(async () => { pending.resolve(); await action; });
    expect(result.current.actionBusy).toBe(false);
  });
  it("does not expose validation returned for another library", async () => {
    const api = client({ validateMetadata: vi.fn().mockResolvedValue({ libraryId: "other", assetsChecked: 1, issues: [], validatedAt: "2026-10-06T00:00:00Z" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(async () => { expect(await result.current.validateMetadata()).toBe(false); });
    expect(result.current.validation).toBeNull();
    expect(result.current.error?.details).toContain("Validation response did not match");
  });
  it("clears validation and export result when changing library", async () => {
    const api = client({ exportMetadata: vi.fn().mockResolvedValue({ path: "/backup.json", assetCount: 1 }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(() => result.current.validateMetadata());
    await act(() => result.current.exportMetadata());
    await act(() => result.current.removeLibrary("root1"));
    expect(result.current.validation).toBeNull();
    expect(result.current.exportResult).toBeNull();
  });
  it("does not apply repair result after unmount", async () => {
    const pending = deferred<ScanResult>();
    const api = client({ reconnectAsset: vi.fn(() => pending.promise) });
    const { result, unmount } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    const missing = { ...result.current.assets[0], status: "missing" as const, metadataState: "valid" as const, metadataId: "uuid" };
    let repair!: Promise<boolean | StaleRefreshed>;
    act(() => { repair = result.current.reconnectAsset(missing, result.current.assets[0]); });
    unmount();
    await act(async () => { pending.resolve(scanResult); expect(await repair).toBe(false); });
  });
  it("never updates after unmount", async () => {
    const pending = deferred<LibraryState>();
    const api = client({ load: vi.fn(() => pending.promise) });
    const { unmount } = renderHook(() => useLibrary(api));
    unmount();
    await act(async () => pending.resolve(registered));
    expect(api.scan).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Tag rename: serialized preview/apply with committed-state validation (T10)
// ---------------------------------------------------------------------------------------------------------------------
type RenameHook = { current: ReturnType<typeof useLibrary> };
type RenamePreviewValue = Extract<RenamePreviewOutcome, { status: "ready" }>["preview"];

const searchFilters = (query: string) => ({ query, view: "all" as const, matchMode: "all" as const, kind: "all" as const });
const renameSearches = [
  { id: "s1", libraryId: "root1", name: "Old things", filters: searchFilters("old") },
  { id: "s2", libraryId: "root1", name: "Favorites", filters: searchFilters("favorite") },
  { id: "s3", libraryId: "other", name: "Other library", filters: searchFilters("old") },
];
const renameState = { ...registered, savedSearches: renameSearches, theme: "aurora" as const, extension: { source: "future-settings" } };
const exactMapping = { mode: "exact" as const, source: "old", destination: "new" };
const renameRow = (name: string, tags: string[], revision: string) => ({
  ...scanResult.assets[0], id: `path:${name}`, name, relativePath: name, tags, metadataRevision: revision,
  metadataId: `uuid-${name}`, metadataState: "valid" as const, status: "ready" as const,
});
const previewRows = [renameRow("a.stl", ["old"], "rev-a"), renameRow("b.stl", ["old", "x"], "rev-b"), renameRow("c.stl", ["old"], "rev-c"), renameRow("d.stl", ["keep"], "rev-d")];
const renamedRows = previewRows.slice(0, 3).map((row, index) => ({ ...row, tags: row.tags.map((tag) => tag === "old" ? "new" : tag), metadataRevision: `renamed-${index}` }));
const targetOf = (row: { id: string; relativePath: string; kind: "file" | "folder" }) => ({ assetId: row.id, relativePath: row.relativePath, kind: row.kind, sidecarOwner: ".", duplicatesCollapsed: 0 });
const previewTargets = previewRows.slice(0, 3).map(targetOf);
const migratedSearch = { ...renameSearches[0], filters: searchFilters("new") };

function basePreview(request: { libraryId: string; scanId: string; savedSearchReplacements: unknown[] }): RenamePreviewValue {
  return {
    previewId: "preview-1", libraryId: request.libraryId, scanId: request.scanId, mapping: exactMapping,
    scan: { libraryId: request.libraryId, scanId: request.scanId, assets: previewRows, issues: [], scannedAt: "2026-11-04T00:00:00Z", catalogToken: "token-preview" },
    targets: previewTargets, fileCount: 3, folderCount: 0, sidecarCount: 1, destinationExists: false, collisions: [],
    duplicatesCollapsed: 0, skipped: [], uninspectable: [], savedSearchUpdateCount: request.savedSearchReplacements.length, settingsRetry: false,
  };
}
type PreviewRequest = Parameters<LibraryClient["previewTagRename"]>[0];
function readyPreview(transform?: (preview: RenamePreviewValue, request: PreviewRequest) => RenamePreviewValue) {
  return vi.fn(async (request: PreviewRequest): Promise<RenamePreviewOutcome> => {
    const preview = basePreview(request);
    return { status: "ready", preview: transform ? transform(preview, request) : preview };
  });
}
function applyResult(overrides: Partial<RenameApplyResult> = {}): RenameApplyResult {
  return {
    previewId: "preview-1", libraryId: "root1", mapping: exactMapping, committed: renamedRows, failed: [], unattempted: [],
    failingSidecar: null, skipped: [], uninspectable: [], savedSearches: [migratedSearch], error: null, outcome: "complete", queryMigrated: true,
    ...overrides,
  };
}
const renameInput = (query = "old") => ({ mode: "exact" as const, source: " Old ", destination: "NEW", activeFilters: searchFilters(query) });
function queryBinding(initial: string) {
  const binding = { current: initial, write: vi.fn((next: string) => { binding.current = next; }) };
  return { read: () => binding.current, write: binding.write, state: binding };
}
async function setupRename(overrides: Partial<LibraryClient> = {}) {
  const api = client({ load: vi.fn().mockResolvedValue(renameState), previewTagRename: readyPreview(), applyTagRename: vi.fn(async () => applyResult()), ...overrides });
  const hook = renderHook(() => useLibrary(api));
  await waitFor(() => expect(hook.result.current.assets).toHaveLength(1));
  return { api, ...hook };
}
async function previewNow(result: RenameHook, input: Parameters<RenameHook["current"]["previewTagRename"]>[0] = renameInput()) {
  let outcome!: Awaited<ReturnType<RenameHook["current"]["previewTagRename"]>>;
  await act(async () => { outcome = await result.current.previewTagRename(input); });
  return outcome;
}
async function applyNow(result: RenameHook, binding: ReturnType<typeof queryBinding>, previewId = "preview-1") {
  let outcome!: Awaited<ReturnType<RenameHook["current"]["applyTagRename"]>>;
  await act(async () => { outcome = await result.current.applyTagRename(previewId, binding); });
  return outcome;
}

describe("tag rename preview", () => {
  it("derives saved-search replacements and the active-query rewrite with the T2 helper before every request", async () => {
    const { api, result } = await setupRename();
    const outcome = await previewNow(result, renameInput("old -old:x favorite"));
    expect(api.previewTagRename).toHaveBeenCalledTimes(1);
    const first = vi.mocked(api.previewTagRename).mock.calls[0]![0];
    expect(first).toMatchObject({ libraryId: "root1", mode: "exact", source: " Old ", destination: "NEW", normalizedMapping: exactMapping });
    expect(first.scanId).toEqual(expect.any(String));
    expect(first.savedSearchReplacements).toEqual([{ searchId: "s1", expectedFilters: searchFilters("old"), filters: searchFilters("new") }]);
    expect(first.savedSearchReplacements[0]).not.toHaveProperty("name");
    expect(outcome).toMatchObject({ status: "ready" });
    if (outcome.status === "ready") expect(outcome.migration.activeQuery).toEqual({ before: "old -old:x favorite", after: "new -old:x favorite", changed: true });

    await previewNow(result, { mode: "exact", source: "favorite", destination: "starred", activeFilters: searchFilters("old") });
    const second = vi.mocked(api.previewTagRename).mock.calls[1]![0];
    expect(second.scanId).not.toBe(first.scanId);
    expect(second.savedSearchReplacements).toEqual([{ searchId: "s2", expectedFilters: searchFilters("favorite"), filters: searchFilters("starred") }]);
  });

  it("rejects invalid mappings and unrepresentable query migrations without a native request", async () => {
    const { api, result } = await setupRename();
    expect(await previewNow(result, { mode: "exact", source: "old", destination: " OLD ", activeFilters: searchFilters("old") })).toEqual({ status: "invalid", error: "unchanged" });
    const blocked = await previewNow(result, { mode: "exact", source: "old", destination: "-new tag", activeFilters: searchFilters("old") });
    expect(blocked.status).toBe("blocked");
    if (blocked.status === "blocked") {
      expect(blocked.blockers.map((blocker) => blocker.source.kind)).toEqual(["active", "saved"]);
      expect(blocked.blockers[0]).toMatchObject({ reason: "leading-minus", token: "old", destination: "-new tag" });
    }
    expect(api.previewTagRename).not.toHaveBeenCalled();
    expect(result.current.renamePreviewing).toBe(false);
  });

  it("publishes the preview catalog without resetting session state or scanning", async () => {
    const { api, result } = await setupRename();
    const before = { state: result.current.state, library: result.current.library, saved: result.current.savedSearches };
    const savedBefore = structuredClone(before.saved);
    const outcome = await previewNow(result);
    expect(outcome.status).toBe("ready");
    expect(result.current.assets).toEqual(previewRows);
    expect(result.current.state).toBe(before.state);
    expect(result.current.library).toBe(before.library);
    expect(result.current.savedSearches).toEqual(savedBefore);
    expect(result.current.scanning).toBe(false);
    expect(result.current.scanStopped).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.renamePreviewing).toBe(false);
    expect(api.scan).toHaveBeenCalledTimes(1);
    expect(api.cancelScan).not.toHaveBeenCalled();
    expect(api.load).toHaveBeenCalledTimes(1);
    expect(api.editTags).not.toHaveBeenCalled();
  });

  it("reports progress only for the active request", async () => {
    const pending = deferred<RenamePreviewOutcome>();
    let report!: (progress: ScanProgress) => void;
    const previewTagRename = vi.fn((_request: PreviewRequest, onProgress: (progress: ScanProgress) => void) => { report = onProgress; return pending.promise; });
    const { result } = await setupRename({ previewTagRename });
    let preview!: ReturnType<RenameHook["current"]["previewTagRename"]>;
    act(() => { preview = result.current.previewTagRename(renameInput()); });
    expect(result.current.renamePreviewing).toBe(true);
    expect(result.current.renameProgress).toBe(0);
    const scanId = previewTagRename.mock.calls[0]![0].scanId;
    act(() => report({ libraryId: "root1", scanId, visited: 7 }));
    expect(result.current.renameProgress).toBe(7);
    act(() => report({ libraryId: "root1", scanId: "someone-else", visited: 99 }));
    act(() => report({ libraryId: "other", scanId, visited: 98 }));
    expect(result.current.renameProgress).toBe(7);
    await act(async () => { pending.resolve({ status: "discarded", reason: "mutation" }); await preview; });
    expect(result.current.renamePreviewing).toBe(false);
  });

  it("refuses a second preview, an apply or another native mutation while a preview is in flight", async () => {
    const pending = deferred<RenamePreviewOutcome>();
    const previewTagRename = vi.fn(() => pending.promise);
    const { api, result } = await setupRename({ previewTagRename });
    let first!: ReturnType<RenameHook["current"]["previewTagRename"]>;
    act(() => { first = result.current.previewTagRename(renameInput()); });
    expect(await result.current.previewTagRename(renameInput())).toEqual({ status: "unavailable" });
    expect(await result.current.applyTagRename("preview-1", queryBinding("old"))).toEqual({ status: "unavailable" });
    await act(async () => { expect(await result.current.editTags(result.current.assets[0]!, ["x"], [])).toBe(false); });
    await act(async () => { await result.current.rescan(); });
    expect(previewTagRename).toHaveBeenCalledTimes(1);
    expect(api.applyTagRename).not.toHaveBeenCalled();
    expect(api.editTags).not.toHaveBeenCalled();
    expect(api.scan).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve({ status: "cancelled" }); await first; });
    expect(await previewNow(result)).toMatchObject({ status: "cancelled" });
    expect(previewTagRename).toHaveBeenCalledTimes(2);
  });

  it("returns discarded and cancelled native outcomes without touching the catalog", async () => {
    const previewTagRename = vi.fn<LibraryClient["previewTagRename"]>()
      .mockResolvedValueOnce({ status: "discarded", reason: "sidecar-changed" })
      .mockResolvedValueOnce({ status: "cancelled" });
    const { result } = await setupRename({ previewTagRename });
    const rows = result.current.assets;
    expect(await previewNow(result)).toEqual({ status: "discarded", reason: "sidecar-changed" });
    expect(await previewNow(result)).toEqual({ status: "cancelled" });
    expect(result.current.assets).toBe(rows);
    expect(result.current.error).toBeNull();
  });

  it("surfaces a native preview rejection and releases the lock", async () => {
    const previewTagRename = vi.fn<LibraryClient["previewTagRename"]>().mockRejectedValueOnce({ message: "Library root moved", path: null, details: null });
    const { result } = await setupRename({ previewTagRename });
    const rows = result.current.assets;
    expect(await previewNow(result)).toEqual({ status: "failed" });
    expect(result.current.error?.message).toBe("Library root moved");
    expect(result.current.assets).toBe(rows);
    expect(result.current.renamePreviewing).toBe(false);
    previewTagRename.mockResolvedValueOnce({ status: "cancelled" });
    expect(await previewNow(result)).toEqual({ status: "cancelled" });
  });

  it.each<[string, (preview: RenamePreviewValue) => RenamePreviewValue]>([
    ["another library", (preview) => ({ ...preview, libraryId: "other" })],
    ["another scan id", (preview) => ({ ...preview, scanId: "not-requested" })],
    ["a catalog scanned for another library", (preview) => ({ ...preview, scan: { ...preview.scan, libraryId: "other" } })],
    ["a catalog with another scan id", (preview) => ({ ...preview, scan: { ...preview.scan, scanId: "not-requested" } })],
    ["a different normalized mapping", (preview) => ({ ...preview, mapping: { ...exactMapping, destination: "else" } })],
    ["a target that is not in the catalog", (preview) => ({ ...preview, targets: [...preview.targets, targetOf({ id: "path:ghost.stl", relativePath: "ghost.stl", kind: "file" })] })],
    ["a target with another path", (preview) => ({ ...preview, targets: [{ ...preview.targets[0]!, relativePath: "z.stl" }, ...preview.targets.slice(1)] })],
    ["a duplicate target", (preview) => ({ ...preview, targets: [...preview.targets, preview.targets[0]!] })],
    ["a catalog with duplicate row ids", (preview) => ({ ...preview, scan: { ...preview.scan, assets: [...preview.scan.assets, preview.scan.assets[0]!] } })],
    ["a wrong saved-search update count", (preview) => ({ ...preview, savedSearchUpdateCount: 5 })],
    ["an empty preview id", (preview) => ({ ...preview, previewId: "" })],
  ])("rejects a malformed preview with %s without touching state", async (_label, transform) => {
    const { result } = await setupRename({ previewTagRename: readyPreview(transform) });
    const rows = result.current.assets;
    const state = result.current.state;
    expect(await previewNow(result)).toEqual({ status: "failed" });
    expect(result.current.assets).toBe(rows);
    expect(result.current.state).toBe(state);
    expect(result.current.error).not.toBeNull();
    expect(await result.current.applyTagRename("preview-1", queryBinding("old"))).toEqual({ status: "unavailable" });
  });

  it("rejects an unknown native outcome status", async () => {
    const { result } = await setupRename({ previewTagRename: vi.fn(async () => ({ status: "weird" }) as unknown as RenamePreviewOutcome) });
    expect(await previewNow(result)).toEqual({ status: "failed" });
    expect(result.current.error).not.toBeNull();
  });

  it("ignores a response that arrives after the library state was replaced (stale library)", async () => {
    const pending = deferred<RenamePreviewOutcome>();
    const old = client({ load: vi.fn().mockResolvedValue(renameState), previewTagRename: vi.fn(() => pending.promise) });
    const second: LibraryState = { libraries: [{ id: "root2", name: "Second", rootPath: "/second", assetCount: 0, lastScanAt: null }], activeLibraryId: "root2" };
    const next = client({ load: vi.fn().mockResolvedValue(second) });
    const { result, rerender } = renderHook(({ api }) => useLibrary(api), { initialProps: { api: old } });
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let preview!: ReturnType<RenameHook["current"]["previewTagRename"]>;
    act(() => { preview = result.current.previewTagRename(renameInput()); });
    rerender({ api: next });
    await waitFor(() => expect(result.current.state.activeLibraryId).toBe("root2"));
    await waitFor(() => expect(result.current.assets[0]?.id).toBe("path:a.stl"));
    const rows = result.current.assets;
    await act(async () => {
      pending.resolve({ status: "ready", preview: basePreview({ libraryId: "root1", scanId: vi.mocked(old.previewTagRename).mock.calls[0]![0].scanId, savedSearchReplacements: [{}] }) });
      expect(await preview).toEqual({ status: "stale" });
    });
    expect(result.current.assets).toBe(rows);
    expect(result.current.state.activeLibraryId).toBe("root2");
    expect(result.current.error).toBeNull();
  });

  it("ignores a response from a superseded generation even for the same library (stale generation)", async () => {
    const pending = deferred<RenamePreviewOutcome>();
    const old = client({ load: vi.fn().mockResolvedValue(renameState), previewTagRename: vi.fn(() => pending.promise) });
    const next = client({ load: vi.fn().mockResolvedValue(renameState) });
    const { result, rerender } = renderHook(({ api }) => useLibrary(api), { initialProps: { api: old } });
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    let preview!: ReturnType<RenameHook["current"]["previewTagRename"]>;
    act(() => { preview = result.current.previewTagRename(renameInput()); });
    rerender({ api: next });
    await waitFor(() => expect(next.scan).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    const rows = result.current.assets;
    await act(async () => {
      pending.resolve({ status: "ready", preview: basePreview({ libraryId: "root1", scanId: vi.mocked(old.previewTagRename).mock.calls[0]![0].scanId, savedSearchReplacements: [{}] }) });
      expect(await preview).toEqual({ status: "stale" });
    });
    expect(result.current.assets).toBe(rows);
    expect(result.current.error).toBeNull();
  });

  it("does not update state after unmount and cancels the native preview best effort", async () => {
    const pending = deferred<RenamePreviewOutcome>();
    const previewTagRename = vi.fn((_request: PreviewRequest) => pending.promise);
    const { api, result, unmount } = await setupRename({ previewTagRename });
    let preview!: ReturnType<RenameHook["current"]["previewTagRename"]>;
    act(() => { preview = result.current.previewTagRename(renameInput()); });
    const scanId = previewTagRename.mock.calls[0]![0].scanId;
    unmount();
    expect(api.cancelScan).toHaveBeenCalledWith("root1", scanId);
    await act(async () => {
      pending.resolve({ status: "ready", preview: basePreview({ libraryId: "root1", scanId, savedSearchReplacements: [{}] }) });
      expect(await preview).toEqual({ status: "stale" });
    });
  });
});

describe("tag rename preview cancellation", () => {
  it("cancels through the existing registry and discards a result that still arrives", async () => {
    const pending = deferred<RenamePreviewOutcome>();
    let report!: (progress: ScanProgress) => void;
    const previewTagRename = vi.fn((_request: PreviewRequest, onProgress: (progress: ScanProgress) => void) => { report = onProgress; return pending.promise; });
    const { api, result } = await setupRename({ previewTagRename });
    const rows = result.current.assets;
    expect(await result.current.cancelTagRenamePreview()).toBe(false);
    expect(api.cancelScan).not.toHaveBeenCalled();

    let preview!: ReturnType<RenameHook["current"]["previewTagRename"]>;
    act(() => { preview = result.current.previewTagRename(renameInput()); });
    const scanId = previewTagRename.mock.calls[0]![0].scanId;
    await act(async () => { expect(await result.current.cancelTagRenamePreview()).toBe(true); });
    expect(api.cancelScan).toHaveBeenCalledWith("root1", scanId);
    expect(await result.current.cancelTagRenamePreview()).toBe(false);
    expect(api.cancelScan).toHaveBeenCalledTimes(1);
    act(() => report({ libraryId: "root1", scanId, visited: 12 }));
    expect(result.current.renameProgress).toBe(0);
    // The native task is still winding down, so the single-flight lock is held until it settles.
    expect(await result.current.previewTagRename(renameInput())).toEqual({ status: "unavailable" });

    await act(async () => {
      pending.resolve({ status: "ready", preview: basePreview({ libraryId: "root1", scanId, savedSearchReplacements: [{}] }) });
      expect(await preview).toEqual({ status: "cancelled" });
    });
    expect(result.current.assets).toBe(rows);
    expect(result.current.renamePreviewing).toBe(false);
    expect(result.current.error).toBeNull();
    expect(await result.current.applyTagRename("preview-1", queryBinding("old"))).toEqual({ status: "unavailable" });
  });

  it("treats a native rejection after cancellation as a quiet cancel", async () => {
    const pending = deferred<RenamePreviewOutcome>();
    const { result } = await setupRename({ previewTagRename: vi.fn(() => pending.promise) });
    let preview!: ReturnType<RenameHook["current"]["previewTagRename"]>;
    act(() => { preview = result.current.previewTagRename(renameInput()); });
    await act(async () => { await result.current.cancelTagRenamePreview(); });
    await act(async () => { pending.reject({ message: "Preview cancelled", path: null, details: null }); expect(await preview).toEqual({ status: "cancelled" }); });
    expect(result.current.error).toBeNull();
  });

  it("reports a failed cancel request", async () => {
    const pending = deferred<RenamePreviewOutcome>();
    const { api, result } = await setupRename({ previewTagRename: vi.fn(() => pending.promise), cancelScan: vi.fn().mockRejectedValue({ message: "cancel failed", path: null, details: null }) });
    let preview!: ReturnType<RenameHook["current"]["previewTagRename"]>;
    act(() => { preview = result.current.previewTagRename(renameInput()); });
    await act(async () => { expect(await result.current.cancelTagRenamePreview()).toBe(false); });
    expect(api.cancelScan).toHaveBeenCalledTimes(1);
    expect(result.current.error?.message).toBe("cancel failed");
    await act(async () => { pending.resolve({ status: "cancelled" }); await preview; });
  });
});

describe("tag rename apply", () => {
  it("applies a complete result by identity without a scan, applyState or optimistic tags", async () => {
    const { api, result } = await setupRename();
    await previewNow(result, renameInput("old -favorite"));
    const summary = result.current.library;
    const binding = queryBinding("old -favorite");
    const optimisticBefore = vi.mocked(api.editTags).mock.calls.length;
    const outcome = await applyNow(result, binding);
    expect(api.applyTagRename).toHaveBeenCalledOnce();
    expect(api.applyTagRename).toHaveBeenCalledWith("root1", "preview-1");
    expect(outcome).toMatchObject({ status: "applied", queryUpdated: true, result: { outcome: "complete" } });
    expect(result.current.assets.map((row) => [row.id, row.tags, row.metadataRevision])).toEqual([
      ["path:a.stl", ["new"], "renamed-0"], ["path:b.stl", ["new", "x"], "renamed-1"], ["path:c.stl", ["new"], "renamed-2"], ["path:d.stl", ["keep"], "rev-d"],
    ]);
    expect(binding.write).toHaveBeenCalledExactlyOnceWith("new -favorite");
    expect(result.current.savedSearches).toEqual([migratedSearch, renameSearches[1]]);
    expect(result.current.state.savedSearches).toEqual([migratedSearch, renameSearches[1], renameSearches[2]]);
    expect(result.current.state).toMatchObject({ theme: "aurora", extension: { source: "future-settings" }, activeLibraryId: "root1" });
    expect(result.current.library).toBe(summary);
    expect(result.current.renameApplying).toBe(false);
    expect(result.current.error).toBeNull();
    expect(api.scan).toHaveBeenCalledTimes(1);
    expect(api.load).toHaveBeenCalledTimes(1);
    expect(api.cancelScan).not.toHaveBeenCalled();
    expect(api.editTags).toHaveBeenCalledTimes(optimisticBefore);
    expect(api.bulkEditTags).not.toHaveBeenCalled();
    // The preview is consumed: retrying needs a fresh preview.
    expect(await result.current.applyTagRename("preview-1", queryBinding("old"))).toEqual({ status: "unavailable" });
    expect(api.applyTagRename).toHaveBeenCalledOnce();
  });

  it("rewrites the active query only if it still equals the value captured at preview time", async () => {
    const unchanged = await setupRename();
    await previewNow(unchanged.result, renameInput("old plain"));
    const same = queryBinding("old plain");
    expect(await applyNow(unchanged.result, same)).toMatchObject({ status: "applied", queryUpdated: true });
    expect(same.write).toHaveBeenCalledExactlyOnceWith("new plain");
    cleanup();

    const changed = await setupRename();
    await previewNow(changed.result, renameInput("old plain"));
    // The user kept typing while the apply was in flight.
    const live = queryBinding("old plain");
    vi.mocked(changed.api.applyTagRename).mockImplementationOnce(async () => { live.state.current = "old plain extra"; return applyResult(); });
    const outcome = await applyNow(changed.result, live);
    expect(outcome).toMatchObject({ status: "applied", queryUpdated: false, result: { outcome: "complete" } });
    expect(live.write).not.toHaveBeenCalled();
    expect(live.state.current).toBe("old plain extra");
    expect(changed.result.current.savedSearches[0]).toEqual(migratedSearch);
  });

  it("does not call write when the query needs no rewrite", async () => {
    const { result } = await setupRename();
    await previewNow(result, renameInput("favorite"));
    const binding = queryBinding("favorite");
    expect(await applyNow(result, binding)).toMatchObject({ status: "applied", queryUpdated: false });
    expect(binding.write).not.toHaveBeenCalled();
  });

  it("applies valid committed rows from a partial result that carries an error and leaves searches and query alone", async () => {
    const partial = applyResult({
      committed: [renamedRows[0]!], failed: [previewTargets[1]!], unattempted: [previewTargets[2]!], failingSidecar: ".",
      savedSearches: [renameSearches[0]!], error: { message: "disk full", path: "b.stl", details: null }, outcome: "partial", queryMigrated: false,
    });
    const { api, result } = await setupRename({ applyTagRename: vi.fn(async () => partial) });
    await previewNow(result);
    const binding = queryBinding("old");
    const outcome = await applyNow(result, binding);
    expect(outcome).toMatchObject({ status: "applied", queryUpdated: false, result: { outcome: "partial" } });
    expect(result.current.assets.map((row) => [row.id, row.tags, row.metadataRevision])).toEqual([
      ["path:a.stl", ["new"], "renamed-0"], ["path:b.stl", ["old", "x"], "rev-b"], ["path:c.stl", ["old"], "rev-c"], ["path:d.stl", ["keep"], "rev-d"],
    ]);
    expect(result.current.error).toEqual({ message: "disk full", path: "b.stl", details: null });
    expect(binding.write).not.toHaveBeenCalled();
    expect(result.current.state.savedSearches).toEqual(renameSearches);
    expect(api.scan).toHaveBeenCalledTimes(1);
  });

  it("keeps committed rows, other settings and the current summary when settings persistence failed", async () => {
    const failed = applyResult({
      savedSearches: [renameSearches[0]!], error: { message: "settings write failed", path: null, details: null }, outcome: "settings-failed", queryMigrated: false,
    });
    const { result } = await setupRename({ applyTagRename: vi.fn(async () => failed) });
    await previewNow(result);
    const summary = result.current.library;
    const binding = queryBinding("old");
    expect(await applyNow(result, binding)).toMatchObject({ status: "applied", queryUpdated: false, result: { outcome: "settings-failed" } });
    expect(result.current.assets.slice(0, 3).map((row) => row.tags)).toEqual([["new"], ["new", "x"], ["new"]]);
    expect(result.current.state).toMatchObject({ theme: "aurora", extension: { source: "future-settings" }, savedSearches: renameSearches });
    expect(result.current.library).toBe(summary);
    expect(result.current.error?.message).toBe("settings write failed");
    expect(binding.write).not.toHaveBeenCalled();
  });

  it("rejects a complete result that carries an error and does not rewrite the query", async () => {
    const inconsistent = applyResult({ error: { message: "late failure", path: null, details: null } });
    const { result } = await setupRename({ applyTagRename: vi.fn(async () => inconsistent) });
    await previewNow(result);
    const binding = queryBinding("old");
    expect(await applyNow(result, binding)).toEqual({ status: "failed" });
    expect(binding.write).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<RenameApplyResult>]>([
    ["another preview id", { previewId: "preview-2" }],
    ["another library", { libraryId: "other" }],
    ["another mapping", { mapping: { ...exactMapping, destination: "else" } }],
    ["an unknown committed row", { committed: [...renamedRows.slice(0, 2), { ...renamedRows[2]!, id: "path:ghost.stl", relativePath: "ghost.stl" }] }],
    ["a committed row with another path", { committed: [...renamedRows.slice(0, 2), { ...renamedRows[2]!, relativePath: "z/c.stl" }] }],
    ["a committed row outside the target set", { committed: [...renamedRows, renameRow("d.stl", ["new"], "x")] }],
    ["duplicate committed rows", { committed: [renamedRows[0]!, renamedRows[0]!, renamedRows[2]!] }],
    ["overlapping committed and failed partitions", { committed: renamedRows, failed: [previewTargets[0]!], outcome: "partial", queryMigrated: false }],
    ["overlapping failed and unattempted partitions", { committed: [renamedRows[0]!], failed: [previewTargets[1]!, previewTargets[2]!], unattempted: [previewTargets[2]!], outcome: "partial", queryMigrated: false, error: { message: "x", path: null, details: null } }],
    ["a non-exhaustive partition", { committed: renamedRows.slice(0, 2), outcome: "partial", queryMigrated: false, error: { message: "x", path: null, details: null } }],
    ["an unknown failed row", { committed: renamedRows.slice(0, 2), failed: [{ ...previewTargets[2]!, assetId: "path:ghost.stl", relativePath: "ghost.stl" }], outcome: "partial", queryMigrated: false, error: { message: "x", path: null, details: null } }],
    ["a failed row with another path", { committed: renamedRows.slice(0, 2), failed: [{ ...previewTargets[2]!, relativePath: "z/c.stl" }], outcome: "partial", queryMigrated: false, error: { message: "x", path: null, details: null } }],
    ["an unattempted row with another kind", { committed: renamedRows.slice(0, 2), unattempted: [{ ...previewTargets[2]!, kind: "folder" }], outcome: "partial", queryMigrated: false, error: { message: "x", path: null, details: null } }],
    ["a saved search from another library", { savedSearches: [renameSearches[2]!] }],
    ["an unknown saved search", { savedSearches: [{ ...migratedSearch, id: "s-unknown" }] }],
    ["a duplicate saved search", { savedSearches: [migratedSearch, migratedSearch] }],
    ["a complete outcome with a failed row", { committed: renamedRows.slice(0, 2), failed: [previewTargets[2]!] }],
    ["a partial outcome with nothing left unapplied", { outcome: "partial", queryMigrated: false, error: { message: "x", path: null, details: null } }],
    ["a migrated query after a partial outcome", { committed: [renamedRows[0]!], failed: [previewTargets[1]!, previewTargets[2]!], outcome: "partial", queryMigrated: true, error: { message: "x", path: null, details: null } }],
    ["a settings failure without an error", { outcome: "settings-failed", queryMigrated: false }],
    ["an unknown outcome", { outcome: "mystery" as RenameApplyResult["outcome"] }],
  ])("rejects a malformed apply result with %s before touching state", async (_label, overrides) => {
    const { api, result } = await setupRename({ applyTagRename: vi.fn(async () => applyResult(overrides)) });
    await previewNow(result);
    const rows = result.current.assets;
    const state = result.current.state;
    const binding = queryBinding("old");
    expect(await applyNow(result, binding)).toEqual({ status: "failed" });
    expect(result.current.assets).toBe(rows);
    expect(result.current.state).toBe(state);
    expect(binding.write).not.toHaveBeenCalled();
    expect(result.current.error).not.toBeNull();
    expect(result.current.renameApplying).toBe(false);
    expect(api.scan).toHaveBeenCalledTimes(1);
  });

  it("refuses apply without a matching preview and never calls native", async () => {
    const { api, result } = await setupRename();
    const binding = queryBinding("old");
    expect(await applyNow(result, binding)).toEqual({ status: "unavailable" });
    await previewNow(result);
    expect(await applyNow(result, binding, "preview-other")).toEqual({ status: "unavailable" });
    expect(api.applyTagRename).not.toHaveBeenCalled();
  });

  it("a new preview supersedes the pending one", async () => {
    const previewTagRename = vi.fn(async (request: PreviewRequest): Promise<RenamePreviewOutcome> => ({
      status: "ready", preview: { ...basePreview(request), previewId: `preview-${previewTagRename.mock.calls.length}` },
    }));
    const { api, result } = await setupRename({ previewTagRename });
    await previewNow(result);
    await previewNow(result);
    expect(await applyNow(result, queryBinding("old"), "preview-1")).toEqual({ status: "unavailable" });
    expect(api.applyTagRename).not.toHaveBeenCalled();
  });

  it("refuses a second apply or other mutations while an apply is in flight", async () => {
    const pending = deferred<RenameApplyResult>();
    const applyTagRename = vi.fn(() => pending.promise);
    const { api, result } = await setupRename({ applyTagRename });
    await previewNow(result);
    let first!: ReturnType<RenameHook["current"]["applyTagRename"]>;
    const binding = queryBinding("old");
    act(() => { first = result.current.applyTagRename("preview-1", binding); });
    expect(result.current.renameApplying).toBe(true);
    expect(await result.current.applyTagRename("preview-1", binding)).toEqual({ status: "unavailable" });
    expect(await result.current.previewTagRename(renameInput())).toEqual({ status: "unavailable" });
    await act(async () => { expect(await result.current.editTags(result.current.assets[0]!, ["x"], [])).toBe(false); });
    expect(applyTagRename).toHaveBeenCalledTimes(1);
    expect(api.previewTagRename).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(applyResult()); expect(await first).toMatchObject({ status: "applied" }); });
    expect(result.current.renameApplying).toBe(false);
  });

  it("surfaces a native apply rejection with no row changes and consumes the preview", async () => {
    const { result } = await setupRename({ applyTagRename: vi.fn().mockRejectedValue({ message: "Preview is stale", path: null, details: null }) });
    await previewNow(result);
    const rows = result.current.assets;
    const binding = queryBinding("old");
    expect(await applyNow(result, binding)).toEqual({ status: "failed" });
    expect(result.current.error?.message).toBe("Preview is stale");
    expect(result.current.assets).toBe(rows);
    expect(binding.write).not.toHaveBeenCalled();
    expect(await applyNow(result, binding)).toEqual({ status: "unavailable" });
  });

  it("does not touch state or the query when the hook unmounts during apply", async () => {
    const pending = deferred<RenameApplyResult>();
    const { api, result, unmount } = await setupRename({ applyTagRename: vi.fn(() => pending.promise) });
    await previewNow(result);
    const binding = queryBinding("old");
    let apply!: ReturnType<RenameHook["current"]["applyTagRename"]>;
    act(() => { apply = result.current.applyTagRename("preview-1", binding); });
    unmount();
    await act(async () => { pending.resolve(applyResult()); expect(await apply).toEqual({ status: "stale" }); });
    expect(binding.write).not.toHaveBeenCalled();
    expect(api.scan).toHaveBeenCalledTimes(1);
  });
});

describe("undo of a tag rename", () => {
  const prefixMapping = { mode: "prefix" as const, source: "old", destination: "new" };
  const pin = (name: string) => ({ libraryId: "root1", name });
  const otherPin = { libraryId: "other", name: "old" };
  type Change = import("./renameUndo").RenameChange;
  const failed = { message: "Settings file is read-only", path: null, details: null };

  /** Renames with the given pins, and returns the undo the app would remember and the plan for it. */
  async function renamed(pins: string[] = [], overrides: Partial<LibraryClient> = {}, result: Partial<RenameApplyResult> = {}) {
    let state: LibraryState = { ...renameState, pinnedCategories: [...pins.map(pin), otherPin] };
    const mapping = pins.length > 0 ? prefixMapping : exactMapping;
    const rows = previewRows.slice(0, 3);
    const api = client({
      load: vi.fn().mockResolvedValue(state),
      previewTagRename: readyPreview((preview) => ({ ...preview, mapping })),
      applyTagRename: vi.fn(async () => applyResult({ mapping, savedSearches: pins.length > 0 ? [] : [migratedSearch], ...result })),
      changeTags: vi.fn<LibraryClient["changeTags"]>(async (_library, changes) => ({ assets: rows.filter((row) => changes.some((change) => change.assetId === row.id)), error: null })),
      renamePinnedCategory: vi.fn(async (_library, from, to) => {
        const now = state.pinnedCategories!;
        const kept = now.some((item) => item.libraryId === "root1" && item.name === to) ? now.filter((item) => item.libraryId !== "root1" || item.name !== from) : now.map((item) => item.libraryId === "root1" && item.name === from ? pin(to) : item);
        return state = { ...state, pinnedCategories: kept };
      }),
      setCategoryPinned: vi.fn(async (_library, name) => state = { ...state, pinnedCategories: [...state.pinnedCategories!, pin(name)] }),
      saveSearch: vi.fn(async (_library, name, filters, id) => state = { ...state, savedSearches: state.savedSearches!.map((search) => search.id === id ? { ...search, name, filters } : search) }),
      ...overrides,
    });
    const hook = renderHook(() => useLibrary(api));
    await waitFor(() => expect(hook.result.current.assets).toHaveLength(1));
    await previewNow(hook.result, { mode: mapping.mode, source: "old", destination: "new", activeFilters: searchFilters(pins.length > 0 ? "plain" : "old") });
    const binding = queryBinding(pins.length > 0 ? "plain" : "old");
    let change!: Change;
    await act(async () => { await hook.result.current.applyTagRename("preview-1", binding, (written) => { change = written; }); });
    const notice = renameTagNotice(change, false, null)!;
    const run = async (undo = notice.undo!) => {
      const plan = planRenameUndo(undo, new Map(hook.result.current.assets.map((asset) => [asset.id, asset])));
      if ("problem" in plan) throw new Error(plan.problem);
      let outcome!: Awaited<ReturnType<RenameHook["current"]["undoTagRename"]>>;
      await act(async () => { outcome = await hook.result.current.undoTagRename(undo, plan.changes, binding); });
      return outcome;
    };
    return { api, ...hook, binding, change, undo: notice.undo!, run };
  }

  it("puts tags, saved search and filter back, in one operation and without a usage event", async () => {
    const { api, result, binding, change, run } = await renamed();
    expect(change).toMatchObject({ query: { before: "old", after: "new" }, pin: null, searches: [{ id: "s1", before: searchFilters("old"), after: searchFilters("new") }] });
    expect(change.before.map((asset) => asset.name)).toEqual(["a.stl", "b.stl", "c.stl"]);
    const events = vi.mocked(api.trackUsage).mock.calls.length;
    expect(await run()).toMatchObject({ status: "done", keptSearches: [], error: null, rest: null });
    expect(api.changeTags).toHaveBeenCalledExactlyOnceWith("root1", [0, 1, 2].map((index) => ({ assetId: previewRows[index]!.id, expectedRevision: `renamed-${index}`, addTags: ["old"], removeTags: ["new"] })));
    expect(result.current.assets.map((row) => row.tags)).toEqual(previewRows.map((row) => row.tags));
    expect(api.saveSearch).toHaveBeenCalledExactlyOnceWith("root1", "Old things", searchFilters("old"), "s1");
    expect(result.current.state.savedSearches).toEqual(renameSearches);
    expect(binding.state.current).toBe("old");
    expect(vi.mocked(api.trackUsage).mock.calls).toHaveLength(events);
    expect(result.current.bulkEditing).toBe(false);
  });

  it("keeps a search and a filter that changed since, and ignores a deleted search", async () => {
    const edited = await renamed();
    await act(async () => { await edited.result.current.saveSearch("Mine", searchFilters("new x"), "s1"); });
    edited.binding.write("new x");
    vi.mocked(edited.api.saveSearch).mockClear();
    expect(await edited.run()).toMatchObject({ status: "done", keptSearches: ["Mine"], error: null, rest: null });
    expect(edited.api.saveSearch).not.toHaveBeenCalled();
    expect(edited.binding.state.current).toBe("new x");
    cleanup();

    const deleted = await renamed([], { deleteSearch: vi.fn(async () => ({ ...renameState, savedSearches: renameSearches.slice(1) })) });
    await act(async () => { await deleted.result.current.deleteSearch("s1"); });
    expect(await deleted.run()).toMatchObject({ status: "done", keptSearches: [], error: null, rest: null });
    expect(deleted.api.saveSearch).not.toHaveBeenCalled();
  });

  it("keeps a new name the user gave the search", async () => {
    const { api, result, run } = await renamed();
    await act(async () => { await result.current.saveSearch("Mine", searchFilters("new"), "s1"); });
    await run();
    expect(api.saveSearch).toHaveBeenLastCalledWith("root1", "Mine", searchFilters("old"), "s1");
  });

  it("changes no search or filter when the tags stopped halfway", async () => {
    const { api, binding, run } = await renamed([], { changeTags: vi.fn(async () => ({ assets: [previewRows[0]!], error: failed })) });
    expect(await run()).toMatchObject({ status: "done", error: failed, rest: { items: [{ name: "b.stl" }, { name: "c.stl" }], searches: [{ id: "s1" }], query: { before: "old" } } });
    expect(api.saveSearch).not.toHaveBeenCalled();
    expect(binding.state.current).toBe("new");
  });

  it("refuses with nothing changed when the tags can't be written at all", async () => {
    const { api, run } = await renamed([], { changeTags: vi.fn().mockRejectedValue(failed) });
    expect(await run()).toEqual({ status: "refused", error: failed });
    expect(api.saveSearch).not.toHaveBeenCalled();
  });

  it("keeps the rest for another try when a search can't be saved", async () => {
    const { api, binding, run } = await renamed();
    vi.mocked(api.saveSearch).mockRejectedValueOnce(failed);
    const first = await run();
    expect(first).toMatchObject({ status: "done", error: failed, rest: { items: [], searches: [{ id: "s1" }], query: { before: "old" } } });
    expect(binding.state.current).toBe("new");
    expect(await run((first as { rest: import("./renameUndo").RenameUndo }).rest)).toMatchObject({ status: "done", tags: null, error: null, rest: null });
    expect(api.changeTags).toHaveBeenCalledOnce();
    expect(binding.state.current).toBe("old");
  });

  it.each([
    ["moves the pin back", ["old"], "moved", ["old"]],
    ["pins the old name again when both were pinned", ["old", "new"], "merged", ["new", "old"]],
    ["leaves pins that the rename didn't touch", ["new"], null, ["new"]],
  ] as const)("%s", async (_name, pins, kind, after) => {
    const { result, change, run } = await renamed([...pins]);
    expect(change.pin).toBe(kind);
    expect(await run()).toMatchObject({ status: "done", error: null, rest: null });
    expect(result.current.pinnedCategories).toEqual(after);
    expect(result.current.state.pinnedCategories).toContainEqual(otherPin);
  });

  it("pins nothing when the new name was unpinned since", async () => {
    const { api, result, run } = await renamed(["old"], { setCategoryPinned: vi.fn(async () => ({ ...renameState, pinnedCategories: [otherPin] })) });
    await act(async () => { await result.current.setCategoryPinned("new", false); });
    await run();
    expect(api.renamePinnedCategory).toHaveBeenCalledOnce();
    expect(result.current.pinnedCategories).toEqual([]);
  });

  it("reports what a rename that stopped halfway wrote", async () => {
    const { change } = await renamed([], {}, { committed: renamedRows.slice(0, 1), failed: previewTargets.slice(1), savedSearches: [], outcome: "partial", queryMigrated: false, error: failed });
    expect(change).toMatchObject({ after: [{ name: "a.stl" }], searches: [], query: null, pin: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Usage analytics: events after success and the consent command (T13)
// ---------------------------------------------------------------------------------------------------------------------
const sharing = { available: true, consent: "granted" as const, saved: true };
const notSharing = { available: true, consent: "declined" as const, saved: true };
const undecided = { available: true, consent: "undecided" as const, saved: true };
const stoppedUsage = { available: true, consent: "declined" as const, saved: false };
const second = { id: "root2", name: "Second", rootPath: "/selected/second", assetCount: 0, lastScanAt: null };
const bothLibraries: LibraryState = { libraries: [...registered.libraries, second], activeLibraryId: "root2" };
const failure = { message: "Native failure", path: null, details: "injected" };
const sent = (api: LibraryClient) => vi.mocked(api.trackUsage).mock.calls.map(([event]) => event);
async function loadedHook(api: LibraryClient) {
  const hook = renderHook(() => useLibrary(api));
  await waitFor(() => expect(hook.result.current.assets).toHaveLength(1));
  return hook;
}
const secondRow = { ...scanResult.assets[0]!, id: "path:b.stl", name: "b.stl", relativePath: "b.stl" };

describe("usage events fire only after success", () => {
  it("sends tag_edit after a successful edit and nothing when the edit fails or is refused", async () => {
    const api = client();
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.editTags(result.current.assets[0]!, ["x"], [])).toBe(true); });
    expect(sent(api)).toEqual([{ name: "tag_edit" }]);

    const failing = client({ editTags: vi.fn().mockRejectedValue(failure) });
    const other = await loadedHook(failing);
    await act(async () => { expect(await other.result.current.editTags(other.result.current.assets[0]!, ["x"], [])).toBe(false); });
    const missing = { ...other.result.current.assets[0]!, status: "missing" as const };
    await act(async () => { expect(await other.result.current.editTags(missing, ["x"], [])).toBe(false); });
    expect(sent(failing)).toEqual([]);
  });

  it("sends bulk_tag_edit for a full result and for a partial result with an error, but not for zero committed rows or a rejection", async () => {
    const full = client({ bulkEditTags: vi.fn().mockResolvedValue({ assets: [{ ...scanResult.assets[0]!, tags: ["x"] }], error: null }) });
    const fullHook = await loadedHook(full);
    await act(async () => { expect(await fullHook.result.current.bulkEditTags(fullHook.result.current.assets, ["x"], [])).toBe(true); });
    expect(sent(full)).toEqual([{ name: "bulk_tag_edit" }]);

    const partial = client({ bulkEditTags: vi.fn().mockResolvedValue({ assets: [{ ...scanResult.assets[0]!, tags: ["x"] }], error: failure }) });
    const partialHook = await loadedHook(partial);
    await act(async () => { expect(await partialHook.result.current.bulkEditTags([partialHook.result.current.assets[0]!, secondRow], ["x"], [])).toBe(false); });
    expect(partialHook.result.current.error).toEqual(failure);
    expect(sent(partial)).toEqual([{ name: "bulk_tag_edit" }]);

    const zero = client({ bulkEditTags: vi.fn().mockResolvedValue({ assets: [], error: failure }) });
    const zeroHook = await loadedHook(zero);
    await act(async () => { expect(await zeroHook.result.current.bulkEditTags(zeroHook.result.current.assets, ["x"], [])).toBe(false); });
    expect(sent(zero)).toEqual([]);

    const rejected = client({ bulkEditTags: vi.fn().mockRejectedValue(failure) });
    const rejectedHook = await loadedHook(rejected);
    await act(async () => { expect(await rejectedHook.result.current.bulkEditTags(rejectedHook.result.current.assets, ["x"], [])).toBe(false); });
    expect(sent(rejected)).toEqual([]);
  });

  it("changes tags back item by item without a usage event, and reports a partial result to the caller only", async () => {
    const committed = { ...scanResult.assets[0]!, tags: ["old"], metadataRevision: "rev2" };
    const api = client({ changeTags: vi.fn().mockResolvedValueOnce({ assets: [committed], error: null }).mockResolvedValueOnce({ assets: [committed], error: failure }).mockRejectedValueOnce(failure) });
    const { result } = await loadedHook(api);
    const asset = result.current.assets[0]!;
    await act(async () => { expect(await result.current.changeTags([{ asset, addTags: ["old"], removeTags: ["x"] }])).toEqual({ status: "done", result: { assets: [committed], error: null }, refreshed: false }); });
    expect(api.changeTags).toHaveBeenCalledWith("root1", [{ assetId: asset.id, expectedRevision: asset.metadataRevision, addTags: ["old"], removeTags: ["x"] }]);
    expect(result.current.assets[0]!.tags).toEqual(["old"]);
    await act(async () => { expect(await result.current.changeTags([{ asset: committed, addTags: [], removeTags: ["x"] }, { asset: secondRow, addTags: [], removeTags: ["x"] }])).toMatchObject({ status: "done", result: { error: failure } }); });
    await act(async () => { expect(await result.current.changeTags([{ asset: committed, addTags: [], removeTags: ["x"] }])).toEqual({ status: "refused", error: failure }); });
    expect(result.current.error).toBeNull();
    expect(sent(api)).toEqual([]);
  });

  it("changes the notes of several items without a usage event, and tells the caller what was saved before a stop", async () => {
    const committed = { ...scanResult.assets[0]!, notes: "old\nnew", metadataRevision: "rev2" };
    const api = client({ changeNotes: vi.fn().mockResolvedValueOnce({ assets: [committed], error: failure }).mockRejectedValueOnce(failure) });
    const { result } = await loadedHook(api);
    const asset = result.current.assets[0]!;
    const changed = vi.fn();
    const changes = [{ asset, notes: "old\nnew" }, { asset: secondRow, notes: "new" }];
    await act(async () => { expect(await result.current.changeNotes(changes, changed)).toMatchObject({ status: "done", result: { error: failure } }); });
    expect(api.changeNotes).toHaveBeenCalledWith("root1", changes.map(({ asset: { id, metadataRevision }, notes }) => ({ assetId: id, expectedRevision: metadataRevision, notes })));
    expect(changed.mock.calls).toEqual([[[asset, secondRow], [committed]]]);
    expect(result.current.assets[0]!.notes).toBe("old\nnew");
    await act(async () => { expect(await result.current.changeNotes([{ asset: committed, notes: "x" }], changed)).toEqual({ status: "refused", error: failure }); });
    expect(changed).toHaveBeenCalledOnce();
    expect(result.current.error).toBeNull();
    expect(sent(api)).toEqual([]);
  });

  it("tells the caller the rows before and after a tag edit, also for a partial bulk edit, but not after a failure", async () => {
    const committed = { ...scanResult.assets[0]!, tags: ["x"] };
    const api = client({ editTags: vi.fn().mockResolvedValueOnce(committed).mockRejectedValueOnce(failure), bulkEditTags: vi.fn().mockResolvedValueOnce({ assets: [committed], error: failure }).mockResolvedValueOnce({ assets: [], error: failure }) });
    const { result } = await loadedHook(api);
    const asset = result.current.assets[0]!;
    const changed = vi.fn();
    await act(async () => { await result.current.editTags(asset, ["x"], [], changed); });
    expect(changed.mock.calls).toEqual([[[asset], [committed]]]);
    await act(async () => { await result.current.bulkEditTags([asset, secondRow], ["x"], [], changed); });
    expect(changed.mock.calls[1]).toEqual([[asset, secondRow], [committed]]);
    await act(async () => { await result.current.editTags(asset, ["x"], [], changed); });
    await act(async () => { await result.current.bulkEditTags([asset, secondRow], ["x"], [], changed); });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("sends tag_rename only when at least one row committed", async () => {
    const complete = await setupRename();
    await previewNow(complete.result);
    await applyNow(complete.result, queryBinding("old"));
    expect(sent(complete.api)).toEqual([{ name: "tag_rename" }]);

    const partialSome = await setupRename({
      applyTagRename: vi.fn(async () => applyResult({
        committed: [renamedRows[0]!], failed: [previewTargets[1]!], unattempted: [previewTargets[2]!], failingSidecar: ".",
        savedSearches: [], error: failure, outcome: "partial", queryMigrated: false,
      })),
    });
    await previewNow(partialSome.result);
    await applyNow(partialSome.result, queryBinding("old"));
    expect(sent(partialSome.api)).toEqual([{ name: "tag_rename" }]);

    const none = await setupRename({
      applyTagRename: vi.fn(async () => applyResult({
        committed: [], failed: [previewTargets[0]!], unattempted: [previewTargets[1]!, previewTargets[2]!], failingSidecar: ".",
        savedSearches: [], error: failure, outcome: "partial", queryMigrated: false,
      })),
    });
    await previewNow(none.result);
    expect(await applyNow(none.result, queryBinding("old"))).toMatchObject({ status: "applied" });
    expect(sent(none.api)).toEqual([]);

    const rejected = await setupRename({ applyTagRename: vi.fn().mockRejectedValue(failure) });
    await previewNow(rejected.result);
    expect(await applyNow(rejected.result, queryBinding("old"))).toEqual({ status: "failed" });
    expect(sent(rejected.api)).toEqual([]);
  });

  it("sends saved_search_save and saved_search_delete after success only", async () => {
    const api = client();
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.saveSearch("Name", searchFilters("x"))).toBe(true); });
    await act(async () => { expect(await result.current.deleteSearch("s1")).toBe(true); });
    expect(sent(api)).toEqual([{ name: "saved_search_save" }, { name: "saved_search_delete" }]);

    const failing = client({ saveSearch: vi.fn().mockRejectedValue(failure), deleteSearch: vi.fn().mockRejectedValue(failure) });
    const other = await loadedHook(failing);
    await act(async () => { expect(await other.result.current.saveSearch("Name", searchFilters("x"))).toBe(false); });
    await act(async () => { expect(await other.result.current.deleteSearch("s1")).toBe(false); });
    expect(sent(failing)).toEqual([]);
  });

  it("sends metadata_export after a saved export and nothing for a cancelled picker or a failure", async () => {
    const api = client({ exportMetadata: vi.fn().mockResolvedValue({ path: "/backup.json", assetCount: 1 }) });
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.exportMetadata()).toBe(true); });
    expect(sent(api)).toEqual([{ name: "metadata_export" }]);

    const cancelled = client({ exportMetadata: vi.fn().mockResolvedValue(null) });
    const cancelledHook = await loadedHook(cancelled);
    await act(async () => { expect(await cancelledHook.result.current.exportMetadata()).toBe(false); });
    expect(sent(cancelled)).toEqual([]);

    const failing = client({ exportMetadata: vi.fn().mockRejectedValue(failure) });
    const failingHook = await loadedHook(failing);
    await act(async () => { expect(await failingHook.result.current.exportMetadata()).toBe(false); });
    expect(sent(failing)).toEqual([]);
  });

  it("sends asset_reconnect and missing_entry_remove after success only", async () => {
    const api = client();
    const { result } = await loadedHook(api);
    const missing = { ...result.current.assets[0]!, status: "missing" as const, metadataState: "valid" as const, metadataId: "uuid" };
    await act(async () => { expect(await result.current.reconnectAsset(missing, result.current.assets[0]!)).toBe(true); });
    await act(async () => { expect(await result.current.removeMissingEntry(missing)).toBe(true); });
    expect(sent(api)).toEqual([{ name: "asset_reconnect" }, { name: "missing_entry_remove" }]);

    const failing = client({ reconnectAsset: vi.fn().mockRejectedValue(failure), removeMissingEntry: vi.fn().mockRejectedValue(failure) });
    const other = await loadedHook(failing);
    const target = other.result.current.assets[0]!;
    await act(async () => { expect(await other.result.current.reconnectAsset(missing, target)).toBe(false); });
    await act(async () => { expect(await other.result.current.removeMissingEntry(missing)).toBe(false); });
    expect(sent(failing)).toEqual([]);
  });

  it("sends asset_trash when at least one item moved, including a partial result, and not for zero or a rejection", async () => {
    const api = client();
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.deleteAssets(result.current.assets)).toBe(true); });
    expect(sent(api)).toEqual([{ name: "asset_trash" }]);

    const partial = client({ deleteAssets: vi.fn().mockResolvedValue({ completedIds: ["path:a.stl"], error: failure }) });
    const partialHook = await loadedHook(partial);
    await act(async () => { expect(await partialHook.result.current.deleteAssets([partialHook.result.current.assets[0]!, secondRow])).toBe(false); });
    expect(sent(partial)).toEqual([{ name: "asset_trash" }]);

    const zero = client({ deleteAssets: vi.fn().mockResolvedValue({ completedIds: [], error: failure }) });
    const zeroHook = await loadedHook(zero);
    await act(async () => { expect(await zeroHook.result.current.deleteAssets(zeroHook.result.current.assets)).toBe("nothing-moved"); });
    expect(sent(zero)).toEqual([]);

    const rejected = client({ deleteAssets: vi.fn().mockRejectedValue(failure) });
    const rejectedHook = await loadedHook(rejected);
    await act(async () => { expect(await rejectedHook.result.current.deleteAssets(rejectedHook.result.current.assets)).toBe("nothing-moved"); });
    expect(sent(rejected)).toEqual([]);
  });

  it("sends asset_open, asset_reveal and path_copy (both copy actions) after success and nothing on failure", async () => {
    const api = client();
    const { result } = await loadedHook(api);
    for (const action of ["open", "reveal", "copyFullPath", "copyRelativePath"] as const) {
      await act(async () => { expect(await result.current.performAction(result.current.assets[0]!, action)).toBe(true); });
    }
    expect(sent(api)).toEqual([{ name: "asset_open" }, { name: "asset_reveal" }, { name: "path_copy" }, { name: "path_copy" }]);

    const failing = client({ performAction: vi.fn().mockRejectedValue(failure) });
    const other = await loadedHook(failing);
    await act(async () => { expect(await other.result.current.performAction(other.result.current.assets[0]!, "open")).toBe(false); });
    expect(sent(failing)).toEqual([]);
  });

  it("sends library_add only when the library list grows, and never library_switch for it", async () => {
    const api = client({ choose: vi.fn().mockResolvedValue(bothLibraries) });
    const { result } = await loadedHook(api);
    await act(() => result.current.chooseLibrary());
    expect(result.current.library?.id).toBe("root2");
    expect(sent(api)).toEqual([{ name: "library_add" }]);

    const cancelled = client({ choose: vi.fn().mockResolvedValue(null) });
    const cancelledHook = await loadedHook(cancelled);
    await act(() => cancelledHook.result.current.chooseLibrary());
    expect(sent(cancelled)).toEqual([]);

    const already = client({ choose: vi.fn().mockResolvedValue(registered) });
    const alreadyHook = await loadedHook(already);
    await act(() => alreadyHook.result.current.chooseLibrary());
    expect(sent(already)).toEqual([]);

    const failing = client({ choose: vi.fn().mockRejectedValue(failure) });
    const failingHook = await loadedHook(failing);
    await act(() => failingHook.result.current.chooseLibrary());
    expect(sent(failing)).toEqual([]);
  });

  it("sends library_remove when the list shrinks and nothing on failure", async () => {
    const api = client();
    const { result } = await loadedHook(api);
    await act(() => result.current.removeLibrary("root1"));
    expect(sent(api)).toEqual([{ name: "library_remove" }]);

    const failing = client({ remove: vi.fn().mockRejectedValue(failure) });
    const other = await loadedHook(failing);
    await act(() => other.result.current.removeLibrary("root1"));
    expect(sent(failing)).toEqual([]);
  });

  it("sends library_switch when another library becomes active and nothing for the same library or a failure", async () => {
    const api = client({ load: vi.fn().mockResolvedValue(bothLibraries), activate: vi.fn(async (id: string) => ({ ...bothLibraries, activeLibraryId: id })) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await act(() => result.current.activateLibrary("root1"));
    expect(sent(api)).toEqual([{ name: "library_switch" }]);
    await act(() => result.current.activateLibrary("root1"));
    expect(sent(api)).toEqual([{ name: "library_switch" }]);

    const failing = client({ activate: vi.fn().mockRejectedValue(failure) });
    const other = await loadedHook(failing);
    await act(() => other.result.current.activateLibrary("root2"));
    expect(sent(failing)).toEqual([]);
  });

  it("sends theme_change with the committed theme and nothing when the save fails", async () => {
    const api = client();
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.setTheme("coral")).toBe(true); });
    expect(sent(api)).toEqual([{ name: "theme_change", theme: "coral" }]);

    const failing = client({ setTheme: vi.fn().mockRejectedValue(failure) });
    const other = await loadedHook(failing);
    await act(async () => { expect(await other.result.current.setTheme("coral")).toBe(false); });
    expect(sent(failing)).toEqual([]);
  });
});

describe("library_scanned", () => {
  it("is sent once per library per launch with the size range, even after a rescan or a return to that library", async () => {
    const api = client({
      load: vi.fn().mockResolvedValue({ ...bothLibraries, activeLibraryId: "root1", usage: sharing }),
      activate: vi.fn(async (id: string) => ({ ...bothLibraries, activeLibraryId: id, usage: sharing })),
    });
    const { result } = await loadedHook(api);
    expect(sent(api)).toEqual([{ name: "library_scanned", size_range: "under_100" }]);
    await act(() => result.current.rescan());
    expect(api.scan).toHaveBeenCalledTimes(2);
    expect(sent(api)).toHaveLength(1);
    await act(() => result.current.activateLibrary("root2"));
    await waitFor(() => expect(sent(api).filter((event) => event.name === "library_scanned")).toHaveLength(2));
    await act(() => result.current.activateLibrary("root1"));
    await waitFor(() => expect(api.scan).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(result.current.scanning).toBe(false));
    expect(sent(api).filter((event) => event.name === "library_scanned")).toHaveLength(2);
  });

  it("maps the scanned row count to a size range", async () => {
    const rows = Array.from({ length: 150 }, (_, index) => ({ ...scanResult.assets[0]!, id: `path:${index}.stl`, relativePath: `${index}.stl` }));
    const api = client({
      load: vi.fn().mockResolvedValue({ ...registered, usage: sharing }),
      scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: rows })),
    });
    renderHook(() => useLibrary(api));
    await waitFor(() => expect(sent(api)).toEqual([{ name: "library_scanned", size_range: "100_1k" }]));
  });

  it("is not marked while undecided: a scan then sends nothing, and the next completed scan after opting in sends one", async () => {
    const api = client({ load: vi.fn().mockResolvedValue({ ...registered, usage: undecided }) });
    const { result } = await loadedHook(api);
    expect(sent(api)).toEqual([]);
    await act(() => result.current.rescan());
    expect(sent(api)).toEqual([]);
    vi.mocked(api.setUsageConsent).mockResolvedValue({ status: "saved", usage: sharing });
    await act(async () => { await result.current.setUsageConsent("granted"); });
    expect(result.current.state.usage).toEqual(sharing);
    expect(sent(api)).toEqual([]);
    await act(() => result.current.rescan());
    expect(sent(api)).toEqual([{ name: "library_scanned", size_range: "under_100" }]);
    await act(() => result.current.rescan());
    expect(sent(api)).toHaveLength(1);
  });

  it("is not sent when the scan fails", async () => {
    const api = client({ load: vi.fn().mockResolvedValue({ ...registered, usage: sharing }), scan: vi.fn().mockRejectedValue(failure) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.error).toEqual(failure));
    expect(sent(api)).toEqual([]);
  });
});

describe("setUsageConsent", () => {
  it("reaches native while a scan is pending without restarting the scan", async () => {
    const pendingScan = deferred<ScanResult>();
    const api = client({ load: vi.fn().mockResolvedValue({ ...registered, usage: sharing }), scan: vi.fn(() => pendingScan.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.scanning).toBe(true));
    let outcome!: Awaited<ReturnType<typeof result.current.setUsageConsent>>;
    await act(async () => { outcome = await result.current.setUsageConsent("declined"); });
    expect(api.setUsageConsent).toHaveBeenCalledExactlyOnceWith("declined");
    expect(outcome).toEqual({ status: "saved", usage: notSharing });
    expect(result.current.state.usage).toEqual(notSharing);
    expect(api.scan).toHaveBeenCalledTimes(1);
    expect(result.current.scanning).toBe(true);
    await act(async () => { pendingScan.resolve({ ...scanResult, scanId: vi.mocked(api.scan).mock.calls[0]![1] }); });
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    expect(api.scan).toHaveBeenCalledTimes(1);
  });

  it("reaches native while the operation lock is held by another native operation", async () => {
    const pendingEdit = deferred<(typeof scanResult.assets)[number]>();
    const api = client({ editTags: vi.fn(() => pendingEdit.promise) });
    const { result } = await loadedHook(api);
    let edit!: Promise<boolean>;
    act(() => { edit = result.current.editTags(result.current.assets[0]!, ["x"], []); });
    expect(result.current.editingAssetId).toBe("path:a.stl");
    await act(async () => { await result.current.setUsageConsent("declined"); });
    expect(api.setUsageConsent).toHaveBeenCalledExactlyOnceWith("declined");
    expect(result.current.editingAssetId).toBe("path:a.stl");
    await act(async () => { pendingEdit.resolve({ ...scanResult.assets[0]!, tags: ["x"] }); expect(await edit).toBe(true); });
    expect(result.current.editingAssetId).toBeNull();
  });

  it("sends one native call for a double click: the second call reports busy and the first result stands", async () => {
    const pending = deferred<UsageConsentResultValue>();
    const api = client({ setUsageConsent: vi.fn(() => pending.promise) });
    const { result } = await loadedHook(api);
    let first!: Promise<UsageConsentResultValue>;
    let again!: Promise<UsageConsentResultValue>;
    act(() => {
      first = result.current.setUsageConsent("granted");
      again = result.current.setUsageConsent("granted");
    });
    expect(result.current.savingUsage).toBe(true);
    expect(await again).toEqual({ status: "busy" });
    expect(api.setUsageConsent).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve({ status: "saved", usage: sharing }); expect(await first).toEqual({ status: "saved", usage: sharing }); });
    expect(result.current.savingUsage).toBe(false);
    expect(result.current.state.usage).toEqual(sharing);
    expect(api.setUsageConsent).toHaveBeenCalledTimes(1);
  });

  it("merges a stoppedNotSaved result and lets a later library switch carry native's value", async () => {
    const api = client({
      load: vi.fn().mockResolvedValue({ ...registered, usage: sharing }),
      setUsageConsent: vi.fn().mockResolvedValue({ status: "stoppedNotSaved", reason: "busy", usage: stoppedUsage }),
      activate: vi.fn().mockResolvedValue({ ...registered, usage: sharing }),
    });
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.setUsageConsent("declined")).toEqual({ status: "stoppedNotSaved", reason: "busy", usage: stoppedUsage }); });
    expect(result.current.state.usage).toEqual({ available: true, consent: "declined", saved: false });
    expect(result.current.error).toBeNull();
    await act(() => result.current.activateLibrary("root1"));
    expect(result.current.state.usage).toEqual(sharing);
  });

  it.each([
    ["busy", { status: "busy" } as const],
    ["failed", { status: "failed" } as const],
  ])("leaves usage unchanged for a %s result", async (_name, outcome) => {
    const api = client({ load: vi.fn().mockResolvedValue({ ...registered, usage: sharing }), setUsageConsent: vi.fn().mockResolvedValue(outcome) });
    const { result } = await loadedHook(api);
    const before = result.current.state.usage;
    await act(async () => { expect(await result.current.setUsageConsent("declined")).toEqual(outcome); });
    expect(result.current.state.usage).toBe(before);
    expect(result.current.state.usage).toEqual(sharing);
  });

  it("keeps a saved decline when a later Turn on comes back busy", async () => {
    const setUsageConsent = vi.fn<LibraryClient["setUsageConsent"]>()
      .mockResolvedValueOnce({ status: "saved", usage: notSharing })
      .mockResolvedValueOnce({ status: "busy" });
    const api = client({ load: vi.fn().mockResolvedValue({ ...registered, usage: undecided }), setUsageConsent });
    const { result } = await loadedHook(api);
    await act(async () => { await result.current.setUsageConsent("declined"); });
    expect(result.current.state.usage).toEqual({ available: true, consent: "declined", saved: true });
    await act(async () => { expect(await result.current.setUsageConsent("granted")).toEqual({ status: "busy" }); });
    expect(result.current.state.usage).toEqual({ available: true, consent: "declined", saved: true });
  });

  it("turns a rejected invoke into a failed result without usage", async () => {
    const api = client({ load: vi.fn().mockResolvedValue({ ...registered, usage: sharing }), setUsageConsent: vi.fn().mockRejectedValue(failure) });
    const { result } = await loadedHook(api);
    let outcome!: UsageConsentResultValue;
    await act(async () => { outcome = await result.current.setUsageConsent("declined"); });
    expect(outcome).toEqual({ status: "failed" });
    expect(outcome.usage).toBeUndefined();
    expect(result.current.state.usage).toEqual(sharing);
    expect(result.current.savingUsage).toBe(false);
    // The lock was released: the next call reaches native again.
    await act(async () => { await result.current.setUsageConsent("declined"); });
    expect(api.setUsageConsent).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["saved", { status: "saved", usage: notSharing } as UsageConsentResultValue],
    ["busy", { status: "busy" } as UsageConsentResultValue],
    ["failed", { status: "failed" } as UsageConsentResultValue],
    ["stoppedNotSaved", { status: "stoppedNotSaved", reason: "failed", usage: stoppedUsage } as UsageConsentResultValue],
  ])("never sets the global error for a %s result", async (_name, outcome) => {
    const api = client({ setUsageConsent: vi.fn().mockResolvedValue(outcome) });
    const { result } = await loadedHook(api);
    await act(async () => { await result.current.setUsageConsent("declined"); });
    expect(result.current.error).toBeNull();
  });

  it("never sets the global error for a rejected invoke", async () => {
    const api = client({ setUsageConsent: vi.fn().mockRejectedValue(failure) });
    const { result } = await loadedHook(api);
    await act(async () => { await result.current.setUsageConsent("declined"); });
    expect(result.current.error).toBeNull();
  });
});
type UsageConsentResultValue = Awaited<ReturnType<LibraryClient["setUsageConsent"]>>;

// Background refresh (T10). A manual clock drives the scheduler, so gaps and backoffs are deterministic.

function manualClock() {
  let time = 0;
  let nextHandle = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const clock: RefreshClock = {
    now: () => time,
    setTimer: (callback, ms) => { nextHandle += 1; timers.set(nextHandle, { at: time + ms, callback }); return nextHandle; },
    clearTimer: (handle) => { timers.delete(handle as number); },
  };
  const advance = (ms: number) => {
    const end = time + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      time = due[1].at;
      due[1].callback();
    }
    time = end;
  };
  return { clock, advance };
}

// jsdom gives no file: import.meta.url; vitest runs from the repository root.
const staleFixture = JSON.parse(readFileSync(resolve(process.cwd(), "fixtures/stale-messages.json"), "utf8")) as string[];
const editingStale = staleFixture.filter((message) => message.endsWith("rescan before editing"));
const deletingStale = staleFixture.filter((message) => message.endsWith("rescan before deleting"));
const CHANGED_ONE = "This item changed outside the app. The list is updated; try again.";
const CHANGED_SOME = "Some items changed outside the app. The list is updated; try again.";
const baseRow = scanResult.assets[0]!;
const rowB: Asset = { ...baseRow, id: "path:b.stl", name: "b.stl", relativePath: "b.stl", metadataRevision: "rev-b" };
const outsideRow: Asset = { ...baseRow, metadataRevision: "rev-outside", tags: ["outside"], status: "ready" };

function changedReply(rows: Asset[], committed = true, token = "token-changed"): LibraryClient["refresh"] {
  return vi.fn(async (libraryId: string, scanId: string) => ({
    status: "changed", committed,
    result: { ...scanResult, libraryId, scanId, assets: rows, catalogToken: token, scannedAt: "2026-11-28T10:00:00Z" },
  } satisfies RefreshOutcome));
}

type Hook = ReturnType<typeof useLibrary>;

async function setupRefresh(overrides: Partial<LibraryClient> = {}) {
  const ticks = manualClock();
  // The watch arm stays pending, so arming (which dirties the scheduler) never adds a refresh here.
  const api = client({ watchLibrary: vi.fn(() => new Promise<WatchArm>(() => {})), ...overrides });
  const renders: Hook[] = [];
  const hook = renderHook(() => { const value = useLibrary(api, ticks.clock); renders.push(value); return value; });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await waitFor(() => expect(hook.result.current.scanning).toBe(false));
  return { api, ticks, renders, ...hook };
}

/** Dirties the scheduler with a window focus past the focus throttle, so a refresh starts. */
async function startRefresh(result: { current: Hook }, ticks: ReturnType<typeof manualClock>) {
  await act(async () => {
    ticks.advance(FOCUS_THROTTLE_MS);
    result.current.notifyRefreshFocus();
  });
}

function refreshCalls(api: LibraryClient, known?: string | null) {
  const calls = vi.mocked(api.refresh).mock.calls;
  return known === undefined ? calls : calls.filter((call) => call[2] === known);
}

describe("background refresh", () => {
  describe("applying results", () => {
    it("replaces rows on changed, with scanning false throughout", async () => {
      const { api, ticks, renders, result } = await setupRefresh({ refresh: changedReply([baseRow, rowB]) });
      const from = renders.length;
      await startRefresh(result, ticks);
      await waitFor(() => expect(result.current.assets.map((row) => row.id)).toEqual(["path:a.stl", "path:b.stl"]));
      expect(refreshCalls(api)).toHaveLength(1);
      expect(renders.slice(from).every((render) => !render.scanning && render.progress === 1)).toBe(true);
      expect(api.scan).toHaveBeenCalledTimes(1);
    });

    it("keeps the assets identity on unchanged and sends the applied token", async () => {
      const { api, ticks, result } = await setupRefresh();
      const before = result.current.assets;
      await startRefresh(result, ticks);
      await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
      expect(vi.mocked(api.refresh).mock.calls[0]![2]).toBe("token-root1");
      await act(async () => {});
      expect(result.current.assets).toBe(before);
    });

    it("delivers a dropped changed result on the next refresh", async () => {
      const first = deferred<RefreshOutcome>();
      const refresh = vi.fn<LibraryClient["refresh"]>()
        .mockImplementationOnce(() => first.promise)
        .mockImplementation(changedReply([outsideRow]));
      const { api, ticks, result } = await setupRefresh({ refresh });
      let blocked = false;
      act(() => result.current.setGetRefreshBlocked(() => blocked));
      await startRefresh(result, ticks);
      const scanId = vi.mocked(api.refresh).mock.calls[0]![1];
      blocked = true;
      await act(async () => first.resolve({ status: "changed", committed: true, result: { ...scanResult, scanId, assets: [outsideRow], catalogToken: "token-changed" } }));
      expect(result.current.assets[0]!.metadataRevision).toBe("rev1");
      blocked = false;
      await act(async () => { ticks.advance(MIN_GAP_MS); result.current.setRefreshBlocked(false); });
      await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
      expect(vi.mocked(api.refresh).mock.calls[1]![2]).toBeNull();
      await waitFor(() => expect(result.current.assets[0]!.metadataRevision).toBe("rev-outside"));
    });

    it("sends the rename preview's token, so an unchanged disk stays unchanged", async () => {
      const ticks = manualClock();
      const api = client({ load: vi.fn().mockResolvedValue(renameState), previewTagRename: readyPreview(), applyTagRename: vi.fn(async () => applyResult()), watchLibrary: vi.fn(() => new Promise<WatchArm>(() => {})) });
      const { result } = renderHook(() => useLibrary(api, ticks.clock));
      await waitFor(() => expect(result.current.assets).toHaveLength(1));
      expect((await previewNow(result)).status).toBe("ready");
      const before = result.current.assets;
      await startRefresh(result, ticks);
      await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
      expect(vi.mocked(api.refresh).mock.calls[0]![2]).toBe("token-preview");
      await act(async () => {});
      expect(result.current.assets).toBe(before);
    });

    it("updates lastScanAt only when the refresh committed", async () => {
      const refresh = vi.fn<LibraryClient["refresh"]>()
        .mockImplementationOnce(changedReply([outsideRow], false, "token-a"))
        .mockImplementationOnce(changedReply([baseRow, rowB], true, "token-b"));
      const { ticks, result } = await setupRefresh({ refresh });
      await startRefresh(result, ticks);
      await waitFor(() => expect(result.current.assets[0]!.metadataRevision).toBe("rev-outside"));
      expect(result.current.library?.lastScanAt).toBe(scanResult.scannedAt);
      await startRefresh(result, ticks);
      await waitFor(() => expect(result.current.assets).toHaveLength(2));
      expect(result.current.library?.lastScanAt).toBe("2026-11-28T10:00:00Z");
      expect(result.current.library?.assetCount).toBe(2);
    });
  });

  describe("races and cancellation", () => {
    it("discards a result when an edit starts and ends during the refresh", async () => {
      const pending = deferred<RefreshOutcome>();
      const { api, ticks, result } = await setupRefresh({ refresh: vi.fn(() => pending.promise) });
      await startRefresh(result, ticks);
      const scanId = vi.mocked(api.refresh).mock.calls[0]![1];
      await act(async () => { await result.current.editTags(baseRow, ["mine"], []); });
      await act(async () => pending.resolve({ status: "changed", committed: true, result: { ...scanResult, scanId, assets: [outsideRow], catalogToken: "token-changed" } }));
      expect(result.current.assets[0]!.tags).toEqual(["mine"]);
    });

    it("cancels a running refresh when blocked and leaves the rows untouched", async () => {
      const pending = deferred<RefreshOutcome>();
      const { api, ticks, result } = await setupRefresh({ refresh: vi.fn(() => pending.promise) });
      await startRefresh(result, ticks);
      const scanId = vi.mocked(api.refresh).mock.calls[0]![1];
      act(() => result.current.setRefreshBlocked(true));
      expect(api.cancelScan).toHaveBeenCalledWith("root1", scanId);
      await act(async () => pending.resolve({ status: "changed", committed: true, result: { ...scanResult, scanId, assets: [outsideRow], catalogToken: "token-changed" } }));
      expect(result.current.assets[0]!.metadataRevision).toBe("rev1");
    });

    it("does not apply a result that resolves while getRefreshBlocked is true", async () => {
      const pending = deferred<RefreshOutcome>();
      const { api, ticks, result } = await setupRefresh({ refresh: vi.fn(() => pending.promise) });
      await startRefresh(result, ticks);
      const scanId = vi.mocked(api.refresh).mock.calls[0]![1];
      act(() => result.current.setGetRefreshBlocked(() => true));
      await act(async () => pending.resolve({ status: "changed", committed: true, result: { ...scanResult, scanId, assets: [outsideRow], catalogToken: "token-changed" } }));
      expect(result.current.assets[0]!.metadataRevision).toBe("rev1");
    });

    it("cancels a running refresh on a manual Rescan", async () => {
      const pending = deferred<RefreshOutcome>();
      const { api, ticks, result } = await setupRefresh({ refresh: vi.fn(() => pending.promise) });
      await startRefresh(result, ticks);
      const scanId = vi.mocked(api.refresh).mock.calls[0]![1];
      await act(async () => { await result.current.rescan(); });
      expect(api.cancelScan).toHaveBeenCalledWith("root1", scanId);
      await act(async () => pending.resolve({ status: "changed", committed: true, result: { ...scanResult, scanId, assets: [outsideRow], catalogToken: "token-changed" } }));
      expect(result.current.assets[0]!.metadataRevision).toBe("rev1");
    });

    it("pauses after Stop until the next Rescan", async () => {
      const slow = deferred<ScanResult | null>();
      const { api, ticks, result } = await setupRefresh();
      vi.mocked(api.scan).mockImplementationOnce(() => slow.promise);
      act(() => { void result.current.rescan(); });
      await act(async () => { await result.current.cancelScan(); });
      expect(result.current.paused).toBe(true);
      await startRefresh(result, ticks);
      await act(async () => { ticks.advance(DEGRADED_TEST_MS); });
      expect(api.refresh).not.toHaveBeenCalled();
      await act(async () => { await result.current.rescan(); });
      expect(result.current.paused).toBe(false);
      await startRefresh(result, ticks);
      await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    });
  });

  describe("errors", () => {
    it("shows the folder-unavailable notice and keeps the rows", async () => {
      const { ticks, result } = await setupRefresh({ refresh: vi.fn().mockRejectedValue({ message: "Could not scan library", path: "/selected/library", details: "Library root unavailable" }) });
      await startRefresh(result, ticks);
      await waitFor(() => expect(result.current.refreshProblem).toBe("Library folder unavailable, showing last scan"));
      expect(result.current.assets).toHaveLength(1);
      expect(result.current.error).toBeNull();
    });

    it("shows the generic notice for other refresh failures", async () => {
      const { ticks, result } = await setupRefresh({ refresh: vi.fn().mockRejectedValue({ message: "Library state unavailable", path: null, details: null }) });
      await startRefresh(result, ticks);
      await waitFor(() => expect(result.current.refreshProblem).toBe("Couldn't check for changes, showing last scan"));
    });

    it("shows no notice when no rows are shown", async () => {
      const { api, ticks, result } = await setupRefresh({
        scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [] })),
        refresh: vi.fn().mockRejectedValue({ message: "Could not scan library", path: null, details: null }),
      });
      await startRefresh(result, ticks);
      await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(result.current.refreshProblem).toBeNull();
    });

    it("shows rows and clears a failed manual scan's error when a refresh changes", async () => {
      const { api, ticks, result } = await setupRefresh({ refresh: changedReply([outsideRow]) });
      vi.mocked(api.scan).mockRejectedValueOnce({ message: "Could not scan library", path: "/selected/library", details: "busy" });
      await act(async () => { await result.current.rescan(); });
      expect(result.current.error?.message).toBe("Could not scan library");
      expect(result.current.assets).toHaveLength(0);
      await startRefresh(result, ticks);
      await waitFor(() => expect(result.current.assets).toEqual([outsideRow]));
      expect(result.current.error).toBeNull();
      expect(vi.mocked(api.refresh).mock.calls[0]![2]).toBeNull();
    });

    it("does not clear an operation error", async () => {
      const { ticks, result } = await setupRefresh({
        refresh: changedReply([outsideRow]),
        editTags: vi.fn().mockRejectedValue({ message: "Disk full", path: null, details: null }),
      });
      await act(async () => { await result.current.editTags(baseRow, ["x"], []); });
      expect(result.current.error?.message).toBe("Disk full");
      await startRefresh(result, ticks);
      await waitFor(() => expect(result.current.assets).toEqual([outsideRow]));
      expect(result.current.error?.message).toBe("Disk full");
    });
  });

  describe("stale recovery", () => {
    it.each(editingStale)("recovers a thrown editTags error: %s", async (message) => {
      const { api, result } = await setupRefresh({ refresh: changedReply([outsideRow]), editTags: vi.fn().mockRejectedValue({ message, path: null, details: null }) });
      let outcome: boolean | undefined;
      await act(async () => { outcome = await result.current.editTags(baseRow, ["x"], []); });
      expect(outcome).toBe(false);
      expect(refreshCalls(api, null)).toHaveLength(1);
      expect(result.current.error).toEqual({ message: CHANGED_ONE, path: null, details: message });
      expect(result.current.assets).toEqual([outsideRow]);
      expect(result.current.editingAssetId).toBeNull();
    });

    it("recovers a thrown bulk preflight error with the plural text", async () => {
      const message = "Manifest changed during bulk preflight; rescan before editing";
      const { api, result } = await setupRefresh({
        scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [baseRow, rowB] })),
        refresh: changedReply([outsideRow, rowB]),
        bulkEditTags: vi.fn().mockRejectedValue({ message, path: null, details: null }),
      });
      await waitFor(() => expect(result.current.assets).toHaveLength(2));
      let outcome: unknown;
      await act(async () => { outcome = await result.current.bulkEditTags([baseRow, rowB], ["x"], []); });
      expect(outcome).toEqual({ status: "stale-refreshed" });
      expect(refreshCalls(api, null)).toHaveLength(1);
      expect(result.current.error).toEqual({ message: CHANGED_SOME, path: null, details: message });
    });

    it("recovers a partial bulk result whose details hold the stale text", async () => {
      const details = "Manifest changed before replacement; rescan before editing";
      const partial: BulkTagResult = {
        assets: [{ ...baseRow, tags: ["x"], metadataRevision: "rev2" }],
        error: { message: "Bulk tag edit partially applied: 1 of 2 selected assets completed; remaining changes were not applied", path: "/selected/library/.asset-tags.json", details },
      };
      const { api, result } = await setupRefresh({
        scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [baseRow, rowB] })),
        refresh: changedReply([outsideRow, rowB]),
        bulkEditTags: vi.fn().mockResolvedValue(partial),
      });
      await waitFor(() => expect(result.current.assets).toHaveLength(2));
      let outcome: unknown;
      await act(async () => { outcome = await result.current.bulkEditTags([baseRow, rowB], ["x"], []); });
      expect(outcome).toEqual({ status: "stale-refreshed" });
      expect(refreshCalls(api, null)).toHaveLength(1);
      expect(result.current.error?.message).toBe(CHANGED_SOME);
      expect(result.current.assets).toEqual([outsideRow, rowB]);
    });

    it.each(deletingStale)("recovers a thrown deleteAssets error for one item: %s", async (message) => {
      const { api, result } = await setupRefresh({ refresh: changedReply([outsideRow]), deleteAssets: vi.fn().mockRejectedValue({ message, path: null, details: null }) });
      let outcome: unknown;
      await act(async () => { outcome = await result.current.deleteAssets([baseRow]); });
      expect(outcome).toEqual({ status: "stale-refreshed" });
      expect(refreshCalls(api, null)).toHaveLength(1);
      expect(result.current.error).toEqual({ message: CHANGED_ONE, path: null, details: message });
    });

    it.each(deletingStale)("recovers a partial deleteAssets result and keeps its count: %s", async (message) => {
      const partial: TrashResult = { completedIds: ["path:a.stl"], error: { message, path: null, details: null } };
      const { api, result } = await setupRefresh({
        scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [baseRow, rowB] })),
        refresh: changedReply([rowB]),
        deleteAssets: vi.fn().mockResolvedValue(partial),
      });
      await waitFor(() => expect(result.current.assets).toHaveLength(2));
      let outcome: unknown;
      await act(async () => { outcome = await result.current.deleteAssets([baseRow, rowB]); });
      expect(outcome).toEqual({ status: "stale-refreshed" });
      expect(refreshCalls(api, null)).toHaveLength(1);
      expect(result.current.error?.message).toBe(`1 of 2 items moved to Trash / Recycle Bin. ${CHANGED_SOME}`);
    });

    it("keeps the count for a partial delete of 5 with 3 moved", async () => {
      const rows = Array.from({ length: 5 }, (_, index) => ({ ...baseRow, id: `path:${index}.stl`, name: `${index}.stl`, relativePath: `${index}.stl`, metadataRevision: `rev-${index}` }));
      const partial: TrashResult = { completedIds: rows.slice(0, 3).map((row) => row.id), error: { message: "Asset changed since scan; rescan before deleting", path: null, details: null } };
      const { result } = await setupRefresh({
        scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: rows })),
        refresh: changedReply(rows.slice(3)),
        deleteAssets: vi.fn().mockResolvedValue(partial),
      });
      await waitFor(() => expect(result.current.assets).toHaveLength(5));
      await act(async () => { await result.current.deleteAssets(rows); });
      expect(result.current.error?.message.startsWith("3 of 5 items moved")).toBe(true);
    });

    it("uses the singular text for a 0-of-1 partial delete", async () => {
      const partial: TrashResult = { completedIds: [], error: { message: "Asset was absent during scan; rescan before deleting", path: null, details: null } };
      const { result } = await setupRefresh({ refresh: changedReply([outsideRow]), deleteAssets: vi.fn().mockResolvedValue(partial) });
      await act(async () => { await result.current.deleteAssets([baseRow]); });
      expect(result.current.error?.message).toBe(`0 of 1 items moved to Trash / Recycle Bin. ${CHANGED_ONE}`);
    });

    it("uses the plural text for a thrown delete with 3 targets and a thrown bulk edit with 2", async () => {
      const rows = [baseRow, rowB, { ...baseRow, id: "path:c.stl", name: "c.stl", relativePath: "c.stl", metadataRevision: "rev-c" }];
      const { result } = await setupRefresh({
        scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: rows })),
        refresh: changedReply(rows),
        deleteAssets: vi.fn().mockRejectedValue({ message: "Asset changed since scan; rescan before deleting", path: null, details: null }),
        bulkEditTags: vi.fn().mockRejectedValue({ message: "Metadata changed since scan; rescan before editing", path: null, details: null }),
      });
      await waitFor(() => expect(result.current.assets).toHaveLength(3));
      await act(async () => { await result.current.deleteAssets(rows); });
      expect(result.current.error?.message).toBe(CHANGED_SOME);
      await act(async () => { await result.current.bulkEditTags(rows.slice(0, 2), ["x"], []); });
      expect(result.current.error?.message).toBe(CHANGED_SOME);
    });

    it("returns the refreshed row from a stale editNotes with the generic text", async () => {
      const noted = { ...baseRow, notes: "draft base" };
      const outside = { ...noted, metadataRevision: "rev-outside" };
      const { result } = await setupRefresh({
        scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [noted] })),
        refresh: changedReply([outside]),
        editNotes: vi.fn().mockRejectedValue({ message: "Metadata changed since scan; rescan before editing", path: null, details: null }),
      });
      let outcome: unknown;
      await act(async () => { outcome = await result.current.editNotes(noted, "my text", "draft base"); });
      expect(outcome).toEqual({ status: "stale-refreshed", asset: outside });
      expect(result.current.error?.message).toBe(CHANGED_ONE);
    });

    it("says the notes also changed, with the outside notes in details", async () => {
      const outside = { ...baseRow, notes: "changed elsewhere", metadataRevision: "rev-outside" };
      const { result } = await setupRefresh({
        refresh: changedReply([outside]),
        editNotes: vi.fn().mockRejectedValue({ message: "Metadata changed since scan; rescan before editing", path: null, details: null }),
      });
      await act(async () => { await result.current.editNotes(baseRow, "my text", ""); });
      expect(result.current.error).toEqual({ message: "Notes for this item also changed outside the app. Your text is kept; Save will replace them.", path: null, details: "changed elsewhere" });
    });

    it("uses the generic text when the refreshed row has no notes field and the draft started empty", async () => {
      const outside: Asset = { ...baseRow, metadataRevision: "rev-outside" };
      delete outside.notes;
      const { result } = await setupRefresh({
        refresh: changedReply([outside]),
        editNotes: vi.fn().mockRejectedValue({ message: "Metadata changed since scan; rescan before editing", path: null, details: null }),
      });
      await act(async () => { await result.current.editNotes(baseRow, "my text", ""); });
      expect(result.current.error?.message).toBe(CHANGED_ONE);
    });

    it("keeps the native message and nudges the scheduler when the recovery refresh finds no change", async () => {
      const message = "Metadata changed since scan; rescan before editing";
      const { api, ticks, result } = await setupRefresh({ editTags: vi.fn().mockRejectedValue({ message, path: null, details: null }) });
      await act(async () => { await result.current.editTags(baseRow, ["x"], []); });
      expect(refreshCalls(api, null)).toHaveLength(1);
      expect(result.current.error?.message).toBe(message);
      await act(async () => { ticks.advance(MIN_GAP_MS); });
      await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
      expect(vi.mocked(api.refresh).mock.calls[1]![2]).toBe("token-root1");
    });

    it("does not map a duplicate UUID error", async () => {
      const message = "Duplicate metadata UUID; rescan before editing";
      const { api, result } = await setupRefresh({ editTags: vi.fn().mockRejectedValue({ message, path: null, details: null }) });
      await act(async () => { await result.current.editTags(baseRow, ["x"], []); });
      expect(api.refresh).not.toHaveBeenCalled();
      expect(result.current.error?.message).toBe(message);
    });

    it("leaves a rename apply error unmapped", async () => {
      const message = "Metadata changed since scan; rescan before editing";
      const ticks = manualClock();
      const api = client({ load: vi.fn().mockResolvedValue(renameState), previewTagRename: readyPreview(), applyTagRename: vi.fn().mockRejectedValue({ message, path: null, details: null }), watchLibrary: vi.fn(() => new Promise<WatchArm>(() => {})) });
      const { result } = renderHook(() => useLibrary(api, ticks.clock));
      await waitFor(() => expect(result.current.assets).toHaveLength(1));
      expect((await previewNow(result)).status).toBe("ready");
      expect((await applyNow(result, queryBinding(""))).status).toBe("failed");
      expect(api.refresh).not.toHaveBeenCalled();
      expect(result.current.error?.message).toBe(message);
    });

    it("lets the editTags retry succeed at once", async () => {
      const editTags = vi.fn<LibraryClient["editTags"]>()
        .mockRejectedValueOnce({ message: "Metadata changed since scan; rescan before editing", path: null, details: null })
        .mockImplementation(async (_libraryId, _assetId, _revision, addTags) => ({ ...outsideRow, tags: ["outside", ...addTags], metadataRevision: "rev-after" }));
      const { result } = await setupRefresh({ refresh: changedReply([outsideRow]), editTags });
      await act(async () => { await result.current.editTags(baseRow, ["x"], []); });
      let retried: boolean | undefined;
      await act(async () => { retried = await result.current.editTags(result.current.assets[0]!, ["x"], []); });
      expect(retried).toBe(true);
      expect(editTags.mock.calls[1]![2]).toBe("rev-outside");
    });
  });

  it("clears the refresh notice on a library switch", async () => {
      const other: LibraryState = { libraries: [...registered.libraries, { id: "root2", name: "Other", rootPath: "/other", assetCount: 0, lastScanAt: null }], activeLibraryId: "root2" };
      const { ticks, result } = await setupRefresh({
        refresh: vi.fn().mockRejectedValue({ message: "Could not scan library", path: null, details: null }),
        activate: vi.fn().mockResolvedValue(other),
      });
      await startRefresh(result, ticks);
      await waitFor(() => expect(result.current.refreshProblem).not.toBeNull());
      await act(async () => { await result.current.activateLibrary("root2"); });
      expect(result.current.refreshProblem).toBeNull();
  });

  it("never tracks usage", async () => {
    const { api, ticks, result } = await setupRefresh({ refresh: changedReply([outsideRow]) });
    await startRefresh(result, ticks);
    await waitFor(() => expect(result.current.assets).toEqual([outsideRow]));
    expect(api.trackUsage).not.toHaveBeenCalled();
  });
});

const DEGRADED_TEST_MS = 60_000;

// Background refresh watch lifecycle (T11).

function watchHarness(arms: WatchArm[]) {
  const signals: ((signal: WatchSignal) => void)[] = [];
  let next = 0;
  const watchLibrary = vi.fn<LibraryClient["watchLibrary"]>(async (_libraryId, onSignal) => {
    signals.push(onSignal);
    const arm = arms[Math.min(next, arms.length - 1)]!;
    next += 1;
    return arm;
  });
  return { watchLibrary, signals };
}

async function setupWatch(overrides: Partial<LibraryClient>) {
  const ticks = manualClock();
  const api = client(overrides);
  const hook = renderHook(() => useLibrary(api, ticks.clock));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await waitFor(() => expect(api.watchLibrary).toHaveBeenCalled());
  await act(async () => {});
  return { api, ticks, ...hook };
}

describe("background refresh watch lifecycle", () => {
  it("unwatches when hidden and re-watches when visible", async () => {
    const { watchLibrary } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }]);
    const { api, result } = await setupWatch({ watchLibrary });
    act(() => result.current.setRefreshVisible(false));
    expect(api.unwatchLibrary).toHaveBeenCalledWith(1);
    act(() => result.current.setRefreshVisible(true));
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    expect(watchLibrary.mock.calls[1]![0]).toBe("root1");
  });

  it("starts one refresh per return to the window (C67)", async () => {
    const { watchLibrary } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }]);
    const { api, ticks, result } = await setupWatch({ watchLibrary });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { ticks.advance(DEGRADED_TEST_MS); result.current.setRefreshVisible(false); });
    await act(async () => { result.current.setRefreshVisible(true); });
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
    await act(async () => { ticks.advance(MIN_GAP_MS * 2); });
    await act(async () => {});
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it.each([["before", true], ["after", false]])("starts one refresh per return when a window focus comes %s it (C67)", async (_order, focusFirst) => {
    const { watchLibrary } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }]);
    const { api, ticks, result } = await setupWatch({ watchLibrary });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { ticks.advance(DEGRADED_TEST_MS); result.current.setRefreshVisible(false); });
    await act(async () => {
      if (focusFirst) result.current.notifyRefreshFocus();
      result.current.setRefreshVisible(true);
      if (!focusFirst) result.current.notifyRefreshFocus();
    });
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
    await act(async () => { ticks.advance(MIN_GAP_MS * 2); });
    await act(async () => {});
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it("unwatches an arm that resolves after its effect was cleaned up", async () => {
    const late = deferred<WatchArm>();
    const watchLibrary = vi.fn<LibraryClient["watchLibrary"]>()
      .mockImplementationOnce(() => late.promise)
      .mockResolvedValue({ token: 9, healthy: true, reason: null });
    const { api, result } = await setupWatch({ watchLibrary });
    act(() => result.current.setRefreshVisible(false));
    await act(async () => late.resolve({ token: 5, healthy: true, reason: null }));
    expect(api.unwatchLibrary).toHaveBeenCalledWith(5);
  });

  it("ignores a signal with another arm's token", async () => {
    const { watchLibrary, signals } = watchHarness([{ token: 7, healthy: true, reason: null }]);
    const { api, ticks } = await setupWatch({ watchLibrary });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { ticks.advance(MIN_GAP_MS); signals[0]!({ token: 3, kind: "changed" }); ticks.advance(MIN_GAP_MS); });
    expect(api.refresh).toHaveBeenCalledTimes(1);
    await act(async () => { signals[0]!({ token: 7, kind: "changed" }); });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
  });

  it("unwatches the token on a library switch and watches the new library", async () => {
    const other: LibraryState = { libraries: [...registered.libraries, { id: "root2", name: "Other", rootPath: "/other", assetCount: 0, lastScanAt: null }], activeLibraryId: "root2" };
    const { watchLibrary } = watchHarness([{ token: 4, healthy: true, reason: null }, { token: 5, healthy: true, reason: null }]);
    const { api, result } = await setupWatch({ watchLibrary, activate: vi.fn().mockResolvedValue(other) });
    await act(async () => { await result.current.activateLibrary("root2"); });
    expect(api.unwatchLibrary).toHaveBeenCalledWith(4);
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    expect(watchLibrary.mock.calls[1]![0]).toBe("root2");
  });

  it("does not re-arm for a non-local volume but does for a transient reason", async () => {
    const nonLocal = watchHarness([{ token: 1, healthy: false, reason: "volume-non-local" }]);
    const first = await setupWatch({ watchLibrary: nonLocal.watchLibrary });
    await waitFor(() => expect(first.api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(first.result.current.liveReason).toBe("volume-non-local");
    expect(nonLocal.watchLibrary).toHaveBeenCalledTimes(1);
    first.unmount();

    const transient = watchHarness([{ token: 1, healthy: false, reason: "watch-unavailable" }, { token: 2, healthy: true, reason: null }]);
    await setupWatch({ watchLibrary: transient.watchLibrary });
    await waitFor(() => expect(transient.watchLibrary).toHaveBeenCalledTimes(2));
  });

  it("re-arms once when a folder-unavailable notice clears, even for a healthy watch", async () => {
    const refresh = vi.fn<LibraryClient["refresh"]>()
      .mockResolvedValueOnce({ status: "unchanged", committed: false, result: null })
      .mockRejectedValueOnce({ message: "Could not scan library", path: null, details: null })
      .mockResolvedValue({ status: "unchanged", committed: false, result: null });
    const { watchLibrary, signals } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }, { token: 3, healthy: true, reason: null }]);
    const { api, ticks, result } = await setupWatch({ watchLibrary, refresh });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { ticks.advance(MIN_GAP_MS); signals[0]!({ token: 1, kind: "changed" }); });
    await waitFor(() => expect(result.current.refreshProblem).toBe("Library folder unavailable, showing last scan"));
    expect(watchLibrary).toHaveBeenCalledTimes(1);
    // The failure backs off a minute; the next refresh succeeds and clears the notice.
    await act(async () => { ticks.advance(DEGRADED_TEST_MS); });
    await waitFor(() => expect(result.current.refreshProblem).toBeNull());
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    // The new arm's own refresh succeeds without a notice to clear, so there is no further re-arm.
    await act(async () => { ticks.advance(MIN_GAP_MS); });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(4));
    await act(async () => {});
    expect(watchLibrary).toHaveBeenCalledTimes(2);
  });
});

const unchangedReply: RefreshOutcome = { status: "unchanged", committed: false, result: null };
const folderFailure = { message: "Could not scan library", path: null, details: null };

describe("background refresh after local changes", () => {
  const bulkRow: Asset = { ...baseRow, tags: ["x"], metadataRevision: "rev-bulk", metadataState: "valid", status: "ready" };
  it.each([
    ["a tag edit", (hook: Hook) => hook.editTags(baseRow, ["x"], [])],
    ["a notes edit", (hook: Hook) => hook.editNotes(baseRow, "note")],
    ["a bulk edit", (hook: Hook) => hook.bulkEditTags([baseRow], ["x"], [])],
    ["a delete", (hook: Hook) => hook.deleteAssets([baseRow])],
  ] as const)("sends no token on the refresh after %s, so a reverted disk still returns rows", async (_name, run) => {
    const { api, ticks, result } = await setupRefresh({ bulkEditTags: vi.fn().mockResolvedValue({ assets: [bulkRow], error: null } satisfies BulkTagResult) });
    await act(async () => { await run(result.current); });
    await startRefresh(result, ticks);
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.refresh).mock.calls[0]![2]).toBeNull();
  });

  it("sends no token on the refresh after a rename apply that committed rows", async () => {
    const ticks = manualClock();
    const api = client({ load: vi.fn().mockResolvedValue(renameState), previewTagRename: readyPreview(), applyTagRename: vi.fn(async () => applyResult()), watchLibrary: vi.fn(() => new Promise<WatchArm>(() => {})) });
    const { result } = renderHook(() => useLibrary(api, ticks.clock));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    expect((await previewNow(result)).status).toBe("ready");
    expect((await applyNow(result, queryBinding("old"))).status).toBe("applied");
    await startRefresh(result, ticks);
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.refresh).mock.calls[0]![2]).toBeNull();
  });

  it("keeps a manual scan's token when the refresh it superseded is dropped", async () => {
    const pending = deferred<RefreshOutcome>();
    const scan = vi.fn<LibraryClient["scan"]>()
      .mockImplementationOnce(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId }))
      .mockImplementation(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, catalogToken: "token-rescan" }));
    const refresh = vi.fn<LibraryClient["refresh"]>().mockImplementationOnce(() => pending.promise).mockResolvedValue(unchangedReply);
    const { ticks, result } = await setupRefresh({ scan, refresh });
    await startRefresh(result, ticks);
    const scanId = refresh.mock.calls[0]![1];
    await act(async () => { await result.current.rescan(); });
    await act(async () => pending.resolve({ status: "changed", committed: true, result: { ...scanResult, scanId, assets: [outsideRow], catalogToken: "token-changed" } }));
    await startRefresh(result, ticks);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(refresh.mock.calls[1]![2]).toBe("token-rescan");
  });

  it("reports a refresh held by a block and clears it once the refresh starts", async () => {
    const { api, ticks, result } = await setupRefresh();
    let blocked = true;
    act(() => result.current.setGetRefreshBlocked(() => blocked));
    expect(result.current.refreshHeld).toBe(false);
    await startRefresh(result, ticks);
    expect(result.current.refreshHeld).toBe(true);
    expect(api.refresh).not.toHaveBeenCalled();
    blocked = false;
    await act(async () => { result.current.setRefreshBlocked(false); });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    expect(result.current.refreshHeld).toBe(false);
  });

  it("keeps the native error and nudges the scheduler when the recovery refresh is rejected", async () => {
    const message = "Metadata changed since scan; rescan before editing";
    const refresh = vi.fn<LibraryClient["refresh"]>().mockRejectedValueOnce({ message: "boom", path: null, details: null }).mockResolvedValue(unchangedReply);
    const { api, ticks, result } = await setupRefresh({ refresh, editTags: vi.fn().mockRejectedValue({ message, path: null, details: null }) });
    let edited: boolean | undefined;
    await act(async () => { edited = await result.current.editTags(baseRow, ["x"], []); });
    expect(edited).toBe(false);
    expect(result.current.error?.message).toBe(message);
    expect(result.current.refreshProblem).toBeNull();
    await act(async () => { ticks.advance(MIN_GAP_MS); });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
  });
});

describe("background refresh watch arming", () => {
  it("replays a degraded signal that arrived before its arm resolved", async () => {
    const watchLibrary = vi.fn<LibraryClient["watchLibrary"]>(async (_libraryId, onSignal) => {
      onSignal({ token: 1, kind: "degraded", reason: "watch-error" });
      onSignal({ token: 99, kind: "degraded", reason: "watch-unavailable" });
      return { token: 1, healthy: true, reason: null };
    });
    const { ticks, result } = await setupWatch({ watchLibrary });
    await waitFor(() => expect(result.current.liveReason).toBe("watch-error"));
    await act(async () => { ticks.advance(DEGRADED_TEST_MS); });
    expect(result.current.liveStatus).toBe("polling");
  });

  it("replays a change signal that arrived before its arm resolved", async () => {
    const watchLibrary = vi.fn<LibraryClient["watchLibrary"]>(async (_libraryId, onSignal) => {
      onSignal({ token: 1, kind: "changed" });
      return { token: 1, healthy: true, reason: null };
    });
    const { api, ticks } = await setupWatch({ watchLibrary });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { ticks.advance(MIN_GAP_MS); });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
  });

  it("waits for a pending arm before arming again and skips an arm whose effect is gone", async () => {
    const first = deferred<WatchArm>();
    const watchLibrary = vi.fn<LibraryClient["watchLibrary"]>()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue({ token: 2, healthy: true, reason: null });
    const { api, result } = await setupWatch({ watchLibrary });
    act(() => result.current.setRefreshVisible(false));
    act(() => result.current.setRefreshVisible(true));
    act(() => result.current.setRefreshVisible(false));
    act(() => result.current.setRefreshVisible(true));
    await act(async () => {});
    expect(watchLibrary).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve({ token: 1, healthy: true, reason: null }));
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(watchLibrary).toHaveBeenCalledTimes(2);
    expect(api.unwatchLibrary).toHaveBeenCalledWith(1);
  });

  it("arms anyway once an earlier arm has hung for 10 s", async () => {
    const watchLibrary = vi.fn<LibraryClient["watchLibrary"]>()
      .mockImplementationOnce(() => new Promise<WatchArm>(() => {}))
      .mockResolvedValue({ token: 2, healthy: true, reason: null });
    const { ticks, result } = await setupWatch({ watchLibrary });
    act(() => result.current.setRefreshVisible(false));
    act(() => result.current.setRefreshVisible(true));
    await act(async () => { ticks.advance(9_999); });
    expect(watchLibrary).toHaveBeenCalledTimes(1);
    await act(async () => { ticks.advance(1); });
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
  });

  it("re-arms after a folder failure once a manual Rescan succeeds", async () => {
    const refresh = vi.fn<LibraryClient["refresh"]>()
      .mockResolvedValueOnce(unchangedReply)
      .mockRejectedValueOnce(folderFailure)
      .mockResolvedValue(unchangedReply);
    const { watchLibrary, signals } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }]);
    const { api, ticks, result } = await setupWatch({ watchLibrary, refresh });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { ticks.advance(MIN_GAP_MS); signals[0]!({ token: 1, kind: "changed" }); });
    await waitFor(() => expect(result.current.refreshProblem).toBe("Library folder unavailable, showing last scan"));
    await act(async () => { await result.current.rescan(); });
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
  });

  it("re-arms after a folder failure even when no rows are shown", async () => {
    const refresh = vi.fn<LibraryClient["refresh"]>()
      .mockResolvedValueOnce(unchangedReply)
      .mockRejectedValueOnce(folderFailure)
      .mockResolvedValue(unchangedReply);
    const { watchLibrary, signals } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }]);
    const { api, ticks, result } = await setupWatch({ watchLibrary, refresh, scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [] })) });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { ticks.advance(MIN_GAP_MS); signals[0]!({ token: 1, kind: "changed" }); });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(result.current.refreshProblem).toBeNull();
    expect(watchLibrary).toHaveBeenCalledTimes(1);
    await act(async () => { ticks.advance(DEGRADED_TEST_MS); });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
  });

  it("re-arms after a manual scan's folder failure once a refresh succeeds", async () => {
    const scan = vi.fn<LibraryClient["scan"]>()
      .mockImplementationOnce(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId }))
      .mockRejectedValueOnce(folderFailure)
      .mockImplementation(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId }));
    const { watchLibrary, signals } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }]);
    const { api, ticks, result } = await setupWatch({ watchLibrary, scan });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { await result.current.rescan(); });
    expect(result.current.error?.message).toBe("Could not scan library");
    expect(watchLibrary).toHaveBeenCalledTimes(1);
    await act(async () => { ticks.advance(MIN_GAP_MS); signals[0]!({ token: 1, kind: "changed" }); });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
  });

  it("keeps a throttled folder re-arm due until the next success after the throttle", async () => {
    const ok: LibraryClient["scan"] = async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId });
    const scan = vi.fn<LibraryClient["scan"]>()
      .mockImplementationOnce(ok)
      .mockRejectedValueOnce(folderFailure)
      .mockImplementationOnce(ok)
      .mockRejectedValueOnce(folderFailure)
      .mockImplementation(ok);
    const { watchLibrary, signals } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }, { token: 3, healthy: true, reason: null }]);
    const { ticks, result } = await setupWatch({ watchLibrary, scan });
    await act(async () => { await result.current.rescan(); });
    await act(async () => { await result.current.rescan(); });
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    await act(async () => {});
    // A second folder failure inside the 60 s throttle: the re-arm waits but stays due.
    await act(async () => { await result.current.rescan(); });
    await act(async () => { await result.current.rescan(); });
    await act(async () => {});
    expect(watchLibrary).toHaveBeenCalledTimes(2);
    await act(async () => { ticks.advance(DEGRADED_TEST_MS); signals[1]!({ token: 2, kind: "changed" }); });
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(3));
  });

  it("forgets a folder failure on a library switch", async () => {
    const other: LibraryState = { libraries: [...registered.libraries, { id: "root2", name: "Other", rootPath: "/other", assetCount: 0, lastScanAt: null }], activeLibraryId: "root2" };
    const refresh = vi.fn<LibraryClient["refresh"]>()
      .mockResolvedValueOnce(unchangedReply)
      .mockRejectedValueOnce(folderFailure)
      .mockResolvedValue(unchangedReply);
    const otherScan = deferred<ScanResult>();
    const scan = vi.fn<LibraryClient["scan"]>()
      .mockImplementationOnce(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId }))
      .mockImplementationOnce(() => otherScan.promise);
    const { watchLibrary, signals } = watchHarness([{ token: 1, healthy: true, reason: null }, { token: 2, healthy: true, reason: null }, { token: 3, healthy: true, reason: null }]);
    const { api, ticks, result } = await setupWatch({ watchLibrary, refresh, scan, activate: vi.fn().mockResolvedValue(other) });
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1));
    await act(async () => { ticks.advance(MIN_GAP_MS); signals[0]!({ token: 1, kind: "changed" }); });
    await waitFor(() => expect(result.current.refreshProblem).not.toBeNull());
    await act(async () => { await result.current.activateLibrary("root2"); });
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    // The new library's own scan finishes after its arm; the old library's folder failure must not re-arm it.
    const scanId = scan.mock.calls[1]![1];
    await act(async () => otherScan.resolve({ ...scanResult, libraryId: "root2", scanId }));
    await waitFor(() => expect(result.current.scanning).toBe(false));
    await act(async () => {});
    await act(async () => {});
    expect(watchLibrary).toHaveBeenCalledTimes(2);
  });

  it("shows the new library's status at once after a switch", async () => {
    const other: LibraryState = { libraries: [...registered.libraries, { id: "root2", name: "Other", rootPath: "/other", assetCount: 0, lastScanAt: null }], activeLibraryId: "root2" };
    const { watchLibrary } = watchHarness([{ token: 1, healthy: false, reason: "volume-non-local" }, { token: 2, healthy: true, reason: null }]);
    const { result } = await setupWatch({ watchLibrary, activate: vi.fn().mockResolvedValue(other) });
    await waitFor(() => expect(result.current.liveStatus).toBe("polling"));
    await act(async () => { await result.current.activateLibrary("root2"); });
    await waitFor(() => expect(watchLibrary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.liveStatus).toBe("live"));
  });
});

describe("model preview", () => {
  const triangleBytes = () => encodeModelMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2]);

  it("shares one request and keeps the last mesh, so the panel and the window parse a model once", async () => {
    const reply = deferred<ArrayBuffer>();
    const api = client({ previewModel: vi.fn().mockReturnValue(reply.promise) });
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    const first = result.current.previewModel(row);
    const second = result.current.previewModel(row);
    expect(api.previewModel).toHaveBeenCalledExactlyOnceWith("root1", row.id);
    await act(async () => reply.resolve(triangleBytes()));
    const [a, b] = await Promise.all([first, second]);
    expect(a?.triangleCount).toBe(1);
    expect(b).toBe(a);
    expect(await result.current.previewModel({ ...row })).toBe(a);
    expect(api.previewModel).toHaveBeenCalledOnce();
    vi.mocked(api.previewModel).mockResolvedValue(triangleBytes());
    await result.current.previewModel({ ...row, modifiedAt: "2026-12-02T00:00:00.000Z" });
    expect(api.previewModel).toHaveBeenCalledTimes(2);
  });

  it("asks again after a failed request and passes the native message on", async () => {
    const api = client({ previewModel: vi.fn().mockRejectedValueOnce({ message: "Model is larger than the 128 MiB preview limit.", path: null, details: null }) });
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    await expect(result.current.previewModel(row)).rejects.toMatchObject({ message: "Model is larger than the 128 MiB preview limit." });
    vi.mocked(api.previewModel).mockResolvedValue(triangleBytes());
    expect((await result.current.previewModel(row))?.triangleCount).toBe(1);
    expect(api.previewModel).toHaveBeenCalledTimes(2);
  });

  it("gives undecodable bytes a plain message", async () => {
    const api = client({ previewModel: vi.fn().mockResolvedValue(new ArrayBuffer(4)) });
    const { result } = await loadedHook(api);
    await expect(result.current.previewModel(result.current.assets[0]!)).rejects.toEqual({ message: "This model could not be shown.", path: null, details: null });
  });

  it("reads nothing during a scan or for a missing file", async () => {
    const scan = deferred<ScanResult | null>();
    const api = client();
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    expect(await result.current.previewModel({ ...row, status: "missing" })).toBeNull();
    vi.mocked(api.scan).mockReturnValueOnce(scan.promise);
    act(() => { void result.current.rescan(); });
    expect(await result.current.previewModel(row)).toBeNull();
    expect(api.previewModel).not.toHaveBeenCalled();
    await act(async () => scan.resolve(null));
  });

  it("drops a mesh that arrives after a scan started", async () => {
    const reply = deferred<ArrayBuffer>();
    const scan = deferred<ScanResult | null>();
    const api = client({ previewModel: vi.fn().mockReturnValue(reply.promise) });
    const { result } = await loadedHook(api);
    const pending = result.current.previewModel(result.current.assets[0]!);
    vi.mocked(api.scan).mockReturnValueOnce(scan.promise);
    act(() => { void result.current.rescan(); });
    await act(async () => reply.resolve(triangleBytes()));
    expect(await pending).toBeNull();
    await act(async () => scan.resolve(null));
  });
});

describe("pinned categories", () => {
  const pins = [{ libraryId: "root1", name: "old" }, { libraryId: "other", name: "old" }];
  const pinnedState = { ...renameState, pinnedCategories: pins };
  const prefixMapping = { mode: "prefix" as const, source: "old", destination: "new" };
  const prefixInput = { mode: "prefix" as const, source: " Old ", destination: "NEW", activeFilters: searchFilters("plain") };
  const prefixPreview = () => readyPreview((preview) => ({ ...preview, mapping: prefixMapping }));
  const prefixApply = (overrides: Partial<RenameApplyResult> = {}) => applyResult({ mapping: prefixMapping, savedSearches: [], ...overrides });

  async function setupPins(overrides: Partial<LibraryClient> = {}) {
    const api = client({
      load: vi.fn().mockResolvedValue(pinnedState),
      previewTagRename: prefixPreview(),
      applyTagRename: vi.fn(async () => prefixApply()),
      renamePinnedCategory: vi.fn().mockResolvedValue({ ...pinnedState, pinnedCategories: [{ libraryId: "root1", name: "new" }, pins[1]] }),
      ...overrides,
    });
    const hook = renderHook(() => useLibrary(api));
    await waitFor(() => expect(hook.result.current.assets).toHaveLength(1));
    return { api, ...hook };
  }
  async function renameNow(result: RenameHook, input = prefixInput) {
    await previewNow(result, input);
    return applyNow(result, queryBinding("plain"));
  }

  it("lists only the active library's pinned names", async () => {
    const { result } = await setupPins();
    expect(result.current.pinnedCategories).toEqual(["old"]);
    expect(result.current.state.pinnedCategories).toEqual(pins);
  });

  it("pins and unpins through native for the active library and adopts the returned pins", async () => {
    const after = { ...pinnedState, pinnedCategories: [...pins, { libraryId: "root1", name: "style" }] };
    const { api, result } = await setupPins({ setCategoryPinned: vi.fn().mockResolvedValue(after) });
    await act(async () => { expect(await result.current.setCategoryPinned("style", true)).toBe(true); });
    expect(api.setCategoryPinned).toHaveBeenCalledExactlyOnceWith("root1", "style", true);
    expect(result.current.pinnedCategories).toEqual(["old", "style"]);
    expect(result.current.error).toBeNull();
  });

  it("keeps the pins and shows the error when native could not save", async () => {
    const failure = { message: "Could not save library settings", path: null, details: null };
    const { result } = await setupPins({ setCategoryPinned: vi.fn().mockRejectedValue(failure) });
    await act(async () => { expect(await result.current.setCategoryPinned("style", true)).toBe(false); });
    expect(result.current.pinnedCategories).toEqual(["old"]);
    expect(result.current.error).toMatchObject({ message: "Could not save library settings" });
  });

  it("moves the pin of a renamed category once every sidecar was written", async () => {
    const { api, result } = await setupPins();
    expect(await renameNow(result)).toMatchObject({ status: "applied", result: { outcome: "complete" } });
    expect(api.renamePinnedCategory).toHaveBeenCalledExactlyOnceWith("root1", "old", "new");
    expect(result.current.pinnedCategories).toEqual(["new"]);
    // The other library's pin is untouched.
    expect(result.current.state.pinnedCategories).toEqual([{ libraryId: "root1", name: "new" }, pins[1]]);
    expect(result.current.error).toBeNull();
  });

  it("also moves the pin when only the saved-search update failed after every sidecar was written", async () => {
    const failed = prefixApply({ outcome: "settings-failed", queryMigrated: false, error: { message: "settings write failed", path: null, details: null } });
    const { api, result } = await setupPins({ applyTagRename: vi.fn(async () => failed) });
    await renameNow(result);
    expect(api.renamePinnedCategory).toHaveBeenCalledOnce();
    expect(result.current.pinnedCategories).toEqual(["new"]);
    // The result's own error stays the one shown.
    expect(result.current.error).toMatchObject({ message: "settings write failed" });
  });

  it("leaves the pin on the old name after a partial rename, an exact rename or when nothing was pinned", async () => {
    const partial = prefixApply({
      committed: [renamedRows[0]!], failed: [previewTargets[1]!], unattempted: [previewTargets[2]!], failingSidecar: ".",
      error: { message: "disk full", path: "b.stl", details: null }, outcome: "partial", queryMigrated: false,
    });
    const first = await setupPins({ applyTagRename: vi.fn(async () => partial) });
    await renameNow(first.result);
    expect(first.api.renamePinnedCategory).not.toHaveBeenCalled();
    expect(first.result.current.pinnedCategories).toEqual(["old"]);
    cleanup();

    const exact = await setupPins({ previewTagRename: readyPreview(), applyTagRename: vi.fn(async () => applyResult()) });
    await previewNow(exact.result, renameInput("plain"));
    await applyNow(exact.result, queryBinding("plain"));
    expect(exact.api.renamePinnedCategory).not.toHaveBeenCalled();
    cleanup();

    const unpinned = await setupPins({ load: vi.fn().mockResolvedValue({ ...pinnedState, pinnedCategories: [pins[1]] }) });
    await renameNow(unpinned.result);
    expect(unpinned.api.renamePinnedCategory).not.toHaveBeenCalled();
  });

  it("reports a pin that could not be moved without undoing the rename", async () => {
    const failure = { message: "Could not save library settings", path: null, details: null };
    const { result } = await setupPins({ renamePinnedCategory: vi.fn().mockRejectedValue(failure) });
    const outcome = await renameNow(result);
    expect(outcome).toMatchObject({ status: "applied", result: { outcome: "complete" } });
    expect(result.current.pinnedCategories).toEqual(["old"]);
    // The dialog shows this with its outcome. The catalog's error panel is hidden while the dialog is open.
    const pinFailure = outcome.status === "applied" ? outcome.pinFailure : null;
    expect(pinFailure).toContain("its pin could not be moved");
    expect(pinFailure).toContain("Could not save library settings");
    expect(result.current.error).toBeNull();
    expect(result.current.assets.map((row) => row.tags)).toContainEqual(["new"]);
  });
});

describe("one file of a ZIP", () => {
  it("asks for a mesh or a picture by the extension, and drops what arrives after a scan started", async () => {
    const late = deferred<unknown>();
    const api = client();
    const { result } = await loadedHook(api);
    const zip = result.current.assets[0]!;
    expect(await result.current.previewZipItem(zip, "Pack/wing.STL")).toMatchObject({ kind: "model", mesh: { triangleCount: 1 } });
    expect(api.previewZipModel).toHaveBeenCalledExactlyOnceWith("root1", zip.id, "Pack/wing.STL");
    expect(await result.current.previewZipItem(zip, "read me.txt")).toMatchObject({ kind: "file", preview: { content: "hello" } });
    expect(api.previewZipItem).toHaveBeenCalledExactlyOnceWith("root1", zip.id, "read me.txt");
    vi.mocked(api.previewZipModel).mockResolvedValueOnce(new ArrayBuffer(4));
    await expect(result.current.previewZipItem(zip, "a.obj")).rejects.toMatchObject({ message: "This model could not be shown." });
    vi.mocked(api.previewZipItem as (...args: unknown[]) => Promise<unknown>).mockReturnValueOnce(late.promise);
    const pending = result.current.previewZipItem(zip, "front.png");
    await act(async () => { await result.current.rescan(); });
    await act(async () => late.resolve({ kind: "image" }));
    expect(await pending).toBeNull();
  });
});

describe.each([
  ["PDF", "previewPdf" as const, () => new ArrayBuffer(16), (value: unknown) => (value as ArrayBuffer).byteLength === 16],
  ["ZIP", "previewZip" as const, () => ({ entries: [], protected: false }), (value: unknown) => (value as { protected: boolean }).protected === false],
  ["print file", "previewPrint" as const, () => ({ picture: null, seconds: 60, grams: null, metres: null, materials: [], layerHeight: null, layers: null, nozzle: null, printer: null, slicer: null }), (value: unknown) => (value as { seconds: number }).seconds === 60],
  ["document", "previewDocument" as const, () => ({ kind: "text" as const, blocks: [], truncated: false, picturesLeftOut: 0 }), (value: unknown) => (value as { kind: string }).kind === "text"],
])("%s preview", (_name, method, reply, isReply) => {
  it("shares one request and keeps the last result, so the panel and the window read a file once", async () => {
    const pending = deferred<unknown>();
    const api = client({ [method]: vi.fn().mockReturnValue(pending.promise) });
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    const first = result.current[method](row);
    const second = result.current[method](row);
    expect(api[method]).toHaveBeenCalledExactlyOnceWith("root1", row.id);
    const value = reply();
    await act(async () => pending.resolve(value));
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(value);
    expect(b).toBe(value);
    expect(await result.current[method]({ ...row })).toBe(value);
    expect(api[method]).toHaveBeenCalledOnce();
    // A changed size or modification time is a new file.
    vi.mocked(api[method] as (...args: unknown[]) => Promise<unknown>).mockResolvedValue(reply());
    expect(isReply(await result.current[method]({ ...row, modifiedAt: "2026-12-02T00:00:00.000Z" }))).toBe(true);
    expect(api[method]).toHaveBeenCalledTimes(2);
  });

  it("asks again after a failed request and passes the native message on", async () => {
    const api = client({ [method]: vi.fn().mockRejectedValueOnce({ message: "File is larger than the 32 MiB preview limit.", path: null, details: null }) });
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    await expect(result.current[method](row)).rejects.toMatchObject({ message: "File is larger than the 32 MiB preview limit." });
    vi.mocked(api[method] as (...args: unknown[]) => Promise<unknown>).mockResolvedValue(reply());
    expect(isReply(await result.current[method](row))).toBe(true);
    expect(api[method]).toHaveBeenCalledTimes(2);
  });

  it("reads nothing during a scan or for a missing file, and drops a result that arrives after a scan started", async () => {
    const scan = deferred<ScanResult | null>();
    const late = deferred<unknown>();
    const api = client({ [method]: vi.fn().mockReturnValue(late.promise) });
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    expect(await result.current[method]({ ...row, status: "missing" })).toBeNull();
    expect(api[method]).not.toHaveBeenCalled();
    const pending = result.current[method](row);
    vi.mocked(api.scan).mockReturnValueOnce(scan.promise);
    act(() => { void result.current.rescan(); });
    await act(async () => late.resolve(reply()));
    expect(await pending).toBeNull();
    expect(await result.current[method](row)).toBeNull();
    expect(api[method]).toHaveBeenCalledOnce();
    await act(async () => scan.resolve(null));
  });
});

describe("video preparation", () => {
  const playable = { kind: "playable" as const, url: "tam-media://localhost/0123456789abcdef0123456789abcdef", mimeType: "video/mp4", sounds: [] };

  it("shares one request and keeps the last result, so the panel and the window prepare a video once", async () => {
    const pending = deferred<unknown>();
    const api = client({ prepareVideo: vi.fn().mockReturnValue(pending.promise) });
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    const first = result.current.previewVideo(row);
    const second = result.current.previewVideo(row);
    expect(api.prepareVideo).toHaveBeenCalledExactlyOnceWith("root1", row.id, false);
    await act(async () => pending.resolve(playable));
    expect(await first).toBe(playable);
    expect(await second).toBe(playable);
    expect(await result.current.previewVideo({ ...row })).toBe(playable);
    expect(api.prepareVideo).toHaveBeenCalledOnce();
    // A changed file is a new video, with its own token.
    vi.mocked(api.prepareVideo).mockResolvedValue({ ...playable, url: `${playable.url}x` });
    expect(((await result.current.previewVideo({ ...row, sizeBytes: (row.sizeBytes ?? 0) + 1 })) as typeof playable).url).toBe(`${playable.url}x`);
    expect(api.prepareVideo).toHaveBeenCalledTimes(2);
  });

  it("puts the answer in place of the question once a very large video may be read", async () => {
    const api = client({ prepareVideo: vi.fn(async (_: string, __: string, readAll?: boolean) => readAll ? playable : { kind: "needsFullRead" as const, bytes: 2 ** 32 }) });
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    expect((await result.current.previewVideo(row))?.kind).toBe("needsFullRead");
    expect(await result.current.previewVideo(row, true)).toBe(playable);
    // The preview window now gets the prepared video, not the question again.
    expect(await result.current.previewVideo(row)).toBe(playable);
    expect(api.prepareVideo).toHaveBeenCalledTimes(2);
  });

  it("reads one subtitle track inside a video, but starts none during a scan, when a running one can still be stopped", async () => {
    const scan = deferred<ScanResult | null>();
    const api = client();
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    expect(await result.current.previewInsideSubtitles(row, 3)).toEqual({ kind: "stopped" });
    vi.mocked(api.scan).mockReturnValueOnce(scan.promise);
    act(() => { void result.current.rescan(); });
    expect(await result.current.previewInsideSubtitles(row, 4, true)).toBeNull();
    await result.current.previewInsideSubtitles(row, null);
    expect(vi.mocked(api.loadInsideSubtitles).mock.calls).toEqual([["root1", row.id, 3, false], ["root1", row.id, null, false]]);
    await act(async () => scan.resolve(null));
  });

  it("passes the native message on, reads nothing for a missing file or during a scan, and drops a late result", async () => {
    const late = deferred<unknown>();
    const scan = deferred<ScanResult | null>();
    const api = client({ prepareVideo: vi.fn().mockRejectedValueOnce({ message: "This file changed after the library was last read.", path: null, details: null }).mockReturnValueOnce(late.promise) });
    const { result } = await loadedHook(api);
    const row = result.current.assets[0]!;
    expect(await result.current.previewVideo({ ...row, status: "missing" })).toBeNull();
    expect(api.prepareVideo).not.toHaveBeenCalled();
    await expect(result.current.previewVideo(row)).rejects.toMatchObject({ message: "This file changed after the library was last read." });
    const pending = result.current.previewVideo(row);
    vi.mocked(api.scan).mockReturnValueOnce(scan.promise);
    act(() => { void result.current.rescan(); });
    await act(async () => late.resolve(playable));
    expect(await pending).toBeNull();
    expect(await result.current.previewVideo(row)).toBeNull();
    await act(async () => scan.resolve(null));
  });
});

describe("saved catalog at start-up", () => {
  const savedRow: Asset = { ...scanResult.assets[0], id: "path:saved.stl", name: "saved.stl", relativePath: "saved.stl" };
  const saved = { libraryId: "root1", scannedAt: "2026-12-01T08:00:00Z", assets: [savedRow], issues: [] };

  it("shows the saved rows at once, read-only while the scan runs, then the scan's rows", async () => {
    const scan = deferred<ScanResult>();
    const api = client({ scan: vi.fn(() => scan.promise), loadSavedCatalog: vi.fn().mockResolvedValue(saved) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toEqual([savedRow]));
    expect(result.current.scanning).toBe(true);
    expect(result.current.earlierRows).toEqual({ kind: "saved", scannedAt: saved.scannedAt });
    // Nothing acts on saved rows: edits and previews refuse while the scan runs.
    await expect(result.current.editTags(savedRow, ["x"], [])).resolves.toBe(false);
    await expect(result.current.previewAsset(savedRow)).resolves.toBeNull();
    expect(result.current.thumbnails.live()).toBe(false);
    const scanId = vi.mocked(api.scan).mock.calls[0][1];
    await act(async () => { scan.resolve({ ...scanResult, scanId }); });
    expect(result.current.assets).toEqual(scanResult.assets);
    expect(result.current.earlierRows).toBeNull();
    expect(result.current.scanning).toBe(false);
    expect(result.current.thumbnails.live()).toBe(true);
    expect(api.editTags).not.toHaveBeenCalled();
    expect(api.previewAsset).not.toHaveBeenCalled();
  });

  it("starts the scan without waiting for the saved catalog", async () => {
    const savedReply = deferred<typeof saved | null>();
    const api = client({ loadSavedCatalog: vi.fn(() => savedReply.promise) });
    renderHook(() => useLibrary(api));
    await waitFor(() => expect(api.scan).toHaveBeenCalledOnce());
    expect(api.loadSavedCatalog).toHaveBeenCalledWith("root1");
  });

  it("ignores a saved catalog that arrives after the scan finished", async () => {
    const savedReply = deferred<typeof saved | null>();
    const api = client({ loadSavedCatalog: vi.fn(() => savedReply.promise) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toEqual(scanResult.assets));
    await act(async () => { savedReply.resolve(saved); });
    expect(result.current.assets).toEqual(scanResult.assets);
    expect(result.current.earlierRows).toBeNull();
  });

  it("ignores a saved catalog of another library", async () => {
    const scan = deferred<ScanResult>();
    const api = client({ scan: vi.fn(() => scan.promise), loadSavedCatalog: vi.fn().mockResolvedValue({ ...saved, libraryId: "other" }) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(api.loadSavedCatalog).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.assets).toEqual([]);
    expect(result.current.earlierRows).toBeNull();
  });

  it("clears the saved rows when the scan fails or is stopped", async () => {
    const failing = deferred<ScanResult>();
    const api = client({ scan: vi.fn(() => failing.promise), loadSavedCatalog: vi.fn().mockResolvedValue(saved) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toEqual([savedRow]));
    await act(async () => { failing.reject({ message: "Library root unavailable: offline", path: null, details: null }); });
    expect(result.current.assets).toEqual([]);
    expect(result.current.earlierRows).toBeNull();
    expect(result.current.error?.message).toContain("offline");

    cleanup();
    const pending = deferred<ScanResult>();
    const second = client({ scan: vi.fn(() => pending.promise), loadSavedCatalog: vi.fn().mockResolvedValue(saved) });
    const stopped = renderHook(() => useLibrary(second)).result;
    await waitFor(() => expect(stopped.current.assets).toEqual([savedRow]));
    await act(async () => { await stopped.current.cancelScan(); });
    expect(stopped.current.assets).toEqual([]);
    expect(stopped.current.earlierRows).toBeNull();
    expect(stopped.current.scanStopped).toBe(true);
  });

  it("clears the saved rows when native reports the scan stopped", async () => {
    const scan = deferred<ScanResult | null>();
    const api = client({ scan: vi.fn(() => scan.promise), loadSavedCatalog: vi.fn().mockResolvedValue(saved) });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toEqual([savedRow]));
    await act(async () => { scan.resolve(null); });
    expect(result.current.assets).toEqual([]);
    expect(result.current.earlierRows).toBeNull();
  });

  it("keeps the rows on screen during a Rescan and does not read the saved catalog again", async () => {
    const api = client();
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toEqual(scanResult.assets));
    const next = deferred<ScanResult>();
    vi.mocked(api.scan).mockImplementation(() => next.promise);
    vi.mocked(api.loadSavedCatalog).mockClear();
    let rescanning!: Promise<void>;
    act(() => { rescanning = result.current.rescan(); });
    expect(result.current.scanning).toBe(true);
    expect(result.current.assets).toEqual(scanResult.assets);
    expect(result.current.earlierRows).toEqual({ kind: "previous", scannedAt: scanResult.scannedAt });
    const fresh = { ...scanResult.assets[0], id: "path:b.stl", name: "b.stl", relativePath: "b.stl" };
    const calls = vi.mocked(api.scan).mock.calls;
    const scanId = calls[calls.length - 1][1];
    await act(async () => { next.resolve({ ...scanResult, scanId, assets: [fresh] }); await rescanning; });
    expect(result.current.assets).toEqual([fresh]);
    expect(result.current.earlierRows).toBeNull();
    expect(api.loadSavedCatalog).not.toHaveBeenCalled();
  });

  it("shows the next library's saved rows on a switch, never the previous library's", async () => {
    const two: LibraryState = {
      libraries: [...registered.libraries, { id: "root2", name: "Second", rootPath: "/second", assetCount: 0, lastScanAt: null }],
      activeLibraryId: "root1",
    };
    const secondSaved = { ...saved, libraryId: "root2", assets: [{ ...savedRow, id: "path:second.stl", name: "second.stl", relativePath: "second.stl" }] };
    const pending = deferred<ScanResult>();
    const api = client({
      load: vi.fn().mockResolvedValue(two),
      activate: vi.fn().mockResolvedValue({ ...two, activeLibraryId: "root2" }),
      loadSavedCatalog: vi.fn(async (id: string) => (id === "root2" ? secondSaved : null)),
    });
    const { result } = renderHook(() => useLibrary(api));
    await waitFor(() => expect(result.current.assets).toEqual(scanResult.assets));
    vi.mocked(api.scan).mockImplementation(() => pending.promise);
    await act(async () => { await result.current.activateLibrary("root2"); });
    await waitFor(() => expect(result.current.assets).toEqual(secondSaved.assets));
    expect(result.current.earlierRows?.kind).toBe("saved");
  });
});

/** A refresh that reports `ms` once, then nothing waiting. */
function waitingOnce(ms = 0, status: "unchanged" | "stale" = "unchanged") {
  return vi.fn<LibraryClient["refresh"]>()
    .mockResolvedValueOnce({ status, committed: false, result: null, reconcileInMs: ms })
    .mockResolvedValue({ status: "unchanged", committed: false, result: null });
}

/** Lets the minimum gap between refreshes pass. */
async function passGap(ticks: ReturnType<typeof manualClock>, ms = MIN_GAP_MS) {
  await act(async () => { ticks.advance(ms); });
}

describe("reconcile: running the cleanup", () => {
  const moved = () => reconciled({ moved: tally(1, "a.stl", "b.stl") });

  it("runs when a refresh reports 0, with a run ID of its own, then refreshes once more", async () => {
    const reconcileMissing = vi.fn(async () => moved());
    const { api, ticks, result } = await setupRefresh({ refresh: waitingOnce(), reconcileMissing });
    await startRefresh(result, ticks);
    expect(reconcileMissing).toHaveBeenCalledOnce();
    expect(reconcileMissing).toHaveBeenCalledWith("root1", expect.any(String));
    expect(vi.mocked(reconcileMissing).mock.calls[0]).not.toContain(vi.mocked(api.refresh).mock.calls[0]![1]);
    await passGap(ticks);
    expect(api.refresh).toHaveBeenCalledTimes(2);
    await passGap(ticks, MIN_GAP_MS * 4);
    expect(api.refresh).toHaveBeenCalledTimes(2);
    expect(reconcileMissing).toHaveBeenCalledOnce();
    expect(api.trackUsage).not.toHaveBeenCalled();
  });

  it("does not run while the window is hidden, and runs once it is visible again", async () => {
    const pending = deferred<RefreshOutcome>();
    const refresh = vi.fn<LibraryClient["refresh"]>()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValue({ status: "unchanged", committed: false, result: null, reconcileInMs: 0 });
    const { api, ticks, result } = await setupRefresh({ refresh });
    await startRefresh(result, ticks);
    await act(async () => { result.current.setRefreshVisible(false); });
    await act(async () => pending.resolve({ status: "unchanged", committed: false, result: null, reconcileInMs: 0 }));
    await passGap(ticks);
    expect(api.reconcileMissing).not.toHaveBeenCalled();
    await act(async () => { result.current.setRefreshVisible(true); });
    // The watch never arms here, so the refresh waits out its grace.
    await passGap(ticks, 15_000);
    expect(api.reconcileMissing).toHaveBeenCalledOnce();
  });

  it("waits for the moment a manual scan reports", async () => {
    const { api, ticks } = await setupRefresh({ scan: vi.fn(async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, reconcileInMs: 12_000 })) });
    await passGap(ticks, 11_999);
    expect(api.refresh).not.toHaveBeenCalled();
    await passGap(ticks, 1);
    expect(api.refresh).toHaveBeenCalledOnce();
    expect(api.reconcileMissing).not.toHaveBeenCalled();
  });

  it("waits for the moment a refresh reports when it is above 0", async () => {
    const { api, ticks, result } = await setupRefresh({ refresh: waitingOnce(8_000) });
    await startRefresh(result, ticks);
    await passGap(ticks, 7_999);
    expect(api.refresh).toHaveBeenCalledOnce();
    await passGap(ticks, 1);
    expect(api.refresh).toHaveBeenCalledTimes(2);
    expect(api.reconcileMissing).not.toHaveBeenCalled();
  });

  it("waits for the moment a stale-row recovery refresh reports", async () => {
    const message = "Manifest changed since scan; rescan before editing";
    const refresh = vi.fn<LibraryClient["refresh"]>()
      .mockImplementationOnce(async (libraryId, scanId) => ({ status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets: [outsideRow] }, reconcileInMs: 8_000 }))
      .mockResolvedValue({ status: "unchanged", committed: false, result: null });
    const { api, ticks, result } = await setupRefresh({ refresh, editTags: vi.fn().mockRejectedValue({ message, path: null, details: null }) });
    await act(async () => { await result.current.editTags(baseRow, ["x"], []); });
    await passGap(ticks, 8_000);
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it("does not run while blocked, and runs once after unblocking", async () => {
    const pending = deferred<RefreshOutcome>();
    const refresh = vi.fn<LibraryClient["refresh"]>()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValueOnce({ status: "unchanged", committed: false, result: null, reconcileInMs: 0 })
      .mockResolvedValue({ status: "unchanged", committed: false, result: null });
    const { api, ticks, result } = await setupRefresh({ refresh });
    let blocked = false;
    act(() => result.current.setGetRefreshBlocked(() => blocked));
    await startRefresh(result, ticks);
    blocked = true;
    await act(async () => pending.resolve({ status: "unchanged", committed: false, result: null, reconcileInMs: 0 }));
    await passGap(ticks);
    expect(api.reconcileMissing).not.toHaveBeenCalled();
    expect(api.refresh).toHaveBeenCalledOnce();
    blocked = false;
    await act(async () => { result.current.setRefreshBlocked(false); });
    expect(api.refresh).toHaveBeenCalledTimes(2);
    expect(api.reconcileMissing).toHaveBeenCalledOnce();
  });

  it("does not run for a refresh that started before an edit", async () => {
    const pending = deferred<RefreshOutcome>();
    const { api, ticks, result } = await setupRefresh({ refresh: vi.fn(() => pending.promise) });
    await startRefresh(result, ticks);
    await act(async () => { await result.current.editTags(baseRow, ["mine"], []); });
    await act(async () => pending.resolve({ status: "unchanged", committed: false, result: null, reconcileInMs: 0 }));
    expect(api.reconcileMissing).not.toHaveBeenCalled();
    await passGap(ticks);
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it("stops the run on a library switch and drops its result", async () => {
    const pending = deferred<ReconcileResult>();
    const second = { id: "root2", name: "Second", rootPath: "/selected/second", assetCount: 0, lastScanAt: null };
    const { api, ticks, result } = await setupRefresh({
      refresh: waitingOnce(), reconcileMissing: vi.fn(() => pending.promise),
      activate: vi.fn().mockResolvedValue({ libraries: [...registered.libraries, second], activeLibraryId: "root2" }),
    });
    await startRefresh(result, ticks);
    const runId = vi.mocked(api.reconcileMissing).mock.calls[0]![1];
    await act(async () => { await result.current.activateLibrary("root2"); });
    expect(api.cancelScan).toHaveBeenCalledWith("root1", runId);
    await act(async () => pending.resolve(reconciled({ status: "cancelled", moved: tally(1, "a.stl", "b.stl") })));
    await passGap(ticks);
    await passGap(ticks);
    expect(api.refresh).toHaveBeenCalledOnce();
    expect(result.current.cleanupNotice).toBeNull();
  });

  it("tries again once unblocked after a cancelled run", async () => {
    const refresh = vi.fn<LibraryClient["refresh"]>().mockResolvedValue({ status: "unchanged", committed: false, result: null, reconcileInMs: 0 });
    const pending = deferred<ReconcileResult>();
    const reconcileMissing = vi.fn<LibraryClient["reconcileMissing"]>()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValue(reconciled({ status: "nothing" }));
    const { api, ticks, result } = await setupRefresh({ refresh, reconcileMissing });
    await startRefresh(result, ticks);
    const runId = vi.mocked(reconcileMissing).mock.calls[0]![1];
    let blocked = true;
    act(() => { result.current.setGetRefreshBlocked(() => blocked); result.current.setRefreshBlocked(true); });
    expect(api.cancelScan).toHaveBeenCalledWith("root1", runId);
    await act(async () => pending.resolve(reconciled({ status: "cancelled" })));
    await passGap(ticks);
    expect(refresh).toHaveBeenCalledOnce();
    blocked = false;
    await act(async () => { result.current.setRefreshBlocked(false); });
    await passGap(ticks);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(reconcileMissing).toHaveBeenCalledTimes(2);
  });

  it("keeps what a run did when a dialog opened meanwhile", async () => {
    const pending = deferred<ReconcileResult>();
    const { api, ticks, result } = await setupRefresh({ refresh: waitingOnce(), reconcileMissing: vi.fn(() => pending.promise) });
    await startRefresh(result, ticks);
    act(() => result.current.setRefreshBlocked(true));
    await act(async () => pending.resolve(moved()));
    await act(async () => { result.current.setRefreshBlocked(false); });
    await passGap(ticks);
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it("keeps the check's outcome when the run is rejected: no problem shown and no retry", async () => {
    const { api, ticks, result } = await setupRefresh({ refresh: waitingOnce(), reconcileMissing: vi.fn().mockRejectedValue({ message: "Cleanup task failed", path: null, details: null }) });
    await startRefresh(result, ticks);
    expect(api.reconcileMissing).toHaveBeenCalledOnce();
    expect(result.current.refreshProblem).toBeNull();
    expect(result.current.error).toBeNull();
    // Past the minimum gap and past the pause an error would cause, but short of the safety interval.
    await passGap(ticks, MIN_GAP_MS);
    await passGap(ticks, 60_000);
    expect(api.refresh).toHaveBeenCalledOnce();
    expect(api.reconcileMissing).toHaveBeenCalledOnce();
  });

  it("starts nothing when the run changed nothing, also after failures", async () => {
    const { api, ticks, result } = await setupRefresh({ refresh: waitingOnce(), reconcileMissing: vi.fn(async () => reconciled({ status: "nothing", failedWrites: tally(1, "Figures") })) });
    await startRefresh(result, ticks);
    expect(api.reconcileMissing).toHaveBeenCalledOnce();
    await passGap(ticks, 60_000);
    expect(api.refresh).toHaveBeenCalledOnce();
  });

  it("ignores what a stale refresh reply says", async () => {
    const { api, ticks, result } = await setupRefresh({ refresh: waitingOnce(0, "stale") });
    await startRefresh(result, ticks);
    expect(api.reconcileMissing).not.toHaveBeenCalled();
  });
});

const waiting = (ms?: number): RefreshOutcome => ({ status: "unchanged", committed: false, result: null, ...(ms === undefined ? {} : { reconcileInMs: ms }) });
const movedRun = () => reconciled({ moved: tally(1, "a.stl", "b.stl") });
const removedRun = () => reconciled({ removed: tally(1, "c.stl") });
const writeFailedRun = () => reconciled({ status: "nothing", failedWrites: tally(1, ".") });
const WRITE_FAILED = "Couldn't update tags in Library. Check that the folder can be written to.";
const COPY_FAILED = "Couldn't save a copy of the tags on this computer, so those tags were not changed.";
const MOVED = /^At \d\d:\d\d: Moved tags from a\.stl to b\.stl\.$/;
const REMOVED = /^At \d\d:\d\d: Removed the entry for c\.stl\.$/;
const missingRow: Asset = { ...baseRow, id: "path:gone.stl", name: "gone.stl", relativePath: "gone.stl", status: "missing", metadataState: "valid", metadataId: "uuid-gone", metadataRevision: "rev-gone", tags: ["kept"] };
const ENTRY_CHANGED = "This entry has changed. The list is updated.";

/** Every refresh answers with what `next` holds at the time; 0 makes the hook run the cleanup. */
async function setupNotice(overrides: Partial<LibraryClient> = {}) {
  const next = { reply: waiting(0) };
  const setup = await setupRefresh({ refresh: vi.fn(async () => next.reply), ...overrides });
  /** One check that reports cleanup due, and the run it starts. */
  const check = async () => {
    next.reply = waiting(0);
    await startRefresh(setup.result, setup.ticks);
    next.reply = waiting(300_000);
  };
  /** The one refresh that follows a run that changed something. */
  const followUp = () => passGap(setup.ticks);
  const texts = () => setup.result.current.cleanupNotice?.outcomes.map((outcome) => outcome.text) ?? [];
  return { ...setup, next, check, followUp, texts };
}

function runs(...results: ReconcileResult[]) {
  const mock = vi.fn<LibraryClient["reconcileMissing"]>().mockResolvedValue(reconciled({ status: "nothing" }));
  for (const result of results) mock.mockResolvedValueOnce(result);
  return mock;
}

describe("reconcile: status message", () => {
  it("is held until the follow-up refresh has applied its rows", async () => {
    const pending = deferred<RefreshOutcome>();
    const { api, check, followUp, texts, result } = await setupNotice({ reconcileMissing: runs(movedRun()) });
    await check();
    expect(result.current.cleanupNotice).toBeNull();
    vi.mocked(api.refresh).mockImplementationOnce(() => pending.promise);
    await followUp();
    expect(result.current.cleanupNotice).toBeNull();
    const scanId = vi.mocked(api.refresh).mock.calls[1]![1];
    await act(async () => pending.resolve({ status: "changed", committed: true, result: { ...scanResult, scanId, assets: [outsideRow], catalogToken: "token-moved" }, reconcileInMs: 300_000 }));
    expect(result.current.assets).toEqual([outsideRow]);
    expect(texts()).toEqual([expect.stringMatching(MOVED)]);
  });

  it("is stamped with the time of the run", async () => {
    const { check, followUp, ticks, result } = await setupNotice({ reconcileMissing: runs(movedRun()) });
    await check();
    const ran = ticks.clock.now();
    await followUp();
    expect(result.current.cleanupNotice?.at).toBe(ran);
  });

  it.each([
    ["failed", () => Promise.reject({ message: "Could not scan library", path: null, details: null })],
    ["stale", () => Promise.resolve<RefreshOutcome>({ status: "stale", committed: false, result: null })],
  ])("stays held after a %s follow-up refresh", async (_name, reply) => {
    const { api, check, followUp, texts, ticks, result } = await setupNotice({ reconcileMissing: runs(movedRun()) });
    await check();
    vi.mocked(api.refresh).mockImplementationOnce(reply);
    await followUp();
    expect(result.current.cleanupNotice).toBeNull();
    await passGap(ticks, 60_000);
    await startRefresh(result, ticks);
    expect(texts()).toEqual([expect.stringMatching(MOVED)]);
  });

  it("stays held when the follow-up result is dropped", async () => {
    const pending = deferred<RefreshOutcome>();
    const { api, check, followUp, result } = await setupNotice({ reconcileMissing: runs(movedRun()) });
    await check();
    vi.mocked(api.refresh).mockImplementationOnce(() => pending.promise);
    await followUp();
    act(() => result.current.setGetRefreshBlocked(() => true));
    const scanId = vi.mocked(api.refresh).mock.calls[1]![1];
    await act(async () => pending.resolve({ status: "changed", committed: true, result: { ...scanResult, scanId, assets: [outsideRow], catalogToken: "token-moved" } }));
    expect(result.current.cleanupNotice).toBeNull();
  });

  it("is replaced by a later result with changes and left by one without", async () => {
    const { check, followUp, texts } = await setupNotice({ reconcileMissing: runs(movedRun(), reconciled({ status: "nothing" }), removedRun()) });
    await check();
    await followUp();
    await check();
    expect(texts()).toEqual([expect.stringMatching(MOVED)]);
    await check();
    await followUp();
    expect(texts()).toEqual([expect.stringMatching(REMOVED)]);
  });

  it("shows two identical results, each with its own time", async () => {
    const { check, followUp, ticks, texts, result } = await setupNotice({ reconcileMissing: runs(movedRun(), reconciled({ status: "nothing" }), movedRun()) });
    await check();
    await followUp();
    const first = result.current.cleanupNotice!.at;
    await check();
    await passGap(ticks, 60_000);
    await check();
    await followUp();
    expect(result.current.cleanupNotice!.at).toBeGreaterThan(first);
    expect(texts()).toEqual([expect.stringMatching(MOVED)]);
  });

  it("clears on a library switch", async () => {
    const second = { id: "root2", name: "Second", rootPath: "/selected/second", assetCount: 0, lastScanAt: null };
    const { check, followUp, result } = await setupNotice({
      reconcileMissing: runs(movedRun()),
      activate: vi.fn().mockResolvedValue({ libraries: [...registered.libraries, second], activeLibraryId: "root2" }),
    });
    await check();
    await followUp();
    await act(async () => { await result.current.activateLibrary("root2"); });
    expect(result.current.cleanupNotice).toBeNull();
  });

  it.each(["shown", "held"])("clears a %s message on a manual scan", async (state) => {
    const { check, followUp, ticks, result } = await setupNotice({ reconcileMissing: runs(movedRun()) });
    await check();
    if (state === "shown") await followUp();
    await act(async () => { await result.current.rescan(); });
    expect(result.current.cleanupNotice).toBeNull();
    await passGap(ticks, 60_000);
    await startRefresh(result, ticks);
    expect(result.current.cleanupNotice).toBeNull();
  });

  const saved = { ...baseRow, tags: ["x"], metadataRevision: "rev2" };
  it.each<[string, Partial<LibraryClient>, (hook: Hook) => Promise<unknown>]>([
    ["tag edit", {}, (hook) => hook.editTags(baseRow, ["x"], [])],
    ["notes edit", {}, (hook) => hook.editNotes(baseRow, "note")],
    ["bulk edit", { bulkEditTags: vi.fn().mockResolvedValue({ assets: [saved], error: null }) }, (hook) => hook.bulkEditTags([baseRow], ["x"], [])],
    ["reconnect", {}, (hook) => hook.reconnectAsset(missingRow, baseRow)],
    ["entry removal", {}, (hook) => hook.removeMissingEntry(missingRow)],
    ["Delete", {}, (hook) => hook.deleteAssets([baseRow])],
  ])("clears on a saved %s", async (_name, overrides, act_) => {
    const { check, followUp, result } = await setupNotice({ reconcileMissing: runs(movedRun()), ...overrides });
    await check();
    await followUp();
    expect(result.current.cleanupNotice).not.toBeNull();
    await act(async () => { await act_(result.current); });
    expect(result.current.cleanupNotice).toBeNull();
  });

  it("clears on a saved tag rename", async () => {
    const next = { reply: waiting(0) };
    const ticks = manualClock();
    const api = client({ load: vi.fn().mockResolvedValue(renameState), refresh: vi.fn(async () => next.reply), reconcileMissing: runs(movedRun()), previewTagRename: readyPreview(), applyTagRename: vi.fn(async () => applyResult()), watchLibrary: vi.fn(() => new Promise<WatchArm>(() => {})) });
    const { result } = renderHook(() => useLibrary(api, ticks.clock));
    await waitFor(() => expect(result.current.assets).toHaveLength(1));
    await startRefresh(result, ticks);
    next.reply = waiting(300_000);
    await passGap(ticks);
    expect(result.current.cleanupNotice).not.toBeNull();
    expect((await previewNow(result)).status).toBe("ready");
    expect(result.current.cleanupNotice).not.toBeNull();
    await act(async () => { await result.current.applyTagRename("preview-1", queryBinding("old")); });
    expect(result.current.cleanupNotice).toBeNull();
  });

  const diskFull = () => vi.fn().mockRejectedValue({ message: "Disk full", path: null, details: null });
  it.each<[string, Partial<LibraryClient>, (hook: Hook) => Promise<unknown>]>([
    ["tag edit", { editTags: diskFull() }, (hook) => hook.editTags(baseRow, ["x"], [])],
    ["notes edit", { editNotes: diskFull() }, (hook) => hook.editNotes(baseRow, "note")],
    ["bulk edit", { bulkEditTags: diskFull() }, (hook) => hook.bulkEditTags([baseRow], ["x"], [])],
    ["Delete", { deleteAssets: diskFull() }, (hook) => hook.deleteAssets([baseRow])],
  ])("stays when a %s fails", async (_name, overrides, act_) => {
    const { check, followUp, result } = await setupNotice({ reconcileMissing: runs(movedRun()), ...overrides });
    await check();
    await followUp();
    await act(async () => { await act_(result.current); });
    expect(result.current.error?.message).toBe("Disk full");
    expect(result.current.cleanupNotice).not.toBeNull();
  });

  it.each([
    ["write", writeFailedRun(), WRITE_FAILED],
    ["copy", reconciled({ status: "nothing", failedCopies: tally(1, "Figures") }), COPY_FAILED],
  ])("shows a %s failure at once", async (_name, failed, text) => {
    const { check, result } = await setupNotice({ reconcileMissing: runs(failed) });
    await check();
    expect(result.current.cleanupNotice?.outcomes).toEqual([{ failed: true, text }]);
  });

  it("shows an identical failure once, with its first time", async () => {
    const { check, ticks, result } = await setupNotice({ reconcileMissing: runs(writeFailedRun(), writeFailedRun()) });
    await check();
    const shown = result.current.cleanupNotice;
    await passGap(ticks, 60_000);
    await check();
    expect(result.current.cleanupNotice).toBe(shown);
  });

  it("does not bring back an unchanged failure after an edit cleared it", async () => {
    const { check, result } = await setupNotice({ reconcileMissing: runs(writeFailedRun(), writeFailedRun()) });
    await check();
    await act(async () => { await result.current.editTags(baseRow, ["x"], []); });
    await check();
    expect(result.current.cleanupNotice).toBeNull();
  });

  it("clears a failure when a run reports none, and shows it again if it returns", async () => {
    const { check, texts } = await setupNotice({ reconcileMissing: runs(writeFailedRun(), reconciled({ status: "nothing" }), writeFailedRun()) });
    await check();
    await check();
    expect(texts()).toEqual([]);
    await check();
    expect(texts()).toEqual([WRITE_FAILED]);
  });

  it("clears a failure when a refresh has nothing waiting", async () => {
    const { check, ticks, next, result } = await setupNotice({ reconcileMissing: runs(writeFailedRun()) });
    await check();
    next.reply = waiting();
    await passGap(ticks);
    await startRefresh(result, ticks);
    expect(result.current.cleanupNotice).toBeNull();
  });

  it("keeps a waiting failure while another unit succeeds", async () => {
    const both = reconciled({ removed: tally(1, "c.stl"), failedWrites: tally(1, ".") });
    const { check, followUp, ticks, texts, result } = await setupNotice({ reconcileMissing: runs(writeFailedRun(), both) });
    await check();
    const failedAt = result.current.cleanupNotice!.at;
    await passGap(ticks, 60_000);
    await check();
    expect(result.current.cleanupNotice?.at).toBe(failedAt);
    await followUp();
    expect(texts()).toEqual([WRITE_FAILED, expect.stringMatching(REMOVED)]);
    expect(result.current.cleanupNotice!.at).toBeGreaterThan(failedAt);
  });

  it("shows a move and a new failure of one run together, after the follow-up", async () => {
    const both = reconciled({ moved: tally(1, "a.stl", "b.stl"), failedWrites: tally(1, ".") });
    const { check, followUp, texts, result } = await setupNotice({ reconcileMissing: runs(both) });
    await check();
    expect(result.current.cleanupNotice).toBeNull();
    await followUp();
    expect(texts()).toEqual([WRITE_FAILED, expect.stringMatching(MOVED)]);
  });

  it("shows what a cancelled run changed", async () => {
    const { check, followUp, texts } = await setupNotice({ reconcileMissing: runs(reconciled({ status: "cancelled", moved: tally(1, "a.stl", "b.stl") })) });
    await check();
    await followUp();
    expect(texts()).toEqual([expect.stringMatching(MOVED)]);
  });

  it.each<[string, Partial<LibraryClient>, (hook: Hook) => Promise<unknown>]>([
    ["Reconnect targets", { getReconnectTargets: vi.fn().mockRejectedValue({ message: "Missing metadata changed; rescan before reconnecting", path: null, details: null }) }, (hook) => hook.getReconnectTargets(missingRow)],
    ["Reconnect", { reconnectAsset: vi.fn().mockRejectedValue({ message: "Source exists again; rescan before reconnecting", path: null, details: null }) }, (hook) => hook.reconnectAsset(missingRow, baseRow)],
    ["Remove missing entry", { removeMissingEntry: vi.fn().mockRejectedValue({ message: "Missing entry changed; rescan before removing it", path: null, details: null }) }, (hook) => hook.removeMissingEntry(missingRow)],
  ])("keeps a deferred run's result when %s opened before it resolved", async (_name, overrides, open) => {
    const pending = deferred<ReconcileResult>();
    const { api, check, followUp, texts, result } = await setupNotice({ reconcileMissing: vi.fn(() => pending.promise), ...overrides });
    await check();
    // The recovery refresh sends no token, so native answers with the rows.
    vi.mocked(api.refresh).mockImplementationOnce(changedReply([outsideRow]));
    let outcome: unknown;
    await act(async () => { outcome = await open(result.current); });
    expect(outcome).toEqual({ status: "stale-refreshed" });
    act(() => result.current.setRefreshBlocked(true));
    await act(async () => pending.resolve(movedRun()));
    await act(async () => { result.current.setRefreshBlocked(false); });
    await followUp();
    expect(texts()).toEqual([expect.stringMatching(MOVED)]);
  });
});

describe("reconcile: recovery of a changed entry", () => {
  const cases: [string, keyof LibraryClient, string, (hook: Hook) => Promise<unknown>, unknown][] = [
    ["Reconnect targets", "getReconnectTargets", "Missing metadata revision changed; rescan before reconnecting", (hook) => hook.getReconnectTargets(missingRow), null],
    ["Reconnect", "reconnectAsset", "Missing metadata changed or duplicate UUID found; rescan before reconnecting", (hook) => hook.reconnectAsset(missingRow, baseRow), false],
    ["Remove missing entry", "removeMissingEntry", "Missing metadata changed; rescan before removing it", (hook) => hook.removeMissingEntry(missingRow), false],
  ];

  it.each(cases)("%s: refreshes once and says the entry changed", async (_name, method, message, run) => {
    const { api, result } = await setupRefresh({ refresh: changedReply([outsideRow]), [method]: vi.fn().mockRejectedValue({ message, path: null, details: null }) });
    let outcome: unknown;
    await act(async () => { outcome = await run(result.current); });
    expect(outcome).toEqual({ status: "stale-refreshed" });
    expect(refreshCalls(api, null)).toHaveLength(1);
    expect(result.current.assets).toEqual([outsideRow]);
    expect(result.current.error).toEqual({ message: ENTRY_CHANGED, path: null, details: message });
    expect(result.current.recoveryBusy).toBe(false);
    expect(api.trackUsage).not.toHaveBeenCalled();
  });

  it.each(cases)("%s: keeps the original error when the recovery refresh fails", async (_name, method, message, run, failedOutcome) => {
    const { result } = await setupRefresh({ refresh: vi.fn().mockRejectedValue({ message: "Could not scan library", path: null, details: null }), [method]: vi.fn().mockRejectedValue({ message, path: null, details: null }) });
    let outcome: unknown;
    await act(async () => { outcome = await run(result.current); });
    expect(outcome).toEqual(failedOutcome);
    expect(result.current.error).toEqual({ message, path: null, details: null });
  });

  it("does not refresh for another repair error", async () => {
    const { api, result } = await setupRefresh({ removeMissingEntry: vi.fn().mockRejectedValue({ message: "Disk full", path: null, details: null }) });
    await act(async () => { expect(await result.current.removeMissingEntry(missingRow)).toBe(false); });
    expect(api.refresh).not.toHaveBeenCalled();
  });
});

describe("reconcile: Delete that leaves a tags entry", () => {
  const rows = [baseRow, rowB, { ...baseRow, id: "path:c.stl", name: "c.stl", relativePath: "c.stl" }];
  const scan = vi.fn(async (libraryId: string, scanId: string) => ({ ...scanResult, libraryId, scanId, assets: rows }));
  const one = "The tags entry for a.stl couldn't be removed. If it still shows as Missing, use Remove missing entry.";

  it.each([
    ["one entry", ["path:a.stl"], `Moved to Trash / Recycle Bin. ${one}`],
    ["several entries", rows.map((row) => row.id), "Moved to Trash / Recycle Bin. The tags entries for a.stl and 2 more couldn't be removed. If they still show as Missing, use Remove missing entry."],
  ])("succeeds and names the first of %s", async (_name, metadataLeft, message) => {
    const { result } = await setupRefresh({ scan, deleteAssets: vi.fn().mockResolvedValue({ completedIds: rows.map((row) => row.id), error: null, metadataLeft }) });
    await act(async () => { expect(await result.current.deleteAssets(rows)).toBe(true); });
    expect(result.current.assets).toEqual([]);
    expect(result.current.error).toEqual({ message, path: null, details: null });
  });

  it.each([
    ["other", "Could not move b.stl to Trash"],
    ["stale", "Asset changed since scan; rescan before deleting"],
  ])("shows it in one message with a %s error", async (kind, failure) => {
    const { result } = await setupRefresh({
      scan, refresh: changedReply([rowB]),
      deleteAssets: vi.fn().mockResolvedValue({ completedIds: ["path:a.stl"], error: { message: failure, path: null, details: null }, metadataLeft: ["path:a.stl"] }),
    });
    await act(async () => { await result.current.deleteAssets([baseRow, rowB]); });
    const shown = kind === "stale" ? "Some items changed outside the app. The list is updated; try again." : failure;
    expect(result.current.error?.message).toBe(`1 of 2 items moved to Trash / Recycle Bin. ${shown} ${one}`);
  });
});

describe("move to another library", () => {
  const golden = JSON.parse(readFileSync(resolve("fixtures/library-move.json"), "utf8")) as { listed: LibraryFoldersOutcome; made: MoveFolder; progress: LibraryMoveProgress; done: Extract<LibraryMoveOutcome, { status: "done" }>; cancelled: LibraryMoveOutcome };
  const nothing: LibraryMoveResult = { moved: [], notMoved: [], inBoth: [], tagsLeftThere: [], oldEntriesLeft: false, error: null, undoId: null };
  const went = { assetId: "path:a.stl", from: "a.stl", to: "G/a.stl" };
  const unchanged = () => vi.fn<LibraryClient["refresh"]>(async () => ({ status: "unchanged", committed: false, result: null }));

  it("reads the folders and reports only its own progress", async () => {
    const run = { id: "", report: (_: ScanProgress) => {}, settle: (_: LibraryFoldersOutcome) => {} };
    const api = client({ listMoveFolders: vi.fn((_library, _target, id, report) => new Promise<LibraryFoldersOutcome>((settle) => Object.assign(run, { id, report, settle }))) });
    const { result } = await loadedHook(api);
    const seen = vi.fn();
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.listMoveFolders("root2", seen); });
    expect(api.listMoveFolders).toHaveBeenCalledWith("root1", "root2", run.id, expect.any(Function));
    act(() => { run.report({ libraryId: "root2", scanId: "other", visited: 1 }); run.report({ libraryId: "root2", scanId: run.id, visited: 128 }); });
    expect(seen.mock.calls).toEqual([[128]]);
    await act(async () => { expect(await result.current.listMoveFolders("root2", seen)).toEqual({ status: "unavailable" }); });
    await act(async () => { run.settle(golden.listed); expect(await answer).toEqual(golden.listed); });
  });

  it("hands a library that can't be read to the dialog, not to the page", async () => {
    const { result } = await loadedHook(client({ listMoveFolders: vi.fn().mockRejectedValue({ message: "Gone", path: null, details: null }) }));
    await act(async () => { expect(await result.current.listMoveFolders("root2", vi.fn())).toMatchObject({ status: "failed", error: { message: "Gone" } }); });
    expect(result.current.error).toBeNull();
  });

  it("makes a folder in the listed library and leaves the open one alone", async () => {
    let settle!: (folder: MoveFolder) => void;
    const api = client({ createMoveFolder: vi.fn(() => new Promise<MoveFolder>((done) => { settle = done; })), refresh: unchanged() });
    const { result } = await loadedHook(api);
    vi.mocked(api.refresh).mockClear();
    const rows = result.current.assets;
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.createMoveFolder("list-1", "path:G", "In"); });
    expect(api.createMoveFolder).toHaveBeenCalledWith("root1", "list-1", "path:G", "In");
    expect(result.current.moving).toBe(true);
    await act(async () => { expect(await result.current.createMoveFolder("list-1", "path:G", "In")).toEqual({ status: "unavailable" }); });
    await act(async () => { settle(golden.made); expect(await answer).toEqual({ status: "done", folder: golden.made }); });
    expect(result.current.moving).toBe(false);
    expect(result.current.assets).toBe(rows);
    expect(api.refresh).not.toHaveBeenCalled();
  });

  it("tells a folder that is gone from any other refusal of a new folder", async () => {
    const error = (message: string) => ({ message, path: null, details: null });
    const createMoveFolder = vi.fn().mockRejectedValueOnce(error("Asset changed since scan; rescan before renaming or moving")).mockRejectedValueOnce(error("Taken"));
    const api = client({ createMoveFolder, refresh: unchanged() });
    const { result } = await loadedHook(api);
    vi.mocked(api.refresh).mockClear();
    await act(async () => { expect(await result.current.createMoveFolder("l", "path:G", "In")).toEqual({ status: "gone" }); });
    await act(async () => { expect(await result.current.createMoveFolder("l", "path:G", "In")).toEqual({ status: "refused", error: error("Taken") }); });
    expect(api.refresh).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });

  it("stops a move once, and asks again when native did not know it yet", async () => {
    const run = { id: "", report: (_: LibraryMoveProgress) => {}, settle: (_: LibraryMoveOutcome) => {} };
    const api = client({ moveToLibrary: vi.fn((_library, _ids, _listing, _folder, id, report) => new Promise<LibraryMoveOutcome>((settle) => Object.assign(run, { id, report, settle }))) });
    const { result } = await loadedHook(api);
    const seen = vi.fn();
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.moveToLibrary(result.current.assets, "9a3c", "path:.", seen); });
    expect(api.moveToLibrary).toHaveBeenCalledWith("root1", ["path:a.stl"], "9a3c", "path:.", run.id, expect.any(Function));
    expect(result.current.moving).toBe(true);
    act(() => { run.report({ ...golden.progress, runId: run.id }); });
    expect(seen).toHaveBeenCalledTimes(1);
    act(() => { result.current.stopLibraryMove(); result.current.stopLibraryMove(); });
    act(() => { run.report({ ...golden.progress, runId: run.id }); run.report({ ...golden.progress, runId: run.id }); });
    expect(vi.mocked(api.cancelScan).mock.calls).toEqual([["root1", run.id], ["root1", run.id]]);
    expect(seen).toHaveBeenCalledTimes(1);
    const refreshes = vi.mocked(api.refresh).mock.calls.length;
    await act(async () => { run.settle(golden.cancelled); expect(await answer).toEqual({ status: "cancelled" }); });
    expect(vi.mocked(api.refresh).mock.calls.length).toBe(refreshes);
    expect(result.current.moving).toBe(false);
    expect(result.current.assets).toHaveLength(1);
  });

  it("tells about a move that finished although it was to stop", async () => {
    const run = { settle: (_: LibraryMoveOutcome) => {} };
    const { result } = await loadedHook(client({ moveToLibrary: vi.fn(() => new Promise<LibraryMoveOutcome>((settle) => Object.assign(run, { settle }))) }));
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.moveToLibrary(result.current.assets, "9a3c", "path:.", vi.fn()); });
    act(() => { result.current.stopLibraryMove(); });
    await act(async () => { run.settle({ status: "done", result: { ...nothing, moved: [went] } }); expect(await answer).toMatchObject({ status: "done" }); });
  });

  it("reads the list again, and without new rows takes the moved ones off the screen", async () => {
    const refresh = unchanged();
    const { result } = await setupRefresh({ refresh, moveToLibrary: vi.fn(async (): Promise<LibraryMoveOutcome> => ({ status: "done", result: { ...nothing, moved: [went] } })) });
    refresh.mockClear();
    await act(async () => { await result.current.moveToLibrary(result.current.assets, "9a3c", "path:.", vi.fn()); });
    expect(refresh.mock.calls[0]![2]).toBeNull();
    expect(result.current.assets).toEqual([]);
  });

  it("reads nothing again when nothing was changed", async () => {
    const refresh = unchanged();
    const { result } = await setupRefresh({ refresh, moveToLibrary: vi.fn(async (): Promise<LibraryMoveOutcome> => ({ status: "done", result: { ...nothing, notMoved: ["path:a.stl"] } })) });
    refresh.mockClear();
    await act(async () => { await result.current.moveToLibrary(result.current.assets, "9a3c", "path:.", vi.fn()); });
    expect(refresh).not.toHaveBeenCalled();
    expect(result.current.assets).toHaveLength(1);
  });

  it("gives a refusal to the caller and keeps the rows", async () => {
    const { result } = await loadedHook(client({ moveToLibrary: vi.fn().mockRejectedValue({ message: "Name taken", path: "G/a.stl", details: null }) }));
    await act(async () => { expect(await result.current.moveToLibrary(result.current.assets, "9a3c", "path:.", vi.fn())).toEqual({ status: "refused", error: { message: "Name taken", path: "G/a.stl", details: null } }); });
    expect(result.current.assets).toHaveLength(1);
    expect(result.current.error).toBeNull();
  });

  it("undoes by ID and keeps the rows when the list can't be read again", async () => {
    const api = { refresh: unchanged(), undoLibraryMove: vi.fn(async (): Promise<LibraryMoveOutcome> => ({ status: "done", result: { ...nothing, moved: [{ assetId: "path:a.stl", from: "a.stl", to: "a.stl" }] } })) };
    const { result } = await setupRefresh(api);
    api.refresh.mockClear();
    await act(async () => { expect(await result.current.undoLibraryMove("undo-1", vi.fn())).toMatchObject({ status: "done" }); });
    expect(api.undoLibraryMove).toHaveBeenCalledWith("root1", "undo-1", expect.any(String), expect.any(Function));
    expect(api.refresh.mock.calls[0]![2]).toBeNull();
    expect(result.current.assets).toHaveLength(1);
  });

  it("stops when the page goes away", async () => {
    const api = client({ moveToLibrary: vi.fn(() => new Promise<LibraryMoveOutcome>(() => {})) });
    const { result, unmount } = await loadedHook(api);
    act(() => { void result.current.moveToLibrary(result.current.assets, "9a3c", "path:.", vi.fn()); });
    unmount();
    expect(api.cancelScan).toHaveBeenCalledWith("root1", vi.mocked(api.moveToLibrary).mock.calls[0]![4]);
  });
});

describe("find duplicates", () => {
  const found: DuplicatesOutcome = { status: "found", result: { groups: [], groupsLeftOut: 0, onlineOnly: 1, changed: 0, unreadable: 0 } };
  const progress = (searchId: string): DuplicateProgress => ({ searchId, stage: "contents", doneBytes: 1, totalBytes: 2 });
  /** A search that runs until `settle`, with native's side of it. */
  function running() {
    const search = { id: "", report: (_: DuplicateProgress) => {}, settle: (_: DuplicatesOutcome) => {}, fail: (_: unknown) => {} };
    const api = client({ findDuplicates: vi.fn((_library, _folder, id, report) => new Promise<DuplicatesOutcome>((settle, fail) => Object.assign(search, { id, report, settle, fail }))) });
    return { api, search };
  }

  it("hands over the file whose copies are searched", async () => {
    const { api, search } = running();
    const { result } = await loadedHook(api);
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.findDuplicates("path:.", vi.fn(), "path:a.stl"); });
    expect(api.findDuplicates).toHaveBeenCalledWith("root1", "path:.", search.id, expect.any(Function), "path:a.stl");
    await act(async () => { search.settle(found); expect(await answer).toEqual(found); });
  });

  it("returns the result, reports only its own progress and lets nothing else run", async () => {
    const { api, search } = running();
    const { result } = await loadedHook(api);
    const seen = vi.fn();
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.findDuplicates("path:F", seen); });
    expect(api.findDuplicates).toHaveBeenCalledWith("root1", "path:F", search.id, expect.any(Function));
    act(() => { search.report(progress("other")); search.report(progress(search.id)); });
    expect(seen.mock.calls).toEqual([[progress(search.id)]]);
    await act(async () => {
      expect(await result.current.findDuplicates("path:.", seen)).toEqual({ status: "unavailable" });
      expect(await result.current.deleteAssets(result.current.assets)).toBe("nothing-moved");
    });
    await act(async () => { search.settle(found); expect(await answer).toEqual(found); });
    await act(async () => { expect(await result.current.deleteAssets(result.current.assets)).toBe(true); });
  });

  it("stops once, asks again when native did not know the search yet, and hides a late result", async () => {
    const { api, search } = running();
    const { result } = await loadedHook(api);
    const seen = vi.fn();
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.findDuplicates("path:.", seen); });
    act(() => { result.current.cancelFindDuplicates(); result.current.cancelFindDuplicates(); });
    expect(vi.mocked(api.cancelScan).mock.calls).toEqual([["root1", search.id]]);
    act(() => { search.report(progress(search.id)); search.report(progress(search.id)); });
    expect(vi.mocked(api.cancelScan).mock.calls).toEqual([["root1", search.id], ["root1", search.id]]);
    expect(seen).not.toHaveBeenCalled();
    await act(async () => { search.settle(found); expect(await answer).toEqual({ status: "cancelled" }); });
  });

  it("hands a failure to the dialog and not to the page", async () => {
    const { api, search } = running();
    const { result } = await loadedHook(api);
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.findDuplicates("path:.", vi.fn()); });
    await act(async () => { search.fail({ message: "Gone", path: null, details: null }); expect(await answer).toMatchObject({ status: "failed", error: { message: "Gone" } }); });
    expect(result.current.error).toBeNull();
  });

  it("stops the search when the page goes away", async () => {
    const { api, search } = running();
    const { result, unmount } = await loadedHook(api);
    act(() => { void result.current.findDuplicates("path:.", vi.fn()); });
    unmount();
    expect(api.cancelScan).toHaveBeenCalledWith("root1", search.id);
  });

  it("passes the staying copies to Delete", async () => {
    const api = client();
    const { result } = await loadedHook(api);
    await act(async () => { await result.current.deleteAssets(result.current.assets, undefined, { keep: ["path:b.stl"], changes: [], onAdded: vi.fn() }); });
    expect(api.deleteAssets).toHaveBeenCalledWith("root1", [{ assetId: "path:a.stl", expectedRevision: "rev1" }], ["path:b.stl"]);
    expect(api.changeTags).not.toHaveBeenCalled();
  });

  describe("keeping their tags", () => {
    const copy = { ...scanResult.assets[0]!, tags: ["x"], status: "ready" as const, metadataId: "id-a", metadataState: "valid" as const };
    const stays = { ...scanResult.assets[0]!, id: "path:b.stl", name: "b.stl", relativePath: "b.stl", metadataRevision: "rev-b" };
    const added = { ...stays, tags: ["x"], status: "ready" as const, metadataId: "id-b", metadataState: "valid" as const, metadataRevision: "rev-b2" };
    const scan: LibraryClient["scan"] = async (libraryId, scanId) => ({ ...scanResult, libraryId, scanId, assets: [copy, stays] });
    const tagUndo: TagUndo = { kind: "tags", items: [{ id: stays.id, name: "b.stl", kind: "file", metadataId: "id-b", added: ["x"], removed: [] }], doneText: "" };
    const failure = { message: "Disk is full", path: null, details: null };
    const changedTo = (...assets: Asset[]) => vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({ status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets, catalogToken: "fresh" } }));

    async function loaded(api: LibraryClient) {
      const view = renderHook(() => useLibrary(api));
      await waitFor(() => expect(view.result.current.assets.length).toBeGreaterThan(0));
      await waitFor(() => expect(view.result.current.scanning).toBe(false));
      return view;
    }

    it("adds the tags first and deletes only after that", async () => {
      const order: string[] = [];
      const onAdded = vi.fn();
      const api = client({ scan, changeTags: vi.fn(async () => { order.push("tags"); return { assets: [added], error: null }; }), deleteAssets: vi.fn(async () => { order.push("delete"); return { completedIds: [copy.id], error: null }; }) });
      const { result } = await loaded(api);
      await act(async () => { expect(await result.current.deleteAssets([copy], undefined, { keep: [stays.id], changes: [{ asset: stays, addTags: ["x"], removeTags: [] }], onAdded })).toBe(true); });
      expect(order).toEqual(["tags", "delete"]);
      expect(api.changeTags).toHaveBeenCalledWith("root1", [{ assetId: stays.id, expectedRevision: "rev-b", addTags: ["x"], removeTags: [] }]);
      expect(onAdded).toHaveBeenCalledWith([stays], [added]);
      expect(result.current.assets).toEqual([added]);
    });

    it.each<[string, () => Promise<BulkTagResult>]>([
      ["is refused", async () => { throw failure; }],
      ["stops halfway", async () => ({ assets: [], error: failure })],
    ])("deletes nothing when the tag edit %s", async (_name, changeTags) => {
      const api = client({ scan, changeTags: vi.fn(changeTags) });
      const { result } = await loaded(api);
      await act(async () => { expect(await result.current.deleteAssets([copy], undefined, { keep: [stays.id], changes: [{ asset: stays, addTags: ["x"], removeTags: [] }], onAdded: vi.fn() })).toBe("nothing-moved"); });
      expect(api.deleteAssets).not.toHaveBeenCalled();
      expect(result.current.error?.message).toBe("Disk is full");
    });

    const back = { restored: [copy.id], notRestored: [], withoutTags: [], error: null };
    async function undo(overrides: Partial<LibraryClient>, rows: Asset[] = [copy, added]) {
      const api = client({ scan, refresh: changedTo(...rows), undoDelete: vi.fn(async () => back), changeTags: vi.fn(async () => ({ assets: [stays], error: null })), ...overrides });
      const { result } = await loaded(api);
      let outcome!: Awaited<ReturnType<typeof result.current.undoDelete>>;
      await act(async () => { outcome = await result.current.undoDelete("undo-1", tagUndo, () => rows); });
      return { api, outcome };
    }

    it("takes them off again once the files are back", async () => {
      const { api, outcome } = await undo({});
      expect(api.changeTags).toHaveBeenCalledWith("root1", [{ assetId: stays.id, expectedRevision: "rev-b2", addTags: [], removeTags: ["x"] }]);
      expect(outcome).toMatchObject({ status: "done", tags: { left: null, leftOut: [] } });
    });

    it("uses the rows on screen when the refresh brings none", async () => {
      const { api } = await undo({ refresh: vi.fn(async () => { throw failure; }) });
      expect(api.changeTags).toHaveBeenCalledOnce();
    });

    it.each([
      ["a file is still in the Trash", { ...back, notRestored: ["path:c.stl"] }],
      ["a file came back without its tags", { ...back, withoutTags: [copy.id] }],
    ])("leaves them while %s", async (_name, result) => {
      const { api, outcome } = await undo({ undoDelete: vi.fn(async () => result) });
      expect(api.changeTags).not.toHaveBeenCalled();
      expect(outcome).toEqual({ status: "done", result });
    });

    it("says why a copy that is gone keeps them, and offers no second try", async () => {
      const { api, outcome } = await undo({}, [copy]);
      expect(api.changeTags).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ tags: { left: null, leftOut: [{ relativePath: "b.stl", reason: "“b.stl” is no longer where it was." }] } });
    });

    it("offers the rest when they can't be written", async () => {
      const { outcome } = await undo({ changeTags: vi.fn(async () => { throw failure; }) });
      expect(outcome).toMatchObject({ status: "done", tags: { left: { items: tagUndo.items }, leftOut: [{ relativePath: "b.stl", reason: "Disk is full" }] } });
    });
  });
});

describe("backup import", () => {
  const golden = (JSON.parse(readFileSync(resolve("fixtures/backup-import-preview.json"), "utf8")) as { preview: BackupImportPreview }).preview;
  const ready = () => vi.fn<LibraryClient["previewBackupImport"]>(async (libraryId, scanId) => ({ status: "ready", preview: { ...golden, libraryId, scanId } }));
  const imported = (overrides: Partial<BackupImportResult> = {}): BackupImportResult => ({
    libraryId: "root1", written: [{ path: "a.stl", kind: "file" }], failed: [], unattempted: [], failingSidecar: null, error: null, undoId: "undo-1", settings: { searches: 0, categories: 0, left: false }, libraryState: null, ...overrides,
  });
  const tagged = { ...scanResult.assets[0]!, tags: ["red"], metadataRevision: "rev-imported" };
  const changedRefresh = () => vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({
    status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets: [tagged], catalogToken: "token-imported" },
  }));
  function deferred<T>() {
    let resolvePromise!: (value: T) => void;
    let rejectPromise!: (reason: unknown) => void;
    const promise = new Promise<T>((done, fail) => { resolvePromise = done; rejectPromise = fail; });
    return { promise, resolve: resolvePromise, reject: rejectPromise };
  }

  it("returns the preview and leaves the rows alone", async () => {
    const api = client({ previewBackupImport: ready() });
    const { result } = await loadedHook(api);
    const rows = result.current.assets;
    let outcome!: Awaited<ReturnType<typeof result.current.previewBackupImport>>;
    await act(async () => { outcome = await result.current.previewBackupImport(); });
    expect(outcome).toMatchObject({ status: "ready", preview: { backupName: "Models", libraryId: "root1" } });
    expect(result.current.assets).toBe(rows);
    expect(result.current.importPreviewing).toBe(false);
  });

  it("tells a closed picker, a cancelled and a discarded preview apart", async () => {
    const previewBackupImport = vi.fn<LibraryClient["previewBackupImport"]>()
      .mockResolvedValueOnce(null).mockResolvedValueOnce({ status: "cancelled" }).mockResolvedValueOnce({ status: "discarded" });
    const { result } = await loadedHook(client({ previewBackupImport }));
    for (const status of ["closed", "cancelled", "discarded"]) {
      await act(async () => { expect(await result.current.previewBackupImport()).toEqual({ status }); });
    }
    expect(result.current.error).toBeNull();
  });

  it("refuses a second operation while one runs, and reports progress of its own scan only", async () => {
    const pending = deferred<null>();
    let report!: (progress: ScanProgress) => void;
    let scanId = "";
    const api = client({ previewBackupImport: vi.fn((_libraryId, id, onProgress) => { scanId = id; report = onProgress; return pending.promise; }) });
    const { result } = await loadedHook(api);
    let first!: Promise<unknown>;
    act(() => { first = result.current.previewBackupImport(); });
    expect(result.current.importPreviewing).toBe(true);
    act(() => { report({ libraryId: "root1", scanId, visited: 12 }); report({ libraryId: "root1", scanId: "other", visited: 99 }); });
    expect(result.current.importProgress).toBe(12);
    await act(async () => {
      expect(await result.current.previewBackupImport()).toEqual({ status: "unavailable" });
      expect(await result.current.applyBackupImport("keep-id")).toEqual({ status: "unavailable" });
      expect(await result.current.editTags(result.current.assets[0]!, ["x"], [])).toBe(false);
    });
    expect(api.applyBackupImport).not.toHaveBeenCalled();
    await act(async () => { pending.resolve(null); await first; });
  });

  it("takes over imported and undone settings without another scan", async () => {
    const search = { id: "s1", libraryId: "root1", name: "Red", filters: { query: "red", view: "all" as const, matchMode: "all" as const, kind: "all" as const } };
    const refresh = changedRefresh();
    const api = client({ refresh });
    const { result } = await loadedHook(api);
    const settings = { searches: 1, categories: 1, left: false };
    const state = { libraries: result.current.state.libraries, activeLibraryId: "root1" };
    vi.mocked(api.applyBackupImport).mockResolvedValue(imported({ written: [], settings, libraryState: { ...state, savedSearches: [search], pinnedCategories: [{ libraryId: "root1", name: "status" }] } }));
    vi.mocked(api.undoBackupImport).mockResolvedValue({ libraryId: "root1", undone: [], leftAlone: [], notUndone: [], error: null, settings, keptSearches: [], libraryState: { ...state, savedSearches: [], pinnedCategories: [] } });
    // Loading the library may have asked once already.
    refresh.mockClear();
    await act(async () => { await result.current.applyBackupImport("keep-id"); });
    expect(result.current.savedSearches).toEqual([search]);
    expect(result.current.pinnedCategories).toEqual(["status"]);
    await act(async () => { expect((await result.current.undoBackupImport("undo-1")).status).toBe("done"); });
    expect(result.current.savedSearches).toEqual([]);
    expect(result.current.pinnedCategories).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("stops the preview with its scan ID, and asks again if native only starts afterwards", async () => {
    const pending = deferred<Awaited<ReturnType<LibraryClient["previewBackupImport"]>>>();
    let report!: (progress: ScanProgress) => void;
    let scanId = "";
    const api = client({ previewBackupImport: vi.fn((_libraryId, id, onProgress) => { scanId = id; report = onProgress; return pending.promise; }) });
    const { result } = await loadedHook(api);
    let first!: Promise<unknown>;
    act(() => { first = result.current.previewBackupImport(); });
    await act(async () => { await result.current.cancelBackupImportPreview(); });
    expect(vi.mocked(api.cancelScan).mock.calls).toEqual([["root1", scanId]]);
    // The picker was still open, so native had no scan to stop yet.
    act(() => { report({ libraryId: "root1", scanId, visited: 128 }); report({ libraryId: "root1", scanId, visited: 256 }); });
    expect(vi.mocked(api.cancelScan).mock.calls).toEqual([["root1", scanId], ["root1", scanId]]);
    await act(async () => {
      pending.resolve({ status: "ready", preview: { ...golden, libraryId: "root1", scanId } });
      expect(await first).toEqual({ status: "cancelled" });
    });
  });

  it("stops a running preview when the app unmounts and drops its answer", async () => {
    const pending = deferred<null>();
    let scanId = "";
    const api = client({ previewBackupImport: vi.fn((_libraryId, id) => { scanId = id; return pending.promise; }) });
    const { result, unmount } = await loadedHook(api);
    let first!: Promise<unknown>;
    act(() => { first = result.current.previewBackupImport(); });
    unmount();
    expect(api.cancelScan).toHaveBeenCalledWith("root1", scanId);
    pending.resolve(null);
    expect(await first).toEqual({ status: "stale" });
  });

  it("rejects a preview or a result of another library", async () => {
    const api = client({
      previewBackupImport: vi.fn(async (_libraryId, scanId) => ({ status: "ready" as const, preview: { ...golden, libraryId: "root2", scanId } })),
      applyBackupImport: vi.fn(async () => imported({ libraryId: "root2" })),
    });
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.previewBackupImport()).toEqual({ status: "failed" }); });
    expect(result.current.error).not.toBeNull();
    await act(async () => { expect(await result.current.applyBackupImport("keep-id")).toEqual({ status: "failed" }); });
    expect(result.current.error).not.toBeNull();
  });

  it("applies by preview ID, refreshes once inside the operation without a token, and sends no usage event", async () => {
    const refresh = changedRefresh();
    const api = client({ applyBackupImport: vi.fn(async () => imported()), refresh });
    const { result } = await loadedHook(api);
    refresh.mockClear();
    await act(async () => { expect(await result.current.applyBackupImport("replace-id")).toEqual({ status: "applied", result: imported() }); });
    expect(vi.mocked(api.applyBackupImport).mock.calls).toEqual([["root1", "replace-id"]]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0]![2]).toBeNull();
    expect(result.current.assets).toEqual([tagged]);
    expect(result.current.importApplying).toBe(false);
    expect(result.current.error).toBeNull();
    expect(api.trackUsage).not.toHaveBeenCalled();
  });

  it("keeps a partial result and still refreshes what was written", async () => {
    const error = { message: "Disk full", path: "sub/.asset-tags.json", details: null };
    const partial = imported({ failed: [{ path: "sub/c.stl", kind: "file" }], failingSidecar: "sub/.asset-tags.json", error });
    const refresh = changedRefresh();
    const { result } = await loadedHook(client({ applyBackupImport: vi.fn(async () => partial), refresh }));
    refresh.mockClear();
    await act(async () => { expect(await result.current.applyBackupImport("keep-id")).toEqual({ status: "applied", result: partial }); });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.current.assets).toEqual([tagged]);
  });

  it("does not rescan when nothing was written", async () => {
    const refresh = changedRefresh();
    const { result } = await loadedHook(client({ applyBackupImport: vi.fn(async () => imported({ written: [] })), refresh }));
    refresh.mockClear();
    await act(async () => { await result.current.applyBackupImport("keep-id"); });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("keeps the result when the refresh after it fails, and has another one follow", async () => {
    const refresh = changedRefresh();
    const { result } = await loadedHook(client({ applyBackupImport: vi.fn(async () => imported()), refresh }));
    refresh.mockClear();
    refresh.mockRejectedValueOnce({ message: "Folder is offline", path: null, details: null });
    await act(async () => { expect(await result.current.applyBackupImport("keep-id")).toEqual({ status: "applied", result: imported() }); });
    expect(result.current.error).toBeNull();
    // The follow-up refresh comes MIN_GAP_MS (5 s) after the failed one, so the wait must be longer than that.
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2), { timeout: 15_000 });
    expect(refresh.mock.calls[1]![2]).toBeNull();
    await waitFor(() => expect(result.current.assets).toEqual([tagged]));
  }, 20_000);

  it("shows why native refused and applies nothing", async () => {
    const refused = { message: "The library changed since the preview. Preview the backup again.", path: null, details: "a.stl" };
    const { result } = await loadedHook(client({ applyBackupImport: vi.fn(async () => { throw refused; }) }));
    await act(async () => { expect(await result.current.applyBackupImport("keep-id")).toEqual({ status: "failed" }); });
    expect(result.current.error).toEqual(refused);
  });
});

describe("undo of Delete", () => {
  const golden = JSON.parse(readFileSync(resolve("fixtures/undo-delete-result.json"), "utf8")) as import("./types").UndoDeleteResult;

  it("hands over what moved and the undo ID, also after a Delete that stopped", async () => {
    const other = { ...scanResult.assets[0]!, id: "path:b.stl", name: "b.stl", relativePath: "b.stl" };
    const deleteAssets = vi.fn<LibraryClient["deleteAssets"]>()
      .mockResolvedValueOnce({ completedIds: [], error: { message: "denied", path: null, details: null } })
      .mockResolvedValueOnce({ completedIds: ["path:a.stl"], error: { message: "denied", path: null, details: null }, undoId: "undo-1" })
      .mockResolvedValueOnce({ completedIds: ["path:b.stl"], error: null });
    const { result } = await setupRefresh({ deleteAssets });
    const row = result.current.assets[0]!;
    const onDeleted = vi.fn();
    await act(async () => { await result.current.deleteAssets([row, other], onDeleted); });
    expect(onDeleted).not.toHaveBeenCalled();
    await act(async () => { await result.current.deleteAssets([row, other], onDeleted); });
    await act(async () => { await result.current.deleteAssets([other], onDeleted); });
    expect(onDeleted.mock.calls).toEqual([[[row], "undo-1"], [[other], null]]);
  });

  it("refreshes once without a token, shows the rows and sends no usage event", async () => {
    const back = { ...scanResult.assets[0]!, id: "path:F/a.stl", name: "a.stl", relativePath: "F/a.stl" };
    const refresh = vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({ status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets: [back], catalogToken: "token-back" } }));
    const { result, api } = await setupRefresh({ undoDelete: vi.fn(async () => golden), refresh });
    refresh.mockClear();
    vi.mocked(api.trackUsage).mockClear();
    await act(async () => { expect(await result.current.undoDelete("undo-1")).toEqual({ status: "done", result: golden }); });
    expect(vi.mocked(api.undoDelete).mock.calls).toEqual([["root1", "undo-1"]]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0]![2]).toBeNull();
    expect(result.current.assets).toEqual([back]);
    expect(result.current.moving).toBe(false);
    expect(api.trackUsage).not.toHaveBeenCalled();
  });

  it("returns why native refused, without a banner behind the dialog", async () => {
    const refused = { message: "This delete can no longer be undone", path: null, details: null };
    const { result } = await setupRefresh({ undoDelete: vi.fn(async () => { throw refused; }) });
    await act(async () => { expect(await result.current.undoDelete("undo-1")).toEqual({ status: "refused", error: refused }); });
    expect(result.current.error).toBeNull();
  });
});

describe("undo of a backup import", () => {
  const golden = JSON.parse(readFileSync(resolve("fixtures/undo-import-result.json"), "utf8")) as import("./types").UndoImportResult;

  it("refreshes once when something went back, and not when nothing did", async () => {
    const refresh = vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({ status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, catalogToken: "token-back" } }));
    const nothing = { ...golden, undone: [] };
    const undoBackupImport = vi.fn<LibraryClient["undoBackupImport"]>().mockResolvedValueOnce(nothing).mockResolvedValueOnce(golden);
    const { result, api } = await setupRefresh({ undoBackupImport, refresh });
    refresh.mockClear();
    vi.mocked(api.trackUsage).mockClear();
    await act(async () => { expect(await result.current.undoBackupImport("undo-1")).toEqual({ status: "done", result: nothing }); });
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => { expect(await result.current.undoBackupImport("undo-1")).toEqual({ status: "done", result: golden }); });
    expect(undoBackupImport).toHaveBeenLastCalledWith("root1", "undo-1");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(api.trackUsage).not.toHaveBeenCalled();
  });

  it("returns why native refused", async () => {
    const refused = { message: "This import can no longer be undone", path: null, details: null };
    const { result } = await setupRefresh({ undoBackupImport: vi.fn(async () => { throw refused; }) });
    await act(async () => { expect(await result.current.undoBackupImport("undo-1")).toEqual({ status: "refused", error: refused }); });
    expect(result.current.error).toBeNull();
  });
});

describe("rename and move", () => {
  const golden = JSON.parse(readFileSync(resolve("fixtures/asset-move-result.json"), "utf8")) as import("./types").AssetMoveResult;
  const renamed = { ...scanResult.assets[0]!, id: "path:b.stl", name: "b.stl", relativePath: "b.stl" };
  const done = (over: Partial<import("./types").AssetMoveResult> = {}): import("./types").AssetMoveResult => ({
    moved: [{ assetId: "path:a.stl", from: "a.stl", to: "b.stl", newId: "path:b.stl" }], notMoved: [], leftElsewhere: [], oldEntriesLeft: false, error: null, ...over,
  });
  const refreshed = () => vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({
    status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets: [renamed], catalogToken: "token-moved" },
  }));

  it("renames, refreshes once without a token, reports the move with the new rows and sends no usage event", async () => {
    const refresh = refreshed();
    const { result, api } = await setupRefresh({ renameAssets: vi.fn(async () => done()), refresh });
    refresh.mockClear();
    vi.mocked(api.trackUsage).mockClear();
    const onMoved = vi.fn();
    await act(async () => { expect(await result.current.renameAssets([{ asset: result.current.assets[0]!, newName: "b", subtitles: [] }], onMoved)).toEqual({ status: "done", result: done() }); });
    expect(vi.mocked(api.renameAssets).mock.calls).toEqual([["root1", [{ assetId: "path:a.stl", newName: "b", subtitleIds: [] }]]]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0]![2]).toBeNull();
    expect(onMoved.mock.calls).toEqual([[[{ assetId: "path:a.stl", from: "a.stl", to: "b.stl", newId: "path:b.stl" }]]]);
    expect(result.current.assets).toEqual([renamed]);
    expect(result.current.moving).toBe(false);
    expect(api.trackUsage).not.toHaveBeenCalled();
  });

  it("returns a partial result and follows the items without tags too", async () => {
    const { result } = await setupRefresh(({ moveAssets: vi.fn(async () => golden), refresh: refreshed() }));
    const onMoved = vi.fn();
    await act(async () => { expect(await result.current.moveAssets([result.current.assets[0]!], "path:G", onMoved)).toEqual({ status: "done", result: golden }); });
    expect(onMoved).toHaveBeenCalledWith([...golden.moved, ...golden.leftElsewhere]);
  });

  it("reads the list again after an error, because native no longer knows the rows it put back", async () => {
    const refresh = refreshed();
    const none = done({ moved: [], notMoved: ["path:a.stl"], error: { message: "The folder's tags could not be saved", path: null, details: null } });
    const { result } = await setupRefresh({ moveAssets: vi.fn(async () => none), refresh });
    refresh.mockClear();
    await act(async () => { expect(await result.current.moveAssets([result.current.assets[0]!], "path:G", vi.fn())).toEqual({ status: "done", result: none }); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows an item without its tags when they stayed behind and the refresh fails", async () => {
    const refresh = vi.fn<LibraryClient["refresh"]>().mockRejectedValue({ message: "Folder is offline", path: null, details: null });
    const left = done({ moved: [], leftElsewhere: [{ from: "a.stl", to: "G/a.stl" }], error: { message: "disk full", path: null, details: null } });
    const { result } = await setupRefresh({ moveAssets: vi.fn(async () => left), refresh });
    await act(async () => { await result.current.moveAssets([result.current.assets[0]!], "path:G", vi.fn()); });
    expect(result.current.assets[0]).toMatchObject({ relativePath: "G/a.stl", tags: [], metadataId: null, metadataState: "none", status: "untagged" });
  });

  it("returns why native refused, without a banner behind the dialog", async () => {
    const refused = { message: "Another item already has this name", path: "b.stl", details: null };
    const { result } = await setupRefresh(({ renameAssets: vi.fn(async () => { throw refused; }) }));
    await act(async () => { expect(await result.current.renameAssets([{ asset: result.current.assets[0]!, newName: "b", subtitles: [] }], vi.fn())).toEqual({ status: "refused", error: refused }); });
    expect(result.current.error).toBeNull();
  });

  it.each(["Asset changed since scan; rescan before renaming or moving", "Asset was absent during scan; rescan before renaming or moving"])("recovers an outdated row: %s", async (message) => {
    const { result } = await setupRefresh(({ renameAssets: vi.fn(async () => { throw { message, path: null, details: null }; }), refresh: refreshed() }));
    await act(async () => { expect(await result.current.renameAssets([{ asset: result.current.assets[0]!, newName: "b", subtitles: [] }], vi.fn())).toEqual({ status: "stale-refreshed" }); });
    expect(result.current.assets).toEqual([renamed]);
    expect(result.current.error?.message).toContain("changed outside the app");
  });

  it("gives the rows their new paths when the refresh after it fails", async () => {
    const refresh = vi.fn<LibraryClient["refresh"]>().mockRejectedValue({ message: "Folder is offline", path: null, details: null });
    const { result } = await setupRefresh(({ renameAssets: vi.fn(async () => done()), refresh }));
    const onMoved = vi.fn();
    await act(async () => { expect((await result.current.renameAssets([{ asset: result.current.assets[0]!, newName: "b", subtitles: [] }], onMoved)).status).toBe("done"); });
    expect(result.current.assets.map((asset) => [asset.id, asset.name, asset.relativePath])).toEqual([["path:b.stl", "b.stl", "b.stl"]]);
    expect(onMoved).toHaveBeenCalledTimes(1);
  });

  it("drops the result after a library switch", async () => {
    let finish!: (result: import("./types").AssetMoveResult) => void;
    const api = client({ renameAssets: vi.fn(() => new Promise<import("./types").AssetMoveResult>((settle) => { finish = settle; })) });
    const hook = await loadedHook(api);
    const onMoved = vi.fn();
    let outcome: unknown;
    await act(async () => { void hook.result.current.renameAssets([{ asset: hook.result.current.assets[0]!, newName: "b", subtitles: [] }], onMoved).then((value) => { outcome = value; }); });
    expect(hook.result.current.moving).toBe(true);
    await act(async () => { expect(await hook.result.current.deleteAssets(hook.result.current.assets)).toBe("nothing-moved"); });
    hook.unmount();
    await act(async () => { finish(done()); });
    expect(outcome).toEqual({ status: "stale" });
    expect(onMoved).not.toHaveBeenCalled();
  });

  it("never asks native about missing or blocked rows or the library folder", async () => {
    const { result, api } = await setupRefresh();
    const row = result.current.assets[0]!;
    for (const over of [{ status: "missing" as const }, { metadataState: "blocked" as const }, { relativePath: "." }]) {
      await act(async () => { expect(await result.current.moveAssets([{ ...row, ...over }], "path:G", vi.fn())).toEqual({ status: "unavailable" }); });
    }
    expect(api.moveAssets).not.toHaveBeenCalled();
  });
});

describe("new folder", () => {
  const root: import("./types").Asset = { ...scanResult.assets[0]!, id: "path:.", name: "Workshop", relativePath: ".", kind: "folder", status: "untagged" };
  const made = { ...root, id: "path:New", name: "New", relativePath: "New" };
  const refreshed = () => vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({
    status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets: [made], catalogToken: "token-folder" },
  }));

  it("sends IDs and the name, refreshes once without a token and sends no usage event", async () => {
    const refresh = refreshed();
    const { result, api } = await setupRefresh({ createFolder: vi.fn(async () => "path:New"), refresh });
    refresh.mockClear();
    vi.mocked(api.trackUsage).mockClear();
    await act(async () => { expect(await result.current.createFolder(root, "New")).toEqual({ status: "done", folderId: "path:New" }); });
    expect(vi.mocked(api.createFolder).mock.calls).toEqual([["root1", "path:.", "New"]]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0]![2]).toBeNull();
    expect(result.current.assets).toEqual([made]);
    expect(result.current.moving).toBe(false);
    expect(api.trackUsage).not.toHaveBeenCalled();
  });

  it("returns why native refused, without a banner behind the dialog", async () => {
    const refused = { message: "This name is already used in the folder", path: "New", details: null };
    const { result } = await setupRefresh({ createFolder: vi.fn(async () => { throw refused; }) });
    await act(async () => { expect(await result.current.createFolder(root, "New")).toEqual({ status: "refused", error: refused }); });
    expect(result.current.error).toBeNull();
  });

  it("reads the list again when the folder around it is gone", async () => {
    const { result } = await setupRefresh({ createFolder: vi.fn(async () => { throw { message: "Asset changed since scan; rescan before renaming or moving", path: null, details: null }; }), refresh: refreshed() });
    await act(async () => { expect(await result.current.createFolder(root, "New")).toEqual({ status: "stale-refreshed" }); });
    expect(result.current.error?.message).toBe("This folder changed outside the app. The list is updated; try again.");
  });

  it("does not ask native for a file or a missing folder", async () => {
    const { result, api } = await setupRefresh();
    for (const parent of [{ ...root, kind: "file" as const }, { ...root, status: "missing" as const }]) {
      await act(async () => { expect(await result.current.createFolder(parent, "New")).toEqual({ status: "unavailable" }); });
    }
    expect(api.createFolder).not.toHaveBeenCalled();
  });
});

describe("choosing files to add", () => {
  it("lets nothing else run while the system's window is open", async () => {
    let settle = (_id: string | null) => {};
    const api = client({ chooseFiles: vi.fn(() => new Promise<string | null>((done) => { settle = done; })) });
    const { result } = await loadedHook(api);
    let answer: Promise<string | null> = Promise.resolve(null);
    act(() => { answer = result.current.chooseFiles("folders"); });
    expect(api.chooseFiles).toHaveBeenCalledWith("root1", "folders");
    expect(result.current.actionBusy).toBe(true);
    await act(async () => { expect(await result.current.chooseFiles("files")).toBeNull(); });
    expect(api.chooseFiles).toHaveBeenCalledTimes(1);
    await act(async () => { settle("c1"); expect(await answer).toBe("c1"); });
    expect(result.current.actionBusy).toBe(false);
  });

  it("gives null after Cancel, and shows an error", async () => {
    const api = client({ chooseFiles: vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce({ message: "No window", path: null, details: null }) });
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.chooseFiles("files")).toBeNull(); });
    expect(result.current.error).toBeNull();
    await act(async () => { expect(await result.current.chooseFiles("files")).toBeNull(); });
    expect(result.current.error).toMatchObject({ message: "No window" });
  });
});

describe("pasting files", () => {
  it("tells files, none and an error apart, one at a time", async () => {
    let settle = (_id: string | null) => {};
    const api = client({ pasteFiles: vi.fn()
      .mockImplementationOnce(() => new Promise<string | null>((done) => { settle = done; }))
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce({ message: "The clipboard could not be read", path: null, details: "in use" }) });
    const { result } = await loadedHook(api);
    let answer: ReturnType<typeof result.current.pasteFiles> = Promise.resolve("none");
    act(() => { answer = result.current.pasteFiles(); });
    expect(api.pasteFiles).toHaveBeenCalledWith("root1");
    await act(async () => { expect(await result.current.pasteFiles()).toBe("failed"); });
    expect(api.pasteFiles).toHaveBeenCalledTimes(1);
    await act(async () => { settle("p1"); expect(await answer).toEqual({ dropId: "p1" }); });
    await act(async () => { expect(await result.current.pasteFiles()).toBe("none"); });
    expect(result.current.error).toBeNull();
    await act(async () => { expect(await result.current.pasteFiles()).toBe("failed"); });
    expect(result.current.error).toMatchObject({ message: "The clipboard could not be read" });
  });
});

describe("adding dropped files", () => {
  const golden = JSON.parse(readFileSync(resolve("fixtures/drop.json"), "utf8")) as { ready: import("./types").DropPreview; done: Extract<import("./types").DropOutcome, { status: "done" }> };
  const folder = { id: "path:F", kind: "folder", relativePath: "F" } as Asset;
  const added = { ...scanResult.assets[0], id: "path:F/dragon 2.stl", relativePath: "F/dragon 2.stl", name: "dragon 2.stl" } as Asset;

  it("looks at them and hands a failure to the dialog", async () => {
    const api = client({ previewDrop: vi.fn().mockResolvedValueOnce(golden.ready).mockRejectedValueOnce({ message: "Gone", path: null, details: null }) });
    const { result } = await loadedHook(api);
    await act(async () => { expect(await result.current.previewDrop(folder, "d1")).toEqual(golden.ready); });
    expect(api.previewDrop).toHaveBeenCalledWith("root1", "path:F", "d1", expect.any(String));
    await act(async () => { expect(await result.current.previewDrop(folder, "d1")).toMatchObject({ status: "failed", error: { message: "Gone" } }); });
    expect(result.current.error).toBeNull();
  });

  it("has the new rows on screen when it is done", async () => {
    const refresh = vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({ status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets: [...scanResult.assets, added] } }));
    const addDropped = vi.fn().mockResolvedValue(golden.done);
    const { result } = await setupRefresh({ refresh, addDropped });
    refresh.mockClear();
    await act(async () => { expect(await result.current.addDropped(folder, "d1", true, vi.fn())).toMatchObject({ status: "done", result: golden.done.result, assets: [{ id: "path:a.stl" }, { id: added.id }] }); });
    expect(addDropped).toHaveBeenCalledWith("root1", "path:F", "d1", true, expect.any(String), expect.any(Function));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0]![2]).toBeNull();
    expect(result.current.assets.map((asset) => asset.id)).toContain(added.id);
    expect(result.current.moving).toBe(false);
  });

  describe("from a ZIP of the library", () => {
    const zip = { ...scanResult.assets[0], id: "path:F/dragon.zip", relativePath: "F/dragon.zip", name: "dragon.zip", tags: ["a", "b"], notes: "from a friend" } as Asset;
    const row = { ...added, tags: ["b"], notes: "own", status: "ready", metadataState: "valid", metadataRevision: "r1" } as Asset;
    const result = { added: [{ id: added.id, name: added.name, source: zip.id }], notAdded: [] };
    const start = (over: Partial<LibraryClient> = {}) => setupRefresh({
      refresh: vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({ status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets: [...scanResult.assets, row] } })),
      addDropped: vi.fn().mockResolvedValue({ status: "done", result }),
      changeTags: vi.fn().mockResolvedValue({ assets: [{ ...row, tags: ["a", "b"], metadataRevision: "r2" }], error: null }),
      changeNotes: vi.fn().mockResolvedValue({ assets: [{ ...row, tags: ["a", "b"], notes: "own\nfrom a friend", metadataRevision: "r3" }], error: null }),
      ...over,
    });

    it("adds its tags and puts its notes below the item's own", async () => {
      const { result: hook, api } = await start();
      let outcome: unknown;
      await act(async () => { outcome = await hook.current.addDropped(folder, "d1", true, vi.fn(), [zip]); });
      expect(api.changeTags).toHaveBeenCalledWith("root1", [{ assetId: row.id, expectedRevision: "r1", addTags: ["a"], removeTags: [] }]);
      // With the revision that saving the tags gave it.
      expect(api.changeNotes).toHaveBeenCalledWith("root1", [{ assetId: row.id, expectedRevision: "r2", notes: "own\nfrom a friend" }]);
      expect(outcome).not.toHaveProperty("notSaved");
      expect(hook.current.assets.find((asset) => asset.id === row.id)).toMatchObject({ tags: ["a", "b"], notes: "own\nfrom a friend" });
      expect(hook.current.moving).toBe(false);
    });

    it("saves entered tags together with those of the ZIP", async () => {
      const { result: hook, api } = await start();
      await act(async () => { await hook.current.addDropped(folder, "d1", true, vi.fn(), [zip], ["gift", "b"]); });
      expect(api.changeTags).toHaveBeenCalledTimes(1);
      expect(api.changeTags).toHaveBeenCalledWith("root1", [{ assetId: row.id, expectedRevision: "r1", addTags: ["a", "gift"], removeTags: [] }]);
    });

    it("saves entered tags alone, and says when they can't be", async () => {
      const { result: hook, api } = await start();
      await act(async () => { await hook.current.addDropped(folder, "d1", true, vi.fn(), [], ["gift"]); });
      expect(api.changeTags).toHaveBeenCalledWith("root1", [{ assetId: row.id, expectedRevision: "r1", addTags: ["gift"], removeTags: [] }]);
      expect(api.changeNotes).not.toHaveBeenCalled();
      vi.mocked(api.changeTags).mockRejectedValueOnce({ message: "Disk full", path: null, details: null });
      await act(async () => { expect(await hook.current.addDropped(folder, "d1", true, vi.fn(), [], ["gift"])).toMatchObject({ status: "done", result, assets: expect.arrayContaining([expect.objectContaining({ id: row.id })]), notSaved: "The tags could not be saved: Disk full" }); });
    });

    it("names an item whose own tag file is damaged", async () => {
      const { result: hook, api } = await start({ refresh: vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({ status: "changed", committed: true, result: { ...scanResult, libraryId, scanId, assets: [...scanResult.assets, { ...row, metadataState: "blocked" } as Asset] } })) });
      await act(async () => { expect(await hook.current.addDropped(folder, "d1", true, vi.fn(), [], ["gift"])).toMatchObject({ status: "done", notSaved: `The tags could not be saved completely for ${added.name}.` }); });
      expect(api.changeTags).not.toHaveBeenCalled();
    });

    it("leaves both out when they are not wanted", async () => {
      const { result: hook, api } = await start();
      await act(async () => { await hook.current.addDropped(folder, "d1", true, vi.fn()); });
      expect(api.changeTags).not.toHaveBeenCalled();
      expect(api.changeNotes).not.toHaveBeenCalled();
    });

    it("keeps the item and says so when they can't be saved", async () => {
      const { result: hook, api } = await start({ changeTags: vi.fn().mockRejectedValue({ message: "Disk full", path: null, details: null }) });
      await act(async () => { expect(await hook.current.addDropped(folder, "d1", true, vi.fn(), [zip])).toMatchObject({ status: "done", result, notSaved: "The tags and notes could not be saved: Disk full" }); });
      expect(api.changeNotes).not.toHaveBeenCalled();
      expect(hook.current.error).toBeNull();
    });

    it("reads the list again when the ZIP changed outside the app, and shows other errors", async () => {
      const { result: hook, api } = await start({ waitForUnpacking: vi.fn().mockResolvedValueOnce("z1").mockRejectedValueOnce({ message: "Asset changed since scan; rescan before renaming or moving", path: null, details: null }).mockRejectedValueOnce({ message: "Broken", path: null, details: null }) });
      await act(async () => { expect(await hook.current.waitForUnpacking([zip])).toBe("z1"); });
      expect(api.waitForUnpacking).toHaveBeenCalledWith("root1", [zip.id]);
      vi.mocked(api.refresh).mockClear();
      await act(async () => { expect(await hook.current.waitForUnpacking([zip])).toBeNull(); });
      expect(api.refresh).toHaveBeenCalledTimes(1);
      await act(async () => { expect(await hook.current.waitForUnpacking([zip])).toBeNull(); });
      expect(hook.current.error).toMatchObject({ message: "Broken" });
    });
  });

  it("reads nothing again when nothing was added", async () => {
    const { result, api } = await (async () => { const api = client({ addDropped: vi.fn().mockResolvedValueOnce({ status: "cancelled" }).mockResolvedValueOnce({ status: "done", result: { added: [], notAdded: [{ name: "a", reason: "b" }] } }) }); return { api, ...await loadedHook(api) }; })();
    const before = vi.mocked(api.refresh).mock.calls.length;
    await act(async () => { expect(await result.current.addDropped(folder, "d1", true, vi.fn())).toEqual({ status: "cancelled" }); });
    await act(async () => { expect(await result.current.addDropped(folder, "d1", true, vi.fn())).toMatchObject({ status: "done", assets: null }); });
    expect(vi.mocked(api.refresh).mock.calls.length).toBe(before);
  });

  it("can be stopped, and lets nothing else run meanwhile", async () => {
    const run = { id: "", settle: (_: import("./types").DropOutcome) => {} };
    const api = client({ addDropped: vi.fn((_library, _folder, _drop, _unpack, id) => new Promise<import("./types").DropOutcome>((settle) => Object.assign(run, { id, settle }))) });
    const { result } = await loadedHook(api);
    let answer!: Promise<unknown>;
    act(() => { answer = result.current.addDropped(folder, "d1", true, vi.fn()); });
    expect(result.current.moving).toBe(true);
    await act(async () => { expect(await result.current.previewDrop(folder, "d2")).toEqual({ status: "unavailable" }); });
    act(() => { result.current.stopLibraryMove(); });
    expect(vi.mocked(api.cancelScan).mock.calls).toEqual([["root1", run.id]]);
    await act(async () => { run.settle({ status: "cancelled" }); expect(await answer).toEqual({ status: "cancelled" }); });
    expect(result.current.moving).toBe(false);
  });

  it("hands a refusal to the dialog, and reads the list again when the folder changed", async () => {
    const refuse = vi.fn().mockRejectedValueOnce({ message: "Full", path: null, details: null }).mockRejectedValueOnce({ message: "Asset changed since scan; rescan before renaming or moving", path: null, details: null });
    const refresh = vi.fn<LibraryClient["refresh"]>(async (libraryId, scanId) => ({ status: "changed", committed: true, result: { ...scanResult, libraryId, scanId } }));
    const { result } = await setupRefresh({ refresh, addDropped: refuse });
    await act(async () => { expect(await result.current.addDropped(folder, "d1", true, vi.fn())).toMatchObject({ status: "refused", error: { message: "Full" } }); });
    expect(result.current.error).toBeNull();
    await act(async () => { expect(await result.current.addDropped(folder, "d1", true, vi.fn())).toEqual({ status: "stale-refreshed" }); });
    expect(result.current.error).not.toBeNull();
  });
});
