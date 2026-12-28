//! Reads the subtitle files beside a video: `.srt`, `.vtt`, `.ass` and `.ssa` with the video's own name (`film.srt`,
//! `film.en.srt`).
//!
//! The webview gets timed cues and adds them to the player itself, so no subtitle address is needed and the content
//! security policy stays as it is. Cue text is WebVTT cue markup, which the player reads with its own small parser:
//! it is never treated as HTML.

use serde::Serialize;
use std::collections::HashSet;

/// The file types, with the plain ones first: that is their order in the player's list.
const FORMATS: [&str; 4] = ["srt", "vtt", "ass", "ssa"];
/// Most subtitle files offered for one video.
pub const MAX_TRACKS: usize = 20;
pub const MAX_CUES: usize = 20_000;

#[derive(Debug, Serialize, PartialEq, Clone)]
pub struct Cue {
    /// Seconds from the start of the video.
    pub start: f64,
    pub end: f64,
    pub text: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Track {
    /// What the file name says between the video's name and the extension: `en` for `film.en.srt`, empty for `film.srt`.
    pub label: String,
    /// The extension in lower case, one of `FORMATS`.
    pub format: &'static str,
    pub cues: Vec<Cue>,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct Subtitles {
    pub tracks: Vec<Track>,
    /// Names of matching files that could not be read.
    pub failed: Vec<String>,
    /// What the video file itself holds. Its tracks are read one at a time (`mkv_subtitles::load`).
    pub inside: crate::mkv_subtitles::Listed,
}

/// Place of a file type in `FORMATS`.
pub fn format_place(extension: &str) -> Option<usize> {
    FORMATS
        .iter()
        .position(|known| known.eq_ignore_ascii_case(extension))
}

pub fn is_subtitle_extension(extension: &str) -> bool {
    format_place(extension).is_some()
}

fn is_ass(extension: &str) -> bool {
    ["ass", "ssa"]
        .iter()
        .any(|known| known.eq_ignore_ascii_case(extension))
}

/// Largest subtitle file read. A long film's subtitles are well under 1 MiB, but `.ass` files can hold fonts.
pub fn max_file_bytes(extension: &str) -> u64 {
    if is_ass(extension) {
        16 * 1024 * 1024
    } else {
        4 * 1024 * 1024
    }
}

/// One subtitle file as the player's list shows it. `None` when it holds no line, so it isn't a subtitle file.
pub fn track(label: String, bytes: &[u8], extension: &str) -> Option<Track> {
    Some(Track {
        label,
        format: FORMATS[format_place(extension)?],
        cues: parse(bytes, extension)?,
    })
}

/// The label of `file` as subtitles for `video`, or `None` when its name doesn't belong to that video. Both are file
/// names. At most two short parts may stand between the names (`film.en.forced.srt`).
pub fn label_for(video: &str, file: &str) -> Option<String> {
    let (video, _) = video.rsplit_once('.')?;
    let (file, extension) = file.rsplit_once('.')?;
    if !is_subtitle_extension(extension) {
        return None;
    }
    let mut rest = file.chars();
    // Compared letter by letter, because lowercase forms can differ in length.
    for expected in video.chars() {
        if !rest.next()?.to_lowercase().eq(expected.to_lowercase()) {
            return None;
        }
    }
    let rest = rest.as_str();
    if rest.is_empty() {
        return Some(String::new());
    }
    let label = rest.strip_prefix('.')?;
    let parts: Vec<&str> = label.split('.').collect();
    let short = |part: &&str| !part.is_empty() && part.chars().count() <= 20;
    (parts.len() <= 2 && parts.iter().all(short)).then(|| label.to_string())
}

/// The name of the subtitle file `file` once its video `video` is called `new_stem`, which comes without an extension:
/// what follows the video's name stays as it is. `None` when the file doesn't belong to that video.
pub fn renamed_with_video(video: &str, file: &str, new_stem: &str) -> Option<String> {
    let label = label_for(video, file)?;
    let (_, extension) = file.rsplit_once('.')?;
    Some(if label.is_empty() {
        format!("{new_stem}.{extension}")
    } else {
        format!("{new_stem}.{label}.{extension}")
    })
}

/// UTF-8 or UTF-16 text; anything else is read as Windows-1252.
pub(crate) fn decode(bytes: &[u8]) -> String {
    let utf16 = |bytes: &[u8], unit: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| unit(*pair))
            .collect();
        String::from_utf16_lossy(&units)
    };
    match bytes {
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        [0xFF, 0xFE, rest @ ..] => utf16(rest, u16::from_le_bytes),
        [0xFE, 0xFF, rest @ ..] => utf16(rest, u16::from_be_bytes),
        _ => match std::str::from_utf8(bytes) {
            Ok(text) => text.to_string(),
            Err(_) => crate::legacy_office::western(bytes),
        },
    }
}

/// `01:02:03,456`, `01:02:03.456` or `02:03.456` in seconds.
fn seconds(time: &str) -> Option<f64> {
    let (clock, fraction) = time.split_once([',', '.']).unwrap_or((time, "0"));
    let digits = |part: &str, most: usize| -> Option<u32> {
        let plain = part.len() <= most && part.bytes().all(|byte| byte.is_ascii_digit());
        plain.then(|| part.parse().ok()).flatten()
    };
    let mut total = 0.0;
    let parts: Vec<&str> = clock.split(':').collect();
    if !(2..=3).contains(&parts.len()) {
        return None;
    }
    for part in parts {
        total = total * 60.0 + f64::from(digits(part, 4)?);
    }
    let scale = 10f64.powi(fraction.len().min(9) as i32);
    Some(total + f64::from(digits(fraction, 9)?) / scale)
}

/// One SubRip cue as WebVTT cue markup: bold, italic and underline stay, fonts and `{\an8}` positions go, and every
/// other character is shown as written.
pub(crate) fn srt_markup(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(next) = rest.chars().next() {
        if next == '<' {
            if let Some((inner, after)) = rest[1..].split_once('>') {
                let tag = inner.to_ascii_lowercase();
                let name = tag.trim_start_matches('/');
                if matches!(name, "b" | "i" | "u") {
                    out.push_str(&format!("<{tag}>"));
                    rest = after;
                    continue;
                }
                if name == "font" || name.starts_with("font ") {
                    rest = after;
                    continue;
                }
            }
        }
        if rest.starts_with("{\\") {
            if let Some((_, after)) = rest.split_once('}') {
                rest = after;
                continue;
            }
        }
        match next {
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '&' => out.push_str("&amp;"),
            other => out.push(other),
        }
        rest = &rest[next.len_utf8()..];
    }
    out
}

/// An ASS line as WebVTT cue markup: bold, italic and underline stay, every other effect goes, and so do drawings.
pub(crate) fn ass_markup(text: &str) -> String {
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

/// The lines of an `.ass` or `.ssa` file, in time order. Comments, styles, drawings and stored fonts are passed over.
fn parse_ass(text: &str) -> Option<Vec<Cue>> {
    // Which of the fields hold the start, the end and the text, and how many there are. The file may say otherwise.
    let mut fields = (1, 2, 9, 10);
    let mut events = false;
    let mut cues = Vec::new();
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            events = line.eq_ignore_ascii_case("[events]");
            continue;
        }
        let Some((kind, rest)) = line.split_once(':').filter(|_| events) else {
            continue;
        };
        if kind.eq_ignore_ascii_case("format") {
            let names: Vec<&str> = rest.split(',').map(str::trim).collect();
            let place = |wanted: &str| {
                names
                    .iter()
                    .position(|name| name.eq_ignore_ascii_case(wanted))
            };
            if let (Some(start), Some(end), Some(text)) =
                (place("start"), place("end"), place("text"))
            {
                fields = (start, end, text, names.len());
            }
        } else if kind.eq_ignore_ascii_case("dialogue") {
            // The text comes last and may hold commas itself.
            let values: Vec<&str> = rest.splitn(fields.3, ',').collect();
            let time = |at: usize| seconds(values.get(at)?.trim());
            let (Some(start), Some(end), Some(text)) =
                (time(fields.0), time(fields.1), values.get(fields.2))
            else {
                continue;
            };
            let text = ass_markup(text);
            if end > start && !text.trim().is_empty() {
                cues.push(Cue { start, end, text });
            }
        }
    }
    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    // Authors often store a line twice, once for its shadow.
    let mut seen = HashSet::new();
    cues.retain(|cue| seen.insert((cue.start.to_bits(), cue.end.to_bits(), cue.text.clone())));
    cues.truncate(MAX_CUES);
    (!cues.is_empty()).then_some(cues)
}

/// The cues of a subtitle file, in time order. `None` when it holds none, so it isn't a subtitle file.
fn parse(bytes: &[u8], extension: &str) -> Option<Vec<Cue>> {
    if is_ass(extension) {
        return parse_ass(&decode(bytes).replace('\r', "\n"));
    }
    let web = extension.eq_ignore_ascii_case("vtt");
    let text = decode(bytes).replace("\r\n", "\n").replace('\r', "\n");
    let mut lines = text.lines();
    let mut cues = Vec::new();
    // Counters, the WEBVTT header, and NOTE, STYLE and REGION blocks have no arrow, so they are passed over.
    while let Some(line) = lines.next() {
        let Some((start, after)) = line.split_once("-->") else {
            continue;
        };
        let end = after.split_whitespace().next().unwrap_or("");
        let body: Vec<&str> = lines
            .by_ref()
            .take_while(|line| !line.trim().is_empty())
            .collect();
        let (Some(start), Some(end)) = (seconds(start.trim()), seconds(end)) else {
            continue;
        };
        if end <= start || body.is_empty() {
            continue;
        }
        let body = body.join("\n");
        cues.push(Cue {
            start,
            end,
            text: if web { body } else { srt_markup(&body) },
        });
        if cues.len() == MAX_CUES {
            break;
        }
    }
    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    (!cues.is_empty()).then_some(cues)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_belong_to_the_video_they_start_with() {
        let label = |file: &str| label_for("Film.mp4", file);
        assert_eq!(label("film.srt").as_deref(), Some(""));
        assert_eq!(label("Film.en.SRT").as_deref(), Some("en"));
        assert_eq!(label("Film.en.forced.vtt").as_deref(), Some("en.forced"));
        for other in [
            "Film 2.srt",
            "Filmen.srt",
            "Fil.srt",
            "Film..srt",
            "Film.a.b.c.srt",
            "Film.txt",
            "Film.this is a much longer name.srt",
            "srt",
        ] {
            assert_eq!(label(other), None, "{other}");
        }
        assert_eq!(
            label_for("Phim Tết.mkv", "phim tết.vi.srt").as_deref(),
            Some("vi")
        );
    }

    /// The page decides with the same rule which files it offers to take along.
    #[test]
    fn names_match_the_fixture() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../fixtures/subtitle-names.json")).unwrap();
        let text = |value: &serde_json::Value| value.as_str().unwrap().to_string();
        let (video, new_name) = (text(&fixture["video"]), text(&fixture["newName"]));
        for case in fixture["belongs"].as_array().unwrap() {
            let file = text(&case["file"]);
            assert_eq!(label_for(&video, &file), Some(text(&case["label"])));
            let renamed = renamed_with_video(&video, &file, &new_name);
            assert_eq!(renamed, Some(text(&case["renamed"])));
        }
        for file in fixture["others"].as_array().unwrap() {
            assert_eq!(label_for(&video, &text(file)), None, "{file}");
            assert_eq!(renamed_with_video(&video, &text(file), &new_name), None);
        }
    }

    #[test]
    fn srt_keeps_simple_styles_and_shows_everything_else_as_text() {
        let file = b"1\r\n00:00:01,500 --> 00:00:03,000\r\n{\\an8}<i>Hello</i> <font color=\"red\">there</font>\r\nA < B & <script>x</script>\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\nLater\r\n";
        let cues = parse(file, "srt").unwrap();
        assert_eq!(cues.len(), 2);
        assert_eq!((cues[0].start, cues[0].end), (1.5, 3.0));
        assert_eq!(
            cues[0].text,
            "<i>Hello</i> there\nA &lt; B &amp; &lt;script&gt;x&lt;/script&gt;"
        );
        assert_eq!((cues[1].start, cues[1].text.as_str()), (3600.0, "Later"));
    }

    #[test]
    fn vtt_header_notes_styles_and_cue_settings_are_passed_over() {
        let file = "\u{feff}WEBVTT\n\nNOTE a remark\n\nSTYLE\n::cue { color: red }\n\nintro\n00:02.250 --> 00:04.000 line:0 align:start\n<v Ann>Xin chào\n\n00:00.000 --> 00:01.000\nFirst\n";
        let cues = parse(file.as_bytes(), "VTT").unwrap();
        assert_eq!(cues[0].text, "First");
        assert_eq!((cues[1].start, cues[1].end), (2.25, 4.0));
        assert_eq!(cues[1].text, "<v Ann>Xin chào");
    }

    #[test]
    fn older_encodings_are_read() {
        let text = "1\n00:00:01,000 --> 00:00:02,000\ncafé\n";
        let little: Vec<u8> = [0xFF, 0xFE]
            .into_iter()
            .chain(text.encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        let big: Vec<u8> = [0xFE, 0xFF]
            .into_iter()
            .chain(text.encode_utf16().flat_map(u16::to_be_bytes))
            .collect();
        let western: Vec<u8> = text.chars().map(|c| c as u32 as u8).collect();
        for bytes in [little, big, western, text.as_bytes().to_vec()] {
            assert_eq!(parse(&bytes, "srt").unwrap()[0].text, "café");
        }
    }

    #[test]
    fn broken_times_and_files_without_cues_are_refused() {
        for bad in [
            "",
            "plain words",
            "-->",
            "x --> y\ntext",
            "00:00:02,000 --> 00:00:01,000\nbackwards",
            "00:00:01,000 --> 00:00:02,000\n\n",
            "1:2:3:4 --> 5:6:7:8\ntext",
            "-1:00 --> 00:05\ntext",
        ] {
            assert_eq!(parse(bad.as_bytes(), "srt"), None, "{bad:?}");
        }
        let many = "00:01.0 --> 00:02.0\na\n\n".repeat(MAX_CUES + 5);
        assert_eq!(parse(many.as_bytes(), "vtt").unwrap().len(), MAX_CUES);
    }

    /// Made with FFmpeg from an `.srt` file.
    const ASS: &str = "[Script Info]\r
; Script generated by FFmpeg/Lavc63.1.102\r
ScriptType: v4.00+\r
PlayResX: 384\r
\r
[V4+ Styles]\r
Format: Name, Fontname, Fontsize, PrimaryColour, Bold, Italic, Encoding\r
Style: Default,Arial,16,&Hffffff,0,0,1\r
\r
[Events]\r
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r
Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Two\\Nlines\r
Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,Xin chào {\\i1}there{\\i0}, you\r
";

    fn ass(events: &str) -> Vec<(f64, f64, String)> {
        let file = format!("[Events]\n{events}");
        parse(file.as_bytes(), "ass")
            .unwrap_or_default()
            .into_iter()
            .map(|cue| (cue.start, cue.end, cue.text))
            .collect()
    }

    #[test]
    fn ass_files_give_their_lines_in_time_order() {
        let expected = [
            (1.0, 2.5, "Xin chào <i>there</i>, you"),
            (3.0, 4.0, "Two\nlines"),
        ]
        .map(|(start, end, text)| Cue {
            start,
            end,
            text: text.into(),
        });
        let wide: Vec<u8> = [0xFF, 0xFE]
            .into_iter()
            .chain(ASS.encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        for bytes in [ASS.as_bytes(), &wide, ASS.replace('\n', "").as_bytes()] {
            for extension in ["ass", "SSA"] {
                assert_eq!(parse(bytes, extension).unwrap(), expected);
            }
        }
        let found = track("en".into(), ASS.as_bytes(), "SSA").unwrap();
        assert_eq!((found.label.as_str(), found.format), ("en", "ssa"));
    }

    #[test]
    fn ass_fields_are_where_the_file_says() {
        let file = "Format: End, Text\nFormat: End, Marked, Start, Text\nDialogue: 0:00:02.00,Marked=0,0:00:01.00,a, b,c";
        assert_eq!(ass(file), [(1.0, 2.0, "a, b,c".to_string())]);
        let usual = "Dialogue: 0,1:00:00.00,1:00:01.00,,,,,,,no format line";
        assert_eq!(ass(usual), [(3600.0, 3601.0, "no format line".to_string())]);
    }

    #[test]
    fn ass_lines_that_are_no_text_are_passed_over_and_doubled_ones_shown_once() {
        let line = |time: &str, text: &str| format!("Dialogue: 0,{time},S,,0,0,0,,{text}\n");
        let (one, two) = ("0:00:01.00,0:00:02.00", "0:00:01.00,0:00:03.00");
        let events = [
            line(one, "a"),
            line(one, "b"),
            line(one, "{\\bord3}a"),
            line(two, "a"),
            line(one, "{\\p1}m 0 0 l 9 9{\\p0}"),
            line(one, ""),
            line("0:00:02.00,0:00:02.00", "no time"),
            line("later,0:00:02.00", "damaged"),
            line(one, "c").replace("Dialogue", "Comment"),
            "Dialogue: 0,0:00:01.00\n".into(),
            "Dialogue\n[Fonts]\n".into(),
            line(one, "in the fonts"),
        ]
        .concat();
        let texts: Vec<String> = ass(&events).into_iter().map(|cue| cue.2).collect();
        assert_eq!(texts, ["a", "b", "a"]);
        for bad in ["", "[Events]", "Dialogue: 0,0:00:01.00,0:00:02.00,,,,,,,x"] {
            assert_eq!(parse(bad.as_bytes(), "ass"), None, "{bad:?}");
        }
        for cut in 0..ASS.len() {
            let _ = parse(&ASS.as_bytes()[..cut], "ass");
        }
    }

    #[test]
    fn a_long_ass_file_keeps_its_earliest_lines() {
        let events: String = (0..MAX_CUES + 5)
            .rev()
            .map(|at| {
                let time = format!("{}:{:02}:{:02}", at / 3600, at / 60 % 60, at % 60);
                format!("Dialogue: 0,{time}.00,{time}.50,,,,,,,{at}\n")
            })
            .collect();
        let cues = ass(&events);
        assert_eq!(cues.len(), MAX_CUES);
        assert_eq!(
            (cues[0].2.as_str(), cues[MAX_CUES - 1].0),
            ("0", MAX_CUES as f64 - 1.0)
        );
    }
}
