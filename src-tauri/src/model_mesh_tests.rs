use super::*;
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

fn never() -> bool {
    false
}

fn parse_bytes(format: ModelFormat, bytes: &[u8]) -> Result<Mesh, ModelError> {
    parse(
        format,
        Cursor::new(bytes.to_vec()),
        &Limits::default(),
        &never,
    )
}

fn parse_with(format: ModelFormat, bytes: &[u8], limits: Limits) -> Result<Mesh, ModelError> {
    parse(format, Cursor::new(bytes.to_vec()), &limits, &never)
}

fn small_limits(triangles: usize, vertices: usize, unpacked: u64) -> Limits {
    Limits {
        max_triangles: triangles,
        max_vertices: vertices,
        max_unpacked: unpacked,
    }
}

fn triangles(mesh: &Mesh) -> Vec<[[f32; 3]; 3]> {
    let point = |index: u32| {
        let at = index as usize * 3;
        [
            mesh.positions[at],
            mesh.positions[at + 1],
            mesh.positions[at + 2],
        ]
    };
    mesh.indices
        .as_chunks::<3>()
        .0
        .iter()
        .map(|corners| [point(corners[0]), point(corners[1]), point(corners[2])])
        .collect()
}

// ------------------------------------------------------------ STL

fn binary_stl(header: &[u8], facets: &[[[f32; 3]; 3]]) -> Vec<u8> {
    let mut bytes = vec![0u8; 80];
    bytes[..header.len()].copy_from_slice(header);
    bytes.extend_from_slice(&(facets.len() as u32).to_le_bytes());
    for facet in facets {
        bytes.extend_from_slice(&[0u8; 12]);
        for corner in facet {
            for value in corner {
                bytes.extend_from_slice(&value.to_le_bytes());
            }
        }
        bytes.extend_from_slice(&[0u8; 2]);
    }
    bytes
}

const SQUARE: [[[f32; 3]; 3]; 2] = [
    [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0]],
    [[0.0, 0.0, 0.0], [1.0, 1.0, 0.0], [0.0, 1.0, 0.0]],
];

#[test]
fn binary_stl_merges_shared_corners() {
    let mesh = parse_bytes(ModelFormat::Stl, &binary_stl(b"binary", &SQUARE)).unwrap();
    assert_eq!(mesh.triangle_count(), 2);
    assert_eq!(mesh.vertex_count(), 4);
    assert_eq!(triangles(&mesh), SQUARE.to_vec());
    assert!(!mesh.millimetres);
}

#[test]
fn binary_stl_whose_header_starts_with_solid_is_still_binary() {
    let mesh = parse_bytes(
        ModelFormat::Stl,
        &binary_stl(b"solid exported badly", &SQUARE),
    )
    .unwrap();
    assert_eq!(mesh.triangle_count(), 2);
}

#[test]
fn ascii_stl_reads_facets_and_fans_longer_loops() {
    let text = "solid demo\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 1 0 0\n   vertex 1 1 0\n   vertex 0 1 0\n  endloop\n endfacet\nendsolid demo\n";
    let mesh = parse_bytes(ModelFormat::Stl, text.as_bytes()).unwrap();
    assert_eq!(mesh.triangle_count(), 2);
    assert_eq!(triangles(&mesh), SQUARE.to_vec());
}

#[test]
fn stl_rejects_truncated_and_non_finite_data() {
    let mut truncated = binary_stl(b"", &SQUARE);
    truncated.truncate(84 + 60);
    assert_eq!(
        parse_bytes(ModelFormat::Stl, &truncated),
        Err(ModelError::Damaged)
    );
    let nan = binary_stl(
        b"",
        &[[[f32::NAN, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0]]],
    );
    assert_eq!(
        parse_bytes(ModelFormat::Stl, &nan),
        Err(ModelError::Damaged)
    );
    assert_eq!(
        parse_bytes(ModelFormat::Stl, b"not a model"),
        Err(ModelError::Damaged)
    );
    let text = "solid x\nouter loop\nvertex 0 0 nope\nendloop\n";
    assert_eq!(
        parse_bytes(ModelFormat::Stl, text.as_bytes()),
        Err(ModelError::Damaged)
    );
}

#[test]
fn stl_refuses_more_triangles_than_the_limit_before_reading_them() {
    let bytes = binary_stl(b"", &SQUARE);
    assert_eq!(
        parse_with(ModelFormat::Stl, &bytes, small_limits(1, 100, 1 << 20)),
        Err(ModelError::TooManyTriangles)
    );
}

#[test]
fn stl_rejects_an_over_long_line() {
    let mut text = b"solid x\n".to_vec();
    text.extend(std::iter::repeat_n(b'a', MAX_LINE_BYTES + 1));
    assert_eq!(
        parse_bytes(ModelFormat::Stl, &text),
        Err(ModelError::Damaged)
    );
}

#[test]
fn stl_with_only_degenerate_triangles_has_nothing_to_show() {
    let flat = binary_stl(b"", &[[[0.0, 0.0, 0.0], [0.0, 0.0, 0.0], [1.0, 1.0, 0.0]]]);
    assert_eq!(parse_bytes(ModelFormat::Stl, &flat), Err(ModelError::Empty));
}

// ------------------------------------------------------------ OBJ

#[test]
fn obj_reads_slash_forms_negative_indices_and_quads() {
    let text = "# comment\nmtllib other.mtl\no square\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0 1.0\nvt 0 0\nvn 0 0 1\nusemtl red\nf 1/1/1 2//1 3/1 4\nf -4 -3 -2\n";
    let mesh = parse_bytes(ModelFormat::Obj, text.as_bytes()).unwrap();
    assert_eq!(mesh.vertex_count(), 4);
    assert_eq!(mesh.indices, vec![0, 1, 2, 0, 2, 3, 0, 1, 2]);
}

#[test]
fn obj_allows_faces_before_their_vertices_but_checks_every_index() {
    let forward = "f 1 2 3\nv 0 0 0\nv 1 0 0\nv 0 1 0\n";
    assert_eq!(
        parse_bytes(ModelFormat::Obj, forward.as_bytes())
            .unwrap()
            .triangle_count(),
        1
    );
    let out_of_range = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 4\n";
    assert_eq!(
        parse_bytes(ModelFormat::Obj, out_of_range.as_bytes()),
        Err(ModelError::Damaged)
    );
    assert_eq!(
        parse_bytes(ModelFormat::Obj, b"v 0 0 0\nf 0 1 2\n"),
        Err(ModelError::Damaged)
    );
    assert_eq!(
        parse_bytes(ModelFormat::Obj, b"v 0 0 0\nf -5 1 1\n"),
        Err(ModelError::Damaged)
    );
    assert_eq!(
        parse_bytes(ModelFormat::Obj, b"v 0 0 0\nf 1 1\n"),
        Err(ModelError::Damaged)
    );
}

#[test]
fn obj_without_faces_has_nothing_to_show() {
    assert_eq!(
        parse_bytes(ModelFormat::Obj, b"v 0 0 0\nv 1 0 0\n"),
        Err(ModelError::Empty)
    );
}

#[test]
fn obj_caps_vertices() {
    let text = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";
    assert_eq!(
        parse_with(
            ModelFormat::Obj,
            text.as_bytes(),
            small_limits(10, 2, 1 << 20)
        ),
        Err(ModelError::TooManyVertices)
    );
}

// ------------------------------------------------------------ 3MF

const RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>"#;

const TRIANGLE_OBJECT: &str = r#"<object id="1" type="model"><mesh>
  <vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>
  <triangles><triangle v1="0" v2="1" v3="2"/></triangles>
</mesh></object>"#;

fn model(unit: &str, resources: &str, build: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<model unit="{unit}" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
  xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"
  xmlns:s="http://schemas.microsoft.com/3dmanufacturing/slice/2015/07">
  <resources>{resources}</resources>
  <build>{build}</build>
</model>"#
    )
}

fn package(parts: &[(&str, &str)]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body) in parts {
        writer
            .start_file(
                *name,
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
            )
            .unwrap();
        writer.write_all(body.as_bytes()).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

#[test]
fn threemf_reads_the_root_part_named_by_the_package_relationships() {
    let root = model("millimeter", TRIANGLE_OBJECT, r#"<item objectid="1"/>"#);
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &root)]);
    let mesh = parse_bytes(ModelFormat::ThreeMf, &bytes).unwrap();
    assert!(mesh.millimetres);
    assert_eq!(
        triangles(&mesh),
        vec![[[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]]
    );
}

#[test]
fn threemf_without_relationships_falls_back_to_the_usual_part_name() {
    let root = model("millimeter", TRIANGLE_OBJECT, r#"<item objectid="1"/>"#);
    let bytes = package(&[("3D/3DModel.model", &root)]);
    assert_eq!(
        parse_bytes(ModelFormat::ThreeMf, &bytes)
            .unwrap()
            .triangle_count(),
        1
    );
}

#[test]
fn threemf_converts_units_and_applies_item_transforms() {
    let root = model(
        "inch",
        TRIANGLE_OBJECT,
        r#"<item objectid="1" transform="2 0 0 0 1 0 0 0 1 10 0 0"/>"#,
    );
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &root)]);
    let mesh = parse_bytes(ModelFormat::ThreeMf, &bytes).unwrap();
    // Vertices scale by 25.4 mm per inch; the item doubles x and moves 10 inches along x.
    assert_eq!(
        triangles(&mesh),
        vec![[[254.0, 0.0, 0.0], [304.8, 0.0, 0.0], [254.0, 25.4, 0.0]]]
    );
}

#[test]
fn threemf_expands_instances_and_nested_components() {
    let resources = format!(
        r#"{TRIANGLE_OBJECT}
        <object id="2"><components>
          <component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 5"/>
          <component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 7"/>
        </components></object>"#
    );
    let root = model(
        "millimeter",
        &resources,
        r#"<item objectid="2"/><item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 0 0"/>"#,
    );
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &root)]);
    let mesh = parse_bytes(ModelFormat::ThreeMf, &bytes).unwrap();
    let z: Vec<f32> = triangles(&mesh)
        .iter()
        .map(|triangle| triangle[0][2])
        .collect();
    let x: Vec<f32> = triangles(&mesh)
        .iter()
        .map(|triangle| triangle[0][0])
        .collect();
    assert_eq!(z, vec![5.0, 7.0, 0.0]);
    assert_eq!(x, vec![0.0, 0.0, 100.0]);
}

#[test]
fn threemf_follows_production_paths_into_other_parts() {
    // Bambu Studio keeps each object's mesh in its own part and references it from the root.
    let object_part = model("millimeter", TRIANGLE_OBJECT, "");
    let root = model(
        "millimeter",
        r#"<object id="5"><components><component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 3"/></components></object>"#,
        r#"<item objectid="5"/>"#,
    );
    let bytes = package(&[
        ("_rels/.rels", RELS),
        ("3D/3dmodel.model", &root),
        ("3D/Objects/object_1.model", &object_part),
    ]);
    let mesh = parse_bytes(ModelFormat::ThreeMf, &bytes).unwrap();
    assert_eq!(triangles(&mesh)[0][0], [0.0, 0.0, 3.0]);
}

#[test]
fn threemf_ignores_vertices_from_other_namespaces() {
    // An extension may reuse the core local names, even inside a core mesh; only core elements are geometry.
    let resources = r#"<object id="1"><mesh xmlns:x="http://example.com/other-extension">
      <vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/><x:vertex x="9" y="9" z="9"/></vertices>
      <triangles><triangle v1="0" v2="1" v3="2"/><x:triangle v1="0" v2="1" v3="3"/></triangles>
    </mesh></object>
    <s:slicestack id="9"><s:slice ztop="1"><s:vertices><s:vertex x="5" y="5"/></s:vertices></s:slice></s:slicestack>"#;
    let root = model("millimeter", resources, r#"<item objectid="1"/>"#);
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &root)]);
    let mesh = parse_bytes(ModelFormat::ThreeMf, &bytes).unwrap();
    assert_eq!((mesh.vertex_count(), mesh.triangle_count()), (3, 1));
}

#[test]
fn threemf_rejects_cycles_missing_objects_and_bad_indices() {
    let cycle = model(
        "millimeter",
        r#"<object id="1"><components><component objectid="2"/></components></object>
           <object id="2"><components><component objectid="1"/></components></object>"#,
        r#"<item objectid="1"/>"#,
    );
    let missing = model("millimeter", TRIANGLE_OBJECT, r#"<item objectid="7"/>"#);
    let bad_index = model(
        "millimeter",
        r#"<object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>"#,
        r#"<item objectid="1"/>"#,
    );
    let bad_unit = model("parsec", TRIANGLE_OBJECT, r#"<item objectid="1"/>"#);
    let traversal = model(
        "millimeter",
        r#"<object id="5"><components><component p:path="/3D/../secret.model" objectid="1"/></components></object>"#,
        r#"<item objectid="5"/>"#,
    );
    for body in [cycle, missing, bad_index, bad_unit, traversal] {
        let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &body)]);
        assert_eq!(
            parse_bytes(ModelFormat::ThreeMf, &bytes),
            Err(ModelError::Damaged)
        );
    }
}

#[test]
fn threemf_refuses_doctype_and_never_expands_entities() {
    let doctype = r#"<?xml version="1.0"?><!DOCTYPE model [<!ENTITY a "aaaa">]><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources/><build/></model>"#;
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", doctype)]);
    assert_eq!(
        parse_bytes(ModelFormat::ThreeMf, &bytes),
        Err(ModelError::Unsupported("an XML document type declaration"))
    );
    let entity = model(
        "millimeter",
        r#"<object id="1"><mesh><vertices><vertex x="&a;" y="0" z="0"/></vertices></mesh></object>"#,
        r#"<item objectid="1"/>"#,
    );
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &entity)]);
    assert_eq!(
        parse_bytes(ModelFormat::ThreeMf, &bytes),
        Err(ModelError::Damaged)
    );
}

#[test]
fn threemf_caps_unpacked_bytes_triangles_and_nesting() {
    let root = model("millimeter", TRIANGLE_OBJECT, r#"<item objectid="1"/>"#);
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &root)]);
    assert_eq!(
        parse_with(ModelFormat::ThreeMf, &bytes, small_limits(10, 10, 600)),
        Err(ModelError::UnpackedTooLarge)
    );
    let two = model(
        "millimeter",
        TRIANGLE_OBJECT,
        r#"<item objectid="1"/><item objectid="1"/>"#,
    );
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &two)]);
    assert_eq!(
        parse_with(ModelFormat::ThreeMf, &bytes, small_limits(1, 100, 1 << 20)),
        Err(ModelError::TooManyTriangles)
    );
    let deep = format!(
        "{}{}",
        "<a>".repeat(MAX_XML_DEPTH + 1),
        "</a>".repeat(MAX_XML_DEPTH + 1)
    );
    let nested = model("millimeter", &deep, "");
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &nested)]);
    assert_eq!(
        parse_bytes(ModelFormat::ThreeMf, &bytes),
        Err(ModelError::Damaged)
    );
}

#[test]
fn threemf_rejects_non_packages_and_missing_parts() {
    assert_eq!(
        parse_bytes(ModelFormat::ThreeMf, b"not a zip"),
        Err(ModelError::Damaged)
    );
    let bytes = package(&[("_rels/.rels", RELS)]);
    assert_eq!(
        parse_bytes(ModelFormat::ThreeMf, &bytes),
        Err(ModelError::Damaged)
    );
    let empty = model("millimeter", TRIANGLE_OBJECT, "");
    let bytes = package(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &empty)]);
    assert_eq!(
        parse_bytes(ModelFormat::ThreeMf, &bytes),
        Err(ModelError::Empty)
    );
}

#[test]
fn zip_entry_count_reads_the_directory_record() {
    let bytes = package(&[("a", "1"), ("b", "2"), ("c", "3")]);
    assert_eq!(zip_entry_count(&mut Cursor::new(bytes)).unwrap(), 3);
    // A forged record claiming 65,534 entries is refused before the ZIP reader loads the directory.
    let mut forged = package(&[("_rels/.rels", RELS)]);
    let at = forged.len() - 22;
    forged[at + 10..at + 12].copy_from_slice(&65_534u16.to_le_bytes());
    assert_eq!(
        parse_bytes(ModelFormat::ThreeMf, &forged),
        Err(ModelError::Unsupported("more than 10,000 package entries"))
    );
}

#[test]
fn part_names_decode_percent_escapes_and_refuse_traversal() {
    assert_eq!(
        part_name("/3D/Big%20Part.model").as_deref(),
        Some("3D/Big Part.model")
    );
    assert_eq!(part_name("/3D/../x.model"), None);
    assert_eq!(part_name("/3D//x.model"), None);
    assert_eq!(part_name("/3D\\x.model"), None);
    assert_eq!(part_name("/"), None);
    assert_eq!(part_name("/3D/%zz.model"), None);
}

#[test]
fn transforms_compose_inner_then_outer() {
    let inner: Transform = [0.0, 1.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0];
    let outer: Transform = [2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 3.0];
    let point = [1.0, 0.0, 0.0];
    assert_eq!(
        apply(&compose(&inner, &outer), point),
        apply(&outer, apply(&inner, point))
    );
}

// ------------------------------------------------------------ shared

#[test]
fn a_superseded_parse_stops() {
    let facets: Vec<[[f32; 3]; 3]> = (0..CANCEL_CHECK_EVERY + 10)
        .map(|index| {
            let x = index as f32;
            [[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x, 1.0, 0.0]]
        })
        .collect();
    let bytes = binary_stl(b"", &facets);
    let always = || true;
    assert_eq!(
        parse(
            ModelFormat::Stl,
            Cursor::new(bytes),
            &Limits::default(),
            &always
        ),
        Err(ModelError::Cancelled)
    );
}

#[test]
fn encode_writes_the_header_then_aligned_arrays() {
    let mesh = Mesh {
        positions: vec![0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0],
        indices: vec![0, 1, 2],
        millimetres: true,
        colors: Vec::new(),
    };
    let bytes = encode(&mesh);
    assert_eq!(&bytes[..4], b"TAMM");
    let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    assert_eq!(
        [word(4), word(8), word(12), word(16)],
        [MESH_FORMAT_VERSION, 3, 1, FLAG_MILLIMETRES]
    );
    assert_eq!(bytes.len(), 20 + 9 * 4 + 3 * 4);
    assert_eq!(
        f32::from_le_bytes(bytes[20 + 8 * 4..20 + 9 * 4].try_into().unwrap()),
        8.0
    );
    assert_eq!(word(20 + 9 * 4 + 8), 2);
}

#[test]
fn check_encoded_accepts_only_a_complete_mesh_within_the_limits() {
    let bytes = encode(&Mesh {
        positions: vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0],
        indices: vec![0, 1, 2],
        millimetres: true,
        colors: Vec::new(),
    });
    let limits = Limits::default();
    assert!(check_encoded(&bytes, &limits));
    let with = |at: usize, value: u32| {
        let mut changed = bytes.clone();
        changed[at..at + 4].copy_from_slice(&value.to_le_bytes());
        changed
    };
    assert!(!check_encoded(
        &with(0, u32::from_le_bytes(*b"TAMX")),
        &limits
    ));
    assert!(!check_encoded(&with(4, MESH_FORMAT_VERSION + 1), &limits));
    // Counts that disagree with the length, and no triangles at all.
    assert!(!check_encoded(&with(8, 4), &limits));
    assert!(!check_encoded(&with(12, 2), &limits));
    assert!(!check_encoded(&bytes[..bytes.len() - 4], &limits));
    let no_triangles = encode(&Mesh {
        positions: vec![0.0; 9],
        indices: Vec::new(),
        millimetres: true,
        colors: Vec::new(),
    });
    assert!(!check_encoded(&no_triangles, &limits));
    // The last index pointing one past the last vertex.
    assert!(!check_encoded(&with(bytes.len() - 4, 3), &limits));
    assert!(!check_encoded(&bytes, &small_limits(1, 2, u64::MAX)));
    assert!(!check_encoded(&bytes, &small_limits(0, 3, u64::MAX)));
    assert!(check_encoded(&bytes, &small_limits(1, 3, u64::MAX)));
    assert!(!check_encoded(&bytes[..12], &limits));
}

#[test]
fn messages_name_the_limits_and_never_a_path() {
    assert_eq!(
        ModelError::TooManyTriangles.message(),
        "Model has more than 3,000,000 triangles, the preview limit."
    );
    assert_eq!(
        ModelError::FileTooLarge.message(),
        "Model is larger than the 128 MiB preview limit."
    );
    assert_eq!(
        ModelError::Unsupported("an encrypted package").message(),
        "This model uses an encrypted package, which the preview doesn't support."
    );
}

#[test]
fn formats_follow_the_extension_case_insensitively() {
    assert_eq!(
        ModelFormat::from_extension("3MF"),
        Some(ModelFormat::ThreeMf)
    );
    assert_eq!(ModelFormat::from_extension("Stl"), Some(ModelFormat::Stl));
    assert_eq!(ModelFormat::from_extension("obj"), Some(ModelFormat::Obj));
    assert_eq!(ModelFormat::from_extension("STEP"), Some(ModelFormat::Step));
    assert_eq!(ModelFormat::from_extension("stp"), Some(ModelFormat::Step));
    assert_eq!(ModelFormat::from_extension("iges"), None);
}

/// Opt-in check against real files: `TAM_MODEL_SAMPLES=/path/to/models cargo test sample_corpus -- --ignored --nocapture`
/// parses every .3mf, .stl and .obj below the folder (copies only; nothing is written) and prints each outcome.
#[test]
#[ignore = "needs TAM_MODEL_SAMPLES"]
fn sample_corpus() {
    let Ok(root) = std::env::var("TAM_MODEL_SAMPLES") else {
        return;
    };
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
                .and_then(ModelFormat::from_extension)
            {
                files.push((path, format));
            }
        }
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    for (path, format) in files {
        let started = std::time::Instant::now();
        let outcome = match parse(
            format,
            std::fs::File::open(&path).unwrap(),
            &Limits::default(),
            &never,
        ) {
            Ok(mesh) => format!("ok {} triangles", mesh.triangle_count()),
            Err(error) => format!("{error:?}"),
        };
        println!(
            "{:>6} ms  {outcome:<32} {}",
            started.elapsed().as_millis(),
            path.display()
        );
    }
}
