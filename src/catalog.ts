import { matchesKind } from "./fileTypes";
import type { Asset, KindFilter, SortDirection, SortKey, TagMatchMode, ViewKey } from "./types";

export interface CatalogQuery {
  requiredTags: string[];
  excludedTags: string[];
  text: string[];
}

export function tagGroup(tag: string): string {
  return tag.split(":", 1)[0].toLowerCase();
}

export type QueryTokenRole = "required" | "excluded" | "phrase" | "negative-text";

/** One token, delimited by whitespace that no backslash escapes (or by quotes), with its exact source span. */
export interface QueryToken {
  /** Index of the first character in the input. */
  start: number;
  /** Index one past the last character in the input. */
  end: number;
  /** Exact input text, `input.slice(start, end)`. */
  text: string;
  role: QueryTokenRole;
}

function classifyToken(token: string): QueryTokenRole {
  if (/^["“]/.test(token) && /["”]$/.test(token)) return "phrase";
  // Negative text search is not part of the query language; the token is kept as literal text.
  if (/^-["“]/.test(token) && /["”]$/.test(token)) return "negative-text";
  if (token.startsWith("-")) return "excluded";
  return "required";
}

/**
 * A tag as a query token spells it: a backslash goes before every whitespace character, so a tag with spaces stays one
 * token, and before every backslash, so one of the tag's own is never read as such a mark.
 */
export function escapeTag(tag: string): string {
  return tag.replace(/[\s\\]/g, "\\$&");
}

/** Tag token text without those marks. A backslash before any other character is an ordinary part of the tag. */
export function unescapeTag(text: string): string {
  return text.replace(/\\([\s\\])/g, "$1");
}

/**
 * Tag value the parser derives from a required or excluded token (without the exclusion sign),
 * or null for quoted tokens. An excluded token that is only "-" yields an empty string.
 */
export function queryTokenTagValue(token: QueryToken): string | null {
  if (token.role === "required") return unescapeTag(token.text).trim().toLowerCase();
  if (token.role === "excluded") return unescapeTag(token.text.slice(1)).trim().toLowerCase();
  return null;
}

/** Splits a query into ordered tokens with source spans; the gaps between tokens are whitespace only. */
export function tokenizeQuery(input: string): QueryToken[] {
  const tokens: QueryToken[] = [];
  const words = /(?:\\[\s\\]|\S)+/g;
  const lastQuoteEnd = Math.max(input.lastIndexOf('"'), input.lastIndexOf("”"));
  let word: RegExpExecArray | null;
  while ((word = words.exec(input))) {
    const start = word.index;
    const quoteStart = start + (input[start] === "-" ? 1 : 0);
    let end = start + word[0].length;
    if (quoteStart < lastQuoteEnd && (input[quoteStart] === '"' || input[quoteStart] === "“")) {
      const asciiClose = input[quoteStart] === '"' ? input.indexOf('"', quoteStart + 1) : -1;
      let pairedClose = input.indexOf("”", quoteStart + 1);
      let close = -1;
      let smartClose = -1;
      let smartDepth = 0;
      for (let index = quoteStart + 1; index < input.length; index++) {
        const character = input[index];
        if (character === '"') {
          const startsPhrase = /\s/.test(input[index - 1]) && /\S/.test(input[index + 1] ?? "");
          close = smartClose !== -1 && startsPhrase ? smartClose : index;
          break;
        }
        if (character === "“") {
          if (pairedClose !== -1 && pairedClose <= index) pairedClose = input.indexOf("”", index + 1);
          if (smartClose !== -1 && /\s/.test(input[index - 1]) && (asciiClose === -1 || pairedClose === -1 || pairedClose > asciiClose)) {
            close = smartClose;
            break;
          }
          smartDepth++;
        } else if (character === "”") {
          if (input[quoteStart] === "“") {
            close = index;
            break;
          }
          // Paired smart quotes stay literal inside ASCII phrases.
          if (smartDepth > 0) smartDepth--;
          else if (smartClose === -1) smartClose = index;
        }
      }
      if (close === -1) close = smartClose;
      if (close !== -1) end = close + 1;
    }
    const text = input.slice(start, end);
    tokens.push({ start, end, text, role: classifyToken(text) });
    words.lastIndex = end;
  }
  return tokens;
}

export function parseQuery(input: string): CatalogQuery {
  const result: CatalogQuery = { requiredTags: [], excludedTags: [], text: [] };
  for (const token of tokenizeQuery(input)) {
    switch (token.role) {
      case "phrase": {
        const phrase = token.text.slice(1, -1).trim().toLowerCase();
        if (phrase) result.text.push(phrase);
        break;
      }
      case "negative-text":
        result.text.push(token.text.toLowerCase());
        break;
      case "excluded":
      case "required": {
        const tag = queryTokenTagValue(token);
        if (tag) (token.role === "required" ? result.requiredTags : result.excludedTags).push(tag);
        break;
      }
    }
  }
  return result;
}

/**
 * Query after a tag is chosen as a filter: unchanged when the query already requires the tag, otherwise the tag is
 * appended. An exclusion of the same tag is dropped rather than left beside it, since the pair could match nothing.
 * Quoted path text is never treated as the tag.
 */
export function addRequiredTag(input: string, tag: string): string {
  const value = tag.trim().toLowerCase();
  if (!value) return input;
  const tokens = tokenizeQuery(input);
  if (tokens.some((token) => token.role === "required" && queryTokenTagValue(token) === value)) return input;
  const kept = tokens.filter((token) => !(token.role === "excluded" && queryTokenTagValue(token) === value));
  const base = kept.length === tokens.length ? input.trim() : kept.map((token) => token.text).join(" ");
  return `${base} ${escapeTag(value)}`.trim();
}

/**
 * Query after a tag filter is turned off: every token that requires the tag is dropped and the rest keep their order.
 * Exclusions of the tag and quoted path text are left alone. Unchanged when the query doesn't require the tag.
 */
export function removeRequiredTag(input: string, tag: string): string {
  const value = tag.trim().toLowerCase();
  if (!value) return input;
  const tokens = tokenizeQuery(input);
  const kept = tokens.filter((token) => !(token.role === "required" && queryTokenTagValue(token) === value));
  return kept.length === tokens.length ? input : kept.map((token) => token.text).join(" ");
}

/**
 * Query after a tag is excluded: an exclusion is appended, and every requirement of the tag is dropped, since the pair
 * could match nothing. Unchanged when the query already excludes the tag.
 */
export function addExcludedTag(input: string, tag: string): string {
  const value = tag.trim().toLowerCase();
  if (!value) return input;
  const tokens = tokenizeQuery(input);
  if (tokens.some((token) => token.role === "excluded" && queryTokenTagValue(token) === value)) return input;
  const kept = tokens.filter((token) => !(token.role === "required" && queryTokenTagValue(token) === value));
  const base = kept.length === tokens.length ? input.trim() : kept.map((token) => token.text).join(" ");
  return `${base} -${escapeTag(value)}`.trim();
}

/** Query after a tag stops being excluded: its exclusions are dropped and the rest keep their order. */
export function removeExcludedTag(input: string, tag: string): string {
  const value = tag.trim().toLowerCase();
  if (!value) return input;
  const tokens = tokenizeQuery(input);
  const kept = tokens.filter((token) => !(token.role === "excluded" && queryTokenTagValue(token) === value));
  return kept.length === tokens.length ? input : kept.map((token) => token.text).join(" ");
}

/** Whether a query token can hold the tag, so the sidebar can turn it into an exclusion. */
export function isQueryTag(tag: string): boolean {
  const value = tag.trim();
  return value.length > 0 && !/^[-"“”]/.test(value);
}

const isTextToken = (token: QueryToken): boolean => token.role === "phrase" || token.role === "negative-text";
/**
 * Text a quoted token searches for: a phrase without its quotes. Negative text is not part of the query language and
 * is searched as literal text, so it is shown as written.
 */
const tokenText = (token: QueryToken): string => token.role === "phrase" ? token.text.slice(1, -1) : token.text;

/**
 * The words a query searches for in names and notes, as the search box shows them: the text of its quoted tokens, joined by spaces.
 * Tag tokens are left out; the sidebar shows them.
 */
export function queryNameText(input: string): string {
  return tokenizeQuery(input).filter(isTextToken).map(tokenText).join(" ");
}

/**
 * Query with its name text replaced: tag tokens keep their order and the text becomes one quoted token at the end.
 * Quote marks are dropped from the text, since one would end the token early. Spaces are kept while typing.
 */
export function withNameText(input: string, text: string): string {
  const clean = text.replace(/["“”]/g, "");
  const kept = tokenizeQuery(input).filter((token) => !isTextToken(token)).map((token) => token.text);
  if (clean.length > 0) kept.push(`"${clean}"`);
  return kept.join(" ");
}

/** One form for comparing: macOS can store "é" as two characters, and capitals don't count. */
export const foldText = (text: string): string => text.normalize("NFC").toLowerCase();

/** The words a query's text asks for. */
export function queryWords(query: CatalogQuery): string[] {
  return query.text.flatMap((text) => text.normalize("NFC").split(/\s+/)).filter((word) => word.length > 0);
}

/** The paths in a ZIP file, one in each line. `folded` has the same lines for comparing. */
export interface Inside { text: string; folded: string }

export function insideOfPaths(paths: readonly string[]): Inside {
  // A name can hold a line break, which would look like two paths.
  const text = paths.map((path) => path.replace(/[\r\n]+/g, " ")).join("\n").normalize("NFC");
  return { text, folded: text.toLowerCase() };
}

/** The first path that holds all of these words, or null. */
function pathWith(inside: Inside, words: readonly string[]): string | null {
  if (!words.every((word) => inside.folded.includes(word))) return null;
  const line = inside.folded.split("\n").findIndex((path) => words.every((word) => path.includes(word)));
  return line < 0 ? null : inside.text.split("\n")[line];
}

/** The words that neither the name nor the notes hold: the ones a ZIP file was found by. */
export function missingWords(asset: Asset, words: readonly string[]): readonly string[] {
  const name = foldText(asset.name);
  const inNotes = words.filter((word) => !name.includes(word));
  if (inNotes.length === 0 || !asset.notes) return inNotes;
  const notes = foldText(asset.notes);
  return inNotes.filter((word) => !notes.includes(word));
}

/**
 * Whether each word is in the item's own name or in its notes. Folder names in the path don't count. Words that both
 * lack may also be in a ZIP file, all in the same path (docs/design/search-in-zips.md).
 */
export function matchesWords(asset: Asset, words: readonly string[], inside?: Inside): boolean {
  if (words.length === 0) return true;
  const missing = missingWords(asset, words);
  return missing.length === 0 || (inside !== undefined && pathWith(inside, missing) !== null);
}

/** A piece of text around a found word. */
export interface NotesExcerpt { before: string; match: string; after: string }

/** Where a search found a word that the name lacks. */
export interface SearchExcerpt extends NotesExcerpt { where: "notes" | "zip" }

/** Characters shown before the found word, few enough that the word itself fits on a card. The List has less room and shows none. */
const EXCERPT_BEFORE = 14;
const EXCERPT_AFTER = 160;

/** Where the notes hold the first word that the name lacks, on one line; null when the name holds every word. `lead` characters come before it. */
export function notesExcerpt(asset: Asset, words: readonly string[], lead = EXCERPT_BEFORE): NotesExcerpt | null {
  if (words.length === 0 || !asset.notes) return null;
  const name = foldText(asset.name);
  const word = words.find((item) => !name.includes(item));
  return word === undefined ? null : excerptOf(asset.notes, word, lead);
}

/** As `notesExcerpt`, or else the file in the ZIP that holds the words: from its own name or the folder that holds the first. */
export function searchExcerpt(asset: Asset, words: readonly string[], inside?: Inside, lead = EXCERPT_BEFORE): SearchExcerpt | null {
  const notes = notesExcerpt(asset, words, lead);
  if (notes) return { ...notes, where: "notes" };
  if (words.length === 0 || !inside) return null;
  const missing = missingWords(asset, words);
  const path = missing.length === 0 ? null : pathWith(inside, missing);
  if (path === null) return null;
  const parts = path.split("/");
  const from = parts.findIndex((part) => foldText(part).includes(missing[0]));
  const found = excerptOf(parts.slice(Math.max(0, from)).join("/"), missing[0], EXCERPT_BEFORE);
  return found && { ...found, where: "zip" };
}

function excerptOf(source: string, word: string, lead: number): NotesExcerpt | null {
  const notes = source.normalize("NFC");
  const folded = notes.toLowerCase();
  // A few letters get longer in lower case, which would shift every place after them; those stay as they are here.
  const comparable = folded.length === notes.length ? folded
    : Array.from(notes, (letter) => letter.toLowerCase().length === letter.length ? letter.toLowerCase() : letter).join("");
  const found = comparable.indexOf(word);
  if (found < 0) return null;
  const end = found + word.length;
  const oneLine = (text: string): string => text.replace(/\s+/g, " ");
  const start = Math.max(0, found - lead);
  let before = notes.slice(start, found);
  // Starts at a whole word when there is one, and never with half of a character.
  if (start > 0) before = `…${/\S/.test(notes[start - 1]) && /\s\S/.test(before) ? before.replace(/^\S+/, "") : before.replace(/^[\uDC00-\uDFFF]/, "")}`;
  let after = notes.slice(end, end + EXCERPT_AFTER);
  if (end + EXCERPT_AFTER < notes.length) after = `${after.replace(/[\uD800-\uDBFF]$/, "")}…`;
  return { before: oneLine(before).trimStart(), match: notes.slice(found, end), after: oneLine(after).trimEnd() };
}

/** Whether a tag of a query stands for a whole group: `status:` with nothing after the colon is any `status:…` tag. */
export function isGroupQueryTag(tag: string): boolean {
  return tag.length > 1 && tag.endsWith(":");
}

/** Whether this normalized tag is the one a query asks for, or is in the group it asks for. */
export const tagMeets = (tag: string, wanted: string): boolean => isGroupQueryTag(wanted) ? tag.startsWith(wanted) : tag === wanted;

/** Whether an item with these normalized tags has what a query's tag asks for. */
const hasQueryTag = (tags: readonly string[], wanted: string): boolean => tags.some((tag) => tagMeets(tag, wanted));

export function matchesAsset(asset: Asset, query: CatalogQuery, view: ViewKey, matchMode: TagMatchMode = "all", kind: KindFilter = "all", inside?: Inside): boolean {
  if (!matchesKind(asset, kind)) return false;
  if (view === "untagged" && (asset.tags.length > 0 || asset.metadataState === "blocked")) return false;
  if (view === "attention" && asset.status !== "missing" && asset.status !== "warning" && asset.metadataState !== "blocked") return false;
  // A hand-edited sidecar can hold a tag with spaces or capitals; the query holds it trimmed and lowercased.
  const tags = asset.tags.map((tag) => tag.trim().toLowerCase());
  const required = query.requiredTags.length === 0 || (matchMode === "any"
    ? query.requiredTags.some((tag) => hasQueryTag(tags, tag))
    : query.requiredTags.every((tag) => hasQueryTag(tags, tag)));
  return required &&
    query.excludedTags.every((tag) => !hasQueryTag(tags, tag)) &&
    matchesWords(asset, queryWords(query), inside);
}

/** One for all comparisons: `localeCompare` with options builds a new one each time, which takes 20 times as long. */
const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const compareText = byText.compare;

export function sortAssets(assets: Asset[], key: SortKey, direction: SortDirection): Asset[] {
  const text = (asset: Asset): string => {
    switch (key) {
      case "name": return asset.name;
      case "tags": return asset.tags.join(" ");
      case "type": return asset.kind === "folder" ? "folder" : asset.extension ?? "file";
      case "path": return asset.relativePath;
      case "modified": return asset.modifiedAt ?? "";
      case "size": return String(asset.sizeBytes ?? -1).padStart(16, "0");
      case "status": return asset.status;
    }
  };
  return [...assets].sort((a, b) => {
    // Folders always lead the catalog, then files; the chosen key orders each group.
    const folderOrder = Number(a.kind !== "folder") - Number(b.kind !== "folder");
    if (folderOrder !== 0) return folderOrder;
    return direction === "asc"
      ? byText.compare(text(a), text(b))
      : byText.compare(text(b), text(a));
  });
}

export function formatSize(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** A length or place in a video, such as 4:05 or 1:02:03. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

export function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
}

/** Whether this item's tags and notes can be changed at all. */
export function canEditTags(asset: Asset): boolean {
  return asset.status !== "missing" && asset.metadataState !== "blocked" && Boolean(asset.metadataRevision);
}
