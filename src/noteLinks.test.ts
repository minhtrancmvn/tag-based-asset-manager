import { describe, expect, it } from "vitest";
import { noteParts } from "./noteLinks";

const links = (notes: string) => noteParts(notes).filter((part) => part.url).map((part) => [part.text, part.url]);

describe("noteParts", () => {
  it("leaves a note without an address in one piece", () => {
    expect(noteParts("Print at 210 °C\nwww is not one")).toEqual([{ text: "Print at 210 °C\nwww is not one" }]);
    expect(noteParts("")).toEqual([]);
  });

  it("finds every address and keeps the text around it", () => {
    expect(noteParts("From https://example.com/thing:123,\nsee HTTP://Example.org")).toEqual([
      { text: "From " }, { text: "https://example.com/thing:123", url: "https://example.com/thing:123" }, { text: ",\nsee " }, { text: "HTTP://Example.org", url: "http://example.org/" },
    ]);
  });

  it.each([
    ["(https://example.com/a)", "https://example.com/a"],
    ["https://example.com/wiki/Cog_(part)", "https://example.com/wiki/Cog_(part)"],
    ["(see https://example.com/wiki/Cog_(part)).", "https://example.com/wiki/Cog_(part)"],
    ["“https://example.com/a?b=1”!", "https://example.com/a?b=1"],
    ["[title](https://example.com/a)", "https://example.com/a"],
    ["<https://example.com/a>", "https://example.com/a"],
  ])("leaves out the end of the sentence: %s", (notes, address) => {
    expect(links(notes)).toEqual([[address, address]]);
    expect(noteParts(notes).map((part) => part.text).join("")).toBe(notes);
  });

  it("makes no link of an address with a password or of another kind", () => {
    expect(links("https://me:secret@example.com file:///etc/hosts javascript:alert(1) https://")).toEqual([]);
  });

  it("gives the full address in the form that opens, so a lookalike name shows", () => {
    expect(links("https://exаmple.com/a")).toEqual([["https://exаmple.com/a", "https://xn--exmple-4nf.com/a"]]);
  });
});
