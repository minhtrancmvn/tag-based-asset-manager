import { expect, it } from "vitest";
import { subtitleLabel } from "./subtitles";

it("names languages and leaves other labels as written", () => {
  expect(subtitleLabel("")).toBe("Subtitles");
  expect(subtitleLabel("en")).toBe("English");
  expect(subtitleLabel("vi")).toBe("Vietnamese");
  expect(subtitleLabel("pt_BR")).toBe("Brazilian Portuguese");
  expect(subtitleLabel("en.forced")).toBe("English (forced)");
  expect(subtitleLabel("Director notes")).toBe("Director notes");
  expect(subtitleLabel("zzz")).toBe("zzz");
});
