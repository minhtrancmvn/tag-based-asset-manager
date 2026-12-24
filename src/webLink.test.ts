import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { openWebLink, safeWebLink } from "./webLink";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));

describe("safeWebLink", () => {
  it("returns the full normalized address, with other alphabets in the host spelled out", () => {
    expect(safeWebLink("HTTPS://Example.com/a b")).toBe("https://example.com/a%20b");
    expect(safeWebLink("https://аpple.com/")).toBe("https://xn--pple-43d.com/");
  });
  it("refuses anything but a plain web address", () => {
    for (const address of ["", "spec.html", "/etc/passwd", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "mailto:a@example.com", "smb://server/x", "https://bank.com@evil.com/", `https://example.com/${"a".repeat(2048)}`]) expect(safeWebLink(address)).toBeNull();
  });
  it("opens through the native command", async () => {
    await openWebLink("https://example.com/");
    expect(invoke).toHaveBeenCalledWith("open_web_link", { url: "https://example.com/" });
  });
});
