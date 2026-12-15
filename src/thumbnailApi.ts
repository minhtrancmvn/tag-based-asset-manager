import type { Asset } from "./types";
import { loadThumbnail, type ThumbnailClient } from "./thumbnailLoaders";
import { thumbnailKind, type ThumbnailState, type ThumbnailStore } from "./thumbnails";

/** What a card needs to show a thumbnail. Created once by `useLibrary`; its identity never changes. */
export interface ThumbnailApi {
  /** The key this asset's thumbnail is stored under, or null when it gets the default icon (and nothing is ever read). */
  keyFor: (asset: Asset) => string | null;
  get: (key: string) => ThumbnailState;
  subscribe: (key: string, listener: () => void) => () => void;
  /** Wants the thumbnail of `asset` until the returned function is called. Does nothing while not `live`. */
  request: (asset: Asset) => () => void;
  /** False while a scan runs: native refuses rows it hasn't scanned, and a refusal would be remembered as "none". */
  live: () => boolean;
}

export interface ThumbnailApiOptions {
  store: ThumbnailStore;
  client: ThumbnailClient & { isDesktop: boolean };
  activeLibraryId: () => string | null;
  live?: () => boolean;
}

export function createThumbnailApi({ store, client, activeLibraryId, live = () => true }: ThumbnailApiOptions): ThumbnailApi {
  const keyFor = (asset: Asset): string | null => {
    const libraryId = activeLibraryId();
    if (!client.isDesktop || !libraryId || thumbnailKind(asset) === null) return null;
    return [libraryId, asset.id, asset.modifiedAt ?? "", String(asset.sizeBytes ?? "")].join("\u0000");
  };
  return {
    keyFor,
    get: (key) => store.get(key),
    subscribe: (key, listener) => store.subscribe(key, listener),
    live,
    request: (asset) => {
      if (!live()) return () => {};
      const key = keyFor(asset);
      const libraryId = activeLibraryId();
      const kind = thumbnailKind(asset);
      if (!key || !libraryId || !kind) return () => {};
      return store.request({
        key,
        lane: kind === "model" ? "model" : "light",
        load: () => loadThumbnail(client, libraryId, asset, kind),
      });
    },
  };
}
