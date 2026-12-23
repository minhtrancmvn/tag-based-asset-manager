// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VideoPlayer } from "./VideoPlayer";

// jsdom has no media engine; these stand in for the parts of a video element the player calls.
const pause = vi.fn();
const load = vi.fn();

beforeEach(() => {
  pause.mockReset();
  load.mockReset();
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: pause });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: load });
});
afterEach(cleanup);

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
    vi.stubGlobal("VTTCue", class { constructor(public startTime: number, public endTime: number, public text: string) {} });
    const tracks: { label: string; mode: string; cues: unknown[]; addCue: (cue: unknown) => void }[] = [];
    Object.defineProperty(HTMLMediaElement.prototype, "textTracks", { configurable: true, get: () => tracks });
    Object.defineProperty(HTMLMediaElement.prototype, "addTextTrack", { configurable: true, value: (_kind: string, label: string) => {
      const track = { label, mode: "hidden", cues: [] as unknown[], addCue(cue: unknown) { this.cues.push(cue); } };
      tracks.push(track);
      return track;
    } });
    const loadSubtitles = vi.fn().mockResolvedValue({
      tracks: [{ label: "", cues: [{ start: 1, end: 2, text: "Hello" }] }, { label: "vi", cues: [{ start: 1, end: 2, text: "Xin chào" }] }],
      failed: ["film.de.srt"],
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
    vi.unstubAllGlobals();
  });

  it("plays on without a word when there are no subtitles or they can't be asked for", async () => {
    const none = vi.fn().mockResolvedValue({ tracks: [], failed: [] });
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
});
