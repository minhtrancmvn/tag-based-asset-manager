import { useCallback, useEffect, useSyncExternalStore } from "react";
import { subscribeCardViews } from "./cardViews";
import type { ThumbnailApi } from "./thumbnailApi";
import { IDLE_THUMBNAIL, type ThumbnailState } from "./thumbnails";
import type { Asset } from "./types";

const noUnsubscribe = () => {};

/**
 * The thumbnail of `asset`, kept or drawn, asked for while the calling card is mounted and `enabled`. A file with no thumbnail kind
 * stays `idle` and nothing is read.
 */
export function useThumbnail(api: ThumbnailApi, asset: Asset, enabled = true): ThumbnailState {
  // The key also names the chosen view of a model, which can change while the card stays as it is.
  const key = useSyncExternalStore(subscribeCardViews, () => enabled ? api.keyFor(asset) : null);
  const subscribe = useCallback((listener: () => void) => (key ? api.subscribe(key, listener) : noUnsubscribe), [api, key]);
  const getSnapshot = useCallback(() => (key ? api.get(key) : IDLE_THUMBNAIL), [api, key]);
  const state = useSyncExternalStore(subscribe, getSnapshot);
  // Read at render: the card renders again when a scan ends, and then asks again for one that wasn't kept.
  const live = api.live();
  useEffect(() => {
    if (!key) return undefined;
    return api.request(asset);
    // The key names the file's scanned size and time; a re-scan that changes neither asks for nothing new.
  }, [api, key, live]);
  return state;
}
