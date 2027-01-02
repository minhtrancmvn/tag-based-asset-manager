//! What a slicer wrote into a print file about the print: time, filament, settings and a small picture
//! (docs/design/print-files.md). Text G-code keeps it in comments at both ends, `.bgcode` in blocks before the G-code.
//! Only those parts are read, never the moves, and nothing in them is run or followed.

use base64::Engine;
use serde::Serialize;
use std::io::{self, Read, Seek, SeekFrom};

/// Pictures for the printer's screen come first and can take a few hundred KiB each.
const HEAD: u64 = 4 * 1024 * 1024;
/// PrusaSlicer and its relatives write times, weights and settings at the end.
const TAIL: u64 = 512 * 1024;
const MAX_BLOCKS: usize = 64;
const MAX_BLOCK: u32 = 8 * 1024 * 1024;
const MAX_TEXT: usize = 80;
const MAX_MATERIALS: usize = 16;
pub(crate) const DAMAGED: &str = "This print file is damaged or of an unknown kind.";

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintFacts {
    /// A PNG or JPEG data address.
    pub picture: Option<String>,
    pub seconds: Option<u64>,
    pub grams: Option<f64>,
    pub metres: Option<f64>,
    /// The filaments that are used, each once.
    pub materials: Vec<String>,
    pub layer_height: Option<f64>,
    pub layers: Option<u64>,
    pub nozzle: Option<f64>,
    pub printer: Option<String>,
    pub slicer: Option<String>,
}

pub(crate) fn is_print_extension(extension: &str) -> bool {
    ["gcode", "gco", "g", "bgcode"]
        .iter()
        .any(|known| extension.eq_ignore_ascii_case(known))
}

/// Reads what a print file says about itself. By its first bytes, not by its name.
pub(crate) fn read(mut file: impl Read + Seek) -> Result<PrintFacts, String> {
    let mut magic = Vec::new();
    let unreadable = |error: io::Error| format!("The file could not be read: {error}");
    file.by_ref()
        .take(4)
        .read_to_end(&mut magic)
        .map_err(unreadable)?;
    if magic == b"GCDE" {
        return read_blocks(file).map_err(|_| DAMAGED.to_string());
    }
    let length = file.seek(SeekFrom::End(0)).map_err(unreadable)?;
    file.seek(SeekFrom::Start(0)).map_err(unreadable)?;
    let mut notes = Notes::default();
    let mut text = Vec::new();
    file.by_ref()
        .take(HEAD)
        .read_to_end(&mut text)
        .map_err(unreadable)?;
    notes.read_comments(&String::from_utf8_lossy(&text));
    let rest = length.saturating_sub(TAIL).max(HEAD);
    if rest < length {
        file.seek(SeekFrom::Start(rest)).map_err(unreadable)?;
        text.clear();
        file.take(TAIL).read_to_end(&mut text).map_err(unreadable)?;
        notes.read_comments(&String::from_utf8_lossy(&text));
    }
    Ok(notes.facts())
}

/// Binary G-code, as documented at https://github.com/prusa3d/libbgcode: blocks with their kind, packing and size.
fn read_blocks(mut file: impl Read + Seek) -> io::Result<PrintFacts> {
    const G_CODE: u16 = 1;
    const PICTURE: u16 = 5;
    const DEFLATE: u16 = 1;
    let mut header = [0; 6];
    file.read_exact(&mut header)?;
    let checksum = if header[4] == 1 { 4 } else { 0 };
    let mut notes = Notes::default();
    for _ in 0..MAX_BLOCKS {
        let (kind, packing) = (number16(&mut file)?, number16(&mut file)?);
        let size = number32(&mut file)?;
        let packed = if packing == 0 {
            size
        } else {
            number32(&mut file)?
        };
        if kind == G_CODE {
            break;
        }
        if size > MAX_BLOCK || packed > MAX_BLOCK {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let format = number16(&mut file)?;
        if kind == PICTURE {
            file.seek(SeekFrom::Current(4))?;
        }
        let mut bytes = Vec::new();
        file.by_ref().take(packed.into()).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != u64::from(packed) {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        file.seek(SeekFrom::Current(checksum))?;
        if packing == DEFLATE {
            let mut plain = Vec::new();
            flate2::read::ZlibDecoder::new(&bytes[..])
                .take(size.into())
                .read_to_end(&mut plain)?;
            bytes = plain;
        } else if packing != 0 {
            // Heatshrink, which slicers use for the moves only.
            continue;
        }
        if kind == PICTURE {
            notes.picture(bytes);
        } else if format == 0 {
            for line in String::from_utf8_lossy(&bytes).lines() {
                notes.pair(line);
            }
        }
    }
    Ok(notes.facts())
}

fn number16(file: &mut impl Read) -> io::Result<u16> {
    let mut bytes = [0; 2];
    file.read_exact(&mut bytes)?;
    Ok(u16::from_le_bytes(bytes))
}

fn number32(file: &mut impl Read) -> io::Result<u32> {
    let mut bytes = [0; 4];
    file.read_exact(&mut bytes)?;
    Ok(u32::from_le_bytes(bytes))
}

/// The comments of a print file, by lowercase name. The first of each name counts.
#[derive(Default)]
pub(crate) struct Notes {
    values: std::collections::HashMap<String, String>,
    slicer: Option<String>,
    /// The largest picture so far.
    picture: Vec<u8>,
}

impl Notes {
    pub(crate) fn read_comments(&mut self, text: &str) {
        let mut encoded: Option<String> = None;
        for line in text.lines() {
            let Some(comment) = line.trim_start().strip_prefix(';') else {
                continue;
            };
            let comment = comment.trim();
            if comment.starts_with("thumbnail") && comment.contains(" begin") {
                encoded = Some(String::new());
            } else if comment.starts_with("thumbnail") && comment.contains(" end") {
                let picture = encoded.take().unwrap_or_default();
                if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(picture) {
                    self.picture(bytes);
                }
            } else if let Some(encoded) = &mut encoded {
                encoded.push_str(comment);
            } else {
                self.comment(comment);
            }
        }
    }

    fn comment(&mut self, comment: &str) {
        let lower = comment.to_ascii_lowercase();
        let after = ["g-code generated by ", "generated by ", "generated with "]
            .iter()
            .find(|start| lower.starts_with(*start));
        if let Some(start) = after {
            self.slicer(&comment[start.len()..]);
        } else if lower.starts_with("bambustudio ") {
            self.slicer(comment);
        } else if lower.starts_with("model printing time") {
            comment.split(';').for_each(|part| self.pair(part));
        } else {
            self.pair(comment);
        }
    }

    fn slicer(&mut self, text: &str) {
        let name = text.split(" on ").next().unwrap_or(text);
        let name = name.replace("Cura_SteamEngine", "Cura");
        self.slicer = self.slicer.take().or_else(|| shown(&name));
    }

    /// Like a comment with this name. An earlier one of the same name stays.
    pub(crate) fn set(&mut self, name: &str, value: &str) {
        self.pair(&format!("{name}={value}"));
    }

    /// `name = value` or `name: value`, whichever sign comes first.
    fn pair(&mut self, line: &str) {
        let Some((name, value)) = line.split_once(['=', ':']) else {
            return;
        };
        let (name, value) = (name.trim().to_ascii_lowercase(), value.trim());
        if !name.is_empty() && name.len() <= MAX_TEXT && !value.is_empty() {
            self.values.entry(name).or_insert_with(|| value.to_owned());
        }
    }

    fn picture(&mut self, bytes: Vec<u8>) {
        if mime(&bytes).is_some() && bytes.len() > self.picture.len() {
            self.picture = bytes;
        }
    }

    fn any<'a>(&'a self, names: &[&str]) -> Option<&'a str> {
        names
            .iter()
            .find_map(|name| self.values.get(*name))
            .map(String::as_str)
    }

    fn number(&self, names: &[&str]) -> Option<f64> {
        names.iter().find_map(|name| {
            numbers(self.values.get(*name)?)
                .into_iter()
                .find(|number| *number > 0.0)
        })
    }

    fn sum(&self, names: &[&str]) -> Option<f64> {
        names.iter().find_map(|name| {
            let sum: f64 = numbers(self.values.get(*name)?).iter().sum();
            (sum > 0.0).then_some(sum)
        })
    }

    pub(crate) fn facts(self) -> PrintFacts {
        const WEIGHT: &[&str] = &[
            "filament used [g]",
            "total filament weight [g]",
            "total filament used [g]",
            "plastic weight",
        ];
        const LENGTH_MM: &[&str] = &[
            "filament used [mm]",
            "total filament length [mm]",
            "filament length",
        ];
        // "1234.5 mm (1.23 m)": the second number says the same.
        let one_length = self
            .values
            .get("filament length")
            .and_then(|text| numbers(text).first().copied());
        let metres = if self.any(&LENGTH_MM[..2]).is_some() {
            self.sum(&LENGTH_MM[..2]).map(|length| length / 1000.0)
        } else if let Some(length) = one_length {
            Some(length / 1000.0)
        } else {
            self.sum(&["filament used"])
        };
        let weights = self.any(WEIGHT).map(numbers).unwrap_or_default();
        let grams = if self.values.contains_key("plastic weight") && weights.len() > 1 {
            // "12.34 g (0.03 lb)"
            weights.first().copied()
        } else {
            self.sum(WEIGHT)
        };
        PrintFacts {
            picture: data_address(&self.picture),
            seconds: self
                .any(&[
                    "total estimated time",
                    "estimated printing time (normal mode)",
                    "estimated printing time",
                    "time",
                    "build time",
                ])
                .and_then(seconds),
            grams,
            metres: metres.filter(|length| *length > 0.0),
            materials: self.materials(&weights),
            layer_height: self.number(&["layer_height", "layer height"]),
            layers: self
                .number(&["total layer number", "total layers count", "layer_count"])
                .map(|count| count as u64),
            nozzle: self.number(&["nozzle_diameter", "nozzle diameter"]),
            printer: self
                .any(&[
                    "printer_model",
                    "target_machine.name",
                    "printer_settings_id",
                ])
                .and_then(shown),
            slicer: self
                .slicer
                .clone()
                .or_else(|| self.any(&["producer"]).and_then(shown)),
        }
    }

    /// Slicers list every loaded filament; the ones that weigh nothing are not used.
    fn materials(&self, weights: &[f64]) -> Vec<String> {
        let all: Vec<&str> = self
            .any(&["filament_type", "filament type", "material"])
            .unwrap_or_default()
            .split([';', ','])
            .collect();
        let weighed = weights.len() == all.len();
        let mut used: Vec<String> = Vec::new();
        for (index, name) in all.into_iter().enumerate() {
            let Some(name) = shown(name.trim().trim_matches('"')) else {
                continue;
            };
            if (!weighed || weights[index] > 0.0)
                && !used.contains(&name)
                && used.len() < MAX_MATERIALS
            {
                used.push(name);
            }
        }
        used
    }
}

/// Short, and without characters that don't show.
fn shown(text: &str) -> Option<String> {
    let text: String = text
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_TEXT)
        .collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

/// Every number in a text such as "12.3, 0.00" or "1.2m, 0.5m".
fn numbers(text: &str) -> Vec<f64> {
    text.split(|c: char| !c.is_ascii_digit() && c != '.')
        .filter_map(|part| part.parse().ok())
        .filter(|number: &f64| number.is_finite())
        .collect()
}

/// "1d 2h 3m 4s", "1 hour 2 minutes" or only seconds.
fn seconds(text: &str) -> Option<u64> {
    let mut total = 0.0;
    let mut rest = text;
    while let Some(start) = rest.find(|c: char| c.is_ascii_digit()) {
        rest = &rest[start..];
        let end = rest
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(rest.len());
        let amount: f64 = rest[..end].parse().ok()?;
        rest = rest[end..].trim_start();
        total += amount
            * match rest.chars().next().map(|c| c.to_ascii_lowercase()) {
                Some('d') => 86_400.0,
                Some('h') => 3_600.0,
                Some('m') => 60.0,
                _ => 1.0,
            };
    }
    (1.0..1e9).contains(&total).then_some(total as u64)
}

/// The address of a PNG or JPEG; nothing for any other data.
pub(crate) fn data_address(bytes: &[u8]) -> Option<String> {
    let data = || base64::engine::general_purpose::STANDARD.encode(bytes);
    mime(bytes).map(|mime| format!("data:{mime};base64,{}", data()))
}

fn mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else {
        None
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
#[path = "print_facts_tests.rs"]
mod tests;
