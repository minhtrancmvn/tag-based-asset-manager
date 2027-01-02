import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { addExcludedTag, addRequiredTag, formatDuration, formatSize, insideOfPaths, isGroupQueryTag, isQueryTag, matchesAsset, matchesWords, notesExcerpt, parseQuery, queryNameText, removeExcludedTag, removeRequiredTag, searchExcerpt, sortAssets, tagGroup, tokenizeQuery, withNameText } from "./catalog";
import type { CatalogQuery, QueryToken } from "./catalog";
import type { Asset } from "./types";
import { mockAssets } from "./data/mockAssets";

describe("adding a tag filter", () => {
  it("appends a tag the query does not yet require", () => {
    expect(addRequiredTag("", "favorite")).toBe("favorite");
    expect(addRequiredTag("  category:animal  ", "favorite")).toBe("category:animal favorite");
  });
  it("leaves the query unchanged when it already requires the tag, in any case", () => {
    expect(addRequiredTag("favorite", "favorite")).toBe("favorite");
    expect(addRequiredTag("Favorite status:printed", "favorite")).toBe("Favorite status:printed");
    expect(addRequiredTag("favorite ", "favorite")).toBe("favorite ");
  });
  it("replaces an exclusion of the same tag instead of adding a contradiction", () => {
    expect(addRequiredTag("-favorite", "favorite")).toBe("favorite");
    expect(addRequiredTag("category:animal -favorite \"Flexi  Dragon\"", "favorite")).toBe("category:animal \"Flexi  Dragon\" favorite");
    expect(parseQuery(addRequiredTag("-status:printed status:queued", "status:printed"))).toEqual({ requiredTags: ["status:queued", "status:printed"], excludedTags: [], text: [] });
  });
  it("never treats quoted path text as the tag", () => {
    expect(addRequiredTag('"favorite"', "favorite")).toBe('"favorite" favorite');
  });
});

describe("query parsing", () => {
  it("parses required tags and NOT tags", () => {
    expect(parseQuery("category:animal style:flexi -status:printed")).toEqual({ requiredTags: ["category:animal", "style:flexi"], excludedTags: ["status:printed"], text: [] });
  });
  it("uses quoted phrases for case-insensitive filename search", () => {
    expect(parseQuery('"Flexi Dragon"')).toEqual({ requiredTags: [], excludedTags: [], text: ["flexi dragon"] });
  });
  it("uses smart double quotes for filename search", () => {
    expect(parseQuery("“Flexi Dragon”")).toEqual({ requiredTags: [], excludedTags: [], text: ["flexi dragon"] });
  });
  it("uses a smart opening quote with an ASCII closing quote", () => {
    expect(parseQuery('“Flexi Dragon"')).toEqual({ requiredTags: [], excludedTags: [], text: ["flexi dragon"] });
  });
  it("uses an ASCII opening quote with a smart closing quote", () => {
    expect(parseQuery('"Flexi Dragon”')).toEqual({ requiredTags: [], excludedTags: [], text: ["flexi dragon"] });
  });
  it("keeps tags and exclusions separate from smart-quoted phrases", () => {
    expect(parseQuery("category:animal “Flexi Dragon” -status:printed")).toEqual({ requiredTags: ["category:animal"], excludedTags: ["status:printed"], text: ["flexi dragon"] });
  });
  it("keeps consecutive mixed-quoted phrases separate", () => {
    expect(parseQuery('"Flexi Dragon” "Fox Pendant”')).toEqual({ requiredTags: [], excludedTags: [], text: ["flexi dragon", "fox pendant"] });
  });
  it("keeps consecutive phrases separate when the next opening quote is smart", () => {
    expect(parseQuery('"Flexi Dragon” “Fox Pendant"')).toEqual({ requiredTags: [], excludedTags: [], text: ["flexi dragon", "fox pendant"] });
  });
  it("keeps tags between mixed-quoted phrases separate", () => {
    expect(parseQuery('"Flexi Dragon” favorite -status:printed “Fox Pendant"')).toEqual({ requiredTags: ["favorite"], excludedTags: ["status:printed"], text: ["flexi dragon", "fox pendant"] });
  });
  it("preserves smart quotes inside an ASCII-quoted filename", () => {
    expect(parseQuery('"The “Fox” Model"')).toEqual({ requiredTags: [], excludedTags: [], text: ["the “fox” model"] });
  });
  it("preserves multiple smart-quoted names inside an ASCII-quoted filename", () => {
    expect(parseQuery('"The “Fox” and “Dog” Model"')).toEqual({ requiredTags: [], excludedTags: [], text: ["the “fox” and “dog” model"] });
  });
  it("preserves closing punctuation before paired smart quotes in an ASCII phrase", () => {
    expect(parseQuery('"3” “Fox” Model"')).toEqual({ requiredTags: [], excludedTags: [], text: ["3” “fox” model"] });
  });
  it("bounds work for many unmatched smart opening quotes", () => {
    const now = performance.now();
    const parsed = parseQuery("“a ".repeat(30000));
    expect(parsed.requiredTags).toHaveLength(30000);
    expect(performance.now() - now).toBeLessThan(500);
  });
  it("preserves a literal smart opening quote inside an ASCII-quoted filename", () => {
    expect(parseQuery('"The “Fox Model"')).toEqual({ requiredTags: [], excludedTags: [], text: ["the “fox model"] });
  });
  it("preserves a literal smart closing quote inside an ASCII-quoted filename", () => {
    expect(parseQuery('"Size 3” Model"')).toEqual({ requiredTags: [], excludedTags: [], text: ["size 3” model"] });
  });
  it("preserves an ASCII phrase adjacent to a tag", () => {
    expect(parseQuery('"Flexi Dragon"favorite')).toEqual({ requiredTags: ["favorite"], excludedTags: [], text: ["flexi dragon"] });
  });
  it("preserves literal smart punctuation in an ASCII phrase adjacent to a tag", () => {
    expect(parseQuery('"Size 3” Model"favorite')).toEqual({ requiredTags: ["favorite"], excludedTags: [], text: ["size 3” model"] });
  });
  it("preserves smart punctuation inside unquoted tags", () => {
    expect(parseQuery("size:3” owner:artist’s -label:6”")).toEqual({ requiredTags: ["size:3”", "owner:artist’s"], excludedTags: ["label:6”"], text: [] });
  });
  it("does not introduce negative text search for smart quotes", () => {
    expect(parseQuery("-“Flexi Dragon”")).toEqual({ requiredTags: [], excludedTags: [], text: ["-“flexi dragon”"] });
  });
  it("trims whitespace and normalizes case", () => {
    expect(parseQuery("  CATEGORY:Animal   -STATUS:Printed  ")).toEqual({ requiredTags: ["category:animal"], excludedTags: ["status:printed"], text: [] });
  });
  it("treats unprefixed plain tokens as required tags", () => {
    expect(parseQuery("Favorite")).toEqual({ requiredTags: ["favorite"], excludedTags: [], text: [] });
  });
});

interface QueryFixtureCase {
  id: string;
  query: string;
}

const queryFixture = JSON.parse(readFileSync(resolve(import.meta.dirname, "../fixtures/tag-rename-queries.json"), "utf8")) as { cases: QueryFixtureCase[] };

// Independent of catalog.ts: rebuild a CatalogQuery purely from token roles and text.
const plain = (text: string): string => text.replace(/\\([\s\\])/g, "$1").trim().toLowerCase();
function queryFromTokens(tokens: QueryToken[]): CatalogQuery {
  const query: CatalogQuery = { requiredTags: [], excludedTags: [], text: [] };
  for (const token of tokens) {
    if (token.role === "required") query.requiredTags.push(plain(token.text));
    else if (token.role === "excluded") {
      const tag = plain(token.text.slice(1));
      if (tag) query.excludedTags.push(tag);
    } else if (token.role === "phrase") {
      const phrase = token.text.slice(1, -1).trim().toLowerCase();
      if (phrase) query.text.push(phrase);
    } else query.text.push(token.text.toLowerCase());
  }
  return query;
}

function reconstruct(input: string, tokens: QueryToken[]): { rebuilt: string; gaps: string[] } {
  let cursor = 0;
  let rebuilt = "";
  const gaps: string[] = [];
  for (const token of tokens) {
    gaps.push(input.slice(cursor, token.start));
    rebuilt += input.slice(cursor, token.start) + token.text;
    cursor = token.end;
  }
  gaps.push(input.slice(cursor));
  rebuilt += input.slice(cursor);
  return { rebuilt, gaps };
}

const spanInputs: string[] = [
  "",
  "   ",
  "category:animal style:flexi -status:printed",
  '"Flexi Dragon" -"Flexi Dragon" tag',
  "“Flexi Dragon” -“Flexi Dragon” tag",
  '“Flexi Dragon" "Flexi Dragon” tag',
  '"a “b” c" d:e',
  "“a \"b\" c” d:e",
  "size:3” owner:artist’s -label:6”",
  '"unclosed phrase',
  "-",
  '"',
  '-"',
  " \t\n\u00a0\ufeff status:a\u2028-status:b\u3000",
  "status:a\u0085status:b",
  "households:desk\\ clamp -a\\ b \\ \\",
  ...queryFixture.cases.map((fixtureCase) => fixtureCase.query),
];

describe("query tokenization", () => {
  it("reports ordered spans, exact text and roles", () => {
    const input = '  status:a  -Color:Red "Flexi Dragon"  -"no thanks" ';
    expect(tokenizeQuery(input)).toEqual([
      { start: 2, end: 10, text: "status:a", role: "required" },
      { start: 12, end: 22, text: "-Color:Red", role: "excluded" },
      { start: 23, end: 37, text: '"Flexi Dragon"', role: "phrase" },
      { start: 39, end: 51, text: '-"no thanks"', role: "negative-text" },
    ]);
  });
  it("returns no tokens for empty or whitespace-only input", () => {
    expect(tokenizeQuery("")).toEqual([]);
    expect(tokenizeQuery(" \t\n\u00a0\ufeff")).toEqual([]);
  });
  it("classifies smart-quoted phrases and negative smart-quoted text", () => {
    expect(tokenizeQuery("“a b” -“c d”").map((token) => token.role)).toEqual(["phrase", "negative-text"]);
  });
  it("keeps an unclosed quote as a tag token", () => {
    expect(tokenizeQuery('status:a "status:b')).toEqual([
      { start: 0, end: 8, text: "status:a", role: "required" },
      { start: 9, end: 18, text: '"status:b', role: "required" },
    ]);
  });
  it("treats U+FEFF as a separator but U+0085 as part of a token", () => {
    expect(tokenizeQuery("a\ufeffb").map((token) => token.text)).toEqual(["a", "b"]);
    expect(tokenizeQuery("a\u0085b").map((token) => token.text)).toEqual(["a\u0085b"]);
  });
  it("covers at least the shared query fixtures", () => {
    expect(queryFixture.cases.length).toBeGreaterThan(40);
  });
  it.each(spanInputs.map((input, index) => [index, JSON.stringify(input), input] as const))("spans reconstruct the input exactly for input %i %s", (_index, _label, input) => {
    const tokens = tokenizeQuery(input);
    const { rebuilt, gaps } = reconstruct(input, tokens);
    expect(rebuilt).toBe(input);
    for (const gap of gaps) expect(gap).toMatch(/^\s*$/);
    let previousEnd = 0;
    for (const token of tokens) {
      expect(token.start).toBeGreaterThanOrEqual(previousEnd);
      expect(token.end).toBeGreaterThan(token.start);
      expect(input.slice(token.start, token.end)).toBe(token.text);
      expect(token.text).not.toBe("");
      previousEnd = token.end;
    }
  });
  it.each(spanInputs.map((input, index) => [index, JSON.stringify(input), input] as const))("roles match parseQuery classification for input %i %s", (_index, _label, input) => {
    expect(queryFromTokens(tokenizeQuery(input))).toEqual(parseQuery(input));
  });
});

describe("mock catalog filtering", () => {
  it("requires all tags while excluding printed assets", () => {
    const query = parseQuery("category:animal style:flexi -status:printed");
    expect(mockAssets.filter((asset) => matchesAsset(asset, query, "all")).map((asset) => asset.id)).toEqual(["a5", "a15"]);
  });
  it("matches quoted path text case insensitively", () => {
    expect(mockAssets.filter((asset) => matchesAsset(asset, parseQuery('"FLEXI DRAGON"'), "all")).map((asset) => asset.id)).toEqual(["a2"]);
  });
  it("ANY requires at least one required tag but still excludes NOT tags", () => {
    const query = parseQuery("category:animal theme:fantasy -status:printed");
    expect(mockAssets.filter((asset) => matchesAsset(asset, query, "all", "any", "file")).map((asset) => asset.id)).toEqual(["a5", "a6", "a8", "a12", "a15", "a16"]);
  });
  it("ANY keeps a smart-quoted phrase required", () => {
    const query = parseQuery('category:animal theme:fantasy “Fox Pendant" -status:printed');
    expect(mockAssets.filter((asset) => matchesAsset(asset, query, "all", "any", "file")).map((asset) => asset.id)).toEqual(["a6"]);
  });
  it("ANY rejects nonmatching smart-quoted text despite a matching tag", () => {
    const query = parseQuery('category:animal “Missing Phrase"');
    expect(mockAssets.filter((asset) => matchesAsset(asset, query, "all", "any", "file")).map((asset) => asset.id)).toEqual([]);
  });
  it("ANY with no required tags matches all kinds and keeps text required", () => {
    // Search text matches names, not the Animals folder the items sit in.
    expect(mockAssets.filter((asset) => matchesAsset(asset, parseQuery('"animals" -status:printed'), "all", "any", "file"))).toEqual([]);
    const query = parseQuery('"octopus" -status:printed');
    expect(mockAssets.filter((asset) => matchesAsset(asset, query, "all", "any", "file")).map((asset) => asset.id)).toEqual(["a5", "a12"]);
  });
  it("filters folders independently from required tags", () => {
    expect(mockAssets.filter((asset) => matchesAsset(asset, parseQuery(""), "all", "all", "folder")).map((asset) => asset.id)).toEqual(["a1", "a4", "a7", "a9", "a14"]);
  });
  it("shows only untagged rows", () => {
    expect(mockAssets.filter((asset) => matchesAsset(asset, parseQuery(""), "untagged")).map((asset) => asset.id)).toEqual(["a7", "a11", "a14"]);
  });
  it("does not classify blocked metadata as untagged", () => {
    const blocked = { ...mockAssets[6], metadataState: "blocked" as const, status: "warning" as const };
    expect(matchesAsset(blocked, parseQuery(""), "untagged")).toBe(false);
    expect(matchesAsset(blocked, parseQuery(""), "attention")).toBe(true);
  });
  it("shows stale metadata reference in needs attention", () => {
    expect(mockAssets.filter((asset) => matchesAsset(asset, parseQuery(""), "attention")).map((asset) => asset.id)).toEqual(["a16"]);
  });
});

describe("tag grouping", () => {
  it.each([
    ["category:animal", "category"], ["style:flexi", "style"], ["theme:fantasy", "theme"],
    ["status:printed", "status"], ["material:pla", "material"], ["favorite", "favorite"],
    ["oole:identity", "oole"], ["oole:identity:brand", "oole"], ["MATERIAL:pla", "material"],
    ["other:custom", "other"], ["chất-liệu:nhựa", "chất-liệu"],
  ])("classifies %s as %s", (tag, group) => expect(tagGroup(tag)).toBe(group));
});

describe("sorting and formatting", () => {
  it("sorts by name without changing input", () => {
    const original = mockAssets.map((asset) => asset.id);
    const sorted = sortAssets(mockAssets, "name", "asc");
    expect(sorted[0].name).toBe("Animals");
    expect(mockAssets.map((asset) => asset.id)).toEqual(original);
  });
  it("lists every folder before files for both directions", () => {
    for (const direction of ["asc", "desc"] as const) {
      for (const key of ["name", "tags", "type", "path", "modified", "size", "status"] as const) {
        const sorted = sortAssets(mockAssets, key, direction);
        const firstFile = sorted.findIndex((asset) => asset.kind === "file");
        expect(sorted.slice(0, firstFile).every((asset) => asset.kind === "folder")).toBe(true);
        expect(sorted.slice(firstFile).every((asset) => asset.kind === "file")).toBe(true);
      }
    }
  });
  it("sorts numeric sizes and keeps empty sizes first ascending", () => {
    const sorted = sortAssets(mockAssets, "size", "asc");
    expect(sorted[0].sizeBytes).toBeNull();
    expect(sorted[sorted.length - 1]?.name).toBe("Fox in motion.zip");
  });
  it.each([[null, "—"], [0, "0 B"], [512, "512 B"], [1536, "1.5 KB"], [1572864, "1.5 MB"], [1024 ** 3 * 1.5, "1.5 GB"]])("formats size %s", (bytes, expected) => {
    expect(formatSize(bytes as number | null)).toBe(expected);
  });
});

describe("tags with spaces", () => {
  const spaced = "households:desk clamp";
  const row = (tags: string[]): Asset => ({ ...mockAssets[0]!, tags });

  it("requires the whole tag, not its first word", () => {
    const query = parseQuery(addRequiredTag("", spaced));
    expect(query).toEqual({ requiredTags: [spaced], excludedTags: [], text: [] });
    expect(matchesAsset(row([spaced]), query, "all")).toBe(true);
    expect(matchesAsset(row(["households:desk"]), query, "all")).toBe(false);
  });
  it("excludes the whole tag", () => {
    expect(parseQuery(addExcludedTag("favorite", spaced))).toEqual({ requiredTags: ["favorite"], excludedTags: [spaced], text: [] });
  });
  it("switches between requiring, excluding and neither", () => {
    const required = addRequiredTag("favorite", "Desk Clamp");
    expect(addRequiredTag(required, "desk clamp")).toBe(required);
    const excluded = addExcludedTag(required, "desk clamp");
    expect(parseQuery(excluded)).toEqual({ requiredTags: ["favorite"], excludedTags: ["desk clamp"], text: [] });
    expect(removeExcludedTag(excluded, "desk clamp")).toBe("favorite");
    expect(removeRequiredTag(required, "desk clamp")).toBe("favorite");
  });
  it("keeps the tag beside name text", () => {
    const query = withNameText(addRequiredTag("", spaced), "big clamp");
    expect(parseQuery(query)).toEqual({ requiredTags: [spaced], excludedTags: [], text: ["big clamp"] });
    expect(queryNameText(query)).toBe("big clamp");
  });
  it.each(["a b", "a  b", "a\u00a0b", "a\tb", "a\\b", "a\\", "a\\ b", "a \\b", "a\\\\ b", 'a "b"', "a -b"])("round trips %j between other tags", (tag) => {
    expect(parseQuery(addRequiredTag(addRequiredTag("", tag), "last")).requiredTags).toEqual([tag, "last"]);
    expect(parseQuery(`${addExcludedTag("", tag)} last`)).toEqual({ requiredTags: ["last"], excludedTags: [tag], text: [] });
  });
  it("reads a backslash inside a word as before", () => {
    expect(parseQuery("a\\b -c\\d")).toEqual({ requiredTags: ["a\\b"], excludedTags: ["c\\d"], text: [] });
    expect(parseQuery('"C:\\ x" tag')).toEqual({ requiredTags: ["tag"], excludedTags: [], text: ["c:\\ x"] });
  });
});

describe("removeRequiredTag", () => {
  it("removes the required tag and keeps the other tokens in order", () => {
    expect(removeRequiredTag("material:pla favorite status:printed", "favorite")).toBe("material:pla status:printed");
  });

  it("matches the tag ignoring case and removes every required copy", () => {
    expect(removeRequiredTag("Favorite material:pla FAVORITE", "favorite")).toBe("material:pla");
  });

  it("leaves exclusions and quoted path text alone", () => {
    expect(removeRequiredTag('-favorite "favorite" favorite', "favorite")).toBe('-favorite "favorite"');
  });

  it("returns the input unchanged when the tag isn't required", () => {
    expect(removeRequiredTag("material:pla  -favorite", "favorite")).toBe("material:pla  -favorite");
    expect(removeRequiredTag("material:pla", "")).toBe("material:pla");
  });

  it("returns an empty query when the tag was the only token", () => {
    expect(removeRequiredTag(" favorite ", "favorite")).toBe("");
  });

  it("undoes addRequiredTag", () => {
    const start = 'material:pla "Flexi Dragon"';
    expect(removeRequiredTag(addRequiredTag(start, "favorite"), "favorite")).toBe(start);
  });
});

describe("name search", () => {
  const asset = (name: string, relativePath: string) => ({ ...mockAssets[0]!, name, relativePath, tags: [] });
  const text = (input: string) => parseQuery(input);

  it("requires every word in the item's name, in any order and ignoring case", () => {
    expect(matchesAsset(asset("Big Flexi Dragon.stl", "Big Flexi Dragon.stl"), text('"dragon FLEXI"'), "all")).toBe(true);
    expect(matchesAsset(asset("Flexi Cat.stl", "Flexi Cat.stl"), text('"flexi dragon"'), "all")).toBe(false);
  });

  it("finds an accented name in either stored form", () => {
    const [composed, decomposed] = ["Café Rồng.stl".normalize("NFC"), "Café Rồng.stl".normalize("NFD")];
    for (const name of [composed, decomposed]) {
      for (const typed of ["café rồng".normalize("NFC"), "café rồng".normalize("NFD")]) {
        expect(matchesAsset(asset(name, name), text(`"${typed}"`), "all")).toBe(true);
      }
    }
  });

  it("matches a tag stored with spaces or capitals", () => {
    expect(matchesAsset({ ...asset("Gear.stl", "Gear.stl"), tags: [" Mixed:Case "] }, parseQuery("mixed:case"), "all")).toBe(true);
    expect(matchesAsset({ ...asset("Gear.stl", "Gear.stl"), tags: [" Mixed:Case "] }, parseQuery("-mixed:case"), "all")).toBe(false);
  });

  it("ignores the folders in the item's path", () => {
    expect(matchesAsset(asset("Dragon.stl", "Flexi/Dragon.stl"), text('"flexi"'), "all")).toBe(false);
    expect(matchesAsset(asset("Dragon.stl", "Flexi/Dragon.stl"), text('"dragon"'), "all")).toBe(true);
  });
});

describe("query name text", () => {
  it("reads the text of quoted tokens and leaves the tags out", () => {
    expect(queryNameText('favorite "flexi dragon" -status:printed')).toBe("flexi dragon");
    expect(queryNameText("favorite -status:printed")).toBe("");
    expect(queryNameText('"flexi" material:pla "dragon"')).toBe("flexi dragon");
    // Negative text is searched as literal text, so the box shows exactly what is searched.
    expect(queryNameText('-"no thanks"')).toBe('-"no thanks"');
    expect(parseQuery('-"no thanks"').text).toEqual(['-"no thanks"']);
  });

  it("keeps spaces while typing, so a second word can follow", () => {
    expect(queryNameText(withNameText("favorite", "flexi "))).toBe("flexi ");
    expect(tokenizeQuery(withNameText("favorite", "flexi ")).map((token) => token.role)).toEqual(["required", "phrase"]);
  });

  it("replaces the text and keeps every tag token in order", () => {
    expect(withNameText('favorite "old" -status:printed', "new words")).toBe('favorite -status:printed "new words"');
    expect(withNameText('favorite "old"', "")).toBe("favorite");
    expect(parseQuery(withNameText("favorite", "dragon")).requiredTags).toEqual(["favorite"]);
  });

  it("drops quote marks, which would end the text early", () => {
    expect(withNameText("", 'say "hi” “there')).toBe('"say hi there"');
  });
});

describe("tag exclusion", () => {
  it("excludes a tag and drops any requirement of it", () => {
    expect(addExcludedTag("favorite material:pla", "Favorite")).toBe("material:pla -favorite");
    expect(addExcludedTag("-favorite", "favorite")).toBe("-favorite");
    expect(addExcludedTag('"gear"', "favorite")).toBe('"gear" -favorite');
  });

  it("stops excluding a tag and leaves the rest alone", () => {
    expect(removeExcludedTag('material:pla -favorite "gear"', "favorite")).toBe('material:pla "gear"');
    expect(removeExcludedTag("material:pla", "favorite")).toBe("material:pla");
  });

  it("offers exclusion for every tag the query can hold", () => {
    expect(isQueryTag("status:printed")).toBe(true);
    expect(isQueryTag("two words")).toBe(true);
    expect(isQueryTag("-dash")).toBe(false);
    expect(isQueryTag('"quoted')).toBe(false);
    expect(isQueryTag("  ")).toBe(false);
  });
});

describe("formatDuration", () => {
  it.each([[5, "0:05"], [2530, "42:10"], [6900, "1:55:00"], [3599.6, "1:00:00"], [NaN, ""], [Infinity, ""]])("%s", (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });
});

describe("notes search", () => {
  const item = (notes?: string, tags: string[] = []) => ({ ...mockAssets[0]!, name: "Flexi Dragon.stl", relativePath: "Models/Flexi Dragon.stl", tags, notes });
  const finds = (query: string, notes?: string, tags?: string[]) => matchesAsset(item(notes, tags), parseQuery(query), "all");
  const line = (notes: string | undefined, ...words: string[]) => {
    const found = notesExcerpt(item(notes), words);
    return found && `${found.before}[${found.match}]${found.after}`;
  };

  it("finds each word in the name or in the notes", () => {
    expect(finds('"dragon petg"', "PETG,\nno supports")).toBe(true);
    expect(finds('"supports petg"', "PETG,\nno supports")).toBe(true);
    expect(finds('"dragon pla"', "PETG,\nno supports")).toBe(false);
    expect(finds('"petg"')).toBe(false);
    expect(finds('"models"', "PETG")).toBe(false);
  });

  it("finds an accented word in either stored form, together with tags", () => {
    for (const notes of ["Résumé".normalize("NFC"), "Résumé".normalize("NFD")]) {
      for (const typed of ["résumé".normalize("NFC"), "résumé".normalize("NFD")]) expect(finds(`done "${typed}"`, notes, ["done"])).toBe(true);
    }
    expect(finds('done "petg"', "petg")).toBe(false);
    expect(finds('-done "petg"', "petg", ["done"])).toBe(false);
  });

  it("shows the first word the name lacks, on one line", () => {
    expect(line("PETG, no\n\nsupports", "dragon", "petg")).toBe("[PETG], no supports");
    expect(line("Printed with\r\nPETG", "petg")).toBe("Printed with [PETG]");
    expect(line("a b", "dragon")).toBeNull();
    expect(line("a b")).toBeNull();
    expect(line(undefined, "petg")).toBeNull();
  });

  it("cuts long notes at whole words and never inside a character", () => {
    expect(line(`${"word ".repeat(50)}petg ${"more ".repeat(50)}`, "petg")).toMatch(/^… word word \[petg\]( more){32}…$/);
    expect(line(`${"x".repeat(50)}petg`, "petg")).toBe(`…${"x".repeat(14)}[petg]`);
    for (const pad of ["", "x"]) {
      const text = line(`${"😀".repeat(50)}${pad}petg${pad}${"😀".repeat(200)}`, "petg")!;
      // `encodeURIComponent` refuses half of a character.
      expect(() => encodeURIComponent(text)).not.toThrow();
    }
  });

  it("starts with the found word when asked to", () => {
    expect(notesExcerpt(item("Printed in PETG, slowly"), ["petg"], 0)).toEqual({ before: "…", match: "PETG", after: ", slowly" });
    expect(notesExcerpt(item("PETG, slowly"), ["petg"], 0)).toEqual({ before: "", match: "PETG", after: ", slowly" });
  });

  it("marks the right place after a letter that gets longer in lower case", () => {
    expect(line("İİİ petg", "petg")).toBe("İİİ [petg]");
  });
});

describe("a whole group of tags in a query", () => {
  const item = (...tags: string[]): Asset => ({ ...mockAssets[0]!, tags });
  const matches = (asset: Asset, query: string, mode: "all" | "any" = "all") => matchesAsset(asset, parseQuery(query), "all", mode);
  it("asks for any tag of the group, or for none of them", () => {
    expect(matches(item(" Status:Printed "), "status:")).toBe(true);
    expect(matches(item("status", "mystatus:x"), "status:")).toBe(false);
    expect(matches(item("status:printed"), "-status:")).toBe(false);
    expect(matches(item("status", "red"), "red -status:")).toBe(true);
    expect(matches(item("red"), "red status:")).toBe(false);
    expect(matches(item("red"), "red status:", "any")).toBe(true);
  });
  it("leaves every other tag exact", () => {
    expect(isGroupQueryTag("status:printed")).toBe(false);
    expect(isGroupQueryTag(":")).toBe(false);
    expect(matches(item("status:printed"), "status:print")).toBe(false);
  });
});

describe("paths inside a ZIP file", () => {
  const zip = (name: string, notes?: string) => ({ ...mockAssets[0]!, name, relativePath: name, tags: [], notes });
  const inside = insideOfPaths(["Dragon/left wing.stl", "Lamp/base.stl", "Fl\u0075\u0308gel/Teil 1.3mf", "odd\nname.stl"]);

  it("match when one path holds every word that the name and notes lack", () => {
    const found = (words: string[], notes?: string) => matchesWords(zip("Pack.zip", notes), words, inside);
    expect(found(["dragon", "wing"])).toBe(true);
    expect(found(["dragon", "base"])).toBe(false);
    expect(found(["pack", "base"])).toBe(true);
    expect(found(["petg", "base"], "Printed in PETG")).toBe(true);
    expect(found(["fl\u00fcgel"])).toBe(true);
    expect(found(["odd", "name"])).toBe(true);
    expect(matchesWords(zip("Pack.zip"), ["dragon"])).toBe(false);
  });

  it("are shown from the part that holds the first word", () => {
    const shown = (words: string[], notes?: string) => searchExcerpt(zip("Pack.zip", notes), words, inside);
    expect(shown(["dragon", "wing"])).toEqual({ where: "zip", before: "", match: "Dragon", after: "/left wing.stl" });
    expect(shown(["pack", "wing"])).toEqual({ where: "zip", before: "left ", match: "wing", after: ".stl" });
    expect(shown(["petg"], "PETG")?.where).toBe("notes");
    expect(shown(["pack"])).toBeNull();
    expect(shown(["dragon", "base"])).toBeNull();
  });
});
