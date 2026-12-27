//! Lets a web view that can't open MKV play one as MP4, without converting anything or writing a copy.
//!
//! An MP4 file is an index (`moov`) plus media data (`mdat`), and the index may point anywhere inside that data. So the
//! app reads where each frame sits in the MKV file, writes an MP4 index that points at those places, and serves the
//! index followed by the MKV file itself, unchanged, as the media data. Only the index is kept in memory.
//!
//! Reading the frame positions means passing over the whole file once. Every size in the file is untrusted: sizes are
//! checked before anything is read into memory, and frames that end past the file are left out.

use crate::sound_tracks::{mkv_track, SoundTrack, Sounds};
use std::io::{BufReader, ErrorKind, Read, Seek, SeekFrom};

/// Read at a time; frames smaller than this cost no seek.
const BUFFER_BYTES: usize = 256 * 1024;
/// Largest `Tracks` or `Info` element read into memory.
pub(crate) const MAX_HEADER_BYTES: u64 = 16 * 1024 * 1024;
/// Most frames indexed over all tracks: more than 24 hours of video with sound.
const MAX_FRAMES: usize = 8_000_000;
/// A thumbnail's index ends after this much of the video, or this many bytes into the film data.
const THUMBNAIL_NS: i128 = 2_000_000_000;
const THUMBNAIL_BYTES: u64 = 64 * 1024 * 1024;
/// How far into the film, in percent, a thumbnail's index has one more frame each, for a film that starts black.
/// `src/thumbnailLoaders.ts` looks at the same places.
const LATER_PERCENT: [i128; 3] = [10, 25, 50];
const VIDEO_TIMESCALE: u64 = 90_000;
const MOVIE_TIMESCALE: u64 = 1_000;

#[derive(Debug, PartialEq, Eq)]
pub enum MkvError {
    Damaged,
    TooLong,
    /// Names what the file holds that can't be played.
    Unsupported(String),
    Cancelled,
}

impl MkvError {
    pub fn message(&self) -> String {
        match self {
            MkvError::Damaged => {
                "This MKV file is damaged or not an MKV file, so it can't be played here.".into()
            }
            MkvError::TooLong => "This MKV file is too long to be played here.".into(),
            MkvError::Unsupported(what) => format!(
                "This MKV file holds {what}, which can't be played here. H.264 and H.265 video with AAC, AC-3 or MP3 sound plays."
            ),
            MkvError::Cancelled => "Another video was chosen.".into(),
        }
    }
}

fn unsupported<T>(what: &str) -> Result<T, MkvError> {
    Err(MkvError::Unsupported(what.into()))
}

/// Position-tracking reader over the file.
pub(crate) struct Source<R> {
    inner: BufReader<R>,
    pub(crate) at: u64,
    length: u64,
}

impl<R: Read + Seek> Source<R> {
    /// `file` must stand at its start.
    pub(crate) fn new(file: R, length: u64, buffer: usize) -> Self {
        Source {
            inner: BufReader::with_capacity(buffer, file),
            at: 0,
            length,
        }
    }

    /// Fills `into`, or `None` at the end of the file. A failing disk also ends the walk.
    pub(crate) fn fill(&mut self, into: &mut [u8]) -> Option<()> {
        loop {
            match self.inner.read_exact(into) {
                Ok(()) => break,
                Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                Err(_) => return None,
            }
        }
        self.at += into.len() as u64;
        Some(())
    }

    fn byte(&mut self) -> Option<u8> {
        let mut byte = [0];
        self.fill(&mut byte)?;
        Some(byte[0])
    }

    pub(crate) fn take(&mut self, size: u64) -> Option<Vec<u8>> {
        if size > self.length.saturating_sub(self.at) {
            return None;
        }
        let mut bytes = vec![0; usize::try_from(size).ok()?];
        self.fill(&mut bytes)?;
        Some(bytes)
    }

    pub(crate) fn go_to(&mut self, target: u64) -> Option<()> {
        if target > self.length {
            return None;
        }
        self.inner
            .seek_relative(target as i64 - self.at as i64)
            .ok()?;
        self.at = target;
        Some(())
    }

    pub(crate) fn element_id(&mut self) -> Option<u32> {
        let first = self.byte()?;
        let more = first.leading_zeros();
        if more > 3 {
            return None;
        }
        let mut id = u32::from(first);
        for _ in 0..more {
            id = id << 8 | u32::from(self.byte()?);
        }
        Some(id)
    }

    /// A variable-length number; `None` inside means "unknown size".
    pub(crate) fn number(&mut self) -> Option<Option<u64>> {
        let first = self.byte()?;
        let more = first.leading_zeros();
        if more > 7 {
            return None;
        }
        let mut value = u64::from(first) & ((1 << (7 - more)) - 1);
        for _ in 0..more {
            value = value << 8 | u64::from(self.byte()?);
        }
        let unknown = (1 << (7 * (more + 1))) - 1;
        Some((value != unknown).then_some(value))
    }
}

/// Number at the start of `bytes` and its length.
fn number_in(bytes: &[u8]) -> Option<(u64, usize)> {
    let first = *bytes.first()?;
    let more = first.leading_zeros() as usize;
    if more > 7 {
        return None;
    }
    let mut value = u64::from(first) & ((1 << (7 - more)) - 1);
    for byte in bytes.get(1..=more)? {
        value = value << 8 | u64::from(*byte);
    }
    Some((value, more + 1))
}

/// The child elements of an element already in memory. Stops at the first broken one.
pub(crate) fn children(mut bytes: &[u8]) -> Vec<(u32, &[u8])> {
    let mut found = Vec::new();
    while let Some(first) = bytes.first() {
        let id_length = first.leading_zeros() as usize + 1;
        if id_length > 4 || bytes.len() < id_length {
            break;
        }
        let id = bytes[..id_length]
            .iter()
            .fold(0u32, |id, byte| id << 8 | u32::from(*byte));
        let Some((size, size_length)) = number_in(&bytes[id_length..]) else {
            break;
        };
        let from = id_length + size_length;
        let Some(body) = usize::try_from(size)
            .ok()
            .and_then(|size| bytes.get(from..from.checked_add(size)?))
        else {
            break;
        };
        found.push((id, body));
        bytes = &bytes[from + body.len()..];
    }
    found
}

pub(crate) fn unsigned(bytes: &[u8]) -> u64 {
    bytes
        .iter()
        .take(8)
        .fold(0, |value, byte| value << 8 | u64::from(*byte))
}

/// A short text in `entry`, without control characters.
pub(crate) fn text_of(entry: &[u8], wanted: u32) -> Option<String> {
    let found = children(entry).into_iter().find(|(id, _)| *id == wanted);
    found.map(|(_, body)| {
        let text = String::from_utf8_lossy(body);
        let shown = text.chars().filter(|letter| !letter.is_control());
        shown.take(200).collect::<String>().trim().to_string()
    })
}

/// A track's language, empty when the file doesn't know it.
pub(crate) fn language_of(entry: &[u8]) -> String {
    // The newer kind of language entry first. A file without any means English, says the format.
    let language = text_of(entry, 0x22B59D)
        .or_else(|| text_of(entry, 0x22B59C))
        .unwrap_or_else(|| "eng".into());
    if matches!(language.as_str(), "und" | "mis" | "mul" | "zxx") {
        String::new()
    } else {
        language
    }
}

fn float(bytes: &[u8]) -> f64 {
    match bytes.len() {
        4 => f64::from(f32::from_bits(unsigned(bytes) as u32)),
        8 => f64::from_bits(unsigned(bytes)),
        _ => 0.0,
    }
}

#[derive(Default)]
pub(crate) struct Track {
    number: u64,
    pub(crate) kind: u64,
    pub(crate) codec: String,
    private: Vec<u8>,
    pub(crate) preferred: bool,
    /// Frame length in nanoseconds, when the file states it.
    frame_ns: u64,
    encoded: bool,
    width: u64,
    height: u64,
    shown_width: u64,
    shown_height: u64,
    rate: f64,
    channels: u64,
}

pub(crate) fn read_track(entry: &[u8]) -> Track {
    let mut track = Track {
        preferred: true,
        rate: 8000.0,
        channels: 1,
        ..Track::default()
    };
    let mut in_pixels = true;
    for (id, body) in children(entry) {
        match id {
            0xD7 => track.number = unsigned(body),
            0x83 => track.kind = unsigned(body),
            0x86 => {
                track.codec = String::from_utf8_lossy(body)
                    .trim_end_matches('\0')
                    .to_string()
            }
            0x63A2 => track.private = body.to_vec(),
            0x88 => track.preferred = unsigned(body) != 0,
            0x23E383 => track.frame_ns = unsigned(body),
            0x6D80 => track.encoded = true,
            0xE0 => {
                for (id, body) in children(body) {
                    match id {
                        0xB0 => track.width = unsigned(body),
                        0xBA => track.height = unsigned(body),
                        0x54B0 => track.shown_width = unsigned(body),
                        0x54BA => track.shown_height = unsigned(body),
                        0x54B2 => in_pixels = unsigned(body) == 0,
                        _ => {}
                    }
                }
            }
            0xE1 => {
                for (id, body) in children(body) {
                    match id {
                        0xB5 => track.rate = float(body),
                        0x9F => track.channels = unsigned(body),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    if !in_pixels || track.shown_width == 0 || track.shown_height == 0 {
        (track.shown_width, track.shown_height) = (track.width, track.height);
    }
    track
}

const VIDEO: u64 = 1;
pub(crate) const AUDIO: u64 = 2;

pub(crate) fn plays(track: &Track) -> bool {
    if track.encoded {
        return false;
    }
    match track.codec.as_str() {
        "V_MPEG4/ISO/AVC" | "V_MPEGH/ISO/HEVC" => {
            track.private.len() > 6
                && (1..=16384).contains(&track.width)
                && (1..=16384).contains(&track.height)
        }
        "A_AAC" => track.private.len() >= 2,
        "A_AC3" | "A_MPEG/L3" => true,
        _ => false,
    }
}

/// What a track of this kind holds, in words for the message.
pub(crate) fn codec_name(codec: &str, kind: u64) -> &'static str {
    let known = [
        ("V_MPEG4/ISO/AVC", "H.264 video"),
        ("V_MPEGH/ISO/HEVC", "H.265 video"),
        ("V_VP8", "VP8 video"),
        ("V_VP9", "VP9 video"),
        ("V_AV1", "AV1 video"),
        ("V_MPEG1", "MPEG-1 video"),
        ("V_MPEG2", "MPEG-2 video"),
        ("V_MPEG4", "MPEG-4 (DivX or Xvid) video"),
        ("V_MS/VFW", "video in an older Windows format"),
        ("A_AAC", "AAC sound"),
        ("A_AC3", "AC-3 sound"),
        ("A_EAC3", "E-AC-3 (Dolby Digital Plus) sound"),
        ("A_MPEG/L3", "MP3 sound"),
        ("A_DTS", "DTS sound"),
        ("A_TRUEHD", "Dolby TrueHD sound"),
        ("A_FLAC", "FLAC sound"),
        ("A_OPUS", "Opus sound"),
        ("A_VORBIS", "Vorbis sound"),
        ("A_PCM", "uncompressed sound"),
    ];
    known.iter().find(|(id, _)| codec.starts_with(id)).map_or(
        if kind == VIDEO {
            "video in an unknown format"
        } else {
            "sound in an unknown format"
        },
        |(_, name)| name,
    )
}

fn described(track: &Track) -> String {
    let name = codec_name(&track.codec, track.kind);
    if track.encoded {
        format!("{name} stored compressed or encrypted")
    } else {
        name.to_string()
    }
}

/// The first track the file prefers, or simply the first.
fn first_preferred<'a>(mut tracks: impl Iterator<Item = &'a Track> + Clone) -> usize {
    tracks.position(|track| track.preferred).unwrap_or(0)
}

/// The video track to play, the file's preferred one among those that play, and every sound track that plays.
fn choose(tracks: Vec<Track>) -> Result<(Track, Vec<Track>), MkvError> {
    let playable = |tracks: Vec<Track>| -> Result<Vec<Track>, MkvError> {
        let Some(first) = tracks.first().map(described) else {
            return Ok(Vec::new());
        };
        let playable: Vec<Track> = tracks.into_iter().filter(plays).collect();
        if playable.is_empty() {
            return unsupported(&first);
        }
        Ok(playable)
    };
    let (videos, rest): (Vec<Track>, Vec<Track>) =
        tracks.into_iter().partition(|track| track.kind == VIDEO);
    let mut videos = playable(videos)?;
    if videos.is_empty() {
        return unsupported("no video");
    }
    let video = videos.swap_remove(first_preferred(videos.iter()));
    let sounds = rest.into_iter().filter(|t| t.kind == AUDIO).collect();
    Ok((video, playable(sounds)?))
}

#[derive(Clone, Copy, Debug)]
struct Frame {
    at: u64,
    size: u32,
    /// In units of the file's timestamp scale; `None` for later frames packed into the same block.
    time: Option<i64>,
    key: bool,
}

/// The frames of one block whose content is `at..end` (the block's own header already read): their places and sizes.
fn unlace<R: Read + Seek>(source: &mut Source<R>, lacing: u8, end: u64) -> Option<Vec<(u64, u32)>> {
    let mut sizes: Vec<u64> = Vec::new();
    if lacing != 0 {
        let count = usize::from(source.byte()?) + 1;
        match lacing {
            // Xiph: each size is a run of 255s and a last byte.
            1 => {
                for _ in 1..count {
                    let mut size = 0;
                    loop {
                        let byte = source.byte()?;
                        size += u64::from(byte);
                        if byte != 255 || source.at > end {
                            break;
                        }
                    }
                    sizes.push(size);
                }
            }
            // EBML: the first size, then signed differences.
            3 if count > 1 => {
                let mut size = i64::try_from(source.number()??).ok()?;
                sizes.push(size as u64);
                for _ in 2..count {
                    let from = source.at;
                    let raw = i64::try_from(source.number()??).ok()?;
                    let bias = (1i64 << (7 * (source.at - from) - 1)) - 1;
                    size = size.checked_add(raw - bias)?;
                    sizes.push(u64::try_from(size).ok()?);
                }
            }
            2 => {
                let each = end.checked_sub(source.at)? / count as u64;
                sizes = vec![each; count - 1];
            }
            _ => {}
        }
    }
    let mut at = source.at;
    let mut frames = Vec::with_capacity(sizes.len() + 1);
    for size in sizes {
        let next = at.checked_add(size).filter(|next| *next <= end)?;
        frames.push((at, u32::try_from(size).ok()?));
        at = next;
    }
    frames.push((at, u32::try_from(end.checked_sub(at)?).ok()?));
    Some(frames)
}

struct Walk {
    scale: u64,
    video: Track,
    video_frames: Vec<Frame>,
    /// The sound tracks that play and have frames, in file order.
    sounds: Vec<(Track, Vec<Frame>)>,
    /// Every sound track of the file and its number; empty when only one could be kept.
    listed: Vec<(u64, SoundTrack)>,
    /// The film's length in nanoseconds, when a thumbnail has frames from further in.
    film_ns: Option<i128>,
}

/// Passes over the file once and notes where every frame of the chosen tracks is. For a `thumbnail` it stops early and
/// leaves the sound out.
fn walk<R: Read + Seek>(
    source: &mut Source<R>,
    thumbnail: bool,
    max_frames: usize,
    cancelled: &dyn Fn() -> bool,
) -> Result<Walk, MkvError> {
    if source.element_id() != Some(0x1A45_DFA3) {
        return Err(MkvError::Damaged);
    }
    let header = source
        .number()
        .flatten()
        .and_then(|size| source.at.checked_add(size));
    header
        .and_then(|end| source.go_to(end))
        .ok_or(MkvError::Damaged)?;
    let mut scale = 1_000_000;
    let mut chosen: Option<Track> = None;
    let mut video_frames = Vec::new();
    let mut sounds: Vec<(Track, Vec<Frame>)> = Vec::new();
    let mut listed = Vec::new();
    let mut sound_count = 0;
    let mut cluster_time = 0i64;
    let mut elements = 0u32;
    // Segments, clusters and block groups are entered, everything else is passed over, so an unknown size (a recording
    // that was cut off) needs no special care. A broken or missing end just ends the walk.
    let mut group: Option<(u64, usize)> = None;
    let mut film_from: Option<u64> = None;
    let (mut segment_from, mut cues_at, mut film_length) = (0, None, 0.0);
    while let Some(id) = source.element_id() {
        elements = elements.wrapping_add(1);
        if elements.is_multiple_of(1024) && cancelled() {
            return Err(MkvError::Cancelled);
        }
        let Some(size) = source.number() else { break };
        if id == 0x1F43_B675 {
            film_from.get_or_insert(source.at);
        }
        // Only where a new block starts: what follows a block in its group says whether a player can start there.
        if thumbnail && matches!(id, 0xA0 | 0xA3 | 0x1F43_B675) {
            let times = || video_frames.iter().filter_map(|frame: &Frame| frame.time);
            let shown = times()
                .next()
                .zip(times().next_back())
                .map_or(0, |(first, last)| {
                    (i128::from(last) - i128::from(first)) * i128::from(scale)
                });
            if shown >= THUMBNAIL_NS
                || film_from.is_some_and(|from| source.at - from > THUMBNAIL_BYTES)
            {
                break;
            }
        }
        if id == 0x1853_8067 {
            segment_from = source.at;
        }
        if matches!(id, 0x1853_8067 | 0x1F43_B675) {
            group = None;
            continue;
        }
        let Some(end) = size.and_then(|size| source.at.checked_add(size)) else {
            break;
        };
        if group.is_some_and(|(group_end, _)| source.at > group_end) {
            group = None;
        }
        match id {
            // The list of where things are. It is only needed for the table of key frames.
            0x114D_9B74 if thumbnail && end - source.at <= MAX_HEADER_BYTES => {
                let Some(body) = source.take(end - source.at) else {
                    break;
                };
                cues_at = children(&body)
                    .into_iter()
                    .filter(|(id, _)| *id == 0x4DBB)
                    .find(|(_, entry)| child_number(entry, 0x53AB) == Some(0x1C53_BB6B))
                    .and_then(|(_, entry)| child_number(entry, 0x53AC))
                    .and_then(|place| place.checked_add(segment_from))
                    .or(cues_at);
            }
            0x1549_A966 | 0x1654_AE6B => {
                if end - source.at > MAX_HEADER_BYTES {
                    return Err(MkvError::Damaged);
                }
                let Some(body) = source.take(end - source.at) else {
                    break;
                };
                if id == 0x1549_A966 {
                    for (id, body) in children(&body) {
                        if id == 0x2AD7B1 {
                            scale = unsigned(body).clamp(1, 1_000_000_000);
                        }
                        if id == 0x4489 {
                            film_length = float(body);
                        }
                    }
                } else if chosen.is_none() {
                    let mut tracks = Vec::new();
                    for (_, entry) in children(&body).into_iter().filter(|(id, _)| *id == 0xAE) {
                        let track = read_track(entry);
                        if track.kind == AUDIO && !thumbnail {
                            listed.push((track.number, mkv_track(entry)));
                        }
                        if track.kind == VIDEO || !thumbnail {
                            tracks.push(track);
                        }
                    }
                    let (video, playable) = choose(tracks)?;
                    chosen = Some(video);
                    sounds = playable.into_iter().map(|t| (t, Vec::new())).collect();
                }
            }
            0xE7 => {
                let Some(body) = source.take((end - source.at).min(8)) else {
                    break;
                };
                cluster_time = i64::try_from(unsigned(&body)).unwrap_or(0);
            }
            0xA0 => {
                group = Some((end, video_frames.len()));
                continue;
            }
            // A frame that refers to another one is not a place to start from.
            0xFB => {
                if let Some((_, video_from)) = group {
                    video_frames[video_from..]
                        .iter_mut()
                        .for_each(|frame: &mut Frame| frame.key = false);
                }
            }
            0xA3 | 0xA1 => {
                let Some(video) = &chosen else {
                    return Err(MkvError::Damaged);
                };
                if end > source.length {
                    break;
                }
                let Some(Some(number)) = source.number() else {
                    break;
                };
                let is_video = number == video.number;
                let frames = if is_video {
                    Some(&mut video_frames)
                } else {
                    let sound = sounds.iter_mut().find(|(track, _)| track.number == number);
                    sound.map(|(_, frames)| frames)
                };
                if let Some(frames) = frames {
                    let mut head = [0; 3];
                    if source.fill(&mut head).is_none() || source.at > end {
                        break;
                    }
                    let time = cluster_time
                        .saturating_add(i64::from(i16::from_be_bytes([head[0], head[1]])));
                    let before = frames.len();
                    let Some(places) = unlace(source, head[2] >> 1 & 3, end) else {
                        break;
                    };
                    let key = id == 0xA1 || head[2] & 0x80 != 0;
                    for (nth, (at, size)) in places.into_iter().enumerate() {
                        if size > 0 {
                            frames.push(Frame {
                                at,
                                size,
                                time: (nth == 0).then_some(time),
                                key,
                            });
                        }
                    }
                    if !is_video {
                        sound_count += frames.len() - before;
                    }
                    if video_frames.len() + sound_count > max_frames {
                        if sounds.len() < 2 {
                            return Err(MkvError::TooLong);
                        }
                        // Too long for a choice: only the sound that plays first is kept.
                        let first = first_preferred(sounds.iter().map(|(track, _)| track));
                        sounds = vec![sounds.swap_remove(first)];
                        sound_count = sounds[0].1.len();
                        listed.clear();
                    }
                }
            }
            _ => {}
        }
        if source.go_to(end).is_none() {
            break;
        }
    }
    let video = chosen.ok_or(MkvError::Damaged)?;
    sounds.retain(|(_, frames)| !frames.is_empty());
    if video_frames.is_empty() {
        return Err(MkvError::Damaged);
    }
    let mut film_ns = None;
    // A length that is not a number becomes zero, and an endless one 30 years.
    let length_ns = (film_length * scale as f64).min(1e18) as i128;
    if let Some(cues_at) = cues_at.filter(|_| thumbnail && length_ns > 0) {
        let later = Later {
            segment_from,
            cues_at,
            track: video.number,
            scale: i128::from(scale),
            length_ns,
        };
        let from = video_frames.len();
        later.add_frames(source, &mut video_frames);
        film_ns = (video_frames.len() > from).then_some(length_ns);
    }
    Ok(Walk {
        film_ns,
        scale,
        video,
        video_frames,
        sounds,
        listed,
    })
}

pub(crate) fn child_number(entry: &[u8], wanted: u32) -> Option<u64> {
    children(entry)
        .into_iter()
        .find(|(id, _)| *id == wanted)
        .map(|(_, body)| unsigned(body))
}

/// Finds single key frames further into the film through its table of key frames (`Cues`), so that nothing between them
/// is read.
struct Later {
    segment_from: u64,
    cues_at: u64,
    track: u64,
    scale: i128,
    length_ns: i128,
}

impl Later {
    /// Adds the last key frame at or before each place. The table is only a hint: one that is missing, damaged or
    /// wrong adds nothing.
    fn add_frames<R: Read + Seek>(&self, source: &mut Source<R>, frames: &mut Vec<Frame>) {
        let points = self.key_frames(source).unwrap_or_default();
        let Some(mut last) = frames.iter().filter_map(|frame| frame.time).max() else {
            return;
        };
        for percent in LATER_PERCENT {
            let wanted = self.length_ns * percent / 100;
            let point = points
                .iter()
                .filter(|(time, _)| i128::from(*time) * self.scale <= wanted)
                .max_by_key(|(time, _)| *time);
            let Some(&(time, cluster_at)) = point.filter(|(time, _)| *time > last) else {
                continue;
            };
            if let Some(frame) = self.frame(source, cluster_at, time) {
                last = time;
                frames.push(frame);
            }
        }
    }

    /// When each key frame is shown, and where its cluster starts.
    fn key_frames<R: Read + Seek>(&self, source: &mut Source<R>) -> Option<Vec<(i64, u64)>> {
        source.go_to(self.cues_at)?;
        if source.element_id()? != 0x1C53_BB6B {
            return None;
        }
        let size = source.number()??;
        if size > MAX_HEADER_BYTES {
            return None;
        }
        let table = source.take(size)?;
        let mut points = Vec::new();
        for (_, point) in children(&table).into_iter().filter(|(id, _)| *id == 0xBB) {
            let time = child_number(point, 0xB3).and_then(|time| i64::try_from(time).ok());
            let place = children(point)
                .into_iter()
                .filter(|(id, _)| *id == 0xB7)
                .find(|(_, place)| child_number(place, 0xF7) == Some(self.track))
                .and_then(|(_, place)| child_number(place, 0xF1))
                .and_then(|place| place.checked_add(self.segment_from));
            points.extend(time.zip(place));
        }
        Some(points)
    }

    /// The key frame shown at `wanted` in the cluster at `cluster_at`, if it is really there.
    fn frame<R: Read + Seek>(
        &self,
        source: &mut Source<R>,
        cluster_at: u64,
        wanted: i64,
    ) -> Option<Frame> {
        source.go_to(cluster_at)?;
        if source.element_id()? != 0x1F43_B675 {
            return None;
        }
        source.number()?;
        let mut cluster_time = 0;
        while source.at - cluster_at <= THUMBNAIL_BYTES {
            let id = source.element_id()?;
            let size = source.number()??;
            let end = source.at.checked_add(size)?;
            match id {
                0x1F43_B675 => return None,
                0xA0 => continue,
                0xE7 => {
                    let body = source.take(size.min(8))?;
                    cluster_time = i64::try_from(unsigned(&body)).ok()?;
                }
                0xA3 | 0xA1 if end <= source.length && source.number()?? == self.track => {
                    let mut head = [0; 3];
                    source.fill(&mut head)?;
                    let time = cluster_time
                        .saturating_add(i64::from(i16::from_be_bytes([head[0], head[1]])));
                    if time == wanted {
                        let (at, size) = *unlace(source, head[2] >> 1 & 3, end)?.first()?;
                        let key = id == 0xA1 || head[2] & 0x80 != 0;
                        return (key && size > 0).then_some(Frame {
                            at,
                            size,
                            time: Some(time),
                            key,
                        });
                    }
                }
                _ => {}
            }
            source.go_to(end)?;
        }
        None
    }
}

fn boxed(kind: &[u8; 4], parts: &[&[u8]]) -> Vec<u8> {
    let size = 8 + parts.iter().map(|part| part.len()).sum::<usize>();
    let mut out = Vec::with_capacity(size);
    out.extend((size as u32).to_be_bytes());
    out.extend(kind);
    for part in parts {
        out.extend(*part);
    }
    out
}

/// A box whose content is a list of 32-bit numbers.
fn words(kind: &[u8; 4], numbers: &[u32]) -> Vec<u8> {
    let bytes: Vec<u8> = numbers.iter().flat_map(|n| n.to_be_bytes()).collect();
    boxed(kind, &[&bytes])
}

/// Equal neighbours as `(count, value)` pairs, the way MP4 stores durations and offsets.
fn runs(kind: &[u8; 4], values: impl Iterator<Item = u32>) -> Vec<u8> {
    let mut pairs: Vec<(u32, u32)> = Vec::new();
    for value in values {
        match pairs.last_mut() {
            Some((count, last)) if *last == value => *count += 1,
            _ => pairs.push((1, value)),
        }
    }
    let mut numbers = vec![0, pairs.len() as u32];
    numbers.extend(pairs.into_iter().flat_map(|(count, value)| [count, value]));
    words(kind, &numbers)
}

/// When each frame of a track is decoded and shown, in the track's own time units.
struct Times {
    timescale: u64,
    durations: Vec<u32>,
    /// Shown this much after decoding; empty when the frames are stored in the order they are shown.
    delays: Vec<u32>,
    /// Subtracted from every shown time by the edit list, so delays need not be negative.
    shift: u32,
    /// First shown time in nanoseconds.
    first_ns: i128,
    total: u64,
}

impl Times {
    /// Keeps the last frame on screen until `end_ns`.
    fn last_until(&mut self, end_ns: i128) {
        let whole = (end_ns - self.first_ns) * i128::from(self.timescale) / 1_000_000_000;
        let more = u32::try_from(whole - i128::from(self.total)).unwrap_or(0);
        if let Some(last) = self.durations.last_mut() {
            let longer = last.saturating_add(more);
            self.total += u64::from(longer - *last);
            *last = longer;
        }
    }
}

fn step(from: i64, to: i64) -> u32 {
    u32::try_from(to.saturating_sub(from)).unwrap_or(0)
}

fn video_times(frames: &[Frame], scale: u64, frame_ns: u64) -> Times {
    let units = |ns: i128| -> i64 {
        i64::try_from(ns * i128::from(VIDEO_TIMESCALE) / 1_000_000_000).unwrap_or(i64::MAX)
    };
    let usual = u32::try_from(units(i128::from(frame_ns)))
        .ok()
        .filter(|usual| (1..=900_000).contains(usual))
        .unwrap_or(3_750);
    let mut shown: Vec<i64> = Vec::with_capacity(frames.len());
    for frame in frames {
        let time = match frame.time {
            Some(time) => units(i128::from(time) * i128::from(scale)),
            None => shown.last().map_or(0, |last| last + i64::from(usual)),
        };
        shown.push(time);
    }
    // Frames are stored in decoding order. The shown times in rising order make a decoding clock that always runs
    // forward, and a fixed shift keeps every frame shown at or after its decoding.
    let mut decoded = shown.clone();
    decoded.sort_unstable();
    let shift = decoded
        .iter()
        .zip(&shown)
        .map(|(decoded, shown)| step(*shown, *decoded))
        .max()
        .unwrap_or(0);
    let mut durations: Vec<u32> = decoded
        .windows(2)
        .map(|pair| step(pair[0], pair[1]))
        .collect();
    durations.push(usual);
    let delays = if shift == 0 {
        Vec::new()
    } else {
        decoded
            .iter()
            .zip(&shown)
            .map(|(decoded, shown)| step(*decoded, shown.saturating_add(i64::from(shift))))
            .collect()
    };
    Times {
        timescale: VIDEO_TIMESCALE,
        total: durations.iter().map(|d| u64::from(*d)).sum(),
        durations,
        delays,
        shift,
        first_ns: i128::from(decoded[0]) * 1_000_000_000 / i128::from(VIDEO_TIMESCALE),
    }
}

/// Sound frames all last `samples` samples. The file's timestamps are rounded, so they only correct the clock when
/// they are more than 10 ms away from it (a gap in the recording).
fn sound_times(frames: &[Frame], scale: u64, rate: u64, samples: u32) -> Times {
    let units = |time: i64| -> i64 {
        i64::try_from(i128::from(time) * i128::from(scale) * i128::from(rate) / 1_000_000_000)
            .unwrap_or(i64::MAX)
    };
    let slack = (rate / 100) as i64;
    let first = units(frames[0].time.unwrap_or(0));
    let mut clock = first;
    let mut durations: Vec<u32> = Vec::with_capacity(frames.len());
    for (nth, frame) in frames.iter().enumerate() {
        if let (Some(time), Some(last)) = (frame.time.map(units), durations.last_mut()) {
            let gap = time.saturating_sub(clock);
            if gap.abs() > slack {
                let fixed = (i64::from(*last).saturating_add(gap)).clamp(1, i64::from(u32::MAX));
                clock = clock.saturating_add(fixed - i64::from(*last));
                *last = fixed as u32;
            }
        }
        debug_assert_eq!(nth, durations.len());
        durations.push(samples);
        clock = clock.saturating_add(i64::from(samples));
    }
    Times {
        timescale: rate,
        total: durations.iter().map(|d| u64::from(*d)).sum(),
        durations,
        delays: Vec::new(),
        shift: 0,
        first_ns: i128::from(first) * 1_000_000_000 / i128::from(rate),
    }
}

/// The sample description of the video track.
fn video_entry(track: &Track) -> Vec<u8> {
    let (kind, config): (&[u8; 4], &[u8; 4]) = if track.codec == "V_MPEG4/ISO/AVC" {
        (b"avc1", b"avcC")
    } else {
        (b"hvc1", b"hvcC")
    };
    let mut head = vec![0u8; 78];
    head[7] = 1;
    head[24..26].copy_from_slice(&(track.width as u16).to_be_bytes());
    head[26..28].copy_from_slice(&(track.height as u16).to_be_bytes());
    head[28..32].copy_from_slice(&0x0048_0000u32.to_be_bytes());
    head[32..36].copy_from_slice(&0x0048_0000u32.to_be_bytes());
    head[41] = 1;
    head[75] = 24;
    head[76..78].copy_from_slice(&[0xFF, 0xFF]);
    // Pixels that are not square, as on a DVD.
    let mut across = track.shown_width.min(1 << 20) * track.height;
    let mut down = track.shown_height.min(1 << 20) * track.width;
    let (mut a, mut b) = (across, down);
    while b != 0 {
        (a, b) = (b, a % b);
    }
    across /= a.max(1);
    down /= a.max(1);
    let shape = match (u32::try_from(across), u32::try_from(down)) {
        (Ok(across), Ok(down)) if across != down => words(b"pasp", &[across, down]),
        _ => Vec::new(),
    };
    boxed(kind, &[&head, &boxed(config, &[&track.private]), &shape])
}

struct Sound {
    entry: Vec<u8>,
    rate: u64,
    samples: u32,
}

const AAC_RATES: [u64; 13] = [
    96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000,
    7_350,
];

/// The sample description of the sound track. `first` is the start of its first frame.
fn sound_entry(track: &Track, first: &[u8]) -> Result<Sound, MkvError> {
    let stated = if (4_000.0..=192_000.0).contains(&track.rate) {
        track.rate as u64
    } else {
        48_000
    };
    let (kind, config, rate, samples): (&[u8; 4], Vec<u8>, u64, u32) = match track.codec.as_str() {
        "A_AAC" => {
            // The rate frames are counted in is the one in the AAC setup, not the doubled one HE-AAC plays at.
            let index = usize::from((track.private[0] & 7) << 1 | track.private[1] >> 7);
            let rate = AAC_RATES.get(index).copied().unwrap_or(stated);
            (b"mp4a", stream_config(0x40, &track.private), rate, 1024)
        }
        "A_MPEG/L3" => {
            let samples = if stated < 32_000 { 576 } else { 1152 };
            // macOS finds no sound in an MP4 whose MP3 track is labelled `mp4a`, the usual way; this label plays.
            (b".mp3", stream_config(0x6B, &[]), stated, samples)
        }
        _ => {
            if first.len() < 8 || first[..2] != [0x0B, 0x77] || first[4] >> 6 == 3 {
                return Err(MkvError::Damaged);
            }
            let bits = u32::from_be_bytes([first[4], first[5], first[6], first[7]]);
            let field = |from: u32, count: u32| bits >> (32 - from - count) & ((1 << count) - 1);
            let mode = field(16, 3);
            // Up to three optional 2-bit fields stand before the low-frequency flag.
            let skipped = 2 * u32::from(mode & 1 != 0 && mode != 1)
                + 2 * u32::from(mode & 4 != 0)
                + 2 * u32::from(mode == 2);
            let config = field(0, 2) << 22
                | field(8, 5) << 17
                | field(13, 3) << 14
                | mode << 11
                | field(19 + skipped, 1) << 10
                | field(2, 6) >> 1 << 5;
            let rate = [48_000, 44_100, 32_000][field(0, 2) as usize];
            let config = boxed(b"dac3", &[&config.to_be_bytes()[1..]]);
            (b"ac-3", config, rate, 1536)
        }
    };
    let mut head = vec![0u8; 28];
    head[7] = 1;
    head[16..18].copy_from_slice(&(track.channels.clamp(1, 8) as u16).to_be_bytes());
    head[18..20].copy_from_slice(&16u16.to_be_bytes());
    head[24..26].copy_from_slice(&(rate.min(65_535) as u16).to_be_bytes());
    Ok(Sound {
        entry: boxed(kind, &[&head, &config]),
        rate,
        samples,
    })
}

/// An `esds` box: which MPEG sound this is, and its setup bytes.
fn stream_config(object_type: u8, setup: &[u8]) -> Vec<u8> {
    let part = |tag: u8, body: &[u8]| -> Vec<u8> {
        let size = body.len() as u32;
        let septet = |shift: u32| (size >> shift) as u8 & 0x7F;
        let mut out = vec![
            tag,
            septet(21) | 0x80,
            septet(14) | 0x80,
            septet(7) | 0x80,
            septet(0),
        ];
        out.extend(body);
        out
    };
    let mut decoder = vec![object_type, 0x15];
    decoder.extend([0; 11]);
    if !setup.is_empty() {
        decoder.extend(part(5, setup));
    }
    let stream = [vec![0, 0, 0], part(4, &decoder), part(6, &[2])].concat();
    boxed(b"esds", &[&[0; 4], &part(3, &stream)])
}

const MATRIX: [u32; 9] = [0x1_0000, 0, 0, 0, 0x1_0000, 0, 0, 0, 0x4000_0000];

/// One `trak`, which a player uses by itself when it is `on`. `offset` is added to each frame's place; `start_ns` is the first shown time of the whole film.
fn track_box(
    id: u32,
    track: &Track,
    entry: &[u8],
    (frames, times): (&[Frame], &Times),
    offset: u64,
    start_ns: i128,
    on: bool,
) -> (Vec<u8>, u32) {
    let is_video = track.kind == VIDEO;
    let movie_units =
        |amount: u64| u32::try_from(amount * MOVIE_TIMESCALE / times.timescale).unwrap_or(u32::MAX);
    let wait = u32::try_from((times.first_ns - start_ns) / 1_000_000).unwrap_or(0);
    let length = movie_units(times.total);
    let mut edits = vec![0, 0];
    if wait > 0 {
        edits.extend([wait, u32::MAX, 0x1_0000]);
    }
    edits.extend([length, times.shift, 0x1_0000]);
    edits[1] = (edits.len() as u32 - 2) / 3;
    let whole = length.saturating_add(wait);

    let mut header = vec![if on { 3 } else { 2 }, 0, 0, id, 0, whole, 0, 0, 0];
    header.push(if is_video { 0 } else { 0x0100_0000 });
    header.extend(MATRIX);
    let (width, height) = if is_video {
        (track.shown_width, track.shown_height)
    } else {
        (0, 0)
    };
    header.extend([width.min(65_535) as u32, height.min(65_535) as u32].map(|side| side << 16));

    let mut media_header = vec![0x0100_0000, 0, 0, 0, 0, times.timescale as u32];
    media_header.extend([(times.total >> 32) as u32, times.total as u32, 0x55C4_0000]);
    let handler: &[u8] = if is_video {
        b"\0\0\0\0\0\0\0\0vide\0\0\0\0\0\0\0\0\0\0\0\0\0"
    } else {
        b"\0\0\0\0\0\0\0\0soun\0\0\0\0\0\0\0\0\0\0\0\0\0"
    };
    let kind_header = if is_video {
        words(b"vmhd", &[1, 0, 0])
    } else {
        words(b"smhd", &[0, 0])
    };
    let count = frames.len() as u32;
    let sizes = [0, 0, count]
        .into_iter()
        .chain(frames.iter().map(|frame| frame.size));
    let places: Vec<u8> = [0u32.to_be_bytes(), count.to_be_bytes()]
        .concat()
        .into_iter()
        .chain(frames.iter().flat_map(|f| (f.at + offset).to_be_bytes()))
        .collect();
    let mut tables = vec![
        boxed(b"stsd", &[&[0, 0, 0, 0, 0, 0, 0, 1], entry]),
        runs(b"stts", times.durations.iter().copied()),
        words(b"stsc", &[0, 1, 1, 1, 1]),
        words(b"stsz", &sizes.collect::<Vec<_>>()),
        boxed(b"co64", &[&places]),
    ];
    if !times.delays.is_empty() {
        tables.push(runs(b"ctts", times.delays.iter().copied()));
    }
    if is_video {
        let keys: Vec<u32> = (1u32..)
            .zip(frames)
            .filter(|(_, frame)| frame.key)
            .map(|(nth, _)| nth)
            .collect();
        tables.push(words(b"stss", &[vec![0, keys.len() as u32], keys].concat()));
    }
    let table = boxed(b"stbl", &[&tables.concat()]);
    // The media is in this same file.
    let place = boxed(
        b"dinf",
        &[&boxed(
            b"dref",
            &[&[0, 0, 0, 0, 0, 0, 0, 1], &words(b"url ", &[1])],
        )],
    );
    let media = boxed(
        b"mdia",
        &[
            &words(b"mdhd", &media_header),
            &boxed(b"hdlr", &[handler]),
            &boxed(b"minf", &[&kind_header, &place, &table]),
        ],
    );
    let edits = boxed(b"edts", &[&words(b"elst", &edits)]);
    (
        boxed(b"trak", &[&words(b"tkhd", &header), &edits, &media]),
        whole,
    )
}

/// What `mp4_prefix` makes of an MKV file.
#[derive(Debug, PartialEq, Eq)]
pub struct Index {
    /// The bytes to serve before the MKV file so that both together are an MP4 file.
    pub bytes: Vec<u8>,
    pub sounds: Sounds,
}

/// Makes the MP4 index of a whole film with all its sound tracks that play. `length` is the file's length.
pub fn mp4_prefix<R: Read + Seek>(
    file: R,
    length: u64,
    cancelled: &dyn Fn() -> bool,
) -> Result<Index, MkvError> {
    index_of(file, length, false, MAX_FRAMES, cancelled)
}

/// Like `mp4_prefix`, but only for the first two seconds of the picture, without sound, and one key frame at each of
/// `LATER_PERCENT`, so that a film of any size needs a small read. A file without a table of key frames has only the
/// first two seconds: to a player it is a short clip.
pub fn thumbnail_prefix<R: Read + Seek>(file: R, length: u64) -> Result<Vec<u8>, MkvError> {
    index_of(file, length, true, MAX_FRAMES, &|| false).map(|index| index.bytes)
}

fn index_of<R: Read + Seek>(
    file: R,
    length: u64,
    thumbnail: bool,
    max_frames: usize,
    cancelled: &dyn Fn() -> bool,
) -> Result<Index, MkvError> {
    let mut source = Source::new(file, length, BUFFER_BYTES);
    let walked = walk(&mut source, thumbnail, max_frames, cancelled)?;
    let video = &walked.video;
    let picture = video_entry(video);
    let mut video_times = video_times(&walked.video_frames, walked.scale, video.frame_ns);
    if let Some(film_ns) = walked.film_ns {
        video_times.last_until(film_ns);
    }
    let mut sounds = Vec::new();
    for (track, frames) in &walked.sounds {
        let first = frames[0];
        source
            .inner
            .seek(SeekFrom::Start(first.at))
            .map_err(|_| MkvError::Damaged)?;
        source.at = first.at;
        let start = source
            .take(u64::from(first.size.min(8)))
            .ok_or(MkvError::Damaged)?;
        // One damaged track among several is left out.
        if let Ok(sound) = sound_entry(track, &start) {
            let times = sound_times(frames, walked.scale, sound.rate, sound.samples);
            sounds.push((track, frames, sound.entry, times));
        }
    }
    if sounds.is_empty() && !walked.sounds.is_empty() {
        return Err(MkvError::Damaged);
    }
    let start_ns = sounds
        .iter()
        .map(|(.., times)| times.first_ns)
        .fold(video_times.first_ns, i128::min);
    let plays_first = first_preferred(sounds.iter().map(|(track, ..)| *track));
    let build = |offset: u64| -> Vec<u8> {
        let (mut tracks, mut whole) = track_box(
            1,
            video,
            &picture,
            (&walked.video_frames, &video_times),
            offset,
            start_ns,
            true,
        );
        for (nth, (track, frames, entry, times)) in sounds.iter().enumerate() {
            let on = nth == plays_first;
            let id = nth as u32 + 2;
            let (bytes, length) =
                track_box(id, track, entry, (frames, times), offset, start_ns, on);
            whole = whole.max(length);
            tracks.extend(bytes);
        }
        let mut header = vec![
            0,
            0,
            0,
            MOVIE_TIMESCALE as u32,
            whole,
            0x1_0000,
            0x0100_0000,
        ];
        header.extend([0, 0]);
        header.extend(MATRIX);
        header.extend([0, 0, 0, 0, 0, 0, sounds.len() as u32 + 2]);
        [
            boxed(b"ftyp", &[b"isom\0\0\x02\0isomiso2mp41"]),
            boxed(b"moov", &[&words(b"mvhd", &header), &tracks]),
            // The long form of the size: the MKV file may be larger than 4 GiB.
            [
                &1u32.to_be_bytes()[..],
                b"mdat",
                &(length + 16).to_be_bytes(),
            ]
            .concat(),
        ]
        .concat()
    };
    // Places are stored at a fixed width, so the prefix is as long as the first try whatever they are.
    let size = build(0).len() as u64;
    let bytes = build(size);
    let listed = walked.listed.iter().map(|(number, track)| {
        let inside = sounds.iter().any(|(sound, ..)| sound.number == *number);
        let mut track = track.clone();
        if !inside {
            track.mime_type.clear();
        }
        (track, inside)
    });
    // Without the last box, whose size counts the MKV file too.
    let sounds = Sounds::in_index(listed.collect(), &bytes[..bytes.len() - 16]);
    Ok(Index { bytes, sounds })
}

#[cfg(test)]
#[path = "mkv_index_tests.rs"]
pub(crate) mod tests;
