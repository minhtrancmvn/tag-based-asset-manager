// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MAX_NOTES_LENGTH, renderReleaseNotes } from "./releaseNotes";

/** Parses the rendered HTML the way the dialog will, so tests check elements rather than strings. */
function rendered(markdown: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderReleaseNotes(markdown);
  return host;
}

describe("renderReleaseNotes", () => {
  it("renders the Markdown that GitHub release notes use", () => {
    const host = rendered("## What's Changed\n* feat(refresh): **background** refresh in `useLibrary`\n* fix: _one_ more\n\n**Full Changelog**: v0.8.1...v0.9.0");
    expect(host.querySelector("h2")?.textContent).toBe("What's Changed");
    expect([...host.querySelectorAll("ul > li")].map((li) => li.textContent)).toEqual(["feat(refresh): background refresh in useLibrary", "fix: one more"]);
    expect(host.querySelector("li strong")?.textContent).toBe("background");
    expect(host.querySelector("li code")?.textContent).toBe("useLibrary");
    expect(host.querySelector("li em")?.textContent).toBe("one");
    expect(host.textContent).not.toMatch(/##|\*\*|`/);
  });

  it("keeps single line breaks, as the plain-text notes did", () => {
    const host = rendered("Cleaner theme presets.\nFaster folder scans.");
    expect(host.querySelectorAll("br")).toHaveLength(1);
  });

  it("keeps link text but drops the link, so a click can't navigate the app window away", () => {
    const host = rendered("[Code signing policy](https://example.com/policy) and https://example.com/pull/23");
    expect(host.querySelector("a")).toBeNull();
    expect(host.textContent?.trim()).toBe("Code signing policy and https://example.com/pull/23");
  });

  it("removes scripts, event handlers, styles, frames, forms and images, keeping harmless text", () => {
    const host = rendered([
      "<script>alert('xss')</script>",
      '<p onclick="alert(1)" style="color:red" class="x" id="y">HTML paragraph</p>',
      '<img src="https://example.com/track.png" onerror="alert(1)">',
      '<iframe src="https://example.com"></iframe>',
      '<form action="https://example.com"><input name="q"></form>',
      "<style>body{display:none}</style>",
      '[x](javascript:alert(1))',
      "<!-- a comment -->",
    ].join("\n\n"));
    expect(host.querySelector("script, img, iframe, form, input, style, a")).toBeNull();
    const all = [...host.querySelectorAll("*")];
    expect(all.flatMap((element) => [...element.attributes].map((attribute) => attribute.name))).toEqual([]);
    expect(host.querySelector("p")?.textContent).toBe("HTML paragraph");
    expect(host.innerHTML).not.toMatch(/alert|javascript:|<!--/);
  });

  it("allows only formatting elements", () => {
    const host = rendered("# T\n\n> quote\n\n1. one\n\n---\n\n~~gone~~\n\n```\ncode block\n```\n\n<details><summary>s</summary>d</details>\n\n<table><tr><td>c</td></tr></table>");
    const tags = new Set([...host.querySelectorAll("*")].map((element) => element.tagName.toLowerCase()));
    for (const tag of tags) expect(["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "ul", "ol", "li", "strong", "em", "del", "code", "pre", "blockquote", "hr"]).toContain(tag);
    expect(host.textContent).toContain("code block");
    expect(host.textContent).toContain("c");
  });

  it("returns an empty string for empty notes", () => {
    expect(renderReleaseNotes("")).toBe("");
    expect(renderReleaseNotes("   \n")).toBe("");
  });

  it("cuts notes longer than the limit before parsing", () => {
    const host = rendered(`${"a".repeat(MAX_NOTES_LENGTH)}TAIL`);
    expect(host.textContent).not.toContain("TAIL");
    expect(host.textContent).toContain("…");
  });

  it("parses the input that hung marked 18.0.0 (GHSA-6v9c-7cg6-27q7)", () => {
    expect(() => renderReleaseNotes("\x09\x0b\n")).not.toThrow();
  });
});
