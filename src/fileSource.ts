import { safeWebLink } from "./webLink";
import type { FileSource } from "./types";

/**
 * The address to show for a download: the page it was on, else the file itself, which has often expired. `site` is the
 * short form for the details panel.
 */
export function downloadedFrom(source: FileSource | null): { url: string; site: string } | null {
  for (const address of [source?.page, source?.file]) {
    const url = address ? safeWebLink(address) : null;
    if (url) return { url, site: new URL(url).hostname.replace(/^www\./, "") };
  }
  return null;
}
