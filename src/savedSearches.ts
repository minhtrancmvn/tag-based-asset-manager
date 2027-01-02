import { isGroupQueryTag, matchesAsset, matchesWords, parseQuery, queryNameText, queryWords, tokenizeQuery, withNameText } from "./catalog";
import { isKindFilter, kindOnly } from "./fileTypes";
import type { Inside } from "./catalog";
import type { Asset } from "./types";
import type { SavedSearch, SearchFilters } from "./types";

export const defaultFilters: SearchFilters = { query: "", view: "all", matchMode: "all", kind: "all" };

export function serializeFilters(filters: SearchFilters): string {
  return JSON.stringify({ query: filters.query, view: filters.view, matchMode: filters.matchMode, kind: filters.kind });
}

export function deserializeFilters(json: string): SearchFilters {
  const value: unknown = JSON.parse(json);
  if (typeof value !== "object" || value === null || !("query" in value) || typeof value.query !== "string" ||
    !("view" in value) || typeof value.view !== "string" || !["all", "untagged", "attention"].includes(value.view) ||
    !("matchMode" in value) || typeof value.matchMode !== "string" || !["all", "any"].includes(value.matchMode) ||
    !("kind" in value) || typeof value.kind !== "string" || !isKindFilter(value.kind)) {
    throw new Error("Saved search contains invalid filters.");
  }
  return { query: value.query, view: value.view as SearchFilters["view"], matchMode: value.matchMode as SearchFilters["matchMode"], kind: value.kind };
}

/** How many items the list would hold with these filters. Without any it shows one folder, `direct`, else `searchable`. */
export function countMatches({ query, view, matchMode, kind }: SearchFilters, searchable: readonly Asset[], direct: readonly Asset[], inside: ReadonlyMap<string, Inside>): number {
  if (query.trim() === "" && view === "all" && kind === "all") return direct.length;
  const parsed = parseQuery(query);
  let count = 0;
  for (const asset of searchable) if (matchesAsset(asset, parsed, view, matchMode, kind, inside.get(asset.id))) ++count;
  return count;
}

/** The saved search that the list shows now, or undefined. Filters that let everything through are no search. */
export function activeSearchId(searches: readonly SavedSearch[], filters: SearchFilters): string | undefined {
  const now = serializeFilters(filters);
  return now === serializeFilters(defaultFilters) ? undefined : searches.find((search) => serializeFilters(search.filters) === now)?.id;
}

/** The saved tags as the summary lists them: required ones, then excluded ones marked "not". */
export function describeTags(query: string): string {
  const parsed = parseQuery(query);
  const named = (tag: string, group: string) => `${group} ${tag.slice(0, -1)} tag`;
  const tags = [
    ...parsed.requiredTags.map((tag) => isGroupQueryTag(tag) ? named(tag, "any") : tag),
    ...parsed.excludedTags.map((tag) => isGroupQueryTag(tag) ? named(tag, "no") : `not ${tag}`),
  ];
  return tags.length ? tags.join(", ") : "None";
}

const viewText: Record<SearchFilters["view"], string | null> = { all: null, untagged: "untagged only", attention: "needs attention only" };

/** The filters in one line, without those that let everything through. */
export function describeFilters({ query, view, matchMode, kind }: SearchFilters): string {
  const text = queryNameText(query).trim();
  const tags = describeTags(query);
  const parts = [
    tags !== "None" && `tags ${tags}`,
    parseQuery(query).requiredTags.length > 1 && matchMode === "any" && "any of the tags",
    text && `text “${text}”`,
    viewText[view],
    kind !== "all" && kindOnly(kind),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("; ") : "no filters";
}

/**
 * Whether a saved query looks for a folder path: its text holds a separator and is found nowhere in the library. Notes
 * can hold one too, as in "0.2/0.4" or a web address, so text that finds something is left alone.
 */
export function findsOnlyPaths(query: string, assets: readonly Asset[]): boolean {
  if (!hasPathText(query)) return false;
  const words = queryWords(parseQuery(query));
  return !assets.some((asset) => matchesWords(asset, words));
}

/** Whether a saved query's text holds a path separator, which no name can. */
export function hasPathText(query: string): boolean {
  return tokenizeQuery(query).some((token) => (token.role === "phrase" || token.role === "negative-text") && /[\\/]/.test(token.text));
}

/**
 * The query with its search text cut to the last segment of each folder path, the only part an item's name can hold,
 * joined into one name text. Tag tokens are kept as they are.
 */
export function migratePathText(query: string): string {
  if (!hasPathText(query)) return query;
  // Each quoted token was its own path; keep the segment after its last separator.
  const text = tokenizeQuery(query)
    .filter((token) => token.role === "phrase" || token.role === "negative-text")
    .map((token) => token.text.replace(/^-/, "").slice(1, -1).split(/[\\/]/).map((part) => part.trim()).filter((part) => part.length > 0).pop() ?? "")
    .filter((part) => part.length > 0)
    .join(" ");
  return withNameText(query, text);
}
