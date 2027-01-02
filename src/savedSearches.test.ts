import { describe, expect, it } from "vitest";
import { defaultFilters, describeFilters, deserializeFilters, findsOnlyPaths, hasPathText, migratePathText, serializeFilters } from "./savedSearches";

describe("saved-search filter serialization", () => {
  it("round trips query, view, ANY and folder filtering", () => {
    const filters = { query: 'category:animal -status:printed "猫"', view: "untagged" as const, matchMode: "any" as const, kind: "folder" as const };
    expect(deserializeFilters(serializeFilters(filters))).toEqual(filters);
  });
  it("keeps quoted whitespace and case intact", () => {
    const filters = { ...defaultFilters, query: '  "Flexi Dragon"   CATEGORY:Animal ' };
    expect(deserializeFilters(serializeFilters(filters)).query).toBe(filters.query);
  });
  it.each([
    "{broken", "null", "[]", '{}',
    '{"query":4,"view":"all","matchMode":"all","kind":"all"}',
    '{"query":"","view":"invalid","matchMode":"all","kind":"all"}',
    '{"query":"","view":"all","matchMode":"every","kind":"all"}',
    '{"query":"","view":"all","matchMode":"all","kind":"unknown"}',
    '{"query":"","view":["all"],"matchMode":"all","kind":"all"}',
    '{"query":"","view":"all","matchMode":["any"],"kind":"all"}',
  ])("rejects invalid filters %s", (value) => expect(() => deserializeFilters(value)).toThrow());
});

describe("saved searches with folder path text", () => {
  it("finds quoted text that names a folder path", () => {
    expect(hasPathText('"Models/Gear" favorite')).toBe(true);
    expect(hasPathText('"Models\\Gear"')).toBe(true);
    expect(hasPathText('"Gear" favorite material:pla/petg')).toBe(false);
    expect(hasPathText("favorite")).toBe(false);
  });

  it("keeps the last path segment, the only part a name can hold, and every tag", () => {
    expect(migratePathText('favorite "Models/Gear" -status:printed')).toBe('favorite -status:printed "Gear"');
    expect(migratePathText('"Models/Big Gears/" "flexi"')).toBe('"Big Gears flexi"');
    expect(migratePathText('"Models/" favorite')).toBe('favorite "Models"');
    expect(migratePathText('"/" favorite')).toBe("favorite");
    expect(migratePathText("favorite")).toBe("favorite");
  });
});

it("names a whole group of tags", () => {
  expect(describeFilters({ ...defaultFilters, query: "red status: -material:" })).toBe("tags red, any status tag, no material tag");
});

it("describes filters in one line, without those that let everything through", () => {
  expect(describeFilters(defaultFilters)).toBe("no filters");
  expect(describeFilters({ query: 'red -status:done blue "big gear"', view: "untagged", matchMode: "any", kind: "file" })).toBe("tags red, blue, not status:done; any of the tags; text “big gear”; untagged only; files only");
});

it("takes text with a slash for a folder path only when nothing in the library holds it", () => {
  const item = (notes?: string) => ({ id: "a", name: "gear.stl", relativePath: "Models/gear.stl", kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1, tags: [], status: "untagged", notes }) as const;
  const assets = (notes?: string) => [{ ...item(notes), tags: [] as string[] }];
  expect(findsOnlyPaths('red "0.2/0.4"', assets("nozzle 0.2/0.4"))).toBe(false);
  expect(findsOnlyPaths('red "0.2/0.4"', assets())).toBe(true);
  expect(findsOnlyPaths('"Models/gear"', assets("petg"))).toBe(true);
  expect(findsOnlyPaths('"gear"', assets())).toBe(false);
});
