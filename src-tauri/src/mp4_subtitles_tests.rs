use super::*;
use std::cell::Cell;
use std::io::Cursor;

/// Made with FFmpeg: English "SDH" and Vietnamese subtitles, two chapters, one sound track.
const MP4: &[u8] = include_bytes!("../tests/fixtures/subtitles.mp4");
const MOV: &[u8] = include_bytes!("../tests/fixtures/subtitles.mov");

fn listed(file: &[u8]) -> Listed {
    list(Cursor::new(file), file.len() as u64)
}

fn hidden(file: &[u8]) -> Vec<u8> {
    let mut file = file.to_vec();
    for (at, bytes) in hiding(Cursor::new(&file.clone()), file.len() as u64) {
        file[at as usize..][..bytes.len()].copy_from_slice(&bytes);
    }
    file
}

fn read(file: &[u8], number: u64) -> Option<Loaded> {
    load(Cursor::new(file), file.len() as u64, number, &|| false)
}

fn cues(file: &[u8], number: u64) -> Vec<(f64, f64, String)> {
    let Some(Loaded::Cues { cues }) = read(file, number) else {
        return Vec::new();
    };
    cues.into_iter()
        .map(|cue| (cue.start, cue.end, cue.text))
        .collect()
}

fn texts(file: &[u8], number: u64) -> Vec<String> {
    cues(file, number).into_iter().map(|cue| cue.2).collect()
}

fn part(kind: &[u8; 4], bodies: &[&[u8]]) -> Vec<u8> {
    let body = bodies.concat();
    let size = (body.len() as u32 + 8).to_be_bytes();
    [&size[..], kind, &body].concat()
}

fn numbers(numbers: &[u32]) -> Vec<u8> {
    numbers.iter().flat_map(|n| n.to_be_bytes()).collect()
}

/// A text sample, with `styl` rows of first letter, last letter and face.
fn sample(text: &[u8], styles: &[(u16, u16, u8)]) -> Vec<u8> {
    let mut out = (text.len() as u16).to_be_bytes().to_vec();
    out.extend(text);
    if !styles.is_empty() {
        let mut rows = (styles.len() as u16).to_be_bytes().to_vec();
        for (from, to, face) in styles {
            rows.extend(from.to_be_bytes());
            rows.extend(to.to_be_bytes());
            rows.extend([0, 1, *face, 16, 255, 255, 255, 255]);
        }
        out.extend(part(b"styl", &[&rows]));
    }
    out
}

struct Made {
    handler: &'static [u8; 4],
    entry: &'static [u8; 4],
    flags: u32,
    face: u8,
    title: &'static str,
    /// Time each line stays, in thousandths of a second, and its bytes.
    lines: Vec<(u32, Vec<u8>)>,
    /// Lines in each chunk.
    together: usize,
    far: bool,
    /// How long, from where and how fast, as in the file. The film counts in 600ths of a second.
    edits: Vec<[u32; 3]>,
    chapters: Vec<u32>,
}

impl Default for Made {
    fn default() -> Self {
        Made {
            handler: b"sbtl",
            entry: b"tx3g",
            flags: 0,
            face: 0,
            title: "",
            lines: vec![(1000, sample(b"Hello", &[]))],
            together: 1,
            far: false,
            edits: Vec::new(),
            chapters: Vec::new(),
        }
    }
}

/// A film with these tracks, numbered from 1. The lines come first and the headers last.
fn film(tracks: &[Made]) -> Vec<u8> {
    film_with(tracks, &[])
}

fn film_with(tracks: &[Made], more: &[u8]) -> Vec<u8> {
    let mut data = Vec::new();
    let mut boxes = vec![part(b"mvhd", &[&numbers(&[0, 0, 0, 600, 0])])];
    for (nth, track) in tracks.iter().enumerate() {
        let mut places = Vec::new();
        for (at, (_, bytes)) in track.lines.iter().enumerate() {
            if at % track.together == 0 {
                places.push(data.len() as u32 + 8);
            }
            data.extend(bytes);
        }
        let rows = |rows: Vec<u32>, width: usize| {
            numbers(&[&[0, (rows.len() / width) as u32], &rows[..]].concat())
        };
        let entry = [
            &[0; 8][..],
            &track.flags.to_be_bytes(),
            &[0; 20],
            &[track.face],
            &[0; 5],
        ]
        .concat();
        let sizes: Vec<u32> = track.lines.iter().map(|l| l.1.len() as u32).collect();
        let times = track.lines.iter().flat_map(|l| [1, l.0]).collect();
        let chunks = if track.far {
            let far = places.iter().flat_map(|at| [0, *at]).collect();
            part(b"co64", &[&rows(far, 2)])
        } else {
            part(b"stco", &[&rows(places, 1)])
        };
        let table = part(
            b"stbl",
            &[
                &part(b"stsd", &[&numbers(&[0, 1]), &part(track.entry, &[&entry])]),
                &part(b"stts", &[&rows(times, 2)]),
                &part(b"stsc", &[&rows(vec![1, track.together as u32, 1], 3)]),
                &part(b"stsz", &[&numbers(&[0]), &rows(sizes, 1)]),
                &chunks,
            ],
        );
        let media = part(
            b"mdia",
            &[
                // Vietnamese, packed.
                &part(b"mdhd", &[&numbers(&[0, 0, 0, 1000, 0, 0x5925_0000])]),
                &part(b"hdlr", &[&[0; 8], track.handler, &[0; 13]]),
                &part(b"minf", &[&table]),
            ],
        );
        let mut own = vec![part(b"tkhd", &[&numbers(&[0, 0, 0, nth as u32 + 1, 0])])];
        if !track.edits.is_empty() {
            let list = part(b"elst", &[&rows(track.edits.concat(), 3)]);
            own.push(part(b"edts", &[&list]));
        }
        if !track.chapters.is_empty() {
            let list = part(b"chap", &[&numbers(&track.chapters)]);
            own.push(part(b"tref", &[&list]));
        }
        own.push(media);
        if !track.title.is_empty() {
            let name = part(b"name", &[track.title.as_bytes()]);
            own.push(part(b"udta", &[&name]));
        }
        boxes.push(part(b"trak", &[&own.concat()]));
    }
    boxes.push(more.to_vec());
    [part(b"mdat", &[&data]), part(b"moov", &[&boxes.concat()])].concat()
}

#[test]
fn real_files_list_and_give_their_subtitles_but_not_their_chapters() {
    for film in [MP4, MOV] {
        let found = listed(film);
        let names: Vec<_> = found
            .tracks
            .iter()
            .map(|t| (t.number, t.title.as_str(), t.language.as_str()))
            .collect();
        assert_eq!(names, [(3, "SDH", "eng"), (4, "", "vie")]);
        assert_eq!((found.pictures, found.unsupported), (0, 0));
        let cue = |start: f64, end: f64, text: &str| (start, end, text.to_string());
        assert_eq!(
            cues(film, 3),
            [
                cue(1.0, 2.5, "Hello <i>there</i>"),
                cue(3.0, 4.0, "<b>Two</b> &amp; <u>three</u>\nlines"),
                cue(4.0, 5.0, "Last"),
            ]
        );
        assert_eq!(
            cues(film, 4),
            [cue(1.0, 2.5, "Xin chào"), cue(3.5, 5.0, "Tạm <i>biệt</i>")]
        );
        // The picture, the chapters and a track that isn't there.
        for other in [1, 5, 9] {
            assert_eq!(read(film, other), None);
        }
    }
}

#[test]
fn only_the_listed_tracks_are_hidden_from_the_player() {
    for film in [MP4, MOV] {
        let after = hidden(film);
        assert_eq!(after.len(), film.len());
        assert_eq!(listed(&after), Listed::default());
        let differ = after.iter().zip(film).filter(|(a, b)| a != b).count();
        // "trak" and "free" share a letter.
        assert_eq!(differ, 2 * 3);
        let tracks = |file: &[u8]| {
            let length = file.len() as u64;
            Boxes {
                file: Cursor::new(file),
                length,
            }
            .tracks()
            .len()
        };
        assert_eq!((tracks(film), tracks(&after)), (5, 3));
    }
}

#[test]
fn styles_follow_the_letters_and_everything_else_is_shown_as_text() {
    let lines = vec![
        // Counted in letters, not in bytes.
        (100, sample("Tạm biệt!".as_bytes(), &[(4, 8, 3)])),
        (100, sample(b"a < b & <i>c</i>\r\nd\re \0", &[])),
        // Turned round, past the end, and overlapping.
        (
            100,
            sample(b"abcd", &[(3, 1, 1), (2, 900, 2), (900, 901, 1)]),
        ),
        (100, sample(b"both", &[(0, 4, 5), (0, 0, 2)])),
        // The longer rows some MOV files have.
        (
            100,
            [sample(b"old", &[]), part(b"styl", &[&[0, 1], &[9; 20]])].concat(),
        ),
        // Another box first, then a damaged one.
        (
            100,
            [
                sample(b"cut", &[]),
                part(b"hclr", &[&[1; 4]]),
                vec![0, 0, 9, 9, b's'],
            ]
            .concat(),
        ),
        // Longer than the line.
        (100, vec![0, 99, b'x']),
    ];
    let file = film(&[Made {
        lines,
        ..Default::default()
    }]);
    assert_eq!(
        texts(&file, 1),
        [
            "Tạm <b><i>biệt</i></b>!",
            "a &lt; b &amp; &lt;i&gt;c&lt;/i&gt;\nd\ne",
            "ab<i>cd</i>",
            "<b><u>both</u></b>",
            "old",
            "cut",
        ]
    );
    let bold = Made {
        face: 1,
        ..Default::default()
    };
    assert_eq!(texts(&film(&[bold]), 1), ["<b>Hello</b>"]);
}

#[test]
fn older_encodings_are_read() {
    let wide: Vec<u8> = [0xFE, 0xFF]
        .into_iter()
        .chain("chào".encode_utf16().flat_map(u16::to_be_bytes))
        .collect();
    let lines = vec![
        (1, sample(&wide, &[(3, 4, 2)])),
        (1, sample(b"caf\xE9", &[])),
    ];
    let file = film(&[Made {
        lines,
        ..Default::default()
    }]);
    assert_eq!(texts(&file, 1), ["chà<i>o</i>", "café"]);
}

#[test]
fn lines_stored_together_far_away_or_apart_have_the_same_times() {
    let lines = vec![
        (500, sample(b"", &[])),
        (1000, sample(b"one", &[])),
        (250, sample(b"", &[])),
        (0, sample(b"no time", &[])),
        (750, sample(b"two", &[])),
        (1000, sample(b"three", &[])),
    ];
    let expected = [(0.5, 1.5, "one"), (1.75, 2.5, "two"), (2.5, 3.5, "three")]
        .map(|(start, end, text)| (start, end, text.to_string()));
    for (together, far) in [(1, false), (2, true), (6, false)] {
        let file = film(&[Made {
            lines: lines.clone(),
            together,
            far,
            ..Default::default()
        }]);
        assert_eq!(cues(&file, 1), expected);
    }
}

#[test]
fn a_track_that_starts_late_or_inside_itself_fits_the_picture() {
    let made = |edits: Vec<[u32; 3]>| {
        let lines = vec![(1000, sample(b"one", &[])), (1000, sample(b"two", &[]))];
        film(&[Made {
            edits,
            lines,
            ..Default::default()
        }])
    };
    const WAIT: u32 = u32::MAX;
    const USUAL: u32 = 0x1_0000;
    let times = |edits| -> Vec<(f64, f64)> {
        cues(&made(edits), 1)
            .into_iter()
            .map(|c| (c.0, c.1))
            .collect()
    };
    assert_eq!(times(vec![[1200, 0, USUAL]]), [(0.0, 1.0), (1.0, 2.0)]);
    assert_eq!(
        times(vec![[300, WAIT, USUAL], [1200, 0, USUAL]]),
        [(0.5, 1.5), (1.5, 2.5)]
    );
    assert_eq!(times(vec![[900, 500, USUAL]]), [(0.0, 0.5), (0.5, 1.5)]);
    assert_eq!(times(vec![[900, 1000, USUAL]]), [(0.0, 1.0)]);
    // Cut into pieces, slower, or damaged: left to the player.
    for edits in [
        vec![[600, 0, USUAL], [600, 1000, USUAL]],
        vec![[600, 0, USUAL], [600, WAIT, USUAL]],
        vec![[600, 0, USUAL / 2]],
        vec![[600, WAIT - 5, USUAL]],
    ] {
        let file = made(edits);
        assert_eq!(listed(&file), Listed::default());
        assert_eq!(hidden(&file), file);
        assert_eq!(read(&file, 1), None);
    }
}

#[test]
fn other_kinds_are_counted_or_passed_over_and_never_hidden() {
    let made = |handler, entry| Made {
        handler,
        entry,
        ..Default::default()
    };
    let file = film(&[
        Made {
            chapters: vec![2, 90],
            ..made(b"vide", b"avc1")
        },
        made(b"text", b"text"),
        made(b"subp", b"mp4s"),
        made(b"text", b"wvtt"),
        made(b"subt", b"stpp"),
        made(b"clcp", b"c608"),
        // Neither subtitles nor pictures of them.
        made(b"sdsm", b"mp4s"),
        made(b"tmcd", b"tmcd"),
        made(b"text", b"text"),
    ]);
    let found = listed(&file);
    assert_eq!(
        found.tracks.iter().map(|t| t.number).collect::<Vec<_>>(),
        [9]
    );
    assert_eq!(found.tracks[0].language, "vie");
    assert_eq!((found.pictures, found.unsupported), (1, 3));
    let after = listed(&hidden(&file));
    assert_eq!(
        (after.tracks.len(), after.pictures, after.unsupported),
        (0, 1, 3)
    );
}

#[test]
fn a_track_of_forced_lines_says_so() {
    let titles = |flags, title| {
        let track = Made {
            flags,
            title,
            ..Default::default()
        };
        listed(&film(&[track])).tracks[0].title.clone()
    };
    assert_eq!(titles(0xC000_0000, ""), "forced");
    assert_eq!(titles(0x8000_0000, "Signs"), "Signs, forced");
    assert_eq!(titles(0x8000_0000, "Forced"), "Forced");
    // Only some lines.
    assert_eq!(titles(0x4000_0000, "All"), "All");
}

#[test]
fn a_film_in_fragments_is_left_to_the_player() {
    let file = film_with(&[Made::default()], &part(b"mvex", &[&[0; 8]]));
    assert_eq!(listed(&file), Listed::default());
    assert_eq!(hidden(&file), file);
    assert_eq!(read(&file, 1), None);
}

#[test]
fn limits_hold_and_reading_can_be_stopped() {
    let many: Vec<Made> = (0..45).map(|_| Made::default()).collect();
    assert_eq!(listed(&film(&many)).tracks.len(), MAX_TRACKS);

    let long = |size: usize| {
        let mut line = sample(b"text", &[]);
        line.resize(size, 0);
        (1, line)
    };
    let lines = vec![
        long(MAX_LINE_BYTES as usize),
        long(MAX_LINE_BYTES as usize + 1),
    ];
    let file = film(&[Made {
        lines,
        ..Default::default()
    }]);
    assert_eq!(texts(&file, 1), ["text"]);

    let lines = vec![(1, sample(b"x", &[])); MAX_CUES + 5];
    let file = film(&[Made {
        lines,
        together: 100,
        ..Default::default()
    }]);
    assert_eq!(cues(&file, 1).len(), MAX_CUES);
    let asked = Cell::new(0);
    let stop = || {
        asked.set(asked.get() + 1);
        asked.get() > 3
    };
    let found = load(Cursor::new(&file), file.len() as u64, 1, &stop);
    assert_eq!((found, asked.get()), (Some(Loaded::Stopped), 4));

    // Nothing but a pause.
    let file = film(&[Made {
        lines: vec![(1, sample(b"", &[]))],
        ..Default::default()
    }]);
    assert_eq!(read(&file, 1), None);
}

#[test]
fn damaged_files_never_panic_or_point_outside_the_file() {
    let own = film(&[Made {
        lines: vec![(1, sample(b"one", &[(0, 2, 1)])), (2, sample(b"two", &[]))],
        together: 2,
        edits: vec![[600, 0, 0x1_0000]],
        ..Default::default()
    }]);
    for (file, step) in [(&own[..], 1), (MP4, 5), (MOV, 5)] {
        let check = |bytes: &[u8]| {
            for (at, new) in hiding(Cursor::new(bytes), bytes.len() as u64) {
                assert!(at + new.len() as u64 <= bytes.len() as u64);
            }
            for track in listed(bytes).tracks {
                let _ = read(bytes, track.number);
            }
        };
        for at in (0..file.len()).step_by(step) {
            check(&file[..at]);
            for value in [0, 1, 0x7F, 0x80, 0xFF] {
                let mut bytes = file.to_vec();
                bytes[at] = value;
                check(&bytes);
            }
        }
    }
}
