/** A video prepared for playback (`prepare_video` in src-tauri/src/media_stream.rs, with the token turned into its address). */
export type VideoSource =
  /** `url` is the app's private `tam-media` address for this one video; the webview plays it in byte ranges. */
  | { kind: "playable"; url: string; mimeType: string }
  /** An MKV file so large that it is read for playback only when the person asks. */
  | { kind: "needsFullRead"; bytes: number }
  | { kind: "unsupported"; message: string };
