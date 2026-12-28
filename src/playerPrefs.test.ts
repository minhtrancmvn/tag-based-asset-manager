import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { PlayerPrefs } from "./playerPrefs";
import { languageTag } from "./subtitles";
import type { SoundTrack } from "./videoSource";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn() }));

// The same object the native tests read, so neither side can change its shape alone.
const saved: PlayerPrefs = JSON.parse(readFileSync("fixtures/player-prefs.json", "utf8"));
const { fileLanguage, insideLanguage, soundAfterChoice, startSound, startSubtitles, subtitlesAfterChoice } = await import("./playerPrefs");

describe("language codes", () => {
  it.each([
    ["en", "en"], ["eng", "en"], ["ENG", "en"], ["en-US", "en-US"], ["en_us", "en-US"], ["ger", "de"], ["deu", "de"], ["vie", "vi"], ["chi", "zh"], ["zh-Hant", "zh-Hant"],
    ["", null], ["und", null], ["mul", null], ["zxx", null], ["director", null], ["forced", null], ["../x", null], ["12", null],
  ])("%s is %s", (code, tag) => expect(languageTag(code)).toBe(tag));
});

describe("the sound to start with", () => {
  const sound = (language: string): SoundTrack => ({ title: "", language, format: "AAC", mimeType: "audio/mp4", preferred: false });
  const film = (languages: string[], first: number, plays = languages.map((_, index) => index)) => ({ sounds: languages.map(sound), offered: { choices: plays.map((index) => ({ index, name: "" })), first, unplayable: null } });

  it.each<[string, string[], number, string | null, number]>([
    ["the film's own when nothing is remembered", ["eng", "vie"], 0, null, 0],
    ["the remembered language, however it is written", ["eng", "vie"], 0, "vi", 1],
    ["the film's own when it lacks the language", ["eng", "fra"], 1, "vi", 1],
    ["the film's own when that is in the language, not an earlier one", ["en", "vi", "en"], 2, "en", 2],
    ["the first of several", ["ja", "en", "en"], 0, "en", 1],
    ["the same region", ["en", "pt-PT", "pt-BR"], 0, "pt-BR", 2],
    ["another region when that is all there is", ["en", "pt-PT"], 0, "pt-BR", 1],
  ])("is %s", (_name, languages, first, wanted, expected) => {
    const { sounds, offered } = film(languages, first);
    expect(startSound(sounds, offered, wanted)).toBe(expected);
  });

  it("is never one that can't be played here", () => {
    const { sounds, offered } = film(["en", "vi", "vi"], 0, [0, 2]);
    expect(startSound(sounds, offered, "vi")).toBe(2);
    expect(startSound([], { choices: [], first: null, unplayable: null }, "vi")).toBeNull();
  });

  it("is remembered by language, and forgotten with the film's own track", () => {
    const { sounds, offered } = film(["eng", "vie", ""], 0);
    expect(soundAfterChoice(sounds, offered, 1, null)).toBe("vi");
    expect(soundAfterChoice(sounds, offered, 2, "fr")).toBe("fr");
    expect(soundAfterChoice(sounds, offered, 0, "vi")).toBeNull();
  });
});

describe("the subtitles to start with", () => {
  const files = (...labels: string[]) => labels.map((label) => fileLanguage({ label }));

  it.each<[string, string[], string | null, number]>([
    ["none when nothing is remembered", ["en"], null, -1],
    ["none in another language", ["en", ""], "vi", -1],
    ["the remembered language", ["en", "vie"], "vi", 1],
    ["the plain one", ["en.forced", "en"], "en", 1],
    ["the first with an addition when there is no plain one", ["vi", "en.sdh", "en.forced"], "en", 1],
    ["a file without a language only for such a file", ["en", ""], "", 1],
    ["never a file whose addition is no language", ["director"], "", -1],
  ])("are %s", (_name, labels, wanted, expected) => expect(startSubtitles(files(...labels), wanted)).toBe(expected));

  it("come from a file before the video itself, where a title can be an addition too", () => {
    const inside = [insideLanguage({ title: "SDH", language: "eng" }), insideLanguage({ title: "English", language: "eng" }), insideLanguage({ title: "", language: "" })];
    expect(startSubtitles(inside, "en")).toBe(1);
    expect(startSubtitles([...files("en"), ...inside], "en")).toBe(0);
    expect(startSubtitles(inside, "")).toBe(-1);
  });

  it("are remembered by language, and forgotten with Off", () => {
    expect(subtitlesAfterChoice(files("en.forced")[0]!, null)).toBe("en");
    expect(subtitlesAfterChoice(files("")[0]!, "en")).toBe("");
    expect(subtitlesAfterChoice(files("director")[0]!, "en")).toBe("en");
    expect(subtitlesAfterChoice(null, "en")).toBeNull();
  });
});

describe("keeping it for the next start", () => {
  let prefs: typeof import("./playerPrefs");
  const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "save_player_prefs").map(([, args]) => (args as { player: PlayerPrefs }).player);
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (command) => command === "load_player_prefs" ? saved : undefined);
    prefs = await import("./playerPrefs");
  });

  it("loads what was saved, and saves only changes, in order", async () => {
    await prefs.loadPlayerPrefs();
    expect(prefs.playerPrefs()).toEqual(saved);
    prefs.rememberLanguage({ sound: saved.sound });
    prefs.rememberLanguage({ sound: "en" });
    prefs.rememberLanguage({ subtitles: null });
    await vi.waitFor(() => expect(saves()).toEqual([{ ...saved, sound: "en" }, { sound: "en", subtitles: null }]));
  });

  it("keeps a choice made before the saved one arrives", async () => {
    const loading = prefs.loadPlayerPrefs();
    prefs.rememberLanguage({ sound: "fr" });
    await loading;
    expect(prefs.playerPrefs()).toEqual({ sound: "fr", subtitles: null });
  });

  it("goes on without a word when nothing can be read or written", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("no"));
    await prefs.loadPlayerPrefs();
    prefs.rememberLanguage({ sound: "fr" });
    prefs.rememberLanguage({ sound: "en" });
    await vi.waitFor(() => expect(saves()).toHaveLength(2));
    expect(prefs.playerPrefs().sound).toBe("en");
  });
});
