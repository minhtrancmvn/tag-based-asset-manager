import { FileArchive, FileBox, FileCog, FileImage, FileText, Folder } from "lucide-react";
import { fileType } from "../fileTypes";
import type { Asset } from "../types";

/** The default picture for a file or folder, by type. Cards and rows show it when there is no thumbnail. */
export function AssetIcon({ asset, size = 17 }: { asset: Pick<Asset, "kind" | "extension">; size?: number }) {
  const props = { size, strokeWidth: 1.7, "aria-hidden": true as const };
  if (asset.kind === "folder") return <Folder {...props} className="icon-folder" />;
  const type = fileType(asset);
  if (type === "picture") return <FileImage {...props} className="icon-image" />;
  if (type === "model") return <FileBox {...props} className="icon-model" />;
  if (type === "print") return <FileCog {...props} className="icon-model" />;
  if (type === "archive") return <FileArchive {...props} className="icon-archive" />;
  return <FileText {...props} className="icon-document" />;
}
