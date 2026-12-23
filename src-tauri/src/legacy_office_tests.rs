use super::*;
use std::io::{Cursor, Write};

const MAX: u64 = 1024 * 1024;

fn ole(streams: &[(&str, &[u8])]) -> Cursor<Vec<u8>> {
    let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
    for (name, bytes) in streams {
        file.create_stream(name).unwrap().write_all(bytes).unwrap();
    }
    file.flush().unwrap();
    Cursor::new(file.into_inner().into_inner())
}

/// A `.doc` whose main text is `western` (8-bit) followed by `wide` (UTF-16), as two pieces.
fn doc_with(western: &[u8], wide: &str, flags: u16, version: u16) -> Cursor<Vec<u8>> {
    let units: Vec<u8> = wide.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let (first, second) = (western.len() as u32, wide.encode_utf16().count() as u32);
    let mut document = vec![0u8; 0x400];
    document[0..2].copy_from_slice(&WORD_MAGIC.to_le_bytes());
    document[2..4].copy_from_slice(&version.to_le_bytes());
    document[0x0A..0x0C].copy_from_slice(&flags.to_le_bytes());
    document[0x4C..0x50].copy_from_slice(&(first + second).to_le_bytes());
    let western_at = document.len() as u32;
    document.extend_from_slice(western);
    let wide_at = document.len() as u32;
    document.extend_from_slice(&units);

    // One property run to skip, then the piece table.
    let mut clx = vec![1, 2, 0, 9, 9, 2];
    clx.extend_from_slice(&(3 * 4 + 2 * 8u32).to_le_bytes());
    for position in [0, first, first + second] {
        clx.extend_from_slice(&position.to_le_bytes());
    }
    for place in [(western_at * 2) | 0x4000_0000, wide_at] {
        clx.extend_from_slice(&[0, 0]);
        clx.extend_from_slice(&place.to_le_bytes());
        clx.extend_from_slice(&[0, 0]);
    }
    let mut table = vec![0u8; 16];
    document[0x01A2..0x01A6].copy_from_slice(&16u32.to_le_bytes());
    document[0x01A6..0x01AA].copy_from_slice(&(clx.len() as u32).to_le_bytes());
    table.extend_from_slice(&clx);
    let name = if flags & 0x0200 != 0 {
        "/1Table"
    } else {
        "/0Table"
    };
    ole(&[("/WordDocument", &document), (name, &table)])
}

fn doc(western: &[u8], wide: &str) -> Cursor<Vec<u8>> {
    doc_with(western, wide, 0x0200, WORD_97)
}

fn paragraphs(blocks: Vec<WordBlock>) -> Vec<String> {
    blocks
        .into_iter()
        .map(|block| match block {
            WordBlock::Paragraph(text) => text,
            WordBlock::Row(cells) => cells.join("|"),
        })
        .collect()
}

#[test]
fn doc_joins_eight_bit_and_wide_pieces() {
    let (blocks, cut) = read_doc(doc(b"\x93Caf\xe9\x94\rGe", "ar 齿轮 😀\r"), MAX, 1000).unwrap();
    assert_eq!(paragraphs(blocks), ["“Café”", "Gear 齿轮 😀"]);
    assert!(!cut);
    // The other table stream is used when the flag says so.
    let other = doc_with(b"a\r", "b\r", 0, WORD_97);
    assert_eq!(
        paragraphs(read_doc(other, MAX, 1000).unwrap().0),
        ["a", "b"]
    );
}

#[test]
fn doc_reads_rows_fields_and_control_characters() {
    let text = "Part\u{7}Count\u{7}\u{7}Gear\u{7}4\rfour\u{7}\u{7}See \u{13} HYPERLINK \"https://x\" \u{14}the \u{13}PAGE\u{15}link\u{15}.\u{1}\rnon\u{1e}stop\u{b}soft\u{1f}ware\r";
    let blocks = word_blocks(text);
    assert_eq!(
        blocks,
        [
            WordBlock::Row(vec!["Part".into(), "Count".into()]),
            WordBlock::Row(vec!["Gear".into(), "4 four".into()]),
            WordBlock::Paragraph("See the link.".into()),
            WordBlock::Paragraph("non-stop software".into()),
        ]
    );
    // Marks without a partner are harmless.
    assert_eq!(
        word_blocks("\u{15}\u{14}a\u{13}b"),
        [WordBlock::Paragraph("a".into())]
    );
}

#[test]
fn doc_stops_at_the_character_limit_and_says_so() {
    let (blocks, cut) = read_doc(doc(b"abcdef", "ghi"), MAX, 7).unwrap();
    assert_eq!(paragraphs(blocks), ["abcdefg"]);
    assert!(cut);
}

#[test]
fn doc_names_protected_and_older_files() {
    let encrypted = doc_with(b"a", "", 0x0300, WORD_97);
    assert_eq!(read_doc(encrypted, MAX, 10), Err(DocumentError::Encrypted));
    let old = doc_with(b"a", "", 0, 0x0068);
    assert_eq!(
        read_doc(old, MAX, 10),
        Err(DocumentError::Unsupported("a format older than Word 97"))
    );
    assert_eq!(
        read_doc(Cursor::new(b"{\\rtf1 not ole}".to_vec()), MAX, 10),
        Err(DocumentError::Damaged)
    );
    assert_eq!(
        read_doc(ole(&[("/Other", b"x")]), MAX, 10),
        Err(DocumentError::Damaged)
    );
}

fn atom(kind: u16, instance: u16, body: &[u8]) -> Vec<u8> {
    let mut out = (instance << 4).to_le_bytes().to_vec();
    out.extend_from_slice(&kind.to_le_bytes());
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(body);
    out
}

fn container(kind: u16, instance: u16, items: &[Vec<u8>]) -> Vec<u8> {
    let mut out = atom(kind, instance, &items.concat());
    out[0] |= 0x0F;
    out
}

fn wide(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

/// Two saves: the first has slides 2 and 3 plus notes; the second replaces slide 3 and lists it first.
fn deck_streams() -> (Vec<u8>, Vec<u8>) {
    let mut document = Vec::new();
    let mut add = |record: Vec<u8>| {
        let at = document.len() as u32;
        document.extend_from_slice(&record);
        at
    };
    let id = |id: u32| {
        let mut body = id.to_le_bytes().to_vec();
        body.extend_from_slice(&[0; 16]);
        body
    };
    // Drawings nest the text boxes a few containers deep.
    let slide = |items: &[Vec<u8>]| {
        container(
            record::SLIDE,
            0,
            &[container(0x040C, 0, &[container(0xF00D, 0, items)])],
        )
    };
    let main = |order: &[(u32, &str)]| {
        let list: Vec<Vec<u8>> = order
            .iter()
            .flat_map(|(slide, title)| {
                [
                    atom(record::SLIDE_PERSIST, 0, &id(*slide)),
                    atom(0x0F9F, 0, &[0; 4]),
                    atom(record::TEXT_CHARS, 0, &wide(title)),
                ]
            })
            .collect();
        let notes = [
            atom(record::SLIDE_PERSIST, 0, &id(9)),
            atom(record::TEXT_BYTES, 0, b"secret note"),
        ];
        container(
            record::DOCUMENT,
            0,
            &[
                container(record::SLIDE_LIST, 2, &notes),
                container(record::SLIDE_LIST, 0, &list),
            ],
        )
    };
    let directory = |entries: &[(u32, u32)]| {
        let mut body = Vec::new();
        for (id, place) in entries {
            body.extend_from_slice(&(id | (1 << 20)).to_le_bytes());
            body.extend_from_slice(&place.to_le_bytes());
        }
        atom(record::PERSIST_DIRECTORY, 0, &body)
    };
    let edit = |previous: u32, directory: u32| {
        let mut body = vec![0u8; 28];
        body[8..12].copy_from_slice(&previous.to_le_bytes());
        body[12..16].copy_from_slice(&directory.to_le_bytes());
        body[16..20].copy_from_slice(&1u32.to_le_bytes());
        atom(record::USER_EDIT, 0, &body)
    };
    let title = || atom(record::OUTLINE_REF, 0, &0u32.to_le_bytes());

    let first_main = add(main(&[(2, "Opening"), (3, "Old")]));
    let two = add(slide(&[
        title(),
        atom(record::TEXT_BYTES, 0, b"caf\xe9\rtea"),
    ]));
    let three = add(slide(&[atom(record::TEXT_BYTES, 0, b"outdated")]));
    let first_directory = add(directory(&[(1, first_main), (2, two), (3, three)]));
    let first_edit = add(edit(0, first_directory));
    let new_main = add(main(&[(3, "齿轮"), (2, "Opening")]));
    let new_three = add(slide(&[title()]));
    let new_directory = add(directory(&[(1, new_main), (3, new_three)]));
    let new_edit = add(edit(first_edit, new_directory));

    let mut user = vec![0u8; 20];
    user[12..16].copy_from_slice(&0xE391_C05Fu32.to_le_bytes());
    user[16..20].copy_from_slice(&new_edit.to_le_bytes());
    (user, document)
}

fn read(user: &[u8], document: &[u8]) -> Result<Deck, DocumentError> {
    let file = ole(&[("/Current User", user), ("/PowerPoint Document", document)]);
    read_ppt(file, MAX, 200, 1000, &|| false)
}

#[test]
fn ppt_reads_the_newest_save_in_deck_order_without_notes() {
    let (user, document) = deck_streams();
    assert_eq!(
        read(&user, &document).unwrap(),
        Deck {
            slides: vec![
                vec!["齿轮".into()],
                vec!["Opening".into(), "café\rtea".into()]
            ],
            total_slides: 2,
        }
    );
}

#[test]
fn ppt_keeps_to_its_limits() {
    let (user, document) = deck_streams();
    let with = |slides, chars| {
        let file = ole(&[
            ("/Current User", &user),
            ("/PowerPoint Document", &document),
        ]);
        read_ppt(file, MAX, slides, chars, &|| false).unwrap()
    };
    assert_eq!(with(1, 1000).slides.len(), 1);
    assert_eq!(with(1, 1000).total_slides, 2);
    // Passing the limit by one run is enough for the caller to see that text was cut.
    assert_eq!(with(200, 1).slides.concat().concat(), "齿轮");
    let file = ole(&[
        ("/Current User", &user),
        ("/PowerPoint Document", &document),
    ]);
    assert_eq!(
        read_ppt(file, MAX, 200, 1000, &|| true),
        Err(DocumentError::Cancelled)
    );
}

#[test]
fn ppt_names_protected_and_older_files() {
    let (mut user, document) = deck_streams();
    user[12..16].copy_from_slice(&PPT_ENCRYPTED.to_le_bytes());
    assert_eq!(read(&user, &document), Err(DocumentError::Encrypted));
    let old = ole(&[("/PP40", b"x")]);
    assert_eq!(
        read_ppt(old, MAX, 200, 1000, &|| false),
        Err(DocumentError::Unsupported(
            "a format older than PowerPoint 97"
        ))
    );
}

#[test]
fn ppt_with_saves_that_point_forward_is_damaged_not_endless() {
    let (user, mut document) = deck_streams();
    let newest = u32::from_le_bytes(user[16..20].try_into().unwrap()) as usize;
    let itself = (newest as u32).to_le_bytes();
    document[newest + 16..newest + 20].copy_from_slice(&itself);
    assert_eq!(read(&user, &document), Err(DocumentError::Damaged));
}

/// Every cut and every single damaged byte ends in a result, never a panic (release builds abort on one).
#[test]
fn damaged_input_never_panics() {
    let (user, document) = deck_streams();
    for length in 0..document.len() {
        let _ = read(&user, &document[..length]);
    }
    for at in 0..document.len() {
        for value in [0x00, 0x7F, 0xFF] {
            let mut changed = document.clone();
            changed[at] = value;
            let _ = read(&user, &changed);
        }
    }
    let word = doc(b"a\x07b\x07\x07", "c\r").into_inner();
    // Zero padding and free-sector marks carry nothing, and there are many of them.
    for at in (0..word.len()).filter(|at| !matches!(word[*at], 0x00 | 0xFF)) {
        for value in [0x00, 0x7F, 0xFF] {
            let mut changed = word.clone();
            changed[at] = value;
            let _ = read_doc(Cursor::new(changed), MAX, 1000);
        }
    }
}
