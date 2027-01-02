import type { ThumbnailApi } from "../thumbnailApi";
import { thumbnailKind } from "../thumbnails";
import type { Asset } from "../types";
import { useThumbnail } from "../useThumbnail";
import { AssetIcon } from "./AssetIcon";

/** A file's picture, over its type icon until it is drawn. It fills the nearest positioned element. */
export function FileThumbnail({ asset, thumbnails, iconSize = 40 }: { asset: Asset; thumbnails: ThumbnailApi; iconSize?: number }) {
  const state = useThumbnail(thumbnails, asset);
  return (
    <>
      <span className={`card-icon${state.status === "ready" ? " card-icon-hidden" : ""}${state.status === "loading" ? " card-icon-loading" : ""}`}>
        <AssetIcon asset={asset} size={iconSize} />
      </span>
      {state.status === "ready" && <img className="card-picture" src={state.url} alt="" draggable={false} />}
      {state.status === "ready" && thumbnailKind(asset) === "zip" && <span className="card-folder-badge" aria-hidden="true"><AssetIcon asset={asset} size={14} /></span>}
    </>
  );
}
