// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { InsideSubtitles, Subtitles } from "../subtitles";
import type { SoundTrack } from "../videoSource";
import { playerPrefs, rememberLanguage } from "../playerPrefs";
import { forgetPlace, keepPlace, knownPlace, type Film } from "../watchPlace";
import { VideoPlayer } from "./VideoPlayer";

// Native writes the same shapes (`the_page_gets_the_shapes_in_the_fixture` in mkv_subtitles_tests.rs).
const { inside, loaded: [cues, tooLarge, stopped] } = JSON.parse(readFileSync(resolve("fixtures/inside-subtitles.json"), "utf8")) as { inside: Subtitles["inside"]; loaded: InsideSubtitles[] };
const nothingInside: Subtitles["inside"] = { tracks: [], pictures: 0, unsupported: 0 };

// jsdom has no media engine; these stand in for the parts of a video element the player calls.
const pause = vi.fn();
const load = vi.fn();

beforeEach(() => {
  rememberLanguage({ sound: null, subtitles: null });
  pause.mockReset();
  load.mockReset();
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: pause });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: load });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** Stands in for the text tracks jsdom lacks. `menu` is a choice in the player's own menu. */
function textTracks() {
  vi.stubGlobal("VTTCue", class { constructor(public startTime: number, public endTime: number, public text: string) {} });
  const tracks: { label: string; mode: string; cues: { text: string }[] }[] = [];
  const changed: (() => void)[] = [];
  Object.assign(tracks, { addEventListener: (_type: string, listener: () => void) => changed.push(listener) });
  Object.defineProperty(HTMLMediaElement.prototype, "textTracks", { configurable: true, get: () => tracks });
  Object.defineProperty(HTMLMediaElement.prototype, "addTextTrack", { configurable: true, value: (_kind: string, label: string) => {
    const track = { label, mode: "hidden", cues: [] as { text: string }[], addCue(cue: { text: string }) { this.cues.push(cue); } };
    tracks.push(track);
    return track;
  } });
  const menu = (index: number) => act(() => {
    tracks.forEach((track, at) => { track.mode = at === index ? "showing" : "disabled"; });
    changed.forEach((listener) => listener());
  });
  return { tracks, menu };
}

const url = "tam-media://localhost/0123456789abcdef0123456789abcdef";

function metadata(video: HTMLVideoElement, seconds: number, width: number, height: number) {
  Object.defineProperty(video, "duration", { configurable: true, value: seconds });
  Object.defineProperty(video, "videoWidth", { configurable: true, value: width });
  Object.defineProperty(video, "videoHeight", { configurable: true, value: height });
  fireEvent.loadedMetadata(video);
}

describe("VideoPlayer", () => {
  it("offers the native controls, never starts by itself and reads only the start until played", () => {
    render(<VideoPlayer url={url} label="Clip.mp4" />);
    const video = screen.getByLabelText("Video Clip.mp4") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(url);
    expect(video.controls).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(video.getAttribute("preload")).toBe("metadata");
    expect(video.querySelector("source")).toBeNull();
  });

  it("shows the length and size once known, and reports itself shown once", () => {
    const onShown = vi.fn();
    render(<VideoPlayer url={url} label="Clip.mp4" onShown={onShown} />);
    const video = screen.getByLabelText("Video Clip.mp4") as HTMLVideoElement;
    metadata(video, 3725, 1920, 1080);
    expect(screen.getByText("1:02:05 · 1920 × 1080")).toBeTruthy();
    expect(onShown).toHaveBeenCalledOnce();
  });

  it("writes lengths the way a player does, and leaves out a size an audio-only file doesn't have", () => {
    const { rerender } = render(<VideoPlayer url={url} label="a.mp4" />);
    metadata(screen.getByLabelText("Video a.mp4") as HTMLVideoElement, 65, 0, 0);
    expect(screen.getByText("1:05")).toBeTruthy();
    rerender(<VideoPlayer url={`${url}1`} label="b.mp4" />);
    metadata(screen.getByLabelText("Video b.mp4") as HTMLVideoElement, 9, 640, 360);
    expect(screen.getByText("0:09 · 640 × 360")).toBeTruthy();
    rerender(<VideoPlayer url={`${url}2`} label="c.mp4" />);
    metadata(screen.getByLabelText("Video c.mp4") as HTMLVideoElement, Number.NaN, 640, 360);
    expect(screen.getByText("640 × 360")).toBeTruthy();
  });

  it("says plainly when the web view can't play it", () => {
    const onShown = vi.fn();
    render(<VideoPlayer url={url} label="Clip.mp4" onShown={onShown} />);
    fireEvent.error(screen.getByLabelText("Video Clip.mp4", { selector: "video" }));
    expect(screen.getByRole("alert").textContent).toContain("can't be played here");
    expect(onShown).not.toHaveBeenCalled();
  });

  it("says when only the beginning of a video plays", () => {
    const view = render(<VideoPlayer url={url} label="Clip.webm" onlyStart />);
    expect(screen.getByText(/^Only the beginning plays here/)).toBeTruthy();
    view.rerender(<VideoPlayer url={url} label="Clip.webm" />);
    expect(screen.queryByText(/^Only the beginning/)).toBeNull();
  });

  it("stops and lets go of the video when it goes away or another file is chosen", () => {
    const { rerender, unmount } = render(<VideoPlayer url={url} label="a.mp4" />);
    const first = screen.getByLabelText("Video a.mp4") as HTMLVideoElement;
    rerender(<VideoPlayer url={`${url}1`} label="b.mp4" />);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(first.hasAttribute("src")).toBe(false);
    const second = screen.getByLabelText("Video b.mp4") as HTMLVideoElement;
    expect(second).not.toBe(first);
    unmount();
    expect(pause).toHaveBeenCalledTimes(2);
    expect(second.hasAttribute("src")).toBe(false);
  });

  it("clears an earlier error when a different video is shown", () => {
    const { rerender } = render(<VideoPlayer url={url} label="a.mp4" />);
    fireEvent.error(screen.getByLabelText("Video a.mp4", { selector: "video" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    rerender(<VideoPlayer url={`${url}1`} label="b.mp4" />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers the subtitles beside the video, off at first, and names the ones it couldn't read", async () => {
    const { tracks } = textTracks();
    const loadSubtitles = vi.fn().mockResolvedValue({
      tracks: [{ label: "", format: "srt", cues: [{ start: 1, end: 2, text: "Hello" }] }, { label: "vi", format: "srt", cues: [{ start: 1, end: 2, text: "Xin chào" }] }],
      failed: ["film.de.srt"],
      inside: nothingInside,
    });
    render(<VideoPlayer url={url} label="film.mp4" loadSubtitles={loadSubtitles} />);
    const video = screen.getByLabelText("Video film.mp4") as HTMLVideoElement;
    expect(loadSubtitles).not.toHaveBeenCalled();
    metadata(video, 10, 640, 360);
    fireEvent.loadedMetadata(video);
    const select = await screen.findByRole("combobox", { name: "Subtitles" });
    expect(loadSubtitles).toHaveBeenCalledOnce();
    expect(tracks.map((track) => [track.label, track.mode, track.cues.length])).toEqual([["Subtitles", "disabled", 1], ["Vietnamese", "disabled", 1]]);
    fireEvent.change(select, { target: { value: "1" } });
    expect(tracks.map((track) => track.mode)).toEqual(["disabled", "showing"]);
    fireEvent.change(select, { target: { value: "-1" } });
    expect(tracks.map((track) => track.mode)).toEqual(["disabled", "disabled"]);
    expect(screen.getByText("Subtitles couldn't be read: film.de.srt")).toBeTruthy();
  });

  it("plays on without a word when there are no subtitles or they can't be asked for", async () => {
    const none = vi.fn().mockResolvedValue({ tracks: [], failed: [], inside: nothingInside });
    const { rerender } = render(<VideoPlayer url={url} label="a.mp4" loadSubtitles={none} />);
    metadata(screen.getByLabelText("Video a.mp4") as HTMLVideoElement, 10, 640, 360);
    await waitFor(() => expect(none).toHaveBeenCalledOnce());
    const broken = vi.fn().mockRejectedValue(new Error("no"));
    rerender(<VideoPlayer url={`${url}1`} label="b.mp4" loadSubtitles={broken} />);
    metadata(screen.getByLabelText("Video b.mp4") as HTMLVideoElement, 10, 640, 360);
    await waitFor(() => expect(broken).toHaveBeenCalledOnce());
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  describe("subtitles inside the video", () => {
    async function open(read: (track: number | null, readAll?: boolean) => Promise<InsideSubtitles | null>) {
      const { tracks, menu } = textTracks();
      const loadInside = vi.fn(read);
      const loadSubtitles = vi.fn().mockResolvedValue({ tracks: [{ label: "en", format: "srt", cues: [{ start: 1, end: 2, text: "file" }] }], failed: [], inside });
      const view = render(<VideoPlayer url={url} label="film.mkv" loadSubtitles={loadSubtitles} loadInsideSubtitles={loadInside} />);
      metadata(screen.getByLabelText("Video film.mkv") as HTMLVideoElement, 10, 640, 360);
      const select = await screen.findByRole("combobox", { name: "Subtitles" }) as HTMLSelectElement;
      const pick = (index: number) => act(async () => { fireEvent.change(select, { target: { value: String(index) } }); });
      return { tracks, menu, loadInside, view, select, pick };
    }
    const status = () => screen.queryByText("Reading subtitles…");

    it("lists them after the files, says what can't be shown and reads nothing before a choice", async () => {
      const { select, loadInside, tracks } = await open(async () => cues!);
      expect([...select.options].map((option) => option.text)).toEqual(["Off", "English", "English (SDH)", "Vietnamese", "Track 3"]);
      expect(tracks.map((track) => track.mode)).toEqual(Array(4).fill("disabled"));
      expect(screen.getByText("2 subtitles in this film are pictures and can't be shown here.")).toBeTruthy();
      expect(screen.getByText("1 subtitle in this film can't be shown here.")).toBeTruthy();
      expect(loadInside).not.toHaveBeenCalled();
    });

    it("reads a track once, when it is chosen", async () => {
      let answer: (value: InsideSubtitles) => void = () => {};
      const { tracks, loadInside, pick } = await open(() => new Promise((done) => { answer = done; }));
      await pick(1);
      expect(status()).toBeTruthy();
      expect(tracks[1]!.mode).toBe("showing");
      await act(async () => answer(cues!));
      expect(status()).toBeNull();
      expect(tracks[1]!.cues.map(({ text }) => text)).toEqual(["<i>Hello</i>"]);
      await pick(0);
      await pick(1);
      expect(tracks.map((track) => track.mode)).toEqual(["disabled", "showing", "disabled", "disabled"]);
      expect(tracks[1]!.cues).toHaveLength(1);
      expect(loadInside.mock.calls).toEqual([[3, false]]);
    });

    it("follows the player's own menu", async () => {
      const { select, tracks, menu, loadInside } = await open(async () => cues!);
      await menu(2);
      expect(select.value).toBe("2");
      await waitFor(() => expect(tracks[2]!.cues).toHaveLength(1));
      await menu(2);
      expect(loadInside.mock.calls).toEqual([[5, false]]);
      await menu(-1);
      expect(select.value).toBe("-1");
    });

    it("stops reading on Off and when the video goes away, and drops a late answer", async () => {
      const answers: ((value: InsideSubtitles) => void)[] = [];
      const { tracks, loadInside, pick, view } = await open((track) => track === null ? Promise.resolve(stopped!) : new Promise((done) => { answers.push(done); }));
      await pick(1);
      await pick(-1);
      expect(status()).toBeNull();
      expect(loadInside.mock.calls).toEqual([[3, false], [null]]);
      await act(async () => answers[0]!(cues!));
      expect(tracks[1]!.cues).toHaveLength(0);
      // Another choice takes the place of a running read by itself.
      await pick(1);
      await pick(2);
      await act(async () => answers[1]!(stopped!));
      expect(tracks[2]!.mode).toBe("showing");
      expect(status()).toBeTruthy();
      view.unmount();
      expect(loadInside.mock.calls.slice(2)).toEqual([[3, false], [5, false], [null]]);
    });

    it("says when reading fails, goes back to Off and can be tried again", async () => {
      const answers = [Promise.reject(new Error("no")), Promise.resolve(cues!)];
      answers[0]!.catch(() => {});
      const { select, tracks, pick } = await open(() => answers.shift()!);
      await pick(1);
      expect(screen.getByRole("alert").textContent).toBe("These subtitles couldn't be read.");
      expect(select.value).toBe("-1");
      await pick(1);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(tracks[1]!.cues).toHaveLength(1);
    });

    it("goes back to Off without a word when a read elsewhere stopped this one", async () => {
      const { select, pick } = await open(async () => stopped!);
      await pick(1);
      expect(select.value).toBe("-1");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("asks before reading a very large file, and Off takes the question away", async () => {
      const { tracks, loadInside, pick } = await open(async (_track, readAll) => readAll ? cues! : tooLarge!);
      await pick(1);
      expect(screen.getByText(/has to read the whole file once \(5120\.0 MB\)/)).toBeTruthy();
      await pick(-1);
      expect(screen.queryByRole("button", { name: "Read subtitles" })).toBeNull();
      await pick(1);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Read subtitles" })); });
      expect(loadInside.mock.calls).toEqual([[3, false], [3, false], [3, true]]);
      expect(tracks[1]!.cues).toHaveLength(1);
      expect(screen.queryByRole("button", { name: "Read subtitles" })).toBeNull();
    });
  });

  describe("the remembered subtitle language", () => {
    async function open(files: string[], read = vi.fn(async (_track: number | null): Promise<InsideSubtitles | null> => cues!)) {
      const { tracks, menu } = textTracks();
      const loadSubtitles = vi.fn().mockResolvedValue({ tracks: files.map((label) => ({ label, cues: [{ start: 1, end: 2, text: label }] })), failed: [], inside });
      const view = render(<VideoPlayer url={url} label="film.mkv" loadSubtitles={loadSubtitles} loadInsideSubtitles={read} />);
      const video = screen.getByLabelText("Video film.mkv") as HTMLVideoElement;
      metadata(video, 10, 640, 360);
      const select = await screen.findByRole("combobox", { name: "Subtitles" }) as HTMLSelectElement;
      const pick = (index: number) => act(async () => { fireEvent.change(select, { target: { value: String(index) } }); });
      const play = () => act(async () => { fireEvent.play(video); });
      return { tracks, menu, read, select, pick, play, view };
    }
    const modes = (tracks: { mode: string }[]) => tracks.map(({ mode }) => mode === "showing");

    it("turns on a file at once in the next video, until Off is chosen", async () => {
      const first = await open(["en", "vi"]);
      expect(first.select.value).toBe("-1");
      await first.pick(1);
      expect(playerPrefs().subtitles).toBe("vi");
      cleanup();
      const next = await open(["vie", "en"]);
      expect(next.select.value).toBe("0");
      expect(modes(next.tracks)).toEqual([true, false, false, false, false]);
      await next.play();
      expect(next.read).not.toHaveBeenCalled();
      await next.pick(-1);
      cleanup();
      expect((await open(["vi"])).select.value).toBe("-1");
    });

    it("shows a track inside the video as chosen, but reads it only once the video is played", async () => {
      rememberLanguage({ subtitles: "vi" });
      const { select, tracks, read, play } = await open(["en"]);
      expect(select.value).toBe("2");
      expect(modes(tracks)).toEqual([false, false, true, false]);
      expect(read).not.toHaveBeenCalled();
      await play();
      expect(read.mock.calls).toEqual([[5, false]]);
      expect(tracks[2]!.cues).toHaveLength(1);
      await play();
      expect(read).toHaveBeenCalledOnce();
    });

    it("doesn't read it when something else was chosen before playing", async () => {
      rememberLanguage({ subtitles: "vi" });
      const { read, pick, play } = await open(["en"]);
      await pick(0);
      await play();
      expect(read).not.toHaveBeenCalled();
      expect(playerPrefs().subtitles).toBe("en");
    });

    it("isn't lost when reading fails", async () => {
      rememberLanguage({ subtitles: "vi" });
      const { select, play } = await open([], vi.fn(async () => { throw new Error("no"); }));
      await play();
      expect(select.value).toBe("-1");
      expect(playerPrefs().subtitles).toBe("vi");
    });
  });

  describe("sound tracks", () => {
    // Native writes the same shape (`real_files_give_the_list_in_the_fixture` in sound_tracks_tests.rs).
    const sounds = JSON.parse(readFileSync(resolve("fixtures/sound-tracks.json"), "utf8")) as SoundTrack[];
    const play = vi.fn(async () => {});

    function open(cannot: string[] = [], tracks = sounds) {
      Object.defineProperty(HTMLMediaElement.prototype, "canPlayType", { configurable: true, value: (type: string) => cannot.some((one) => type.includes(one)) ? "" : "probably" });
      Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play });
      play.mockClear();
      const onShown = vi.fn();
      const view = render(<VideoPlayer url={url} label="film.mkv" sounds={tracks} onShown={onShown} />);
      const video = screen.getByLabelText("Video film.mkv", { selector: "video" }) as HTMLVideoElement;
      const at = (seconds: number, playing: boolean, rate = 1) => {
        video.currentTime = seconds;
        video.playbackRate = rate;
        Object.defineProperty(video, "paused", { configurable: true, value: !playing });
      };
      const list = () => screen.queryByRole("combobox", { name: "Sound" }) as HTMLSelectElement | null;
      const pick = (index: number) => fireEvent.change(list()!, { target: { value: String(index) } });
      // What a player does when it gets another address.
      const loaded = () => { video.currentTime = 0; video.playbackRate = 1; metadata(video, 100, 640, 360); };
      return { view, video, at, list, pick, loaded, onShown };
    }

    it("starts with the track the file prefers and names them all", () => {
      const { video, list } = open();
      expect([...list()!.options].map((option) => option.text)).toEqual(["English (Main)", "Vietnamese", "Commentary"]);
      expect(list()!.value).toBe("1");
      expect(video.getAttribute("src")).toBe(`${url}-1`);
      expect(screen.queryByText(/can't be played here/)).toBeNull();
    });

    it("goes on from the same moment and speed, playing or paused, without counting as shown again", () => {
      const { video, at, pick, loaded, onShown } = open();
      loaded();
      at(42.5, true, 1.5);
      pick(2);
      expect(video.getAttribute("src")).toBe(`${url}-2`);
      loaded();
      expect([video.currentTime, video.playbackRate]).toEqual([42.5, 1.5]);
      expect(play).toHaveBeenCalledOnce();
      at(50, false);
      pick(0);
      loaded();
      expect(video.currentTime).toBe(50);
      expect(play).toHaveBeenCalledOnce();
      expect(onShown).toHaveBeenCalledOnce();
      expect(screen.getByLabelText("Video film.mkv", { selector: "video" })).toBe(video);
    });

    it("keeps the moment when a second track is chosen before the first has loaded", () => {
      const { video, at, pick, loaded } = open();
      loaded();
      at(30, true);
      pick(2);
      at(0, false);
      pick(0);
      loaded();
      expect(video.getAttribute("src")).toBe(`${url}-0`);
      expect(video.currentTime).toBe(30);
      expect(play).toHaveBeenCalledOnce();
    });

    it("goes back to the track before when one can't be played, and gives up when that fails too", () => {
      const { video, at, list, pick, loaded } = open();
      loaded();
      at(30, true);
      pick(2);
      fireEvent.error(video);
      expect(video.getAttribute("src")).toBe(`${url}-1`);
      expect(screen.getByRole("alert").textContent).toBe("This sound track couldn't be played.");
      loaded();
      expect(video.currentTime).toBe(30);
      expect(list()!.value).toBe("1");
      pick(0);
      expect(screen.queryByRole("alert")).toBeNull();
      fireEvent.error(video);
      fireEvent.error(video);
      expect(screen.getByRole("alert").textContent).toContain("This video can't be played here");
    });

    it("leaves out what this computer can't play and names it", () => {
      const { video, list } = open(["ac-3", "mpeg"]);
      expect(list()).toBeNull();
      expect(video.getAttribute("src")).toBe(`${url}-0`);
      expect(screen.getByText("2 sound tracks can't be played here: MP3, AC-3.")).toBeTruthy();
      cleanup();
      const dts = { ...sounds[1]!, format: "DTS", mimeType: "" };
      const some = open([], [sounds[0]!, dts, dts, sounds[2]!]);
      expect([...some.list()!.options].map((option) => option.value)).toEqual(["0", "3"]);
      expect(some.video.getAttribute("src")).toBe(`${url}-0`);
      expect(screen.getByText("2 sound tracks can't be played here: DTS.")).toBeTruthy();
      cleanup();
      const none = open([], [dts, dts]);
      expect(none.list()).toBeNull();
      expect(none.video.getAttribute("src")).toBe(url);
    });

    it("remembers a language once it plays, and forgets it with the video's own track", () => {
      const film = [{ ...sounds[0]!, language: "eng" }, { ...sounds[1]!, language: "vie", preferred: true }, { ...sounds[2]!, language: "" }];
      const first = open([], film);
      first.loaded();
      first.pick(0);
      expect(playerPrefs().sound).toBeNull();
      first.loaded();
      expect(playerPrefs().sound).toBe("en");
      cleanup();
      const next = open([], film);
      expect(next.list()!.value).toBe("0");
      expect(next.video.getAttribute("src")).toBe(`${url}-0`);
      next.loaded();
      next.pick(1);
      next.loaded();
      expect(playerPrefs().sound).toBeNull();
      expect(next.video.getAttribute("src")).toBe(`${url}-1`);
    });

    it("goes back to the video's own track when the remembered language can't be played, and doesn't remember a failed choice", () => {
      rememberLanguage({ sound: "en" });
      const film = [{ ...sounds[0]!, language: "en" }, { ...sounds[1]!, language: "vi", preferred: true }, { ...sounds[2]!, language: "fr" }];
      const { video, pick, loaded } = open([], film);
      expect(video.getAttribute("src")).toBe(`${url}-0`);
      fireEvent.error(video);
      expect(video.getAttribute("src")).toBe(`${url}-1`);
      expect(screen.getByRole("alert").textContent).toBe("This sound track couldn't be played.");
      loaded();
      pick(2);
      fireEvent.error(video);
      loaded();
      expect(playerPrefs().sound).toBe("en");
      cleanup();
      const broken = open([], film);
      fireEvent.error(broken.video);
      fireEvent.error(broken.video);
      expect(screen.getByRole("alert").textContent).toContain("This video can't be played here");
    });

    it("starts another video with its own track", () => {
      const { view, pick } = open();
      pick(2);
      view.rerender(<VideoPlayer url={`${url}1`} label="b.mkv" sounds={sounds} />);
      expect(screen.getByLabelText("Video b.mkv").getAttribute("src")).toBe(`${url}1-1`);
    });
  });

  describe("continuing where a film was stopped", () => {
    const sounds = JSON.parse(readFileSync(resolve("fixtures/sound-tracks.json"), "utf8")) as SoundTrack[];
    let count = 0;
    let film: Film;
    beforeEach(() => {
      // Places last as long as the app, so every test has a film of its own.
      film = { libraryId: "one", sizeBytes: ++count, modifiedAt: "2026-12-28T06:00:00.000Z" };
      Object.defineProperty(HTMLMediaElement.prototype, "canPlayType", { configurable: true, value: () => "probably" });
      Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: async () => {} });
    });

    async function open(options: { length?: number; large?: boolean; tracks?: SoundTrack[] } = {}) {
      const { length = 1000, large = false, tracks } = options;
      const view = render(<VideoPlayer url={url} label={large ? "window" : "panel"} film={film} large={large} sounds={tracks} />);
      const video = screen.getByLabelText(`Video ${large ? "window" : "panel"}`, { selector: "video" }) as HTMLVideoElement;
      const paused = (value: boolean) => Object.defineProperty(video, "paused", { configurable: true, value });
      paused(true);
      const loaded = () => act(async () => { video.currentTime = 0; metadata(video, length, 640, 360); });
      const play = () => act(async () => { paused(false); fireEvent.play(video); });
      const reach = (seconds: number) => act(async () => { video.currentTime = seconds; fireEvent.timeUpdate(video); });
      const stop = () => act(async () => { paused(true); fireEvent.pause(video); });
      await loaded();
      return { view, video, loaded, play, reach, stop, line: () => view.container.querySelector(".video-continued p")?.textContent ?? null };
    }

    it("opens at the place, a little earlier and paused, and says so until it has played on", async () => {
      const first = await open();
      expect(first.video.currentTime).toBe(0);
      expect(first.line()).toBeNull();
      await first.play();
      await first.reach(400);
      await first.reach(405);
      expect(knownPlace(film)?.at).toBe(400);
      await first.stop();
      expect(knownPlace(film)).toEqual({ at: 405, length: 1000 });
      first.view.unmount();
      const next = await open();
      expect(next.video.currentTime).toBe(400);
      expect(next.line()).toBe("Continues at 6:40");
      await next.play();
      await next.reach(401);
      expect(next.line()).not.toBeNull();
      await next.reach(412);
      expect(next.line()).toBeNull();
    });

    it("keeps the place when it is closed while playing, and changes nothing without playing", async () => {
      const first = await open();
      await first.play();
      first.video.currentTime = 300;
      first.view.unmount();
      expect(knownPlace(film)?.at).toBe(300);
      const looked = await open();
      looked.video.currentTime = 700;
      fireEvent.seeked(looked.video);
      looked.view.unmount();
      expect(knownPlace(film)?.at).toBe(300);
    });

    it("starts over with the button, near the end, and with another length", async () => {
      keepPlace(film, { at: 300, length: 1000 });
      const first = await open();
      fireEvent.click(screen.getByRole("button", { name: "Start from the beginning" }));
      expect([first.video.currentTime, first.line(), knownPlace(film)]).toEqual([0, null, null]);
      await first.play();
      await first.reach(500);
      await first.reach(990);
      expect(knownPlace(film)).toBeNull();
      first.view.unmount();
      keepPlace(film, { at: 300, length: 1000 });
      expect((await open({ length: 1010 })).video.currentTime).toBe(0);
    });

    it("goes by the length the film had when it opened", async () => {
      const { video, play, reach } = await open();
      await play();
      Object.defineProperty(video, "duration", { configurable: true, value: 160 });
      await reach(120);
      expect(knownPlace(film)).toEqual({ at: 120, length: 1000 });
    });

    it("leaves clips alone", async () => {
      const { play, reach, stop } = await open({ length: 200 });
      await play();
      await reach(100);
      await stop();
      expect(knownPlace(film)).toBeUndefined();
    });

    it("goes on at the current moment with another sound track, not at the place", async () => {
      keepPlace(film, { at: 300, length: 1000 });
      const { video, play, reach, loaded } = await open({ tracks: sounds });
      await play();
      await reach(500);
      fireEvent.change(screen.getByRole("combobox", { name: "Sound" }), { target: { value: "2" } });
      video.currentTime = 0;
      fireEvent.timeUpdate(video);
      expect(knownPlace(film)?.at).toBe(500);
      await loaded();
      expect(video.currentTime).toBe(500);
    });

    it("pauses the details panel when the window opens, continues there, and brings the panel along on closing", async () => {
      const panel = await open();
      await panel.play();
      panel.video.currentTime = 400;
      const window = await open({ large: true });
      expect(pause).toHaveBeenCalledOnce();
      expect(window.video.currentTime).toBe(395);
      await panel.stop();
      await window.play();
      await window.reach(600);
      window.view.unmount();
      expect(panel.video.currentTime).toBe(600);
      expect(panel.line()).toBe("Continues at 10:00");
      (await open({ large: true })).view.unmount();
      expect(panel.video.currentTime).toBe(600);
    });

    it("goes to the beginning when a paused film is forgotten, and saves a playing one again", async () => {
      keepPlace(film, { at: 300, length: 1000 });
      const { view, video, line, play, reach } = await open();
      act(() => forgetPlace(film));
      expect([video.currentTime, line()]).toEqual([0, null]);
      await play();
      await reach(200);
      act(() => forgetPlace(film));
      expect([video.currentTime, knownPlace(film)]).toEqual([200, null]);
      await reach(211);
      expect(knownPlace(film)?.at).toBe(211);
      view.unmount();
    });

    it("doesn't move a panel that shows another film", async () => {
      const panel = await open();
      film = { ...film, libraryId: "two" };
      const window = await open({ large: true });
      await window.play();
      await window.reach(600);
      window.view.unmount();
      expect(panel.video.currentTime).toBe(0);
    });
  });
});
