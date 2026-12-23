use super::*;
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

fn never() -> bool {
    false
}

fn zip_of(parts: &[(&str, &str)]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for (name, body) in parts {
        writer.start_file(*name, options).unwrap();
        writer.write_all(body.as_bytes()).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

fn read(format: DocumentFormat, bytes: &[u8]) -> Result<DocumentPreview, DocumentError> {
    read_with(format, bytes, &Limits::default())
}

fn read_with(
    format: DocumentFormat,
    bytes: &[u8],
    limits: &Limits,
) -> Result<DocumentPreview, DocumentError> {
    read_document(format, Cursor::new(bytes.to_vec()), limits, &never)
}

const W: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"";

fn docx(body: &str) -> Vec<u8> {
    zip_of(&[(
        "word/document.xml",
        &format!("<?xml version=\"1.0\"?><w:document {W}><w:body>{body}</w:body></w:document>"),
    )])
}

fn paragraph(text: &str) -> String {
    format!("<w:p><w:r><w:t>{text}</w:t></w:r></w:p>")
}

fn blocks(preview: DocumentPreview) -> Vec<(BlockStyle, u8, String)> {
    match preview {
        DocumentPreview::Text { blocks, .. } => blocks
            .into_iter()
            .map(|b| (b.style, b.level, b.text))
            .collect(),
        other => panic!("not a text preview: {other:?}"),
    }
}

#[test]
fn formats_follow_the_extension_and_leave_pdf_to_the_viewer() {
    assert_eq!(
        DocumentFormat::from_extension("DOCX"),
        Some(DocumentFormat::Docx)
    );
    assert_eq!(
        DocumentFormat::from_extension("xlsx"),
        Some(DocumentFormat::Xlsx)
    );
    assert_eq!(
        DocumentFormat::from_extension("Xls"),
        Some(DocumentFormat::Xls)
    );
    assert_eq!(
        DocumentFormat::from_extension("pptx"),
        Some(DocumentFormat::Pptx)
    );
    assert_eq!(
        DocumentFormat::from_extension("doc"),
        Some(DocumentFormat::LegacyDoc)
    );
    assert_eq!(
        DocumentFormat::from_extension("ppt"),
        Some(DocumentFormat::LegacyPpt)
    );
    assert_eq!(DocumentFormat::from_extension("pdf"), None);
    assert_eq!(DocumentFormat::from_extension("odt"), None);
}

#[test]
fn docx_reads_headings_paragraphs_entities_and_tabs() {
    let body = format!(
        "{}{}{}{}",
        "<w:p><w:pPr><w:pStyle w:val=\"Heading1\"/></w:pPr><w:r><w:t>Report</w:t></w:r></w:p>",
        "<w:p><w:r><w:t>Tom &amp; Jerry, caf&#233; &lt;3</w:t></w:r><w:r><w:tab/><w:t xml:space=\"preserve\">after tab</w:t></w:r></w:p>",
        "<w:p><w:pPr><w:pStyle w:val=\"Title\"/></w:pPr><w:r><w:t>Cover</w:t></w:r></w:p>",
        "<w:p><w:r><w:t>   </w:t></w:r></w:p><w:p/>"
    );
    assert_eq!(
        blocks(read(DocumentFormat::Docx, &docx(&body)).unwrap()),
        vec![
            (BlockStyle::Heading, 1, "Report".to_string()),
            (
                BlockStyle::Paragraph,
                0,
                "Tom & Jerry, café <3 after tab".to_string()
            ),
            (BlockStyle::Heading, 1, "Cover".to_string()),
        ]
    );
}

#[test]
fn docx_headings_come_from_style_names_and_outline_levels() {
    let heading = |style: &str| {
        format!("<w:p><w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr><w:r><w:t>x</w:t></w:r></w:p>")
    };
    let outline = "<w:p><w:pPr><w:outlineLvl w:val=\"2\"/></w:pPr><w:r><w:t>y</w:t></w:r></w:p><w:p><w:pPr><w:outlineLvl w:val=\"9\"/></w:pPr><w:r><w:t>z</w:t></w:r></w:p>";
    let body = format!(
        "{}{}{}{}{outline}",
        heading("Heading2"),
        heading("heading 3"),
        heading("Subtitle"),
        heading("Normal")
    );
    assert_eq!(
        blocks(read(DocumentFormat::Docx, &docx(&body)).unwrap())
            .iter()
            .map(|b| (b.0, b.1))
            .collect::<Vec<_>>(),
        vec![
            (BlockStyle::Heading, 2),
            (BlockStyle::Heading, 3),
            (BlockStyle::Heading, 2),
            (BlockStyle::Paragraph, 0),
            (BlockStyle::Heading, 3),
            (BlockStyle::Paragraph, 0),
        ]
    );
}

#[test]
fn docx_tables_become_rows_and_nested_tables_read_as_text_of_their_cell() {
    let cell = |text: &str| format!("<w:tc>{}</w:tc>", paragraph(text));
    let nested = format!(
        "<w:tc><w:tbl><w:tr>{}{}</w:tr></w:tbl></w:tc>",
        cell("n1"),
        cell("n2")
    );
    let body = format!(
        "{}<w:tbl><w:tr>{}{}</w:tr><w:tr>{}{nested}</w:tr><w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>{}",
        paragraph("before"),
        cell("Item"),
        cell("Price"),
        cell("Gear"),
        paragraph("after")
    );
    assert_eq!(
        blocks(read(DocumentFormat::Docx, &docx(&body)).unwrap()),
        vec![
            (BlockStyle::Paragraph, 0, "before".to_string()),
            (BlockStyle::Row, 0, "Item | Price".to_string()),
            (BlockStyle::Row, 0, "Gear | n1 | n2".to_string()),
            (BlockStyle::Paragraph, 0, "after".to_string()),
        ]
    );
}

#[test]
fn docx_skips_deleted_text_and_field_instructions() {
    let body = "<w:p><w:r><w:t>kept </w:t></w:r><w:del><w:r><w:delText>removed</w:delText></w:r></w:del><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:t>text</w:t></w:r></w:p>";
    assert_eq!(
        blocks(read(DocumentFormat::Docx, &docx(body)).unwrap()),
        vec![(BlockStyle::Paragraph, 0, "kept text".to_string())]
    );
}

#[test]
fn docx_stops_at_the_character_budget_and_says_so() {
    let body: String = (0..50)
        .map(|n| paragraph(&format!("paragraph number {n:02} is here")))
        .collect();
    let limits = Limits {
        max_text_chars: 100,
        ..Limits::default()
    };
    let DocumentPreview::Text {
        blocks, truncated, ..
    } = read_with(DocumentFormat::Docx, &docx(&body), &limits).unwrap()
    else {
        panic!("not text");
    };
    assert!(truncated);
    let total: usize = blocks.iter().map(|block| block.text.chars().count()).sum();
    assert_eq!(total, 100);
    assert!(blocks.len() < 50);
    // A document inside the budget is not marked truncated.
    let DocumentPreview::Text { truncated, .. } =
        read(DocumentFormat::Docx, &docx(&paragraph("short"))).unwrap()
    else {
        panic!("not text");
    };
    assert!(!truncated);
}

#[test]
fn a_part_with_a_doctype_is_refused_and_no_entity_is_expanded() {
    let xml = format!(
        "<?xml version=\"1.0\"?><!DOCTYPE d [<!ENTITY x \"expanded\">]><w:document {W}><w:body>{}</w:body></w:document>",
        paragraph("&x;")
    );
    let bytes = zip_of(&[("word/document.xml", &xml)]);
    assert_eq!(
        read(DocumentFormat::Docx, &bytes),
        Err(DocumentError::Unsupported(
            "an XML document type declaration"
        ))
    );
}

#[test]
fn files_that_are_not_what_their_name_says_are_refused_with_a_reason() {
    // Not a zip at all.
    assert_eq!(
        read(DocumentFormat::Docx, b"just text"),
        Err(DocumentError::Damaged)
    );
    assert_eq!(
        read(DocumentFormat::Xlsx, b"just text"),
        Err(DocumentError::Damaged)
    );
    // A zip without the main part.
    assert_eq!(
        read(DocumentFormat::Docx, &zip_of(&[("other.xml", "<a/>")])),
        Err(DocumentError::Damaged)
    );
    assert_eq!(
        read(DocumentFormat::Pptx, &zip_of(&[("other.xml", "<a/>")])),
        Err(DocumentError::Damaged)
    );
    // Truncated archive.
    let whole = docx(&paragraph("x"));
    assert_eq!(
        read(DocumentFormat::Docx, &whole[..whole.len() / 2]),
        Err(DocumentError::Damaged)
    );
    // Broken XML in the main part.
    let broken = zip_of(&[("word/document.xml", "<w:document><w:p></w:document>")]);
    assert_eq!(
        read(DocumentFormat::Docx, &broken),
        Err(DocumentError::Damaged)
    );
}

#[test]
fn a_password_protected_file_is_an_ole_container_and_is_named_as_such() {
    let mut ole = OLE_MAGIC.to_vec();
    ole.extend_from_slice(&[0u8; 512]);
    for format in [
        DocumentFormat::Docx,
        DocumentFormat::Xlsx,
        DocumentFormat::Pptx,
    ] {
        assert_eq!(
            read(format, &ole),
            Err(DocumentError::Encrypted),
            "{format:?}"
        );
    }
}

#[test]
fn archive_limits_are_checked_before_anything_is_unpacked() {
    let big = docx(&paragraph(&"x".repeat(10_000)));
    let small = Limits {
        max_unpacked: 1_000,
        ..Limits::default()
    };
    assert_eq!(
        read_with(DocumentFormat::Docx, &big, &small),
        Err(DocumentError::UnpackedTooLarge)
    );
    let few = Limits {
        max_entries: 2,
        ..Limits::default()
    };
    let many = zip_of(&[("word/document.xml", "<a/>"), ("b", "x"), ("c", "x")]);
    assert_eq!(
        read_with(DocumentFormat::Docx, &many, &few),
        Err(DocumentError::TooManyEntries)
    );
    let tiny = Limits {
        max_file_bytes: 10,
        ..Limits::default()
    };
    assert_eq!(
        read_with(DocumentFormat::Docx, &big, &tiny),
        Err(DocumentError::FileTooLarge)
    );
    assert_eq!(
        read_with(DocumentFormat::LegacyDoc, &big, &tiny),
        Err(DocumentError::FileTooLarge)
    );
}

#[test]
fn a_part_that_unpacks_past_its_declared_size_is_stopped_by_the_running_budget() {
    // Declared sizes are within the limit; the real read is what the budget counts.
    let body: String = (0..400).map(|n| paragraph(&format!("row {n}"))).collect();
    let bytes = docx(&body);
    let limits = Limits {
        max_unpacked: 2_000,
        ..Limits::default()
    };
    assert_eq!(
        read_with(DocumentFormat::Docx, &bytes, &limits),
        Err(DocumentError::UnpackedTooLarge)
    );
}

/// Rewrites the uncompressed size that the headers of a one-entry zip state, leaving the data as it is.
fn understate_size(mut bytes: Vec<u8>, size: u32) -> Vec<u8> {
    let central = bytes
        .windows(4)
        .rposition(|window| window == [0x50, 0x4b, 0x01, 0x02])
        .expect("a central directory header");
    assert_eq!(bytes[..4], [0x50, 0x4b, 0x03, 0x04]);
    bytes[22..26].copy_from_slice(&size.to_le_bytes());
    bytes[central + 24..central + 28].copy_from_slice(&size.to_le_bytes());
    bytes
}

#[test]
fn a_part_whose_headers_understate_its_size_is_refused_not_read_past_the_declared_size() {
    // The zip reader stops at the declared size, so the up-front check on declared sizes bounds what is unpacked even
    // when a header lies; the running budget behind it is a second line.
    let bytes = understate_size(docx(&paragraph(&"a".repeat(300_000))), 100);
    let limits = Limits {
        max_unpacked: 50_000,
        ..Limits::default()
    };
    assert_eq!(
        read_with(DocumentFormat::Docx, &bytes, &limits),
        Err(DocumentError::Damaged)
    );
    assert_eq!(
        read(DocumentFormat::Docx, &bytes),
        Err(DocumentError::Damaged)
    );
}

#[test]
fn a_newer_request_stops_a_read() {
    let body: String = (0..2_000)
        .map(|n| paragraph(&format!("line {n}")))
        .collect();
    let bytes = docx(&body);
    assert_eq!(
        read_document(
            DocumentFormat::Docx,
            Cursor::new(bytes),
            &Limits::default(),
            &|| true
        ),
        Err(DocumentError::Cancelled)
    );
}

const P: &str = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";

fn slide(paragraphs: &[&str]) -> String {
    let body: String = paragraphs
        .iter()
        .map(|text| format!("<a:p><a:r><a:t>{text}</a:t></a:r></a:p>"))
        .collect();
    format!("<?xml version=\"1.0\"?><p:sld {P}><p:cSld><p:spTree><p:sp><p:txBody>{body}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>")
}

fn pptx_in_order() -> Vec<u8> {
    // slide2.xml is first in the deck, then slide10.xml, then slide1.xml.
    let presentation = format!(
        "<?xml version=\"1.0\"?><p:presentation {P}><p:sldIdLst><p:sldId id=\"256\" r:id=\"rId7\"/><p:sldId id=\"257\" r:id=\"rId9\"/><p:sldId id=\"258\" r:id=\"rId8\"/></p:sldIdLst></p:presentation>"
    );
    let rels = "<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId8\" Type=\"x\" Target=\"slides/slide1.xml\"/><Relationship Id=\"rId7\" Type=\"x\" Target=\"slides/slide2.xml\"/><Relationship Id=\"rId9\" Type=\"x\" Target=\"slides/slide10.xml\"/></Relationships>";
    zip_of(&[
        ("ppt/presentation.xml", &presentation),
        ("ppt/_rels/presentation.xml.rels", rels),
        ("ppt/slides/slide1.xml", &slide(&["Last"])),
        (
            "ppt/slides/slide2.xml",
            &slide(&["Opening", "Tom &amp; Jerry"]),
        ),
        ("ppt/slides/slide10.xml", &slide(&["Middle"])),
    ])
}

fn slides(preview: DocumentPreview) -> (Vec<(usize, Vec<String>)>, usize, bool) {
    match preview {
        DocumentPreview::Slides {
            slides,
            total_slides,
            truncated,
            ..
        } => (
            slides
                .into_iter()
                .map(|s| (s.number, s.paragraphs))
                .collect(),
            total_slides,
            truncated,
        ),
        other => panic!("not slides: {other:?}"),
    }
}

#[test]
fn pptx_slides_follow_the_deck_order_not_the_file_names() {
    let (slides, total, truncated) = slides(read(DocumentFormat::Pptx, &pptx_in_order()).unwrap());
    assert_eq!(
        slides,
        vec![
            (1, vec!["Opening".to_string(), "Tom & Jerry".to_string()]),
            (2, vec!["Middle".to_string()]),
            (3, vec!["Last".to_string()]),
        ]
    );
    assert_eq!((total, truncated), (3, false));
}

#[test]
fn pptx_without_a_readable_deck_order_falls_back_to_slide_numbers() {
    let bytes = zip_of(&[
        ("ppt/slides/slide10.xml", &slide(&["ten"])),
        ("ppt/slides/slide2.xml", &slide(&["two"])),
        ("ppt/slides/slide1.xml", &slide(&["one"])),
    ]);
    let (slides, total, _) = slides(read(DocumentFormat::Pptx, &bytes).unwrap());
    assert_eq!(
        slides.iter().map(|s| s.1[0].as_str()).collect::<Vec<_>>(),
        vec!["one", "two", "ten"]
    );
    assert_eq!(total, 3);
}

#[test]
fn pptx_never_follows_a_slide_path_out_of_the_package() {
    let presentation = format!("<?xml version=\"1.0\"?><p:presentation {P}><p:sldIdLst><p:sldId id=\"1\" r:id=\"rId1\"/></p:sldIdLst></p:presentation>");
    let rels = "<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"x\" Target=\"../../etc/passwd\"/></Relationships>";
    let bytes = zip_of(&[
        ("ppt/presentation.xml", &presentation),
        ("ppt/_rels/presentation.xml.rels", rels),
        ("ppt/slides/slide1.xml", &slide(&["fallback"])),
    ]);
    let (slides, _, _) = slides(read(DocumentFormat::Pptx, &bytes).unwrap());
    assert_eq!(slides[0].1, vec!["fallback".to_string()]);
}

#[test]
fn pptx_stops_at_the_character_budget_and_counts_every_slide() {
    let many: Vec<(String, String)> = (1..=30)
        .map(|n| {
            (
                format!("ppt/slides/slide{n}.xml"),
                slide(&[&format!("slide {n} text here")]),
            )
        })
        .collect();
    let parts: Vec<(&str, &str)> = many.iter().map(|(n, b)| (n.as_str(), b.as_str())).collect();
    let limits = Limits {
        max_text_chars: 50,
        ..Limits::default()
    };
    let (slides, total, truncated) =
        slides(read_with(DocumentFormat::Pptx, &zip_of(&parts), &limits).unwrap());
    assert_eq!(total, 30);
    assert!(truncated);
    assert!(slides.len() < 30);
}

fn xlsx(sheets: &[(&str, &str, &str)], styles: bool) -> Vec<u8> {
    let sheet_tags: String = sheets
        .iter()
        .enumerate()
        .map(|(i, (name, state, _))| {
            format!(
                "<sheet name=\"{name}\" sheetId=\"{}\" r:id=\"rId{}\"{state}/>",
                i + 1,
                i + 1
            )
        })
        .collect();
    let workbook = format!("<?xml version=\"1.0\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>{sheet_tags}</sheets></workbook>");
    let rels: String = (1..=sheets.len())
        .map(|i| format!("<Relationship Id=\"rId{i}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{i}.xml\"/>"))
        .collect();
    let rels = format!("<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{rels}{}</Relationships>",
        if styles { "<Relationship Id=\"rIdS\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>" } else { "" });
    let styles_xml = "<?xml version=\"1.0\"?><styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><cellXfs count=\"2\"><xf numFmtId=\"0\"/><xf numFmtId=\"14\" applyNumberFormat=\"1\"/></cellXfs></styleSheet>";
    let sheet_xml: Vec<String> = sheets
        .iter()
        .map(|(_, _, rows)| format!("<?xml version=\"1.0\"?><worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>{rows}</sheetData></worksheet>"))
        .collect();
    let names: Vec<String> = (1..=sheets.len())
        .map(|i| format!("xl/worksheets/sheet{i}.xml"))
        .collect();
    let mut parts: Vec<(&str, &str)> = vec![
        ("[Content_Types].xml", "<?xml version=\"1.0\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>"),
        ("_rels/.rels", "<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>"),
        ("xl/workbook.xml", &workbook),
        ("xl/_rels/workbook.xml.rels", &rels),
    ];
    if styles {
        parts.push(("xl/styles.xml", styles_xml));
    }
    for (name, xml) in names.iter().zip(&sheet_xml) {
        parts.push((name, xml));
    }
    zip_of(&parts)
}

fn text_cell(reference: &str, text: &str) -> String {
    format!("<c r=\"{reference}\" t=\"inlineStr\"><is><t>{text}</t></is></c>")
}

fn sheets_of(preview: DocumentPreview) -> (Vec<SheetPreview>, usize) {
    match preview {
        DocumentPreview::Sheets {
            sheets,
            total_sheets,
        } => (sheets, total_sheets),
        other => panic!("not sheets: {other:?}"),
    }
}

#[test]
fn xlsx_reads_text_numbers_booleans_dates_and_skips_hidden_sheets() {
    let first = format!(
        "<row r=\"1\">{}{}{}</row><row r=\"2\">{}<c r=\"B2\"><v>12.5</v></c><c r=\"C2\" s=\"1\"><v>46000</v></c><c r=\"D2\" t=\"b\"><v>1</v></c></row><row r=\"3\">{}<c r=\"B3\"><v>3</v></c></row>",
        text_cell("A1", "Item"), text_cell("B1", "Price"), text_cell("C1", "Added"),
        text_cell("A2", "Cat &amp; Fox"),
        text_cell("A3", "Gear")
    );
    let bytes = xlsx(
        &[
            ("Prices", "", &first),
            (
                "Secret",
                " state=\"hidden\"",
                "<row r=\"1\"><c r=\"A1\"><v>1</v></c></row>",
            ),
            (
                "Notes",
                "",
                &format!("<row r=\"1\">{}</row>", text_cell("A1", "second")),
            ),
        ],
        true,
    );
    let (sheets, total) =
        sheets_of(read(DocumentFormat::Xlsx, &bytes).unwrap_or_else(|e| panic!("{e:?}")));
    assert_eq!(total, 2);
    assert_eq!(
        sheets.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(),
        vec!["Prices", "Notes"]
    );
    assert_eq!(
        sheets[0].rows,
        vec![
            vec!["Item", "Price", "Added", ""],
            vec!["Cat & Fox", "12.5", "2025-12-09", "TRUE"],
            vec!["Gear", "3", "", ""],
        ]
    );
    assert_eq!((sheets[0].total_rows, sheets[0].total_columns), (3, 4));
    assert_eq!(sheets[1].rows, vec![vec!["second"]]);
}

#[test]
fn xlsx_keeps_only_the_first_rows_columns_sheets_and_cell_text() {
    let wide: String = (0..60)
        .map(|c| format!("<c r=\"{}1\"><v>{c}</v></c>", column_name(c)))
        .collect();
    let rows: String = (1..=250)
        .map(|r| format!("<row r=\"{r}\"><c r=\"A{r}\"><v>{r}</v></c></row>"))
        .collect();
    let long = format!("<row r=\"1\">{}</row>", text_cell("A1", &"y".repeat(600)));
    let sheets: Vec<(String, String)> = (1..=7)
        .map(|n| {
            (
                format!("S{n}"),
                format!("<row r=\"1\"><c r=\"A1\"><v>{n}</v></c></row>"),
            )
        })
        .collect();
    let mut all: Vec<(&str, &str, &str)> = vec![
        ("Wide", "", &wide),
        ("Tall", "", &rows),
        ("Long", "", &long),
    ];
    all.extend(sheets.iter().map(|(n, b)| (n.as_str(), "", b.as_str())));
    let (sheets, total) = sheets_of(read(DocumentFormat::Xlsx, &xlsx(&all, false)).unwrap());
    assert_eq!((total, sheets.len()), (10, 5));
    assert_eq!((sheets[0].rows[0].len(), sheets[0].total_columns), (50, 60));
    assert_eq!((sheets[1].rows.len(), sheets[1].total_rows), (200, 250));
    let cell = &sheets[2].rows[0][0];
    assert_eq!(cell.chars().count(), 501);
    assert!(cell.ends_with('…'));
}

#[test]
fn xlsx_declared_sizes_are_limited_before_the_workbook_is_loaded() {
    let rows: String = (1..=500)
        .map(|r| format!("<row r=\"{r}\"><c r=\"A{r}\"><v>{r}</v></c></row>"))
        .collect();
    let bytes = xlsx(&[("Big", "", &rows)], false);
    let limits = Limits {
        max_unpacked: 1_000,
        ..Limits::default()
    };
    assert_eq!(
        read_with(DocumentFormat::Xlsx, &bytes, &limits),
        Err(DocumentError::UnpackedTooLarge)
    );
}

fn column_name(index: usize) -> String {
    let mut name = String::new();
    let mut n = index + 1;
    while n > 0 {
        name.insert(0, (b'A' + ((n - 1) % 26) as u8) as char);
        n = (n - 1) / 26;
    }
    name
}

#[test]
fn xls_reads_every_visible_sheet_of_a_real_binary_workbook() {
    let bytes = include_bytes!("../tests/fixtures/sample.xls");
    let (sheets, total) = sheets_of(read(DocumentFormat::Xls, bytes).unwrap());
    assert_eq!(total, 2);
    assert_eq!(
        sheets.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(),
        vec!["Prices", "Notes"]
    );
    assert_eq!(
        sheets[0].rows,
        vec![
            vec!["Item", "Price", "Added"],
            vec!["Gear", "12.5", "2026-12-14"],
            vec!["Cat & Fox", "3", ""],
        ]
    );
    assert_eq!(sheets[1].rows, vec![vec!["second sheet"]]);
}

#[test]
fn xls_that_is_not_a_workbook_is_refused() {
    assert_eq!(
        read(DocumentFormat::Xls, b"not an xls"),
        Err(DocumentError::Damaged)
    );
    let bytes = include_bytes!("../tests/fixtures/sample.xls");
    assert_eq!(
        read(DocumentFormat::Xls, &bytes[..bytes.len() / 3]),
        Err(DocumentError::Damaged)
    );
}

/// `sample.doc` was written by macOS `textutil` from a small HTML page.
#[test]
fn doc_reads_a_real_word_97_file() {
    let bytes = include_bytes!("../tests/fixtures/sample.doc");
    assert_eq!(
        blocks(read(DocumentFormat::LegacyDoc, bytes).unwrap()),
        [
            (BlockStyle::Paragraph, "Gear box — spec"),
            (
                BlockStyle::Paragraph,
                "First “quoted” paragraph with a link."
            ),
            (BlockStyle::Paragraph, "Số lượng 齿轮 😀"),
            (BlockStyle::Row, "Part | Count"),
            (BlockStyle::Row, "Gear | 4"),
            (BlockStyle::Paragraph, "Last line"),
        ]
        .map(|(style, text)| (style, 0, text.to_string()))
    );
    for format in [DocumentFormat::LegacyDoc, DocumentFormat::LegacyPpt] {
        assert_eq!(
            read(format, b"\xD0\xCF\x11\xE0anything").unwrap_err(),
            DocumentError::Damaged
        );
    }
    // A workbook under the wrong name.
    let workbook = include_bytes!("../tests/fixtures/sample.xls");
    assert_eq!(
        read(DocumentFormat::LegacyPpt, workbook).unwrap_err(),
        DocumentError::Damaged
    );
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";
const JPEG: &[u8] = b"\xFF\xD8\xFFrest";

fn rels(items: &[(&str, &str, bool)]) -> String {
    let items: String = items
        .iter()
        .map(|(id, target, external)| {
            let mode = if *external {
                " TargetMode=\"External\""
            } else {
                ""
            };
            format!("<Relationship Id=\"{id}\" Type=\"image\" Target=\"{target}\"{mode}/>")
        })
        .collect();
    format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{items}</Relationships>")
}

fn zip_bytes(parts: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in parts {
        writer
            .start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        std::io::Write::write_all(&mut writer, bytes).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

fn drawing(id: &str) -> String {
    format!("<w:r><w:drawing><a:blip r:embed=\"{id}\"/></w:drawing></w:r>")
}

/// A document over `body`, its relationships and the picture parts.
fn docx_with_pictures(body: &str, rels: &str, parts: &[(&str, &[u8])]) -> Vec<u8> {
    let document = format!("<w:document xmlns:w=\"w\" xmlns:a=\"a\" xmlns:r=\"r\" xmlns:v=\"v\" xmlns:mc=\"mc\"><w:body>{body}</w:body></w:document>");
    let mut all: Vec<(&str, &[u8])> = vec![
        ("word/document.xml", document.as_bytes()),
        ("word/_rels/document.xml.rels", rels.as_bytes()),
    ];
    all.extend_from_slice(parts);
    zip_bytes(&all)
}

/// Each block's text, or its picture.
fn shown(preview: DocumentPreview) -> (Vec<String>, usize) {
    let DocumentPreview::Text {
        blocks,
        pictures_left_out,
        ..
    } = preview
    else {
        panic!("not a text preview");
    };
    let shown = blocks
        .into_iter()
        .map(|block| {
            assert_eq!(block.style == BlockStyle::Picture, block.picture.is_some());
            block.picture.unwrap_or(block.text)
        })
        .collect();
    (shown, pictures_left_out)
}

#[test]
fn docx_pictures_follow_the_paragraph_or_row_they_are_in() {
    let body = format!(
        "{}<w:p>{}<w:r><w:t>Caption</w:t></w:r></w:p><w:p>{}</w:p><w:tbl><w:tr><w:tc><w:p>{}</w:p>{}</w:tc></w:tr></w:tbl>{}",
        paragraph("Before"), drawing("rId1"), drawing("rId2"), drawing("rId1"), paragraph("Cell"), paragraph("After"),
    );
    let bytes = docx_with_pictures(
        &body,
        &rels(&[
            ("rId1", "media/a.png", false),
            ("rId2", "/word/media/b.bin", false),
        ]),
        &[("word/media/a.png", PNG), ("word/media/b.bin", JPEG)],
    );
    let (png, jpeg) = (data_url("image/png", PNG), data_url("image/jpeg", JPEG));
    assert_eq!(
        shown(read(DocumentFormat::Docx, &bytes).unwrap()),
        (
            vec![
                "Before".into(),
                "Caption".into(),
                png.clone(),
                jpeg,
                "Cell".into(),
                png,
                "After".into()
            ],
            0
        )
    );
}

#[test]
fn docx_counts_pictures_it_leaves_out_and_skips_the_second_form_of_a_drawing() {
    let body = format!(
        "<w:p>{}{}{}{}<w:r><w:drawing><a:blip r:link=\"rId3\"/></w:drawing></w:r><mc:AlternateContent><mc:Choice>{}</mc:Choice><mc:Fallback><w:pict><v:imagedata r:id=\"rId1\"/></w:pict></mc:Fallback></mc:AlternateContent><w:pict><v:imagedata r:id=\"rId1\"/></w:pict></w:p>",
        drawing("rId2"), drawing("rId3"), drawing("rId4"), drawing("rId9"), drawing("rId1"),
    );
    let bytes = docx_with_pictures(
        &body,
        &rels(&[
            ("rId1", "media/a.png", false),
            ("rId2", "media/chart.emf", false),
            ("rId3", "https://example.com/a.png", true),
            ("rId4", "../../secret.png", false),
        ]),
        &[
            ("word/media/a.png", PNG),
            ("word/media/chart.emf", b"\x01\0\0\0"),
            ("secret.png", PNG),
        ],
    );
    let png = data_url("image/png", PNG);
    // Left out: the metafile, the two linked ones, the path out of the package and the unknown ID.
    assert_eq!(
        shown(read(DocumentFormat::Docx, &bytes).unwrap()),
        (vec![png.clone(), png], 5)
    );
}

#[test]
fn pictures_stop_at_their_count_and_size_without_losing_text() {
    let body: String = (0..MAX_PICTURES + 3)
        .map(|index| {
            format!(
                "<w:p>{}<w:r><w:t>{index}</w:t></w:r></w:p>",
                drawing("rId1")
            )
        })
        .collect();
    let targets = rels(&[("rId1", "media/a.png", false)]);
    let bytes = docx_with_pictures(&body, &targets, &[("word/media/a.png", PNG)]);
    let (blocks, left_out) = shown(read(DocumentFormat::Docx, &bytes).unwrap());
    assert_eq!((blocks.len(), left_out), (2 * MAX_PICTURES + 3, 3));

    let mut large = PNG.to_vec();
    large.resize(MAX_PICTURE_BYTES as usize * 2 / 3, 0);
    let body = format!(
        "<w:p>{}{}</w:p>{}",
        drawing("rId1"),
        drawing("rId1"),
        paragraph("End")
    );
    let bytes = docx_with_pictures(&body, &targets, &[("word/media/a.png", &large)]);
    let (blocks, left_out) = shown(read(DocumentFormat::Docx, &bytes).unwrap());
    assert_eq!((blocks.len(), left_out), (2, 1));
    assert_eq!(blocks[1], "End");
}

#[test]
fn pptx_pictures_stay_on_their_slide() {
    let presentation = format!("<p:presentation {P}><p:sldIdLst><p:sldId id=\"1\" r:id=\"rId1\"/><p:sldId id=\"2\" r:id=\"rId2\"/></p:sldIdLst></p:presentation>");
    let deck = rels(&[
        ("rId1", "slides/slide1.xml", false),
        ("rId2", "slides/slide2.xml", false),
    ]);
    let with_picture = format!("<p:sld {P}><p:cSld><p:spTree><p:pic><p:blipFill><a:blip r:embed=\"rId5\"/></p:blipFill></p:pic></p:spTree></p:cSld></p:sld>");
    let bytes = zip_bytes(&[
        ("ppt/presentation.xml", presentation.as_bytes()),
        ("ppt/_rels/presentation.xml.rels", deck.as_bytes()),
        ("ppt/slides/slide1.xml", slide(&["Words"]).as_bytes()),
        ("ppt/slides/slide2.xml", with_picture.as_bytes()),
        (
            "ppt/slides/_rels/slide2.xml.rels",
            rels(&[("rId5", "../media/a.png", false)]).as_bytes(),
        ),
        ("ppt/media/a.png", PNG),
    ]);
    let DocumentPreview::Slides {
        slides,
        pictures_left_out,
        ..
    } = read(DocumentFormat::Pptx, &bytes).unwrap()
    else {
        panic!("not slides");
    };
    assert_eq!(slides[0].pictures, Vec::<String>::new());
    assert_eq!(slides[1].pictures, [data_url("image/png", PNG)]);
    assert_eq!(pictures_left_out, 0);
}

#[test]
fn float_text_reads_like_a_person_would_write_it() {
    assert_eq!(float_text(3.0), "3");
    assert_eq!(float_text(-0.0), "0");
    assert_eq!(float_text(12.5), "12.5");
    assert_eq!(float_text(0.1 + 0.2), "0.3");
    assert_eq!(float_text(1.0 / 3.0), "0.3333333333");
    assert_eq!(float_text(1e20), "1e20");
    assert_eq!(float_text(2.5e-9), "2.5e-9");
    assert_eq!(float_text(f64::INFINITY), "inf");
}

#[test]
fn previews_serialize_with_a_kind_tag_and_camel_case_fields() {
    let text = serde_json::to_value(DocumentPreview::Text {
        blocks: vec![
            TextBlock::text(BlockStyle::Heading, 2, "H".into()),
            TextBlock {
                picture: Some("data:x".into()),
                ..TextBlock::text(BlockStyle::Picture, 0, String::new())
            },
        ],
        truncated: false,
        pictures_left_out: 2,
    })
    .unwrap();
    assert_eq!(
        text,
        serde_json::json!({ "kind": "text", "blocks": [{ "style": "heading", "level": 2, "text": "H" }, { "style": "picture", "level": 0, "text": "", "picture": "data:x" }], "truncated": false, "picturesLeftOut": 2 })
    );
    let sheets = serde_json::to_value(DocumentPreview::Sheets {
        sheets: vec![SheetPreview {
            name: "S".into(),
            rows: vec![vec!["a".into()]],
            total_rows: 9,
            total_columns: 4,
        }],
        total_sheets: 3,
    })
    .unwrap();
    assert_eq!(
        sheets,
        serde_json::json!({ "kind": "sheets", "sheets": [{ "name": "S", "rows": [["a"]], "totalRows": 9, "totalColumns": 4 }], "totalSheets": 3 })
    );
    let slides = serde_json::to_value(DocumentPreview::Slides {
        slides: vec![SlidePreview {
            number: 1,
            paragraphs: vec!["p".into()],
            pictures: vec!["data:x".into()],
        }],
        total_slides: 5,
        truncated: true,
        pictures_left_out: 0,
    })
    .unwrap();
    assert_eq!(
        slides,
        serde_json::json!({ "kind": "slides", "slides": [{ "number": 1, "paragraphs": ["p"], "pictures": ["data:x"] }], "totalSlides": 5, "truncated": true, "picturesLeftOut": 0 })
    );
}

#[test]
fn error_messages_name_the_limit_and_never_a_path() {
    assert_eq!(
        DocumentError::FileTooLarge.message(),
        "File is larger than the 32 MiB preview limit."
    );
    assert_eq!(
        DocumentError::UnpackedTooLarge.message(),
        "File unpacks to more than 128 MiB, the preview limit."
    );
    assert_eq!(
        DocumentError::TooManyEntries.message(),
        "File has more than 10000 parts, the preview limit."
    );
    assert!(DocumentError::Encrypted
        .message()
        .contains("password-protected"));
    assert_eq!(
        DocumentError::Unsupported("an XML document type declaration").message(),
        "This file uses an XML document type declaration, which the preview doesn't support."
    );
}

/// Opt-in check against real files: `TAM_DOC_SAMPLES=/path/to/files cargo test --release sample_corpus -- --ignored --nocapture`
/// reads every .docx, .xlsx, .xls, .pptx, .doc and .ppt below the folder (nothing is written there) and prints each
/// outcome. With `TAM_DOC_OUT=/some/folder` each preview is also written there as JSON, named after its file.
#[test]
#[ignore = "needs TAM_DOC_SAMPLES"]
fn sample_corpus() {
    let Ok(root) = std::env::var("TAM_DOC_SAMPLES") else {
        return;
    };
    let out = std::env::var("TAM_DOC_OUT").ok();
    let mut pending = vec![std::path::PathBuf::from(root)];
    let mut files = Vec::new();
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                pending.push(path);
            } else if let Some(format) = path
                .extension()
                .and_then(|extension| extension.to_str())
                .and_then(DocumentFormat::from_extension)
            {
                files.push((path, format));
            }
        }
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    for (path, format) in files {
        let started = std::time::Instant::now();
        let outcome = read_document(
            format,
            std::io::BufReader::new(std::fs::File::open(&path).unwrap()),
            &Limits::default(),
            &never,
        );
        let summary = match &outcome {
            Ok(DocumentPreview::Text {
                blocks, truncated, ..
            }) => {
                format!("text, {} blocks, truncated {truncated}", blocks.len())
            }
            Ok(DocumentPreview::Sheets {
                sheets,
                total_sheets,
            }) => format!("sheets, {} of {total_sheets}", sheets.len()),
            Ok(DocumentPreview::Slides {
                slides,
                total_slides,
                ..
            }) => format!("slides, {} of {total_slides}", slides.len()),
            Err(error) => format!("{error:?}"),
        };
        println!(
            "{:>6} ms  {summary:<40} {}",
            started.elapsed().as_millis(),
            path.display()
        );
        if let (Some(out), Ok(preview)) = (&out, &outcome) {
            let name = path.file_name().unwrap().to_string_lossy();
            std::fs::write(
                std::path::Path::new(out).join(format!("{name}.json")),
                serde_json::to_vec_pretty(preview).unwrap(),
            )
            .unwrap();
        }
    }
}
