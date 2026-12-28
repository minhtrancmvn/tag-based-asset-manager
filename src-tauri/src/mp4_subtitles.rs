//! Reads the text subtitles stored inside an MP4, M4V or MOV file.
//!
//! The file has tables with the time, size and position of every line. The tracks are listed from the headers, and one
//! track is read only when it is asked for: its tables, then only its lines, never the whole film. Every number in the
//! file is untrusted, and the text only ever becomes WebVTT cue markup, never HTML.
//!
//! WebKit offers these subtitles in a menu of its own, so there the listed tracks are hidden from it: on the way to the
//! player their boxes get the type for empty space (`hiding`). The file on disk stays as it is.

use crate::mkv_index::Source;
use crate::mkv_subtitles::{Listed, Loaded, Track, MAX_LINE_BYTES, MAX_TEXT_BYTES, MAX_TRACKS};
use crate::mp4_boxes::{Boxes, Place, MAX_ENTRY_BYTES};
use crate::subtitles::{decode, Cue, MAX_CUES};
use std::io::{Read, Seek};

/// Most lines looked at. Every pause between two lines is stored as an empty one.
const MAX_LINES: u64 = 4 * MAX_CUES as u64;
/// Lines often lie side by side, so a little more than one is read at a time.
const BUFFER: usize = 4 * 1024;

struct Subtitle {
    track: Track,
    place: Place,
    /// Bold, italic and underline of text that says nothing itself.
    face: u8,
    timing: Timing,
}

/// Turns a track's own time into the film's.
#[derive(Clone, Copy)]
struct Timing {
    /// Units in a second.
    scale: f64,
    /// Where in the track the film starts, in its units.
    from: i64,
    /// Seconds before the track starts.
    wait: f64,
}

enum Kind {
    Text { face: u8, forced: bool },
    Picture,
    Unsupported,
}

#[derive(Default)]
struct Found {
    subtitles: Vec<Subtitle>,
    pictures: usize,
    unsupported: usize,
}

/// The subtitles a file holds. One that can't be read this way has none.
pub fn list<R: Read + Seek>(file: R, length: u64) -> Listed {
    let found = find(&mut Boxes { file, length }).unwrap_or_default();
    Listed {
        tracks: found.subtitles.into_iter().map(|one| one.track).collect(),
        pictures: found.pictures,
        unsupported: found.unsupported,
    }
}

/// The bytes to serve in place of the file's own so that the player doesn't find the tracks `list` names.
pub fn hiding<R: Read + Seek>(file: R, length: u64) -> Vec<(u64, Vec<u8>)> {
    let found = find(&mut Boxes { file, length }).unwrap_or_default();
    found
        .subtitles
        .iter()
        .map(|one| (one.place.at + 4, b"free".to_vec()))
        .collect()
}

/// The lines of the track `number`. `None` when the file has no such track or it holds no line.
pub fn load<R: Read + Seek>(
    mut file: R,
    length: u64,
    number: u64,
    cancelled: &dyn Fn() -> bool,
) -> Option<Loaded> {
    let mut boxes = Boxes {
        file: &mut file,
        length,
    };
    let found = find(&mut boxes)?;
    let subtitle = found
        .subtitles
        .into_iter()
        .find(|one| one.track.number == number)?;
    let lines = boxes.lines(subtitle.place)?;
    file.rewind().ok()?;
    let mut source = Source::new(&mut file, length, BUFFER);
    let mut cues = Vec::new();
    let mut bytes_read = 0;
    for line in lines {
        if cancelled() {
            return Some(Loaded::Stopped);
        }
        if cues.len() >= MAX_CUES || bytes_read >= MAX_TEXT_BYTES {
            break;
        }
        // Two bytes say how long the text is, so a line of two is empty.
        if !(3..=MAX_LINE_BYTES).contains(&line.size) {
            continue;
        }
        let (start, end) = subtitle.timing.shown(line.begins, line.ends);
        if end <= start {
            continue;
        }
        if source.go_to(line.at).is_none() {
            continue;
        }
        let Some(bytes) = source.take(line.size) else {
            break;
        };
        bytes_read += bytes.len();
        let text = markup(&bytes, subtitle.face).unwrap_or_default();
        if !text.is_empty() {
            cues.push(Cue { start, end, text });
        }
    }
    (!cues.is_empty()).then_some(Loaded::Cues { cues })
}

fn find<R: Read + Seek>(boxes: &mut Boxes<R>) -> Option<Found> {
    let movie = boxes.movie()?;
    // A film in fragments keeps its lines elsewhere.
    if boxes.inside(movie, &[b"mvex"]).is_some() {
        return None;
    }
    let film_scale = boxes.scale(movie, b"mvhd")?;
    let tracks = boxes.tracks();
    let mut chapters = Vec::new();
    for track in &tracks {
        chapters.extend(boxes.chapters(*track));
    }
    let mut found = Found::default();
    for place in tracks {
        let Some(number) = boxes.track_number(place) else {
            continue;
        };
        if chapters.contains(&number) {
            continue;
        }
        match boxes.kind(place) {
            Some(Kind::Text { face, forced }) => {
                let known = found
                    .subtitles
                    .iter()
                    .any(|one| one.track.number == u64::from(number));
                let Some(timing) = boxes.timing(place, film_scale) else {
                    continue;
                };
                if known || found.subtitles.len() == MAX_TRACKS {
                    continue;
                }
                let mut title = boxes.title(place).unwrap_or_default();
                if forced && !title.to_lowercase().contains("forced") {
                    title = if title.is_empty() {
                        "forced".into()
                    } else {
                        format!("{title}, forced")
                    };
                }
                found.subtitles.push(Subtitle {
                    track: Track {
                        number: number.into(),
                        title,
                        language: boxes.language(place).unwrap_or_default(),
                    },
                    place,
                    face,
                    timing,
                });
            }
            Some(Kind::Picture) => found.pictures += 1,
            Some(Kind::Unsupported) => found.unsupported += 1,
            None => {}
        }
    }
    Some(found)
}

impl Timing {
    fn shown(self, begins: u64, ends: u64) -> (f64, f64) {
        let seconds = |time: u64| {
            let time = i64::try_from(time)
                .unwrap_or(i64::MAX)
                .saturating_sub(self.from);
            (time as f64 / self.scale).max(0.0) + self.wait
        };
        (seconds(begins), seconds(ends))
    }
}

struct Line {
    at: u64,
    size: u64,
    begins: u64,
    ends: u64,
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let four = bytes.get(at..at.checked_add(4)?)?;
    Some(u32::from_be_bytes(four.try_into().ok()?))
}

fn u64_at(bytes: &[u8], at: usize) -> Option<u64> {
    let eight = bytes.get(at..at.checked_add(8)?)?;
    Some(u64::from_be_bytes(eight.try_into().ok()?))
}

impl<R: Read + Seek> Boxes<R> {
    /// Units in a second, from a movie or media header.
    fn scale(&mut self, place: Place, header: &[u8; 4]) -> Option<f64> {
        let header = self.inside(place, &[header])?;
        let wide = self.read(header.body, 1)?[0] == 1;
        let scale = u32_at(&self.read(header.body + if wide { 20 } else { 12 }, 4)?, 0)?;
        (scale > 0).then_some(f64::from(scale))
    }

    fn track_number(&mut self, track: Place) -> Option<u32> {
        let header = self.inside(track, &[b"tkhd"])?;
        let wide = self.read(header.body, 1)?[0] == 1;
        u32_at(&self.read(header.body + if wide { 20 } else { 12 }, 4)?, 0)
    }

    /// Numbers of the tracks that hold the chapter names of this one. They look just like subtitles.
    fn chapters(&mut self, track: Place) -> Vec<u32> {
        let bytes = self
            .inside(track, &[b"tref", b"chap"])
            .and_then(|list| self.read(list.body, (list.end - list.body).min(MAX_ENTRY_BYTES)));
        bytes
            .unwrap_or_default()
            .as_chunks::<4>()
            .0
            .iter()
            .map(|number| u32::from_be_bytes(*number))
            .collect()
    }

    /// `None` for a track that isn't subtitles.
    fn kind(&mut self, track: Place) -> Option<Kind> {
        let handler = self.inside(track, &[b"mdia", b"hdlr"])?;
        let handler = self.read(handler.body + 8, 4)?;
        if !matches!(
            &handler[..],
            b"sbtl" | b"text" | b"subt" | b"subp" | b"clcp"
        ) {
            return None;
        }
        let table = self.inside(track, &[b"mdia", b"minf", b"stbl", b"stsd"])?;
        let entry = self.at(table.body + 8, table.end)?;
        let bytes = self.read(entry.body, (entry.end - entry.body).min(MAX_ENTRY_BYTES))?;
        Some(match &entry.kind {
            b"tx3g" => Kind::Text {
                face: bytes.get(32).copied().unwrap_or(0),
                forced: u32_at(&bytes, 8).is_some_and(|flags| flags & 0x8000_0000 != 0),
            },
            b"text" => Kind::Text {
                face: 0,
                forced: false,
            },
            b"mp4s" => Kind::Picture,
            _ => Kind::Unsupported,
        })
    }

    /// `None` when the track was cut into several pieces or runs at another speed, which no player shows right here.
    fn timing(&mut self, track: Place, film_scale: f64) -> Option<Timing> {
        let media = self.inside(track, &[b"mdia"])?;
        let mut timing = Timing {
            scale: self.scale(media, b"mdhd")?,
            from: 0,
            wait: 0.0,
        };
        let Some(list) = self.inside(track, &[b"edts", b"elst"]) else {
            return Some(timing);
        };
        let bytes = self.read(list.body, (list.end - list.body).min(MAX_ENTRY_BYTES))?;
        let wide = *bytes.first()? == 1;
        let count = u32_at(&bytes, 4)? as usize;
        let mut started = false;
        for nth in 0..count {
            let at = nth
                .checked_mul(if wide { 20 } else { 12 })?
                .checked_add(8)?;
            let (stays, from, speed) = if wide {
                let from = u64_at(&bytes, at + 8)? as i64;
                (u64_at(&bytes, at)?, from, u32_at(&bytes, at + 16)?)
            } else {
                let from = u32_at(&bytes, at + 4)? as i32;
                let stays = u32_at(&bytes, at)?;
                (stays.into(), from.into(), u32_at(&bytes, at + 8)?)
            };
            if started {
                return None;
            }
            if from == -1 {
                timing.wait += stays as f64 / film_scale;
            } else if from >= 0 && speed == 0x1_0000 {
                timing.from = from;
                started = true;
            } else {
                return None;
            }
        }
        Some(timing)
    }

    /// The rows of one table of a track, each `width` bytes, as many as it says it has and really holds.
    fn table(&mut self, track: Place, name: &[u8; 4], width: u64) -> Option<Vec<u8>> {
        let table = self.inside(track, &[b"mdia", b"minf", b"stbl", name])?;
        let count = u64::from(u32_at(&self.read(table.body + 4, 4)?, 0)?);
        let rows = count
            .min((table.end - table.body).checked_sub(8)? / width)
            .min(MAX_LINES);
        self.read(table.body + 8, rows * width)
    }

    /// Where every line is and when it is shown, as far as the tables say.
    fn lines(&mut self, track: Place) -> Option<Vec<Line>> {
        let sizes = self.inside(track, &[b"mdia", b"minf", b"stbl", b"stsz"])?;
        let head = self.read(sizes.body, 12)?;
        let (same, count) = (u32_at(&head, 4)?, u64::from(u32_at(&head, 8)?));
        let count = count.min(MAX_LINES);
        let sizes: Vec<u64> = if same > 0 {
            vec![same.into(); count as usize]
        } else {
            let rows = count.min((sizes.end - sizes.body - 12) / 4);
            let bytes = self.read(sizes.body + 12, rows * 4)?;
            rows_of(&bytes)
                .map(|[size]: [u32; 1]| size.into())
                .collect()
        };
        let chunks: Vec<u64> = match self.table(track, b"stco", 4) {
            Some(bytes) => rows_of(&bytes).map(|[at]: [u32; 1]| at.into()).collect(),
            None => {
                let bytes = self.table(track, b"co64", 8)?;
                rows_of(&bytes)
                    .map(|[high, low]: [u32; 2]| u64::from(high) << 32 | u64::from(low))
                    .collect()
            }
        };
        // From which chunk on, counted from 1, each holds how many lines.
        let runs: Vec<[u32; 3]> = rows_of(&self.table(track, b"stsc", 12)?).collect();
        let times: Vec<[u32; 2]> = rows_of(&self.table(track, b"stts", 8)?).collect();
        let mut times = times
            .into_iter()
            .flat_map(|[lines, stays]| (0..lines).map(move |_| u64::from(stays)));
        let mut sizes = sizes.into_iter();
        let mut lines = Vec::new();
        let mut now = 0u64;
        let mut run = 0;
        for (nth, chunk) in chunks.into_iter().enumerate() {
            while runs
                .get(run + 1)
                .is_some_and(|next| nth as u64 + 1 >= u64::from(next[0]))
            {
                run += 1;
            }
            let mut at = chunk;
            for _ in 0..runs.get(run)?[1] {
                let (Some(size), Some(stays)) = (sizes.next(), times.next()) else {
                    return Some(lines);
                };
                let ends = now.saturating_add(stays);
                lines.push(Line {
                    at,
                    size,
                    begins: now,
                    ends,
                });
                now = ends;
                at = at.saturating_add(size);
            }
        }
        Some(lines)
    }
}

/// Rows of `N` numbers.
fn rows_of<const N: usize>(bytes: &[u8]) -> impl Iterator<Item = [u32; N]> + '_ {
    bytes
        .chunks_exact(4 * N)
        .map(|row| std::array::from_fn(|nth| u32_at(row, 4 * nth).unwrap_or(0)))
}

/// One stored line as WebVTT cue markup: its text, and the bold, italic and underlined parts a `styl` box after it
/// names by the place of their first and last letter.
fn markup(line: &[u8], usual: u8) -> Option<String> {
    let size = usize::from(u16::from_be_bytes([*line.first()?, *line.get(1)?]));
    let (text, mut rest) = line[2..].split_at_checked(size)?;
    let letters: Vec<char> = decode(text).chars().collect();
    let mut faces = vec![usual; letters.len()];
    while let Some(size) = u32_at(rest, 0) {
        let Some((this, after)) = rest.split_at_checked(size as usize).filter(|_| size >= 8) else {
            break;
        };
        // MOV files may have a longer form of these rows; their text is shown plain.
        if &this[4..8] == b"styl" && this.len() % 12 == 10 {
            for row in this[10..].as_chunks::<12>().0 {
                let place = |at: usize| usize::from(u16::from_be_bytes([row[at], row[at + 1]]));
                let until = place(2).min(faces.len());
                if let Some(part) = faces.get_mut(place(0)..until) {
                    part.fill(row[6]);
                }
            }
        }
        rest = after;
    }
    let mut out = String::with_capacity(text.len());
    let mut open = 0;
    let shown = letters
        .iter()
        .rposition(|letter| !letter.is_whitespace() && *letter != '\0')
        .map_or(0, |last| last + 1);
    for (nth, letter) in letters[..shown].iter().enumerate() {
        let face = faces[nth] & 7;
        if face != open {
            put_tags(&mut out, open, face);
            open = face;
        }
        match letter {
            '\r' if letters.get(nth + 1) == Some(&'\n') => {}
            '\r' => out.push('\n'),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '&' => out.push_str("&amp;"),
            other => out.push(*other),
        }
    }
    put_tags(&mut out, open, 0);
    Some(out)
}

/// Closes the tags of the face `from` and opens those of `to`.
fn put_tags(out: &mut String, from: u8, to: u8) {
    const TAGS: [(u8, char); 3] = [(1, 'b'), (2, 'i'), (4, 'u')];
    for (_, tag) in TAGS.iter().rev().filter(|(bit, _)| from & bit != 0) {
        out.push_str(&format!("</{tag}>"));
    }
    for (_, tag) in TAGS.iter().filter(|(bit, _)| to & bit != 0) {
        out.push_str(&format!("<{tag}>"));
    }
}

#[cfg(test)]
#[path = "mp4_subtitles_tests.rs"]
mod tests;
