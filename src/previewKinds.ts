import type { Asset } from "./types";

/**
 * File types each preview reads, by lowercase extension. Pinned to fixtures/preview-kinds.json by previewKinds.test.ts,
 * and that fixture to the native readers (`image_mime`, `is_text_candidate`, `ModelFormat`) by an asset_operations test.
 */
export const PREVIEW_EXTENSIONS = {
  image: ["gif", "jpeg", "jpg", "png", "webp"],
  text: ["cfg", "csv", "gcode", "ini", "json", "log", "md", "mtl", "toml", "txt", "xml", "yaml", "yml"],
  model: ["3mf", "obj", "step", "stl", "stp"],
} as const satisfies Record<string, readonly string[]>;

export type PreviewKind = keyof typeof PREVIEW_EXTENSIONS;

/** Which preview reads this file, or null when none does. Folders and missing files have none. */
export function previewKind(asset: Pick<Asset, "kind" | "status" | "extension" | "name">): PreviewKind | null {
  if (asset.kind !== "file" || asset.status === "missing") return null;
  const extension = (asset.extension ?? asset.name.split(".").pop() ?? "").toLowerCase();
  for (const kind of ["model", "image", "text"] as const) {
    if ((PREVIEW_EXTENSIONS[kind] as readonly string[]).includes(extension)) return kind;
  }
  return null;
}
