// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { RemoveLibraryDialog } from "./RemoveLibraryDialog";
import type { LibrarySummary } from "../types";

afterEach(cleanup);

const library: LibrarySummary = { id: "root1", name: "Workshop", rootPath: "/selected/workshop", assetCount: 2, lastScanAt: null };

describe("reconcile: Remove library dialog text", () => {
  it.each([0, 2])("reconcile: says saved copies of removed tags are deleted too, with %i saved searches", (savedSearchCount) => {
    render(<RemoveLibraryDialog library={library} savedSearchCount={savedSearchCount} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByText(/Saved copies of recently removed tags are deleted too\./)).toBeTruthy();
    expect(screen.getByText(/Files and folders will not be changed\./)).toBeTruthy();
  });
});
