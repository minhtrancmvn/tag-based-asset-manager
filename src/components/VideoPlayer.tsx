import { useEffect, useRef, useState } from "react";
import { formatSize } from "../catalog";
import { insideLabel, subtitleLabel, unshownSubtitles, type InsideSubtitles, type SubtitleCue, type Subtitles } from "../subtitles";

interface VideoPlayerProps {
  /** The app's private streaming address for this video. */
  url: string;
  /** File name, for the player's accessible name. */
  label: string;
  large?: boolean;
  /** Reads the subtitle files beside the video and lists those inside it; asked once per video, when its first frame is known. */
  loadSubtitles?: () => Promise<Subtitles | null>;
  /** Reads one subtitle track inside the video, once it is chosen. A `null` track stops a running read. */
  loadInsideSubtitles?: (track: number | null, readAll?: boolean) => Promise<InsideSubtitles | null>;
  /** Called once the video's first frame and length are known. */
  onShown?: () => void;
}

/** One entry of the subtitle list. `number` is set while its lines still have to be read from the video. */
interface Entry { name: string; track: TextTrack; number: number | null }

/** Where reading a chosen track stands: running, waiting for the person's word (with the file's size), or failed. */
type Reading = { kind: "running" } | { kind: "ask"; index: number; bytes: number } | { kind: "failed" };

function addCues(track: TextTrack, cues: SubtitleCue[]) {
  for (const cue of cues) track.addCue(new VTTCue(cue.start, cue.end, cue.text));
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
export function VideoPlayer({ url, label, large = false, loadSubtitles, loadInsideSubtitles, onShown }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [facts, setFacts] = useState<string>("");
  const [failed, setFailed] = useState(false);
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  const [subtitles, setSubtitles] = useState<Subtitles | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const entriesRef = useRef<Entry[]>([]);
  /** Index of the subtitles shown, or -1 for none; the ref answers the player's own events between renders. */
  const [chosen, setChosen] = useState(-1);
  const chosenRef = useRef(-1);
  const [reading, setReading] = useState<Reading | null>(null);
  /** The running read; a later choice puts another in its place, and its answer no longer counts. */
  const running = useRef<object | null>(null);
  const loadSubtitlesRef = useRef(loadSubtitles);
  loadSubtitlesRef.current = loadSubtitles;
  const loadInsideRef = useRef(loadInsideSubtitles);
  loadInsideRef.current = loadInsideSubtitles;
  const subtitlesAsked = useRef<string | null>(null);

  function askForSubtitles(video: HTMLVideoElement) {
    if (subtitlesAsked.current === url || !loadSubtitlesRef.current) return;
    subtitlesAsked.current = url;
    void loadSubtitlesRef.current().then((found) => {
      if (!found || videoRef.current !== video) return;
      // Added by script, so no subtitles need an address of their own.
      const add = (name: string, cues: SubtitleCue[], number: number | null): Entry => {
        const track = video.addTextTrack("subtitles", name);
        track.mode = "hidden";
        addCues(track, cues);
        track.mode = "disabled";
        return { name, track, number };
      };
      entriesRef.current = [
        ...found.tracks.map(({ label: name, cues }) => add(subtitleLabel(name), cues, null)),
        ...(loadInsideRef.current ? found.inside.tracks : []).map((inside, at) => add(insideLabel(inside, at + 1), [], inside.number)),
      ];
      // The player's own menu can switch them too; the list below then follows it.
      video.textTracks.addEventListener?.("change", () => {
        if (videoRef.current !== video) return;
        const index = entriesRef.current.findIndex(({ track }) => track.mode === "showing");
        if (index !== chosenRef.current) follow(index);
      });
      setEntries(entriesRef.current);
      setSubtitles(found);
    }).catch(() => {
      // The video plays without them.
    });
  }

  function stopReading() {
    if (!running.current) return;
    running.current = null;
    void loadInsideRef.current?.(null).catch(() => {});
  }

  function choose(index: number) {
    entriesRef.current.forEach(({ track }, at) => { track.mode = at === index ? "showing" : "disabled"; });
    follow(index);
  }

  function follow(index: number) {
    chosenRef.current = index;
    setChosen(index);
    if ((entriesRef.current[index]?.number ?? null) !== null) {
      read(index, false);
      return;
    }
    stopReading();
    setReading(null);
  }

  /** Reads the chosen track from the video; it shows its lines as soon as they are there. */
  function read(index: number, readAll: boolean) {
    const entry = entriesRef.current[index];
    if (!entry || entry.number === null || !loadInsideRef.current) return;
    const mine = {};
    running.current = mine;
    setReading({ kind: "running" });
    void loadInsideRef.current(entry.number, readAll).catch(() => null).then((found) => {
      if (running.current !== mine) return;
      running.current = null;
      if (found?.kind === "cues") {
        addCues(entry.track, found.cues);
        entry.number = null;
        setReading(null);
      } else if (found?.kind === "needsFullRead") {
        setReading({ kind: "ask", index, bytes: found.bytes });
      } else {
        choose(-1);
        // Stopped by a read somewhere else needs no word.
        if (found === null) setReading({ kind: "failed" });
      }
    });
  }

  useEffect(() => {
    setFacts("");
    setFailed(false);
    setSubtitles(null);
    setEntries([]);
    entriesRef.current = [];
    setChosen(-1);
    chosenRef.current = -1;
    setReading(null);
    const video = videoRef.current;
    return () => {
      // Closing the preview or selecting another file must stop the download and the sound at once.
      stopReading();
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
      {!failed && entries.length > 0 && (
        <label className="video-player-subtitles">
          <span>Subtitles</span>
          <select value={chosen} onChange={(event) => choose(Number(event.target.value))}>
            <option value={-1}>Off</option>
            {entries.map(({ name }, index) => <option key={index} value={index}>{name}</option>)}
          </select>
        </label>
      )}
      {!failed && reading?.kind === "running" && <p className="video-player-status" role="status">Reading subtitles…</p>}
      {!failed && reading?.kind === "failed" && <p className="video-player-status" role="alert">These subtitles couldn't be read.</p>}
      {!failed && reading?.kind === "ask" && (
        <div className="video-ask">
          <p className="video-player-status">{`To show these subtitles, the app has to read the whole file once (${formatSize(reading.bytes)}). If the file is in a cloud folder, that downloads it.`}</p>
          <button type="button" className="secondary-button" onClick={() => read(reading.index, true)}>Read subtitles</button>
        </div>
      )}
      {!failed && subtitles && subtitles.failed.length > 0 && <p className="video-player-status">{`Subtitles couldn't be read: ${subtitles.failed.join(", ")}`}</p>}
      {!failed && subtitles && unshownSubtitles(subtitles.inside).map((text) => <p key={text} className="video-player-status">{text}</p>)}
    </div>
  );
}
