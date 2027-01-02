// @vitest-environment jsdom
import { StrictMode } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackupImportDialog } from "./BackupImportDialog";
import type { BackupImportDialogProps, BackupImportOutcome } from "./BackupImportDialog";
import type { AppError, Asset, BackupImportPreview, BackupImportResult, BackupImportSkipReason } from "../types";
import { NO_LOOKS, NO_LOOKS_DONE, planLooks, type LooksDone } from "../backupLooks";
import type { BackupImportPreviewResult } from "../useLibrary";

afterEach(cleanup);

const golden = (JSON.parse(readFileSync(resolve("fixtures/backup-import-preview.json"), "utf8")) as { preview: BackupImportPreview }).preview;
const done: BackupImportResult = {
  libraryId: "library", written: [{ path: "sub/c.stl", kind: "file" }], failed: [], unattempted: [], failingSidecar: null, error: null, undoId: "undo-1", settings: { searches: 0, categories: 0, left: false }, libraryState: null,
};
const noLooks = { tagColors: {}, favoriteFolders: [], singleGroups: [] };
const noSettings = { newSearches: [], differing: [], newCategories: [], upToDate: 0, skipped: [] };
const diskFull: AppError = { message: "Could not write metadata", path: "/models/sub/.asset-tags.json", details: "No space left on device" };

function deferred<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((done) => { settle = done; });
  return { promise, settle };
}

/** Clicks and keys, with the promises they start settled before returning. */
const user = {
  click: (target: HTMLElement) => act(async () => { fireEvent.click(target); }),
  press: (key: string, shiftKey = false) => act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key, shiftKey }); }),
};

function setup(overrides: Partial<BackupImportDialogProps> = {}, preview: Partial<BackupImportPreview> = {}) {
  const props: BackupImportDialogProps = {
    restore: null, progress: 0, error: null, exportedTo: null,
    onPreview: vi.fn(async (): Promise<BackupImportPreviewResult> => ({ status: "ready", preview: { ...golden, looks: noLooks, ...preview } })),
    onCancelPreview: vi.fn(async () => {}),
    looksOf: (backup) => planLooks(backup, { favorite: "red" }, ["Old"], ["size:"], (folder) => folder === "sub"),
    onApply: vi.fn(async (): Promise<BackupImportOutcome> => ({ status: "applied", result: done, looks: NO_LOOKS_DONE })),
    onExport: vi.fn(async () => true),
    onClose: vi.fn(),
    ...overrides,
  };
  const view = render(<StrictMode><BackupImportDialog {...props} /></StrictMode>);
  const show = (next: Partial<BackupImportDialogProps>) => view.rerender(<StrictMode><BackupImportDialog {...props} {...next} /></StrictMode>);
  return { props, show };
}
const dialog = () => screen.getByRole("dialog", { name: "Import JSON backup" });
const reviewed = () => screen.findByRole("heading", { name: "What this import changes" });
const count = (label: string) => within(screen.getByText(label).closest("div")!).getByRole("definition").textContent;

describe("backup import dialog", () => {
  it("asks for the file once when it opens and shows the scan's progress", async () => {
    const { props, show } = setup({ onPreview: vi.fn(() => new Promise<BackupImportPreviewResult>(() => {})) });
    expect(props.onPreview).toHaveBeenCalledTimes(1);
    expect(dialog().textContent).toContain("Choose a backup file");
    show({ progress: 384 });
    expect(dialog().textContent).toContain("384 items visited");
    expect(dialog().contains(document.activeElement)).toBe(true);
  });

  it.each(["closed", "cancelled", "stale"] as const)("closes when the preview is %s", async (status) => {
    const { props } = setup({ onPreview: vi.fn(async (): Promise<BackupImportPreviewResult> => ({ status })) });
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
  });

  it("stops the preview with Escape or Cancel, asking once", async () => {
    const { props } = setup({ onPreview: vi.fn(() => new Promise<BackupImportPreviewResult>(() => {})) });
    await user.press("Escape");
    await user.press("Escape");
    expect(props.onCancelPreview).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the backup's library, folder and date, and focuses the review", async () => {
    setup();
    const heading = await reviewed();
    expect(document.activeElement).toBe(heading);
    expect(dialog().textContent).toContain("Models");
    expect(dialog().textContent).toContain("/models");
    expect(dialog().textContent).toContain("2026");
    expect(dialog().textContent).not.toContain("another library");
  });

  it("warns about a backup of another library, and shows an unreadable date as it is", async () => {
    setup({}, { otherLibrary: true, exportedAt: "last week" });
    await reviewed();
    expect(screen.getByText(/This backup is of another library/)).toBeTruthy();
    expect(dialog().textContent).toContain("last week");
  });

  it("names the library's folders that could not be read, and says nothing when all were", async () => {
    setup({}, { unreadFolders: [".", "models/locked"] });
    await reviewed();
    const list = screen.getByRole("region", { name: "Folders not read completely", hidden: true });
    expect(list.textContent).toContain("Library folder");
    expect(list.textContent).toContain("models/locked");
    cleanup();
    setup();
    await reviewed();
    expect(dialog().textContent).not.toContain("couldn't be read completely");
  });

  it("starts with Keep and add, and switches the mode without another preview", async () => {
    const { props } = setup();
    await reviewed();
    expect((screen.getByRole("radio", { name: /Keep and add/ }) as HTMLInputElement).checked).toBe(true);
    expect([count("New"), count("Changed"), count("Up to date"), count("Skipped")]).toEqual(["1", "0", "5", "1"]);
    await user.click(screen.getByRole("radio", { name: /Replace/ }));
    expect([count("New"), count("Changed"), count("Up to date"), count("Skipped")]).toEqual(["1", "1", "4", "1"]);
    expect(props.onPreview).toHaveBeenCalledTimes(1);
  });

  it("lists changed items with tags and notes before and after", async () => {
    setup();
    await reviewed();
    await user.click(screen.getByRole("radio", { name: /Replace/ }));
    const list = screen.getByRole("region", { name: "Changed items", hidden: true });
    expect(list.textContent).toContain("a.stl");
    expect(list.textContent).toContain("Before: tags mine, red; notes “note a”");
    expect(list.textContent).toContain("After: tags red; notes “note a”");
  });

  it("says so when only other fields of an entry change", async () => {
    const same = { tags: ["red"], notes: null };
    setup({}, { keep: { previewId: "keep-id", changed: [{ path: "a.stl", kind: "file", before: same, after: same }], upToDate: 0, sidecarCount: 1 } });
    await reviewed();
    const list = screen.getByRole("region", { name: "Changed items", hidden: true });
    expect(list.textContent).toContain("Tags and notes stay the same; other fields of its entry change.");
  });

  it.each<[BackupImportSkipReason, RegExp]>([
    ["notFound", /Not in this library/],
    ["missing", /file or folder is missing/],
    ["duplicateInLibrary", /More than one item in this library has the same ID/],
    ["duplicateInBackup", /same ID more than once in the backup/],
    ["kindChanged", /file where the backup has a folder, or the other way round/],
    ["folderNotRead", /a folder on its path couldn't be read completely/],
    ["blocked", /metadata in this library can't be read or edited/],
    ["sameTarget", /Another entry of the backup goes to the same item/],
    ["unreadableInBackup", /Whole metadata files that can't be read in the backup/],
  ])("names the reason for entries skipped as %s", async (reason, text) => {
    setup({}, { skipped: [{ path: "x/y.stl", reason, details: "because" }, { path: "z.stl", reason, details: null }] });
    await reviewed();
    const summary = screen.getByText(text);
    expect(summary.textContent).toContain("2");
    const list = within(summary.closest("details")!).getByRole("region", { hidden: true });
    expect(list.textContent).toContain("x/y.stl");
    expect(list.textContent).toContain("because");
    expect(list.textContent).toContain("z.stl");
  });

  it("can't import when the mode would change nothing, but the other mode still can", async () => {
    setup({}, { newItems: [], settings: noSettings });
    await reviewed();
    const button = screen.getByRole("button", { name: "Import" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(dialog().textContent).toContain("Nothing to import");
    await user.click(screen.getByRole("radio", { name: /Replace/ }));
    expect(button.disabled).toBe(false);
    expect(dialog().textContent).not.toContain("Nothing to import");
  });

  it("exports the current metadata, says where, and stays on the same preview", async () => {
    const { props, show } = setup();
    await reviewed();
    await user.click(screen.getByRole("button", { name: "Export current metadata first" }));
    expect(props.onExport).toHaveBeenCalledTimes(1);
    show({ exportedTo: "/Backups/before.json" });
    expect((await screen.findByText(/Current metadata exported/)).textContent).toContain("/Backups/before.json");
    expect(props.onPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Import" })).toBeTruthy();
  });

  it("does not claim an export of before the dialog opened, or one that failed", async () => {
    const { show } = setup({ exportedTo: "/Backups/old.json", onExport: vi.fn(async () => false) });
    await reviewed();
    expect(dialog().textContent).not.toContain("Current metadata exported");
    await user.click(screen.getByRole("button", { name: "Export current metadata first" }));
    show({ exportedTo: null, error: diskFull });
    expect(dialog().textContent).not.toContain("Current metadata exported");
    expect(screen.getByRole("alert").textContent).toContain("Could not write metadata");
  });

  it("ignores Escape while an export runs", async () => {
    const pending = deferred<boolean>();
    const { props } = setup({ onExport: vi.fn(() => pending.promise) });
    await reviewed();
    await user.click(screen.getByRole("button", { name: "Export current metadata first" }));
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    pending.settle(true);
    await waitFor(() => expect((screen.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(false));
    expect(dialog().contains(document.activeElement)).toBe(true);
  });

  it("confirms Replace with the exact warning and applies the Replace preview", async () => {
    const changed = Array.from({ length: 12 }, (_, index) => ({ ...golden.replace.changed[0]!, path: `${index}.stl` }));
    const { props } = setup({}, { newItems: [], replace: { ...golden.replace, changed }, settings: noSettings });
    await reviewed();
    await user.click(screen.getByRole("radio", { name: /Replace/ }));
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(props.onApply).not.toHaveBeenCalled();
    expect(screen.getByText("This replaces the tags and notes of 12 items with those in the backup. Undo below the list takes this back until your next action or until the app closes. To be able to go back later, export the current metadata first. What this import adds would stay if you go back with such an export.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Replace and import" }));
    expect(vi.mocked(props.onApply).mock.calls).toEqual([["replace-id", NO_LOOKS]]);
  });

  it("confirms Keep and add without a replace warning, and goes back without writing", async () => {
    const { props } = setup();
    await reviewed();
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(dialog().textContent).not.toContain("This replaces");
    expect(dialog().textContent).toContain("No tag or note is removed");
    expect(dialog().textContent).not.toContain("tags or notes added");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await reviewed();
    await user.click(screen.getByRole("button", { name: "Import" }));
    await user.click(screen.getByRole("button", { name: "Confirm import" }));
    expect(vi.mocked(props.onApply).mock.calls).toEqual([["keep-id", NO_LOOKS]]);
  });

  it("can't be closed while it writes, then shows the result until closed", async () => {
    const pending = deferred<BackupImportOutcome>();
    const { props } = setup({ onApply: vi.fn(() => pending.promise) });
    await reviewed();
    await user.click(screen.getByRole("button", { name: "Import" }));
    await user.click(screen.getByRole("button", { name: "Confirm import" }));
    fireEvent.keyDown(dialog(), { key: "Escape" });
    fireEvent.mouseDown(dialog().parentElement!);
    expect((screen.getByRole("button", { name: "Close import dialog" }) as HTMLButtonElement).disabled).toBe(true);
    expect(props.onClose).not.toHaveBeenCalled();
    pending.settle({ status: "applied", result: done, looks: NO_LOOKS_DONE });
    const heading = await screen.findByRole("heading", { name: "Import complete" });
    expect(document.activeElement).toBe(heading);
    expect(dialog().textContent).toContain("1 item imported");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("names the sidecar and what is left after a failed write, and offers the file again", async () => {
    const result: BackupImportResult = {
      ...done, failed: [{ path: "sub/d.stl", kind: "file" }], unattempted: [{ path: "z.stl", kind: "file" }], failingSidecar: "sub/.asset-tags.json", error: diskFull,
    };
    const { props } = setup({ onApply: vi.fn(async (): Promise<BackupImportOutcome> => ({ status: "applied", result, looks: NO_LOOKS_DONE })) });
    await reviewed();
    await user.click(screen.getByRole("button", { name: "Import" }));
    await user.click(screen.getByRole("button", { name: "Confirm import" }));
    await screen.findByRole("heading", { name: "Import not finished" });
    const alert = screen.getByRole("alert").textContent;
    expect(alert).toContain("sub/.asset-tags.json");
    expect(alert).toContain("Could not write metadata");
    expect(alert).toContain("Importing from the same file again continues");
    expect(dialog().textContent).toContain("1 item imported");
    const list = screen.getByRole("region", { name: "Items not imported", hidden: true });
    expect(list.textContent).toContain("sub/d.stl");
    expect(list.textContent).toContain("z.stl");
    await user.click(screen.getByRole("button", { name: "Choose the file again" }));
    expect(props.onPreview).toHaveBeenCalledTimes(2);
    await reviewed();
  });

  it("shows why native refused and starts over with the file", async () => {
    const refused: AppError = { message: "The library changed since the preview. Preview the backup again.", path: null, details: "a.stl" };
    const { props, show } = setup({ onApply: vi.fn(async (): Promise<BackupImportOutcome> => ({ status: "failed" })) });
    await reviewed();
    await user.click(screen.getByRole("button", { name: "Import" }));
    await user.click(screen.getByRole("button", { name: "Confirm import" }));
    show({ error: refused });
    expect((await screen.findByRole("alert")).textContent).toContain("The library changed since the preview. Preview the backup again.");
    expect(screen.queryByRole("button", { name: "Confirm import" })).toBeNull();
    show({ error: null });
    await user.click(screen.getByRole("button", { name: "Choose the file again" }));
    expect(props.onPreview).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["discarded", /The library changed while the backup was compared/],
    ["unavailable", /Another library operation is running/],
  ] as const)("explains a preview that is %s and offers the file again", async (status, text) => {
    setup({ onPreview: vi.fn(async (): Promise<BackupImportPreviewResult> => ({ status })) });
    expect((await screen.findByRole("alert")).textContent).toMatch(text);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose the file again" }));
  });

  it("keeps Tab inside the dialog", async () => {
    setup();
    await reviewed();
    screen.getByRole("button", { name: "Import" }).focus();
    await user.press("Tab");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close import dialog" }));
    await user.press("Tab", true);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Import" }));
  });

  it("closes with Escape from the review", async () => {
    const { props } = setup();
    await reviewed();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  describe("tag colors and favorite folders", () => {
    const looks = { tagColors: { "status:": "blue", favorite: "green", later: "ultraviolet" }, favoriteFolders: ["sub", "Old", "Gone"], singleGroups: ["status:", "size:"] };
    const only = { looks, settings: noSettings, newItems: [], skipped: [], replace: { ...golden.replace, changed: [], sidecarCount: 0 }, keep: { ...golden.keep, sidecarCount: 0 } };
    const importButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Import" });

    it("lists them and can import only these", async () => {
      const { props } = setup({}, only);
      await reviewed();
      const text = dialog().textContent;
      for (const part of ["Tags that get a color (1)", "status (whole group)", "Tags that keep their color, although the backup has another one (1)", "red; backup: green", "Folders that become favorites (1)", "Favorites left out, not in this library (1)", "Gone", "1 tag left out: this version doesn't know the color.", "Groups that allow only one tag per item (1)", "2 already the same.", "Changes only this app's settings."]) expect(text).toContain(part);
      await user.click(importButton());
      expect(dialog().textContent).toContain("Gives 1 tag a color, adds 1 favorite folder and allows only one tag per item in 1 group.");
      await user.click(screen.getByRole("button", { name: "Confirm import" }));
      expect(props.onApply).toHaveBeenCalledExactlyOnceWith("keep-id", { colors: [{ tag: "status:", before: null, after: "blue" }], folders: ["sub"], groups: ["status:"] });
    });

    it("changes a color only with Replace", async () => {
      const { props } = setup({}, { ...only, looks: { tagColors: { favorite: "green" }, favoriteFolders: [], singleGroups: [] } });
      await reviewed();
      expect(dialog().textContent).toContain("Nothing to import in this mode. Replace would change some tag colors.");
      await user.click(screen.getByRole("radio", { name: /Replace/ }));
      expect(dialog().textContent).toContain("red becomes green");
      await user.click(importButton());
      expect(dialog().textContent).toContain("This replaces the color of 1 tag with those in the backup.");
      await user.click(screen.getByRole("button", { name: "Replace and import" }));
      expect(props.onApply).toHaveBeenCalledExactlyOnceWith("replace-id", { colors: [{ tag: "favorite", before: "red", after: "green" }], folders: [], groups: [] });
    });

    it.each<[LooksDone, string, string]>([
      [{ colors: 2, folders: 1, groups: 1, left: false, error: null }, "Import complete", "2 tag colors, 1 favorite folder, 1 group with one tag per item imported."],
      [{ colors: 0, folders: 0, groups: 0, left: true, error: null }, "Import complete", "Settings of tags and folders not imported."],
      [{ colors: 2, folders: 0, groups: 0, left: true, error: "The disk is full" }, "Import not finished", "2 tag colors imported. Not all settings of tags and folders imported.The disk is full."],
    ])("tells the result %#", async (done_, heading, text) => {
      setup({ onApply: vi.fn(async (): Promise<BackupImportOutcome> => ({ status: "applied", result: { ...done, written: [] }, looks: done_ })) }, only);
      await reviewed();
      await user.click(importButton());
      await user.click(screen.getByRole("button", { name: "Confirm import" }));
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
      expect(dialog().textContent).toContain(text);
      expect(screen.queryByRole("button", { name: "Choose the file again" }) !== null).toBe(done_.error !== null);
    });
  });

  describe("saved searches and pinned categories", () => {
    const none = { newItems: [], skipped: [], keep: { ...golden.keep, changed: [], sidecarCount: 0 }, replace: { ...golden.replace, changed: [], sidecarCount: 0 } };
    const region = (name: string) => screen.getByRole("region", { name, hidden: true }).textContent;
    const importButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Import" });

    it("lists what is added, what stays or changes, and what is skipped", async () => {
      setup();
      await reviewed();
      expect(region("Added saved searches")).toContain("To printtags status:todo");
      expect(region("Pinned categories")).toContain("status");
      expect(region("Skipped saved searches and categories")).toContain("BrokenNot a valid saved search");
      expect(region("Saved searches that stay, although the backup has other filters")).toContain("Now: tags red, blueBackup: tags red");
      await user.click(screen.getByRole("radio", { name: /Replace/ }));
      expect(region("Saved searches that change")).toContain("Before: tags red, blueAfter: tags red");
    });

    it("says nothing about them for a backup without any", async () => {
      setup({}, { settings: noSettings });
      await reviewed();
      expect(dialog().textContent).not.toContain("Saved searches and pinned categories");
    });

    it("can import only these, and says what that does", async () => {
      const { props } = setup({}, none);
      await reviewed();
      expect(dialog().textContent).toContain("Changes only this app's settings.");
      await user.click(importButton());
      expect(dialog().textContent).toContain("Adds 1 saved search and pins 1 category.");
      expect(dialog().textContent).not.toContain("replaces");
      await user.click(screen.getByRole("button", { name: "Confirm import" }));
      expect(props.onApply).toHaveBeenCalledExactlyOnceWith("keep-id", NO_LOOKS);
    });

    it("offers a differing search only with Replace", async () => {
      setup({}, { ...none, settings: { ...noSettings, differing: golden.settings.differing } });
      await reviewed();
      expect(dialog().textContent).toContain("Nothing to import in this mode. Replace would change some saved searches.");
      expect(importButton().disabled).toBe(true);
      await user.click(screen.getByRole("radio", { name: /Replace/ }));
      await user.click(importButton());
      expect(screen.getByRole("heading", { name: "Replace and import?" })).toBeTruthy();
      expect(dialog().textContent).toContain("This replaces the filters of 1 saved search with those in the backup.");
    });

    it.each([
      [{ searches: 2, categories: 1, left: false }, [], "2 saved searches, 1 pinned category imported."],
      [{ searches: 0, categories: 0, left: true }, done.written, "1 item imported. Saved searches and pinned categories not imported."],
    ] as const)("tells the result %#", async (settings, written, text) => {
      setup({ onApply: vi.fn(async (): Promise<BackupImportOutcome> => ({ status: "applied", result: { ...done, written: [...written], settings }, looks: NO_LOOKS_DONE })) });
      await reviewed();
      await user.click(importButton());
      await user.click(screen.getByRole("button", { name: "Confirm import" }));
      expect(dialog().textContent).toContain(text);
    });
  });

  describe("restoring chosen items", () => {
    const row = (name: string, kind: Asset["kind"] = "file") => ({ id: `path:${name}`, name, relativePath: name, kind }) as Asset;
    const restoreDialog = () => screen.getByRole("dialog", { name: "Restore from backup" });
    const ready = () => screen.findByRole("heading", { name: "What this restore changes" });

    it.each([
      [[row("a.stl")], "Only a.stl. Nothing else changes."],
      [[row("Animals", "folder")], "Only the folder Animals and everything in it. Nothing else changes."],
      [[row("a.stl"), row("b.stl")], "Only the 2 selected items. Nothing else changes."],
      [[row("a.stl"), row("Animals", "folder")], "Only the 2 selected items; folders include everything in them. Nothing else changes."],
    ])("says what it is limited to %#", async (restore, text) => {
      setup({ restore }, { settings: noSettings });
      await ready();
      expect(restoreDialog().textContent).toContain(text);
    });

    it("starts with Replace and uses its own words to the end", async () => {
      const { props } = setup({ restore: [row("a.stl")] }, { settings: noSettings, newItems: [] });
      await ready();
      expect((screen.getByRole("radio", { name: /Replace/ }) as HTMLInputElement).checked).toBe(true);
      await user.click(screen.getByRole("button", { name: "Restore" }));
      expect(screen.getByRole("heading", { name: "Replace and restore?" })).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Replace and restore" }));
      expect(props.onApply).toHaveBeenCalledExactlyOnceWith("replace-id", NO_LOOKS);
      expect(screen.getByRole("heading", { name: "Restore complete" })).toBeTruthy();
      expect(restoreDialog().textContent).toContain("1 item restored.");
      expect(restoreDialog().textContent).not.toMatch(/import/i);
    });

    it("names chosen items the backup doesn't have, and can't restore nothing", async () => {
      const nothing = { ...golden.replace, changed: [], sidecarCount: 0 };
      setup({ restore: [row("x.stl")] }, { settings: noSettings, newItems: [], skipped: [], replace: nothing, notInBackup: ["x.stl"] });
      await ready();
      expect(screen.getByRole("region", { name: "Not in the backup" }).textContent).toContain("x.stl");
      expect(restoreDialog().textContent).toContain("Nothing to restore.");
      expect((screen.getByRole("button", { name: "Restore" }) as HTMLButtonElement).disabled).toBe(true);
    });
  });
});
