use super::*;
use crate::mkv_index::{
    mp4_prefix,
    tests::{block, element, number, sound, video},
};
use std::io::Cursor;

const MP4: &[u8] = include_bytes!("../tests/fixtures/sounds.mp4");
const MKV: &[u8] = include_bytes!("../tests/fixtures/sounds.mkv");

fn listed(file: &[u8], extension: &str) -> Sounds {
    list(Cursor::new(file), file.len() as u64, extension)
}

fn changed(file: &[u8], sounds: &Sounds, chosen: usize) -> Vec<u8> {
    let mut file = file.to_vec();
    for (at, bytes) in sounds.changes(chosen).unwrap() {
        file[at as usize..][..bytes.len()].copy_from_slice(&bytes);
    }
    file
}

/// Format and "on" mark of each sound track a player finds.
fn found(file: &[u8], extension: &str) -> Vec<(String, bool)> {
    let tracks = match extension {
        "mp4" => mp4(Cursor::new(file), file.len() as u64),
        _ => mkv(Cursor::new(file), file.len() as u64).unwrap(),
    };
    let tracks = tracks.into_iter().map(|(track, _)| track);
    tracks.map(|t| (t.format, t.preferred)).collect()
}

fn film(tracks: &[Vec<u8>], blocks: &[Vec<u8>]) -> Vec<u8> {
    let cluster = [number(0xE7, 0), blocks.concat()].concat();
    let segment = [
        element(0x1654_AE6B, &tracks.concat()),
        element(0x1F43_B675, &cluster),
    ];
    let segment = element(0x1853_8067, &segment.concat());
    [element(0x1A45_DFA3, &[]), segment].concat()
}

const H264: &str = "V_MPEG4/ISO/AVC";

#[test]
fn real_files_give_the_list_in_the_fixture() {
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/sound-tracks.json")).unwrap();
    let mkv = listed(MKV, "MKV");
    assert_eq!(serde_json::to_value(&mkv.tracks).unwrap(), expected);
    let mp4 = listed(MP4, "mp4");
    assert_eq!(serde_json::to_value(&mp4.tracks).unwrap(), expected);
    // The index macOS gets has the same tracks.
    let index = mp4_prefix(Cursor::new(MKV), MKV.len() as u64, &|| false).unwrap();
    assert_eq!(index.sounds.tracks, mkv.tracks);
}

#[test]
fn choosing_a_track_leaves_only_that_one_and_turns_it_on() {
    let formats = ["AAC", "MP3", "AC-3"].map(String::from);
    for (nth, format) in formats.iter().enumerate() {
        let mp4 = changed(MP4, &listed(MP4, "mp4"), nth);
        assert_eq!(found(&mp4, "mp4"), [(format.clone(), true)]);
        assert_eq!(mp4.len(), MP4.len());

        let sounds = listed(MKV, "mkv");
        let mkv = changed(MKV, &sounds, nth);
        let left: Vec<String> = found(&mkv, "mkv").into_iter().map(|(f, _)| f).collect();
        assert_eq!(left, std::slice::from_ref(format));
        // One byte for each hidden track, nothing else.
        let differ = mkv.iter().zip(MKV).filter(|(new, old)| new != old).count();
        assert_eq!(differ, 2);

        let index = mp4_prefix(Cursor::new(MKV), MKV.len() as u64, &|| false).unwrap();
        let before = &index.bytes[..index.bytes.len() - 16];
        let on: Vec<bool> = found(before, "mp4").into_iter().map(|(_, on)| on).collect();
        assert_eq!(
            on,
            [false, true, false],
            "only the file's own default is on"
        );
        let after = changed(before, &index.sounds, nth);
        assert_eq!(found(&after, "mp4"), [(format.clone(), true)]);
    }
    assert_eq!(listed(MP4, "mp4").changes(3), None);
}

#[test]
fn a_video_with_one_sound_or_none_has_no_list() {
    let blocks = [block(0xA3, 1, 0, 0x80, b"p")];
    for tracks in [
        vec![video(H264, &[])],
        vec![video(H264, &[]), sound(2, "A_AAC", &[])],
    ] {
        assert_eq!(listed(&film(&tracks, &blocks), "mkv"), Sounds::default());
    }
    for (file, extension) in [(MP4, "avi"), (MP4, "mkv"), (MKV, "mp4"), (&b""[..], "mov")] {
        assert_eq!(listed(file, extension), Sounds::default());
    }
}

#[test]
fn an_index_lists_tracks_it_leaves_out_as_not_playable() {
    let file = film(
        &[
            video(H264, &[]),
            sound(2, "A_DTS", &[]),
            sound(3, "A_AAC", &[]),
            sound(4, "A_AC3", &[]),
            sound(5, "A_AAC", &[]),
        ],
        &[
            block(0xA3, 1, 0, 0x80, b"p"),
            block(0xA3, 2, 0, 0x80, b"dts"),
            block(0xA3, 3, 0, 0x80, b"one"),
            // Not AC-3 at all, and no block of track 5 before it.
            block(0xA3, 4, 0, 0x80, b"damaged!"),
            block(0xA3, 5, 0, 0x80, b"two"),
        ],
    );
    let index = mp4_prefix(Cursor::new(&file), file.len() as u64, &|| false).unwrap();
    let playable: Vec<_> = index
        .sounds
        .tracks
        .iter()
        .map(|track| (track.format.as_str(), !track.mime_type.is_empty()))
        .collect();
    assert_eq!(
        playable,
        [
            ("DTS", false),
            ("AAC", true),
            ("AC-3", false),
            ("AAC", true)
        ]
    );
    assert_eq!(index.sounds.changes(0), None);
    assert_eq!(index.sounds.changes(2), None);
    for (nth, other) in [(1, 3), (3, 1)] {
        let changes = index.sounds.changes(nth).unwrap();
        // The other one in the index is hidden, this one turned on.
        assert_eq!(changes.len(), 2);
        let hidden = index.sounds.switches[other].as_ref().unwrap().hide.0;
        assert_eq!(changes[0], (hidden, b"free".to_vec()));
    }
}

#[test]
fn mov_files_name_languages_by_number() {
    let language = |stored: u16| {
        let mut file = MP4.to_vec();
        // The first sound track's media header comes after the picture's.
        let mut headers = file
            .windows(4)
            .enumerate()
            .filter(|(_, name)| name == b"mdhd");
        let at = headers.nth(1).unwrap().0 + 4 + 20;
        drop(headers);
        file[at..at + 2].copy_from_slice(&stored.to_be_bytes());
        listed(&file, "mov").tracks[0].language.clone()
    };
    for (stored, expected) in [(0, "eng"), (80, "vie"), (32, "rus"), (31, ""), (0x7FFF, "")] {
        assert_eq!(language(stored), expected);
    }
    // "fra" and "und", packed.
    assert_eq!(language(0x1A41), "fra");
    assert_eq!(language(0x55C4), "");
}

#[test]
fn unusual_descriptions_are_read_or_called_unknown() {
    let entry = |object: u8| {
        let head = [&[0u8; 28][..], b"\0\0\0\x20esds\0\0\0\0"].concat();
        [
            &head[..],
            &[3, 0x80, 0x80, 0x80, 20, 0, 1, 0, 4, 12, object],
        ]
        .concat()
    };
    assert_eq!(object_type(&entry(0x40)), Some(0x40));
    assert_eq!(object_type(&entry(0xA9)), Some(0xA9));
    let whole = entry(0x40);
    for cut in 0..whole.len() {
        assert_eq!(object_type(&whole[..cut]), None);
    }
}

#[test]
fn damaged_files_never_panic_or_point_outside_the_file() {
    let index = mp4_prefix(Cursor::new(MKV), MKV.len() as u64, &|| false).unwrap();
    for (file, extension) in [(MP4, "mp4"), (MKV, "mkv"), (&index.bytes[..], "mp4")] {
        let check = |bytes: &[u8]| {
            let sounds = listed(bytes, extension);
            for nth in 0..sounds.tracks.len() {
                for (at, new) in sounds.changes(nth).unwrap_or_default() {
                    assert!(at + new.len() as u64 <= bytes.len() as u64);
                }
            }
        };
        let heads = if extension == "mkv" {
            0..1500
        } else {
            0..file.len()
        };
        for at in heads.step_by(3).filter(|at| *at < file.len()) {
            check(&file[..at]);
            for byte in [0, 1, 0x7F, 0xFF] {
                let mut bytes = file.to_vec();
                bytes[at] = byte;
                check(&bytes);
            }
        }
    }
}
