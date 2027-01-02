import { describe, expect, it } from "vitest";
import { emptyFolders } from "./emptyFolders";
import type { Asset } from "./types";

const row = (relativePath: string, kind: "file" | "folder" = "folder", more: Partial<Asset> = {}) => ({ id: `path:${relativePath}`, relativePath, kind, status: "ok", metadataState: "none", tags: [], ...more }) as unknown as Asset;
const names = (assets: Asset[], issues: { path: string }[] = []) => emptyFolders(assets, issues).map(({ folder, inside }) => `${folder.relativePath} ${inside}`);

describe("empty folders", () => {
  it("finds folders without a file at any depth, outermost only", () => {
    expect(names([row("."), row("b"), row("b/one"), row("b/one/two"), row("a10"), row("a9"), row("full"), row("full/deep"), row("full/deep/x.stl", "file"), row("full/old"), row("full/old/er")])).toEqual(["a9 0", "a10 0", "b 2", "full/old 1"]);
  });

  it("leaves out what may hold something", () => {
    expect(names([row("unread"), row("links"), row("gone"), row("gone/x.stl", "file", { status: "missing" }), row("damaged"), row("damaged/in", "folder", { metadataState: "blocked" })], [{ path: "unread" }, { path: "links/to" }])).toEqual([]);
    expect(names([row("a")], [{ path: "." }, { path: "" }])).toEqual(["a 0"]);
  });
});
