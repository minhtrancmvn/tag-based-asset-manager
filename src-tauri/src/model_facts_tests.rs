use super::*;
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

fn package(parts: &[(&str, &[u8])]) -> Cursor<Vec<u8>> {
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body) in parts {
        writer
            .start_file(*name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(body).unwrap();
    }
    Cursor::new(writer.finish().unwrap().into_inner())
}

fn model(metadata: &str) -> String {
    format!(
        r#"<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">{metadata}<resources><metadata name="Title">Not this</metadata></resources><build/></model>"#
    )
}

#[test]
fn reads_what_a_model_site_wrote_into_a_3mf() {
    let root = model(
        r#"<metadata name="Application">BambuStudio-01.10.00.89</metadata><metadata name="Title">Flexi &amp; Dragon</metadata><metadata name="Designer">Ann</metadata><metadata name="License">CC BY</metadata><metadata name="Description">&lt;p&gt;Prints  &lt;b&gt;flat&lt;/b&gt;.&lt;/p&gt;&lt;p&gt;Walls &amp;lt; 2 mm&lt;/p&gt;</metadata><metadata name="Copyright">x</metadata>"#,
    );
    let plates = br#"<config><plate><metadata key="prediction" value="5000"/><metadata key="weight" value="20"/><filament id="1" type="PLA" used_m="5" used_g="15.5"/><filament id="2" type="PETG" used_g="4.5"/></plate><plate><metadata key="prediction" value="400"/><filament id="1" type="PLA" used_g="1"/></plate></config>"#;
    let settings = br#"{"layer_height": "0.2", "nozzle_diameter": ["0.4"], "filament_type": ["PLA", "PETG", "TPU"], "printer_model": "Bambu Lab X1", "other": 4}"#;
    let links = br#"<Relationships><Relationship Target="/3D/root.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/><Relationship Target="/Metadata/own.png" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/></Relationships>"#;
    let facts = read(
        "3mf",
        package(&[
            ("_rels/.rels", links),
            ("3D/root.model", root.as_bytes()),
            ("Metadata/plate_1.png", b"not a picture"),
            ("Metadata/own.png", PNG),
            ("Metadata/slice_info.config", plates),
            ("Metadata/project_settings.config", settings),
        ]),
    )
    .unwrap();
    assert_eq!(facts.title.as_deref(), Some("Flexi & Dragon"));
    assert_eq!(facts.designer.as_deref(), Some("Ann"));
    assert_eq!(facts.license.as_deref(), Some("CC BY"));
    assert_eq!(
        facts.description.as_deref(),
        Some("Prints flat.\nWalls < 2 mm")
    );
    assert_eq!(
        facts.application.as_deref(),
        Some("BambuStudio 01.10.00.89")
    );
    assert!(facts.picture.unwrap().starts_with("data:image/png;base64,"));
    let print = facts.print.unwrap();
    assert_eq!(print.seconds, Some(5400));
    assert_eq!(print.grams, Some(21.0));
    assert_eq!(print.materials, ["PLA", "PETG"]);
    assert_eq!(print.layer_height, Some(0.2));
    assert_eq!(print.nozzle, Some(0.4));
    assert_eq!(print.printer.as_deref(), Some("Bambu Lab X1"));
    assert_eq!(print.picture, None);
}

#[test]
fn a_3mf_that_says_nothing_has_no_facts() {
    let root = model(r#"<metadata name="Title"></metadata>"#);
    let facts = read("3mf", package(&[("3D/3dmodel.model", root.as_bytes())])).unwrap();
    assert_eq!(facts, ModelFacts::default());
    let not_sliced = br#"<config><header><header_item key="a" value="b"/></header></config>"#;
    let facts = read(
        "3mf",
        package(&[("Metadata/slice_info.config", not_sliced)]),
    )
    .unwrap();
    assert_eq!(facts, ModelFacts::default());
}

#[test]
fn reads_the_settings_of_a_prusaslicer_project() {
    let settings = b"; layer_height = 0.15\n; filament_type = PETG\n; printer_model = MK4\n";
    let facts = read("3mf", package(&[("Metadata/Slic3r_PE.config", settings)])).unwrap();
    let print = facts.print.unwrap();
    assert_eq!(print.layer_height, Some(0.15));
    assert_eq!(print.materials, ["PETG"]);
    assert_eq!(print.seconds, None);
}

#[test]
fn lists_the_plates_of_a_project() {
    let settings = br#"<config><object id="1"><metadata key="name" value="Cube"/></object><plate><metadata key="plater_id" value="1"/><metadata key="plater_name" value="Body &amp; head"/><model_instance><metadata key="object_id" value="1"/></model_instance><model_instance><metadata key="object_id" value="2"/></model_instance></plate><plate><metadata key="plater_id" value="3"/><metadata key="plater_name" value=""/></plate><assemble/></config>"#;
    let sliced = br#"<config><plate><metadata key="index" value="1"/><metadata key="prediction" value="5000"/><metadata key="weight" value="20.5"/></plate></config>"#;
    let facts = read(
        "3mf",
        package(&[
            ("Metadata/model_settings.config", settings),
            ("Metadata/slice_info.config", sliced),
            ("Metadata/plate_1.png", PNG),
            ("Metadata/plate_3.png", b"not a picture"),
        ]),
    )
    .unwrap();
    let [first, last] = &facts.plates[..] else {
        panic!("{:?}", facts.plates)
    };
    assert_eq!(first.name.as_deref(), Some("Body & head"));
    assert_eq!((first.objects, first.seconds), (Some(2), Some(5000)));
    assert_eq!(first.grams, Some(20.5));
    assert!(first.picture.is_some());
    assert_eq!(
        last,
        &Plate {
            number: 3,
            ..Plate::default()
        }
    );

    let one = br#"<config><plate><metadata key="plater_id" value="1"/></plate></config>"#;
    let facts = read("3mf", package(&[("Metadata/model_settings.config", one)])).unwrap();
    assert!(facts.plates.is_empty());
}

#[test]
fn a_document_type_ends_the_reading() {
    let root = format!(
        r#"<!DOCTYPE m [<!ENTITY a "aaaa">]>{}"#,
        model(r#"<metadata name="Title">&a;</metadata>"#).replace(r#"<?xml version="1.0"?>"#, "")
    );
    let facts = read("3mf", package(&[("3D/3dmodel.model", root.as_bytes())])).unwrap();
    assert_eq!(facts, ModelFacts::default());
}

#[test]
fn reads_a_freecad_drawing() {
    let document = br#"<?xml version='1.0'?><Document SchemaVersion="4" ProgramVersion="0.21R33"><Properties Count="3"><Property name="Comment" type="App::PropertyString"><String value="Two parts"/></Property><Property name="CreatedBy"><String value="Ann"/></Property><Property name="Label"><String value="Bracket"/></Property><Property name="License"><String value=""/></Property></Properties><Objects Count="1"/><Property name="License"><String value="no"/></Property></Document>"#;
    let facts = read(
        "FCStd",
        package(&[
            ("Document.xml", document),
            ("thumbnails/Thumbnail.png", PNG),
        ]),
    )
    .unwrap();
    assert!(facts.picture.is_some());
    assert_eq!(facts.title.as_deref(), Some("Bracket"));
    assert_eq!(facts.designer.as_deref(), Some("Ann"));
    assert_eq!(facts.description.as_deref(), Some("Two parts"));
    assert_eq!(facts.license, None);
    assert_eq!(facts.application.as_deref(), Some("FreeCAD 0.21R33"));
}

fn blend(new: bool) -> Vec<u8> {
    let mut bytes = if new {
        b"BLENDER17-01v0503".to_vec()
    } else {
        b"BLENDER-v405".to_vec()
    };
    let mut block = |code: &[u8; 4], body: &[u8]| {
        bytes.extend_from_slice(code);
        if new {
            bytes.extend_from_slice(&[0; 12]);
            bytes.extend_from_slice(&(body.len() as u64).to_le_bytes());
            bytes.extend_from_slice(&[0; 8]);
        } else {
            bytes.extend_from_slice(&(body.len() as u32).to_le_bytes());
            bytes.extend_from_slice(&[0; 16]);
        }
        bytes.extend_from_slice(body);
    };
    block(b"REND", &[0; 72]);
    let mut picture = Vec::new();
    picture.extend_from_slice(&1u32.to_le_bytes());
    picture.extend_from_slice(&2u32.to_le_bytes());
    picture.extend_from_slice(&[0, 0, 255, 255, 255, 0, 0, 255]);
    block(b"TEST", &picture);
    block(b"ENDB", &[]);
    bytes
}

#[test]
fn shows_the_picture_of_a_blender_file_the_right_way_up() {
    use base64::Engine;
    for (new, name) in [(false, "Blender 4.5"), (true, "Blender 5.3")] {
        let facts = read("blend", Cursor::new(blend(new))).unwrap();
        assert_eq!(facts.application.as_deref(), Some(name));
        let picture = facts.picture.unwrap();
        let png = base64::engine::general_purpose::STANDARD
            .decode(picture.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        let picture = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(picture.get_pixel(0, 0).0, [255, 0, 0, 255]);
        assert_eq!(picture.get_pixel(0, 1).0, [0, 0, 255, 255]);
    }
}

#[test]
fn refuses_what_it_cannot_read() {
    let compressed = b"\x28\xb5\x2f\xfd00000000000000".to_vec();
    assert!(read("blend", Cursor::new(compressed))
        .unwrap_err()
        .contains("compressed"));
    for (extension, bytes) in [("blend", &b"short"[..]), ("3mf", b"no zip"), ("fcstd", b"")] {
        assert!(read(extension, Cursor::new(bytes.to_vec())).is_err());
    }
    // Cut in the middle of the picture: still a Blender file, without one.
    let mut cut = blend(false);
    cut.truncate(12 + 24 + 72 + 24 + 10);
    assert_eq!(read("blend", Cursor::new(cut)).unwrap().picture, None);
}

#[test]
fn long_texts_are_cut() {
    let long = "ab ".repeat(2_000);
    assert_eq!(plain(&long, MAX_LINE).unwrap().chars().count(), 201);
    assert_eq!(plain("  <br/> ", MAX_DESCRIPTION), None);
}

#[test]
fn the_page_reads_the_same_names() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/model-facts.json")).unwrap();
    let full = ModelFacts {
        picture: Some("data:image/png;base64,iVBORw0KGgpyZXN0".into()),
        title: Some("Flexi Dragon".into()),
        designer: Some("Ann".into()),
        license: Some("CC BY".into()),
        description: Some("Prints flat.\nNo supports.".into()),
        application: Some("BambuStudio 01.10.00.89".into()),
        print: Some(PrintFacts {
            seconds: Some(5400),
            materials: vec!["PLA".into()],
            ..PrintFacts::default()
        }),
        plates: vec![
            Plate {
                number: 1,
                name: Some("Body".into()),
                objects: Some(2),
                seconds: Some(3600),
                grams: Some(12.5),
                picture: Some("data:image/png;base64,iVBORw0KGgpyZXN0".into()),
            },
            Plate {
                number: 2,
                ..Plate::default()
            },
        ],
    };
    assert_eq!(serde_json::to_value(full).unwrap(), fixture["full"]);
    assert_eq!(
        serde_json::to_value(ModelFacts::default()).unwrap(),
        fixture["empty"]
    );
}
