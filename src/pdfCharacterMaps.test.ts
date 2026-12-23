import { readFile, readdir } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { BundledCharacterMaps, CHARACTER_MAP_NAMES } from "./pdfCharacterMaps";

const folder = new URL("../node_modules/pdfjs-dist/cmaps/", import.meta.url);

describe("BundledCharacterMaps", () => {
  it("bundles every character map pdf.js ships", async () => {
    const shipped = (await readdir(folder)).filter((name) => name.endsWith(".bcmap")).sort();
    expect(shipped.length).toBeGreaterThan(100);
    expect([...CHARACTER_MAP_NAMES].sort()).toEqual(shipped);
  });

  it.each(["90ms-RKSJ-H.bcmap", "UniGB-UCS2-H.bcmap", "UniKS-UTF16-V.bcmap", "Adobe-Japan1-UCS2.bcmap"])("gives pdf.js the exact bytes of %s without a network request", async (filename) => {
    const request = vi.spyOn(globalThis, "fetch");
    const bytes = await new BundledCharacterMaps().fetch({ kind: "cMapUrl", filename });
    expect(Buffer.from(bytes).equals(await readFile(new URL(filename, folder)))).toBe(true);
    expect(request).not.toHaveBeenCalled();
    request.mockRestore();
  });

  it("refuses a name that isn't bundled and any other kind of data", async () => {
    await expect(new BundledCharacterMaps().fetch({ kind: "cMapUrl", filename: "../package.json" })).rejects.toThrow("isn't available");
    await expect(new BundledCharacterMaps().fetch({ kind: "wasmUrl", filename: "90ms-RKSJ-H.bcmap" })).rejects.toThrow("isn't available");
  });
});
