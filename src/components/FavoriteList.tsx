import { Folder, Plus, X } from "lucide-react";
import { favoriteLabels } from "../favoriteFolders";

interface FavoriteListProps {
  folders: readonly string[];
  currentFolder: string;
  /** False while the library is read for the first time, when no folder is known yet. */
  known: boolean;
  exists: (folder: string) => boolean;
  disabled: boolean;
  onOpen: (folder: string) => void;
  onAdd: (folder: string) => void;
  onRemove: (folder: string) => void;
  /** Why the last change was not saved. */
  error: string | null;
}

/** The sidebar's favorite folders. Items can be dragged onto one, as onto a folder in the list. */
export function FavoriteList({ folders, currentFolder, known, exists, disabled, onOpen, onAdd, onRemove, error }: FavoriteListProps) {
  const canAdd = currentFolder !== "" && !folders.includes(currentFolder);
  return (
    <>
      <div className="nav-section-label section-between">Favorites <button type="button" className="tiny-icon" title={canAdd ? "Add the open folder" : currentFolder === "" ? "Open a folder to add it" : "The open folder is a favorite already"} aria-label="Add the open folder to favorites" disabled={disabled || !canAdd} onClick={() => onAdd(currentFolder)}><Plus size={14} /></button></div>
      {folders.length === 0 ? <p className="nav-hint">Right-click a folder to keep it here.</p> : (
        <nav className="saved-search-list" aria-label="Favorite folders">
          {favoriteLabels(folders).map(({ path, name, within }) => {
            const gone = known && !exists(path);
            return (
              <div key={path} className="favorite-row" {...(gone ? {} : { "data-drop-folder": path })}>
                <button type="button" className={`saved-search-item${path === currentFolder ? " favorite-open" : ""}`} aria-current={path === currentFolder ? "location" : undefined} disabled={disabled || !known || gone} title={gone ? `${path} can’t be found in this library` : path} onClick={() => onOpen(path)}>
                  <Folder size={14} /><span>{name}{within && <>{" "}<small>in {within}</small></>}{gone && <>{" "}<small>not found</small></>}</span>
                </button>
                <button type="button" className="tiny-icon favorite-remove" title="Remove from favorites" aria-label={`Remove ${name} from favorites`} disabled={disabled} onClick={() => onRemove(path)}><X size={13} /></button>
              </div>
            );
          })}
        </nav>
      )}
      {error && <p className="nav-hint" role="alert">{error}.</p>}
    </>
  );
}
