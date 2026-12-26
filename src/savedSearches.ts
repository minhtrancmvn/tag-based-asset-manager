import { parseQuery, queryNameText, tokenizeQuery, withNameText } from "./catalog";
import type { SearchFilters } from "./types";

export const defaultFilters: SearchFilters = { query: "", view: "all", matchMode: "all", kind: "all" };

export function serializeFilters(filters: SearchFilters): string {
  return JSON.stringify({ query: filters.query, view: filters.view, matchMode: filters.matchMode, kind: filters.kind });
}

export function deserializeFilters(json: string): SearchFilters {
  const value: unknown = JSON.parse(json);
  if (typeof value !== "object" || value === null || !("query" in value) || typeof value.query !== "string" ||
    !("view" in value) || typeof value.view !== "string" || !["all", "untagged", "attention"].includes(value.view) ||
    !("matchMode" in value) || typeof value.matchMode !== "string" || !["all", "any"].includes(value.matchMode) ||
    !("kind" in value) || typeof value.kind !== "string" || !["all", "file", "folder"].includes(value.kind)) {
    throw new Error("Saved search contains invalid filters.");
  }
  return { query: value.query, view: value.view as SearchFilters["view"], matchMode: value.matchMode as SearchFilters["matchMode"], kind: value.kind as SearchFilters["kind"] };
}

/** The saved tags as the summary lists them: required ones, then excluded ones marked "not". */
export function describeTags(query: string): string {
  const parsed = parseQuery(query);
  const tags = [...parsed.requiredTags, ...parsed.excludedTags.map((tag) => `not ${tag}`)];
  return tags.length ? tags.join(", ") : "None";
}

const viewText: Record<SearchFilters["view"], string | null> = { all: null, untagged: "untagged only", attention: "needs attention only" };

/** The filters in one line, without those that let everything through. */
export function describeFilters({ query, view, matchMode, kind }: SearchFilters): string {
  const name = queryNameText(query).trim();
  const tags = describeTags(query);
  const parts = [
    tags !== "None" && `tags ${tags}`,
    parseQuery(query).requiredTags.length > 1 && matchMode === "any" && "any of the tags",
    name && `name “${name}”`,
    viewText[view],
    kind !== "all" && `${kind}s only`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("; ") : "no filters";
}

/** Whether a saved query looks for folder path text, which the name search can no longer match. */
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
