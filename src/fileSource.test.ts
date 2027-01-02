import { describe, expect, it } from "vitest";
import { downloadedFrom } from "./fileSource";

describe("downloadedFrom", () => {
  it("prefers the page to the file", () => {
    expect(downloadedFrom({ page: "https://www.example.com/thing/1", file: "https://cdn.example.com/a.zip?key=1" })).toEqual({ url: "https://www.example.com/thing/1", site: "example.com" });
    expect(downloadedFrom({ page: null, file: "https://cdn.example.com/a.zip" })).toEqual({ url: "https://cdn.example.com/a.zip", site: "cdn.example.com" });
  });

  it("gives nothing without an address that may be opened", () => {
    expect(downloadedFrom(null)).toBeNull();
    expect(downloadedFrom({ page: null, file: null })).toBeNull();
    expect(downloadedFrom({ page: "https://me:secret@example.com/", file: "nonsense" })).toBeNull();
  });
});
