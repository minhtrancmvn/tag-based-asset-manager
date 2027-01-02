//! Text and table previews of Office files: `.docx` as headings, paragraphs and table rows, `.xlsx` and `.xls` as the first
//! rows of each sheet, `.pptx` as the text of each slide. Nothing is laid out like Word or PowerPoint would; fonts,
//! colours and formatting are not read. PNG, JPEG, GIF and WebP pictures stored in a `.docx` or `.pptx` come along as
//! data URLs, after the paragraph or on the slide they belong to; linked pictures are never fetched. Older `.doc` and
//! `.ppt` files are read as text only (`legacy_office.rs`).
//!
//! Everything is read in Rust under fixed limits. The webview only receives the small `DocumentPreview` value.

use crate::legacy_office::{self, WordBlock};
use crate::model_mesh::{zip_entry_count, Budgeted};
use base64::Engine as _;
use calamine::Reader as _;
use quick_xml::events::{BytesStart, Event};
use serde::Serialize;
use std::cell::Cell;
use std::io::{BufReader, Read, Seek, SeekFrom};

/// Largest file read, in bytes.
pub const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
/// Most bytes an archive may unpack to, counting every part (declared sizes up front, real reads while parsing).
const MAX_UNPACKED: u64 = 128 * 1024 * 1024;
const MAX_ENTRIES: u64 = 10_000;
/// Text kept from a document or a presentation, in characters.
const MAX_TEXT_CHARS: usize = 100_000;
const MAX_SHEETS: usize = 5;
const MAX_ROWS: usize = 200;
const MAX_COLUMNS: usize = 50;
const MAX_CELL_CHARS: usize = 500;
const MAX_SLIDES: usize = 200;
/// Pictures sent to the window from one file, and their size in total.
const MAX_PICTURES: usize = 20;
const MAX_PICTURE_BYTES: u64 = 16 * 1024 * 1024;
/// Checked every this many XML events.
const CANCEL_EVERY: usize = 512;

/// The limits of one read; tests pass smaller ones.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub max_file_bytes: u64,
    pub max_unpacked: u64,
    pub max_entries: u64,
    pub max_text_chars: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_file_bytes: MAX_FILE_BYTES,
            max_unpacked: MAX_UNPACKED,
            max_entries: MAX_ENTRIES,
            max_text_chars: MAX_TEXT_CHARS,
        }
    }
}

const OLE_MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DocumentFormat {
    Docx,
    Xlsx,
    Xls,
    Pptx,
    /// Binary `.doc`.
    LegacyDoc,
    /// Binary `.ppt`.
    LegacyPpt,
}

impl DocumentFormat {
    pub fn from_extension(extension: &str) -> Option<Self> {
        match extension.to_ascii_lowercase().as_str() {
            "docx" => Some(Self::Docx),
            "xlsx" => Some(Self::Xlsx),
            "xls" => Some(Self::Xls),
            "pptx" => Some(Self::Pptx),
            "doc" => Some(Self::LegacyDoc),
            "ppt" => Some(Self::LegacyPpt),
            _ => None,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum DocumentError {
    FileTooLarge,
    UnpackedTooLarge,
    TooManyEntries,
    /// Damaged, truncated or not the format its extension says.
    Damaged,
    /// Password-protected (an OLE container where a zip was expected, or a protected workbook).
    Encrypted,
    /// Valid, but uses something the preview refuses (the text names it).
    Unsupported(&'static str),
    /// A newer preview request replaced this one.
    Cancelled,
}

impl DocumentError {
    /// Message shown in the preview. Never names a path.
    pub fn message(&self) -> String {
        match self {
            Self::FileTooLarge => format!(
                "File is larger than the {} MiB preview limit.",
                MAX_FILE_BYTES / (1024 * 1024)
            ),
            Self::UnpackedTooLarge => format!(
                "File unpacks to more than {} MiB, the preview limit.",
                MAX_UNPACKED / (1024 * 1024)
            ),
            Self::TooManyEntries => {
                format!("File has more than {MAX_ENTRIES} parts, the preview limit.")
            }
            Self::Damaged => {
                "This file could not be read. It may be damaged or not the type its name says."
                    .into()
            }
            Self::Encrypted => "This file is password-protected, so it can't be previewed.".into(),
            Self::Unsupported(what) => {
                format!("This file uses {what}, which the preview doesn't support.")
            }
            Self::Cancelled => "Preview was replaced by a newer one.".into(),
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BlockStyle {
    Heading,
    Paragraph,
    /// A table row, its cells joined with " | ".
    Row,
    /// `text` is empty and `picture` holds the picture.
    Picture,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct TextBlock {
    pub style: BlockStyle,
    /// 1 to 6 for a heading, 0 otherwise.
    pub level: u8,
    pub text: String,
    /// A data URL.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture: Option<String>,
}

impl TextBlock {
    fn text(style: BlockStyle, level: u8, text: String) -> Self {
        Self {
            style,
            level,
            text,
            picture: None,
        }
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SheetPreview {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    /// Rows and columns in the sheet's used range; `rows` holds only the first ones.
    pub total_rows: usize,
    pub total_columns: usize,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SlidePreview {
    pub number: usize,
    pub paragraphs: Vec<String>,
    /// Data URLs.
    pub pictures: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DocumentPreview {
    Text {
        blocks: Vec<TextBlock>,
        truncated: bool,
        /// Pictures the file has but the preview doesn't: another format, linked, or over the limits.
        pictures_left_out: usize,
    },
    Sheets {
        sheets: Vec<SheetPreview>,
        /// Visible sheets in the workbook; `sheets` holds only the first ones.
        total_sheets: usize,
    },
    Slides {
        slides: Vec<SlidePreview>,
        total_slides: usize,
        truncated: bool,
        pictures_left_out: usize,
    },
}

/// Keeps text under the character budget shared by every block of one document.
struct TextBudget {
    left: usize,
    truncated: bool,
}

impl TextBudget {
    fn new(limits: &Limits) -> Self {
        Self {
            left: limits.max_text_chars,
            truncated: false,
        }
    }

    /// The part of `text` that still fits; marks the budget as truncated when it cut anything.
    fn take(&mut self, text: &str) -> String {
        let count = text.chars().count();
        if count <= self.left {
            self.left -= count;
            return text.to_string();
        }
        let kept: String = text.chars().take(self.left).collect();
        self.left = 0;
        self.truncated = true;
        kept
    }

    fn spent(&self) -> bool {
        self.left == 0
    }
}

enum Flow {
    Continue,
    Stop,
}

/// An archive plus the unpacked-bytes budget every part read draws from.
struct Package<R: Read + Seek> {
    archive: zip::ZipArchive<R>,
    remaining: Cell<u64>,
    exceeded: Cell<bool>,
}

fn check_ole_not_expected<R: Read + Seek>(reader: &mut R) -> Result<(), DocumentError> {
    let mut head = [0u8; 8];
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| DocumentError::Damaged)?;
    let read = reader.read(&mut head).map_err(|_| DocumentError::Damaged)?;
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| DocumentError::Damaged)?;
    if read == 8 && head == OLE_MAGIC {
        // A password-protected Office file is an OLE container holding `EncryptedPackage`.
        return Err(DocumentError::Encrypted);
    }
    Ok(())
}

/// Entry count and declared sizes, before anything is unpacked. Leaves the reader at the start.
fn check_archive<R: Read + Seek>(reader: &mut R, limits: &Limits) -> Result<(), DocumentError> {
    check_ole_not_expected(reader)?;
    if zip_entry_count(reader).map_err(|_| DocumentError::Damaged)? > limits.max_entries {
        return Err(DocumentError::TooManyEntries);
    }
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| DocumentError::Damaged)?;
    let mut archive = zip::ZipArchive::new(&mut *reader).map_err(|_| DocumentError::Damaged)?;
    let mut declared = 0u64;
    for index in 0..archive.len() {
        let entry = archive
            .by_index_raw(index)
            .map_err(|_| DocumentError::Damaged)?;
        declared = declared.saturating_add(entry.size());
        if declared > limits.max_unpacked {
            return Err(DocumentError::UnpackedTooLarge);
        }
    }
    drop(archive);
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| DocumentError::Damaged)?;
    Ok(())
}

impl<R: Read + Seek> Package<R> {
    fn open(mut reader: R, limits: &Limits) -> Result<Self, DocumentError> {
        check_archive(&mut reader, limits)?;
        let archive = zip::ZipArchive::new(reader).map_err(|_| DocumentError::Damaged)?;
        Ok(Self {
            archive,
            remaining: Cell::new(limits.max_unpacked),
            exceeded: Cell::new(false),
        })
    }

    fn has(&self, name: &str) -> bool {
        self.archive.index_for_name(name).is_some()
    }

    /// One part's bytes, or `None` when it is missing, damaged, protected or larger than `max`.
    fn bytes(&mut self, name: &str, max: u64) -> Option<Vec<u8>> {
        let entry = self.archive.by_name(name).ok()?;
        if entry.encrypted() || entry.size() > max {
            return None;
        }
        let mut bytes = Vec::new();
        Budgeted {
            inner: entry,
            remaining: &self.remaining,
            exceeded: &self.exceeded,
        }
        .take(max + 1)
        .read_to_end(&mut bytes)
        .ok()?;
        (bytes.len() as u64 <= max).then_some(bytes)
    }

    /// Streams the XML events of one part to `on`. Every DOCTYPE is refused, so no entity is ever defined or expanded.
    fn walk(
        &mut self,
        name: &str,
        cancelled: &dyn Fn() -> bool,
        on: &mut dyn FnMut(&Event<'_>) -> Result<Flow, DocumentError>,
    ) -> Result<(), DocumentError> {
        let Self {
            archive,
            remaining,
            exceeded,
        } = self;
        let entry = archive.by_name(name).map_err(|_| DocumentError::Damaged)?;
        if entry.encrypted() {
            return Err(DocumentError::Encrypted);
        }
        let budgeted = Budgeted {
            inner: entry,
            remaining,
            exceeded,
        };
        let mut reader =
            quick_xml::Reader::from_reader(BufReader::with_capacity(64 * 1024, budgeted));
        let mut buf = Vec::new();
        let mut events = 0usize;
        loop {
            events += 1;
            if events.is_multiple_of(CANCEL_EVERY) && cancelled() {
                return Err(DocumentError::Cancelled);
            }
            buf.clear();
            let event = match reader.read_event_into(&mut buf) {
                Ok(event) => event,
                Err(_) if exceeded.get() => return Err(DocumentError::UnpackedTooLarge),
                Err(_) => return Err(DocumentError::Damaged),
            };
            match event {
                Event::DocType(_) => {
                    return Err(DocumentError::Unsupported(
                        "an XML document type declaration",
                    ))
                }
                Event::Eof => return Ok(()),
                ref other => {
                    if let Flow::Stop = on(other)? {
                        return Ok(());
                    }
                }
            }
        }
    }
}

/// What a relationship ID in one part points to.
enum Target {
    Part(String),
    /// Outside the package; never followed.
    External,
}

/// The part a relationship target names, seen from `folder` (`word`, `ppt/slides`). `None` when it leaves the package.
fn part_name(folder: &str, target: &str) -> Option<String> {
    let mut path: Vec<&str> = if target.starts_with('/') {
        Vec::new()
    } else {
        folder.split('/').collect()
    };
    for step in target.split('/') {
        match step {
            "" | "." => {}
            ".." => {
                path.pop()?;
            }
            step => path.push(step),
        }
    }
    Some(path.join("/"))
}

fn relationships<R: Read + Seek>(
    package: &mut Package<R>,
    folder: &str,
    file: &str,
    cancelled: &dyn Fn() -> bool,
) -> Result<std::collections::HashMap<String, Target>, DocumentError> {
    let mut targets = std::collections::HashMap::new();
    let name = format!("{folder}/_rels/{file}.rels");
    if !package.has(&name) {
        return Ok(targets);
    }
    package.walk(&name, cancelled, &mut |event| {
        if let Event::Start(element) | Event::Empty(element) = event {
            if element.local_name().as_ref() == "Relationship" {
                if let (Some(id), Some(target)) =
                    (attribute(element, "Id"), attribute(element, "Target"))
                {
                    let external = attribute(element, "TargetMode")
                        .is_some_and(|mode| mode.eq_ignore_ascii_case("external"));
                    if external {
                        targets.insert(id, Target::External);
                    } else if let Some(part) = part_name(folder, &target) {
                        targets.insert(id, Target::Part(part));
                    }
                }
            }
        }
        Ok(Flow::Continue)
    })?;
    Ok(targets)
}

/// Follows the pictures of one part's XML. Office writes a drawing twice when older programs need another form of it
/// (`mc:Fallback`), so that second form is skipped.
#[derive(Default)]
struct PictureFinder {
    fallback: usize,
}

impl PictureFinder {
    /// The relationship ID of a picture this event places on the page. An empty ID stands for a linked picture.
    fn see(&mut self, event: &Event<'_>) -> Option<String> {
        match event {
            Event::Start(element) if element.local_name().as_ref() == "Fallback" => {
                self.fallback += 1;
                None
            }
            Event::End(element) if element.local_name().as_ref() == "Fallback" => {
                self.fallback = self.fallback.saturating_sub(1);
                None
            }
            Event::Start(element) | Event::Empty(element) if self.fallback == 0 => {
                match element.local_name().as_ref() {
                    "blip" => prefixed_attribute(element, "embed")
                        .or_else(|| prefixed_attribute(element, "link").map(|_| String::new())),
                    "imagedata" => prefixed_attribute(element, "id"),
                    _ => None,
                }
            }
            _ => None,
        }
    }
}

/// The picture type its first bytes show; the name in the package is not trusted.
fn picture_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xFF\xD8\xFF") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}

/// Reads pictures out of a package until the limits are reached, and counts the ones left out.
struct Pictures {
    left: usize,
    bytes_left: u64,
    left_out: usize,
}

impl Pictures {
    fn new() -> Self {
        Self {
            left: MAX_PICTURES,
            bytes_left: MAX_PICTURE_BYTES,
            left_out: 0,
        }
    }

    /// The picture as a data URL, or `None` after counting it as left out. A picture that can't be read never fails
    /// the text around it.
    fn load<R: Read + Seek>(
        &mut self,
        package: &mut Package<R>,
        target: Option<&Target>,
    ) -> Option<String> {
        let shown = match target {
            Some(Target::Part(part)) if self.left > 0 => package
                .bytes(part, self.bytes_left)
                .and_then(|bytes| picture_type(&bytes).map(|mime| (mime, bytes))),
            _ => None,
        };
        let Some((mime, bytes)) = shown else {
            self.left_out += 1;
            return None;
        };
        self.left -= 1;
        self.bytes_left -= bytes.len() as u64;
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        Some(format!("data:{mime};base64,{data}"))
    }
}

fn local(element: &BytesStart<'_>) -> String {
    element.local_name().as_ref().to_string()
}

/// The value of the attribute whose local name is `name` (`w:val` and `r:id` match "val" and "id").
fn attribute(element: &BytesStart<'_>, name: &str) -> Option<String> {
    element
        .attributes()
        .flatten()
        .find(|attribute| attribute.key.local_name().as_ref() == name)
        .and_then(|attribute| {
            attribute
                .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                .ok()
                .map(|value| value.into_owned())
        })
}

/// Like `attribute`, but only a namespaced one: `r:id` and not the plain `id` beside it.
fn prefixed_attribute(element: &BytesStart<'_>, name: &str) -> Option<String> {
    element
        .attributes()
        .flatten()
        .find(|attribute| {
            attribute.key.local_name().as_ref() == name && attribute.key.prefix().is_some()
        })
        .and_then(|attribute| {
            attribute
                .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                .ok()
                .map(|value| value.into_owned())
        })
}

/// Appends the text of a text or entity event to `into`.
pub(crate) fn push_text_event(event: &Event<'_>, into: &mut String) {
    match event {
        Event::Text(text) => into.push_str(&text.xml10_content()),
        Event::CData(data) => into.push_str(&data.xml10_content()),
        Event::GeneralRef(reference) => {
            if let Ok(Some(character)) = reference.resolve_char_ref() {
                into.push(character);
            } else {
                match reference.xml10_content().as_ref() {
                    "amp" => into.push('&'),
                    "lt" => into.push('<'),
                    "gt" => into.push('>'),
                    "quot" => into.push('"'),
                    "apos" => into.push('\''),
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

/// Collapses runs of whitespace the way a reader would see them, and trims.
fn tidy(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn heading_level(style: &str, outline: Option<u8>) -> Option<u8> {
    let style = style.to_ascii_lowercase().replace(' ', "");
    if style == "title" {
        return Some(1);
    }
    if style == "subtitle" {
        return Some(2);
    }
    if let Some(digits) = style.strip_prefix("heading") {
        if let Ok(level) = digits.parse::<u8>() {
            if (1..=6).contains(&level) {
                return Some(level);
            }
        }
    }
    // `w:outlineLvl` counts from 0 (level 1); 9 means body text.
    outline.filter(|level| *level < 6).map(|level| level + 1)
}

#[derive(Default)]
struct Table {
    row: Vec<String>,
    cell: String,
}

fn read_docx<R: Read + Seek>(
    package: &mut Package<R>,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<DocumentPreview, DocumentError> {
    if !package.has("word/document.xml") {
        return Err(DocumentError::Damaged);
    }
    let mut blocks = Vec::new();
    let mut budget = TextBudget::new(limits);
    let mut paragraph = String::new();
    let mut style = String::new();
    let mut outline: Option<u8> = None;
    let mut in_text = false;
    let mut tables: Vec<Table> = Vec::new();
    let mut finder = PictureFinder::default();
    // Relationship IDs waiting for the end of their paragraph or table row, then placed as (block index, ID).
    let mut waiting: Vec<String> = Vec::new();
    let mut placed: Vec<(usize, String)> = Vec::new();
    package.walk("word/document.xml", cancelled, &mut |event| {
        waiting.extend(finder.see(event));
        match event {
            Event::Start(element) | Event::Empty(element) => {
                let empty = matches!(event, Event::Empty(_));
                match local(element).as_str() {
                    "p" => {
                        paragraph.clear();
                        style.clear();
                        outline = None;
                    }
                    "pStyle" => style = attribute(element, "val").unwrap_or_default(),
                    "outlineLvl" => {
                        outline = attribute(element, "val").and_then(|value| value.parse().ok())
                    }
                    "t" if !empty => in_text = true,
                    "tab" => paragraph.push(' '),
                    "br" | "cr" => paragraph.push(' '),
                    "tbl" if !empty => tables.push(Table::default()),
                    "tc" if !empty => {
                        if let Some(table) = tables.last_mut() {
                            table.cell.clear();
                        }
                    }
                    _ => {}
                }
            }
            Event::End(element) => match element.local_name().as_ref() {
                "t" => in_text = false,
                "p" => {
                    let text = tidy(&paragraph);
                    paragraph.clear();
                    if text.is_empty() {
                        if tables.is_empty() {
                            placed.extend(waiting.drain(..).map(|id| (blocks.len(), id)));
                        }
                        return Ok(Flow::Continue);
                    }
                    if let Some(table) = tables.last_mut() {
                        if !table.cell.is_empty() {
                            table.cell.push(' ');
                        }
                        table.cell.push_str(&text);
                    } else {
                        let level = heading_level(&style, outline);
                        let kept = budget.take(&text);
                        let style = if level.is_some() {
                            BlockStyle::Heading
                        } else {
                            BlockStyle::Paragraph
                        };
                        blocks.push(TextBlock::text(style, level.unwrap_or(0), kept));
                        placed.extend(waiting.drain(..).map(|id| (blocks.len(), id)));
                        if budget.spent() {
                            return Ok(Flow::Stop);
                        }
                    }
                }
                "tc" => {
                    if let Some(table) = tables.last_mut() {
                        let cell = std::mem::take(&mut table.cell);
                        table.row.push(cell);
                    }
                }
                "tr" => {
                    if let Some(table) = tables.last_mut() {
                        let row = std::mem::take(&mut table.row);
                        let joined = row.join(" | ");
                        if tables.len() > 1 {
                            // A table inside a cell: its rows read as text of the outer cell.
                            let outer = tables.len() - 2;
                            let outer = &mut tables[outer];
                            if !outer.cell.is_empty() {
                                outer.cell.push(' ');
                            }
                            outer.cell.push_str(&joined);
                        } else if !joined
                            .trim_matches(|c: char| c == '|' || c.is_whitespace())
                            .is_empty()
                        {
                            let kept = budget.take(&joined);
                            blocks.push(TextBlock::text(BlockStyle::Row, 0, kept));
                            if budget.spent() {
                                return Ok(Flow::Stop);
                            }
                        }
                        if tables.len() == 1 {
                            placed.extend(waiting.drain(..).map(|id| (blocks.len(), id)));
                        }
                    }
                }
                "tbl" => {
                    tables.pop();
                }
                _ => {}
            },
            other => {
                if in_text {
                    push_text_event(other, &mut paragraph);
                }
            }
        }
        Ok(Flow::Continue)
    })?;
    let mut pictures = Pictures::new();
    if !placed.is_empty() {
        let targets = relationships(package, "word", "document.xml", cancelled)?;
        let mut shown = Vec::new();
        for (at, id) in placed {
            if cancelled() {
                return Err(DocumentError::Cancelled);
            }
            if let Some(picture) = pictures.load(package, targets.get(&id)) {
                shown.push((at, picture));
            }
        }
        // From the back, so earlier places stay right.
        for (at, picture) in shown.into_iter().rev() {
            blocks.insert(
                at,
                TextBlock {
                    picture: Some(picture),
                    ..TextBlock::text(BlockStyle::Picture, 0, String::new())
                },
            );
        }
    }
    Ok(DocumentPreview::Text {
        blocks,
        truncated: budget.truncated,
        pictures_left_out: pictures.left_out,
    })
}

/// Slide part names in presentation order: the order of `p:sldId` in `presentation.xml` through its relationships,
/// or by slide number when those can't be read.
fn slide_parts<R: Read + Seek>(
    package: &mut Package<R>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<String>, DocumentError> {
    let mut targets = std::collections::HashMap::new();
    if package.has("ppt/_rels/presentation.xml.rels") {
        package.walk("ppt/_rels/presentation.xml.rels", cancelled, &mut |event| {
            if let Event::Start(element) | Event::Empty(element) = event {
                if element.local_name().as_ref() == "Relationship" {
                    if let (Some(id), Some(target)) =
                        (attribute(element, "Id"), attribute(element, "Target"))
                    {
                        targets.insert(id, target);
                    }
                }
            }
            Ok(Flow::Continue)
        })?;
    }
    let mut ordered = Vec::new();
    if package.has("ppt/presentation.xml") {
        package.walk("ppt/presentation.xml", cancelled, &mut |event| {
            if let Event::Start(element) | Event::Empty(element) = event {
                if element.local_name().as_ref() == "sldId" {
                    if let Some(target) =
                        prefixed_attribute(element, "id").and_then(|id| targets.get(&id))
                    {
                        let target = target.trim_start_matches('/');
                        let name = if target.starts_with("ppt/") {
                            target.to_string()
                        } else {
                            format!("ppt/{target}")
                        };
                        ordered.push(name);
                    }
                }
            }
            Ok(Flow::Continue)
        })?;
    }
    ordered.retain(|name| !name.contains("..") && package.has(name));
    if !ordered.is_empty() {
        return Ok(ordered);
    }
    let mut numbered: Vec<(u64, String)> = package
        .archive
        .file_names()
        .filter_map(|name| {
            let name = name.ok()?;
            let number = name
                .strip_prefix("ppt/slides/slide")?
                .strip_suffix(".xml")?
                .parse::<u64>()
                .ok()?;
            Some((number, name.to_string()))
        })
        .collect();
    numbered.sort();
    Ok(numbered.into_iter().map(|(_, name)| name).collect())
}

fn read_pptx<R: Read + Seek>(
    package: &mut Package<R>,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<DocumentPreview, DocumentError> {
    let parts = slide_parts(package, cancelled)?;
    if parts.is_empty() {
        return Err(DocumentError::Damaged);
    }
    let total_slides = parts.len();
    let mut slides = Vec::new();
    let mut budget = TextBudget::new(limits);
    let mut pictures = Pictures::new();
    for (index, part) in parts.iter().take(MAX_SLIDES).enumerate() {
        let mut finder = PictureFinder::default();
        let mut found: Vec<String> = Vec::new();
        let mut paragraphs = Vec::new();
        let mut paragraph = String::new();
        let mut in_text = false;
        package.walk(part, cancelled, &mut |event| {
            found.extend(finder.see(event));
            match event {
                Event::Start(element) | Event::Empty(element) => {
                    match element.local_name().as_ref() {
                        "p" => paragraph.clear(),
                        "t" if matches!(event, Event::Start(_)) => in_text = true,
                        "br" => paragraph.push(' '),
                        _ => {}
                    }
                }
                Event::End(element) => match element.local_name().as_ref() {
                    "t" => in_text = false,
                    "p" => {
                        let text = tidy(&paragraph);
                        paragraph.clear();
                        if !text.is_empty() {
                            paragraphs.push(budget.take(&text));
                            if budget.spent() {
                                return Ok(Flow::Stop);
                            }
                        }
                    }
                    _ => {}
                },
                other => {
                    if in_text {
                        push_text_event(other, &mut paragraph);
                    }
                }
            }
            Ok(Flow::Continue)
        })?;
        let mut shown = Vec::new();
        if !found.is_empty() {
            let (folder, file) = part.rsplit_once('/').unwrap_or(("", part));
            let targets = relationships(package, folder, file, cancelled)?;
            for id in found {
                shown.extend(pictures.load(package, targets.get(&id)));
            }
        }
        slides.push(SlidePreview {
            number: index + 1,
            paragraphs,
            pictures: shown,
        });
        if budget.spent() {
            break;
        }
    }
    Ok(DocumentPreview::Slides {
        truncated: budget.truncated || total_slides > slides.len(),
        total_slides,
        slides,
        pictures_left_out: pictures.left_out,
    })
}

fn read_doc<R: Read + Seek>(reader: R, limits: &Limits) -> Result<DocumentPreview, DocumentError> {
    let (parts, truncated) =
        legacy_office::read_doc(reader, limits.max_file_bytes, limits.max_text_chars)?;
    let blocks = parts
        .into_iter()
        .filter_map(|part| {
            let (style, text) = match part {
                WordBlock::Paragraph(text) => (BlockStyle::Paragraph, tidy(&text)),
                WordBlock::Row(cells) => {
                    let cells: Vec<String> = cells.iter().map(|cell| tidy(cell)).collect();
                    (BlockStyle::Row, cells.join(" | "))
                }
            };
            (!text.is_empty()).then(|| TextBlock::text(style, 0, text))
        })
        .collect();
    Ok(DocumentPreview::Text {
        blocks,
        truncated,
        pictures_left_out: 0,
    })
}

fn read_ppt<R: Read + Seek>(
    reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<DocumentPreview, DocumentError> {
    let deck = legacy_office::read_ppt(
        reader,
        limits.max_file_bytes,
        MAX_SLIDES,
        limits.max_text_chars,
        cancelled,
    )?;
    let mut budget = TextBudget::new(limits);
    let mut slides = Vec::new();
    for (index, runs) in deck.slides.iter().enumerate() {
        let mut paragraphs = Vec::new();
        for text in runs.iter().flat_map(|run| run.split('\r')) {
            // `\u{b}` is a line break inside a paragraph; `tidy` turns it into a space.
            let text = tidy(text);
            if !text.is_empty() && !budget.spent() {
                paragraphs.push(budget.take(&text));
            }
        }
        slides.push(SlidePreview {
            number: index + 1,
            paragraphs,
            pictures: Vec::new(),
        });
    }
    Ok(DocumentPreview::Slides {
        truncated: budget.truncated || budget.spent() || deck.total_slides > slides.len(),
        total_slides: deck.total_slides,
        slides,
        pictures_left_out: 0,
    })
}

fn cell_text(cell: &calamine::Data) -> String {
    use calamine::Data;
    let text = match cell {
        Data::Empty => String::new(),
        Data::String(text) | Data::DateTimeIso(text) | Data::DurationIso(text) => text.clone(),
        Data::Int(number) => number.to_string(),
        Data::Float(number) => float_text(*number),
        Data::Bool(value) => if *value { "TRUE" } else { "FALSE" }.into(),
        Data::DateTime(date) => date.as_datetime().map_or_else(
            || float_text(date.as_f64()),
            |moment| {
                if moment.time() == chrono::NaiveTime::MIN {
                    moment.format("%Y-%m-%d").to_string()
                } else {
                    moment.format("%Y-%m-%d %H:%M:%S").to_string()
                }
            },
        ),
        Data::Error(error) => error.to_string(),
    };
    if text.chars().count() > MAX_CELL_CHARS {
        let kept: String = text.chars().take(MAX_CELL_CHARS).collect();
        format!("{kept}…")
    } else {
        text
    }
}

/// A number the way a person would write it: no trailing zeros, no binary noise past ten decimals.
fn float_text(number: f64) -> String {
    if !number.is_finite() {
        return number.to_string();
    }
    if number == number.trunc() && number.abs() < 1e15 {
        return format!("{}", number as i64);
    }
    if number.abs() >= 1e15 || number.abs() < 1e-6 {
        return format!("{number:e}");
    }
    let fixed = format!("{number:.10}");
    fixed
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_string()
}

fn calamine_error<E: std::fmt::Display>(error: E) -> DocumentError {
    if error.to_string().to_ascii_lowercase().contains("password") {
        DocumentError::Encrypted
    } else {
        DocumentError::Damaged
    }
}

fn sheets_of<RS, W>(
    mut workbook: W,
    cancelled: &dyn Fn() -> bool,
) -> Result<DocumentPreview, DocumentError>
where
    RS: Read + Seek,
    W: calamine::Reader<RS>,
    W::Error: std::fmt::Display,
{
    use calamine::SheetVisible;
    let visible: Vec<String> = workbook
        .sheets_metadata()
        .iter()
        .filter(|sheet| sheet.visible == SheetVisible::Visible)
        .map(|sheet| sheet.name.clone())
        .collect();
    let mut sheets = Vec::new();
    for name in visible.iter().take(MAX_SHEETS) {
        if cancelled() {
            return Err(DocumentError::Cancelled);
        }
        let range = workbook.worksheet_range(name).map_err(calamine_error)?;
        let (total_rows, total_columns) = range.get_size();
        let rows = range
            .rows()
            .take(MAX_ROWS)
            .map(|row| row.iter().take(MAX_COLUMNS).map(cell_text).collect())
            .collect();
        sheets.push(SheetPreview {
            name: name.clone(),
            rows,
            total_rows,
            total_columns,
        });
    }
    Ok(DocumentPreview::Sheets {
        sheets,
        total_sheets: visible.len(),
    })
}

fn read_xlsx<R: Read + Seek>(
    mut reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<DocumentPreview, DocumentError> {
    // calamine reads whole parts into memory, so the declared sizes are checked first.
    check_archive(&mut reader, limits)?;
    let workbook = calamine::Xlsx::new(BufReader::new(reader)).map_err(calamine_error)?;
    sheets_of(workbook, cancelled)
}

fn read_xls<R: Read + Seek>(
    mut reader: R,
    cancelled: &dyn Fn() -> bool,
) -> Result<DocumentPreview, DocumentError> {
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| DocumentError::Damaged)?;
    let workbook = calamine::Xls::new(BufReader::new(reader)).map_err(calamine_error)?;
    sheets_of(workbook, cancelled)
}

/// Reads one Office file into its preview. `cancelled` turns true when a newer request replaced this one.
pub fn read_document<R: Read + Seek>(
    format: DocumentFormat,
    mut reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<DocumentPreview, DocumentError> {
    let length = reader
        .seek(SeekFrom::End(0))
        .map_err(|_| DocumentError::Damaged)?;
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| DocumentError::Damaged)?;
    if length > limits.max_file_bytes {
        return Err(DocumentError::FileTooLarge);
    }
    match format {
        DocumentFormat::LegacyDoc => read_doc(reader, limits),
        DocumentFormat::LegacyPpt => read_ppt(reader, limits, cancelled),
        DocumentFormat::Docx => read_docx(&mut Package::open(reader, limits)?, limits, cancelled),
        DocumentFormat::Pptx => read_pptx(&mut Package::open(reader, limits)?, limits, cancelled),
        DocumentFormat::Xlsx => read_xlsx(reader, limits, cancelled),
        DocumentFormat::Xls => read_xls(reader, cancelled),
    }
}

#[cfg(test)]
#[path = "document_preview_tests.rs"]
mod tests;
