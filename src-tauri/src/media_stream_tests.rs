use super::*;

const MIB: u64 = 1024 * 1024;

fn entry(length: u64) -> MediaEntry {
    MediaEntry {
        library_id: "library".into(),
        root: PathBuf::from("/library"),
        path: PathBuf::from("/library/clip.mp4"),
        length,
        modified: Some("2026-12-14T00:00:00.000Z".into()),
        mime: "video/mp4",
        prefix: Default::default(),
        sounds: Default::default(),
        hidden: Default::default(),
        whole: false,
    }
}

fn range(header: Option<&str>, length: u64) -> ByteRange {
    parse_range(header, length)
}

fn span(start: u64, end: u64) -> ByteRange {
    ByteRange::Satisfiable { start, end }
}

#[test]
fn video_types_split_into_the_ones_that_play_and_the_ones_that_only_get_a_message() {
    for extension in [
        "mp4", "M4V", "Mov", "webm", "mkv", "AVI", "wmv", "flv", "mpg", "mpeg", "3gp",
    ] {
        assert!(is_video_extension(extension), "{extension}");
    }
    for extension in ["mp3", "gif", "txt", "mp4a", "", "ogv"] {
        assert!(!is_video_extension(extension), "{extension}");
    }
    assert_eq!(playable_mime("mp4"), Some("video/mp4"));
    assert_eq!(playable_mime("M4V"), Some("video/mp4"));
    assert_eq!(playable_mime("MOV"), Some("video/quicktime"));
    assert_eq!(playable_mime("webm"), Some("video/webm"));
    for extension in ["avi", "wmv", "flv", "mpg", "mpeg", "3gp", "mp3"] {
        assert_eq!(playable_mime(extension), None, "{extension}");
    }
}

#[test]
fn a_missing_or_unreadable_range_means_from_the_start_in_one_chunk() {
    assert_eq!(range(None, 100), span(0, 99));
    assert_eq!(range(None, 10 * MIB), span(0, CHUNK_BYTES - 1));
    for header in [
        "",
        "bytes",
        "bytes=",
        "bytes=abc-",
        "bytes=1-x",
        "items=0-1",
        "bytes=5",
        "garbage",
    ] {
        assert_eq!(range(Some(header), 100), span(0, 99), "{header:?}");
    }
}

#[test]
fn byte_ranges_are_clamped_to_the_file_and_to_one_chunk() {
    assert_eq!(range(Some("bytes=0-1"), 100), span(0, 1));
    assert_eq!(range(Some("bytes=10-19"), 100), span(10, 19));
    assert_eq!(range(Some("bytes=10-"), 100), span(10, 99));
    assert_eq!(range(Some("bytes=10-5000"), 100), span(10, 99));
    assert_eq!(range(Some("bytes=99-99"), 100), span(99, 99));
    assert_eq!(range(Some(" bytes=3-4 "), 100), span(3, 4));
    assert_eq!(range(Some("bytes=0-"), 100 * MIB), span(0, CHUNK_BYTES - 1));
    assert_eq!(
        range(Some("bytes=50000000-"), 100 * MIB),
        span(50_000_000, 50_000_000 + CHUNK_BYTES - 1)
    );
    assert_eq!(
        range(Some("bytes=0-999999999999"), 100 * MIB),
        span(0, CHUNK_BYTES - 1)
    );
}

#[test]
fn suffix_ranges_count_from_the_end() {
    assert_eq!(range(Some("bytes=-10"), 100), span(90, 99));
    assert_eq!(range(Some("bytes=-1000"), 100), span(0, 99));
    assert_eq!(range(Some("bytes=-1"), 100), span(99, 99));
    assert_eq!(range(Some("bytes=-0"), 100), ByteRange::NotSatisfiable);
    assert_eq!(range(Some("bytes=-x"), 100), span(0, 99));
}

#[test]
fn a_range_past_the_end_or_backwards_cannot_be_satisfied_and_only_the_first_of_a_list_counts() {
    assert_eq!(range(Some("bytes=100-"), 100), ByteRange::NotSatisfiable);
    assert_eq!(range(Some("bytes=500-600"), 100), ByteRange::NotSatisfiable);
    assert_eq!(range(Some("bytes=20-10"), 100), ByteRange::NotSatisfiable);
    assert_eq!(range(Some("bytes=0-3, 10-20"), 100), span(0, 3));
    assert_eq!(range(None, 0), ByteRange::NotSatisfiable);
    assert_eq!(range(Some("bytes=0-"), 0), ByteRange::NotSatisfiable);
    // Offsets near the end of the number range don't overflow.
    assert_eq!(
        range(Some("bytes=18446744073709551615-"), 100),
        ByteRange::NotSatisfiable
    );
    assert_eq!(
        range(Some("bytes=0-18446744073709551615"), 100),
        span(0, 99)
    );
}

fn header<'a>(response: &'a MediaResponse, name: &str) -> Option<&'a str> {
    response
        .headers
        .iter()
        .find(|(known, _)| known.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

#[test]
fn a_satisfiable_request_gets_206_the_bytes_and_headers_a_player_needs() {
    let bytes: Vec<u8> = (0..=255).collect();
    let response = respond(
        &entry(256),
        &[],
        Some("bytes=10-19"),
        false,
        |start, end| Ok(bytes[start as usize..=end as usize].to_vec()),
    );
    assert_eq!(response.status, 206);
    assert_eq!(response.body, bytes[10..=19].to_vec());
    assert_eq!(header(&response, "Content-Type"), Some("video/mp4"));
    assert_eq!(header(&response, "Content-Length"), Some("10"));
    assert_eq!(header(&response, "Content-Range"), Some("bytes 10-19/256"));
    assert_eq!(header(&response, "Accept-Ranges"), Some("bytes"));
    assert_eq!(header(&response, "Cache-Control"), Some("no-store"));
    assert_eq!(header(&response, "X-Content-Type-Options"), Some("nosniff"));
}

#[test]
fn a_request_without_a_range_gets_the_first_part_as_206_never_the_whole_file() {
    let response = respond(&entry(10 * MIB), &[], None, false, |start, end| {
        Ok(vec![7; (end - start + 1) as usize])
    });
    assert_eq!(response.status, 206);
    assert_eq!(response.body.len() as u64, CHUNK_BYTES);
    assert_eq!(
        header(&response, "Content-Range"),
        Some(format!("bytes 0-{}/{}", CHUNK_BYTES - 1, 10 * MIB).as_str())
    );
}

#[test]
fn a_video_needed_whole_is_sent_whole_only_without_a_range() {
    let length = CHUNK_BYTES + 5;
    let film = MediaEntry {
        whole: true,
        ..entry(length)
    };
    let changes = [(CHUNK_BYTES + 1, vec![9, 9])];
    let ask = |range, head| {
        respond(&film, &changes, range, head, |start, end| {
            Ok(vec![1; (end - start + 1) as usize])
        })
    };
    let all = ask(None, false);
    assert_eq!((all.status, all.body.len() as u64), (200, length));
    // A chosen sound track counts in every part.
    assert_eq!(all.body[CHUNK_BYTES as usize..], [1, 9, 9, 1, 1]);
    assert_eq!(header(&all, "Content-Length"), Some(&*length.to_string()));
    assert_eq!(header(&all, "Content-Range"), None);
    let head = ask(None, true);
    assert_eq!((head.status, head.body.len()), (200, 0));
    let part = ask(Some("bytes=0-"), false);
    assert_eq!((part.status, part.body.len() as u64), (206, CHUNK_BYTES));
}

#[test]
fn an_unsatisfiable_range_gets_416_and_the_length_and_nothing_is_read() {
    let response = respond(&entry(100), &[], Some("bytes=500-"), false, |_, _| {
        panic!("must not read")
    });
    assert_eq!(response.status, 416);
    assert_eq!(header(&response, "Content-Range"), Some("bytes */100"));
    assert!(response.body.len() < 40);
}

#[test]
fn an_empty_file_answers_200_with_no_body_and_refuses_ranges() {
    let empty = respond(&entry(0), &[], None, false, |_, _| panic!("must not read"));
    assert_eq!((empty.status, empty.body.len()), (200, 0));
    assert_eq!(header(&empty, "Content-Type"), Some("video/mp4"));
    assert_eq!(
        respond(&entry(0), &[], Some("bytes=0-"), false, |_, _| panic!(
            "must not read"
        ))
        .status,
        416
    );
}

#[test]
fn head_sends_the_headers_without_reading_or_a_body() {
    let response = respond(&entry(256), &[], Some("bytes=0-9"), true, |_, _| {
        panic!("must not read")
    });
    assert_eq!(response.status, 206);
    assert!(response.body.is_empty());
    assert_eq!(header(&response, "Content-Length"), Some("10"));
    assert_eq!(header(&response, "Content-Range"), Some("bytes 0-9/256"));
}

#[test]
fn a_file_that_changed_under_the_read_is_gone_never_a_short_body() {
    let short = respond(&entry(100), &[], Some("bytes=0-9"), false, |_, _| {
        Ok(vec![1; 4])
    });
    assert_eq!(short.status, 410);
    let failed = respond(&entry(100), &[], Some("bytes=0-9"), false, |_, _| {
        Err(std::io::Error::other("disk error"))
    });
    assert_eq!(failed.status, 410);
}

#[test]
fn tokens_are_32_lowercase_hex_characters_that_never_repeat_and_name_nothing() {
    let registry = MediaRegistry::default();
    let mut seen = std::collections::HashSet::new();
    for number in 0..6 {
        let mut item = entry(10);
        item.path = PathBuf::from(format!("/library/clip{number}.mp4"));
        let token = registry.register(item);
        assert!(is_token(&token), "{token}");
        assert!(seen.insert(token.clone()));
        assert!(!token.contains("clip") && !token.contains("library"));
    }
    for bad in [
        "",
        "abc",
        &"a".repeat(31),
        &"a".repeat(33),
        &"A".repeat(32),
        &format!("{}/", "a".repeat(31)),
        &format!("{}g", "a".repeat(31)),
        "../etc/passwd",
    ] {
        assert!(!is_token(bad), "{bad:?}");
    }
}

#[test]
fn the_registry_forgets_the_oldest_video_and_replaces_a_file_registered_again() {
    let registry = MediaRegistry::default();
    let tokens: Vec<String> = (0..10)
        .map(|number| {
            let mut item = entry(10);
            item.path = PathBuf::from(format!("/library/clip{number}.mp4"));
            registry.register(item)
        })
        .collect();
    assert!(registry.lookup(&tokens[0]).is_none());
    assert!(registry.lookup(&tokens[1]).is_none());
    assert!(registry.lookup(&tokens[2]).is_some());
    assert!(registry.lookup(&tokens[9]).is_some());
    assert!(registry.lookup("not a token").is_none());
    // The same file again: the old token stops working, and one entry is held.
    let mut again = entry(10);
    again.path = PathBuf::from("/library/clip9.mp4");
    let fresh = registry.register(again);
    assert!(registry.lookup(&tokens[9]).is_none());
    assert!(registry.lookup(&fresh).is_some());
    // The same path in another library is another file.
    let mut other = entry(10);
    other.library_id = "other".into();
    other.path = PathBuf::from("/library/clip9.mp4");
    registry.register(other);
    assert!(registry.lookup(&fresh).is_some());
}

#[test]
fn thumbnail_tokens_live_in_their_own_list_and_never_push_out_the_playing_video() {
    let registry = MediaRegistry::default();
    let mut playing = entry(10);
    playing.path = PathBuf::from("/library/playing.mp4");
    let playing_token = registry.register(playing);
    let thumbnails: Vec<String> = (0..30)
        .map(|number| {
            let mut item = entry(10);
            item.path = PathBuf::from(format!("/library/thumb{number}.mp4"));
            registry.register_thumbnail(item)
        })
        .collect();
    // 30 thumbnails later the played video is still served, and the thumbnail list forgot its oldest six.
    assert!(registry.lookup(&playing_token).is_some());
    assert!(registry.lookup(&thumbnails[5]).is_none());
    assert!(registry.lookup(&thumbnails[6]).is_some());
    assert!(registry.lookup(&thumbnails[29]).is_some());
    // And the other way round: ten more played videos don't touch the thumbnails that remain.
    for number in 0..10 {
        let mut item = entry(10);
        item.path = PathBuf::from(format!("/library/other{number}.mp4"));
        registry.register(item);
    }
    assert!(registry.lookup(&thumbnails[29]).is_some());
    assert!(registry.lookup(&playing_token).is_none());
}

#[test]
fn sources_serialize_with_a_kind_tag_and_camel_case_fields() {
    let playable = VideoSource::Playable {
        token: "t".into(),
        mime_type: "video/mp4".into(),
        sounds: Vec::new(),
        only_start: false,
    };
    assert_eq!(
        serde_json::to_value(playable).unwrap(),
        serde_json::json!({ "kind": "playable", "token": "t", "mimeType": "video/mp4", "sounds": [] })
    );
    let start = VideoSource::Playable {
        token: "t".into(),
        mime_type: "video/webm".into(),
        sounds: Vec::new(),
        only_start: true,
    };
    assert_eq!(
        serde_json::to_value(start).unwrap(),
        serde_json::json!({ "kind": "playable", "token": "t", "mimeType": "video/webm", "sounds": [], "onlyStart": true })
    );
    let unsupported = VideoSource::Unsupported {
        message: "m".into(),
    };
    assert_eq!(
        serde_json::to_value(unsupported).unwrap(),
        serde_json::json!({ "kind": "unsupported", "message": "m" })
    );
}

/// Opt-in check in a real browser engine: serves one file exactly as the app's streaming address does (the same
/// `respond`), over plain HTTP, so a `<video>` can be pointed at it.
/// `TAM_MEDIA_FILE=/path/clip.mp4 TAM_MEDIA_MIME=video/mp4 TAM_MEDIA_PORT=18080 TAM_MEDIA_SECONDS=90 cargo test --release serve_over_http -- --ignored --nocapture`
#[test]
#[ignore = "needs TAM_MEDIA_FILE"]
fn serve_over_http() {
    use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
    use std::net::TcpListener;
    let Ok(file) = std::env::var("TAM_MEDIA_FILE") else {
        return;
    };
    let port: u16 = std::env::var("TAM_MEDIA_PORT").unwrap().parse().unwrap();
    let seconds: u64 = std::env::var("TAM_MEDIA_SECONDS").unwrap().parse().unwrap();
    let mime: &'static str = Box::leak(std::env::var("TAM_MEDIA_MIME").unwrap().into_boxed_str());
    let length = std::fs::metadata(&file).unwrap().len();
    let listener = TcpListener::bind(("127.0.0.1", port)).unwrap();
    listener.set_nonblocking(true).unwrap();
    println!("SERVING {file} on {port}");
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(seconds);
    while std::time::Instant::now() < deadline {
        let Ok((stream, _)) = listener.accept() else {
            std::thread::sleep(std::time::Duration::from_millis(5));
            continue;
        };
        let file = file.clone();
        std::thread::spawn(move || {
            stream.set_nonblocking(false).unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut request_line = String::new();
            if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
                return;
            }
            let mut range = None;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("range:") {
                    range = Some(value.trim().to_string());
                }
            }
            let head = request_line.starts_with("HEAD ");
            let entry = MediaEntry {
                mime,
                ..entry(length)
            };
            let response = respond(&entry, &[], range.as_deref(), head, |start, end| {
                let mut input = std::fs::File::open(&file)?;
                input.seek(SeekFrom::Start(start))?;
                let mut bytes = Vec::new();
                (&mut input).take(end - start + 1).read_to_end(&mut bytes)?;
                Ok(bytes)
            });
            println!(
                "REQ {} range={:?} -> {} {}",
                request_line.trim(),
                range,
                response.status,
                response
                    .headers
                    .iter()
                    .find(|(name, _)| *name == "Content-Range")
                    .map_or("", |(_, value)| value.as_str())
            );
            let text = match response.status {
                200 => "OK",
                206 => "Partial Content",
                404 => "Not Found",
                410 => "Gone",
                416 => "Range Not Satisfiable",
                _ => "Status",
            };
            let mut out = format!("HTTP/1.1 {} {text}\r\n", response.status);
            for (name, value) in &response.headers {
                out.push_str(&format!("{name}: {value}\r\n"));
            }
            out.push_str("Connection: close\r\n\r\n");
            let mut stream = stream;
            let _ = stream.write_all(out.as_bytes());
            let _ = stream.write_all(&response.body);
        });
    }
}

#[test]
fn a_prefix_and_the_file_are_served_as_one() {
    let file: Vec<u8> = (100..200u8).collect();
    let whole: Vec<u8> = [vec![1, 2, 3, 4, 5], file.clone()].concat();
    let entry = MediaEntry {
        prefix: Arc::new(vec![1, 2, 3, 4, 5]),
        ..entry(100)
    };
    for (range, from, to) in [
        ("bytes=0-1", 0, 1),
        ("bytes=0-4", 0, 4),
        ("bytes=3-8", 3, 8),
        ("bytes=5-5", 5, 5),
        ("bytes=60-", 60, 104),
        ("bytes=-3", 102, 104),
        ("bytes=0-", 0, 104),
    ] {
        let response = respond(&entry, &[], Some(range), false, |start, end| {
            Ok(file[start as usize..=end as usize].to_vec())
        });
        assert_eq!(response.status, 206);
        assert_eq!(response.body, whole[from..=to], "{range}");
        let stated = format!("bytes {from}-{to}/105");
        assert!(response.headers.contains(&("Content-Range", stated)));
    }
    let past = respond(
        &entry,
        &[],
        Some("bytes=105-"),
        false,
        |_, _| unreachable!(),
    );
    assert_eq!(past.status, 416);
}

#[test]
fn changed_bytes_are_put_into_every_part_that_holds_them() {
    let file: Vec<u8> = (100..200u8).collect();
    let entry = MediaEntry {
        prefix: Arc::new(vec![1, 2, 3, 4, 5]),
        ..entry(100)
    };
    let changes = [(3, b"free".to_vec()), (104, vec![9])];
    let mut whole = [vec![1, 2, 3, 4, 5], file.clone()].concat();
    whole[3..7].copy_from_slice(b"free");
    whole[104] = 9;
    for from in 0..12u64 {
        for to in from..12 {
            let range = format!("bytes={from}-{to}");
            let part = respond(&entry, &changes, Some(&range), false, |start, end| {
                Ok(file[start as usize..=end as usize].to_vec())
            });
            assert_eq!(part.body, whole[from as usize..=to as usize], "{range}");
        }
    }
    let last = respond(&entry, &changes, Some("bytes=-1"), false, |_, _| {
        Ok(vec![199])
    });
    assert_eq!(last.body, [9]);
}

#[test]
fn an_address_is_a_token_and_maybe_a_sound_track() {
    let token = "0123456789abcdef0123456789abcdef";
    assert_eq!(parse_address(token), Some((token, None)));
    for (end, sound) in [("-0", 0), ("-7", 7), ("-39", 39)] {
        let address = format!("{token}{end}");
        assert_eq!(parse_address(&address), Some((token, Some(sound))));
    }
    for end in ["-", "-100", "-+1", "--1", "-1-2", "-1/", "/1", "-a", "0"] {
        assert_eq!(parse_address(&format!("{token}{end}")), None, "{end}");
    }
    assert_eq!(parse_address("-1"), None);
}
