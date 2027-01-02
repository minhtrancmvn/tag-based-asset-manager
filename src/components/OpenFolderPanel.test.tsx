// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Asset } from "../types";
import { OpenFolderPanel } from "./OpenFolderPanel";

afterEach(cleanup);

const row = (relativePath: string, kind: "file" | "folder", more: Partial<Asset> = {}) => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop(), relativePath, kind, extension: kind === "file" ? relativePath.split(".").pop() : null, status: "ok", metadataState: "none", tags: [], notes: null, ...more }) as unknown as Asset;
const root = row(".", "folder");
const dragon = row("Dragon", "folder", { tags: ["status:todo"], notes: "For Ann" });
const rows = [root, dragon, row("Dragon/a.stl", "file"), row("b.stl", "file"), row("Empty", "folder")];

it("sums up the open folder and filters in it", () => {
  const onOpen = vi.fn();
  const panel = (folder: Asset) => <OpenFolderPanel folder={folder} libraryName="Models" assets={rows} disabled={false} onOpen={onOpen} />;
  const { rerender } = render(panel(dragon));
  expect(screen.getByRole("heading", { name: "Dragon" })).toBeTruthy();
  expect(screen.getByText("status:todo")).toBeTruthy();
  expect(screen.getByText("For Ann")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "3D models1" }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(dragon, { kind: "model" });
  rerender(panel(root));
  expect(screen.getByRole("heading", { name: "Models" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "3D models2" })).toBeTruthy();
});

it("keeps the plain hint for a folder without anything in it", () => {
  render(<OpenFolderPanel folder={rows[4]} libraryName="Models" assets={rows} disabled={false} onOpen={vi.fn()} />);
  expect(screen.getByText("Nothing selected")).toBeTruthy();
});
