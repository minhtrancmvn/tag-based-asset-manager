//! Reads the text subtitles stored inside an MKV file.
//!
//! Each line is a small block of its own, spread over the whole film. The tracks are listed from the file's start, and
//! one track is read only when it is asked for: through the file's table of positions (`Cues`), which usually lists
//! every subtitle block, or else by passing over the whole file. Every size and position in the file is untrusted, and
//! the text only ever becomes WebVTT cue markup (`subtitles`), never HTML.

use crate::mkv_index::{child_number, children, unsigned, Source, MAX_HEADER_BYTES};
use crate::subtitles::{decode, srt_markup, Cue, MAX_CUES};
use serde::Serialize;
use std::io::{Read, Seek};

/// Read at a time: small where the table says where to look, large for a pass over the whole file.
const TABLE_BUFFER: usize = 4 * 1024;
const PASS_BUFFER: usize = 256 * 1024;
const MAX_TRACKS: usize = 40;
/// Largest line, also after unpacking, and most text read for one track.
const MAX_LINE_BYTES: u64 = 64 * 1024;
const MAX_TEXT_BYTES: usize = 16 * 1024 * 1024;
/// How far into the film data its first picture and sound are looked for.
const START_BYTES: u64 = 16 * 1024 * 1024;
/// A line that doesn't say how long it stays is shown until the next one, but no longer than this.
const USUAL_NS: i128 = 5_000_000_000;

const SEGMENT: u32 = 0x1853_8067;
const CLUSTER: u32 = 0x1F43_B675;
const CUES: u32 = 0x1C53_BB6B;
const BLOCK_GROUP: u32 = 0xA0;

#[derive(Debug, Serialize, PartialEq, Clone)]
pub struct Track {
    pub number: u64,
    pub title: String,
    /// `en` or `eng`; empty when the file doesn't know.
    pub language: String,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct Listed {
    pub tracks: Vec<Track>,
    /// Tracks stored as pictures, and others that can't be shown.
    pub pictures: usize,
    pub unsupported: usize,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Loaded {
    Cues {
        cues: Vec<Cue>,
    },
    /// The table doesn't list this track, and passing over a file this large waits for the person's word.
    NeedsFullRead {
        bytes: u64,
    },
    Stopped,
}

#[derive(Clone, Copy, PartialEq)]
enum Format {
    SubRip,
    Ass,
    WebVtt,
    /// FFmpeg's older form of WebVTT: a line with the cue's name and one with its settings stand before the text.
    NamedWebVtt,
}

enum Packing {
    Plain,
    Zlib,
    /// Every line's first bytes are stored once, here.
    Prefix(Vec<u8>),
}

struct Subtitle {
    track: Track,
    format: Format,
    packing: Packing,
}

struct Head {
    segment_from: u64,
    /// Where the first cluster starts.
    film_from: u64,
    cues_at: Option<u64>,
    scale: i128,
    subtitles: Vec<Subtitle>,
    /// Numbers of the picture and sound tracks.
    played: Vec<u64>,
    pictures: usize,
    unsupported: usize,
}

/// The subtitles a file holds. One that can't be read this way has none.
pub fn list<R: Read + Seek>(file: R, length: u64) -> Listed {
    let mut source = Source::new(file, length, TABLE_BUFFER);
    let Some(head) = head(&mut source) else {
        return Listed::default();
    };
    Listed {
        tracks: head.subtitles.into_iter().map(|one| one.track).collect(),
        pictures: head.pictures,
        unsupported: head.unsupported,
    }
}

/// The lines of the track `number`. `from_start` counts their times from the film's first picture or sound, as a player
/// that gets the MP4 index (`mkv_index`) does; one that gets the MKV itself keeps the times in the file. `most_unasked`
/// is the largest file passed over without `read_all`. `None` when the file has no such track or it holds no line.
pub fn load<R: Read + Seek>(
    mut file: R,
    length: u64,
    number: u64,
    from_start: bool,
    read_all: bool,
    most_unasked: u64,
    cancelled: &dyn Fn() -> bool,
) -> Option<Loaded> {
    let mut source = Source::new(&mut file, length, TABLE_BUFFER);
    let head = head(&mut source)?;
    let subtitle = head
        .subtitles
        .iter()
        .find(|one| one.track.number == number)?;
    let start_ns = if from_start {
        head.start_ns(&mut source).unwrap_or(0)
    } else {
        0
    };
    let mut lines = Lines {
        subtitle,
        found: Vec::new(),
        bytes: 0,
    };
    let places = head.places(&mut source, number).unwrap_or_default();
    for (time, at) in places {
        if cancelled() {
            return Some(Loaded::Stopped);
        }
        lines.read_group_at(&mut source, at, time);
        if lines.full() {
            break;
        }
    }
    if lines.found.is_empty() {
        if length > most_unasked && !read_all {
            return Some(Loaded::NeedsFullRead { bytes: length });
        }
        drop(source);
        file.rewind().ok()?;
        let mut source = Source::new(&mut file, length, PASS_BUFFER);
        source.go_to(head.film_from)?;
        if lines.pass(&mut source, cancelled) {
            return Some(Loaded::Stopped);
        }
    }
    let cues = lines.cues(head.scale, start_ns);
    (!cues.is_empty()).then_some(Loaded::Cues { cues })
}

/// Reads everything before the film data.
fn head<R: Read + Seek>(source: &mut Source<R>) -> Option<Head> {
    if source.element_id()? != 0x1A45_DFA3 {
        return None;
    }
    let size = source.number()??;
    source.go_to(source.at.checked_add(size)?)?;
    let mut head = Head {
        segment_from: 0,
        film_from: 0,
        cues_at: None,
        scale: 1_000_000,
        subtitles: Vec::new(),
        played: Vec::new(),
        pictures: 0,
        unsupported: 0,
    };
    loop {
        let from = source.at;
        let id = source.element_id()?;
        let size = source.number()?;
        if id == SEGMENT {
            head.segment_from = source.at;
            continue;
        }
        if id == CLUSTER {
            head.film_from = from;
            return Some(head);
        }
        let end = source.at.checked_add(size?)?;
        if id == CUES {
            head.cues_at = Some(from);
        }
        if matches!(id, 0x114D_9B74 | 0x1549_A966 | 0x1654_AE6B) {
            if end - source.at > MAX_HEADER_BYTES {
                return None;
            }
            let body = source.take(end - source.at)?;
            for (child, body) in children(&body) {
                match (id, child) {
                    (0x114D_9B74, 0x4DBB)
                        if child_number(body, 0x53AB) == Some(u64::from(CUES)) =>
                    {
                        head.cues_at = child_number(body, 0x53AC)
                            .and_then(|place| place.checked_add(head.segment_from));
                    }
                    (0x1549_A966, 0x2AD7B1) => {
                        head.scale = i128::from(unsigned(body).clamp(1, 1_000_000_000));
                    }
                    (0x1654_AE6B, 0xAE) => head.add_track(body),
                    _ => {}
                }
            }
        }
        source.go_to(end)?;
    }
}

impl Head {
    fn add_track(&mut self, entry: &[u8]) {
        let number = child_number(entry, 0xD7).unwrap_or(0);
        match child_number(entry, 0x83) {
            Some(1 | 2) => return self.played.push(number),
            Some(17) => {}
            _ => return,
        }
        let text = |wanted: u32| {
            let found = children(entry).into_iter().find(|(id, _)| *id == wanted);
            found.map(|(_, body)| {
                let text = String::from_utf8_lossy(body);
                let shown = text.chars().filter(|letter| !letter.is_control());
                shown.take(200).collect::<String>().trim().to_string()
            })
        };
        let codec = text(0x86).unwrap_or_default();
        let format = match codec.as_str() {
            "S_TEXT/UTF8" | "S_TEXT/ASCII" => Format::SubRip,
            "S_TEXT/ASS" | "S_TEXT/SSA" | "S_ASS" | "S_SSA" => Format::Ass,
            "S_TEXT/WEBVTT" => Format::WebVtt,
            "D_WEBVTT/SUBTITLES" | "D_WEBVTT/CAPTIONS" | "D_WEBVTT/DESCRIPTIONS" => {
                Format::NamedWebVtt
            }
            "S_HDMV/PGS" | "S_VOBSUB" | "S_DVBSUB" | "S_IMAGE/BMP" => {
                self.pictures += 1;
                return;
            }
            _ => {
                self.unsupported += 1;
                return;
            }
        };
        let Some(packing) = packing(entry).filter(|_| self.subtitles.len() < MAX_TRACKS) else {
            self.unsupported += 1;
            return;
        };
        // The newer kind of language entry first. A file without any means English, says the format.
        let language = text(0x22B59D)
            .or_else(|| text(0x22B59C))
            .unwrap_or_else(|| "eng".into());
        let known = !matches!(language.as_str(), "und" | "mis" | "mul" | "zxx");
        self.subtitles.push(Subtitle {
            track: Track {
                number,
                title: text(0x536E).unwrap_or_default(),
                language: if known { language } else { String::new() },
            },
            format,
            packing,
        });
    }

    /// When the first picture or sound comes. Players count from there.
    fn start_ns<R: Read + Seek>(&self, source: &mut Source<R>) -> Option<i128> {
        source.go_to(self.film_from)?;
        let mut waiting = self.played.clone();
        let mut first: Option<i64> = None;
        let mut cluster_time = 0;
        while !waiting.is_empty() && source.at - self.film_from <= START_BYTES {
            let Some((id, size)) = source.element_id().zip(source.number()) else {
                break;
            };
            if matches!(id, CLUSTER | BLOCK_GROUP) {
                continue;
            }
            let end = source.at.checked_add(size?)?;
            match id {
                0xE7 => cluster_time = time(&source.take(size?.min(8))?),
                0xA1 | 0xA3 => {
                    let (track, offset, _) = block_head(source)?;
                    if let Some(at) = waiting.iter().position(|number| *number == track) {
                        waiting.swap_remove(at);
                        let shown = cluster_time.saturating_add(offset);
                        first = Some(first.map_or(shown, |first| first.min(shown)));
                    }
                }
                _ => {}
            }
            if source.go_to(end).is_none() {
                break;
            }
        }
        first.map(|first| i128::from(first) * self.scale)
    }

    /// When each line of a track is shown and where its block group starts, in file order.
    fn places<R: Read + Seek>(
        &self,
        source: &mut Source<R>,
        number: u64,
    ) -> Option<Vec<(i64, u64)>> {
        source.go_to(self.cues_at?)?;
        if source.element_id()? != CUES {
            return None;
        }
        let size = source.number()??;
        if size > MAX_HEADER_BYTES {
            return None;
        }
        let table = source.take(size)?;
        let mut places: Vec<(i64, u64, u64)> = Vec::new();
        for (_, point) in children(&table).into_iter().filter(|(id, _)| *id == 0xBB) {
            let mut time_of = None;
            for (id, place) in children(point) {
                match id {
                    0xB3 => time_of = Some(time(place)),
                    0xB7 if child_number(place, 0xF7) == Some(number) => {
                        // Without its place inside the cluster a line has to be searched for: the pass does that.
                        let cluster = child_number(place, 0xF1)?.checked_add(self.segment_from)?;
                        places.push((time_of?, cluster, child_number(place, 0xF0)?));
                    }
                    _ => {}
                }
            }
        }
        places.sort_by_key(|(_, cluster, inside)| (*cluster, *inside));
        places.dedup_by_key(|(_, cluster, inside)| (*cluster, *inside));
        // Places inside a cluster count from after its own size.
        let mut known: Option<(u64, Option<u64>)> = None;
        let mut found = Vec::with_capacity(places.len().min(MAX_CUES));
        for (time, cluster, inside) in places.into_iter().take(MAX_CUES) {
            if known.is_none_or(|(at, _)| at != cluster) {
                known = Some((cluster, cluster_body(source, cluster)));
            }
            let at = known
                .and_then(|(_, body)| body)
                .and_then(|body| body.checked_add(inside));
            found.extend(at.map(|at| (time, at)));
        }
        Some(found)
    }
}

fn cluster_body<R: Read + Seek>(source: &mut Source<R>, at: u64) -> Option<u64> {
    source.go_to(at)?;
    if source.element_id()? != CLUSTER {
        return None;
    }
    source.number()?;
    Some(source.at)
}

fn time(bytes: &[u8]) -> i64 {
    i64::try_from(unsigned(bytes)).unwrap_or(i64::MAX)
}

/// How the lines of a track are packed; `None` when they can't be read.
fn packing(entry: &[u8]) -> Option<Packing> {
    let Some((_, list)) = children(entry).into_iter().find(|(id, _)| *id == 0x6D80) else {
        return Some(Packing::Plain);
    };
    let steps: Vec<&[u8]> = children(list)
        .into_iter()
        .filter(|(id, _)| *id == 0x6240)
        .map(|(_, step)| step)
        .collect();
    let [step] = steps[..] else {
        return steps.is_empty().then_some(Packing::Plain);
    };
    // Only the track's setup is packed, which isn't needed.
    if child_number(step, 0x5032).unwrap_or(1) & 1 == 0 {
        return Some(Packing::Plain);
    }
    if child_number(step, 0x5033).unwrap_or(0) != 0 {
        return None;
    }
    let settings = children(step)
        .into_iter()
        .find(|(id, _)| *id == 0x5034)
        .map_or(&[][..], |(_, settings)| settings);
    match child_number(settings, 0x4254).unwrap_or(0) {
        0 => Some(Packing::Zlib),
        3 => {
            let prefix = children(settings).into_iter().find(|(id, _)| *id == 0x4255);
            Some(Packing::Prefix(
                prefix.map_or(Vec::new(), |(_, bytes)| bytes.to_vec()),
            ))
        }
        _ => None,
    }
}

impl Packing {
    fn unpack(&self, bytes: Vec<u8>) -> Option<Vec<u8>> {
        let whole = match self {
            Packing::Plain => bytes,
            Packing::Prefix(prefix) => [&prefix[..], &bytes].concat(),
            Packing::Zlib => {
                let mut whole = Vec::new();
                flate2::read::ZlibDecoder::new(&bytes[..])
                    .take(MAX_LINE_BYTES + 1)
                    .read_to_end(&mut whole)
                    .ok()?;
                whole
            }
        };
        (whole.len() as u64 <= MAX_LINE_BYTES).then_some(whole)
    }
}

/// A block's track, its time after the cluster's, and its flags.
fn block_head<R: Read + Seek>(source: &mut Source<R>) -> Option<(u64, i64, u8)> {
    let track = source.number()??;
    let mut head = [0; 3];
    source.fill(&mut head)?;
    let offset = i64::from(i16::from_be_bytes([head[0], head[1]]));
    Some((track, offset, head[2]))
}

struct Line {
    time: i64,
    /// How long it stays, in the file's time units.
    stays: Option<u64>,
    text: String,
}

struct Lines<'a> {
    subtitle: &'a Subtitle,
    found: Vec<Line>,
    bytes: usize,
}

impl Lines<'_> {
    fn full(&self) -> bool {
        self.found.len() >= MAX_CUES || self.bytes >= MAX_TEXT_BYTES
    }

    /// Reads the block group or lone block the table names. One that isn't there is left out.
    fn read_group_at<R: Read + Seek>(
        &mut self,
        source: &mut Source<R>,
        at: u64,
        shown: i64,
    ) -> Option<()> {
        source.go_to(at)?;
        let id = source.element_id()?;
        let end = source.number()??.checked_add(source.at)?;
        match id {
            BLOCK_GROUP => self.read_group(source, end, |_| shown),
            0xA3 => {
                let (_, text) = self.read_block(source, end)?;
                self.add(shown, None, text)
            }
            _ => None,
        }
    }

    /// Reads a block group that ends at `end`; `shown` turns the block's own time into the film's.
    fn read_group<R: Read + Seek>(
        &mut self,
        source: &mut Source<R>,
        end: u64,
        shown: impl Fn(i64) -> i64,
    ) -> Option<()> {
        let (mut block, mut stays) = (None, None);
        while source.at < end {
            let id = source.element_id()?;
            let size = source.number()??;
            let next = source.at.checked_add(size).filter(|next| *next <= end)?;
            match id {
                0xA1 => block = Some(self.read_block(source, next)?),
                0x9B => stays = Some(unsigned(&source.take(size.min(8))?)),
                _ => {}
            }
            source.go_to(next)?;
        }
        let (offset, text) = block?;
        self.add(shown(offset), stays, text)
    }

    /// The time and unpacked bytes of a block that ends at `end`, when it belongs to this track.
    fn read_block<R: Read + Seek>(
        &self,
        source: &mut Source<R>,
        end: u64,
    ) -> Option<(i64, Vec<u8>)> {
        let (track, offset, flags) = block_head(source)?;
        let size = end.checked_sub(source.at)?;
        let laced = flags >> 1 & 3 != 0;
        if track != self.subtitle.track.number || laced || size > MAX_LINE_BYTES {
            return None;
        }
        let bytes = source.take(size)?;
        Some((offset, self.subtitle.packing.unpack(bytes)?))
    }

    fn add(&mut self, time: i64, stays: Option<u64>, bytes: Vec<u8>) -> Option<()> {
        let text = markup(self.subtitle.format, &bytes);
        if text.trim().is_empty() {
            return None;
        }
        self.bytes += text.len();
        self.found.push(Line { time, stays, text });
        Some(())
    }

    /// Passes over the film from its first cluster. True when it was stopped.
    fn pass<R: Read + Seek>(
        &mut self,
        source: &mut Source<R>,
        cancelled: &dyn Fn() -> bool,
    ) -> bool {
        let mut cluster_time = 0i64;
        let mut elements = 0u32;
        while let Some(id) = source.element_id() {
            elements = elements.wrapping_add(1);
            if elements.is_multiple_of(1024) && cancelled() {
                return true;
            }
            let Some(size) = source.number() else { break };
            if matches!(id, SEGMENT | CLUSTER) {
                continue;
            }
            let Some(end) = size.and_then(|size| source.at.checked_add(size)) else {
                break;
            };
            match id {
                0xE7 => {
                    let Some(bytes) = source.take((end - source.at).min(8)) else {
                        break;
                    };
                    cluster_time = time(&bytes);
                }
                BLOCK_GROUP => {
                    self.read_group(source, end, |offset| cluster_time.saturating_add(offset));
                }
                0xA3 => {
                    if let Some((offset, text)) = self.read_block(source, end) {
                        self.add(cluster_time.saturating_add(offset), None, text);
                    }
                }
                _ => {}
            }
            if self.full() || source.go_to(end).is_none() {
                break;
            }
        }
        false
    }

    /// The lines in the order they are shown, with times counted from `start_ns`.
    fn cues(mut self, scale: i128, start_ns: i128) -> Vec<Cue> {
        self.found.sort_by_key(|line| line.time);
        let begins: Vec<i128> = self
            .found
            .iter()
            .map(|line| i128::from(line.time) * scale - start_ns)
            .collect();
        let seconds = |ns: i128| ns.max(0) as f64 / 1e9;
        let mut cues: Vec<Cue> = Vec::with_capacity(begins.len());
        for (nth, line) in self.found.into_iter().enumerate() {
            let begin = begins[nth];
            let end = match line.stays {
                Some(stays) => begin + i128::from(stays) * scale,
                None => begins[nth..]
                    .iter()
                    .find(|next| **next > begin)
                    .map_or(begin + USUAL_NS, |next| (*next).min(begin + USUAL_NS)),
            };
            let cue = Cue {
                start: seconds(begin),
                end: seconds(end),
                text: line.text,
            };
            // Styled subtitles often hold a line twice, once for its shadow.
            if cue.end > cue.start && cues.last() != Some(&cue) {
                cues.push(cue);
            }
        }
        cues
    }
}

fn markup(format: Format, bytes: &[u8]) -> String {
    let text = decode(bytes).replace("\r\n", "\n").replace('\r', "\n");
    let text = text.trim_end_matches(['\n', '\0']);
    match format {
        Format::SubRip => srt_markup(text),
        Format::WebVtt => text.to_string(),
        Format::NamedWebVtt => text.splitn(3, '\n').nth(2).unwrap_or("").to_string(),
        // Order, layer, style, name, three margins and an effect stand before the text.
        Format::Ass => ass_markup(text.splitn(9, ',').nth(8).unwrap_or("")),
    }
}

/// An ASS line as WebVTT cue markup: bold, italic and underline stay, every other effect goes, and so do drawings.
fn ass_markup(text: &str) -> String {
    const TAGS: [char; 3] = ['b', 'i', 'u'];
    let mut out = String::with_capacity(text.len());
    let mut wanted = [false; 3];
    let mut open = [false; 3];
    let mut drawing = false;
    let mut rest = text;
    let close = |out: &mut String, open: &[bool; 3]| {
        for (tag, _) in TAGS.iter().zip(open).rev().filter(|(_, on)| **on) {
            out.push_str(&format!("</{tag}>"));
        }
    };
    while let Some(next) = rest.chars().next() {
        if next == '{' {
            if let Some((effects, after)) = rest[1..].split_once('}') {
                for effect in effects.split('\\').skip(1) {
                    let effect = effect.trim();
                    let Some(name) = effect.chars().next() else {
                        continue;
                    };
                    let value = &effect[name.len_utf8()..];
                    if name == 'r' {
                        wanted = [false; 3];
                    } else if value.bytes().all(|byte| byte.is_ascii_digit()) {
                        let on = !matches!(value, "" | "0");
                        if name == 'p' {
                            drawing = on;
                        } else if let Some(at) = TAGS.iter().position(|tag| *tag == name) {
                            wanted[at] = on;
                        }
                    }
                }
                rest = after;
                continue;
            }
        }
        let (shown, used) = match (next, rest.as_bytes().get(1)) {
            ('\\', Some(b'N')) => ("\n", 2),
            ('\\', Some(b'n')) => (" ", 2),
            ('\\', Some(b'h')) => ("\u{a0}", 2),
            ('<', _) => ("&lt;", 1),
            ('>', _) => ("&gt;", 1),
            ('&', _) => ("&amp;", 1),
            _ => (&rest[..next.len_utf8()], next.len_utf8()),
        };
        if !drawing {
            if wanted != open {
                close(&mut out, &open);
                for (tag, _) in TAGS.iter().zip(wanted).filter(|(_, on)| *on) {
                    out.push_str(&format!("<{tag}>"));
                }
                open = wanted;
            }
            out.push_str(shown);
        }
        rest = &rest[used..];
    }
    close(&mut out, &open);
    out
}

#[cfg(test)]
#[path = "mkv_subtitles_tests.rs"]
mod tests;
