//! Colors of multi-color models (docs/design/model-colors.md). Part of `model_mesh`. A slicer project keeps which
//! filament each part is printed with beside the mesh, and nothing in here makes a model fail: what can't be read
//! leaves the model without colors.

use quick_xml::events::{BytesStart, Event};
use serde::Deserialize;
use std::collections::HashMap;
use std::io::{Read, Seek};

/// Stands for "the file names no color" in `Mesh::colors`.
pub(super) const NO_COLOR: u32 = u32::MAX;
/// More than this and the rest is drawn without color.
const MAX_COLORS: usize = 255;
const MAX_SETTINGS: u64 = 8 * 1024 * 1024;
const MAX_FILAMENTS: usize = 64;
const MAX_PARTS: usize = 10_000;
/// Most pieces read of one painted triangle.
const MAX_PIECES: usize = 4_096;

/// `#RRGGBB` or `#RRGGBBAA`.
pub(super) fn parse_color(text: &str) -> Option<u32> {
    let digits = text.trim().strip_prefix('#')?;
    if !matches!(digits.len(), 6 | 8) || !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    u32::from_str_radix(&digits[..6], 16).ok()
}

/// glTF states how much light a surface gives back, screens want it as sRGB.
pub(super) fn from_linear(color: [f32; 3]) -> u32 {
    color.iter().fold(0, |all, value| {
        let value = value.clamp(0.0, 1.0);
        let shown = if value <= 0.003_130_8 {
            value * 12.92
        } else {
            1.055 * value.powf(1.0 / 2.4) - 0.055
        };
        (all << 8) | (shown * 255.0).round() as u32
    })
}

/// Place of `color` in `palette`, which takes it up if there is room.
pub(super) fn place_in(palette: &mut Vec<u32>, color: u32) -> u8 {
    let place = palette.iter().position(|known| *known == color);
    let place = match place {
        Some(place) => place,
        None if palette.len() < MAX_COLORS => {
            palette.push(color);
            palette.len() - 1
        }
        // One place is kept free for what has no color.
        None => match palette.iter().position(|known| *known == NO_COLOR) {
            Some(place) => place,
            None => {
                palette.push(NO_COLOR);
                palette.len() - 1
            }
        },
    };
    place as u8
}

/// The filament that covers most of a painted triangle. Slicers write a triangle as a tree: each digit, read from the
/// end, either splits it into two to four pieces or names the filament of a piece; 0 is the one of the part.
pub(super) fn painted_with(text: &str) -> Option<u32> {
    let mut digits = text.bytes().rev().map(|byte| (byte as char).to_digit(16));
    let mut next = || digits.next().flatten();
    let mut pending = vec![1.0f64];
    let mut covered: HashMap<u32, f64> = HashMap::new();
    let mut pieces = 0;
    while let Some(size) = pending.pop() {
        pieces += 1;
        if pieces > MAX_PIECES {
            break;
        }
        let digit = next()?;
        let splits = digit & 3;
        if splits > 0 {
            let count = splits as usize + 1;
            pending.extend(std::iter::repeat_n(size / count as f64, count));
            continue;
        }
        let filament = match digit >> 2 {
            3 => {
                let mut filament = 3;
                loop {
                    let more = next()?;
                    filament += more;
                    if more < 15 || filament > MAX_FILAMENTS as u32 {
                        break filament;
                    }
                }
            }
            filament => filament,
        };
        *covered.entry(filament).or_default() += size;
    }
    covered
        .into_iter()
        // The smaller number wins a tie, so the same file always looks the same.
        .max_by(|a, b| a.1.total_cmp(&b.1).then(b.0.cmp(&a.0)))
        .map(|(filament, _)| filament)
        .filter(|filament| *filament > 0)
}

#[derive(Clone, Copy, Default)]
struct PartUse {
    filament: Option<u32>,
    /// A helper shape that isn't printed: a modifier, a support blocker, a cut-out.
    helper: bool,
}

/// What a slicer project says about its filaments (Bambu Studio, OrcaSlicer, PrusaSlicer).
#[derive(Default)]
pub(super) struct Filaments {
    colors: Vec<Option<u32>>,
    objects: HashMap<u32, u32>,
    /// By object and part.
    parts: HashMap<(u32, u32), PartUse>,
    /// PrusaSlicer's parts: first and last triangle of the object.
    ranges: HashMap<u32, Vec<(usize, usize, PartUse)>>,
}

#[derive(Deserialize)]
struct ProjectSettings {
    #[serde(default)]
    filament_colour: Vec<String>,
}

impl Filaments {
    pub(super) fn read<R: Read + Seek>(archive: &mut zip::ZipArchive<R>) -> Self {
        let mut found = Self::default();
        let mut part = |name: &str| -> Option<Vec<u8>> {
            let index = super::find_part(archive, name)?;
            let entry = archive.by_index(index).ok()?;
            let mut bytes = Vec::new();
            entry.take(MAX_SETTINGS + 1).read_to_end(&mut bytes).ok()?;
            (bytes.len() as u64 <= MAX_SETTINGS).then_some(bytes)
        };
        if let Some(settings) = part("Metadata/project_settings.config") {
            if let Ok(settings) = serde_json::from_slice::<ProjectSettings>(&settings) {
                found.colors = colors_of(settings.filament_colour.iter().map(String::as_str));
            }
        } else if let Some(settings) = part("Metadata/Slic3r_PE.config") {
            found.colors = prusa_colors(&String::from_utf8_lossy(&settings));
        }
        if found.known() {
            for name in [
                "Metadata/model_settings.config",
                "Metadata/Slic3r_PE_model.config",
            ] {
                if let Some(settings) = part(name) {
                    found.read_parts(&settings);
                }
            }
        }
        found
    }

    /// Whether the file names the color of any filament.
    pub(super) fn known(&self) -> bool {
        self.colors.iter().any(Option::is_some)
    }

    /// The color of `filament`, or of the one for the whole object.
    pub(super) fn color(&self, filament: Option<u32>, object: u32) -> u32 {
        let filament = filament
            .or_else(|| self.objects.get(&object).copied())
            .unwrap_or(1);
        (filament as usize)
            .checked_sub(1)
            .and_then(|place| self.colors.get(place).copied().flatten())
            .unwrap_or(NO_COLOR)
    }

    /// The filament of one part, if it has its own. Nothing for a helper shape.
    pub(super) fn of_part(&self, object: u32, part: u32) -> Option<Option<u32>> {
        let part = self.parts.get(&(object, part)).copied().unwrap_or_default();
        (!part.helper).then_some(part.filament)
    }

    /// The same for the part a triangle belongs to.
    pub(super) fn of_triangle(&self, object: u32, triangle: usize) -> Option<Option<u32>> {
        let part = self
            .ranges
            .get(&object)
            .and_then(|ranges| {
                let after = ranges.partition_point(|(first, _, _)| *first <= triangle);
                ranges.get(after.checked_sub(1)?)
            })
            .filter(|(_, last, _)| triangle <= *last)
            .map(|(_, _, part)| *part)
            .unwrap_or_default();
        (!part.helper).then_some(part.filament)
    }

    fn read_parts(&mut self, bytes: &[u8]) {
        let mut reader = quick_xml::Reader::from_reader(bytes);
        let mut buf = Vec::new();
        let mut object = None;
        let mut part: Option<(PartPlace, PartUse)> = None;
        for _ in 0..MAX_PARTS * 100 {
            buf.clear();
            let event = match reader.read_event_into(&mut buf) {
                Ok(event) => event,
                Err(_) => break,
            };
            match event {
                Event::Start(element) => match element.local_name().as_ref() {
                    "object" => object = number(&element, "id"),
                    "part" => {
                        let helper = text(&element, "subtype")
                            .is_some_and(|subtype| subtype != "normal_part");
                        part = number(&element, "id").map(|id| {
                            (
                                PartPlace::Part(id),
                                PartUse {
                                    helper,
                                    ..PartUse::default()
                                },
                            )
                        });
                    }
                    "volume" => {
                        part = number(&element, "firstid")
                            .zip(number(&element, "lastid"))
                            .map(|(first, last)| {
                                (
                                    PartPlace::Range(first as usize, last as usize),
                                    PartUse::default(),
                                )
                            });
                    }
                    _ => {}
                },
                Event::Empty(element) if element.local_name().as_ref() == "metadata" => {
                    let (Some(key), Some(value)) = (text(&element, "key"), text(&element, "value"))
                    else {
                        continue;
                    };
                    match (key.as_str(), &mut part, object) {
                        ("extruder", part, Some(object)) => {
                            let Some(filament) = value.trim().parse().ok().filter(|n| *n > 0)
                            else {
                                continue;
                            };
                            match part {
                                Some((_, part)) => part.filament = Some(filament),
                                None => {
                                    self.objects.insert(object, filament);
                                }
                            }
                        }
                        ("volume_type", Some((_, part)), _) => part.helper = value != "ModelPart",
                        _ => {}
                    }
                }
                Event::End(element) => match element.local_name().as_ref() {
                    "object" => object = None,
                    "part" | "volume" => match (object, part.take()) {
                        (Some(object), Some((PartPlace::Part(id), found))) => {
                            self.parts.insert((object, id), found);
                        }
                        (Some(object), Some((PartPlace::Range(first, last), found))) => {
                            self.ranges
                                .entry(object)
                                .or_default()
                                .push((first, last, found));
                        }
                        _ => {}
                    },
                    _ => {}
                },
                Event::DocType(_) | Event::Eof => break,
                _ => {}
            }
        }
        for ranges in self.ranges.values_mut() {
            ranges.sort_by_key(|(first, _, _)| *first);
        }
    }
}

enum PartPlace {
    Part(u32),
    Range(usize, usize),
}

fn text(element: &BytesStart<'_>, name: &str) -> Option<String> {
    let attribute = element.try_get_attribute(name).ok()??;
    Some(attribute.value.into_owned())
}

fn number(element: &BytesStart<'_>, name: &str) -> Option<u32> {
    text(element, name)?.trim().parse().ok()
}

fn colors_of<'a>(values: impl Iterator<Item = &'a str>) -> Vec<Option<u32>> {
    values
        .take(MAX_FILAMENTS)
        .map(|value| parse_color(value.trim().trim_matches('"')))
        .collect()
}

/// `; extruder_colour = #FF8000;#00FF00`. An extruder without a color of its own shows that of its filament.
fn prusa_colors(settings: &str) -> Vec<Option<u32>> {
    let list = |name: &str| {
        settings
            .lines()
            .filter_map(|line| line.trim_start_matches([';', ' ']).split_once('='))
            .find(|(key, _)| key.trim() == name)
            .map(|(_, value)| colors_of(value.split(';')))
            .unwrap_or_default()
    };
    let (own, filament) = (list("extruder_colour"), list("filament_colour"));
    (0..own.len().max(filament.len()))
        .map(|place| {
            let at = |colors: &[Option<u32>]| colors.get(place).copied().flatten();
            at(&own).or_else(|| at(&filament))
        })
        .collect()
}
