import { useEffect, useRef, useState } from "react";
import { subtitleLabel, type Subtitles } from "../subtitles";

interface VideoPlayerProps {
  /** The app's private streaming address for this video. */
  url: string;
  /** File name, for the player's accessible name. */
  label: string;
  large?: boolean;
  /** Reads the subtitle files beside the video; asked once per video, when its first frame is known. */
  loadSubtitles?: () => Promise<Subtitles | null>;
  /** Called once the video's first frame and length are known. */
  onShown?: () => void;
}

function duration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/**
 * The webview's own video player. It never starts by itself and loads only the start of the file until it is played,
 * so selecting a large video reads next to nothing. A video the webview can't decode (a codec it lacks) says so.
 */
export function VideoPlayer({ url, label, large = false, loadSubtitles, onShown }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [facts, setFacts] = useState<string>("");
  const [failed, setFailed] = useState(false);
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  const [subtitles, setSubtitles] = useState<Subtitles | null>(null);
  /** Index of the subtitles shown, or -1 for none. */
  const [chosen, setChosen] = useState(-1);
  const loadSubtitlesRef = useRef(loadSubtitles);
  loadSubtitlesRef.current = loadSubtitles;
  const subtitlesAsked = useRef<string | null>(null);

  function askForSubtitles(video: HTMLVideoElement) {
    if (subtitlesAsked.current === url || !loadSubtitlesRef.current) return;
    subtitlesAsked.current = url;
    void loadSubtitlesRef.current().then((found) => {
      if (!found || videoRef.current !== video) return;
      // Added by script, so no subtitle file needs an address of its own.
      for (const { label: name, cues } of found.tracks) {
        const track = video.addTextTrack("subtitles", subtitleLabel(name));
        track.mode = "hidden";
        for (const cue of cues) track.addCue(new VTTCue(cue.start, cue.end, cue.text));
        track.mode = "disabled";
      }
      // The player's own menu can switch them too; the list below then follows it.
      video.textTracks.addEventListener?.("change", () => {
        if (videoRef.current === video) setChosen(Array.from(video.textTracks).findIndex((track) => track.mode === "showing"));
      });
      setSubtitles(found);
    }).catch(() => {
      // The video plays without them.
    });
  }

  function choose(index: number) {
    Array.from(videoRef.current?.textTracks ?? []).forEach((track, at) => { track.mode = at === index ? "showing" : "disabled"; });
    setChosen(index);
  }

  useEffect(() => {
    setFacts("");
    setFailed(false);
    setSubtitles(null);
    setChosen(-1);
    const video = videoRef.current;
    return () => {
      // Closing the preview or selecting another file must stop the download and the sound at once.
      if (!video) return;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [url]);

  return (
    <div className={`video-player${large ? " video-player-large" : ""}`}>
      <video
        ref={videoRef}
        key={url}
        src={url}
        controls
        preload="metadata"
        playsInline
        hidden={failed}
        aria-label={`Video ${label}`}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          const size = video.videoWidth > 0 ? `${video.videoWidth} × ${video.videoHeight}` : "";
          setFacts([duration(video.duration), size].filter(Boolean).join(" · "));
          onShownRef.current?.();
          askForSubtitles(video);
        }}
        onError={() => setFailed(true)}
      />
      {failed
        ? <p className="video-player-status" role="alert">This video can't be played here. Its video or audio format may not be supported by this computer's web view.</p>
        : facts && <p className="video-player-meta"><span>{facts}</span></p>}
      {!failed && subtitles && subtitles.tracks.length > 0 && (
        <label className="video-player-subtitles">
          <span>Subtitles</span>
          <select value={chosen} onChange={(event) => choose(Number(event.target.value))}>
            <option value={-1}>Off</option>
            {subtitles.tracks.map((track, index) => <option key={index} value={index}>{subtitleLabel(track.label)}</option>)}
          </select>
        </label>
      )}
      {!failed && subtitles && subtitles.failed.length > 0 && <p className="video-player-status">{`Subtitles couldn't be read: ${subtitles.failed.join(", ")}`}</p>}
    </div>
  );
}
