//! PLY and GLB, the formats of 3D scans and of models made for the screen (docs/design/ply-glb.md). Part of
//! `model_mesh`: the same limits, and like there only the given file is read.

use super::*;
use serde::Deserialize;

// ---------------------------------------------------------------- PLY

const MAX_PLY_HEADER_LINES: usize = 1_000;
const MAX_PLY_PROPERTIES: usize = 256;
/// Corners of one face, and values of any other list.
const MAX_PLY_LIST: u32 = 4_096;

#[derive(Clone, Copy, PartialEq)]
enum Number {
    I8,
    U8,
    I16,
    U16,
    I32,
    U32,
    F32,
    F64,
}

impl Number {
    fn named(name: &str) -> Option<Self> {
        Some(match name {
            "char" | "int8" => Self::I8,
            "uchar" | "uint8" => Self::U8,
            "short" | "int16" => Self::I16,
            "ushort" | "uint16" => Self::U16,
            "int" | "int32" => Self::I32,
            "uint" | "uint32" => Self::U32,
            "float" | "float32" => Self::F32,
            "double" | "float64" => Self::F64,
            _ => return None,
        })
    }

    fn size(self) -> usize {
        match self {
            Self::I8 | Self::U8 => 1,
            Self::I16 | Self::U16 => 2,
            Self::I32 | Self::U32 | Self::F32 => 4,
            Self::F64 => 8,
        }
    }

    fn read(self, bytes: [u8; 8]) -> f64 {
        let [a, b, c, d, ..] = bytes;
        match self {
            Self::I8 => f64::from(a as i8),
            Self::U8 => f64::from(a),
            Self::I16 => f64::from(i16::from_le_bytes([a, b])),
            Self::U16 => f64::from(u16::from_le_bytes([a, b])),
            Self::I32 => f64::from(i32::from_le_bytes([a, b, c, d])),
            Self::U32 => f64::from(u32::from_le_bytes([a, b, c, d])),
            Self::F32 => f64::from(f32::from_le_bytes([a, b, c, d])),
            Self::F64 => f64::from_le_bytes(bytes),
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum PlyUse {
    X,
    Y,
    Z,
    Corners,
    Nothing,
}

struct PlyProperty {
    kind: Number,
    /// The type of the length, for a list.
    list: Option<Number>,
    used: PlyUse,
}

struct PlyElement {
    vertices: bool,
    count: u64,
    properties: Vec<PlyProperty>,
}

enum PlyValues<R> {
    /// The words of the current line, last one first.
    Text {
        reader: R,
        words: Vec<f64>,
    },
    Binary {
        reader: R,
        big: bool,
    },
}

impl<R: BufRead> PlyValues<R> {
    fn next(&mut self, kind: Number) -> Result<f64, ModelError> {
        match self {
            Self::Text { reader, words } => {
                let mut line = Vec::new();
                while words.is_empty() {
                    if !read_line_limited(reader, &mut line)? {
                        return Err(ModelError::Damaged);
                    }
                    let text = std::str::from_utf8(&line).map_err(|_| ModelError::Damaged)?;
                    for word in text.split_ascii_whitespace().rev() {
                        words.push(word.parse().map_err(|_| ModelError::Damaged)?);
                    }
                }
                words.pop().ok_or(ModelError::Damaged)
            }
            Self::Binary { reader, big } => {
                let mut bytes = [0; 8];
                let used = &mut bytes[..kind.size()];
                reader.read_exact(used).map_err(|_| ModelError::Damaged)?;
                if *big {
                    used.reverse();
                }
                Ok(kind.read(bytes))
            }
        }
    }
}

pub(super) fn parse_ply<R: Read>(
    reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Mesh, ModelError> {
    let mut reader = BufReader::with_capacity(64 * 1024, reader);
    let (big, elements) = ply_header(&mut reader)?;
    let mut values = match big {
        Some(big) => PlyValues::Binary { reader, big },
        None => PlyValues::Text {
            reader,
            words: Vec::new(),
        },
    };
    let mut builder = MeshBuilder::new(limits, false);
    let mut corners: Vec<u32> = Vec::new();
    let mut counter = 0;
    for element in &elements {
        // An element without properties takes no bytes, so its count means nothing.
        let count = if element.properties.is_empty() {
            0
        } else {
            element.count
        };
        for _ in 0..count {
            check_cancelled(&mut counter, cancelled)?;
            let mut point = [0.0f32; 3];
            corners.clear();
            for property in &element.properties {
                let length = match property.list {
                    None => 1,
                    Some(kind) => {
                        let length = values.next(kind)?;
                        if !(0.0..=f64::from(MAX_PLY_LIST)).contains(&length) {
                            return Err(ModelError::Damaged);
                        }
                        length as u32
                    }
                };
                for _ in 0..length {
                    let value = values.next(property.kind)?;
                    match property.used {
                        PlyUse::X => point[0] = value as f32,
                        PlyUse::Y => point[1] = value as f32,
                        PlyUse::Z => point[2] = value as f32,
                        PlyUse::Corners => {
                            if !(0.0..f64::from(u32::MAX)).contains(&value) {
                                return Err(ModelError::Damaged);
                            }
                            corners.push(value as u32);
                        }
                        PlyUse::Nothing => {}
                    }
                }
            }
            if element.vertices {
                builder.push_vertex(finite(point)?)?;
            } else {
                for pair in corners.windows(2).skip(1) {
                    builder.push_triangle(corners[0], pair[0], pair[1])?;
                }
            }
        }
    }
    let mesh = builder.finish();
    if mesh.indices.is_empty() && !mesh.positions.is_empty() {
        return Err(ModelError::Unsupported("only points and no surfaces"));
    }
    let vertices = mesh.vertex_count() as u32;
    if mesh.indices.iter().any(|index| *index >= vertices) {
        return Err(ModelError::Damaged);
    }
    Ok(mesh)
}

/// The order of the bytes (nothing for a text file) and what the file holds.
fn ply_header(reader: &mut impl BufRead) -> Result<(Option<bool>, Vec<PlyElement>), ModelError> {
    let mut line = Vec::new();
    let mut format = None;
    let mut elements: Vec<PlyElement> = Vec::new();
    for number in 0..MAX_PLY_HEADER_LINES {
        if !read_line_limited(reader, &mut line)? {
            return Err(ModelError::Damaged);
        }
        let text = String::from_utf8_lossy(&line);
        let words: Vec<&str> = text.split_ascii_whitespace().collect();
        match words[..] {
            ["ply"] if number == 0 => {}
            _ if number == 0 => return Err(ModelError::Damaged),
            ["format", kind, _] => {
                format = Some(match kind {
                    "ascii" => None,
                    "binary_little_endian" => Some(false),
                    "binary_big_endian" => Some(true),
                    _ => return Err(ModelError::Damaged),
                });
            }
            ["element", name, count] => elements.push(PlyElement {
                vertices: name == "vertex",
                count: count.parse().map_err(|_| ModelError::Damaged)?,
                properties: Vec::new(),
            }),
            ["property", ref rest @ ..] => {
                let element = elements.last_mut().ok_or(ModelError::Damaged)?;
                let kind = |name| Number::named(name).ok_or(ModelError::Damaged);
                let property = match *rest {
                    ["list", length, item, name] => PlyProperty {
                        kind: kind(item)?,
                        list: Some(kind(length)?),
                        used: match name {
                            "vertex_indices" | "vertex_index" if !element.vertices => {
                                PlyUse::Corners
                            }
                            _ => PlyUse::Nothing,
                        },
                    },
                    [item, name] => PlyProperty {
                        kind: kind(item)?,
                        list: None,
                        used: match name {
                            "x" if element.vertices => PlyUse::X,
                            "y" if element.vertices => PlyUse::Y,
                            "z" if element.vertices => PlyUse::Z,
                            _ => PlyUse::Nothing,
                        },
                    },
                    _ => return Err(ModelError::Damaged),
                };
                if element.properties.len() >= MAX_PLY_PROPERTIES {
                    return Err(ModelError::Damaged);
                }
                element.properties.push(property);
            }
            ["end_header"] => {
                let format = format.ok_or(ModelError::Damaged)?;
                return Ok((format, elements));
            }
            // Comments and whatever else a program wrote.
            _ => {}
        }
    }
    Err(ModelError::Damaged)
}

// ---------------------------------------------------------------- GLB

const MAX_GLB_JSON: u32 = 32 * 1024 * 1024;
const MAX_NODE_DEPTH: usize = 64;
/// glTF measures in metres.
const METRE: f32 = 1_000.0;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", default)]
#[derive(Default)]
struct Gltf {
    extensions_required: Vec<String>,
    scene: Option<usize>,
    scenes: Vec<Scene>,
    nodes: Vec<Node>,
    meshes: Vec<GltfMesh>,
    accessors: Vec<Accessor>,
    buffer_views: Vec<BufferView>,
    buffers: Vec<Buffer>,
    materials: Vec<Material>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Material {
    pbr_metallic_roughness: Option<Surface>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Surface {
    base_color_factor: Option<[f32; 4]>,
    base_color_texture: Option<serde::de::IgnoredAny>,
}

impl Material {
    /// The color of the whole surface. One with a picture on it has none, because pictures aren't drawn.
    fn color(&self) -> u32 {
        let Some(surface) = &self.pbr_metallic_roughness else {
            return NO_COLOR;
        };
        match (&surface.base_color_factor, &surface.base_color_texture) {
            (Some([red, green, blue, _]), None) => model_colors::from_linear([*red, *green, *blue]),
            _ => NO_COLOR,
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Scene {
    nodes: Vec<usize>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Node {
    children: Vec<usize>,
    mesh: Option<usize>,
    matrix: Option<[f32; 16]>,
    translation: Option<[f32; 3]>,
    rotation: Option<[f32; 4]>,
    scale: Option<[f32; 3]>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct GltfMesh {
    primitives: Vec<Primitive>,
}

#[derive(Deserialize)]
struct Primitive {
    #[serde(default)]
    attributes: HashMap<String, usize>,
    indices: Option<usize>,
    material: Option<usize>,
    #[serde(default = "triangles")]
    mode: u32,
}

fn triangles() -> u32 {
    4
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Accessor {
    buffer_view: Option<usize>,
    #[serde(default)]
    byte_offset: u64,
    component_type: u32,
    count: u64,
    #[serde(rename = "type")]
    shape: String,
    sparse: Option<serde::de::IgnoredAny>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BufferView {
    buffer: usize,
    #[serde(default)]
    byte_offset: u64,
    byte_length: u64,
    byte_stride: Option<u64>,
}

#[derive(Deserialize)]
struct Buffer {
    uri: Option<serde::de::IgnoredAny>,
}

/// The items of one accessor: where each starts and how many bytes it has.
struct Items<'a> {
    bytes: &'a [u8],
    stride: usize,
    count: usize,
}

impl Gltf {
    fn items<'a>(
        &self,
        accessor: &Accessor,
        data: &'a [u8],
        size: usize,
    ) -> Result<Items<'a>, ModelError> {
        if accessor.sparse.is_some() {
            return Err(ModelError::Unsupported("sparse data"));
        }
        let view = accessor
            .buffer_view
            .and_then(|view| self.buffer_views.get(view))
            .ok_or(ModelError::Damaged)?;
        let buffer = self.buffers.get(view.buffer).ok_or(ModelError::Damaged)?;
        if view.buffer != 0 || buffer.uri.is_some() {
            return Err(ModelError::Unsupported("other files"));
        }
        let index = |number: u64| usize::try_from(number).map_err(|_| ModelError::Damaged);
        let start = index(view.byte_offset)?;
        let end = start
            .checked_add(index(view.byte_length)?)
            .ok_or(ModelError::Damaged)?;
        let bytes = data.get(start..end).ok_or(ModelError::Damaged)?;
        let bytes = bytes
            .get(index(accessor.byte_offset)?..)
            .ok_or(ModelError::Damaged)?;
        let stride = match view.byte_stride {
            Some(stride) => index(stride)?,
            None => size,
        };
        let count = index(accessor.count)?;
        let needed = match count {
            0 => Some(0),
            _ => (count - 1)
                .checked_mul(stride)
                .and_then(|last| last.checked_add(size)),
        };
        if stride < size || needed.is_none_or(|needed| needed > bytes.len()) {
            return Err(ModelError::Damaged);
        }
        Ok(Items {
            bytes,
            stride,
            count,
        })
    }
}

impl<'a> Items<'a> {
    fn get<const N: usize>(&self, item: usize, at: usize) -> Result<[u8; N], ModelError> {
        let start = item * self.stride + at;
        self.bytes
            .get(start..start + N)
            .and_then(|bytes| bytes.try_into().ok())
            .ok_or(ModelError::Damaged)
    }
}

pub(super) fn parse_glb<R: Read>(
    mut reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Mesh, ModelError> {
    let word = |reader: &mut R| -> Result<u32, ModelError> {
        let mut bytes = [0; 4];
        reader
            .read_exact(&mut bytes)
            .map_err(|_| ModelError::Damaged)?;
        Ok(u32::from_le_bytes(bytes))
    };
    if word(&mut reader)? != u32::from_le_bytes(*b"glTF") {
        return Err(ModelError::Damaged);
    }
    if word(&mut reader)? != 2 {
        return Err(ModelError::Unsupported("an old version of glTF"));
    }
    word(&mut reader)?;
    let length = word(&mut reader)?;
    if word(&mut reader)? != u32::from_le_bytes(*b"JSON") || length > MAX_GLB_JSON {
        return Err(ModelError::Damaged);
    }
    let mut json = Vec::new();
    reader
        .by_ref()
        .take(length.into())
        .read_to_end(&mut json)
        .map_err(|_| ModelError::Damaged)?;
    let gltf: Gltf = serde_json::from_slice(&json).map_err(|_| ModelError::Damaged)?;
    for needed in &gltf.extensions_required {
        // These only change how a surface looks.
        if !needed.starts_with("KHR_materials_") && needed != "KHR_texture_transform" {
            return Err(ModelError::Unsupported("a compressed or extended glTF"));
        }
    }
    let mut data = Vec::new();
    if let Ok(length) = word(&mut reader) {
        word(&mut reader)?;
        reader
            .take(u64::from(length).min(MAX_FILE_BYTES))
            .read_to_end(&mut data)
            .map_err(|_| ModelError::Damaged)?;
    }
    // glTF has the y axis pointing up, the viewer and printers have z.
    let upright: Transform = [
        METRE, 0.0, 0.0, 0.0, 0.0, METRE, 0.0, -METRE, 0.0, 0.0, 0.0, 0.0,
    ];
    let mut builder = MeshBuilder::new(limits, false);
    let roots: Vec<usize> = match gltf.scenes.get(gltf.scene.unwrap_or(0)) {
        Some(scene) => scene.nodes.clone(),
        // Without a scene, every node that isn't part of another one.
        None => {
            let inner: HashSet<usize> = gltf
                .nodes
                .iter()
                .flat_map(|node| node.children.iter().copied())
                .collect();
            (0..gltf.nodes.len())
                .filter(|node| !inner.contains(node))
                .collect()
        }
    };
    let mut pending: Vec<(usize, Transform, usize)> =
        roots.into_iter().map(|node| (node, upright, 0)).collect();
    let (mut visited, mut counter) = (0, 0);
    while let Some((node, outer, depth)) = pending.pop() {
        visited += 1;
        // A node has one parent, so more visits than nodes mean a circle.
        if visited > gltf.nodes.len() || depth > MAX_NODE_DEPTH {
            return Err(ModelError::Damaged);
        }
        let node = gltf.nodes.get(node).ok_or(ModelError::Damaged)?;
        let placed = compose(&node.transform(), &outer);
        pending.extend(
            node.children
                .iter()
                .map(|child| (*child, placed, depth + 1)),
        );
        let Some(mesh) = node.mesh else { continue };
        let mesh = gltf.meshes.get(mesh).ok_or(ModelError::Damaged)?;
        for primitive in &mesh.primitives {
            // Lines and points have no surface.
            if (4..=6).contains(&primitive.mode) {
                add_primitive(
                    &gltf,
                    primitive,
                    &data,
                    &placed,
                    &mut builder,
                    &mut counter,
                    cancelled,
                )?;
            }
        }
    }
    Ok(builder.finish())
}

impl Node {
    fn transform(&self) -> Transform {
        if let Some(m) = self.matrix {
            return [
                m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10], m[12], m[13], m[14],
            ];
        }
        let [x, y, z, w] = self.rotation.unwrap_or([0.0, 0.0, 0.0, 1.0]);
        let [sx, sy, sz] = self.scale.unwrap_or([1.0; 3]);
        let [tx, ty, tz] = self.translation.unwrap_or([0.0; 3]);
        [
            (1.0 - 2.0 * (y * y + z * z)) * sx,
            2.0 * (x * y + z * w) * sx,
            2.0 * (x * z - y * w) * sx,
            2.0 * (x * y - z * w) * sy,
            (1.0 - 2.0 * (x * x + z * z)) * sy,
            2.0 * (y * z + x * w) * sy,
            2.0 * (x * z + y * w) * sz,
            2.0 * (y * z - x * w) * sz,
            (1.0 - 2.0 * (x * x + y * y)) * sz,
            tx,
            ty,
            tz,
        ]
    }
}

fn add_primitive(
    gltf: &Gltf,
    primitive: &Primitive,
    data: &[u8],
    transform: &Transform,
    builder: &mut MeshBuilder<'_>,
    counter: &mut usize,
    cancelled: &dyn Fn() -> bool,
) -> Result<(), ModelError> {
    const BYTE: u32 = 5121;
    const SHORT: u32 = 5123;
    const INT: u32 = 5125;
    const FLOAT: u32 = 5126;
    let Some(positions) = primitive.attributes.get("POSITION") else {
        return Ok(());
    };
    let accessor = gltf.accessors.get(*positions).ok_or(ModelError::Damaged)?;
    if accessor.component_type != FLOAT || accessor.shape != "VEC3" {
        return Err(ModelError::Unsupported("packed coordinates"));
    }
    let points = gltf.items(accessor, data, 12)?;
    let first = builder.mesh.vertex_count() as u32;
    builder.color = primitive
        .material
        .and_then(|material| gltf.materials.get(material))
        .map_or(NO_COLOR, Material::color);
    for item in 0..points.count {
        check_cancelled(counter, cancelled)?;
        let mut point = [0.0; 3];
        for (axis, value) in point.iter_mut().enumerate() {
            *value = f32::from_le_bytes(points.get(item, axis * 4)?);
        }
        builder.push_vertex(finite(apply(transform, point))?)?;
    }
    let indices = match primitive.indices {
        None => None,
        Some(indices) => {
            let accessor = gltf.accessors.get(indices).ok_or(ModelError::Damaged)?;
            let size = match accessor.component_type {
                BYTE => 1,
                SHORT => 2,
                INT => 4,
                _ => return Err(ModelError::Damaged),
            };
            Some((gltf.items(accessor, data, size)?, size))
        }
    };
    let count = indices
        .as_ref()
        .map_or(points.count, |(items, _)| items.count);
    let corner = |at: usize| -> Result<u32, ModelError> {
        let index = match &indices {
            None => at as u32,
            Some((items, 1)) => u32::from(items.get::<1>(at, 0)?[0]),
            Some((items, 2)) => u32::from(u16::from_le_bytes(items.get(at, 0)?)),
            Some((items, _)) => u32::from_le_bytes(items.get(at, 0)?),
        };
        if index as usize >= points.count {
            return Err(ModelError::Damaged);
        }
        Ok(first + index)
    };
    let triangles = match primitive.mode {
        4 => count / 3,
        _ => count.saturating_sub(2),
    };
    for triangle in 0..triangles {
        check_cancelled(counter, cancelled)?;
        let [a, b, c] = match primitive.mode {
            4 => [triangle * 3, triangle * 3 + 1, triangle * 3 + 2],
            5 if triangle % 2 == 0 => [triangle, triangle + 1, triangle + 2],
            5 => [triangle + 1, triangle, triangle + 2],
            _ => [0, triangle + 1, triangle + 2],
        };
        builder.push_triangle(corner(a)?, corner(b)?, corner(c)?)?;
    }
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
#[path = "model_scans_tests.rs"]
mod tests;
