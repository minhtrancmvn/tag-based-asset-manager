import { memo, useMemo, type KeyboardEvent, type MouseEvent } from "react";
import { CircleAlert, Plus } from "lucide-react";
import { canEditTags, formatDuration, formatSize, searchExcerpt, type Inside } from "../catalog";
import { parentFolder } from "../folderBrowse";
import type { ThumbnailApi } from "../thumbnailApi";
import { thumbnailKind } from "../thumbnails";
import type { Asset } from "../types";
import { useTagColorAttribute } from "../tagColors";
import { useThumbnail } from "../useThumbnail";
import { useWatchPlace } from "../useWatchPlace";
import { filmOf, percentWatched } from "../watchPlace";
import { AssetIcon } from "./AssetIcon";
import { FileThumbnail } from "./FileThumbnail";
import { NotesLine } from "./NotesLine";

/** Tags shown on a card before the rest collapse into "+N". The details panel lists them all. */
const VISIBLE_TAGS = 2;
/** Pictures in a folder card's collage. */
export const FOLDER_COLLAGE_SIZE = 4;

export interface AssetCardProps {
  asset: Asset;
  libraryId: string | null;
  /** Say where the item is: it was found below the open folder. */
  showFolder: boolean;
  /** The words searched for. */
  searchWords: readonly string[];
  /** What is in this ZIP file, when it was looked into. */
  inside?: Inside;
  /** What is directly inside this folder (from the scan index); undefined for files. */
  folderChildren: readonly Asset[] | undefined;
  selected: boolean;
  tabbable: boolean;
  position: number;
  total: number;
  width: number;
  thumbnailHeight: number;
  thumbnails: ThumbnailApi;
  onClick: (event: MouseEvent<HTMLElement>, asset: Asset) => void;
  onDoubleClick: (event: MouseEvent<HTMLElement>, asset: Asset) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, asset: Asset) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>, asset: Asset) => void;
  onFocus: (asset: Asset) => void;
  /** Opens the item's tags beside the button; null while no tag can be changed. */
  onEditTags: ((asset: Asset, button: HTMLElement) => void) | null;
}

/** Folders with thumbnailed files inside, as the first few of them. Pure, so the cards stay cheap to render. */
export function collageFor(asset: Asset, children: readonly Asset[] | undefined): Asset[] {
  if (asset.kind !== "folder" || !children || children.length === 0) return [];
  // Many ZIP files have nothing to show, which would leave an empty place.
  const candidates = children.filter((child) => ![null, "zip"].includes(thumbnailKind(child)));
  // Not every print file or drawing has a picture; they come last.
  const late = (child: Asset) => Number(["print", "design"].includes(thumbnailKind(child) ?? ""));
  candidates.sort((a, b) => late(a) - late(b) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return candidates.slice(0, FOLDER_COLLAGE_SIZE);
}

function problemLabel(asset: Asset): string | null {
  if (asset.metadataState === "blocked") return "Metadata issue";
  if (asset.status === "missing") return "Missing";
  if (asset.status === "warning") return "Review";
  return null;
}

function metaLine(asset: Asset): string {
  if (asset.kind === "folder") return "Folder";
  const type = (asset.extension ?? "").toUpperCase() || "File";
  return asset.sizeBytes === null ? type : `${type} · ${formatSize(asset.sizeBytes)}`;
}

/** One picture of a thumbnail, or nothing until it is drawn. Used by files and by a folder's collage. */
function ThumbnailPicture({ asset, thumbnails, className }: { asset: Asset; thumbnails: ThumbnailApi; className: string }) {
  const state = useThumbnail(thumbnails, asset);
  if (state.status !== "ready") return null;
  return <img className={className} src={state.url} alt="" draggable={false} />;
}

function FolderThumbnail({ asset, collage, thumbnails }: { asset: Asset; collage: Asset[]; thumbnails: ThumbnailApi }) {
  if (collage.length === 0) return <span className="card-icon"><AssetIcon asset={asset} size={44} /></span>;
  return (
    <>
      <span className={`card-collage card-collage-${Math.min(collage.length, FOLDER_COLLAGE_SIZE)}`} aria-hidden="true">
        {collage.map((child) => (
          <span className="card-collage-tile" key={child.id}>
            <ThumbnailPicture asset={child} thumbnails={thumbnails} className="card-picture" />
          </span>
        ))}
      </span>
      <span className="card-folder-badge" aria-hidden="true"><AssetIcon asset={asset} size={14} /></span>
    </>
  );
}

function AssetCardView({
  asset, libraryId, showFolder, searchWords, inside, folderChildren, selected, tabbable, position, total, width, thumbnailHeight, thumbnails,
  onClick, onDoubleClick, onContextMenu, onKeyDown, onFocus, onEditTags,
}: AssetCardProps) {
  const colorOf = useTagColorAttribute();
  const problem = problemLabel(asset);
  const place = useWatchPlace(filmOf(libraryId, asset));
  const percent = place && percentWatched(place);
  const collage = useMemo(() => collageFor(asset, folderChildren), [asset, folderChildren]);
  const excerpt = useMemo(() => searchExcerpt(asset, searchWords, inside), [asset, searchWords, inside]);
  const visibleTags = useMemo(() => asset.tags.slice(0, VISIBLE_TAGS), [asset.tags]);
  const editTags = canEditTags(asset) ? onEditTags : null;
  const untagged = asset.tags.length === 0;
  const hiddenTags = asset.tags.length - visibleTags.length;
  return (
    <div
      className={`asset-card${selected ? " asset-card-selected" : ""}${asset.status === "missing" ? " asset-card-missing" : ""}`}
      role="option"
      aria-selected={selected}
      aria-posinset={position}
      aria-setsize={total}
      data-asset-id={asset.id}
      tabIndex={tabbable ? 0 : -1}
      style={{ width }}
      title={place ? `${asset.relativePath}\nStopped at ${formatDuration(place.at)} of ${formatDuration(place.length)}` : asset.relativePath}
      onClick={(event) => onClick(event, asset)}
      onDoubleClick={(event) => onDoubleClick(event, asset)}
      onContextMenu={(event) => onContextMenu(event, asset)}
      onKeyDown={(event) => onKeyDown(event, asset)}
      onFocus={() => onFocus(asset)}
    >
      <div className="card-thumbnail" style={{ height: thumbnailHeight }}>
        {asset.kind === "folder"
          ? <FolderThumbnail asset={asset} collage={collage} thumbnails={thumbnails} />
          : <FileThumbnail asset={asset} thumbnails={thumbnails} />}
        {problem && <span className="card-problem"><CircleAlert size={12} aria-hidden="true" /> {problem}</span>}
        {percent !== null && <span className="card-progress" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>}
      </div>
      <div className="card-text">
        <strong className="card-name">{asset.name}</strong>
        {/* In place of the type and size, so every card keeps its height. */}
        {excerpt ? <NotesLine className="card-notes" excerpt={excerpt} /> : <span className="card-meta">{metaLine(asset)}</span>}
        {percent !== null && <span className="sr-only">{percent}% watched</span>}
        {showFolder && <span className="card-folder">{parentFolder(asset.relativePath) || "Library folder"}</span>}
        <span className="card-tags">
          {visibleTags.map((tag) => <span className="tag-chip tag-small" key={tag} title={tag} {...colorOf(tag)}>{tag}</span>)}
          {hiddenTags > 0 && <span className="card-more-tags" title={asset.tags.slice(VISIBLE_TAGS).join(", ")}>+{hiddenTags}</span>}
          {untagged && asset.metadataState !== "blocked" && <span className={editTags ? "sr-only" : "card-untagged"}>Untagged</span>}
          {editTags && (
            // For the mouse only: a card is one option of a list, so nothing inside it can be reached another way. Its menu
            // and the details panel offer the same.
            <button
              type="button"
              className={`card-edit-tags${untagged ? " card-edit-tags-empty" : ""}`}
              tabIndex={-1}
              aria-hidden="true"
              title="Edit tags"
              onClick={(event) => { event.stopPropagation(); editTags(asset, event.currentTarget); }}
            >
              <Plus size={12} />{untagged && "Add tag"}
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

export const AssetCard = memo(AssetCardView);
