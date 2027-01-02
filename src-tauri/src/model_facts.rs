//! What a model file says about itself: title, maker, license, how it was sliced, and the picture stored with it
//! (docs/design/model-facts.md). Reads 3MF packages, FreeCAD drawings and Blender files. Only the named parts are read,
//! each up to a limit, and no address or path in them is followed.

use crate::model_mesh::{zip_entry_count, MAX_ZIP_ENTRIES};
use crate::print_facts::{Notes, PrintFacts};
use quick_xml::events::{BytesStart, Event};
use serde::Serialize;
use std::collections::BTreeMap;
use std::io::{self, BufReader, Read, Seek, SeekFrom};

/// Of one part of a package, unpacked. Everything wanted from a model part comes before its shapes.
const MAX_PART: u64 = 8 * 1024 * 1024;
const MAX_PICTURE: u64 = 8 * 1024 * 1024;
/// More than any slicer makes. Their pictures count together.
const MAX_PLATES: usize = 64;
const MAX_PLATE_PICTURES: usize = 12 * 1024 * 1024;
const MAX_LINE: usize = 200;
const MAX_DESCRIPTION: usize = 2_000;
const MAX_XML_EVENTS: usize = 100_000;
/// Blender writes its picture among the first blocks.
const MAX_BLEND_BLOCKS: usize = 64;
const MAX_BLEND_SIDE: u32 = 1_024;
const DAMAGED: &str = "This file is damaged or isn't the format its name says.";

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFacts {
    /// A PNG or JPEG data address.
    pub picture: Option<String>,
    pub title: Option<String>,
    pub designer: Option<String>,
    pub license: Option<String>,
    pub description: Option<String>,
    pub application: Option<String>,
    /// How a 3MF project is or was sliced. Its own picture is always empty.
    pub print: Option<PrintFacts>,
    /// The plates of a slicer project, only when there are at least two.
    pub plates: Vec<Plate>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plate {
    pub number: u32,
    pub name: Option<String>,
    /// How many objects stand on it, when the project says so.
    pub objects: Option<u32>,
    /// Only for a plate that was sliced.
    pub seconds: Option<u64>,
    pub grams: Option<f64>,
    /// A PNG or JPEG data address.
    pub picture: Option<String>,
}

/// The types that the page shows with these facts alone, because nothing here can draw their shapes.
pub(crate) fn is_design_extension(extension: &str) -> bool {
    ["blend", "fcstd"]
        .iter()
        .any(|known| extension.eq_ignore_ascii_case(known))
}

pub(crate) fn has_facts(extension: &str) -> bool {
    extension.eq_ignore_ascii_case("3mf") || is_design_extension(extension)
}

pub(crate) fn read(extension: &str, file: impl Read + Seek) -> Result<ModelFacts, String> {
    if extension.eq_ignore_ascii_case("blend") {
        return read_blend(file);
    }
    let mut package = Package::open(file).ok_or(DAMAGED)?;
    Ok(if extension.eq_ignore_ascii_case("fcstd") {
        package.freecad()
    } else {
        package.threemf()
    })
}

struct Package<R: Read + Seek> {
    archive: zip::ZipArchive<R>,
}

impl<R: Read + Seek> Package<R> {
    fn open(mut file: R) -> Option<Self> {
        // Before the reader makes room for that many.
        if zip_entry_count(&mut file).ok()? > MAX_ZIP_ENTRIES {
            return None;
        }
        file.seek(SeekFrom::Start(0)).ok()?;
        let archive = zip::ZipArchive::new(file).ok()?;
        Some(Self { archive })
    }

    /// The beginning of a part, or nothing when there is none or it can't be read.
    fn part(&mut self, name: &str, limit: u64) -> Option<Vec<u8>> {
        let wanted = name.trim_start_matches('/');
        let index = self.archive.index_for_name(wanted).or_else(|| {
            self.archive
                .file_names()
                .position(|entry| entry.is_ok_and(|entry| entry.eq_ignore_ascii_case(wanted)))
        })?;
        let entry = self.archive.by_index(index).ok()?;
        if entry.encrypted() {
            return None;
        }
        let mut bytes = Vec::new();
        entry.take(limit + 1).read_to_end(&mut bytes).ok()?;
        Some(bytes)
    }

    fn picture(&mut self, names: &[&str]) -> Option<String> {
        names.iter().find_map(|name| {
            let bytes = self.part(name, MAX_PICTURE)?;
            (bytes.len() as u64 <= MAX_PICTURE)
                .then(|| crate::print_facts::data_address(&bytes))
                .flatten()
        })
    }

    fn threemf(&mut self) -> ModelFacts {
        let mut facts = ModelFacts::default();
        let (mut model, mut thumbnail) = (None, None);
        if let Some(links) = self.part("_rels/.rels", MAX_PART) {
            each_element(&links, |element, _| {
                let kind = attribute(element, "Type").unwrap_or_default();
                if kind.ends_with("/3dmodel") && model.is_none() {
                    model = attribute(element, "Target");
                } else if kind.ends_with("/metadata/thumbnail") && thumbnail.is_none() {
                    thumbnail = attribute(element, "Target");
                }
                true
            });
        }
        let model = model.unwrap_or_else(|| "3D/3dmodel.model".into());
        if let Some(part) = self.part(&model, MAX_PART) {
            each_element(&part, |element, text| {
                let name = element.local_name();
                if name.as_ref() == "metadata" {
                    let known = attribute(element, "name").unwrap_or_default();
                    let (field, limit) = match known.as_str() {
                        "Title" => (&mut facts.title, MAX_LINE),
                        "Designer" => (&mut facts.designer, MAX_LINE),
                        "LicenseTerms" | "License" => (&mut facts.license, MAX_LINE),
                        "Description" => (&mut facts.description, MAX_DESCRIPTION),
                        "Application" => (&mut facts.application, MAX_LINE),
                        _ => return true,
                    };
                    *field = field.take().or_else(|| plain(&text(), limit));
                }
                !matches!(name.as_ref(), "resources" | "build")
            });
        }
        facts.application = facts.application.map(|name| name.replacen('-', " ", 1));
        facts.print = self.print();
        facts.plates = self.plates();
        let usual = ["Metadata/plate_1.png", "Metadata/thumbnail.png"];
        facts.picture = match &thumbnail {
            Some(linked) => self.picture(&[linked, usual[0], usual[1]]),
            None => self.picture(&usual),
        };
        facts
    }

    fn plates(&mut self) -> Vec<Plate> {
        let mut plates: BTreeMap<u32, Plate> = BTreeMap::new();
        for (part, number_key) in [
            ("Metadata/model_settings.config", "plater_id"),
            ("Metadata/slice_info.config", "index"),
        ] {
            let Some(part) = self.part(part, MAX_PART) else {
                continue;
            };
            let mut current = None;
            each_element(&part, |element, _| {
                match element.local_name().as_ref() {
                    "plate" => current = None,
                    "assemble" => return false,
                    "model_instance" => {
                        if let Some(plate) = current.and_then(|number| plates.get_mut(&number)) {
                            plate.objects = Some(plate.objects.unwrap_or(0) + 1);
                        }
                    }
                    "metadata" => {
                        let key = attribute(element, "key").unwrap_or_default();
                        let value = attribute(element, "value").unwrap_or_default();
                        if key == number_key {
                            current = value.trim().parse().ok().filter(|number| {
                                *number > 0
                                    && (plates.len() < MAX_PLATES || plates.contains_key(number))
                            });
                            if let Some(number) = current {
                                plates.entry(number).or_default().number = number;
                            }
                        }
                        let Some(plate) = current.and_then(|number| plates.get_mut(&number)) else {
                            return true;
                        };
                        let amount = || {
                            let amount = value.trim().parse::<f64>().ok();
                            amount.filter(|amount| amount.is_finite() && *amount > 0.0)
                        };
                        match key.as_str() {
                            "plater_name" => plate.name = plain(&value, MAX_LINE),
                            "prediction" => plate.seconds = amount().map(|all| all.round() as u64),
                            "weight" => plate.grams = amount(),
                            _ => {}
                        }
                    }
                    _ => {}
                }
                true
            });
        }
        if plates.len() < 2 {
            return Vec::new();
        }
        let mut room = MAX_PLATE_PICTURES;
        let mut plates: Vec<Plate> = plates.into_values().collect();
        for plate in &mut plates {
            plate.picture = self
                .picture(&[&format!("Metadata/plate_{}.png", plate.number)])
                .filter(|picture| picture.len() <= room);
            room -= plate.picture.as_ref().map_or(0, String::len);
        }
        plates
    }

    /// From what the slicer keeps in its project: the plates that were sliced, then the settings.
    fn print(&mut self) -> Option<PrintFacts> {
        let mut notes = Notes::default();
        if let Some(plates) = self.part("Metadata/slice_info.config", MAX_PART) {
            let (mut seconds, mut weight) = (0.0, 0.0);
            let (mut materials, mut weights) = (Vec::new(), Vec::new());
            let number = |element: &BytesStart<'_>, name: &str| {
                attribute(element, name)
                    .and_then(|value| value.trim().parse::<f64>().ok())
                    .filter(|number| number.is_finite() && *number > 0.0)
                    .unwrap_or(0.0)
            };
            each_element(&plates, |element, _| {
                match element.local_name().as_ref() {
                    "metadata" => match attribute(element, "key").as_deref() {
                        Some("prediction") => seconds += number(element, "value"),
                        Some("weight") => weight += number(element, "value"),
                        _ => {}
                    },
                    "filament" => {
                        materials.push(attribute(element, "type").unwrap_or_default());
                        weights.push(number(element, "used_g"));
                    }
                    _ => {}
                }
                true
            });
            notes.set("total estimated time", &format!("{seconds:.0}s"));
            if weights.iter().sum::<f64>() > 0.0 {
                let weights: Vec<String> = weights.iter().map(|grams| grams.to_string()).collect();
                notes.set("filament_type", &materials.join(";"));
                notes.set("total filament weight [g]", &weights.join(","));
            } else if weight > 0.0 {
                notes.set("total filament weight [g]", &weight.to_string());
            }
        }
        if let Some(settings) = self.part("Metadata/project_settings.config", MAX_PART) {
            if let Ok(serde_json::Value::Object(settings)) = serde_json::from_slice(&settings) {
                const WANTED: [&str; 4] = [
                    "layer_height",
                    "nozzle_diameter",
                    "filament_type",
                    "printer_model",
                ];
                for name in WANTED {
                    let value = match settings.get(name) {
                        Some(serde_json::Value::String(value)) => value.clone(),
                        Some(serde_json::Value::Array(values)) => values
                            .iter()
                            .filter_map(|value| value.as_str())
                            .collect::<Vec<_>>()
                            .join(";"),
                        _ => continue,
                    };
                    notes.set(name, &value);
                }
            }
        }
        for name in ["Metadata/Slic3r_PE.config", "Metadata/SuperSlicer.config"] {
            if let Some(settings) = self.part(name, MAX_PART) {
                notes.read_comments(&String::from_utf8_lossy(&settings));
            }
        }
        let print = notes.facts();
        (print != PrintFacts::default()).then_some(PrintFacts {
            picture: None,
            ..print
        })
    }

    /// FreeCAD keeps what was typed under File, Project information in the first list of the drawing.
    fn freecad(&mut self) -> ModelFacts {
        let mut facts = ModelFacts {
            picture: self.picture(&["thumbnails/Thumbnail.png"]),
            ..ModelFacts::default()
        };
        let Some(part) = self.part("Document.xml", MAX_PART) else {
            return facts;
        };
        let mut property = String::new();
        each_element(&part, |element, _| {
            match element.local_name().as_ref() {
                "Document" => {
                    facts.application = attribute(element, "ProgramVersion")
                        .and_then(|version| plain(&format!("FreeCAD {version}"), MAX_LINE));
                }
                "Property" => property = attribute(element, "name").unwrap_or_default(),
                "String" => {
                    let (field, limit) = match property.as_str() {
                        "Label" => (&mut facts.title, MAX_LINE),
                        "CreatedBy" => (&mut facts.designer, MAX_LINE),
                        "License" => (&mut facts.license, MAX_LINE),
                        "Comment" => (&mut facts.description, MAX_DESCRIPTION),
                        _ => return true,
                    };
                    *field = field
                        .take()
                        .or_else(|| plain(&attribute(element, "value")?, limit));
                }
                "Objects" | "ObjectData" => return false,
                _ => {}
            }
            true
        });
        facts
    }
}

/// Calls `found` with each element and its text until that returns false, the part ends or it can't be read further.
/// A part that was cut at the limit gives what came before.
fn each_element(part: &[u8], mut found: impl FnMut(&BytesStart<'_>, &dyn Fn() -> String) -> bool) {
    let mut reader = quick_xml::Reader::from_reader(part);
    let mut events = 0;
    let mut pending: Option<(BytesStart<'static>, String)> = None;
    let mut buffer = Vec::new();
    loop {
        events += 1;
        buffer.clear();
        let event = match reader.read_event_into(&mut buffer) {
            Ok(event) if events <= MAX_XML_EVENTS => event,
            _ => return,
        };
        if let Some((_, text)) = &mut pending {
            if matches!(
                event,
                Event::Text(_) | Event::CData(_) | Event::GeneralRef(_)
            ) {
                if text.len() < 16 * MAX_DESCRIPTION {
                    crate::document_preview::push_text_event(&event, text);
                }
                continue;
            }
        }
        if let Some((element, text)) = pending.take() {
            if !found(&element, &|| text.clone()) {
                return;
            }
        }
        match event {
            Event::Start(element) => pending = Some((element.into_owned(), String::new())),
            Event::Empty(element) if !found(&element, &String::new) => return,
            // A document type can define entities; nobody who writes these files needs one.
            Event::DocType(_) | Event::Eof => return,
            _ => {}
        }
    }
}

fn attribute(element: &BytesStart<'_>, name: &str) -> Option<String> {
    element
        .attributes()
        .flatten()
        .find(|attribute| attribute.key.as_ref() == name)
        .and_then(|attribute| {
            let value = attribute.normalized_value(quick_xml::XmlVersion::Implicit1_0);
            value.ok().map(|value| value.into_owned())
        })
}

/// Text as a person reads it. Model sites put HTML into descriptions; only its words and line ends are kept.
fn plain(text: &str, limit: usize) -> Option<String> {
    let mut words = String::new();
    let mut rest = text;
    while let Some(start) = rest.find('<') {
        words.push_str(&rest[..start]);
        rest = &rest[start..];
        let after = rest[1..].trim_start_matches('/');
        let tag: String = after
            .chars()
            .take_while(char::is_ascii_alphanumeric)
            .collect::<String>()
            .to_ascii_lowercase();
        // "walls < 2 mm" is no tag.
        let (Some(end), false) = (rest.find('>'), tag.is_empty()) else {
            words.push('<');
            rest = &rest[1..];
            continue;
        };
        let line = ["br", "p", "div", "li", "h1", "h2", "h3", "h4", "tr"];
        words.push_str(if line.contains(&tag.as_str()) {
            "\n"
        } else {
            ""
        });
        rest = &rest[end + 1..];
    }
    words.push_str(rest);
    for (name, character) in [
        ("&nbsp;", " "),
        ("&lt;", "<"),
        ("&gt;", ">"),
        ("&quot;", "\""),
        ("&#34;", "\""),
        ("&#39;", "'"),
        ("&amp;", "&"),
    ] {
        words = words.replace(name, character);
    }
    let lines: Vec<String> = words
        .lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .collect();
    let separator = if limit > MAX_LINE { "\n" } else { " " };
    let whole: String = lines
        .join(separator)
        .chars()
        .filter(|character| *character == '\n' || !character.is_control())
        .collect();
    if whole.chars().count() <= limit {
        return (!whole.is_empty()).then_some(whole);
    }
    let cut: String = whole.chars().take(limit).collect();
    Some(format!("{}…", cut.trim_end()))
}

/// Blender files are a row of blocks, each with its length. The one named TEST is the picture from the last save.
fn read_blend(file: impl Read + Seek) -> Result<ModelFacts, String> {
    let mut file = BufReader::new(file);
    let mut start = [0; 12];
    file.read_exact(&mut start).map_err(|_| DAMAGED)?;
    if start.starts_with(&[0x28, 0xb5, 0x2f, 0xfd]) || start.starts_with(&[0x1f, 0x8b]) {
        return Err("This Blender file is compressed, so its picture can't be shown.".into());
    }
    if !start.starts_with(b"BLENDER") {
        return Err(DAMAGED.into());
    }
    let (layout, version) = if start[7] == b'_' || start[7] == b'-' {
        let big = start[8] == b'V';
        let pointer = if start[7] == b'-' { 8 } else { 4 };
        let version = [start[9], start[10], start[11]];
        (BlendLayout::Old { pointer, big }, version.to_vec())
    } else {
        // Blender 5: "BLENDER", the length of this header, "-01v" and four digits.
        let mut rest = [0; 5];
        file.read_exact(&mut rest).map_err(|_| DAMAGED)?;
        if &start[7..10] != b"17-" {
            return Err(DAMAGED.into());
        }
        (BlendLayout::New, rest[1..].to_vec())
    };
    let version: Option<u32> = String::from_utf8(version).ok().and_then(|v| v.parse().ok());
    let application = version.map(|version| format!("Blender {}.{}", version / 100, version % 100));
    Ok(ModelFacts {
        picture: blend_picture(&mut file, layout).unwrap_or_default(),
        application,
        ..ModelFacts::default()
    })
}

#[derive(Clone, Copy)]
enum BlendLayout {
    Old { pointer: u64, big: bool },
    New,
}

fn blend_picture(file: &mut (impl Read + Seek), layout: BlendLayout) -> io::Result<Option<String>> {
    for _ in 0..MAX_BLEND_BLOCKS {
        let mut code = [0; 4];
        file.read_exact(&mut code)?;
        let big = matches!(layout, BlendLayout::Old { big: true, .. });
        let length = match layout {
            BlendLayout::Old { pointer, .. } => {
                let length = number(file, big)?;
                file.seek(SeekFrom::Current(pointer as i64 + 8))?;
                u64::from(length)
            }
            BlendLayout::New => {
                file.seek(SeekFrom::Current(12))?;
                let mut length = [0; 8];
                file.read_exact(&mut length)?;
                file.seek(SeekFrom::Current(8))?;
                u64::from_le_bytes(length)
            }
        };
        if &code == b"ENDB" {
            break;
        }
        if &code != b"TEST" {
            let length = i64::try_from(length).map_err(|_| io::ErrorKind::InvalidData)?;
            file.seek(SeekFrom::Current(length))?;
            continue;
        }
        let (width, height) = (number(file, big)?, number(file, big)?);
        let sides = 1..=MAX_BLEND_SIDE;
        let size = u64::from(width) * u64::from(height) * 4;
        if !sides.contains(&width) || !sides.contains(&height) || length < size + 8 {
            return Ok(None);
        }
        let mut pixels = vec![0; size as usize];
        file.read_exact(&mut pixels)?;
        // The rows are stored from the bottom up.
        let rows = pixels.chunks_exact(width as usize * 4).rev();
        let pixels: Vec<u8> = rows.flatten().copied().collect();
        let Some(picture) = image::RgbaImage::from_raw(width, height, pixels) else {
            return Ok(None);
        };
        let mut png = Vec::new();
        let written = picture.write_to(&mut io::Cursor::new(&mut png), image::ImageFormat::Png);
        return Ok(written
            .ok()
            .and_then(|()| crate::print_facts::data_address(&png)));
    }
    Ok(None)
}

fn number(file: &mut impl Read, big: bool) -> io::Result<u32> {
    let mut bytes = [0; 4];
    file.read_exact(&mut bytes)?;
    Ok(if big {
        u32::from_be_bytes(bytes)
    } else {
        u32::from_le_bytes(bytes)
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
#[path = "model_facts_tests.rs"]
mod tests;
