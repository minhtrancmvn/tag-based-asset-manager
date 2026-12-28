import { useEffect, useMemo, useRef, useState } from "react";
import { formatSize } from "../catalog";
import { fileLanguage, insideLanguage, playerPrefs, rememberLanguage, soundAfterChoice, startSound, startSubtitles, subtitlesAfterChoice, type SubtitleLanguage } from "../playerPrefs";
import { insideLabel, subtitleFileNames, unshownSubtitles, type InsideSubtitles, type SubtitleCue, type Subtitles } from "../subtitles";
import { closePlayer, continueAt, filmKey, keepPlace, knownPlace, loadPlace, openPlayer, placeAt, SAVE_EVERY, type Film } from "../watchPlace";
import { soundAddress, soundChoices, type SoundTrack } from "../videoSource";

interface VideoPlayerProps {
  /** The app's private streaming address for this video. */
  url: string;
  /** File name, for the player's accessible name. */
  label: string;
  large?: boolean;
  /** What the film is known by, to continue where it was stopped. Without it, it always starts at the beginning. */
  film?: Film;
  /** The video is too large to play here to its end; the player shows a shorter length for it. */
  onlyStart?: boolean;
  /** The sound tracks of a video that has more than one. */
  sounds?: SoundTrack[];
  /** Reads the subtitle files beside the video and lists those inside it; asked once per video, when its first frame is known. */
  loadSubtitles?: () => Promise<Subtitles | null>;
  /** Reads one subtitle track inside the video, once it is chosen. A `null` track stops a running read. */
  loadInsideSubtitles?: (track: number | null, readAll?: boolean) => Promise<InsideSubtitles | null>;
  /** Called once the video's first frame and length are known. */
  onShown?: () => void;
}

/** One entry of the subtitle list. `number` is set while its lines still have to be read from the video. */
interface Entry extends SubtitleLanguage { name: string; track: TextTrack; number: number | null }

/** Where reading a chosen track stands: running, waiting for the person's word (with the file's size), or failed. */
type Reading = { kind: "running" } | { kind: "ask"; index: number; bytes: number } | { kind: "failed" };

/** A change of the sound track under way: where the video goes on, and the track that played before. */
interface SoundSwitch { at: number; playing: boolean; rate: number; back: number | null }

const NO_SOUNDS: SoundTrack[] = [];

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
export function VideoPlayer({ url, label, large = false, film, onlyStart = false, sounds = NO_SOUNDS, loadSubtitles, loadInsideSubtitles, onShown }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  /** Which sound tracks this computer plays; asked once per video. */
  const offered = useMemo(() => {
    const probe = sounds.length ? document.createElement("video") : null;
    return soundChoices(sounds, (type) => (probe?.canPlayType(type) ?? "") !== "");
  }, [sounds]);
  const { choices, first, unplayable } = offered;
  /** Fixed when the video opens: a later choice, here or in the other player, doesn't change a running one. */
  const start = useMemo(() => startSound(sounds, offered, playerPrefs().sound), [url, sounds, offered]);
  const [picked, setPicked] = useState<{ url: string; sound: number } | null>(null);
  const sound = picked?.url === url ? picked.sound : start;
  const soundSwitch = useRef<SoundSwitch | null>(null);
  const [soundFailed, setSoundFailed] = useState(false);
  const [facts, setFacts] = useState<string>("");
  const [failed, setFailed] = useState(false);
  /** The video reported as shown; loading it again with another sound track doesn't count. */
  const shownFor = useRef<string | null>(null);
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
  /** The remembered subtitles are inside the video and wait for its first play: reading can fetch the whole file. */
  const readAtPlay = useRef(false);
  const loadSubtitlesRef = useRef(loadSubtitles);
  loadSubtitlesRef.current = loadSubtitles;
  const loadInsideRef = useRef(loadInsideSubtitles);
  loadInsideRef.current = loadInsideSubtitles;
  const subtitlesAsked = useRef<string | null>(null);
  /** Where the film was continued, as long as the button to start over is offered. */
  const [continued, setContinued] = useState<number | null>(null);
  /** Only a film that was played since it opened gets a new place. */
  const played = useRef(false);
  /** The place may differ from what another player of the same film shows. */
  const placeChanged = useRef(false);
  const savedAt = useRef(0);
  /** The film's length when it opened: for a WebM, WebKit reports a shorter one once it plays. */
  const length = useRef(NaN);

  /** Goes to where the film was stopped, once its length is known. It stays paused. */
  function continueFilm(video: HTMLVideoElement) {
    if (!film) return;
    void loadPlace(film).then((place) => {
      const at = continueAt(place, length.current);
      // Somebody who is already playing or looking for a place isn't interrupted.
      if (at === null || videoRef.current !== video || played.current || soundSwitch.current || video.currentTime > 0) return;
      video.currentTime = at;
      setContinued(at);
    });
  }

  function notePlace(video: HTMLVideoElement) {
    // While another sound track loads, or once the video was let go, the player stands at 0.
    if (!film || !played.current || soundSwitch.current || Number.isNaN(video.duration)) return;
    const place = placeAt(video.currentTime, length.current);
    if (place === undefined) return;
    savedAt.current = video.currentTime;
    placeChanged.current = true;
    keepPlace(film, place);
  }

  function startOver() {
    const video = videoRef.current;
    if (!video || !film) return;
    keepPlace(film, null);
    placeChanged.current = true;
    savedAt.current = 0;
    video.currentTime = 0;
    setContinued(null);
  }

  /** The preview window closed: this player goes to where the film was stopped there. */
  function followPlace(watched: Film) {
    const video = videoRef.current;
    if (!video || !film || !video.paused || soundSwitch.current || filmKey(watched) !== filmKey(film)) return;
    const place = knownPlace(film);
    if (place && continueAt(place, length.current) === null) return;
    video.currentTime = place?.at ?? 0;
    setContinued(place?.at ?? null);
  }
  const followRef = useRef(followPlace);
  followRef.current = followPlace;
  const notePlaceRef = useRef(notePlace);
  notePlaceRef.current = notePlace;

  function askForSubtitles(video: HTMLVideoElement) {
    if (subtitlesAsked.current === url || !loadSubtitlesRef.current) return;
    subtitlesAsked.current = url;
    void loadSubtitlesRef.current().then((found) => {
      if (!found || videoRef.current !== video) return;
      // Added by script, so no subtitles need an address of their own.
      const add = (name: string, cues: SubtitleCue[], number: number | null, language: SubtitleLanguage): Entry => {
        const track = video.addTextTrack("subtitles", name);
        track.mode = "hidden";
        addCues(track, cues);
        track.mode = "disabled";
        return { name, track, number, ...language };
      };
      const names = subtitleFileNames(found.tracks);
      entriesRef.current = [
        ...found.tracks.map((file, at) => add(names[at]!, file.cues, null, fileLanguage(file))),
        ...(loadInsideRef.current ? found.inside.tracks : []).map((inside, at) => add(insideLabel(inside, at + 1), [], inside.number, insideLanguage(inside))),
      ];
      // The player's own menu can switch them too; the list below then follows it.
      video.textTracks.addEventListener?.("change", () => {
        if (videoRef.current !== video) return;
        const index = entriesRef.current.findIndex(({ track }) => track.mode === "showing");
        if (index !== chosenRef.current) follow(index);
      });
      setEntries(entriesRef.current);
      setSubtitles(found);
      const wanted = startSubtitles(entriesRef.current, playerPrefs().subtitles);
      if (wanted < 0) return;
      if (entriesRef.current[wanted]!.number === null || !video.paused) {
        choose(wanted);
        return;
      }
      entriesRef.current[wanted]!.track.mode = "showing";
      chosenRef.current = wanted;
      setChosen(wanted);
      readAtPlay.current = true;
    }).catch(() => {
      // The video plays without them.
    });
  }

  function stopReading() {
    if (!running.current) return;
    running.current = null;
    void loadInsideRef.current?.(null).catch(() => {});
  }

  /** A choice in the list, unlike one the player makes by itself, is remembered for the next videos. */
  function pickSubtitles(index: number) {
    choose(index);
    rememberLanguage({ subtitles: subtitlesAfterChoice(entriesRef.current[index] ?? null, playerPrefs().subtitles) });
  }

  function choose(index: number) {
    entriesRef.current.forEach(({ track }, at) => { track.mode = at === index ? "showing" : "disabled"; });
    follow(index);
  }

  function follow(index: number) {
    readAtPlay.current = false;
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

  /** Loads the video again with another sound track; it goes on where it was once it is there (`continueAfterSwitch`). */
  function chooseSound(index: number) {
    const video = videoRef.current;
    if (!video || index === sound) return;
    // A second choice before the first has loaded still goes back to where the video really was.
    soundSwitch.current ??= { at: video.currentTime, playing: !video.paused && !video.ended, rate: video.playbackRate, back: sound };
    setSoundFailed(false);
    setPicked({ url, sound: index });
  }

  function continueAfterSwitch(video: HTMLVideoElement) {
    const from = soundSwitch.current;
    if (!from) return;
    soundSwitch.current = null;
    // Only a track that plays is worth remembering, and going back after a failure is no choice.
    if (sound !== null && sound !== from.back) rememberLanguage({ sound: soundAfterChoice(sounds, offered, sound, playerPrefs().sound) });
    video.currentTime = from.at;
    video.playbackRate = from.rate;
    if (from.playing) void video.play().catch(() => {});
  }

  function loadFailed() {
    const from = soundSwitch.current;
    if (from && from.back !== null && from.back !== sound) {
      setSoundFailed(true);
      setPicked({ url, sound: from.back });
    } else if (!from && picked?.url !== url && first !== null && start !== first && shownFor.current !== url) {
      // The remembered language can't be played after all; the video's own track may.
      setSoundFailed(true);
      setPicked({ url, sound: first });
    } else {
      setFailed(true);
    }
  }

  useEffect(() => {
    soundSwitch.current = null;
    setSoundFailed(false);
    setFacts("");
    setFailed(false);
    setSubtitles(null);
    setEntries([]);
    entriesRef.current = [];
    setChosen(-1);
    chosenRef.current = -1;
    setReading(null);
    readAtPlay.current = false;
    setContinued(null);
    played.current = false;
    placeChanged.current = false;
    savedAt.current = 0;
    length.current = NaN;
    const video = videoRef.current;
    const player = {
      covered: () => {
        if (!video || video.paused) return;
        // Noted at once, because the player in front asks for the place before the pause is reported.
        notePlaceRef.current(video);
        video.pause();
      },
      uncovered: (watched: Film) => followRef.current(watched),
    };
    openPlayer(player, large);
    return () => {
      if (video) notePlace(video);
      closePlayer(player, placeChanged.current ? film ?? null : null);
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
        src={soundAddress(url, sound)}
        controls
        preload="metadata"
        playsInline
        hidden={failed}
        aria-label={`Video ${label}`}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          continueAfterSwitch(video);
          const size = video.videoWidth > 0 ? `${video.videoWidth} × ${video.videoHeight}` : "";
          setFacts([duration(video.duration), size].filter(Boolean).join(" · "));
          if (shownFor.current !== url) {
            onShownRef.current?.();
            length.current = video.duration;
            continueFilm(video);
          }
          shownFor.current = url;
          askForSubtitles(video);
        }}
        onPlay={() => {
          played.current = true;
          if (readAtPlay.current) follow(chosenRef.current);
        }}
        onTimeUpdate={({ currentTarget: video }) => {
          if (!played.current || Math.abs(video.currentTime - savedAt.current) < SAVE_EVERY) return;
          notePlace(video);
          if (continued !== null && video.currentTime > continued + SAVE_EVERY) setContinued(null);
        }}
        onPause={(event) => notePlace(event.currentTarget)}
        onSeeked={(event) => { if (event.currentTarget.paused) notePlace(event.currentTarget); }}
        onError={loadFailed}
      />
      {failed
        ? <p className="video-player-status" role="alert">This video can't be played here. Its video or audio format may not be supported by this computer's web view.</p>
        : facts && <p className="video-player-meta"><span>{facts}</span></p>}
      {!failed && onlyStart && <p className="video-player-status">Only the beginning plays here, because this WebM is larger than 256 MB. Use Open to watch all of it.</p>}
      {!failed && continued !== null && (
        <div className="video-continued">
          <p className="video-player-status" role="status">{`Continues at ${duration(continued)}`}</p>
          <button type="button" className="secondary-button" onClick={startOver}>Start from the beginning</button>
        </div>
      )}
      {!failed && choices.length > 1 && (
        <label className="video-player-choice">
          <span>Sound</span>
          <select value={sound ?? undefined} onChange={(event) => chooseSound(Number(event.target.value))}>
            {choices.map(({ index, name }) => <option key={index} value={index}>{name}</option>)}
          </select>
        </label>
      )}
      {!failed && soundFailed && <p className="video-player-status" role="alert">This sound track couldn't be played.</p>}
      {!failed && unplayable && <p className="video-player-status">{unplayable}</p>}
      {!failed && entries.length > 0 && (
        <label className="video-player-choice">
          <span>Subtitles</span>
          <select value={chosen} onChange={(event) => pickSubtitles(Number(event.target.value))}>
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
