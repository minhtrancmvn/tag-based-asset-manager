use super::model_colors::{painted_with, parse_color, place_in};
use super::*;
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

const RED: u32 = 0xff0000;
const GREEN: u32 = 0x00ff00;
const BLUE: u32 = 0x0000ff;
const PROJECT: &str = r##"{"filament_colour":["#FF0000","#00FF00FF","#0000FF"]}"##;

fn read(parts: &[(&str, &str)]) -> Mesh {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body) in parts {
        writer
            .start_file(*name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(body.as_bytes()).unwrap();
    }
    let bytes = writer.finish().unwrap();
    parse(ModelFormat::ThreeMf, bytes, &Limits::default(), &|| false).unwrap()
}

fn model(resources: &str, build: &str) -> String {
    format!(
        r#"<model unit="millimeter" xmlns="{CORE_NS}" xmlns:m="{MATERIAL_NS}" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06"><resources>{resources}</resources><build>{build}</build></model>"#
    )
}

/// An object whose triangles carry `triangles` as further attributes.
fn object(id: u32, attributes: &str, triangles: &[&str]) -> String {
    let triangles: String = triangles
        .iter()
        .map(|more| format!(r#"<triangle v1="0" v2="1" v3="2" {more}/>"#))
        .collect();
    format!(
        r#"<object id="{id}" {attributes}><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles>{triangles}</triangles></mesh></object>"#
    )
}

#[test]
fn materials_color_objects_and_triangles() {
    let resources = format!(
        r##"<basematerials id="5"><base name="a" displaycolor="#FF0000"/><base name="b" displaycolor="#00FF00FF"/></basematerials><m:colorgroup id="6"><m:color color="#0000FF"/></m:colorgroup>{}"##,
        object(
            1,
            r#"pid="5" pindex="1""#,
            &["", r#"pid="5" p1="0""#, r#"pid="6" p1="0""#, r#"p1="0""#]
        )
    );
    let mesh = read(&[(
        DEFAULT_MODEL_PART,
        &model(&resources, r#"<item objectid="1"/>"#),
    )]);
    assert_eq!(mesh.colors, [(1, GREEN), (2, RED), (1, BLUE)]);
    assert_eq!(mesh.triangle_count(), 4);
}

#[test]
fn a_model_of_one_color_stays_plain() {
    let resources = format!(
        r##"<basematerials id="5"><base name="a" displaycolor="#FF0000"/></basematerials>{}"##,
        object(1, r#"pid="5" pindex="0""#, &["", ""])
    );
    let mesh = read(&[(
        DEFAULT_MODEL_PART,
        &model(&resources, r#"<item objectid="1"/>"#),
    )]);
    assert!(mesh.colors.is_empty());
}

#[test]
fn parts_of_a_slicer_project_have_the_color_of_their_filament() {
    let resources = format!(
        r#"{}{}{}{}<object id="9"><components><component objectid="1"/><component objectid="2"/><component objectid="3"/><component objectid="4"/></components></object>"#,
        object(1, "", &[""]),
        object(2, "", &["", r#"paint_color="0C""#]),
        object(3, "", &["", ""]),
        object(4, "", &[""]),
    );
    let settings = r#"<config><object id="9"><metadata key="extruder" value="2"/>
        <part id="1" subtype="normal_part"><metadata key="name" value="x"/></part>
        <part id="2" subtype="normal_part"><metadata key="extruder" value="1"/></part>
        <part id="3" subtype="modifier_part"><metadata key="extruder" value="3"/></part>
      </object></config>"#;
    let parts = model(&resources, r#"<item objectid="9"/>"#);
    let mesh = read(&[
        (DEFAULT_MODEL_PART, &parts),
        ("Metadata/project_settings.config", PROJECT),
        ("Metadata/model_settings.config", settings),
    ]);
    // Part 1 and 4 follow the object, part 3 is only a helper of the slicer.
    assert_eq!(mesh.colors, [(2, GREEN), (1, RED), (1, BLUE)]);
    // Settings that can't be read change nothing about the shape.
    let mesh = read(&[
        (DEFAULT_MODEL_PART, &parts),
        ("Metadata/project_settings.config", "{"),
        ("Metadata/model_settings.config", "<config"),
    ]);
    assert!(mesh.colors.is_empty());
    assert_eq!(mesh.triangle_count(), 6);
}

#[test]
fn parts_of_prusaslicer_are_ranges_of_triangles() {
    let resources = object(1, "", &["", "", "", r#"slic3rpe:mmu_segmentation="8""#, ""]);
    let settings = r#"<config><object id="1" instances_count="1"><metadata type="object" key="extruder" value="3"/>
        <volume firstid="2" lastid="2"><metadata type="volume" key="volume_type" value="ParameterModifier"/></volume>
        <volume firstid="0" lastid="1"><metadata type="volume" key="volume_type" value="ModelPart"/><metadata type="volume" key="extruder" value="1"/></volume>
      </object></config>"#;
    let mesh = read(&[
        (
            DEFAULT_MODEL_PART,
            &model(&resources, r#"<item objectid="1"/>"#),
        ),
        (
            "Metadata/Slic3r_PE.config",
            "; extruder_colour = #FF0000;\"\";#0000FF\n; filament_colour = #111111;#00FF00;#222222\n",
        ),
        ("Metadata/Slic3r_PE_model.config", settings),
    ]);
    assert_eq!(mesh.colors, [(2, RED), (1, GREEN), (1, BLUE)]);
}

#[test]
fn a_painted_triangle_has_the_color_of_its_largest_part() {
    assert_eq!(painted_with("4"), Some(1));
    assert_eq!(painted_with("8"), Some(2));
    assert_eq!(painted_with("0C"), Some(3));
    assert_eq!(painted_with("2C"), Some(5));
    assert_eq!(painted_with("1FC"), Some(19));
    // Unpainted, or nothing but damage.
    for text in ["", "0", "C", "1", "xyz", "é"] {
        assert_eq!(painted_with(text), None, "{text}");
    }
    // Four pieces: one of filament 1, three of filament 2.
    assert_eq!(painted_with("48883"), Some(2));
    // Most of it is not painted.
    assert_eq!(painted_with("80003"), None);
    // Halves and quarters: 1 and 2 on one half, 2 on the other.
    assert_eq!(painted_with("88411"), Some(2));
    assert_eq!(painted_with(&"3".repeat(100_000)), None);
}

#[test]
fn colors_are_read_strictly_and_limited_in_number() {
    assert_eq!(parse_color(" #ff8000 "), Some(0xff8000));
    assert_eq!(parse_color("#FF800080"), Some(0xff8000));
    for text in ["", "ff8000", "#ff80", "#ff80zz", "#+f8000", "#ééé"] {
        assert_eq!(parse_color(text), None, "{text}");
    }
    let mut palette = Vec::new();
    let places: Vec<u8> = (0..300)
        .map(|color| place_in(&mut palette, color))
        .collect();
    assert_eq!(palette.len(), 256);
    assert_eq!((places[254], places[255], places[299]), (254, 255, 255));
    assert_eq!(palette[255], NO_COLOR);
}

#[test]
fn colors_follow_the_indices_in_the_encoded_mesh() {
    let mesh = Mesh {
        positions: vec![0.0; 9],
        indices: vec![0, 1, 2, 0, 2, 1],
        millimetres: false,
        colors: vec![(1, RED), (1, NO_COLOR)],
    };
    let bytes = encode(&mesh);
    let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let at = 20 + 36 + 24;
    assert_eq!(word(16), FLAG_COLORS);
    assert_eq!(
        [
            word(at),
            word(at + 4),
            word(at + 8),
            word(at + 12),
            word(at + 16)
        ],
        [2, 1, RED, 1, NO_COLOR]
    );
    assert_eq!(bytes.len(), at + 20);
}
