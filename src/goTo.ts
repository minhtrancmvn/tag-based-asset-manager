import { foldText } from "./catalog";
import type { Asset, SavedSearch } from "./types";

/** Something the Go to window can open (docs/design/go-to.md). */
export type GoToPlace =
  | { kind: "folder" | "file"; key: string; name: string; within: string; asset: Asset }
  | { kind: "tag"; key: string; name: string; within: string; tag: string }
  | { kind: "search"; key: string; name: string; within: string; search: SavedSearch }
  | { kind: "command"; key: string; name: string; within: string; run: () => void };

/** Something the app can do now, by name. `words` are other ways to call it. */
export interface Command { id: string; name: string; words?: string; within?: string; run: () => void }

export const MAX_PLACES = 50;
const ORDER: Record<GoToPlace["kind"], number> = { folder: 0, tag: 1, search: 2, command: 3, file: 4 };
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const isLetter = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char);

interface Known { place: GoToPlace; name: string; path: string }

/** Everything that can be opened, with its text prepared once, so that typing stays quick in a large library. */
export function knownPlaces(assets: readonly Asset[], tags: readonly string[], searches: readonly SavedSearch[]): Known[] {
  const known = (place: GoToPlace, path: string): Known => ({ place, name: foldText(place.name), path: foldText(path) });
  return [
    ...assets.filter((asset) => asset.status !== "missing" && asset.relativePath !== ".").map((asset) => known({
      kind: asset.kind === "folder" ? "folder" : "file", key: asset.id, name: asset.name, within: asset.relativePath.slice(0, Math.max(0, asset.relativePath.length - asset.name.length - 1)), asset,
    }, asset.relativePath)),
    ...tags.map((tag) => known({ kind: "tag", key: `tag:${tag}`, name: tag, within: "Tag", tag }, tag)),
    ...searches.map((search) => known({ kind: "search", key: `search:${search.id}`, name: search.name, within: "Saved search", search }, search.name)),
  ];
}

/** What the app can do, in the same form. */
export function knownCommands(commands: readonly Command[]): Known[] {
  return commands.map(({ id, name, words = "", within = "Command", run }) => {
    const text = foldText(`${name} ${words}`.trim());
    return { place: { kind: "command", key: `command:${id}`, name, within, run }, name: text, path: text };
  });
}

/** How well it fits, 0 best; null when a word is missing, or is only in the folders above. */
function fit({ name, path }: Known, typed: string, words: readonly string[]): number | null {
  if (!words.every((word) => path.includes(word))) return null;
  if (name === typed) return 0;
  if (name.startsWith(typed)) return 1;
  const inName = words.filter((word) => name.includes(word));
  if (inName.length === 0) return null;
  if (inName.length < words.length) return 4;
  return words.every((word) => { const at = name.indexOf(word); return at === 0 || !isLetter(name[at - 1]); }) ? 2 : 3;
}

/** What fits the typed text, the best first. */
export function findPlaces(known: readonly Known[], text: string, limit = MAX_PLACES): GoToPlace[] {
  const typed = foldText(text).trim();
  // A typed path counts as its words: `dragon/wing`.
  const words = typed.split(/[\s/\\]+/).filter(Boolean);
  if (words.length === 0) return [];
  return known
    .flatMap((item) => { const rank = fit(item, typed, words); return rank === null ? [] : [{ place: item.place, rank }]; })
    .sort((a, b) => a.rank - b.rank || ORDER[a.place.kind] - ORDER[b.place.kind] || byName(a.place.name, b.place.name) || byName(a.place.within, b.place.within))
    .slice(0, limit)
    .map(({ place }) => place);
}

/** So many places are remembered for the next time the window opens. */
export const MAX_RECENT = 8;

/** The places opened before, the latest first. */
export const withRecent = (recent: readonly string[], key: string): string[] => [key, ...recent.filter((other) => other !== key)].slice(0, MAX_RECENT);

/** Before anything is typed: where the user was before (`recent` holds keys), then the favorite folders and the saved searches. */
export function startPlaces(known: readonly Known[], favorites: readonly string[], recent: readonly string[] = []): GoToPlace[] {
  const byKey = new Map(recent.length > 0 ? known.map(({ place }) => [place.key, place] as const) : []);
  const before = recent.flatMap((key) => byKey.get(key) ?? []);
  const others = placesKept(known, favorites).filter((place) => !recent.includes(place.key));
  return [...before, ...others].slice(0, MAX_PLACES);
}

function placesKept(known: readonly Known[], favorites: readonly string[]): GoToPlace[] {
  const folders = new Map(known.flatMap(({ place }) => place.kind === "folder" ? [[place.asset.relativePath, place] as const] : []));
  return [...favorites.flatMap((path) => folders.get(path) ?? []), ...known.flatMap(({ place }) => place.kind === "search" ? [place] : [])];
}
