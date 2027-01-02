import type { Asset } from "./types";

/**
 * File types each preview reads, by lowercase extension. Pinned to fixtures/preview-kinds.json by previewKinds.test.ts,
 * and that fixture to the native readers (`image_mime`, `is_text_candidate`, `ModelFormat`) by an asset_operations test.
 */
export const PREVIEW_EXTENSIONS = {
  /** SVG is shown as a picture only: it is loaded as an image, so no script in it runs. TIFF arrives as PNG; HEIC shows on macOS only. */
  image: ["avif", "bmp", "gif", "heic", "heif", "ico", "jpeg", "jpg", "png", "svg", "tif", "tiff", "webp"],
  /** Files for a 3D printer: what the slicer noted in them. The text ones are in `text` too, for their contents. */
  print: ["bgcode", "g", "gco", "gcode"],
  text: ["cfg", "csv", "g", "gco", "gcode", "ini", "json", "log", "md", "mtl", "scad", "toml", "txt", "xml", "yaml", "yml"],
  model: ["3mf", "glb", "obj", "ply", "step", "stl", "stp"],
  /** Drawings whose shapes nothing here can draw: the picture stored in them and what they say. */
  design: ["blend", "fcstd"],
  pdf: ["pdf"],
  /** Word, Excel and PowerPoint, read as text, with the pictures in docx and pptx files. */
  document: ["doc", "docx", "ppt", "pptx", "xls", "xlsx"],
  /** Only its list of files and folders; nothing is unpacked. */
  archive: ["zip"],
  /** Only mp4, m4v, mov, mkv and webm play; the others get a message saying so. */
  video: ["3gp", "avi", "flv", "m4v", "mkv", "mov", "mp4", "mpeg", "mpg", "webm", "wmv"],
} as const satisfies Record<string, readonly string[]>;

export type PreviewKind = keyof typeof PREVIEW_EXTENSIONS;

/** Which preview reads this file, or null when none does. Folders and missing files have none. */
export function previewKind(asset: Pick<Asset, "kind" | "status" | "extension" | "name">): PreviewKind | null {
  if (asset.kind !== "file" || asset.status === "missing") return null;
  const extension = (asset.extension ?? asset.name.split(".").pop() ?? "").toLowerCase();
  for (const kind of ["model", "design", "pdf", "document", "video", "archive", "print", "image", "text"] as const) {
    if ((PREVIEW_EXTENSIONS[kind] as readonly string[]).includes(extension)) return kind;
  }
  return null;
}
