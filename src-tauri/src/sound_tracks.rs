//! Lists the sound tracks inside a video and works out how to serve the file so that the player finds only one of them.
//!
//! The web views play one sound track and WebView2 offers no way to change it. But every byte of a video passes
//! through `media_stream`, so a few bytes can be changed on the way: the other sound tracks get a kind the player
//! passes over, and the chosen one is marked as on. The file on disk stays as it is, and so does its length, so every
//! position in it stays right.
//!
//! Turning a hidden MKV track into empty space instead does not work: the player still meets the track's blocks and
//! jumps ahead at each one.
//!
//! Only headers are read. Every size and position in the file is untrusted; a file that can't be read this way has no
//! list and plays as the web view likes.

use crate::mkv_index::{
    children, codec_name, language_of, read_track, text_of, Source, AUDIO, MAX_HEADER_BYTES,
};
use serde::Serialize;
use std::io::{Read, Seek, SeekFrom};

const MAX_TRACKS: usize = 40;
/// Most boxes looked at on one level of an MP4 file.
const MAX_BOXES: usize = 10_000;
/// Most of a sound track's description read to learn its format.
const MAX_ENTRY_BYTES: u64 = 4 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SoundTrack {
    pub title: String,
    /// `en` or `eng`; empty when the file doesn't know.
    pub language: String,
    /// In words, for the message about tracks that can't be played.
    pub format: String,
    /// What the page asks its web view about; empty when the track can't be played.
    pub mime_type: String,
    /// The file marks it as the one to start with.
    pub preferred: bool,
}

/// How one track is hidden and marked as on, as positions in the served bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Switch {
    hide: (u64, &'static [u8]),
    on: Option<(u64, u8)>,
}

/// The sound tracks of a video that has more than one; empty for every other video.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Sounds {
    pub tracks: Vec<SoundTrack>,
    /// One for each track; `None` when it isn't in the served bytes.
    switches: Vec<Option<Switch>>,
}

impl Sounds {
    fn of(found: Vec<(SoundTrack, Option<Switch>)>) -> Self {
        if !(2..=MAX_TRACKS).contains(&found.len()) {
            return Self::default();
        }
        let (tracks, switches) = found.into_iter().unzip();
        Self { tracks, switches }
    }

    /// The bytes to put in place of the file's own so that only the track at `chosen` is found.
    pub fn changes(&self, chosen: usize) -> Option<Vec<(u64, Vec<u8>)>> {
        let own = self.switches.get(chosen)?.as_ref()?;
        let others = self.switches.iter().enumerate();
        let hidden = others
            .filter(|(nth, _)| *nth != chosen)
            .filter_map(|(_, switch)| switch.as_ref())
            .map(|switch| (switch.hide.0, switch.hide.1.to_vec()));
        Some(
            hidden
                .chain(own.on.map(|(at, byte)| (at, vec![byte])))
                .collect(),
        )
    }

    /// The tracks of an MKV file served behind an MP4 index (`mkv_index`). `listed` says of each one whether it is in
    /// the index, where they stand in the same order.
    pub fn in_index(listed: Vec<(SoundTrack, bool)>, index: &[u8]) -> Self {
        let mut places = mp4(std::io::Cursor::new(index), index.len() as u64)
            .into_iter()
            .map(|(_, switch)| switch);
        Self::of(
            listed
                .into_iter()
                .map(|(track, inside)| (track, inside.then(|| places.next()).flatten().flatten()))
                .collect(),
        )
    }
}

/// The sound tracks of a video served as it is.
pub fn list<R: Read + Seek>(file: R, length: u64, extension: &str) -> Sounds {
    Sounds::of(match extension.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" | "mov" => mp4(file, length),
        "mkv" | "webm" => mkv(file, length).unwrap_or_default(),
        _ => Vec::new(),
    })
}

fn mkv<R: Read + Seek>(file: R, length: u64) -> Option<Vec<(SoundTrack, Option<Switch>)>> {
    let mut source = Source::new(file, length, MAX_ENTRY_BYTES as usize);
    if source.element_id()? != 0x1A45_DFA3 {
        return None;
    }
    let size = source.number()??;
    source.go_to(source.at.checked_add(size)?)?;
    loop {
        let id = source.element_id()?;
        let size = source.number()?;
        match id {
            0x1853_8067 => continue,
            // The film data: the tracks would have come before it.
            0x1F43_B675 => return None,
            _ => {}
        }
        let size = size?;
        let from = source.at;
        if id != 0x1654_AE6B {
            source.go_to(from.checked_add(size)?)?;
            continue;
        }
        if size > MAX_HEADER_BYTES {
            return None;
        }
        let body = source.take(size)?;
        let sounds = children(&body).into_iter().filter_map(|(id, entry)| {
            if id != 0xAE || read_track(entry).kind != AUDIO {
                return None;
            }
            let (_, kind) = children(entry).into_iter().find(|(id, _)| *id == 0x83)?;
            // Where the last byte of the track's type stands: `kind` is a part of `body`.
            let at = kind.as_ptr() as usize - body.as_ptr() as usize + kind.len() - 1;
            let switch = Switch {
                // A subtitle track in a format no player knows.
                hide: (from + at as u64, &[17]),
                on: None,
            };
            Some((mkv_track(entry), Some(switch)))
        });
        return Some(sounds.collect());
    }
}

/// What an MKV file says about one of its sound tracks.
pub fn mkv_track(entry: &[u8]) -> SoundTrack {
    let track = read_track(entry);
    let mime_type = match track.codec.as_str() {
        "A_AC3" => "audio/mp4; codecs=\"ac-3\"",
        "A_EAC3" => "audio/mp4; codecs=\"ec-3\"",
        "A_MPEG/L3" => "audio/mpeg",
        "A_FLAC" => "audio/mp4; codecs=\"flac\"",
        "A_OPUS" => "audio/webm; codecs=\"opus\"",
        "A_VORBIS" => "audio/webm; codecs=\"vorbis\"",
        codec if codec.starts_with("A_AAC") => "audio/mp4; codecs=\"mp4a.40.2\"",
        codec if codec.starts_with("A_PCM") => "audio/wav; codecs=\"1\"",
        _ => "",
    };
    SoundTrack {
        title: text_of(entry, 0x536E).unwrap_or_default(),
        language: language_of(entry),
        format: codec_name(&track.codec, track.kind).replace(" sound", ""),
        mime_type: mime_type.into(),
        preferred: track.preferred,
    }
}

/// The numbers the classic Macintosh gave to languages, which MOV files still use. The common ones.
const MAC_LANGUAGES: [(u16, &str); 38] = [
    (0, "eng"),
    (1, "fra"),
    (2, "deu"),
    (3, "ita"),
    (4, "nld"),
    (5, "swe"),
    (6, "spa"),
    (7, "dan"),
    (8, "por"),
    (9, "nor"),
    (10, "heb"),
    (11, "jpn"),
    (12, "ara"),
    (13, "fin"),
    (14, "ell"),
    (15, "isl"),
    (17, "tur"),
    (18, "hrv"),
    (19, "zho"),
    (20, "urd"),
    (21, "hin"),
    (22, "tha"),
    (23, "kor"),
    (24, "lit"),
    (25, "pol"),
    (26, "hun"),
    (27, "est"),
    (28, "lav"),
    (32, "rus"),
    (33, "zho"),
    (37, "ron"),
    (38, "ces"),
    (39, "slk"),
    (40, "slv"),
    (42, "srp"),
    (44, "bul"),
    (45, "ukr"),
    (80, "vie"),
];

struct Boxes<R> {
    file: R,
    length: u64,
}

#[derive(Clone, Copy)]
struct Place {
    kind: [u8; 4],
    at: u64,
    body: u64,
    end: u64,
}

impl<R: Read + Seek> Boxes<R> {
    fn read(&mut self, at: u64, count: u64) -> Option<Vec<u8>> {
        if at.checked_add(count)? > self.length {
            return None;
        }
        self.file.seek(SeekFrom::Start(at)).ok()?;
        let mut bytes = vec![0; usize::try_from(count).ok()?];
        self.file.read_exact(&mut bytes).ok()?;
        Some(bytes)
    }

    fn at(&mut self, at: u64, until: u64) -> Option<Place> {
        let head = self.read(at, 8)?;
        let mut body = at + 8;
        let size = match u32::from_be_bytes(head[..4].try_into().ok()?) {
            0 => until - at,
            1 => {
                body += 8;
                u64::from_be_bytes(self.read(at + 8, 8)?.try_into().ok()?)
            }
            size => u64::from(size),
        };
        let end = at.checked_add(size)?;
        (end >= body && end <= until).then_some(Place {
            kind: head[4..].try_into().ok()?,
            at,
            body,
            end,
        })
    }

    /// The first box named `kind` between `from` and `until`.
    fn find(&mut self, from: u64, until: u64, kind: &[u8; 4]) -> Option<Place> {
        let mut at = from;
        for _ in 0..MAX_BOXES {
            let found = self.at(at, until)?;
            if found.kind == *kind {
                return Some(found);
            }
            at = found.end;
        }
        None
    }

    fn inside(&mut self, mut place: Place, path: &[&[u8; 4]]) -> Option<Place> {
        for kind in path {
            place = self.find(place.body, place.end, kind)?;
        }
        Some(place)
    }

    fn sound(&mut self, track: Place) -> Option<(SoundTrack, Option<Switch>)> {
        let handler = self.inside(track, &[b"mdia", b"hdlr"])?;
        if self.read(handler.body + 8, 4)? != b"soun" {
            return None;
        }
        let header = self.inside(track, &[b"tkhd"])?;
        let flags = self.read(header.body + 3, 1)?[0];
        let (format, mime_type) = self
            .format(track)
            .unwrap_or(("unknown format", "audio/mp4"));
        Some((
            SoundTrack {
                title: self.title(track).unwrap_or_default(),
                language: self.language(track).unwrap_or_default(),
                format: format.into(),
                mime_type: mime_type.into(),
                preferred: flags & 1 != 0,
            },
            Some(Switch {
                hide: (track.at + 4, b"free"),
                on: Some((header.body + 3, flags | 1)),
            }),
        ))
    }

    fn title(&mut self, track: Place) -> Option<String> {
        let name = self.inside(track, &[b"udta", b"name"])?;
        let bytes = self.read(name.body, (name.end - name.body).min(MAX_ENTRY_BYTES))?;
        let text = String::from_utf8_lossy(&bytes);
        let shown = text.chars().filter(|letter| !letter.is_control());
        Some(shown.take(200).collect::<String>().trim().to_string())
    }

    /// Three letters of five bits each, or in many MOV files a small number from `MAC_LANGUAGES`.
    fn language(&mut self, track: Place) -> Option<String> {
        let header = self.inside(track, &[b"mdia", b"mdhd"])?;
        let wide = self.read(header.body, 1)?[0] == 1;
        let stored = self.read(header.body + if wide { 32 } else { 20 }, 2)?;
        let packed = u16::from_be_bytes([stored[0], stored[1]]);
        if packed < 0x400 {
            let known = MAC_LANGUAGES.iter().find(|(number, _)| *number == packed)?;
            return Some(known.1.into());
        }
        let letters: String = [10, 5, 0]
            .map(|shift| char::from(0x60 + (packed >> shift & 31) as u8))
            .iter()
            .collect();
        let known = letters.bytes().all(|letter| letter.is_ascii_lowercase())
            && !matches!(letters.as_str(), "und" | "mis" | "mul" | "zxx");
        known.then_some(letters)
    }

    fn format(&mut self, track: Place) -> Option<(&'static str, &'static str)> {
        let table = self.inside(track, &[b"mdia", b"minf", b"stbl", b"stsd"])?;
        let entry = self.at(table.body + 8, table.end)?;
        let known = match &entry.kind {
            b"mp4a" => {
                let bytes = self.read(entry.at, (entry.end - entry.at).min(MAX_ENTRY_BYTES))?;
                match object_type(&bytes) {
                    Some(0x69 | 0x6B) => ("MP3", "audio/mpeg"),
                    Some(0xA5) => ("AC-3", "audio/mp4; codecs=\"ac-3\""),
                    Some(0xA6) => ("E-AC-3", "audio/mp4; codecs=\"ec-3\""),
                    Some(0xA9..=0xAC) => ("DTS", ""),
                    _ => ("AAC", "audio/mp4; codecs=\"mp4a.40.2\""),
                }
            }
            b".mp3" => ("MP3", "audio/mpeg"),
            b"ac-3" => ("AC-3", "audio/mp4; codecs=\"ac-3\""),
            b"ec-3" => ("E-AC-3", "audio/mp4; codecs=\"ec-3\""),
            b"fLaC" => ("FLAC", "audio/mp4; codecs=\"flac\""),
            b"Opus" => ("Opus", "audio/mp4; codecs=\"opus\""),
            b"alac" => ("Apple Lossless", "audio/mp4; codecs=\"alac\""),
            b"dtsc" | b"dtsh" | b"dtsl" | b"dtse" | b"dtsx" => ("DTS", ""),
            b"mlpa" => ("Dolby TrueHD", ""),
            _ => return None,
        };
        Some(known)
    }
}

/// Which MPEG sound an `mp4a` entry holds, from its `esds` box.
fn object_type(entry: &[u8]) -> Option<u8> {
    let at = entry.windows(4).position(|name| name == b"esds")?;
    let mut rest = entry.get(at + 8..)?.iter().copied();
    let mut open = |tag: u8| -> Option<()> {
        (rest.next()? == tag).then_some(())?;
        while rest.next()? & 0x80 != 0 {}
        if tag == 3 {
            rest.nth(1)?;
            // Optional fields almost no file has.
            (rest.next()? & 0xE0 == 0).then_some(())?;
        }
        Some(())
    };
    open(3)?;
    open(4)?;
    rest.next()
}

fn mp4<R: Read + Seek>(file: R, length: u64) -> Vec<(SoundTrack, Option<Switch>)> {
    let mut boxes = Boxes { file, length };
    let mut sounds = Vec::new();
    let Some(movie) = boxes.find(0, length, b"moov") else {
        return sounds;
    };
    let mut at = movie.body;
    for _ in 0..MAX_BOXES {
        let Some(found) = boxes.at(at, movie.end) else {
            break;
        };
        if found.kind == *b"trak" {
            sounds.extend(boxes.sound(found));
        }
        at = found.end;
    }
    sounds
}

#[cfg(test)]
#[path = "sound_tracks_tests.rs"]
mod tests;
