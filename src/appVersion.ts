import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";

export const DEVELOPMENT_VERSION = "Development build · version unavailable";

/** The first 7 characters of a full commit ID, or null for anything else (a local build sets none). */
export function shortCommit(commit: string | undefined): string | null {
  return commit && /^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, 7) : null;
}

/** `VITE_SOURCE_COMMIT` is compiled in by the release workflows: the tested commit the build was made from. */
export async function getAppVersion(commit: string | undefined = import.meta.env.VITE_SOURCE_COMMIT): Promise<string> {
  if (!isTauri()) return DEVELOPMENT_VERSION;
  try {
    const version = `Version ${await getVersion()}`;
    const short = shortCommit(commit);
    return short ? `${version} (${short})` : version;
  } catch {
    return DEVELOPMENT_VERSION;
  }
}
