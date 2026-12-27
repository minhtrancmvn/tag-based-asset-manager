use super::*;
use std::io::Cursor;

const SAMPLE: &[u8] = include_bytes!("../tests/fixtures/sample.mkv");

fn prefix(file: &[u8]) -> Result<Vec<u8>, MkvError> {
    mp4_prefix(Cursor::new(file), file.len() as u64, &|| false).map(|index| index.bytes)
}

pub(crate) fn element(id: u32, body: &[u8]) -> Vec<u8> {
    let id = id.to_be_bytes();
    let from = id.iter().position(|byte| *byte != 0).unwrap();
    let mut out = id[from..].to_vec();
    out.push(0x01);
    out.extend(&(body.len() as u64).to_be_bytes()[1..]);
    out.extend(body);
    out
}

pub(crate) fn number(id: u32, value: u64) -> Vec<u8> {
    element(id, &value.to_be_bytes())
}

pub(crate) fn video(codec: &str, extra: &[u8]) -> Vec<u8> {
    let size = [number(0xB0, 720), number(0xBA, 576), extra.to_vec()].concat();
    let parts = [
        number(0xD7, 1),
        number(0x83, 1),
        element(0x86, codec.as_bytes()),
        element(0x63A2, &[1; 12]),
        element(0xE0, &size),
    ];
    element(0xAE, &parts.concat())
}

pub(crate) fn sound(track: u64, codec: &str, extra: &[u8]) -> Vec<u8> {
    let rate = element(0xB5, &48_000f64.to_be_bytes());
    let parts = [
        number(0xD7, track),
        number(0x83, 2),
        element(0x86, codec.as_bytes()),
        element(0x63A2, &[0x11, 0x90]),
        element(0xE1, &[rate, number(0x9F, 2)].concat()),
        extra.to_vec(),
    ];
    element(0xAE, &parts.concat())
}

/// A block of `track` at `time`; `flags` holds the key and lacing bits.
pub(crate) fn block(id: u32, track: u8, time: i16, flags: u8, body: &[u8]) -> Vec<u8> {
    let head = [&[0x80 | track], &time.to_be_bytes()[..], &[flags]].concat();
    element(id, &[&head, body].concat())
}

fn mkv(tracks: &[Vec<u8>], blocks: &[Vec<u8>]) -> Vec<u8> {
    let cluster = [vec![number(0xE7, 0)], blocks.to_vec()].concat().concat();
    let segment = [
        element(0x1549_A966, &number(0x2AD7B1, 1_000_000)),
        element(0x1654_AE6B, &tracks.concat()),
        element(0x1F43_B675, &cluster),
    ];
    [
        element(0x1A45_DFA3, &[]),
        element(0x1853_8067, &segment.concat()),
    ]
    .concat()
}

/// The content of every box named `kind`, in file order.
fn boxes(bytes: &[u8], kind: &[u8; 4]) -> Vec<Vec<u8>> {
    let mut found = Vec::new();
    let mut at = 0;
    while at + 8 <= bytes.len() {
        let size = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        let name = &bytes[at + 4..at + 8];
        if size < 8 || at + size > bytes.len() {
            break;
        }
        let body = &bytes[at + 8..at + size];
        if name == kind {
            found.push(body.to_vec());
        }
        if [b"moov", b"trak", b"mdia", b"minf", b"stbl", b"edts"]
            .contains(&name.try_into().unwrap())
        {
            found.extend(boxes(body, kind));
        }
        at += size;
    }
    found
}

fn numbers(bytes: &[u8]) -> Vec<u32> {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|word| u32::from_be_bytes(*word))
        .collect()
}

/// Every frame of each track, cut out of the served bytes the way a player does it.
fn frames(file: &[u8]) -> Vec<Vec<Vec<u8>>> {
    let index = prefix(file).unwrap();
    let served = [&index[..], file].concat();
    let sizes = boxes(&index, b"stsz");
    let places = boxes(&index, b"co64");
    sizes
        .iter()
        .zip(&places)
        .map(|(sizes, places)| {
            let sizes = &numbers(sizes)[3..];
            let places = places[8..].as_chunks::<8>().0;
            assert_eq!(sizes.len(), places.len());
            sizes
                .iter()
                .zip(places)
                .map(|(size, at)| {
                    let at = u64::from_be_bytes(*at) as usize;
                    served[at..at + *size as usize].to_vec()
                })
                .collect()
        })
        .collect()
}

const H264: &str = "V_MPEG4/ISO/AVC";

#[test]
fn a_real_file_gets_an_index_that_covers_the_whole_file() {
    let index = prefix(SAMPLE).unwrap();
    assert_eq!(&index[4..8], b"ftyp");
    // The media data starts with the MKV file itself and is as long.
    let head = &index[index.len() - 16..];
    assert_eq!(&head[..8], b"\0\0\0\x01mdat");
    assert_eq!(head[8..], (SAMPLE.len() as u64 + 16).to_be_bytes());
    let found = frames(SAMPLE);
    assert_eq!(found[0].len(), 10);
    assert!((46..=50).contains(&found[1].len()));
    // Each H.264 frame is a run of length-prefixed parts that fills it exactly.
    for frame in &found[0] {
        let mut at = 0;
        while at < frame.len() {
            at += 4 + u32::from_be_bytes(frame[at..at + 4].try_into().unwrap()) as usize;
        }
        assert_eq!(at, frame.len());
    }
    let first = numbers(&boxes(&index, b"stss")[0]);
    assert_eq!(first[2], 1);
}

#[test]
fn frames_are_shown_in_order_when_they_are_stored_out_of_order() {
    // Stored I P B B, shown I B B P.
    let blocks = [(0, 0x80), (120, 0), (40, 0), (80, 0)]
        .map(|(time, flags)| block(0xA3, 1, time, flags, b"xx"));
    let index = prefix(&mkv(&[video(H264, &[])], &blocks)).unwrap();
    let pairs = |kind| numbers(&boxes(&index, kind)[0])[2..].to_vec();
    assert_eq!(&pairs(b"stts")[..2], [3, 3600]);
    // Shown minus decoded, plus a shift of 40 ms that the edit list takes off again.
    assert_eq!(pairs(b"ctts"), [1, 3600, 1, 10_800, 2, 0]);
    assert_eq!(pairs(b"elst")[1], 3600);
    assert_eq!(pairs(b"stss"), [1]);
}

#[test]
fn packed_frames_are_taken_apart() {
    let long = vec![7u8; 300];
    let xiph = [&[2, 1, 255, 45][..], b"a", &long, b"ccc"].concat();
    // Sizes 2, then +1 (0x40 is the zero point of one byte: 0xBF), then the rest.
    let ebml = [&[2, 0x82, 0xC0][..], b"dd", b"eee", b"f"].concat();
    let fixed = [&[1][..], b"gghh"].concat();
    let file = mkv(
        &[video(H264, &[]), sound(2, "A_AAC", &[])],
        &[
            block(0xA3, 1, 0, 0x80, b"picture"),
            block(0xA3, 2, 0, 0x82, &xiph),
            block(0xA3, 2, 64, 0x86, &ebml),
            block(0xA3, 2, 128, 0x84, &fixed),
        ],
    );
    let found = frames(&file);
    let expected: [&[u8]; 8] = [b"a", &long, b"ccc", b"dd", b"eee", b"f", b"gg", b"hh"];
    assert_eq!(found[1], expected);
    // Rounded timestamps don't disturb the steady 1024 samples of each frame.
    let index = prefix(&file).unwrap();
    assert_eq!(numbers(&boxes(&index, b"stts")[1])[1..], [1, 8, 1024]);
}

#[test]
fn a_gap_in_the_sound_and_a_late_start_are_kept() {
    let file = mkv(
        &[video(H264, &[]), sound(2, "A_AAC", &[])],
        &[
            block(0xA3, 1, 0, 0x80, b"p"),
            block(0xA3, 2, 500, 0x80, b"s"),
            block(0xA3, 2, 1500, 0x80, b"s"),
        ],
    );
    let index = prefix(&file).unwrap();
    assert_eq!(
        numbers(&boxes(&index, b"stts")[1])[1..],
        [2, 1, 48_000, 1, 1024]
    );
    let edits = numbers(&boxes(&index, b"elst")[1]);
    assert_eq!(edits[1..5], [2, 500, u32::MAX, 0x1_0000]);
}

#[test]
fn block_groups_know_which_frames_a_player_can_start_from() {
    let group = |time, refers: bool| {
        let mut body = block(0xA1, 1, time, 0, b"f");
        if refers {
            body.extend(element(0xFB, &[0xD8]));
        }
        element(0xA0, &body)
    };
    let blocks = [group(0, false), group(40, true), group(80, false)];
    let index = prefix(&mkv(&[video(H264, &[])], &blocks)).unwrap();
    assert_eq!(numbers(&boxes(&index, b"stss")[0])[2..], [1, 3]);
}

#[test]
fn a_recording_that_was_cut_off_plays_up_to_there() {
    let blocks: Vec<_> = (0..5)
        .map(|n| block(0xA3, 1, n * 40, 0x80, b"frame"))
        .collect();
    let mut file = mkv(&[video(H264, &[])], &blocks);
    // Unknown sizes for the segment and the cluster, as a recorder leaves them.
    for id in [0x1853_8067u32, 0x1F43_B675] {
        let at = file
            .windows(4)
            .position(|part| part == id.to_be_bytes())
            .unwrap();
        file[at + 4..at + 12].copy_from_slice(&[0x01, 255, 255, 255, 255, 255, 255, 255]);
    }
    assert_eq!(frames(&file)[0].len(), 5);
    file.truncate(file.len() - 3);
    assert_eq!(frames(&file)[0].len(), 4);
}

#[test]
fn the_shape_of_pixels_is_kept() {
    let wide = [number(0x54B0, 1024), number(0x54BA, 576)].concat();
    let one = [block(0xA3, 1, 0, 0x80, b"f")];
    let index = prefix(&mkv(&[video(H264, &wide)], &one)).unwrap();
    let entry = boxes(&index, b"stsd").remove(0);
    let at = entry.windows(4).position(|part| part == b"pasp").unwrap();
    assert_eq!(numbers(&entry[at + 4..at + 12]), [64, 45]);
    let index = prefix(&mkv(&[video(H264, &[])], &one)).unwrap();
    assert!(!index.windows(4).any(|part| part == b"pasp"));
}

#[test]
fn ac3_setup_comes_from_its_first_frame() {
    // 48 kHz, 448 kbit/s (code 30), bsid 8, main service, 3/2 channels with low frequency effects.
    let first = [0x0B, 0x77, 0, 0, 30, 8 << 3, 0b1110_0001, 0];
    let track = Track {
        codec: "A_AC3".into(),
        channels: 6,
        ..Track::default()
    };
    let made = sound_entry(&track, &first).unwrap();
    assert_eq!((made.rate, made.samples), (48_000, 1536));
    // The bytes FFmpeg writes for the same stream.
    assert_eq!(made.entry[made.entry.len() - 7..], *b"dac3\x10\x3D\xE0");
    assert!(sound_entry(&track, b"not ac-3").is_err());
}

#[test]
fn what_cant_be_played_is_named() {
    let one = [
        block(0xA3, 1, 0, 0x80, b"f"),
        block(0xA3, 2, 0, 0x80, b"s"),
        block(0xA3, 3, 0, 0x80, b"t"),
    ];
    let refused = |tracks: &[Vec<u8>]| match prefix(&mkv(tracks, &one)) {
        Err(MkvError::Unsupported(what)) => what,
        other => panic!("{other:?}"),
    };
    let h264 = video(H264, &[]);
    assert_eq!(refused(&[video("V_VP9", &[])]), "VP9 video");
    assert_eq!(
        refused(&[h264.clone(), sound(2, "A_DTS", &[])]),
        "DTS sound"
    );
    assert_eq!(refused(&[sound(2, "A_AAC", &[])]), "no video");
    let packed = element(0x6D80, &[]);
    assert_eq!(
        refused(&[h264.clone(), sound(2, "A_AAC", &packed)]),
        "AAC sound stored compressed or encrypted"
    );
    // Another sound track that plays is used instead.
    let both = [h264, sound(2, "A_DTS", &[]), sound(3, "A_AAC", &[])];
    assert_eq!(frames(&mkv(&both, &one))[1], [b"t"]);
}

#[test]
fn every_sound_track_that_plays_is_in_the_index_until_there_are_too_many_frames() {
    let not_preferred = number(0x88, 0);
    let tracks = [
        video(H264, &[]),
        sound(2, "A_AAC", &not_preferred),
        sound(3, "A_AAC", &[]),
    ];
    let blocks: Vec<_> = (0..6)
        .flat_map(|nth| {
            [(1, b"p"), (2, b"a"), (3, b"b")]
                .map(|(track, body)| block(0xA3, track, nth * 40, 0x80, body))
        })
        .collect();
    let file = mkv(&tracks, &blocks);
    let found = frames(&file);
    assert_eq!(found[1], [b"a"; 6]);
    assert_eq!(found[2], [b"b"; 6]);
    let limited = |most| {
        index_of(Cursor::new(&file), file.len() as u64, false, most, &|| {
            false
        })
    };
    assert_eq!(limited(18).unwrap().sounds.tracks.len(), 2);
    let one = limited(12).unwrap();
    assert_eq!(one.sounds, Sounds::default());
    let sizes = boxes(&one.bytes, b"stsz");
    assert_eq!(sizes.len(), 2);
    assert_eq!(numbers(&sizes[1])[2], 6);
    // The one kept is the preferred one: its first frame is the third block.
    let place = &boxes(&one.bytes, b"co64")[1][8..16];
    let at = u64::from_be_bytes(place.try_into().unwrap()) as usize - one.bytes.len();
    assert_eq!(&file[at..=at], b"b");
    assert_eq!(limited(11), Err(MkvError::TooLong));
}

#[test]
fn damaged_files_are_refused_or_played_in_part_without_a_panic() {
    for bad in [&b""[..], b"not an mkv file", &SAMPLE[..60]] {
        assert_eq!(prefix(bad), Err(MkvError::Damaged));
    }
    // The headers byte by byte, the rest in steps.
    let places = (0..700).chain((700..SAMPLE.len()).step_by(13));
    for at in places {
        for value in [0x00, 0x01, 0x7F, 0xFF, SAMPLE[at] ^ 0x10] {
            let mut file = SAMPLE.to_vec();
            file[at] = value;
            if let Ok(index) = prefix(&file) {
                let end = (index.len() + file.len()) as u64;
                for (sizes, places) in boxes(&index, b"stsz").iter().zip(boxes(&index, b"co64")) {
                    let places = places[8..].as_chunks::<8>().0;
                    for (size, at) in numbers(sizes)[3..].iter().zip(places) {
                        assert!(u64::from_be_bytes(*at) + u64::from(*size) <= end);
                    }
                }
            }
        }
        let _ = prefix(&SAMPLE[..at]);
    }
}

#[test]
fn a_thumbnail_index_holds_only_the_first_two_seconds_without_sound() {
    let mut blocks = Vec::new();
    for n in 0..100i16 {
        blocks.push(block(
            0xA3,
            1,
            n * 40,
            if n % 25 == 0 { 0x80 } else { 0 },
            b"picture",
        ));
        blocks.push(block(0xA3, 2, n * 40, 0x80, b"s"));
    }
    // Sound that can't be played doesn't matter.
    let file = mkv(&[video(H264, &[]), sound(2, "A_DTS", &[])], &blocks);
    assert!(prefix(&file).is_err());
    let index = thumbnail_prefix(Cursor::new(&file), file.len() as u64).unwrap();
    // 0 to 2,000 ms every 40 ms.
    assert_eq!(numbers(&boxes(&index, b"stsz")[0])[2], 51);
    assert_eq!(boxes(&index, b"trak").len(), 1);
    assert_eq!(numbers(&boxes(&index, b"stss")[0])[2..], [1, 26, 51]);
    // The media data still covers the whole file, which is served after the index.
    assert_eq!(
        index[index.len() - 8..],
        (file.len() as u64 + 16).to_be_bytes()
    );
}

#[test]
fn a_thumbnail_index_ends_between_blocks_so_its_last_frame_is_marked_right() {
    let group = |time, refers: bool| {
        let mut body = block(0xA1, 1, time, 0, b"f");
        if refers {
            body.extend(element(0xFB, &[0xD8]));
        }
        element(0xA0, &body)
    };
    let blocks = [group(0, false), group(2000, true), group(4000, false)];
    let file = mkv(&[video(H264, &[])], &blocks);
    let index = thumbnail_prefix(Cursor::new(&file), file.len() as u64).unwrap();
    assert_eq!(numbers(&boxes(&index, b"stsz")[0])[2], 2);
    assert_eq!(numbers(&boxes(&index, b"stss")[0])[2..], [1]);
}

#[test]
fn a_thumbnail_index_gives_up_when_no_picture_comes_for_a_long_time() {
    let filler = vec![0u8; 1024 * 1024];
    let mut blocks: Vec<_> = (0..70).map(|_| block(0xA3, 2, 0, 0x80, &filler)).collect();
    blocks.push(block(0xA3, 1, 0, 0x80, b"late"));
    let file = mkv(&[video(H264, &[]), sound(2, "A_AAC", &[])], &blocks);
    assert!(prefix(&file).is_ok());
    let late = thumbnail_prefix(Cursor::new(&file), file.len() as u64);
    assert_eq!(late, Err(MkvError::Damaged));
}

#[test]
fn a_file_without_a_picture_to_show_gives_no_thumbnail_index() {
    let one = [block(0xA3, 1, 0, 0x80, b"f")];
    let vp9 = mkv(&[video("V_VP9", &[])], &one);
    for bad in [&vp9[..], b"", b"not an mkv file"] {
        assert!(thumbnail_prefix(Cursor::new(bad), bad.len() as u64).is_err());
    }
    // A clip shorter than two seconds is taken whole.
    let index = thumbnail_prefix(Cursor::new(SAMPLE), SAMPLE.len() as u64).unwrap();
    assert_eq!(numbers(&boxes(&index, b"stsz")[0])[2], 10);
}

/// A film of `seconds`, one cluster and one key frame per second, with a table of key frames at its end. `table` may
/// spoil the table; `listed` is where the file says it is, counted from the real place.
fn film(seconds: u32, listed: i64, table: impl Fn(Vec<(u64, u64)>) -> Vec<(u64, u64)>) -> Vec<u8> {
    let head = |cues_at: u64| {
        let entry = [
            element(0x53AB, &0x1C53_BB6Bu32.to_be_bytes()),
            number(0x53AC, cues_at),
        ];
        let length = element(0x4489, &(f64::from(seconds) * 1000.0).to_be_bytes());
        [
            element(0x114D_9B74, &element(0x4DBB, &entry.concat())),
            element(0x1549_A966, &[number(0x2AD7B1, 1_000_000), length].concat()),
            element(0x1654_AE6B, &video(H264, &[])),
        ]
        .concat()
    };
    let mut clusters = Vec::new();
    let mut points = Vec::new();
    for second in 0..seconds {
        let time = u64::from(second) * 1000;
        points.push((time, (head(0).len() + clusters.len()) as u64));
        let body = [
            number(0xE7, time),
            block(0xA3, 1, 0, 0x80, format!("key {second}").as_bytes()),
            block(0xA3, 1, 500, 0, b"between"),
        ];
        clusters.extend(element(0x1F43_B675, &body.concat()));
    }
    let cues: Vec<u8> = table(points)
        .into_iter()
        .flat_map(|(time, place)| {
            let place = [number(0xF7, 1), number(0xF1, place)].concat();
            element(0xBB, &[number(0xB3, time), element(0xB7, &place)].concat())
        })
        .collect();
    let cues_at = ((head(0).len() + clusters.len()) as i64 + listed) as u64;
    let segment = [head(cues_at), clusters, element(0x1C53_BB6B, &cues)].concat();
    [element(0x1A45_DFA3, &[]), element(0x1853_8067, &segment)].concat()
}

/// The frames of a thumbnail's index, and how long each is shown in milliseconds.
fn thumbnail_frames(file: &[u8]) -> (Vec<String>, Vec<u32>) {
    let index = thumbnail_prefix(Cursor::new(file), file.len() as u64).unwrap();
    let served = [&index[..], file].concat();
    let sizes = numbers(&boxes(&index, b"stsz")[0])[3..].to_vec();
    let frames = boxes(&index, b"co64")[0][8..]
        .as_chunks::<8>()
        .0
        .iter()
        .zip(&sizes)
        .map(|(at, size)| {
            let at = u64::from_be_bytes(*at) as usize;
            String::from_utf8(served[at..at + *size as usize].to_vec()).unwrap()
        })
        .collect();
    let shown = numbers(&boxes(&index, b"stts")[0])[2..]
        .as_chunks::<2>()
        .0
        .iter()
        .flat_map(|[count, length]| vec![length / 90; *count as usize])
        .collect();
    (frames, shown)
}

const FIRST_TWO_SECONDS: [&str; 5] = ["key 0", "between", "key 1", "between", "key 2"];

#[test]
fn a_thumbnail_index_has_a_key_frame_from_each_later_place() {
    let file = film(100, 0, |points| points);
    let (frames, shown) = thumbnail_frames(&file);
    assert_eq!(frames[..5], FIRST_TWO_SECONDS);
    assert_eq!(frames[5..], ["key 10", "key 25", "key 50"]);
    // Each stays until the next one, and the last to the end of the film.
    assert_eq!(shown, [500, 500, 500, 500, 8_000, 15_000, 25_000, 50_000]);
    let index = thumbnail_prefix(Cursor::new(&file), file.len() as u64).unwrap();
    assert_eq!(numbers(&boxes(&index, b"stss")[0])[2..], [1, 3, 5, 6, 7, 8]);
    // The player's index has every frame, and none of this.
    let whole = prefix(&file).unwrap();
    assert_eq!(numbers(&boxes(&whole, b"stsz")[0])[2], 200);
}

#[test]
fn a_later_key_frame_is_the_last_one_before_its_place() {
    let sparse = |points: Vec<(u64, u64)>| points.into_iter().step_by(20).collect();
    let (frames, shown) = thumbnail_frames(&film(100, 0, sparse));
    // Key frames at 0, 20, 40, 60 and 80 s: none for 10%, then 20 s and 40 s.
    assert_eq!(frames[5..], ["key 20", "key 40"]);
    assert_eq!(shown.iter().sum::<u32>(), 100_000);
}

#[test]
fn a_thumbnail_index_does_without_a_table_that_cant_be_used() {
    let spoiled = [
        film(100, 0, |_| Vec::new()),
        film(100, 1, |points| points),
        film(100, 1 << 40, |points| points),
        // Places that are outside the file, inside a frame, or another frame's.
        film(100, 0, |points| {
            points
                .into_iter()
                .map(|(time, _)| (time, u64::MAX))
                .collect()
        }),
        film(100, 0, |points| {
            points
                .into_iter()
                .map(|(time, at)| (time, at + 3))
                .collect()
        }),
        film(100, 0, |points| {
            points
                .iter()
                .map(|(time, _)| (*time, points[3].1))
                .collect()
        }),
        film(100, 0, |points| {
            points
                .into_iter()
                .map(|(time, at)| (time + 500, at))
                .collect()
        }),
        film(100, 0, |points| {
            points.into_iter().map(|(_, at)| (u64::MAX, at)).collect()
        }),
    ];
    for file in &spoiled {
        let (frames, shown) = thumbnail_frames(file);
        assert_eq!(frames, FIRST_TWO_SECONDS);
        assert!(shown.iter().sum::<u32>() < 3_000);
    }
}

#[test]
fn a_film_length_that_makes_no_sense_is_harmless() {
    let file = film(100, 0, |points| points);
    let stated = 100_000f64.to_be_bytes();
    let at = file.windows(8).position(|bytes| bytes == stated).unwrap();
    for length in [f64::NAN, f64::INFINITY, f64::MAX, -1.0, 0.0, 1.0] {
        let mut file = file.clone();
        file[at..at + 8].copy_from_slice(&length.to_be_bytes());
        assert_eq!(thumbnail_frames(&file).0[..5], FIRST_TWO_SECONDS);
    }
}

#[test]
fn a_damaged_film_gives_a_thumbnail_index_or_none_without_a_panic() {
    let file = film(20, 0, |points| points);
    for at in 0..file.len() {
        let cut = &file[..at];
        let _ = thumbnail_prefix(Cursor::new(cut), at as u64);
        for value in [0, 0x01, 0x80, 0xFF] {
            let mut file = file.clone();
            file[at] = value;
            let _ = thumbnail_prefix(Cursor::new(&file), file.len() as u64);
        }
    }
}

#[test]
fn a_newer_request_stops_the_read() {
    let blocks: Vec<_> = (0..2000).map(|_| block(0xA3, 1, 0, 0x80, b"f")).collect();
    let file = mkv(&[video(H264, &[])], &blocks);
    let stopped = mp4_prefix(Cursor::new(&file), file.len() as u64, &|| true);
    assert_eq!(stopped, Err(MkvError::Cancelled));
}

/// Writes `<name>.mp4` (index and file joined), and `<name>.<n>.mp4` for each sound track, beside each MKV in the
/// folder `TAM_MKV_SAMPLES`, for a look with other players:
/// `TAM_MKV_SAMPLES=/folder cargo test --lib -- --ignored mkv_samples --nocapture`.
#[test]
#[ignore]
fn mkv_samples() {
    let folder = std::env::var("TAM_MKV_SAMPLES").unwrap();
    for path in std::fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap().path())
    {
        if path.extension().is_none_or(|extension| extension != "mkv") {
            continue;
        }
        let file = std::fs::File::open(&path).unwrap();
        let length = file.metadata().unwrap().len();
        let started = std::time::Instant::now();
        match mp4_prefix(file, length, &|| false) {
            Ok(Index {
                bytes: index,
                sounds,
            }) => {
                println!("{path:?}: {} bytes, {:?}", index.len(), started.elapsed());
                if length < 100_000_000 {
                    let whole = [index, std::fs::read(&path).unwrap()].concat();
                    // As served with one sound track chosen.
                    for nth in 0..sounds.tracks.len() {
                        let Some(changes) = sounds.changes(nth) else {
                            continue;
                        };
                        let mut one = whole.clone();
                        for (at, bytes) in changes {
                            one[at as usize..][..bytes.len()].copy_from_slice(&bytes);
                        }
                        std::fs::write(path.with_extension(format!("{nth}.mp4")), one).unwrap();
                    }
                    std::fs::write(path.with_extension("mp4"), whole).unwrap();
                }
            }
            Err(error) => println!("{path:?}: {}", error.message()),
        }
    }
}
