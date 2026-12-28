import { expect, it } from "vitest";
import { insideLabel, subtitleFileNames, subtitleLabel, unshownSubtitles } from "./subtitles";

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

it("files that would look the same say their format", () => {
  const names = (...files: [string, "srt" | "vtt" | "ass" | "ssa"][]) => subtitleFileNames(files.map(([label, format]) => ({ label, format })));
  expect(names(["en", "srt"], ["en", "ass"], ["vi", "ass"])).toEqual(["English (SRT)", "English (ASS)", "Vietnamese"]);
  expect(names(["", "vtt"], ["", "ssa"], ["en.forced", "srt"], ["eng.forced", "ass"])).toEqual(["Subtitles (VTT)", "Subtitles (SSA)", "English (forced, SRT)", "English (forced, ASS)"]);
  // The format wouldn't tell these apart.
  expect(names(["en", "srt"], ["eng", "srt"])).toEqual(["English", "English"]);
});
