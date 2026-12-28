//! Finds the boxes an MP4 or MOV file is made of, for `sound_tracks` and `mp4_subtitles`.
//!
//! Every size and position in the file is untrusted: nothing outside the file, or outside the box around it, is read.

use std::io::{Read, Seek, SeekFrom};

/// Most boxes looked at on one level of a file.
const MAX_BOXES: usize = 10_000;
/// Most of a track's description read to learn its format.
pub(crate) const MAX_ENTRY_BYTES: u64 = 4 * 1024;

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

pub(crate) struct Boxes<R> {
    pub(crate) file: R,
    pub(crate) length: u64,
}

#[derive(Clone, Copy)]
pub(crate) struct Place {
    pub(crate) kind: [u8; 4],
    pub(crate) at: u64,
    pub(crate) body: u64,
    pub(crate) end: u64,
}

impl<R: Read + Seek> Boxes<R> {
    pub(crate) fn read(&mut self, at: u64, count: u64) -> Option<Vec<u8>> {
        if at.checked_add(count)? > self.length {
            return None;
        }
        self.file.seek(SeekFrom::Start(at)).ok()?;
        let mut bytes = vec![0; usize::try_from(count).ok()?];
        self.file.read_exact(&mut bytes).ok()?;
        Some(bytes)
    }

    pub(crate) fn at(&mut self, at: u64, until: u64) -> Option<Place> {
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
    pub(crate) fn find(&mut self, from: u64, until: u64, kind: &[u8; 4]) -> Option<Place> {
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

    pub(crate) fn inside(&mut self, mut place: Place, path: &[&[u8; 4]]) -> Option<Place> {
        for kind in path {
            place = self.find(place.body, place.end, kind)?;
        }
        Some(place)
    }

    /// The boxes right inside `place`, up to the first broken one.
    pub(crate) fn all(&mut self, place: Place) -> Vec<Place> {
        let mut found = Vec::new();
        let mut at = place.body;
        while let Some(next) = self.at(at, place.end).filter(|_| found.len() < MAX_BOXES) {
            at = next.end;
            found.push(next);
        }
        found
    }

    pub(crate) fn movie(&mut self) -> Option<Place> {
        self.find(0, self.length, b"moov")
    }

    pub(crate) fn tracks(&mut self) -> Vec<Place> {
        let mut found = self
            .movie()
            .map(|movie| self.all(movie))
            .unwrap_or_default();
        found.retain(|place| place.kind == *b"trak");
        found
    }

    pub(crate) fn title(&mut self, track: Place) -> Option<String> {
        let name = self.inside(track, &[b"udta", b"name"])?;
        let bytes = self.read(name.body, (name.end - name.body).min(MAX_ENTRY_BYTES))?;
        let text = String::from_utf8_lossy(&bytes);
        let shown = text.chars().filter(|letter| !letter.is_control());
        Some(shown.take(200).collect::<String>().trim().to_string())
    }

    /// Three letters of five bits each, or in many MOV files a small number from `MAC_LANGUAGES`.
    pub(crate) fn language(&mut self, track: Place) -> Option<String> {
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
}
