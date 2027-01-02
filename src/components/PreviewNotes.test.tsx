// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Asset } from "../types";
import { PreviewDialog } from "./PreviewDialog";

afterEach(cleanup);

const file = (notes: string | null) => ({ id: "path:a.stl", name: "a.stl", relativePath: "a.stl", kind: "file", extension: "stl", status: "ok", metadataState: "valid", tags: [], notes, sizeBytes: 5, modifiedAt: "2027-01-02T00:00:00Z" }) as unknown as Asset;
const dialog = (notes: string | null, onClose = vi.fn()) => <PreviewDialog asset={file(notes)} libraryId="one" disabled={false} load={vi.fn()} loadModel={() => new Promise<never>(() => {})} loadPdf={vi.fn()} loadDocument={vi.fn()} loadVideo={vi.fn()} onClose={onClose} />;

it("shows the notes above the preview, and nothing when there are none", () => {
  const { rerender } = render(dialog("  Scale to 95%.\nPrinted twice. "));
  expect(screen.getByRole("group", { name: "Notes" }).textContent).toBe("Scale to 95%.\nPrinted twice.");
  rerender(dialog(" \n"));
  expect(screen.queryByRole("group", { name: "Notes" })).toBeNull();
});

it("asks before a link opens, and Escape closes only the question", () => {
  const onClose = vi.fn();
  render(dialog("From https://example.com/dragon", onClose));
  fireEvent.click(screen.getByRole("link", { name: "https://example.com/dragon" }));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement?.getAttribute("role")).toBe("link");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
});
