import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { ThumbnailApi } from "./thumbnailApi";
import { IDLE_THUMBNAIL, type ThumbnailState } from "./thumbnails";
import type { Asset } from "./types";

const noUnsubscribe = () => {};

/**
 * The thumbnail of `asset`, asked for while the calling card is mounted and `enabled`. A file with no thumbnail kind
 * stays `idle` and nothing is read.
 */
export function useThumbnail(api: ThumbnailApi, asset: Asset, enabled = true): ThumbnailState {
  const key = enabled ? api.keyFor(asset) : null;
  const subscribe = useCallback((listener: () => void) => (key ? api.subscribe(key, listener) : noUnsubscribe), [api, key]);
  const getSnapshot = useCallback(() => (key ? api.get(key) : IDLE_THUMBNAIL), [api, key]);
  const state = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => {
    if (!key) return undefined;
    return api.request(asset);
    // The key names the file's scanned size and time; a re-scan that changes neither asks for nothing new.
  }, [api, key]);
  return state;
}
