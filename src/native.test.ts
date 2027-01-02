import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AppError, Asset, BackupImportPreviewOutcome, DuplicateProgress, DuplicatesOutcome, RenameApplyResult, UsageConsentResult, UsageSummary, RenameCollision, RenameDiscardReason, RenameMapping, RenameOutcome, RenamePreview, RenamePreviewOutcome,
  ReconcileResult, RefreshOutcome, RenamePreviewRequest, RenameSavedSearchReplacement, RenameSkippedRow, RenameTargetSummary, SavedSearch, ScanIssue, ScanProgress, ScanResult, SearchFilters,
  WatchArm, WatchDegradeReason, WatchSignal, ProgramChoice,
} from "./types";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), channels: [] as { onmessage: ((value: ScanProgress) => void) | null }[] }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke, isTauri: () => true,
  // The platform form of an address; macOS and Linux put the scheme first, Windows puts it in the host name.
  convertFileSrc: (path: string, scheme: string) => `${scheme}://localhost/${encodeURIComponent(path)}`,
  Channel: class {
    onmessage: ((value: ScanProgress) => void) | null = null;
    constructor() { mocks.channels.push(this); }
  },
}));
import { nativeClient, toAppError } from "./native";

beforeEach(() => { vi.clearAllMocks(); mocks.channels.length = 0; });

describe("native DTO bridge", () => {
  it("allows bounded raster data previews without allowing data scripts or documents", () => {
    const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
    const directives = new Map<string, string[]>(config.app.security.csp.split(";").map((directive: string) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    }));
    expect(directives.get("img-src")).toContain("data:");
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("script-src") ?? directives.get("default-src")).not.toContain("data:");
    expect(directives.get("script-src") ?? directives.get("default-src")).not.toContain("'unsafe-inline'");
    expect(directives.get("frame-src") ?? directives.get("default-src")).not.toContain("data:");
    expect(directives.get("connect-src")).not.toContain("*");
  });
  it("lets the webview play media only from the app itself and its own private streaming address", () => {
    const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
    const directives = new Map<string, string[]>(config.app.security.csp.split(";").map((directive: string) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    }));
    // The scheme macOS and Linux use, and the host name Windows uses; nothing broader, no blob or data media.
    expect(directives.get("media-src")).toEqual(["'self'", "tam-media:", "http://tam-media.localhost"]);
    for (const wide of ["*", "blob:", "data:", "http:", "https:", "asset:"]) expect(directives.get("media-src")).not.toContain(wide);
    // Everything else stays as it was: no new way to load scripts, frames, objects or connections.
    expect(directives.get("default-src")).toEqual(["'self'"]);
    for (const name of ["script-src", "frame-src", "object-src", "worker-src"]) expect(directives.get(name)).toBeUndefined();
    expect(directives.get("img-src")).toEqual(["'self'", "data:", "asset:", "http://asset.localhost"]);
    expect(directives.get("connect-src")).toEqual(["ipc:", "http://ipc.localhost", "http://localhost:1420", "ws://localhost:1420"]);
  });
  it("uses only library IDs for native operations", async () => {
    await nativeClient.load();
    await nativeClient.choose();
    await nativeClient.activate("root1");
    await nativeClient.remove("root1");
    expect(mocks.invoke.mock.calls).toEqual([
      ["library_state"], ["choose_library"], ["activate_library", { libraryId: "root1" }], ["remove_library", { libraryId: "root1" }],
    ]);
  });
  it("persists app theme without any library or filesystem path", async () => {
    expect(nativeClient.setTheme).toBeTypeOf("function");
    mocks.invoke.mockResolvedValueOnce({ libraries: [], activeLibraryId: null, theme: "midnight" });
    expect(await nativeClient.setTheme("midnight")).toEqual({ libraries: [], activeLibraryId: null, theme: "midnight" });
    expect(mocks.invoke.mock.calls).toEqual([["set_app_theme", { theme: "midnight" }]]);
  });
  it("round-trips Aurora exactly without library ID or filesystem path", async () => {
    const aurora: import("./types").AppTheme = "aurora";
    const committed = { libraries: [], activeLibraryId: null, theme: aurora };
    mocks.invoke.mockResolvedValueOnce(committed);
    expect(await nativeClient.setTheme(aurora)).toBe(committed);
    expect(mocks.invoke.mock.calls).toEqual([["set_app_theme", { theme: "aurora" }]]);
  });
  it("passes typed progress channel with request ID", async () => {
    const progress = vi.fn();
    await nativeClient.scan("root1", "scan1", progress);
    expect(mocks.invoke).toHaveBeenCalledWith("scan_library", { libraryId: "root1", scanId: "scan1", onProgress: mocks.channels[0] });
    mocks.channels[0].onmessage?.({ libraryId: "root1", scanId: "scan1", visited: 128 });
    expect(progress).toHaveBeenCalledWith({ libraryId: "root1", scanId: "scan1", visited: 128 });
  });
  it("requests cancellation by library and scan ID only", async () => {
    await nativeClient.cancelScan("root1", "scan1");
    expect(mocks.invoke).toHaveBeenCalledWith("cancel_scan", { libraryId: "root1", scanId: "scan1" });
  });
  it("sends approved IDs for trash and preview without arbitrary paths", async () => {
    const targets = [{ assetId: "path:photo.png", expectedRevision: "rev" }];
    await nativeClient.deleteAssets("root1", targets);
    await nativeClient.undoDelete("root1", "undo-1");
    await nativeClient.previewAsset("root1", "path:photo.png");
    expect(mocks.invoke.mock.calls).toEqual([
      ["delete_assets", { libraryId: "root1", targets }],
      ["undo_delete", { libraryId: "root1", undoId: "undo-1" }],
      ["preview_asset", { libraryId: "root1", assetId: "path:photo.png" }],
    ]);
  });
  it("searches duplicates by row ID with a typed progress channel, and names the staying copies in Delete", async () => {
    const outcome = JSON.parse(readFileSync(resolve("fixtures/duplicates-result.json"), "utf8")) as DuplicatesOutcome;
    mocks.invoke.mockResolvedValueOnce(outcome);
    const progress = vi.fn();
    expect(await nativeClient.findDuplicates("root1", "path:F", "search1", progress)).toBe(outcome);
    expect(mocks.invoke).toHaveBeenLastCalledWith("find_duplicates", { libraryId: "root1", folderId: "path:F", searchId: "search1", onProgress: mocks.channels[0] });
    await nativeClient.findDuplicates("root1", "path:.", "search2", progress, "path:a.stl");
    expect(mocks.invoke).toHaveBeenLastCalledWith("find_duplicates", { libraryId: "root1", folderId: "path:.", searchId: "search2", assetId: "path:a.stl", onProgress: mocks.channels[1] });
    const update: DuplicateProgress = { searchId: "search1", stage: "contents", doneBytes: 1, totalBytes: 2 };
    (mocks.channels[0] as unknown as { onmessage: (progress: DuplicateProgress) => void }).onmessage(update);
    expect(progress).toHaveBeenCalledWith(update);
    const targets = [{ assetId: "path:b.stl", expectedRevision: "rev" }];
    await nativeClient.deleteAssets("root1", targets, ["path:a.stl"]);
    expect(mocks.invoke).toHaveBeenLastCalledWith("delete_assets", { libraryId: "root1", targets, keep: ["path:a.stl"] });
  });
  it("rename, move and new folder: sends IDs and one name, never a path", async () => {
    await nativeClient.renameAssets("root1", [{ assetId: "path:F/film.mp4", newName: "b", subtitleIds: ["path:F/film.srt"] }]);
    await nativeClient.moveAssets("root1", ["path:F/a.stl"], "path:.");
    await nativeClient.createFolder("root1", "path:F", "In");
    await nativeClient.createMoveFolder("root1", "list-1", "path:G", "In");
    expect(mocks.invoke.mock.calls).toEqual([
      ["rename_assets", { libraryId: "root1", renames: [{ assetId: "path:F/film.mp4", newName: "b", subtitleIds: ["path:F/film.srt"] }] }],
      ["move_assets", { libraryId: "root1", assetIds: ["path:F/a.stl"], folderId: "path:." }],
      ["create_folder", { libraryId: "root1", parentId: "path:F", name: "In" }],
      ["create_move_folder", { libraryId: "root1", listingId: "list-1", parentId: "path:G", name: "In" }],
    ]);
  });
  it("subtitles inside a video: sends IDs and a track number, or none to stop", async () => {
    await nativeClient.loadInsideSubtitles("root1", "path:film.mkv", 3, true);
    await nativeClient.loadInsideSubtitles("root1", "path:film.mkv", null, false);
    expect(mocks.invoke.mock.calls).toEqual([
      ["load_inside_subtitles", { libraryId: "root1", assetId: "path:film.mkv", track: 3, readAll: true }],
      ["load_inside_subtitles", { libraryId: "root1", assetId: "path:film.mkv", track: null, readAll: false }],
    ]);
  });
  it("sends only ID and revision for sidecar tag edit", async () => {
    await nativeClient.editTags("root1", "path:Figures/Dragon.3mf", "revision1", ["style:flexi"], ["status:printed"]);
    expect(mocks.invoke).toHaveBeenCalledWith("edit_tags", { libraryId: "root1", assetId: "path:Figures/Dragon.3mf", expectedRevision: "revision1", addTags: ["style:flexi"], removeTags: ["status:printed"] });
  });
  it("sends only library ID, row ID, revision and note text for notes edit", async () => {
    await nativeClient.editNotes("root1", "path:Figures/Dragon.3mf", "revision-notes", "  exact text  ");
    expect(mocks.invoke).toHaveBeenCalledWith("edit_notes", { libraryId: "root1", assetId: "path:Figures/Dragon.3mf", expectedRevision: "revision-notes", notes: "  exact text  " });
  });
  it("passes exact bulk target revisions and tag summary", async () => {
    const targets = [{ assetId: "path:Dragon.3mf", expectedRevision: "rev1" }, { assetId: "path:Folder", expectedRevision: "rev2" }];
    await nativeClient.bulkEditTags("root1", targets, ["favorite"], ["status:printed"]);
    expect(mocks.invoke).toHaveBeenCalledWith("bulk_edit_tags", { libraryId: "root1", targets, addTags: ["favorite"], removeTags: ["status:printed"] });
  });
  it("passes each item's own tags for a tag change", async () => {
    const changes = [{ assetId: "path:Dragon.3mf", expectedRevision: "rev1", addTags: ["old"], removeTags: ["flexi"] }];
    await nativeClient.changeTags("root1", changes);
    expect(mocks.invoke).toHaveBeenCalledWith("change_tags", { libraryId: "root1", changes });
  });
  it("passes each item's own complete notes for a notes change", async () => {
    const changes = [{ assetId: "path:Dragon.3mf", expectedRevision: "rev1", notes: "old\nnew" }];
    await nativeClient.changeNotes("root1", changes);
    expect(mocks.invoke).toHaveBeenCalledWith("change_notes", { libraryId: "root1", changes });
  });
  it("persists named filters locally with explicit update identity", async () => {
    const filters = { query: 'category:animal "猫"', view: "attention" as const, matchMode: "any" as const, kind: "folder" as const };
    await nativeClient.saveSearch("root1", "Animals", filters, "search1");
    await nativeClient.deleteSearch("root1", "search1");
    expect(mocks.invoke.mock.calls).toEqual([
      ["upsert_saved_search", { libraryId: "root1", name: "Animals", filters, searchId: "search1" }],
      ["delete_saved_search", { libraryId: "root1", searchId: "search1" }],
    ]);
  });
  it("pins and moves categories by library ID and plain names only", async () => {
    await nativeClient.setCategoryPinned("root1", "category", true);
    await nativeClient.renamePinnedCategory("root1", "category", "kind");
    expect(mocks.invoke.mock.calls).toEqual([
      ["set_category_pinned", { libraryId: "root1", category: "category", pinned: true }],
      ["rename_pinned_category", { libraryId: "root1", from: "category", to: "kind" }],
    ]);
  });
  it("reads PDFs, Office and ZIP files by library and asset ID only", async () => {
    await nativeClient.previewPdf("root1", "path:Spec.pdf");
    await nativeClient.previewDocument("root1", "path:Brief.docx");
    await nativeClient.previewZip("root1", "path:Pack.zip");
    await nativeClient.previewZipItem("root1", "path:Pack.zip", "a/b.png");
    await nativeClient.previewZipModel("root1", "path:Pack.zip", "a/b.stl", true);
    await nativeClient.zipNames("root1", ["path:Pack.zip"]);
    await nativeClient.previewPrint("root1", "path:Part.gcode");
    await nativeClient.previewModelFacts("root1", "path:Part.3mf");
    await nativeClient.fileSource("root1", "path:Pack.zip");
    expect(mocks.invoke.mock.calls).toEqual([
      ["preview_pdf", { libraryId: "root1", assetId: "path:Spec.pdf" }],
      ["preview_document", { libraryId: "root1", assetId: "path:Brief.docx" }],
      ["preview_zip", { libraryId: "root1", assetId: "path:Pack.zip" }],
      ["preview_zip_item", { libraryId: "root1", assetId: "path:Pack.zip", inside: "a/b.png", forCard: false }],
      ["preview_zip_model", { libraryId: "root1", assetId: "path:Pack.zip", inside: "a/b.stl", forCard: true }],
      ["zip_names", { libraryId: "root1", assetIds: ["path:Pack.zip"] }],
      ["preview_print", { libraryId: "root1", assetId: "path:Part.gcode" }],
      ["preview_model_facts", { libraryId: "root1", assetId: "path:Part.3mf" }],
      ["file_source", { libraryId: "root1", assetId: "path:Pack.zip" }],
    ]);
  });
  it("prepares a video by library and asset ID and turns its token into the platform's streaming address", async () => {
    mocks.invoke.mockResolvedValueOnce({ kind: "playable", token: "0123456789abcdef0123456789abcdef", mimeType: "video/mp4", sounds: [] });
    expect(await nativeClient.prepareVideo("root1", "path:Clip.mp4")).toEqual({
      kind: "playable", url: "tam-media://localhost/0123456789abcdef0123456789abcdef", mimeType: "video/mp4", sounds: [],
    });
    mocks.invoke.mockResolvedValueOnce({ kind: "unsupported", message: "This video format (.mkv) can't be played here." });
    expect(await nativeClient.prepareVideo("root1", "path:Old.mkv")).toEqual({ kind: "unsupported", message: "This video format (.mkv) can't be played here." });
    expect(mocks.invoke.mock.calls).toEqual([
      ["prepare_video", { libraryId: "root1", assetId: "path:Clip.mp4", readAll: false }],
      ["prepare_video", { libraryId: "root1", assetId: "path:Old.mkv", readAll: false }],
    ]);
  });
  it("uses ID-only native file actions and picker-only export destination", async () => {
    await nativeClient.performAction("root1", "path:猫 file.stl", "copyFullPath");
    await nativeClient.validateMetadata("root1");
    await nativeClient.exportMetadata("root1");
    expect(mocks.invoke.mock.calls).toEqual([
      ["asset_action", { libraryId: "root1", assetId: "path:猫 file.stl", action: "copyFullPath" }],
      ["validate_metadata", { libraryId: "root1" }],
      ["export_metadata", { libraryId: "root1" }],
    ]);
  });
  it("opens files with a program by IDs only", async () => {
    const programs: ProgramChoice[] = JSON.parse(readFileSync("fixtures/open-programs.json", "utf8"));
    mocks.invoke.mockResolvedValueOnce(programs);
    const [first] = await nativeClient.listPrograms("root1", ["path:a.stl", "path:b.3mf"]);
    expect(Object.keys(first).sort()).toEqual(["id", "isDefault", "name"] satisfies (keyof ProgramChoice)[]);
    await nativeClient.openWith("root1", ["path:a.stl", "path:b.3mf"], first.id);
    await nativeClient.chooseProgram("root1", ["path:a.stl"]);
    expect(mocks.invoke.mock.calls).toEqual([
      ["list_programs", { libraryId: "root1", assetIds: ["path:a.stl", "path:b.3mf"] }],
      ["open_with", { libraryId: "root1", assetIds: ["path:a.stl", "path:b.3mf"], programId: first.id }],
      ["choose_program", { libraryId: "root1", assetIds: ["path:a.stl"] }],
    ]);
  });
  it("drags out by row IDs only", async () => {
    mocks.invoke.mockResolvedValueOnce(true);
    expect(await nativeClient.dragOut("root1", ["path:a.stl", "path:Folder"])).toBe(true);
    expect(mocks.invoke.mock.calls).toEqual([["drag_out", { libraryId: "root1", assetIds: ["path:a.stl", "path:Folder"] }]]);
  });
  it("copies files by row IDs only", async () => {
    await nativeClient.copyFiles("root1", ["path:a.stl", "path:Folder"]);
    expect(mocks.invoke.mock.calls).toEqual([["copy_files", { libraryId: "root1", assetIds: ["path:a.stl", "path:Folder"] }]]);
  });
  it("pastes without naming a path", async () => {
    mocks.invoke.mockResolvedValueOnce("p1");
    expect(await nativeClient.pasteFiles("root1")).toBe("p1");
    expect(mocks.invoke.mock.calls).toEqual([["paste_files", { libraryId: "root1" }]]);
  });
  it("runs reconcile with only the library and run IDs", async () => {
    const tally = { count: 0, first: null };
    const reply: ReconcileResult = { status: "done", moved: { count: 1, first: { path: "a.stl", to: "b.stl" } }, removed: tally, restored: tally, failedWrites: tally, failedCopies: tally };
    mocks.invoke.mockResolvedValueOnce(reply);
    expect(await nativeClient.reconcileMissing("root1", "run1")).toBe(reply);
    expect(mocks.invoke.mock.calls).toEqual([["reconcile_missing", { libraryId: "root1", runId: "run1" }]]);
  });
  it("binds reconnect to missing revision and explicit target ID", async () => {
    await nativeClient.getReconnectTargets("root1", "path:gone.stl", "rev1");
    await nativeClient.reconnectAsset("root1", "path:gone.stl", "rev1", "path:renamed.stl");
    expect(mocks.invoke.mock.calls).toEqual([
      ["reconnect_targets", { libraryId: "root1", assetId: "path:gone.stl", expectedRevision: "rev1" }],
      ["reconnect_asset", { libraryId: "root1", assetId: "path:gone.stl", expectedRevision: "rev1", targetAssetId: "path:renamed.stl" }],
    ]);
  });
  it("binds missing-entry removal to the missing revision", async () => {
    await nativeClient.removeMissingEntry("root1", "path:gone.stl", "rev1");
    expect(mocks.invoke.mock.calls).toEqual([
      ["remove_missing_entry", { libraryId: "root1", assetId: "path:gone.stl", expectedRevision: "rev1" }],
    ]);
  });
  it("starts a tag-rename preview with the request and a typed progress channel", async () => {
    const outcome: RenamePreviewOutcome = { status: "cancelled" };
    mocks.invoke.mockResolvedValueOnce(outcome);
    const request: RenamePreviewRequest = {
      libraryId: "root1", scanId: "preview-scan1", mode: "prefix", source: " Status: ", destination: "State",
      normalizedMapping: { mode: "prefix", source: "status", destination: "state" },
      savedSearchReplacements: [],
    };
    const progress = vi.fn();
    expect(await nativeClient.previewTagRename(request, progress)).toBe(outcome);
    expect(mocks.invoke.mock.calls).toEqual([["preview_tag_rename", { request, onProgress: mocks.channels[0] }]]);
    expect(mocks.invoke.mock.calls[0]?.[1].request).toBe(request);
    mocks.channels[0]?.onmessage?.({ libraryId: "root1", scanId: "preview-scan1", visited: 42 });
    expect(progress).toHaveBeenCalledWith({ libraryId: "root1", scanId: "preview-scan1", visited: 42 });
  });
  it("applies a tag rename by library ID and opaque preview ID only", async () => {
    await nativeClient.applyTagRename("root1", "preview-1");
    expect(mocks.invoke.mock.calls).toEqual([["apply_tag_rename", { libraryId: "root1", previewId: "preview-1" }]]);
  });
  it("previews a backup import by library ID and scan ID only, with a typed progress channel", async () => {
    const outcome = JSON.parse(readFileSync(resolve("fixtures/backup-import-preview.json"), "utf8")) as BackupImportPreviewOutcome;
    mocks.invoke.mockResolvedValueOnce(outcome);
    const progress = vi.fn();
    expect(await nativeClient.previewBackupImport("library", "import", progress)).toBe(outcome);
    expect(mocks.invoke.mock.calls).toEqual([["preview_backup_import", { libraryId: "library", scanId: "import", itemIds: null, onProgress: mocks.channels[0] }]]);
    await nativeClient.previewBackupImport("library", "import", progress, ["path:a.stl"]);
    expect(mocks.invoke).toHaveBeenLastCalledWith("preview_backup_import", expect.objectContaining({ itemIds: ["path:a.stl"] }));
    mocks.channels[0]?.onmessage?.({ libraryId: "library", scanId: "import", visited: 7 });
    expect(progress).toHaveBeenCalledWith({ libraryId: "library", scanId: "import", visited: 7 });
  });
  it("applies a backup import by library ID and opaque preview ID only", async () => {
    await nativeClient.applyBackupImport("library", "keep-id");
    expect(mocks.invoke.mock.calls).toEqual([["apply_backup_import", { libraryId: "library", previewId: "keep-id" }]]);
    await nativeClient.undoBackupImport("library", "undo-1");
    expect(mocks.invoke).toHaveBeenCalledWith("undo_backup_import", { libraryId: "library", undoId: "undo-1" });
  });
  it("sends the consent choice and the usage event under their pinned argument names", async () => {
    mocks.invoke.mockResolvedValueOnce({ status: "busy" });
    expect(await nativeClient.setUsageConsent("granted")).toEqual({ status: "busy" });
    await nativeClient.setUsageConsent("declined");
    mocks.invoke.mockResolvedValueOnce(undefined);
    expect(await nativeClient.trackUsage({ name: "theme_change", theme: "workshop" })).toBeUndefined();
    await nativeClient.trackUsage({ name: "tag_edit" });
    expect(mocks.invoke.mock.calls).toEqual([
      ["set_usage_consent", { consent: "granted" }],
      ["set_usage_consent", { consent: "declined" }],
      ["track_usage", { event: { name: "theme_change", theme: "workshop" } }],
      ["track_usage", { event: { name: "tag_edit" } }],
    ]);
  });
  it("cancels a running rename preview through the existing scan cancellation", async () => {
    expect(Object.keys(nativeClient).filter((key) => /cancel/i.test(key))).toEqual(["cancelScan"]);
    await nativeClient.cancelScan("root1", "preview-scan1");
    expect(mocks.invoke.mock.calls).toEqual([["cancel_scan", { libraryId: "root1", scanId: "preview-scan1" }]]);
  });
  it("refreshes by library ID, scan ID and known token, including a null token", async () => {
    await nativeClient.refresh("root1", "refresh1", "token-1");
    await nativeClient.refresh("root1", "refresh2", null);
    expect(mocks.invoke.mock.calls).toEqual([
      ["refresh_library", { libraryId: "root1", scanId: "refresh1", knownToken: "token-1" }],
      ["refresh_library", { libraryId: "root1", scanId: "refresh2", knownToken: null }],
    ]);
    expect(mocks.invoke.mock.calls[1]?.[1]).toHaveProperty("knownToken", null);
  });
  it("arms a library watch with a signal channel and forwards messages unchanged", async () => {
    const arm: WatchArm = { token: 3, healthy: true, reason: null };
    mocks.invoke.mockResolvedValueOnce(arm);
    const onSignal = vi.fn();
    expect(await nativeClient.watchLibrary("root1", onSignal)).toBe(arm);
    expect(mocks.invoke.mock.calls).toEqual([["watch_library", { libraryId: "root1", onChange: mocks.channels[0] }]]);
    const channel = mocks.channels[0] as unknown as { onmessage: ((value: WatchSignal) => void) | null };
    const changed: WatchSignal = { token: 7, kind: "changed" };
    const degraded: WatchSignal = { token: 8, kind: "degraded", reason: "watch-error" };
    channel.onmessage?.(changed);
    channel.onmessage?.(degraded);
    expect(onSignal.mock.calls).toEqual([[changed], [degraded]]);
    expect(onSignal.mock.calls[0]?.[0]).toBe(changed);
  });
  it("disarms a library watch by token only", async () => {
    await nativeClient.unwatchLibrary(3);
    expect(mocks.invoke.mock.calls).toEqual([["unwatch_library", { token: 3 }]]);
  });
  it("keeps structured error details", () => {
    expect(toAppError({ message: "Cannot read library", path: "/selected", details: "Permission denied" })).toEqual({ message: "Cannot read library", path: "/selected", details: "Permission denied" });
  });
  it("keeps JavaScript exceptions in technical details", () => {
    const result = toAppError(new Error("Unexpected command response"));
    expect(result.message).toBe("Operation could not finish. Try again or choose another library.");
    expect(result.details).toContain("Unexpected command response");
  });
  it("wraps unexpected failures in nontechnical message", () => {
    expect(toAppError("IPC not available")).toEqual({ message: "Operation could not finish. Try again or choose another library.", path: null, details: "IPC not available" });
  });
});

// Golden DTO fixture (MP2-5): shared with the Rust serialization tests in tag_rename_tests.rs.
// Unknown request keys would be rejected by Rust's deny_unknown_fields; response key drift would
// silently become undefined here, so every DTO is checked for its exact key set.

/** Per key: true = must be present, false = may be absent. Compile-time exhaustive over keyof T. */
type KeyShape<T> = { [K in keyof T]-?: boolean };

function expectExactKeys<T extends object>(value: unknown, shape: KeyShape<T>, label: string): T {
  expect(typeof value === "object" && value !== null && !Array.isArray(value), `${label} is an object`).toBe(true);
  const actual = Object.keys(value as object);
  const allowed = Object.keys(shape);
  const required = allowed.filter((key) => (shape as Record<string, boolean>)[key]);
  expect(actual.filter((key) => !allowed.includes(key)), `${label}: unexpected keys`).toEqual([]);
  expect(required.filter((key) => !actual.includes(key)), `${label}: missing keys`).toEqual([]);
  return value as T;
}

const filtersShape: KeyShape<SearchFilters> = { query: true, view: true, matchMode: true, kind: true };
const mappingShape: KeyShape<RenameMapping> = { mode: true, source: true, destination: true };
const replacementShape: KeyShape<RenameSavedSearchReplacement> = { searchId: true, expectedFilters: true, filters: true };
const requestShape: KeyShape<RenamePreviewRequest> = { libraryId: true, scanId: true, mode: true, source: true, destination: true, normalizedMapping: true, savedSearchReplacements: true };
// notes is omitted when absent; metadata fields are always serialized by the fixture's scan rows.
const assetShape: KeyShape<Asset> = { id: true, name: true, relativePath: true, kind: true, extension: true, modifiedAt: true, sizeBytes: true, tags: true, status: true, notes: false, metadataId: true, metadataState: true, metadataRevision: true };
const issueShape: KeyShape<ScanIssue> = { message: true, path: true, details: true };
const scanShape: KeyShape<ScanResult> = { libraryId: true, scanId: true, assets: true, issues: true, scannedAt: true, catalogToken: true, reconcileInMs: false };
const targetShape: KeyShape<RenameTargetSummary> = { assetId: true, relativePath: true, kind: true, sidecarOwner: true, duplicatesCollapsed: true };
const collisionShape: KeyShape<RenameCollision> = { from: true, to: true };
const skippedShape: KeyShape<RenameSkippedRow> = { assetId: true, relativePath: true, kind: true, reason: true, message: true };
const previewShape: KeyShape<RenamePreview> = {
  previewId: true, libraryId: true, scanId: true, mapping: true, scan: true, targets: true, fileCount: true, folderCount: true, sidecarCount: true,
  destinationExists: true, collisions: true, duplicatesCollapsed: true, skipped: true, uninspectable: true, savedSearchUpdateCount: true, settingsRetry: true,
};
const savedSearchShape: KeyShape<SavedSearch> = { id: true, libraryId: true, name: true, filters: true };
const errorShape: KeyShape<AppError> = { message: true, path: true, details: true };
const applyShape: KeyShape<RenameApplyResult> = {
  previewId: true, libraryId: true, mapping: true, committed: true, failed: true, unattempted: true, failingSidecar: true, skipped: true,
  uninspectable: true, savedSearches: true, error: true, outcome: true, queryMigrated: true,
};
const discardReasons: Record<RenameDiscardReason, true> = { mutation: true, "library-changed": true, "sidecar-changed": true };
const applyOutcomes: Record<RenameOutcome, true> = { complete: true, partial: true, "settings-failed": true };

function checkFilters(value: unknown, label: string): void {
  const filters = expectExactKeys<SearchFilters>(value, filtersShape, label);
  expect(["all", "untagged", "attention"]).toContain(filters.view);
  expect(["all", "any"]).toContain(filters.matchMode);
  expect(["all", "file", "folder"]).toContain(filters.kind);
}
function checkMapping(value: unknown, label: string): void {
  const mapping = expectExactKeys<RenameMapping>(value, mappingShape, label);
  expect(["exact", "prefix"]).toContain(mapping.mode);
}
function checkAssets(values: unknown, label: string): void {
  expect(Array.isArray(values), `${label} is an array`).toBe(true);
  (values as unknown[]).forEach((asset, index) => {
    const row = expectExactKeys<Asset>(asset, assetShape, `${label}[${index}]`);
    expect(["file", "folder"]).toContain(row.kind);
    expect(["ready", "untagged", "missing", "warning"]).toContain(row.status);
    expect(["none", "valid", "blocked"]).toContain(row.metadataState);
  });
}
function checkIssues(values: unknown, label: string): void {
  (values as unknown[]).forEach((issue, index) => expectExactKeys<ScanIssue>(issue, issueShape, `${label}[${index}]`));
}
function checkTargets(values: unknown, label: string): void {
  (values as unknown[]).forEach((target, index) => {
    const row = expectExactKeys<RenameTargetSummary>(target, targetShape, `${label}[${index}]`);
    expect(["file", "folder"]).toContain(row.kind);
    expect(Number.isInteger(row.duplicatesCollapsed)).toBe(true);
  });
}
function checkSkipped(values: unknown, label: string): void {
  (values as unknown[]).forEach((skipped, index) => {
    const row = expectExactKeys<RenameSkippedRow>(skipped, skippedShape, `${label}[${index}]`);
    expect(["file", "folder"]).toContain(row.kind);
    expect(["missing", "blocked"]).toContain(row.reason);
  });
}
function checkRequest(value: unknown): void {
  const request = expectExactKeys<RenamePreviewRequest>(value, requestShape, "request");
  expect(["exact", "prefix"]).toContain(request.mode);
  checkMapping(request.normalizedMapping, "request.normalizedMapping");
  request.savedSearchReplacements.forEach((replacement, index) => {
    expectExactKeys<RenameSavedSearchReplacement>(replacement, replacementShape, `request.savedSearchReplacements[${index}]`);
    checkFilters(replacement.expectedFilters, `request.savedSearchReplacements[${index}].expectedFilters`);
    checkFilters(replacement.filters, `request.savedSearchReplacements[${index}].filters`);
  });
}
function checkPreview(value: unknown, label: string): void {
  const preview = expectExactKeys<RenamePreview>(value, previewShape, label);
  checkMapping(preview.mapping, `${label}.mapping`);
  expectExactKeys<ScanResult>(preview.scan, scanShape, `${label}.scan`);
  checkAssets(preview.scan.assets, `${label}.scan.assets`);
  checkIssues(preview.scan.issues, `${label}.scan.issues`);
  checkTargets(preview.targets, `${label}.targets`);
  preview.collisions.forEach((collision, index) => expectExactKeys<RenameCollision>(collision, collisionShape, `${label}.collisions[${index}]`));
  checkSkipped(preview.skipped, `${label}.skipped`);
  checkIssues(preview.uninspectable, `${label}.uninspectable`);
  expect(typeof preview.settingsRetry).toBe("boolean");
  expect(preview.duplicatesCollapsed).toBe(preview.targets.reduce((total, target) => total + target.duplicatesCollapsed, 0));
}
function checkApply(value: unknown, label: string): void {
  const result = expectExactKeys<RenameApplyResult>(value, applyShape, label);
  checkMapping(result.mapping, `${label}.mapping`);
  checkAssets(result.committed, `${label}.committed`);
  checkTargets(result.failed, `${label}.failed`);
  checkTargets(result.unattempted, `${label}.unattempted`);
  checkSkipped(result.skipped, `${label}.skipped`);
  checkIssues(result.uninspectable, `${label}.uninspectable`);
  result.savedSearches.forEach((search, index) => {
    expectExactKeys<SavedSearch>(search, savedSearchShape, `${label}.savedSearches[${index}]`);
    checkFilters(search.filters, `${label}.savedSearches[${index}].filters`);
  });
  if (result.error !== null) expectExactKeys<AppError>(result.error, errorShape, `${label}.error`);
  expect(Object.keys(applyOutcomes)).toContain(result.outcome);
  expect(typeof result.queryMigrated).toBe("boolean");
}

interface DtoFixture {
  request: RenamePreviewRequest;
  preview: RenamePreview;
  retryPreview: RenamePreview;
  applyComplete: RenameApplyResult;
  applyPartial: RenameApplyResult;
  applySettingsFailed: RenameApplyResult;
  previewOutcomeReady: RenamePreviewOutcome;
  previewOutcomeCancelled: RenamePreviewOutcome;
  previewOutcomeDiscarded: RenamePreviewOutcome;
}
const fixture = JSON.parse(readFileSync(new URL("../fixtures/tag-rename-dto.json", import.meta.url), "utf8")) as DtoFixture;

describe("tag-rename golden DTO fixture", () => {
  it("keeps the preview request to exactly the keys native accepts, with no saved-search name", () => {
    checkRequest(fixture.request);
    const named = { searchId: "s", name: "Printed", expectedFilters: fixture.request.savedSearchReplacements[0]?.expectedFilters, filters: fixture.request.savedSearchReplacements[0]?.filters };
    expect(() => expectExactKeys<RenameSavedSearchReplacement>(named, replacementShape, "named replacement")).toThrow();
    // @ts-expect-error the native replacement has no name field; excess properties are rejected at compile time
    const compileTimeOnly: RenameSavedSearchReplacement = { searchId: "s", name: "Printed", expectedFilters: fixture.request.normalizedMapping as never, filters: fixture.request.normalizedMapping as never };
    expect(compileTimeOnly).toBeDefined();
  });
  it("rejects fixtures that drift from the type shape", () => {
    expect(() => expectExactKeys<RenameCollision>({ from: "a" }, collisionShape, "missing")).toThrow();
    expect(() => expectExactKeys<RenameCollision>({ from: "a", to: "b", extra: 1 }, collisionShape, "extra")).toThrow();
  });
  it("matches the preview DTOs, including the zero-target settings retry", () => {
    checkPreview(fixture.preview, "preview");
    checkPreview(fixture.retryPreview, "retryPreview");
    expect(fixture.preview.targets.map((target) => target.duplicatesCollapsed)).toEqual([0, 1, 0]);
    expect(fixture.preview.settingsRetry).toBe(false);
    expect(fixture.retryPreview).toMatchObject({ targets: [], settingsRetry: true, fileCount: 0, folderCount: 0, sidecarCount: 0 });
  });
  it("matches each tagged preview outcome", () => {
    const { previewOutcomeReady: ready, previewOutcomeCancelled: cancelled, previewOutcomeDiscarded: discarded } = fixture;
    expectExactKeys<Extract<RenamePreviewOutcome, { status: "ready" }>>(ready, { status: true, preview: true }, "ready");
    expectExactKeys<Extract<RenamePreviewOutcome, { status: "cancelled" }>>(cancelled, { status: true }, "cancelled");
    expectExactKeys<Extract<RenamePreviewOutcome, { status: "discarded" }>>(discarded, { status: true, reason: true }, "discarded");
    if (ready.status !== "ready") throw new Error("ready fixture has the wrong status");
    checkPreview(ready.preview, "previewOutcomeReady.preview");
    expect(ready.preview).toEqual(fixture.preview);
    expect(cancelled.status).toBe("cancelled");
    if (discarded.status !== "discarded") throw new Error("discarded fixture has the wrong status");
    expect(Object.keys(discardReasons)).toContain(discarded.reason);
  });
  it("narrows every preview status exhaustively", () => {
    const describeOutcome = (outcome: RenamePreviewOutcome): string => {
      switch (outcome.status) {
        case "ready": return outcome.preview.previewId;
        case "cancelled": return "cancelled";
        case "discarded": return outcome.reason;
        default: { const unreachable: never = outcome; return unreachable; }
      }
    };
    expect([fixture.previewOutcomeReady, fixture.previewOutcomeCancelled, fixture.previewOutcomeDiscarded].map(describeOutcome)).toEqual([fixture.preview.previewId, "cancelled", "mutation"]);
  });
  it("matches the complete, partial and settings-failed apply results", () => {
    checkApply(fixture.applyComplete, "applyComplete");
    checkApply(fixture.applyPartial, "applyPartial");
    checkApply(fixture.applySettingsFailed, "applySettingsFailed");
    expect([fixture.applyComplete.outcome, fixture.applyPartial.outcome, fixture.applySettingsFailed.outcome]).toEqual(["complete", "partial", "settings-failed"]);
    expect(fixture.applyPartial.failed.length).toBe(1);
    expect(fixture.applyPartial.unattempted.length).toBe(1);
    expect(fixture.applyPartial.failingSidecar).toBe("Models/.asset-tags.json");
    expect(fixture.applyComplete.error).toBeNull();
    expect(fixture.applySettingsFailed.queryMigrated).toBe(false);
  });
});

// Golden consent result fixture: shared with the Rust command handler test. A new key or status here
// must fail until the TypeScript result type and this check are updated together.
const usageSummaryShape: KeyShape<UsageSummary> = { available: true, consent: true, saved: true };
const consentResultShape: KeyShape<UsageConsentResult> = { status: true, usage: false, reason: false };
const usageConsents: Record<UsageSummary["consent"], true> = { undecided: true, granted: true, declined: true };
const consentStatuses: Record<UsageConsentResult["status"], true> = { saved: true, busy: true, failed: true, stoppedNotSaved: true };
const consentReasons: Record<NonNullable<UsageConsentResult["reason"]>, true> = { busy: true, failed: true };

function checkConsentResult(value: unknown, label: string): UsageConsentResult {
  const result = expectExactKeys<UsageConsentResult>(value, consentResultShape, label);
  expect(Object.keys(consentStatuses), `${label}: status`).toContain(result.status);
  const hasUsage = result.status === "saved" || result.status === "stoppedNotSaved";
  expect("usage" in result, `${label}: usage only on saved and stoppedNotSaved`).toBe(hasUsage);
  if (hasUsage) {
    const usage = expectExactKeys<UsageSummary>(result.usage, usageSummaryShape, `${label}.usage`);
    expect(typeof usage.available, `${label}.usage.available`).toBe("boolean");
    expect(Object.keys(usageConsents), `${label}.usage.consent`).toContain(usage.consent);
    expect(typeof usage.saved, `${label}.usage.saved`).toBe("boolean");
    expect(usage.saved, `${label}.usage.saved matches status`).toBe(result.status === "saved");
  }
  expect("reason" in result, `${label}: reason only on stoppedNotSaved`).toBe(result.status === "stoppedNotSaved");
  if (result.reason !== undefined) expect(Object.keys(consentReasons), `${label}: reason`).toContain(result.reason);
  return result;
}

describe("usage consent result fixture", () => {
  const consentFixture = JSON.parse(readFileSync(new URL("../fixtures/usage-consent-result.json", import.meta.url), "utf8")) as Record<string, unknown>;
  it("holds exactly the four results, each matching the TypeScript result type", () => {
    expect(Object.keys(consentFixture)).toEqual(["saved", "busy", "failed", "stoppedNotSaved"]);
    const results = Object.fromEntries(Object.entries(consentFixture).map(([name, value]) => [name, checkConsentResult(value, name)]));
    expect(Object.values(results).map((result) => result.status)).toEqual(["saved", "busy", "failed", "stoppedNotSaved"]);
    expect(results.stoppedNotSaved?.reason).toBe("busy");
  });
  it("rejects an unknown key, an unknown status and misplaced usage or reason", () => {
    expect(() => checkConsentResult({ status: "busy", extra: 1 }, "extra key")).toThrow();
    expect(() => checkConsentResult({ status: "pending" }, "unknown status")).toThrow();
    expect(() => checkConsentResult({ status: "busy", usage: { available: true, consent: "declined", saved: true } }, "usage on busy")).toThrow();
    expect(() => checkConsentResult({ status: "saved" }, "saved without usage")).toThrow();
    expect(() => checkConsentResult({ status: "saved", usage: { available: true, consent: "declined", saved: true }, reason: "busy" }, "reason on saved")).toThrow();
    expect(() => checkConsentResult({ status: "stoppedNotSaved", usage: { available: true, consent: "declined", saved: false } }, "stopped without reason")).toThrow();
    expect(() => checkConsentResult({ status: "stoppedNotSaved", usage: { available: true, consent: "declined", saved: false }, reason: "denied" }, "bad reason")).toThrow();
    expect(() => checkConsentResult({ status: "saved", usage: { available: true, consent: "declined", saved: true, extra: 1 } }, "usage extra key")).toThrow();
  });
});

// Golden refresh and watch JSON, as serialized by the Rust commands.
const refreshShape: KeyShape<RefreshOutcome> = { status: true, committed: true, result: true, reconcileInMs: false };
const watchArmShape: KeyShape<WatchArm> = { token: true, healthy: true, reason: true };
const changedSignalShape: KeyShape<Extract<WatchSignal, { kind: "changed" }>> = { token: true, kind: true };
const degradedSignalShape: KeyShape<Extract<WatchSignal, { kind: "degraded" }>> = { token: true, kind: true, reason: true };
const degradeReasons: Record<WatchDegradeReason, true> = {
  "watch-unavailable": true, "watch-error": true, "volume-non-local": true, "volume-no-alerts": true, "watcher-disabled": true,
};
const refreshStatuses: Record<RefreshOutcome["status"], true> = { unchanged: true, changed: true, stale: true, cancelled: true };

describe("refresh and watch golden DTOs", () => {
  it("matches the refresh outcome keys, statuses and nested scan result", () => {
    const changed = expectExactKeys<RefreshOutcome>(JSON.parse(
      '{"status":"changed","committed":true,"result":{"libraryId":"lib","scanId":"scan","assets":[],"issues":[],"scannedAt":"2026-11-28T00:00:00.000Z","catalogToken":"token"}}',
    ), refreshShape, "changed");
    expect(Object.keys(refreshStatuses)).toContain(changed.status);
    expect(changed.committed).toBe(true);
    expectExactKeys<ScanResult>(changed.result, scanShape, "changed.result");
    for (const status of Object.keys(refreshStatuses)) {
      const bare = expectExactKeys<RefreshOutcome>(JSON.parse(`{"status":"${status}","committed":false,"result":null}`), refreshShape, status);
      expect(bare.result).toBeNull();
    }
    expect(() => expectExactKeys<RefreshOutcome>({ status: "changed", committed: true }, refreshShape, "missing result")).toThrow();
    expect(() => expectExactKeys<RefreshOutcome>({ status: "changed", committed: true, result: null, extra: 1 }, refreshShape, "extra")).toThrow();
  });
  it("matches the watch arm keys for healthy and degraded arms", () => {
    const healthy = expectExactKeys<WatchArm>(JSON.parse('{"token":3,"healthy":true,"reason":null}'), watchArmShape, "healthy");
    expect(healthy).toEqual({ token: 3, healthy: true, reason: null });
    const degraded = expectExactKeys<WatchArm>(JSON.parse('{"token":4,"healthy":false,"reason":"watcher-disabled"}'), watchArmShape, "degraded");
    expect(Object.keys(degradeReasons)).toContain(degraded.reason);
    expect(() => expectExactKeys<WatchArm>({ token: 3, healthy: true }, watchArmShape, "missing reason")).toThrow();
  });
  it("parses both watch signal variants with their exact keys", () => {
    const changed = expectExactKeys<Extract<WatchSignal, { kind: "changed" }>>(JSON.parse('{"token":7,"kind":"changed"}'), changedSignalShape, "changed");
    const degraded = expectExactKeys<Extract<WatchSignal, { kind: "degraded" }>>(JSON.parse('{"token":8,"kind":"degraded","reason":"watch-unavailable"}'), degradedSignalShape, "degraded");
    expect([changed.kind, degraded.kind]).toEqual(["changed", "degraded"]);
    expect(Object.keys(degradeReasons)).toContain(degraded.reason);
    expect(() => expectExactKeys<Extract<WatchSignal, { kind: "changed" }>>({ token: 7, kind: "changed", reason: "watch-error" }, changedSignalShape, "reason on changed")).toThrow();
    expect(() => expectExactKeys<Extract<WatchSignal, { kind: "degraded" }>>({ token: 8, kind: "degraded" }, degradedSignalShape, "degraded without reason")).toThrow();
    const describeSignal = (signal: WatchSignal): string => {
      switch (signal.kind) {
        case "changed": return "changed";
        case "degraded": return signal.reason;
        default: { const unreachable: never = signal; return unreachable; }
      }
    };
    expect([changed, degraded].map(describeSignal)).toEqual(["changed", "watch-unavailable"]);
  });
});
