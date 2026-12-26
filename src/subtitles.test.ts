import { expect, it } from "vitest";
import { insideLabel, subtitleLabel, unshownSubtitles } from "./subtitles";

it("names languages and leaves other labels as written", () => {
  expect(subtitleLabel("")).toBe("Subtitles");
  expect(subtitleLabel("en")).toBe("English");
  expect(subtitleLabel("vi")).toBe("Vietnamese");
  expect(subtitleLabel("pt_BR")).toBe("Brazilian Portuguese");
  expect(subtitleLabel("en.forced")).toBe("English (forced)");
  expect(subtitleLabel("Director notes")).toBe("Director notes");
  expect(subtitleLabel("zzz")).toBe("zzz");
});

it("subtitles inside a video are named by language and title, or by their place", () => {
  const name = (title: string, language: string) => insideLabel({ number: 9, title, language }, 2);
  expect(name("SDH", "eng")).toBe("English (SDH)");
  expect(name("English for the deaf", "en")).toBe("English for the deaf");
  expect(name("", "vie")).toBe("Vietnamese");
  expect(name("Director", "")).toBe("Director");
  expect(name("", "")).toBe("Track 2");
  expect(["fre", "ger", "chi", "dut", "cze"].map((code) => name("", code))).toEqual(["French", "German", "Chinese", "Dutch", "Czech"]);
  expect(name("", "not a code")).toBe("not a code");
});

it("subtitles that can't be shown are counted", () => {
  expect(unshownSubtitles({ tracks: [], pictures: 0, unsupported: 0 })).toEqual([]);
  expect(unshownSubtitles({ tracks: [], pictures: 1, unsupported: 2 })).toEqual(["1 subtitle in this film is a picture and can't be shown here.", "2 subtitles in this film can't be shown here."]);
});
