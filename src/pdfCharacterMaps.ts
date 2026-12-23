/**
 * The character maps pdf.js needs to read text in PDFs that name a standard Chinese, Japanese or Korean encoding without
 * embedding it; without them such a page stays blank. Each map is its own small script chunk holding base64, loaded on
 * first use, because the content security policy doesn't let the app fetch its own files (`connect-src`).
 */
const loaders = import.meta.glob<string>("../node_modules/pdfjs-dist/cmaps/*.bcmap", { query: "?url&inline", import: "default" });
const byName = new Map(Object.entries(loaders).map(([path, load]) => [path.slice(path.lastIndexOf("/") + 1), load]));

export const CHARACTER_MAP_NAMES: readonly string[] = [...byName.keys()];

/** Stands in for pdf.js's own `BinaryDataFactory`, which would fetch. pdf.js creates it and calls `fetch` by file name. */
export class BundledCharacterMaps {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const load = kind === "cMapUrl" ? byName.get(filename) : undefined;
    if (!load) throw new Error(`${filename} isn't available.`);
    const url = await load();
    return Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (character) => character.charCodeAt(0));
  }
}
