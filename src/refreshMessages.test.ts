import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FOLDER_UNAVAILABLE_NATIVE } from "./refreshMessages";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/refresh-messages.json", import.meta.url), "utf8")) as { folderUnavailable: string };

describe("refresh messages", () => {
  it("matches the native folder-unavailable message pinned in the fixture", () => {
    expect(FOLDER_UNAVAILABLE_NATIVE).toBe(fixture.folderUnavailable);
  });
});
