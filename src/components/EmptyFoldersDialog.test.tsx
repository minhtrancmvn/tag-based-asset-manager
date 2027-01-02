// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Asset } from "../types";
import { EmptyFoldersDialog } from "./EmptyFoldersDialog";

afterEach(cleanup);

const folder = (relativePath: string, more: Partial<Asset> = {}) => ({ id: relativePath, relativePath, kind: "folder", tags: [], notes: null, ...more }) as unknown as Asset;

it("chooses all folders but those with tags or notes", () => {
  const onDelete = vi.fn();
  const [plain, tagged, noted] = [folder("old"), folder("ideas", { tags: ["status:todo"] }), folder("later", { notes: "for spring" })];
  render(<EmptyFoldersDialog folders={[{ folder: plain, inside: 2 }, { folder: tagged, inside: 0 }, { folder: noted, inside: 0 }]} covered={false} onShow={vi.fn()} onDelete={onDelete} onClose={vi.fn()} />);
  expect(screen.getByText("with 2 empty folders in it")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Delete 1 folder…" }));
  expect(onDelete).toHaveBeenLastCalledWith([plain]);
  fireEvent.click(screen.getByRole("checkbox", { name: "Delete ideas" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Delete old" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete 1 folder…" }));
  expect(onDelete).toHaveBeenLastCalledWith([tagged]);
  fireEvent.click(screen.getByRole("button", { name: "Choose all" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete 3 folders…" }));
  expect(onDelete).toHaveBeenLastCalledWith([plain, tagged, noted]);
  fireEvent.click(screen.getByRole("button", { name: "Choose none" }));
  expect((screen.getByRole("button", { name: "Delete…" }) as HTMLButtonElement).disabled).toBe(true);
});

it("says when there is none", () => {
  render(<EmptyFoldersDialog folders={[]} covered={false} onShow={vi.fn()} onDelete={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByRole("status").textContent).toBe("Every folder holds something.");
});
