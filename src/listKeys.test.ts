import { describe, expect, it } from "vitest";
import { rangeIds, typedMatch } from "./listKeys";

const rows = ["Bolt", "Bracket", "Clip", "Đèn lồng", "bass"].map((name) => ({ id: name, name }));
const found = (from: number, typed: string) => typedMatch(rows, from, typed)?.name ?? null;

it("takes the rows between two, in either direction", () => {
  expect(rangeIds(rows, "Clip", "Bolt")).toEqual(["Bolt", "Bracket", "Clip"]);
  expect(rangeIds(rows, "Clip", "Clip")).toEqual(["Clip"]);
  expect(rangeIds(rows, "gone", "Bolt")).toEqual([]);
});

describe("typing a name", () => {
  it("goes to the next name with one letter, also typed again, and round to the top", () => {
    expect(found(-1, "b")).toBe("Bolt");
    expect(found(0, "b")).toBe("Bracket");
    expect(found(1, "bb")).toBe("bass");
    expect(found(4, "B")).toBe("Bolt");
  });
  it("stays on a name that still fits while more letters come", () => {
    expect(found(0, "bo")).toBe("Bolt");
    expect(found(0, "br")).toBe("Bracket");
    expect(found(0, "bx")).toBeNull();
  });
  it("finds accented names typed with or without accents", () => {
    for (const typed of ["den", "đèn", "ĐÈN", "đe\u0300n"]) expect(found(0, typed)).toBe("Đèn lồng");
  });
  it("finds nothing in an empty list", () => expect(typedMatch([], -1, "a")).toBeNull());
});
