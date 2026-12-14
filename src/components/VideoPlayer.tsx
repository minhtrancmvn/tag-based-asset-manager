import { useEffect, useRef, useState } from "react";

interface VideoPlayerProps {
  /** The app's private streaming address for this video. */
  url: string;
  /** File name, for the player's accessible name. */
  label: string;
  large?: boolean;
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
export function VideoPlayer({ url, label, large = false, onShown }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [facts, setFacts] = useState<string>("");
  const [failed, setFailed] = useState(false);
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;

  useEffect(() => {
    setFacts("");
    setFailed(false);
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
        }}
        onError={() => setFailed(true)}
      />
      {failed
        ? <p className="video-player-status" role="alert">This video can't be played here. Its video or audio format may not be supported by this computer's web view.</p>
        : facts && <p className="video-player-meta"><span>{facts}</span></p>}
    </div>
  );
}
