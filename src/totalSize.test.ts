import { expect, it } from "vitest";
import { folderSizeText, totalSize } from "./totalSize";
import type { Asset } from "./types";

const row = (path: string, kind: "file" | "folder", sizeBytes: number | null, status: Asset["status"] = "ready"): Asset => ({ id: path, name: path, relativePath: path, kind, sizeBytes, status } as Asset);
const rows = [row("a", "folder", null), row("a/b", "folder", null), row("a/b/one", "file", 10), row("a/two", "file", 5), row("ab", "file", 100), row("a/gone", "file", 7, "missing")];

it("counts each file once, also below the chosen folders", () => {
  expect(totalSize([rows[0]!], rows)).toEqual({ bytes: 15, files: 2 });
  expect(totalSize([rows[0]!, rows[1]!, rows[2]!, rows[4]!], rows)).toEqual({ bytes: 115, files: 3 });
  expect(totalSize([rows[4]!, rows[5]!], rows)).toEqual({ bytes: 100, files: 1 });
  expect(totalSize([], rows)).toEqual({ bytes: 0, files: 0 });
});

it("says it in words", () => {
  expect(folderSizeText({ bytes: 0, files: 0 })).toBe("No files");
  expect(folderSizeText({ bytes: 2048, files: 1 })).toBe("2.0 KB in 1 file");
});
