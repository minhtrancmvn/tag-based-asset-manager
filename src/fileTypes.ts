import type { Asset, FileType, KindFilter } from "./types";

/**
 * File types for the Kind filter, by lowercase extension (docs/design/file-types.md). Wider than what the preview reads:
 * a filter should find a Blender or Fusion file too. Every name here is also a `SearchKind` in native code, pinned by
 * fixtures/search-kinds.json.
 */
export const FILE_TYPES: Record<FileType, { label: string; extensions: readonly string[] }> = {
  model: { label: "3D models", extensions: ["3dm", "3ds", "3mf", "amf", "blend", "dae", "f3d", "fbx", "fcstd", "glb", "gltf", "iges", "igs", "ipt", "obj", "ply", "scad", "skp", "sldasm", "sldprt", "step", "stl", "stp", "usdz", "wrl"] },
  print: { label: "Print files", extensions: ["bgcode", "ctb", "g", "gco", "gcode", "gx", "lys", "sl1", "ufp", "x3g"] },
  picture: { label: "Pictures", extensions: ["ai", "avif", "bmp", "gif", "heic", "heif", "ico", "jpeg", "jpg", "png", "psd", "svg", "tif", "tiff", "webp", "xcf"] },
  document: { label: "Documents", extensions: ["csv", "doc", "docx", "epub", "htm", "html", "key", "md", "numbers", "odp", "ods", "odt", "pages", "pdf", "ppt", "pptx", "rtf", "txt", "xls", "xlsx"] },
  video: { label: "Videos", extensions: ["3gp", "avi", "flv", "m4v", "mkv", "mov", "mp4", "mpeg", "mpg", "webm", "wmv"] },
  archive: { label: "ZIP and other archives", extensions: ["7z", "bz2", "gz", "rar", "tar", "tgz", "xz", "zip"] },
};

const typeByExtension = new Map(Object.entries(FILE_TYPES).flatMap(([type, { extensions }]) => extensions.map((extension) => [extension, type as FileType])));

/** The type of a file, or null for a folder and for anything not listed. */
export function fileType(asset: Pick<Asset, "kind" | "extension">): FileType | null {
  return asset.kind === "file" && asset.extension ? typeByExtension.get(asset.extension.toLowerCase()) ?? null : null;
}

export const matchesKind = (asset: Asset, kind: KindFilter): boolean => kind === "all" || asset.kind === kind || fileType(asset) === kind;

export const KIND_FILTERS: readonly { value: KindFilter; label: string }[] = [
  { value: "all", label: "Files & folders" }, { value: "file", label: "Files" }, { value: "folder", label: "Folders" },
  ...Object.entries(FILE_TYPES).map(([value, { label }]) => ({ value: value as FileType, label })),
];

export const isKindFilter = (value: string): value is KindFilter => KIND_FILTERS.some((kind) => kind.value === value);

/** As part of a sentence, for example "3D models only". */
export const kindOnly = (kind: KindFilter): string => `${kind === "file" || kind === "folder" ? `${kind}s` : kind === "all" ? "files and folders" : FILE_TYPES[kind].label.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase())} only`;
