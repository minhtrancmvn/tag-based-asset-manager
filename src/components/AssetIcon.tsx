import { FileArchive, FileBox, FileImage, FileText, Folder } from "lucide-react";
import type { Asset } from "../types";

/** The default picture for a file or folder, by type. Cards and rows show it when there is no thumbnail. */
export function AssetIcon({ asset, size = 17 }: { asset: Pick<Asset, "kind" | "extension">; size?: number }) {
  const props = { size, strokeWidth: 1.7, "aria-hidden": true as const };
  if (asset.kind === "folder") return <Folder {...props} className="icon-folder" />;
  const extension = (asset.extension ?? "").toLowerCase();
  if (["png", "jpg", "jpeg", "svg", "webp"].includes(extension)) return <FileImage {...props} className="icon-image" />;
  if (["3mf", "stl", "obj", "step", "stp"].includes(extension)) return <FileBox {...props} className="icon-model" />;
  if (extension === "zip") return <FileArchive {...props} className="icon-archive" />;
  return <FileText {...props} className="icon-document" />;
}
