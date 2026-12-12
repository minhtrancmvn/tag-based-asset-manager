use super::*;
use monstertruck_io::step::save::{CompleteStepDisplay, StepModel};
use monstertruck_modeling::*;

/// A STEP file holding one box of the given size, written by monstertruck's own writer (millimetres).
pub(crate) fn box_step(size: [f64; 3]) -> String {
    let vertex = builder::vertex(Point3::new(0.0, 0.0, 0.0));
    let edge = builder::extrude(&vertex, Vector3::new(size[0], 0.0, 0.0));
    let face = builder::extrude(&edge, Vector3::new(0.0, size[1], 0.0));
    let solid: Solid = builder::extrude(&face, Vector3::new(0.0, 0.0, size[2]));
    CompleteStepDisplay::new(StepModel::from(&solid.compress()), Default::default()).to_string()
}

fn span(mesh: &Mesh) -> [f32; 3] {
    let (min, max) = bounds(mesh);
    [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
}

#[test]
fn meshes_a_written_box_in_millimetres() {
    let mesh = mesh_step(box_step([40.0, 20.0, 10.0]).as_bytes(), &Limits::default()).unwrap();
    assert!(mesh.millimetres);
    assert_eq!(mesh.triangle_count(), 12);
    let [x, y, z] = span(&mesh);
    assert!(
        (x - 40.0).abs() < 1e-3 && (y - 20.0).abs() < 1e-3 && (z - 10.0).abs() < 1e-3,
        "{x} {y} {z}"
    );
    let vertices = mesh.vertex_count() as u32;
    assert!(mesh.indices.iter().all(|index| *index < vertices));
}

#[test]
fn converts_the_files_length_unit() {
    let metres =
        box_step([1.0, 1.0, 1.0]).replace("SI_UNIT(.MILLI.,.METRE.)", "SI_UNIT($,.METRE.)");
    assert!(
        metres.contains("SI_UNIT($,.METRE.)"),
        "writer no longer states millimetres"
    );
    let mesh = mesh_step(metres.as_bytes(), &Limits::default()).unwrap();
    assert!((span(&mesh)[0] - 1000.0).abs() < 1e-2);
}

#[test]
fn reads_length_units() {
    assert_eq!(
        length_unit_mm(b"#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));"),
        1.0
    );
    assert_eq!(
        length_unit_mm(b"#1 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT($,.METRE.) );"),
        1000.0
    );
    assert_eq!(
        length_unit_mm(b"#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.CENTI.,.METRE.));"),
        10.0
    );
    // An inch is defined from millimetres; the inch is the file's unit.
    let inch = b"#20 = ( CONVERSION_BASED_UNIT('INCH',#22) LENGTH_UNIT() NAMED_UNIT(#21) );\n#23 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );";
    assert_eq!(length_unit_mm(inch), 25.4);
    let si_first = b"#23 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n#20 = ( CONVERSION_BASED_UNIT('INCH',#22) LENGTH_UNIT() NAMED_UNIT(#21) );";
    assert_eq!(length_unit_mm(si_first), 25.4);
    // Two SI length units: the first one is the file's.
    assert_eq!(
        length_unit_mm(b"#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));#2=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT($,.METRE.));"),
        1.0
    );
    assert_eq!(
        length_unit_mm(b"#5=(CONVERSION_BASED_UNIT('foot',#6)LENGTH_UNIT()NAMED_UNIT(#7));"),
        304.8
    );
    assert_eq!(length_unit_mm(b"no units here"), 1.0);
}

#[test]
fn refuses_text_that_is_not_step_and_files_with_nothing_to_draw() {
    assert_eq!(
        mesh_step(b"not a step file", &Limits::default()),
        Err(ModelError::Damaged)
    );
    let empty = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('','',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
    assert!(mesh_step(empty.as_bytes(), &Limits::default())
        .unwrap()
        .indices
        .is_empty());
}

/// The written box as an assembly part: its product definition and shape representation.
const BOX: (u32, u32) = (5, 10);

/// The origin placement `#9010` that every part's placement is measured from, and the up direction `#9012`.
const ORIGIN: &str = "#9010 = AXIS2_PLACEMENT_3D('',#9011,#9012,#9013);
#9011 = CARTESIAN_POINT('',(0.,0.,0.));
#9012 = DIRECTION('',(0.,0.,1.));
#9013 = DIRECTION('',(1.,0.,0.));
";

/// The written 10 mm box (product definition `#5`, representation `#10`, contexts `#8`, `#9` and `#11`) with `records`
/// added to its data section. monstertruck's writer can't write assemblies with shapes, so assembly records are
/// spelled out the way CAD exports write them.
fn with_box(records: &str) -> String {
    let part = box_step([10.0, 10.0, 10.0]);
    for record in [
        "#5 = PRODUCT_DEFINITION(",
        "#8 = PRODUCT_CONTEXT(",
        "#9 = PRODUCT_DEFINITION_CONTEXT(",
        "#10 = SHAPE_REPRESENTATION(",
        "#11 = (",
    ] {
        assert!(
            part.contains(record),
            "writer changed its numbering: {record}"
        );
    }
    let end = part
        .rfind("ENDSEC;")
        .expect("written file has a data section");
    format!("{}{ORIGIN}{records}{}", &part[..end], &part[end..])
}

/// An assembly product with no shapes of its own. Returns its records and (definition, representation); the
/// representation lists the placements its parts go to.
fn assembly_product(first: u32, name: &str, placements: &[u32]) -> (String, (u32, u32)) {
    let items: Vec<String> = placements.iter().map(|id| format!("#{id}")).collect();
    let records = format!(
        "#{first} = PRODUCT('{name}','{name}','',(#8));
#{formation} = PRODUCT_DEFINITION_FORMATION('','',#{first});
#{definition} = PRODUCT_DEFINITION('design','',#{formation},#9);
#{shape} = PRODUCT_DEFINITION_SHAPE('','',#{definition});
#{representation} = SHAPE_REPRESENTATION('',({items}),#11);
#{link} = SHAPE_DEFINITION_REPRESENTATION(#{shape},#{representation});
",
        items = items.join(","),
        formation = first + 1,
        definition = first + 2,
        shape = first + 3,
        representation = first + 4,
        link = first + 5,
    );
    (records, (first + 2, first + 4))
}

/// Placement `#{id}` at `at`, its x axis along `x`, z up.
fn placement(id: u32, at: [f64; 3], x: [f64; 3]) -> String {
    format!(
        "#{id} = AXIS2_PLACEMENT_3D('',#{point},#9012,#{direction});
#{point} = CARTESIAN_POINT('',({:.1},{:.1},{:.1}));
#{direction} = DIRECTION('',({:.1},{:.1},{:.1}));
",
        at[0],
        at[1],
        at[2],
        x[0],
        x[1],
        x[2],
        point = id + 1,
        direction = id + 2,
    )
}

/// One use of `child` in `parent` (each a definition and representation): the child's origin goes onto the parent's
/// placement `target`.
fn usage(first: u32, name: &str, parent: (u32, u32), child: (u32, u32), target: u32) -> String {
    format!(
        "#{first} = NEXT_ASSEMBLY_USAGE_OCCURRENCE('{name}','{name}','',#{},#{},$);
#{shape} = PRODUCT_DEFINITION_SHAPE('','',#{first});
#{transform} = ITEM_DEFINED_TRANSFORMATION('','',#9010,#{target});
#{relation} = ( REPRESENTATION_RELATIONSHIP('','',#{},#{}) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#{transform}) SHAPE_REPRESENTATION_RELATIONSHIP() );
#{context} = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#{relation},#{shape});
",
        parent.0,
        child.0,
        child.1,
        parent.1,
        shape = first + 1,
        transform = first + 2,
        relation = first + 3,
        context = first + 4,
    )
}

fn bounds(mesh: &Mesh) -> ([f32; 3], [f32; 3]) {
    let mut min = [f32::INFINITY; 3];
    let mut max = [f32::NEG_INFINITY; 3];
    for point in mesh.positions.chunks(3) {
        for axis in 0..3 {
            min[axis] = min[axis].min(point[axis]);
            max[axis] = max[axis].max(point[axis]);
        }
    }
    (min, max)
}

fn near(actual: [f32; 3], expected: [f32; 3]) -> bool {
    actual
        .iter()
        .zip(expected)
        .all(|(actual, expected)| (actual - expected).abs() < 1e-3)
}

/// A root assembly using the box twice, at x = 0 and x = 100.
fn two_boxes() -> String {
    let (root, root_ids) = assembly_product(9100, "ROOT", &[9200, 9210]);
    [
        root,
        placement(9200, [0.0, 0.0, 0.0], [1.0, 0.0, 0.0]),
        placement(9210, [100.0, 0.0, 0.0], [1.0, 0.0, 0.0]),
        usage(9300, "LEFT", root_ids, BOX, 9200),
        usage(9310, "RIGHT", root_ids, BOX, 9210),
    ]
    .concat()
}

fn assert_two_boxes(mesh: &Mesh) {
    assert_eq!(mesh.triangle_count(), 24, "both instances drawn once each");
    let (min, max) = bounds(mesh);
    assert!(
        near(min, [0.0, 0.0, 0.0]) && near(max, [110.0, 10.0, 10.0]),
        "instances not at x = 0 and x = 100: {min:?} {max:?}"
    );
    let placed_copy = mesh
        .positions
        .chunks(3)
        .filter(|point| point[0] > 50.0)
        .count();
    assert_eq!(placed_copy * 2, mesh.vertex_count());
}

#[test]
fn reaches_a_parts_solid_through_its_related_brep_representation() {
    // CAD exports often keep a part's solid in a second representation that the part's own one relates to.
    let own = "#10 = SHAPE_REPRESENTATION('', (#16), #11);";
    let related = "#9500 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#16),#11);
#9501 = SHAPE_REPRESENTATION_RELATIONSHIP('','',#10,#9500);
";
    let source = with_box(&(two_boxes() + related));
    assert!(
        source.contains(own),
        "writer changed the part's representation"
    );
    let source = source.replace(own, "#10 = SHAPE_REPRESENTATION('', (#9010), #11);");
    assert_two_boxes(&mesh_step(source.as_bytes(), &Limits::default()).unwrap());
}

#[test]
fn refuses_a_placement_too_far_away_to_draw() {
    // 1e39 mm fits an f64 but not the f32 the mesh is sent as.
    let (root, root_ids) = assembly_product(9100, "ROOT", &[9200]);
    let source = with_box(
        &[
            root,
            placement(9200, [1e39, 0.0, 0.0], [1.0, 0.0, 0.0]),
            usage(9300, "FAR", root_ids, BOX, 9200),
        ]
        .concat(),
    );
    assert_eq!(
        mesh_step(source.as_bytes(), &Limits::default()),
        Err(ModelError::Damaged)
    );
}

#[test]
fn draws_each_assembly_instance_where_the_assembly_places_it() {
    let source = with_box(&two_boxes());
    assert_two_boxes(&mesh_step(source.as_bytes(), &Limits::default()).unwrap());
}

#[test]
fn a_sub_assembly_places_its_part_before_the_assembly_above_places_it() {
    // ROOT turns SUB a quarter turn about z and moves it to x = 100; SUB moves the box to x = 20 first.
    let (root, root_ids) = assembly_product(9100, "ROOT", &[9200]);
    let (sub, sub_ids) = assembly_product(9400, "SUB", &[9210]);
    let source = with_box(
        &[
            root,
            sub,
            placement(9200, [100.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
            placement(9210, [20.0, 0.0, 0.0], [1.0, 0.0, 0.0]),
            usage(9300, "SUB IN ROOT", root_ids, sub_ids, 9200),
            usage(9310, "BOX IN SUB", sub_ids, BOX, 9210),
        ]
        .concat(),
    );
    let mesh = mesh_step(source.as_bytes(), &Limits::default()).unwrap();
    assert_eq!(mesh.triangle_count(), 12);
    let (min, max) = bounds(&mesh);
    assert!(
        near(min, [90.0, 20.0, 0.0]) && near(max, [100.0, 30.0, 10.0]),
        "{min:?} {max:?}"
    );
}

#[test]
fn draws_every_solid_where_it_stands_when_the_file_has_no_product_structure() {
    let part = box_step([10.0, 10.0, 10.0]);
    let link = "#3 = SHAPE_DEFINITION_REPRESENTATION(#4, #10);\n";
    assert!(part.contains(link), "writer changed its product records");
    let mesh = mesh_step(part.replace(link, "").as_bytes(), &Limits::default()).unwrap();
    assert_eq!(mesh.triangle_count(), 12);
    let (min, max) = bounds(&mesh);
    assert!(near(min, [0.0; 3]) && near(max, [10.0; 3]));
}

#[test]
fn caps_triangles_and_vertices() {
    let source = box_step([10.0, 10.0, 10.0]);
    let few_triangles = Limits {
        max_triangles: 5,
        ..Limits::default()
    };
    assert_eq!(
        mesh_step(source.as_bytes(), &few_triangles),
        Err(ModelError::TooManyTriangles)
    );
    let few_vertices = Limits {
        max_vertices: 3,
        ..Limits::default()
    };
    assert_eq!(
        mesh_step(source.as_bytes(), &few_vertices),
        Err(ModelError::TooManyVertices)
    );
}
