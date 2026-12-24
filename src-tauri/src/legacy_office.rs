//! Text of the old binary Office files: Word 97 and later `.doc` (MS-DOC) and PowerPoint 97 and later `.ppt` (MS-PPT).
//!
//! Both are OLE containers read through `cfb`. Only the text is taken: no styles, pictures, macros or embedded files.
//! Word keeps text that change tracking marked as deleted in the same place as the rest, so it shows too. Every offset
//! comes from the file, so each read is checked against the stream's length, and damaged input is an error.

use crate::document_preview::DocumentError;
use std::collections::HashMap;
use std::io::{Read, Seek};

fn stream<R: Read + Seek>(
    file: &mut cfb::CompoundFile<R>,
    name: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, DocumentError> {
    let stream = file.open_stream(name).map_err(|_| DocumentError::Damaged)?;
    if stream.len() > max_bytes {
        return Err(DocumentError::Damaged);
    }
    let mut bytes = Vec::new();
    stream
        .take(max_bytes)
        .read_to_end(&mut bytes)
        .map_err(|_| DocumentError::Damaged)?;
    Ok(bytes)
}

fn slice(bytes: &[u8], at: usize, length: usize) -> Result<&[u8], DocumentError> {
    at.checked_add(length)
        .and_then(|end| bytes.get(at..end))
        .ok_or(DocumentError::Damaged)
}

fn u16_at(bytes: &[u8], at: usize) -> Result<u16, DocumentError> {
    let field = slice(bytes, at, 2)?;
    Ok(u16::from_le_bytes([field[0], field[1]]))
}

fn u32_at(bytes: &[u8], at: usize) -> Result<u32, DocumentError> {
    let field = slice(bytes, at, 4)?;
    Ok(u32::from_le_bytes([field[0], field[1], field[2], field[3]]))
}

fn utf16(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    String::from_utf16_lossy(&units)
}

/// Windows-1252, the 8-bit form both formats use.
pub(crate) fn western(bytes: &[u8]) -> String {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž',
        '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}',
        'ž', 'Ÿ',
    ];
    bytes
        .iter()
        .map(|byte| match byte {
            0x80..=0x9F => HIGH[usize::from(byte - 0x80)],
            other => char::from(*other),
        })
        .collect()
}

#[derive(Debug, PartialEq, Eq)]
pub enum WordBlock {
    Paragraph(String),
    /// The cells of a table row.
    Row(Vec<String>),
}

const WORD_MAGIC: u16 = 0xA5EC;
/// The first version with this layout (Word 97).
const WORD_97: u16 = 0x00C1;

/// The main text of a `.doc`, without headers, footnotes and comments. Stops after about `max_chars` characters; the
/// flag says whether anything was left out.
pub fn read_doc<R: Read + Seek>(
    reader: R,
    max_bytes: u64,
    max_chars: usize,
) -> Result<(Vec<WordBlock>, bool), DocumentError> {
    let mut file = cfb::CompoundFile::open(reader).map_err(|_| DocumentError::Damaged)?;
    if file.exists("/EncryptedPackage") {
        return Err(DocumentError::Encrypted);
    }
    let document = stream(&mut file, "/WordDocument", max_bytes)?;
    if u16_at(&document, 0)? != WORD_MAGIC {
        return Err(DocumentError::Unsupported("a format older than Word 97"));
    }
    if u16_at(&document, 2)? < WORD_97 {
        return Err(DocumentError::Unsupported("a format older than Word 97"));
    }
    let flags = u16_at(&document, 0x0A)?;
    if flags & 0x0100 != 0 {
        return Err(DocumentError::Encrypted);
    }
    let table_name = if flags & 0x0200 != 0 {
        "/1Table"
    } else {
        "/0Table"
    };
    let main_length = u32_at(&document, 0x4C)? as usize;
    let pieces_at = u32_at(&document, 0x01A2)? as usize;
    let pieces_length = u32_at(&document, 0x01A6)? as usize;
    let table = stream(&mut file, table_name, max_bytes)?;
    let pieces = piece_table(slice(&table, pieces_at, pieces_length)?)?;

    let wanted = main_length.min(max_chars);
    let mut text = String::new();
    let mut taken = 0usize;
    // `n + 1` character positions of 4 bytes, then `n` descriptors of 8.
    let count = pieces.len().saturating_sub(4) / 12;
    for index in 0..count {
        if taken >= wanted {
            break;
        }
        let start = u32_at(pieces, index * 4)? as usize;
        let end = u32_at(pieces, index * 4 + 4)? as usize;
        if start != taken || end < start {
            return Err(DocumentError::Damaged);
        }
        let length = (end - start).min(wanted - taken);
        let place = u32_at(pieces, (count + 1) * 4 + index * 8 + 2)?;
        let at = (place & 0x3FFF_FFFF) as usize;
        if place & 0x4000_0000 != 0 {
            text.push_str(&western(slice(&document, at / 2, length)?));
        } else {
            text.push_str(&utf16(slice(&document, at, length * 2)?));
        }
        taken += length;
    }
    if taken < wanted {
        return Err(DocumentError::Damaged);
    }
    Ok((word_blocks(&text), main_length > wanted))
}

/// The piece table inside a `Clx`: any number of `0x01` property runs, then `0x02`, its length and the table.
fn piece_table(clx: &[u8]) -> Result<&[u8], DocumentError> {
    let mut at = 0usize;
    loop {
        match clx.get(at) {
            Some(1) => at += 3 + usize::from(u16_at(clx, at + 1)?),
            Some(2) => return slice(clx, at + 5, u32_at(clx, at + 1)? as usize),
            _ => return Err(DocumentError::Damaged),
        }
    }
}

/// Splits Word's text stream at its control characters.
fn word_blocks(text: &str) -> Vec<WordBlock> {
    let mut blocks = Vec::new();
    let mut current = String::new();
    let mut row: Vec<String> = Vec::new();
    // For each open field, whether its instruction part (`HYPERLINK "…"`) is still running.
    let mut fields: Vec<bool> = Vec::new();
    let mut instructions = 0usize;
    for character in text.chars() {
        match character {
            '\u{13}' => {
                fields.push(true);
                instructions += 1;
            }
            '\u{14}' => {
                if let Some(field) = fields.last_mut() {
                    instructions -= usize::from(std::mem::take(field));
                }
            }
            '\u{15}' => {
                instructions -= usize::from(fields.pop().unwrap_or(false));
            }
            _ if instructions > 0 => {}
            // The end of a cell. A row ends with one more mark, which reads as an empty cell.
            '\u{7}' => {
                let cell = std::mem::take(&mut current);
                if cell.trim().is_empty() && !row.is_empty() {
                    blocks.push(WordBlock::Row(std::mem::take(&mut row)));
                } else {
                    row.push(cell);
                }
            }
            // The end of a paragraph, page or section.
            '\r' | '\u{c}' => {
                if row.is_empty() {
                    blocks.push(WordBlock::Paragraph(std::mem::take(&mut current)));
                } else {
                    current.push(' ');
                }
            }
            '\u{b}' | '\t' | '\n' => current.push(' '),
            '\u{1e}' => current.push('-'),
            // Pictures, drawings, notes, optional hyphens and other marks have no text of their own.
            '\0'..='\u{1f}' => {}
            other => current.push(other),
        }
    }
    if !row.is_empty() {
        if !current.trim().is_empty() {
            row.push(current);
        }
        blocks.push(WordBlock::Row(row));
    } else if !current.trim().is_empty() {
        blocks.push(WordBlock::Paragraph(current));
    }
    blocks
}

/// PowerPoint record types.
mod record {
    pub const DOCUMENT: u16 = 0x03E8;
    pub const SLIDE: u16 = 0x03EE;
    pub const SLIDE_PERSIST: u16 = 0x03F3;
    pub const OUTLINE_REF: u16 = 0x0F9E;
    pub const TEXT_CHARS: u16 = 0x0FA0;
    pub const TEXT_BYTES: u16 = 0x0FA8;
    pub const SLIDE_LIST: u16 = 0x0FF0;
    pub const USER_EDIT: u16 = 0x0FF5;
    pub const PERSIST_DIRECTORY: u16 = 0x1772;
}

const PPT_ENCRYPTED: u32 = 0xF3D1_C4DF;
/// Containers inside containers; real files stay far below it.
const MAX_DEPTH: usize = 32;
/// Saves appended to one file.
const MAX_EDITS: usize = 10_000;
/// Object places read over all saves, so many saves sharing one large directory can't keep the reader busy.
const MAX_PLACES: usize = 4_000_000;

struct Record<'a> {
    kind: u16,
    instance: u16,
    container: bool,
    body: &'a [u8],
}

fn record_at(bytes: &[u8], at: usize) -> Result<Record<'_>, DocumentError> {
    let head = u16_at(bytes, at)?;
    Ok(Record {
        kind: u16_at(bytes, at + 2)?,
        instance: head >> 4,
        container: head & 0x0F == 0x0F,
        body: slice(bytes, at + 8, u32_at(bytes, at + 4)? as usize)?,
    })
}

/// The records directly inside a container. A damaged tail ends the list.
fn children(body: &[u8]) -> impl Iterator<Item = Record<'_>> {
    let mut at = 0usize;
    std::iter::from_fn(move || {
        let record = record_at(body, at).ok()?;
        at += 8 + record.body.len();
        Some(record)
    })
}

fn record_text(record: &Record<'_>) -> Option<String> {
    match record.kind {
        record::TEXT_CHARS => Some(utf16(record.body)),
        record::TEXT_BYTES => Some(western(record.body)),
        _ => None,
    }
}

/// The text of a deck, without notes and masters.
#[derive(Debug, PartialEq, Eq)]
pub struct Deck {
    /// The text runs of the first slides, in deck order. A run may hold several paragraphs, separated by `\r`.
    pub slides: Vec<Vec<String>>,
    pub total_slides: usize,
}

/// Reads the first `max_slides` slides. Collecting stops once `max_chars` characters are passed, so the caller can
/// still tell that text was left out.
pub fn read_ppt<R: Read + Seek>(
    reader: R,
    max_bytes: u64,
    max_slides: usize,
    max_chars: usize,
    cancelled: &dyn Fn() -> bool,
) -> Result<Deck, DocumentError> {
    let mut file = cfb::CompoundFile::open(reader).map_err(|_| DocumentError::Damaged)?;
    if file.exists("/EncryptedPackage") {
        return Err(DocumentError::Encrypted);
    }
    if !file.exists("/PowerPoint Document") {
        return Err(if file.exists("/PP40") || file.exists("/PP30") {
            DocumentError::Unsupported("a format older than PowerPoint 97")
        } else {
            DocumentError::Damaged
        });
    }
    let user = stream(&mut file, "/Current User", max_bytes)?;
    if u32_at(&user, 12)? == PPT_ENCRYPTED {
        return Err(DocumentError::Encrypted);
    }
    let newest_edit = u32_at(&user, 16)? as usize;
    let document = stream(&mut file, "/PowerPoint Document", max_bytes)?;
    let (places, root) = persist_directory(&document, newest_edit)?;
    let object = |id: u32, kind: u16| {
        let record = record_at(&document, *places.get(&id)?).ok()?;
        (record.kind == kind).then_some(record)
    };
    let root = object(root, record::DOCUMENT).ok_or(DocumentError::Damaged)?;
    // Instance 0 lists the slides; 1 is the masters and 2 the notes.
    let Some(list) =
        children(root.body).find(|item| item.kind == record::SLIDE_LIST && item.instance == 0)
    else {
        return Ok(Deck {
            slides: Vec::new(),
            total_slides: 0,
        });
    };
    let mut listed: Vec<(u32, Vec<String>)> = Vec::new();
    for item in children(list.body) {
        if item.kind == record::SLIDE_PERSIST {
            listed.push((u32_at(item.body, 0)?, Vec::new()));
        } else if let (Some(text), Some((_, outline))) = (record_text(&item), listed.last_mut()) {
            outline.push(text);
        }
    }
    let total_slides = listed.len();
    let mut left = max_chars + 1;
    let mut slides = Vec::new();
    for (id, outline) in listed.into_iter().take(max_slides) {
        if cancelled() {
            return Err(DocumentError::Cancelled);
        }
        slides.push(match object(id, record::SLIDE) {
            Some(slide) => {
                let mut texts = Vec::new();
                slide_text(slide.body, &outline, 0, &mut left, &mut texts);
                texts
            }
            None => outline,
        });
        if left == 0 {
            break;
        }
    }
    Ok(Deck {
        slides,
        total_slides,
    })
}

/// Collects a slide's text in drawing order. Titles and bodies may only point into the outline kept in the slide list.
fn slide_text(
    body: &[u8],
    outline: &[String],
    depth: usize,
    left: &mut usize,
    into: &mut Vec<String>,
) {
    if depth >= MAX_DEPTH {
        return;
    }
    for item in children(body) {
        if *left == 0 {
            return;
        }
        if let Some(text) = record_text(&item) {
            *left = left.saturating_sub(text.chars().count());
            into.push(text);
        } else if item.kind == record::OUTLINE_REF {
            if let Some(text) = u32_at(item.body, 0)
                .ok()
                .and_then(|index| outline.get(index as usize))
            {
                *left = left.saturating_sub(text.chars().count());
                into.push(text.clone());
            }
        } else if item.container {
            slide_text(item.body, outline, depth + 1, left, into);
        }
    }
}

/// Where each object's newest version is, and the document's own ID. Every save appends an edit pointing to the one
/// before, so the first place found for an ID is the current one.
fn persist_directory(
    document: &[u8],
    newest: usize,
) -> Result<(HashMap<u32, usize>, u32), DocumentError> {
    let mut places = HashMap::new();
    let mut root = None;
    let mut at = newest;
    let mut read = 0usize;
    for _ in 0..MAX_EDITS {
        let edit = record_at(document, at)?;
        if edit.kind != record::USER_EDIT {
            return Err(DocumentError::Damaged);
        }
        root = root.or(Some(u32_at(edit.body, 16)?));
        let directory = record_at(document, u32_at(edit.body, 12)? as usize)?;
        if directory.kind != record::PERSIST_DIRECTORY {
            return Err(DocumentError::Damaged);
        }
        let mut entry = 0usize;
        while entry + 4 <= directory.body.len() {
            let head = u32_at(directory.body, entry)?;
            let (first, count) = (head & 0x000F_FFFF, head >> 20);
            entry += 4;
            read += count as usize;
            if read > MAX_PLACES {
                return Err(DocumentError::Damaged);
            }
            for index in 0..count {
                let place = u32_at(directory.body, entry)? as usize;
                places.entry(first + index).or_insert(place);
                entry += 4;
            }
        }
        let previous = u32_at(edit.body, 8)? as usize;
        if previous == 0 {
            break;
        }
        // Older saves lie earlier in the file; anything else would loop.
        if previous >= at {
            return Err(DocumentError::Damaged);
        }
        at = previous;
    }
    Ok((places, root.ok_or(DocumentError::Damaged)?))
}

#[cfg(test)]
#[path = "legacy_office_tests.rs"]
mod tests;
