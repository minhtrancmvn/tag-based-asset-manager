use super::*;
use std::io::Cursor;

fn read(format: ModelFormat, bytes: Vec<u8>) -> Result<Mesh, ModelError> {
    parse(format, Cursor::new(bytes), &Limits::default(), &|| false)
}

const SQUARE: [f32; 12] = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0];

fn square(format: &str, body: &[u8]) -> Vec<u8> {
    let mut bytes = format!("ply\nformat {format} 1.0\ncomment made by hand\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n").into_bytes();
    bytes.extend_from_slice(body);
    bytes
}

#[test]
fn ply_reads_text_and_both_byte_orders() {
    let text = b"0 0 0 9\n1 0 0 9\n1 1 0 9\n0 1 0 9\n4 0 1 2 3\n";
    let (mut little, mut big) = (Vec::new(), Vec::new());
    for point in SQUARE.as_chunks::<3>().0 {
        for value in point {
            little.extend_from_slice(&value.to_le_bytes());
            big.extend_from_slice(&value.to_be_bytes());
        }
        little.push(9);
        big.push(9);
    }
    little.push(4);
    big.push(4);
    for corner in 0..4i32 {
        little.extend_from_slice(&corner.to_le_bytes());
        big.extend_from_slice(&corner.to_be_bytes());
    }
    for (format, body) in [
        ("ascii", &text[..]),
        ("binary_little_endian", &little),
        ("binary_big_endian", &big),
    ] {
        let mesh = read(ModelFormat::Ply, square(format, body)).unwrap();
        assert_eq!(mesh.positions, SQUARE, "{format}");
        assert_eq!(mesh.indices, [0, 1, 2, 0, 2, 3], "{format}");
        assert!(!mesh.millimetres);
    }
}

#[test]
fn ply_names_points_and_refuses_damage() {
    let cloud = b"ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n";
    assert_eq!(
        read(ModelFormat::Ply, cloud.to_vec()),
        Err(ModelError::Unsupported("only points and no surfaces"))
    );
    for body in [
        &b"0 0 0 9\n1 0 0 9\n"[..],
        b"0 0 0 9\n1 0 0 9\n1 1 0 9\n0 1 0 9\n4 0 1 2 7\n",
        b"0 0 0 9\n1 0 0 9\n1 1 0 9\n0 1 0 9\n3 0 1 -2\n",
        b"nan 0 0 9\n1 0 0 9\n1 1 0 9\n0 1 0 9\n3 0 1 2\n",
    ] {
        assert_eq!(
            read(ModelFormat::Ply, square("ascii", body)),
            Err(ModelError::Damaged)
        );
    }
    for bytes in [&b"plx\n"[..], b"ply\nformat ascii 1.0\n", b""] {
        assert_eq!(
            read(ModelFormat::Ply, bytes.to_vec()),
            Err(ModelError::Damaged)
        );
    }
    // A huge count is noticed when the file ends, not before, and nothing is set aside for it.
    let huge =
        b"ply\nformat ascii 1.0\nelement vertex 99999999999\nproperty float x\nend_header\n1\n";
    assert_eq!(
        read(ModelFormat::Ply, huge.to_vec()),
        Err(ModelError::Damaged)
    );
}

fn glb(json: &str, data: &[u8]) -> Vec<u8> {
    let mut json = json.as_bytes().to_vec();
    while !json.len().is_multiple_of(4) {
        json.push(b' ');
    }
    let mut bytes = b"glTF".to_vec();
    for word in [2, (28 + json.len() + data.len()) as u32, json.len() as u32] {
        bytes.extend_from_slice(&word.to_le_bytes());
    }
    bytes.extend_from_slice(b"JSON");
    bytes.extend_from_slice(&json);
    bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
    bytes.extend_from_slice(b"BIN\0");
    bytes.extend_from_slice(data);
    bytes
}

/// One triangle with corners at 0, x = 1 and y = 1, then the indices 0, 1, 2 as shorts.
fn data() -> Vec<u8> {
    let mut data: Vec<u8> = [0.0f32, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect();
    data.extend([0u16, 1, 2].iter().flat_map(|index| index.to_le_bytes()));
    data.extend([0, 0]);
    data
}

fn scene(nodes: &str, extra: &str) -> String {
    format!(
        r#"{{"asset":{{"version":"2.0"}},{extra}"scenes":[{{"nodes":[0]}}],"nodes":{nodes},"meshes":[{{"primitives":[{{"attributes":{{"POSITION":0}},"indices":1}}]}}],"accessors":[{{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"}},{{"bufferView":1,"componentType":5123,"count":3,"type":"SCALAR"}}],"bufferViews":[{{"buffer":0,"byteLength":36}},{{"buffer":0,"byteOffset":36,"byteLength":6}}],"buffers":[{{"byteLength":44}}]}}"#
    )
}

#[test]
fn glb_is_turned_upright_and_measured_in_millimetres() {
    let mesh = read(
        ModelFormat::Glb,
        glb(&scene(r#"[{"mesh":0}]"#, ""), &data()),
    )
    .unwrap();
    // y, up in glTF, becomes z.
    assert_eq!(
        mesh.positions,
        [0.0, 0.0, 0.0, 1000.0, 0.0, 0.0, 0.0, 0.0, 1000.0]
    );
    assert_eq!(mesh.indices, [0, 1, 2]);
}

#[test]
fn glb_places_nodes_inside_nodes() {
    // The outer node moves by 1 along x, the inner one turns by 90 degrees about z and doubles.
    let nodes = r#"[{"children":[1],"translation":[1,0,0]},{"mesh":0,"rotation":[0,0,0.70710678,0.70710678],"scale":[2,2,2]}]"#;
    let mesh = read(ModelFormat::Glb, glb(&scene(nodes, ""), &data())).unwrap();
    let rounded: Vec<f32> = mesh.positions.iter().map(|value| value.round()).collect();
    assert_eq!(
        rounded,
        [1000.0, 0.0, 0.0, 1000.0, 0.0, 2000.0, -1000.0, 0.0, 0.0]
    );
    let moved = r#"[{"mesh":0,"matrix":[1,0,0,0,0,1,0,0,0,0,1,0,0,0,3,1]}]"#;
    let mesh = read(ModelFormat::Glb, glb(&scene(moved, ""), &data())).unwrap();
    assert_eq!(mesh.positions[1], -3000.0);
}

#[test]
fn glb_names_what_it_cannot_read_and_refuses_damage() {
    let node = r#"[{"mesh":0}]"#;
    let draco = scene(
        node,
        r#""extensionsRequired":["KHR_draco_mesh_compression"],"#,
    );
    assert!(matches!(
        read(ModelFormat::Glb, glb(&draco, &data())),
        Err(ModelError::Unsupported(_))
    ));
    let elsewhere =
        scene(node, "").replace(r#""buffers":[{"#, r#""buffers":[{"uri":"../secret.bin","#);
    assert_eq!(
        read(ModelFormat::Glb, glb(&elsewhere, &data())),
        Err(ModelError::Unsupported("other files"))
    );
    let circle = r#"[{"children":[0],"mesh":0}]"#;
    let far = scene(node, "").replace(r#""byteOffset":36"#, r#""byteOffset":18446744073709551615"#);
    let many = scene(node, "").replace(r#""count":3"#, r#""count":4000000000"#);
    for json in [scene(circle, ""), far, many, "{".into()] {
        assert_eq!(
            read(ModelFormat::Glb, glb(&json, &data())),
            Err(ModelError::Damaged)
        );
    }
    let mut outside = data();
    outside[36] = 9;
    assert_eq!(
        read(ModelFormat::Glb, glb(&scene(node, ""), &outside)),
        Err(ModelError::Damaged)
    );
    assert_eq!(
        read(ModelFormat::Glb, b"glTF".to_vec()),
        Err(ModelError::Damaged)
    );
}

#[test]
fn glb_surfaces_keep_their_colors() {
    let json = r#"{"asset":{"version":"2.0"},"materials":[{"pbrMetallicRoughness":{"baseColorFactor":[1,0,0,1]}},{"pbrMetallicRoughness":{"baseColorFactor":[0,0.5,0,1]}},{"pbrMetallicRoughness":{"baseColorFactor":[1,1,1,1],"baseColorTexture":{"index":0}}}],"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0},"indices":1,"material":1},{"attributes":{"POSITION":0},"indices":1,"material":0},{"attributes":{"POSITION":0},"indices":1,"material":2},{"attributes":{"POSITION":0},"indices":1}]}],"accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"},{"bufferView":1,"componentType":5123,"count":3,"type":"SCALAR"}],"bufferViews":[{"buffer":0,"byteLength":36},{"buffer":0,"byteOffset":36,"byteLength":6}],"buffers":[{"byteLength":44}]}"#;
    let mesh = read(ModelFormat::Glb, glb(json, &data())).unwrap();
    // glTF's half of the light is a lighter green on the screen. A surface with a picture counts as uncolored.
    assert_eq!(mesh.colors, [(1, 0x00bc00), (1, 0xff0000), (2, u32::MAX)]);
}
