use super::*;
use crate::mkv_index::tests::{block, element, number, sound, video};
use std::cell::Cell;
use std::io::Cursor;

/// Made with mkvmerge 104: a picture of 2.5 seconds, then SubRip in English named "SDH", ASS in Vietnamese and WebVTT
/// in no known language, eight lines each, packed as mkvmerge does by default.
const SAMPLE: &[u8] = include_bytes!("../tests/fixtures/subtitles.mkv");
const H264: &str = "V_MPEG4/ISO/AVC";

fn read(file: &[u8], track: u64) -> Option<Loaded> {
    load(
        Cursor::new(file),
        file.len() as u64,
        track,
        true,
        false,
        u64::MAX,
        &|| false,
    )
}

fn cues(file: &[u8], track: u64) -> Vec<Cue> {
    match read(file, track) {
        Some(Loaded::Cues { cues }) => cues,
        _ => Vec::new(),
    }
}

fn texts(file: &[u8], track: u64) -> Vec<String> {
    cues(file, track).into_iter().map(|cue| cue.text).collect()
}

fn listed(file: &[u8]) -> Listed {
    list(Cursor::new(file), file.len() as u64)
}

fn subtitle(track: u64, codec: &str, extra: &[Vec<u8>]) -> Vec<u8> {
    let parts = [
        number(0xD7, track),
        number(0x83, 17),
        element(0x86, codec.as_bytes()),
        extra.concat(),
    ];
    element(0xAE, &parts.concat())
}

fn packed(algorithm: u64, settings: &[u8]) -> Vec<u8> {
    let how = [number(0x4254, algorithm), element(0x4255, settings)].concat();
    element(0x6D80, &element(0x6240, &element(0x5034, &how)))
}

fn line(track: u8, time: i16, stays: u64, text: &[u8]) -> Vec<u8> {
    let parts = [block(0xA1, track, time, 0, text), number(0x9B, stays)];
    element(0xA0, &parts.concat())
}

#[derive(Clone, Copy, PartialEq)]
enum Table {
    None,
    PictureOnly,
    Full,
    /// Every place this many bytes off.
    Off(i64),
}

/// A film with one cluster per entry of `clusters`: its time in milliseconds and its blocks. In the table every block
/// group stands under track 2.
fn film(tracks: &[Vec<u8>], clusters: &[(u64, Vec<Vec<u8>>)], table: Table) -> Vec<u8> {
    let entry = [element(0x53AB, &CUES.to_be_bytes()), number(0x53AC, 0)].concat();
    let head = |cues_at: u64| {
        let entry = [
            element(0x53AB, &CUES.to_be_bytes()),
            number(0x53AC, cues_at),
        ]
        .concat();
        [
            element(0x114D_9B74, &element(0x4DBB, &entry)),
            element(0x1549_A966, &number(0x2AD7B1, 1_000_000)),
            element(0x1654_AE6B, &tracks.concat()),
        ]
        .concat()
    };
    assert_eq!(
        entry.len(),
        element(0x53AB, &CUES.to_be_bytes()).len() + number(0x53AC, 1).len()
    );
    let mut body = head(0);
    let mut points = Vec::new();
    for (time, blocks) in clusters {
        let cluster_at = body.len() as u64;
        let mut inside = number(0xE7, *time);
        for block in blocks {
            let group = block[0] == 0xA0;
            let track = if group { 2 } else { 1 };
            // The offset stands after the two sizes of nine and eight bytes and the track.
            let at = if group { 19 } else { 10 };
            let offset = i16::from_be_bytes([block[at], block[at + 1]]);
            let moved = if let Table::Off(by) = table { by } else { 0 };
            let place = [
                number(0xF7, track),
                number(0xF1, cluster_at),
                number(0xF0, (inside.len() as i64 + moved) as u64),
            ];
            let shown = time.wrapping_add_signed(i64::from(offset));
            if track == 1 || table != Table::PictureOnly {
                let point = [number(0xB3, shown), element(0xB7, &place.concat())];
                points.extend(element(0xBB, &point.concat()));
            }
            inside.extend(block);
        }
        body.extend(element(CLUSTER, &inside));
    }
    let cues_at = body.len() as u64;
    body[..head(0).len()].copy_from_slice(&head(cues_at));
    if table != Table::None {
        body.extend(element(CUES, &points));
    }
    [element(0x1A45_DFA3, &[]), element(SEGMENT, &body)].concat()
}

fn picture(time: i16) -> Vec<u8> {
    block(0xA3, 1, time, 0x80, b"picture")
}

#[test]
fn a_file_from_mkvmerge_gives_its_three_tracks() {
    let track = |number, title: &str, language: &str| Track {
        number,
        title: title.into(),
        language: language.into(),
    };
    assert_eq!(
        listed(SAMPLE),
        Listed {
            tracks: vec![track(2, "SDH", "en"), track(3, "", "vi"), track(4, "", "")],
            pictures: 0,
            unsupported: 0,
        }
    );
    for (track, first, last) in [
        (
            2,
            "<i>Line</i> 1 &amp; more\nsecond row",
            "Line 8 &amp; more\nsecond row",
        ),
        (
            3,
            "<i>Câu</i> 1, tiếp\ndòng hai",
            "<i>Câu</i> 8, tiếp\ndòng hai",
        ),
        (4, "<b>Web</b> 1", "<b>Web</b> 8"),
    ] {
        let cues = cues(SAMPLE, track);
        assert_eq!(cues.len(), 8);
        assert_eq!(
            (cues[0].text.as_str(), cues[7].text.as_str()),
            (first, last)
        );
        for (nth, cue) in cues.iter().enumerate() {
            let begin = nth as f64 * 0.25 + 0.1;
            assert!((cue.start - begin).abs() < 0.002, "{cue:?}");
            assert!((cue.end - begin - 0.2).abs() < 0.002, "{cue:?}");
        }
    }
    assert_eq!(read(SAMPLE, 1), None);
    assert_eq!(read(SAMPLE, 9), None);
}

#[test]
fn the_table_and_a_pass_over_the_file_give_the_same_lines() {
    let tracks = [video(H264, &[]), subtitle(2, "S_TEXT/UTF8", &[])];
    let clusters: Vec<(u64, Vec<Vec<u8>>)> = (0..50)
        .map(|n| {
            let text = format!("line {n}");
            (
                n * 1000,
                vec![picture(0), line(2, 250, 500, text.as_bytes()), picture(500)],
            )
        })
        .collect();
    let whole = cues(&film(&tracks, &clusters, Table::Full), 2);
    assert_eq!(whole.len(), 50);
    assert_eq!((whole[7].start, whole[7].end), (7.25, 7.75));
    assert_eq!(whole[49].text, "line 49");
    // Without a table, with one for the picture only, and with wrong places.
    for table in [
        Table::None,
        Table::PictureOnly,
        Table::Off(1),
        Table::Off(1 << 40),
    ] {
        assert_eq!(cues(&film(&tracks, &clusters, table), 2), whole);
    }
}

#[test]
fn a_large_file_is_passed_over_only_when_asked() {
    let tracks = [video(H264, &[]), subtitle(2, "S_TEXT/UTF8", &[])];
    let clusters = [(0, vec![picture(0), line(2, 0, 500, b"hello")])];
    let asked = |table, read_all, stop: bool| {
        let file = film(&tracks, &clusters, table);
        let length = file.len() as u64;
        (
            load(Cursor::new(&file), length, 2, true, read_all, 10, &|| stop),
            length,
        )
    };
    let (answer, length) = asked(Table::PictureOnly, false, false);
    assert_eq!(answer, Some(Loaded::NeedsFullRead { bytes: length }));
    assert!(matches!(
        asked(Table::PictureOnly, true, false).0,
        Some(Loaded::Cues { .. })
    ));
    // The table spares the question.
    assert!(matches!(
        asked(Table::Full, false, false).0,
        Some(Loaded::Cues { .. })
    ));
    assert_eq!(asked(Table::Full, false, true).0, Some(Loaded::Stopped));
}

#[test]
fn a_newer_request_stops_a_pass() {
    let tracks = [video(H264, &[]), subtitle(2, "S_TEXT/UTF8", &[])];
    let blocks = (0..3000).map(|_| picture(0)).collect();
    let file = film(&tracks, &[(0, blocks)], Table::None);
    let asked = Cell::new(0);
    let stop = || {
        asked.set(asked.get() + 1);
        asked.get() == 2
    };
    let answer = load(
        Cursor::new(&file),
        file.len() as u64,
        2,
        true,
        true,
        0,
        &stop,
    );
    assert_eq!((answer, asked.get()), (Some(Loaded::Stopped), 2));
}

#[test]
fn packed_lines_are_unpacked_within_limits() {
    let zlib = |text: &[u8]| {
        let mut packer = flate2::read::ZlibEncoder::new(text, flate2::Compression::best());
        let mut out = Vec::new();
        packer.read_to_end(&mut out).unwrap();
        out
    };
    let one = |extra: Vec<u8>, lines: &[Vec<u8>]| {
        let blocks = lines
            .iter()
            .zip(0..)
            .map(|(text, n)| line(2, n * 100, 50, text));
        let tracks = [video(H264, &[]), subtitle(2, "S_TEXT/UTF8", &[extra])];
        texts(&film(&tracks, &[(0, blocks.collect())], Table::Full), 2)
    };
    let bomb = zlib(&vec![b'x'; 50_000_000]);
    let fits = vec![b'y'; MAX_LINE_BYTES as usize];
    let found = one(
        packed(0, b""),
        &[zlib(b"packed"), bomb, b"broken".to_vec(), zlib(&fits)],
    );
    assert_eq!(found[0], "packed");
    assert_eq!(found[1..], [String::from_utf8(fits).unwrap()]);
    assert_eq!(one(packed(3, b"The "), &[b"end".to_vec()]), ["The end"]);
    // Bzip2, and a line that is too long as it is.
    assert!(one(packed(1, b""), &[b"x".to_vec()]).is_empty());
    let long = vec![b'z'; MAX_LINE_BYTES as usize + 1];
    assert_eq!(one(Vec::new(), &[long, b"short".to_vec()]), ["short"]);
}

#[test]
fn what_cant_be_shown_is_counted() {
    let encrypted = element(0x6D80, &element(0x6240, &number(0x5033, 1)));
    let named = |title: &str, language: &str| {
        let title = element(0x536E, title.as_bytes());
        vec![title, element(0x22B59C, language.as_bytes())]
    };
    let tracks = [
        video(H264, &[]),
        sound(9, "A_AAC", &[]),
        subtitle(2, "S_TEXT/UTF8", &named("Đạo diễn\n", "vie")),
        subtitle(3, "S_HDMV/PGS", &[]),
        subtitle(4, "S_VOBSUB", &[]),
        subtitle(5, "S_TEXT/UTF8", &[encrypted]),
        subtitle(6, "S_KATE", &[]),
        subtitle(7, "S_TEXT/ASS", &[]),
        subtitle(8, "S_TEXT/UTF8", &named("", "und")),
    ];
    let found = listed(&film(&tracks, &[(0, vec![picture(0)])], Table::None));
    let told: Vec<_> = found
        .tracks
        .iter()
        .map(|track| (track.number, track.title.as_str(), track.language.as_str()))
        .collect();
    assert_eq!(told, [(2, "Đạo diễn", "vie"), (7, "", "eng"), (8, "", "")]);
    assert_eq!((found.pictures, found.unsupported), (2, 2));
}

#[test]
fn times_count_from_the_first_picture_or_sound_or_stay_as_in_the_file() {
    let tracks = [
        video(H264, &[]),
        subtitle(2, "S_TEXT/UTF8", &[]),
        sound(3, "A_AAC", &[]),
    ];
    let blocks = vec![
        line(2, 0, 100, b"before"),
        picture(400),
        block(0xA3, 3, 300, 0x80, b"sound"),
        line(2, 1300, 700, b"after"),
    ];
    let file = film(&tracks, &[(5000, blocks)], Table::None);
    let shifted = cues(&file, 2);
    assert_eq!(shifted.len(), 1);
    assert_eq!((shifted[0].start, shifted[0].end), (1.0, 1.7));
    // The web view on Windows gets the MKV itself and keeps its times.
    let length = file.len() as u64;
    let Some(Loaded::Cues { cues }) = load(
        Cursor::new(&file),
        length,
        2,
        false,
        false,
        u64::MAX,
        &|| false,
    ) else {
        panic!("the track should be read");
    };
    let times: Vec<_> = cues.iter().map(|cue| (cue.start, cue.end)).collect();
    assert_eq!(times, [(5.0, 5.1), (6.3, 7.0)]);
}

#[test]
fn lines_are_sorted_and_said_once_and_end_somewhere() {
    let tracks = [video(H264, &[]), subtitle(2, "S_TEXT/UTF8", &[])];
    let lone = |time, text: &[u8]| block(0xA3, 2, time, 0x80, text);
    let blocks = vec![
        picture(0),
        line(2, 3000, 500, b"third"),
        line(2, 1000, 500, b"first"),
        line(2, 1000, 500, b"first"),
        line(2, 2000, 0, b"never shown"),
        line(2, 2500, 100, b" \n"),
        lone(4000, b"until the next"),
        lone(6000, b"five seconds"),
    ];
    let cues = cues(&film(&tracks, &[(0, blocks)], Table::None), 2);
    let told: Vec<_> = cues
        .iter()
        .map(|cue| (cue.start, cue.end, cue.text.as_str()))
        .collect();
    assert_eq!(
        told,
        [
            (1.0, 1.5, "first"),
            (3.0, 3.5, "third"),
            (4.0, 6.0, "until the next"),
            (6.0, 11.0, "five seconds"),
        ]
    );
}

#[test]
fn styled_lines_keep_simple_styles_only() {
    let shown = |text: &str| ass_markup(text);
    assert_eq!(
        shown(r"{\an8\fs20\c&HFF&}Up\Nhere\hnow\nthen"),
        "Up\nhere\u{a0}now then"
    );
    assert_eq!(
        shown(r"{\i1}a{\b1}b{\i0}c{\r}d"),
        "<i>a</i><b><i>b</i></b><b>c</b>d"
    );
    assert_eq!(shown(r"{\b700\u1}x"), "<b><u>x</u></b>");
    assert_eq!(shown(r"{\bord3\blur2\be1\iclip(1)\pos(1,2)}plain"), "plain");
    assert_eq!(shown(r"{\p1}m 0 0 l 10 10{\p0}text"), "text");
    assert_eq!(shown(r"a < b & {open"), "a &lt; b &amp; {open");
    assert_eq!(shown("<script>{a remark}é"), "&lt;script&gt;é");
    let old = markup(Format::NamedWebVtt, b"name\nline:0\n<i>one</i>\ntwo\n");
    assert_eq!(old, "<i>one</i>\ntwo");
    assert_eq!(
        markup(Format::Ass, b"0,0,Default,,0,0,0,,one, two"),
        "one, two"
    );
    assert_eq!(markup(Format::Ass, b"too, short"), "");
}

#[test]
fn damaged_files_never_panic() {
    for bad in [&b""[..], b"not an mkv file", &SAMPLE[..60]] {
        assert_eq!(listed(bad), Listed::default());
        assert_eq!(read(bad, 2), None);
    }
    let tracks = [
        video(H264, &[]),
        subtitle(2, "S_TEXT/UTF8", &[packed(3, b"The ")]),
    ];
    let clusters = [
        (0, vec![picture(0), line(2, 0, 500, b"end")]),
        (900, vec![picture(0), line(2, 0, 500, b"end")]),
    ];
    let small = film(&tracks, &clusters, Table::Full);
    for (file, steps) in [(&small[..], 1), (SAMPLE, 7)] {
        for at in (0..file.len()).step_by(steps) {
            let _ = read(&file[..at], 2);
            for value in [0, 0x01, 0x80, 0xFF] {
                let mut file = file.to_vec();
                file[at] = value;
                let _ = listed(&file);
                let _ = read(&file, 2);
            }
        }
    }
}

#[test]
fn the_page_gets_the_shapes_in_the_fixture() {
    let track = |number, title: &str, language: &str| Track {
        number,
        title: title.into(),
        language: language.into(),
    };
    let cue = Cue {
        start: 1.0,
        end: 2.5,
        text: "<i>Hello</i>".into(),
    };
    let shapes = serde_json::json!({
        "inside": Listed {
            tracks: vec![track(3, "SDH", "eng"), track(5, "", "vi"), track(6, "", "")],
            pictures: 2,
            unsupported: 1,
        },
        "loaded": [
            Loaded::Cues { cues: vec![cue] },
            Loaded::NeedsFullRead { bytes: 5 << 30 },
            Loaded::Stopped,
        ],
    });
    let fixture = include_str!("../../fixtures/inside-subtitles.json");
    assert_eq!(
        shapes,
        serde_json::from_str::<serde_json::Value>(fixture).unwrap()
    );
}
