import type { DrawnFile, LibraryClient } from "./native";
import type { Asset } from "./types";
import { cardViewOf, setCardView, type CardView } from "./cardViews";
import type { ModelMesh } from "./modelMesh";
import { loadThumbnail, modelPicture, type ThumbnailClient } from "./thumbnailLoaders";
import { thumbnailKind, thumbnailLane, type ThumbnailState, type ThumbnailStore } from "./thumbnails";

/** What a card needs to show a thumbnail. Created once by `useLibrary`; its identity never changes. */
export interface ThumbnailApi {
  /** The key this asset's thumbnail is stored under, or null when it gets the default icon (and nothing is ever read). */
  keyFor: (asset: Asset) => string | null;
  get: (key: string) => ThumbnailState;
  subscribe: (key: string, listener: () => void) => () => void;
  /** Wants the thumbnail of `asset` until the returned function is called. While not `live` only a kept one is shown. */
  request: (asset: Asset) => () => void;
  /**
   * False while a scan runs: native refuses rows it hasn't scanned, and a refusal would be remembered as "none". Ask
   * again once it is true.
   */
  live: () => boolean;
  /** Draws the card of this model from `view`, null for the usual one, and keeps that. Answers why it could not, or null. */
  useView: (asset: Asset, mesh: ModelMesh, view: CardView | null) => Promise<string | null>;
}

export interface ThumbnailApiOptions {
  store: ThumbnailStore;
  client: ThumbnailClient & Pick<LibraryClient, "isDesktop" | "loadSavedThumbnail" | "saveThumbnail">;
  activeLibraryId: () => string | null;
  live?: () => boolean;
}

/** What names a kept picture, or null for a file whose size or time isn't known, which is never kept. */
function drawnFile(asset: Asset): DrawnFile | null {
  if (!asset.modifiedAt || asset.sizeBytes == null) return null;
  return { assetId: asset.id, sizeBytes: asset.sizeBytes, modifiedAt: asset.modifiedAt };
}

export function createThumbnailApi({ store, client, activeLibraryId, live = () => true }: ThumbnailApiOptions): ThumbnailApi {
  const keyFor = (asset: Asset): string | null => {
    const libraryId = activeLibraryId();
    if (!client.isDesktop || !libraryId || thumbnailKind(asset) === null) return null;
    // Another view is another picture.
    return [libraryId, asset.id, asset.modifiedAt ?? "", String(asset.sizeBytes ?? ""), ...cardViewOf(libraryId, asset.relativePath) ?? []].join("\u0000");
  };
  return {
    keyFor,
    get: (key) => store.get(key),
    subscribe: (key, listener) => store.subscribe(key, listener),
    live,
    useView: async (asset, mesh, view) => {
      const libraryId = activeLibraryId();
      const file = drawnFile(asset);
      if (!libraryId || !file) return "The card of this file can't be changed.";
      try {
        // First the picture: native keeps one for each file, and the new view would otherwise show the old one.
        const kept = await client.saveThumbnail(libraryId, file, await modelPicture(mesh, view));
        return kept ? await setCardView(libraryId, asset.relativePath, view) : "The picture could not be kept.";
      } catch (error) {
        return error instanceof Error ? error.message : typeof error === "object" && error && "message" in error ? String(error.message) : "The picture could not be drawn.";
      }
    },
    request: (asset) => {
      const key = keyFor(asset);
      const libraryId = activeLibraryId();
      const kind = thumbnailKind(asset);
      if (!key || !libraryId || !kind) return () => {};
      const file = drawnFile(asset);
      return store.request({
        key,
        lane: thumbnailLane(asset, kind),
        saved: file ? () => client.loadSavedThumbnail(libraryId, file) : undefined,
        mayLoad: live,
        load: async () => {
          let finished = true;
          const picture = await loadThumbnail(client, libraryId, asset, kind, () => { finished = false; }, cardViewOf(libraryId, asset.relativePath));
          // Best effort, and nobody waits for it: a picture that isn't kept is drawn again next time.
          if (picture && file && finished) client.saveThumbnail(libraryId, file, picture).catch(() => {});
          return picture;
        },
      });
    },
  };
}
