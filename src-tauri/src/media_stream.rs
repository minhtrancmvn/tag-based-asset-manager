//! Streams one video file to the webview's `<video>` element in byte ranges, from a private address of the app.
//!
//! A video can be gigabytes, so it is never loaded whole. The details panel asks for a video with `prepare_video`; native
//! checks the file like any other preview, remembers it under a random token, and the webview plays
//! `tam-media://localhost/<token>` (`http://tam-media.localhost/<token>` on Windows). Every request is checked again:
//! the library must still be approved, and the file must still be the regular file the preview was prepared for. The
//! address names no path, accepts nothing but a token this process issued, and serves only the video it was issued for.
//! The content security policy allows this address for media only.

use crate::sound_tracks::{SoundTrack, Sounds};
use serde::Serialize;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

/// The URI scheme the webview plays videos from.
pub const SCHEME: &str = "tam-media";
/// Most bytes sent in one response; the player asks again for the next part.
pub const CHUNK_BYTES: u64 = 4 * 1024 * 1024;
/// Videos remembered at once; the oldest is forgotten first.
const MAX_ENTRIES: usize = 8;
/// Videos remembered for card thumbnails. They have their own list, so a grid of videos never makes the registry
/// forget the video the details panel is playing.
const MAX_THUMBNAIL_ENTRIES: usize = 24;

/// Video file types the preview offers. Only some of them play in the webview.
const VIDEO_EXTENSIONS: [&str; 11] = [
    "3gp", "avi", "flv", "m4v", "mkv", "mov", "mp4", "mpeg", "mpg", "webm", "wmv",
];

pub fn is_video_extension(extension: &str) -> bool {
    VIDEO_EXTENSIONS
        .iter()
        .any(|known| known.eq_ignore_ascii_case(extension))
}

/// WebView2 plays MKV as it is; WebKit opens none, so there the file is served with an MP4 index (`mkv_index`).
pub const MKV_NEEDS_INDEX: bool = cfg!(target_os = "macos");
/// Larger MKV files are read for their index only when the person asks: it means reading, and for a file in a cloud
/// folder downloading, all of it.
pub const MAX_UNASKED_READ: u64 = 1024 * 1024 * 1024;

/// WebKit asks for a WebM without a range and takes the answer for the whole file, so with a part of it the video ends
/// early. There the whole file is sent at once.
pub const WEBM_NEEDS_WHOLE: bool = cfg!(target_os = "macos");
/// Of a larger WebM only the beginning plays there: playing one whole takes four to five times its size in memory.
pub const MAX_WHOLE_WEBM: u64 = 256 * 1024 * 1024;

pub fn is_webm(extension: &str) -> bool {
    extension.eq_ignore_ascii_case("webm")
}

pub fn is_mkv(extension: &str) -> bool {
    extension.eq_ignore_ascii_case("mkv")
}

/// WebKit lists the text subtitles inside an MP4 in its own menu. The app lists them too (`mp4_subtitles`), so there
/// they are hidden from it.
pub const PLAYER_LISTS_SUBTITLES: bool = cfg!(target_os = "macos");

pub fn is_mp4(extension: &str) -> bool {
    ["mp4", "m4v", "mov"]
        .iter()
        .any(|known| extension.eq_ignore_ascii_case(known))
}

/// The content type of a video the webviews can play: H.264 or AAC in MP4, M4V or MOV, WebM, and MKV. `None` for the
/// rest.
pub fn playable_mime(extension: &str) -> Option<&'static str> {
    match extension.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => Some("video/mp4"),
        "mov" => Some("video/quicktime"),
        "webm" => Some("video/webm"),
        "mkv" if MKV_NEEDS_INDEX => Some("video/mp4"),
        "mkv" => Some("video/x-matroska"),
        _ => None,
    }
}

/// What `prepare_video` tells the webview.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum VideoSource {
    /// Play `tam-media://localhost/<token>`, or `<token>-<n>` with only the nth of `sounds`, counted from 0.
    Playable {
        token: String,
        mime_type: String,
        /// The sound tracks of a video that has more than one, else empty.
        sounds: Vec<SoundTrack>,
        /// Only the beginning plays: a WebM over `MAX_WHOLE_WEBM` where it is needed whole.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        only_start: bool,
    },
    /// An MKV file so large that reading it once for its index waits for the person's word.
    NeedsFullRead {
        bytes: u64,
    },
    Unsupported {
        message: String,
    },
}

/// How much of a video the player gets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Delivery {
    /// Part after part, as the player asks for them.
    InParts,
    /// All of it for a request without a range (`WEBM_NEEDS_WHOLE`).
    Whole,
    /// The first part, which the player takes for the whole video.
    OnlyStart,
}

#[derive(Clone, Debug)]
pub struct MediaEntry {
    pub library_id: String,
    pub root: PathBuf,
    pub path: PathBuf,
    pub length: u64,
    /// Modification time as the scan recorded it (`system_time_string`).
    pub modified: Option<String>,
    pub mime: &'static str,
    /// Served before the file's own bytes: the MP4 index of an MKV file (`mkv_index`), empty for every other video.
    pub prefix: Arc<Vec<u8>>,
    /// The sound tracks to choose from (`sound_tracks`).
    pub sounds: Arc<Sounds>,
    /// Bytes that hide the subtitles inside the video from the player (`mp4_subtitles::hiding`), whichever sound plays.
    pub hidden: Arc<Vec<(u64, Vec<u8>)>>,
    /// A request without a range gets the whole file instead of its first part (`WEBM_NEEDS_WHOLE`).
    pub whole: bool,
}

impl MediaEntry {
    /// Bytes the player sees: the prefix and the whole file.
    fn served_length(&self) -> u64 {
        self.length + self.prefix.len() as u64
    }
}

#[derive(Clone, Default)]
pub struct MediaRegistry {
    entries: Arc<Mutex<VecDeque<(String, MediaEntry)>>>,
    thumbnails: Arc<Mutex<VecDeque<(String, MediaEntry)>>>,
}

impl MediaRegistry {
    /// Remembers a video and returns its token. The same file registered again replaces its earlier token.
    pub fn register(&self, entry: MediaEntry) -> String {
        Self::remember(&self.entries, entry, MAX_ENTRIES)
    }

    /// Remembers a video for a card thumbnail, in the list kept apart from `register`'s.
    pub fn register_thumbnail(&self, entry: MediaEntry) -> String {
        Self::remember(&self.thumbnails, entry, MAX_THUMBNAIL_ENTRIES)
    }

    fn remember(
        list: &Mutex<VecDeque<(String, MediaEntry)>>,
        entry: MediaEntry,
        limit: usize,
    ) -> String {
        // 122 random bits from the operating system's generator: not guessable, and carries nothing about the file.
        let token = Uuid::new_v4().simple().to_string();
        let mut entries = list.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|(_, known)| {
            !(known.library_id == entry.library_id && known.path == entry.path)
        });
        entries.push_back((token.clone(), entry));
        while entries.len() > limit {
            entries.pop_front();
        }
        token
    }

    pub fn lookup(&self, token: &str) -> Option<MediaEntry> {
        [&self.entries, &self.thumbnails]
            .into_iter()
            .find_map(|list| {
                let entries = list.lock().unwrap_or_else(|e| e.into_inner());
                entries
                    .iter()
                    .find(|(known, _)| known == token)
                    .map(|(_, entry)| entry.clone())
            })
    }
}

/// A token as issued: 32 lowercase hexadecimal characters.
pub fn is_token(candidate: &str) -> bool {
    candidate.len() == 32
        && candidate
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

/// The token in an address, and which sound track to play when it names one: `<token>` or `<token>-<n>`.
pub fn parse_address(address: &str) -> Option<(&str, Option<usize>)> {
    let (token, sound) = match address.split_once('-') {
        None => (address, None),
        Some((token, digits)) => {
            let plain =
                (1..=2).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit());
            (token, Some(plain.then(|| digits.parse().ok())??))
        }
    };
    is_token(token).then_some((token, sound))
}

#[derive(Debug, PartialEq, Eq)]
pub enum ByteRange {
    /// Bytes `start..=end`, already limited to the file and to `CHUNK_BYTES`.
    Satisfiable {
        start: u64,
        end: u64,
    },
    NotSatisfiable,
}

/// Which part of a `length`-byte file a `Range` header asks for. A missing or unreadable header counts as "from the
/// start"; only the first range of a list is served; a request past the end can't be satisfied.
pub fn parse_range(header: Option<&str>, length: u64) -> ByteRange {
    if length == 0 {
        return ByteRange::NotSatisfiable;
    }
    let last = length - 1;
    let limit = |start: u64, end: u64| ByteRange::Satisfiable {
        start,
        end: end.min(last).min(start.saturating_add(CHUNK_BYTES - 1)),
    };
    let from_start = limit(0, last);
    let Some(header) = header else {
        return from_start;
    };
    let Some(spec) = header.trim().strip_prefix("bytes=") else {
        return from_start;
    };
    let first = spec.split(',').next().unwrap_or("").trim();
    let Some((from, to)) = first.split_once('-') else {
        return from_start;
    };
    let (from, to) = (from.trim(), to.trim());
    if from.is_empty() {
        // "-n": the last n bytes.
        return match to.parse::<u64>() {
            Ok(0) => ByteRange::NotSatisfiable,
            Ok(n) => limit(length.saturating_sub(n), last),
            Err(_) => from_start,
        };
    }
    let Ok(start) = from.parse::<u64>() else {
        return from_start;
    };
    if start >= length {
        return ByteRange::NotSatisfiable;
    }
    if to.is_empty() {
        return limit(start, last);
    }
    match to.parse::<u64>() {
        Ok(end) if end >= start => limit(start, end),
        Ok(_) => ByteRange::NotSatisfiable,
        Err(_) => from_start,
    }
}

pub struct MediaResponse {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl MediaResponse {
    pub fn plain(status: u16, message: &str) -> Self {
        Self {
            status,
            headers: common_headers("text/plain; charset=utf-8", message.len() as u64),
            body: message.as_bytes().to_vec(),
        }
    }
}

fn common_headers(content_type: &str, length: u64) -> Vec<(&'static str, String)> {
    vec![
        ("Content-Type", content_type.to_string()),
        ("Content-Length", length.to_string()),
        ("Accept-Ranges", "bytes".to_string()),
        ("Cache-Control", "no-store".to_string()),
        ("X-Content-Type-Options", "nosniff".to_string()),
        ("Access-Control-Allow-Origin", "*".to_string()),
    ]
}

/// The response to one request for `entry`: a part of its prefix and file, one after the other. `read(start, end)`
/// returns bytes `start..=end` of the file. `head` sends the headers only. `changes` are put in place of the bytes at
/// their positions: that is how one sound track is chosen (`sound_tracks`) and subtitles are hidden (`mp4_subtitles`).
pub fn respond(
    entry: &MediaEntry,
    changes: &[(u64, Vec<u8>)],
    range_header: Option<&str>,
    head: bool,
    read: impl FnOnce(u64, u64) -> std::io::Result<Vec<u8>>,
) -> MediaResponse {
    let length = entry.served_length();
    let whole = entry.whole && range_header.is_none() && length > 0;
    let part = if whole {
        ByteRange::Satisfiable {
            start: 0,
            end: length - 1,
        }
    } else {
        parse_range(range_header, length)
    };
    let status = if whole { 200 } else { 206 };
    match part {
        ByteRange::NotSatisfiable if length == 0 && range_header.is_none() => {
            let mut response = MediaResponse::plain(200, "");
            response.headers = common_headers(entry.mime, 0);
            response
        }
        ByteRange::NotSatisfiable => {
            let mut response = MediaResponse::plain(416, "Range not satisfiable");
            response
                .headers
                .push(("Content-Range", format!("bytes */{length}")));
            response
        }
        ByteRange::Satisfiable { start, end } => {
            let count = end - start + 1;
            let mut headers = common_headers(entry.mime, count);
            if !whole {
                headers.push(("Content-Range", format!("bytes {start}-{end}/{length}")));
            }
            if head {
                return MediaResponse {
                    status,
                    headers,
                    body: Vec::new(),
                };
            }
            let own = entry.prefix.len() as u64;
            let from_prefix = &entry.prefix[start.min(own) as usize..(end + 1).min(own) as usize];
            let from_file = if end < own {
                Ok(Vec::new())
            } else {
                read(start.max(own) - own, end - own)
            };
            match from_file.map(|bytes| [from_prefix, &bytes].concat()) {
                Ok(mut body) if body.len() as u64 == count => {
                    for (at, bytes) in changes {
                        for (position, byte) in (*at..).zip(bytes) {
                            if (start..=end).contains(&position) {
                                body[(position - start) as usize] = *byte;
                            }
                        }
                    }
                    MediaResponse {
                        status,
                        headers,
                        body,
                    }
                }
                // The file got shorter or couldn't be read: say so rather than send part of it.
                _ => MediaResponse::plain(410, "The file changed or can't be read"),
            }
        }
    }
}

#[cfg(test)]
#[path = "media_stream_tests.rs"]
mod tests;
