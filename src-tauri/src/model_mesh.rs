//! Bounded parsers that turn one 3MF, STL, OBJ, PLY or GLB file into a single triangle mesh for preview.
//!
//! Parsers read only the reader they are given: no other files (an OBJ's `mtllib` is ignored), no network,
//! no extraction to disk. Sizes are capped as they are read, and the output is a compact binary mesh
//! (`encode`) that the webview draws.

use quick_xml::events::{BytesStart, Event};
use quick_xml::name::ResolveResult;
use quick_xml::NsReader;
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom};

/// Largest model file the preview reads.
pub const MAX_FILE_BYTES: u64 = 128 * 1024 * 1024;
/// Most triangles one preview shows, after 3MF instances are expanded.
pub const MAX_TRIANGLES: usize = 3_000_000;
/// Most vertices one preview holds.
pub const MAX_VERTICES: usize = 3_000_000;
/// Most bytes all 3MF parts may unpack to together.
pub const MAX_UNPACKED_BYTES: u64 = 512 * 1024 * 1024;
pub(crate) const MAX_ZIP_ENTRIES: u64 = 10_000;
const MAX_XML_DEPTH: usize = 64;
const MAX_COMPONENT_DEPTH: usize = 32;
const MAX_INSTANCES: usize = 1_000_000;
const MAX_MODEL_PARTS: usize = 1_024;
const MAX_LINE_BYTES: usize = 64 * 1024;
const CANCEL_CHECK_EVERY: usize = 1 << 16;

#[path = "model_colors.rs"]
mod model_colors;
#[path = "model_scans.rs"]
mod model_scans;
use model_colors::{Filaments, NO_COLOR};

const CORE_NS: &str = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const MATERIAL_NS: &str = "http://schemas.microsoft.com/3dmanufacturing/material/2015/02";
const PRODUCTION_NS: &str = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06";
const MODEL_RELATIONSHIP: &str = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel";
const DEFAULT_MODEL_PART: &str = "3D/3dmodel.model";

/// Binary mesh layout version written by `encode`.
pub const MESH_FORMAT_VERSION: u32 = 1;
/// Header flag: coordinates are millimetres taken from the file's own units (3MF); otherwise the unit is assumed.
pub const FLAG_MILLIMETRES: u32 = 1;
/// Header flag: a list of colors follows the indices.
pub const FLAG_COLORS: u32 = 2;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ModelFormat {
    ThreeMf,
    Stl,
    Obj,
    Ply,
    Glb,
    /// Meshed in the STEP helper process only (`step_helper.rs`); `parse` runs it in-process for that helper.
    Step,
}

impl ModelFormat {
    pub fn from_extension(extension: &str) -> Option<Self> {
        match extension.to_ascii_lowercase().as_str() {
            "3mf" => Some(Self::ThreeMf),
            "stl" => Some(Self::Stl),
            "obj" => Some(Self::Obj),
            "ply" => Some(Self::Ply),
            "glb" => Some(Self::Glb),
            "step" | "stp" => Some(Self::Step),
            _ => None,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ModelError {
    FileTooLarge,
    TooManyTriangles,
    TooManyVertices,
    UnpackedTooLarge,
    /// Damaged, truncated or not the format its extension says.
    Damaged,
    /// Valid, but uses something the preview refuses (the text names it).
    Unsupported(&'static str),
    /// Parsed, but there was nothing to draw.
    Empty,
    /// A newer preview request replaced this one.
    Cancelled,
    /// The STEP helper ran past its time limit and was stopped.
    TimedOut,
}

impl ModelError {
    /// Message shown in the preview. Never names a path.
    pub fn message(&self) -> String {
        match self {
            Self::FileTooLarge => format!(
                "Model is larger than the {} MiB preview limit.",
                MAX_FILE_BYTES / (1024 * 1024)
            ),
            Self::TooManyTriangles => format!(
                "Model has more than {} triangles, the preview limit.",
                group_digits(MAX_TRIANGLES)
            ),
            Self::TooManyVertices => format!(
                "Model has more than {} vertices, the preview limit.",
                group_digits(MAX_VERTICES)
            ),
            Self::UnpackedTooLarge => format!(
                "Model unpacks to more than {} MiB, the preview limit.",
                MAX_UNPACKED_BYTES / (1024 * 1024)
            ),
            Self::Damaged => "This model file is damaged or isn't the format its name says.".into(),
            Self::Unsupported(what) => {
                format!("This model uses {what}, which the preview doesn't support.")
            }
            Self::Empty => "This model has no shapes to show.".into(),
            Self::Cancelled => "Model preview was replaced by a newer one.".into(),
            Self::TimedOut => format!(
                "Model took more than {} seconds to read, the preview limit.",
                crate::step_helper::TIMEOUT.as_secs()
            ),
        }
    }
}

fn group_digits(value: usize) -> String {
    let digits = value.to_string();
    let mut out = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub max_triangles: usize,
    pub max_vertices: usize,
    pub max_unpacked: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_triangles: MAX_TRIANGLES,
            max_vertices: MAX_VERTICES,
            max_unpacked: MAX_UNPACKED_BYTES,
        }
    }
}

/// One indexed triangle mesh. Positions are x, y, z triples; indices are vertex triples.
#[derive(Debug, Default, PartialEq)]
pub struct Mesh {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
    pub millimetres: bool,
    /// How many of the next triangles have which color (`0xRRGGBB` or `NO_COLOR`). Empty unless there are at least
    /// two; then it covers every triangle.
    pub colors: Vec<(u32, u32)>,
}

impl Mesh {
    pub fn vertex_count(&self) -> usize {
        self.positions.len() / 3
    }
    pub fn triangle_count(&self) -> usize {
        self.indices.len() / 3
    }
}

/// Parses `reader` as `format`. `cancelled` is polled while parsing; once it returns true the parse stops.
pub fn parse<R: Read + Seek>(
    format: ModelFormat,
    reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Mesh, ModelError> {
    let mesh = match format {
        ModelFormat::ThreeMf => parse_3mf(reader, limits, cancelled)?,
        ModelFormat::Stl => parse_stl(reader, limits, cancelled)?,
        ModelFormat::Obj => parse_obj(reader, limits, cancelled)?,
        ModelFormat::Ply => model_scans::parse_ply(reader, limits, cancelled)?,
        ModelFormat::Glb => model_scans::parse_glb(reader, limits, cancelled)?,
        ModelFormat::Step => {
            let mut source = Vec::new();
            reader
                .take(MAX_FILE_BYTES + 1)
                .read_to_end(&mut source)
                .map_err(|_| ModelError::Damaged)?;
            if source.len() as u64 > MAX_FILE_BYTES {
                return Err(ModelError::FileTooLarge);
            }
            crate::step_mesh::mesh_step(&source, limits)?
        }
    };
    if mesh.indices.is_empty() {
        return Err(ModelError::Empty);
    }
    Ok(mesh)
}

/// Little-endian layout: `TAMM`, version, vertex count, triangle count, flags (all u32), then the f32 positions and
/// the u32 indices. With `FLAG_COLORS` a count and that many pairs of `Mesh::colors` follow. The 20-byte header keeps
/// everything 4-byte aligned.
pub fn encode(mesh: &Mesh) -> Vec<u8> {
    let mut out = Vec::with_capacity(20 + (mesh.positions.len() + mesh.indices.len()) * 4);
    out.extend_from_slice(b"TAMM");
    out.extend_from_slice(&MESH_FORMAT_VERSION.to_le_bytes());
    out.extend_from_slice(&(mesh.vertex_count() as u32).to_le_bytes());
    out.extend_from_slice(&(mesh.triangle_count() as u32).to_le_bytes());
    let mut flags = 0;
    if mesh.millimetres {
        flags |= FLAG_MILLIMETRES;
    }
    if !mesh.colors.is_empty() {
        flags |= FLAG_COLORS;
    }
    out.extend_from_slice(&flags.to_le_bytes());
    for value in &mesh.positions {
        out.extend_from_slice(&value.to_le_bytes());
    }
    for value in &mesh.indices {
        out.extend_from_slice(&value.to_le_bytes());
    }
    if !mesh.colors.is_empty() {
        out.extend_from_slice(&(mesh.colors.len() as u32).to_le_bytes());
        for (triangles, color) in &mesh.colors {
            out.extend_from_slice(&triangles.to_le_bytes());
            out.extend_from_slice(&color.to_le_bytes());
        }
    }
    out
}

/// Whether `bytes` are a complete `encode` output within `limits`: header, lengths and every index. Used on what the
/// STEP helper process returns before it goes to the webview; that one never has colors.
pub fn check_encoded(bytes: &[u8], limits: &Limits) -> bool {
    let word = |at: usize| {
        bytes
            .get(at..at + 4)
            .map(|word| u32::from_le_bytes([word[0], word[1], word[2], word[3]]))
    };
    let (Some(version), Some(vertices), Some(triangles)) = (word(4), word(8), word(12)) else {
        return false;
    };
    let (vertices, triangles) = (vertices as usize, triangles as usize);
    if bytes.len() < 20
        || &bytes[..4] != b"TAMM"
        || version != MESH_FORMAT_VERSION
        || vertices > limits.max_vertices
        || triangles > limits.max_triangles
        || triangles == 0
        || bytes.len() != 20 + vertices * 12 + triangles * 12
    {
        return false;
    }
    let indices = &bytes[20 + vertices * 12..];
    indices
        .as_chunks::<4>()
        .0
        .iter()
        .all(|index| (u32::from_le_bytes(*index) as usize) < vertices)
}

/// Collects the output mesh and enforces the vertex and triangle limits on every addition.
struct MeshBuilder<'a> {
    mesh: Mesh,
    limits: &'a Limits,
    /// Color of the triangles added from now on.
    color: u32,
    palette: Vec<u32>,
    /// Place in `palette` for each triangle.
    painted: Vec<u8>,
}

impl<'a> MeshBuilder<'a> {
    fn new(limits: &'a Limits, millimetres: bool) -> Self {
        Self {
            mesh: Mesh {
                millimetres,
                ..Mesh::default()
            },
            limits,
            color: NO_COLOR,
            palette: Vec::new(),
            painted: Vec::new(),
        }
    }

    fn push_vertex(&mut self, point: [f32; 3]) -> Result<u32, ModelError> {
        if self.mesh.vertex_count() >= self.limits.max_vertices {
            return Err(ModelError::TooManyVertices);
        }
        let index = self.mesh.vertex_count() as u32;
        self.mesh.positions.extend_from_slice(&point);
        Ok(index)
    }

    /// Adds one triangle; degenerate ones (a repeated corner) draw nothing and are skipped.
    fn push_triangle(&mut self, a: u32, b: u32, c: u32) -> Result<(), ModelError> {
        if a == b || b == c || a == c {
            return Ok(());
        }
        if self.mesh.triangle_count() >= self.limits.max_triangles {
            return Err(ModelError::TooManyTriangles);
        }
        self.mesh.indices.extend_from_slice(&[a, b, c]);
        // Most triangles have the color of the one before.
        let last = self.painted.last().copied().unwrap_or(0);
        let place = if self.palette.get(usize::from(last)) == Some(&self.color) {
            last
        } else {
            model_colors::place_in(&mut self.palette, self.color)
        };
        self.painted.push(place);
        Ok(())
    }

    /// With two colors or more the triangles are put in the order of their colors, so each color is drawn at once.
    fn finish(self) -> Mesh {
        let mut mesh = self.mesh;
        if self.palette.len() < 2 {
            return mesh;
        }
        let mut counts = vec![0u32; self.palette.len()];
        for place in &self.painted {
            counts[usize::from(*place)] += 1;
        }
        let mut next = Vec::with_capacity(counts.len());
        let mut start = 0usize;
        for count in &counts {
            next.push(start);
            start += *count as usize;
        }
        let mut sorted = vec![0u32; mesh.indices.len()];
        for (triangle, place) in mesh.indices.as_chunks::<3>().0.iter().zip(&self.painted) {
            let to = &mut next[usize::from(*place)];
            sorted[*to * 3..*to * 3 + 3].copy_from_slice(triangle);
            *to += 1;
        }
        mesh.indices = sorted;
        mesh.colors = counts.into_iter().zip(self.palette).collect();
        mesh
    }
}

fn finite(point: [f32; 3]) -> Result<[f32; 3], ModelError> {
    if point.iter().all(|value| value.is_finite()) {
        Ok(point)
    } else {
        Err(ModelError::Damaged)
    }
}

fn check_cancelled(counter: &mut usize, cancelled: &dyn Fn() -> bool) -> Result<(), ModelError> {
    *counter += 1;
    if counter.is_multiple_of(CANCEL_CHECK_EVERY) && cancelled() {
        return Err(ModelError::Cancelled);
    }
    Ok(())
}

/// Reads one line into `line` (without the line ending). Returns false at end of input. A line longer than
/// `MAX_LINE_BYTES` is damaged input, so no line can grow the buffer past that.
fn read_line_limited<R: BufRead>(reader: &mut R, line: &mut Vec<u8>) -> Result<bool, ModelError> {
    line.clear();
    loop {
        let available = reader.fill_buf().map_err(|_| ModelError::Damaged)?;
        if available.is_empty() {
            return Ok(!line.is_empty());
        }
        let (chunk, found) = match available.iter().position(|byte| *byte == b'\n') {
            Some(end) => (&available[..end], Some(end + 1)),
            None => (available, None),
        };
        if line.len() + chunk.len() > MAX_LINE_BYTES {
            return Err(ModelError::Damaged);
        }
        line.extend_from_slice(chunk);
        let used = found.unwrap_or(available.len());
        reader.consume(used);
        if found.is_some() {
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            return Ok(true);
        }
    }
}

fn parse_floats<'t>(tokens: &mut impl Iterator<Item = &'t str>) -> Result<[f32; 3], ModelError> {
    let mut point = [0.0f32; 3];
    for value in &mut point {
        *value = tokens
            .next()
            .and_then(|token| token.parse::<f32>().ok())
            .ok_or(ModelError::Damaged)?;
    }
    finite(point)
}

// ---------------------------------------------------------------- STL

fn parse_stl<R: Read + Seek>(
    mut reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Mesh, ModelError> {
    let len = reader
        .seek(SeekFrom::End(0))
        .map_err(|_| ModelError::Damaged)?;
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| ModelError::Damaged)?;
    let mut head = Vec::with_capacity(84);
    (&mut reader)
        .take(84)
        .read_to_end(&mut head)
        .map_err(|_| ModelError::Damaged)?;
    let starts_solid = {
        let text = head.iter().skip_while(|byte| byte.is_ascii_whitespace());
        text.take(5).copied().eq(b"solid".iter().copied())
    };
    if head.len() == 84 {
        let count = u32::from_le_bytes([head[80], head[81], head[82], head[83]]) as u64;
        let expected = 84 + 50 * count;
        // Some exporters start a binary header with "solid", so an exact binary size wins.
        if expected == len || (!starts_solid && count > 0 && expected <= len) {
            return parse_binary_stl(reader, count, limits, cancelled);
        }
    }
    if !starts_solid {
        return Err(ModelError::Damaged);
    }
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| ModelError::Damaged)?;
    parse_ascii_stl(
        BufReader::with_capacity(64 * 1024, reader),
        limits,
        cancelled,
    )
}

/// STL repeats every corner per triangle; equal corners are merged so the mesh is indexed.
struct VertexMerger {
    seen: HashMap<[u32; 3], u32>,
}

impl VertexMerger {
    fn new() -> Self {
        Self {
            seen: HashMap::new(),
        }
    }

    fn index(&mut self, builder: &mut MeshBuilder<'_>, point: [f32; 3]) -> Result<u32, ModelError> {
        // `+ 0.0` turns -0.0 into 0.0, so the two compare equal by their bits.
        let key = [
            (point[0] + 0.0).to_bits(),
            (point[1] + 0.0).to_bits(),
            (point[2] + 0.0).to_bits(),
        ];
        if let Some(index) = self.seen.get(&key) {
            return Ok(*index);
        }
        let index = builder.push_vertex(point)?;
        self.seen.insert(key, index);
        Ok(index)
    }
}

fn parse_binary_stl<R: Read>(
    reader: R,
    count: u64,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Mesh, ModelError> {
    if count > limits.max_triangles as u64 {
        return Err(ModelError::TooManyTriangles);
    }
    let mut reader = BufReader::with_capacity(64 * 1024, reader);
    let mut builder = MeshBuilder::new(limits, false);
    let mut merger = VertexMerger::new();
    let mut record = [0u8; 50];
    let mut counter = 0;
    for _ in 0..count {
        check_cancelled(&mut counter, cancelled)?;
        reader
            .read_exact(&mut record)
            .map_err(|_| ModelError::Damaged)?;
        let mut corners = [0u32; 3];
        for (corner, slot) in corners.iter_mut().enumerate() {
            let at = 12 + corner * 12;
            let value = |offset: usize| {
                f32::from_le_bytes([
                    record[at + offset],
                    record[at + offset + 1],
                    record[at + offset + 2],
                    record[at + offset + 3],
                ])
            };
            *slot = merger.index(&mut builder, finite([value(0), value(4), value(8)])?)?;
        }
        builder.push_triangle(corners[0], corners[1], corners[2])?;
    }
    Ok(builder.finish())
}

fn parse_ascii_stl<R: BufRead>(
    mut reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Mesh, ModelError> {
    let mut builder = MeshBuilder::new(limits, false);
    let mut merger = VertexMerger::new();
    let mut corners: Vec<u32> = Vec::with_capacity(3);
    let mut line = Vec::new();
    let mut counter = 0;
    while read_line_limited(&mut reader, &mut line)? {
        check_cancelled(&mut counter, cancelled)?;
        let text = std::str::from_utf8(&line).map_err(|_| ModelError::Damaged)?;
        let mut tokens = text.split_ascii_whitespace();
        match tokens.next() {
            Some("vertex") => {
                if corners.len() >= 64 {
                    return Err(ModelError::Damaged);
                }
                let point = parse_floats(&mut tokens)?;
                corners.push(merger.index(&mut builder, point)?);
            }
            Some("endloop") => {
                // A loop is a triangle; a longer one is drawn as a fan.
                for pair in corners.windows(2).skip(1) {
                    builder.push_triangle(corners[0], pair[0], pair[1])?;
                }
                corners.clear();
            }
            _ => {}
        }
    }
    Ok(builder.finish())
}

// ---------------------------------------------------------------- OBJ

fn parse_obj<R: Read>(
    reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Mesh, ModelError> {
    let mut reader = BufReader::with_capacity(64 * 1024, reader);
    let mut builder = MeshBuilder::new(limits, false);
    let mut line = Vec::new();
    let mut face: Vec<u32> = Vec::new();
    let mut counter = 0;
    while read_line_limited(&mut reader, &mut line)? {
        check_cancelled(&mut counter, cancelled)?;
        let Ok(text) = std::str::from_utf8(&line) else {
            // Comments and names may use another encoding; geometry lines are ASCII.
            if line.starts_with(b"v ") || line.starts_with(b"f ") {
                return Err(ModelError::Damaged);
            }
            continue;
        };
        let mut tokens = text.split_ascii_whitespace();
        match tokens.next() {
            Some("v") => {
                let point = parse_floats(&mut tokens)?;
                builder.push_vertex(point)?;
            }
            Some("f") => {
                face.clear();
                let defined = builder.mesh.vertex_count() as i64;
                for token in tokens {
                    let raw = token.split('/').next().unwrap_or("");
                    let value: i64 = raw.parse().map_err(|_| ModelError::Damaged)?;
                    // Negative indices count back from the last vertex defined so far; positive ones are 1-based.
                    let index = match value {
                        0 => return Err(ModelError::Damaged),
                        value if value < 0 => defined + value,
                        value => value - 1,
                    };
                    if !(0..=u32::MAX as i64).contains(&index) {
                        return Err(ModelError::Damaged);
                    }
                    face.push(index as u32);
                }
                if face.len() < 3 {
                    return Err(ModelError::Damaged);
                }
                for pair in face.windows(2).skip(1) {
                    builder.push_triangle(face[0], pair[0], pair[1])?;
                }
            }
            _ => {}
        }
    }
    let mesh = builder.finish();
    // Faces may name vertices defined further down, so indices are checked once the file is read.
    let vertices = mesh.vertex_count() as u32;
    if mesh.indices.iter().any(|index| *index >= vertices) {
        return Err(ModelError::Damaged);
    }
    Ok(mesh)
}

// ---------------------------------------------------------------- 3MF

/// Reads the ZIP end-of-central-directory record and returns the entry count, so a package with a huge
/// directory is refused before the ZIP reader loads that directory.
pub(crate) fn zip_entry_count<R: Read + Seek>(reader: &mut R) -> Result<u64, ModelError> {
    let len = reader
        .seek(SeekFrom::End(0))
        .map_err(|_| ModelError::Damaged)?;
    let tail_len = len.min(22 + 65_535);
    reader
        .seek(SeekFrom::Start(len - tail_len))
        .map_err(|_| ModelError::Damaged)?;
    let mut tail = vec![0u8; tail_len as usize];
    reader
        .read_exact(&mut tail)
        .map_err(|_| ModelError::Damaged)?;
    let at = (0..tail.len().saturating_sub(21))
        .rev()
        .find(|at| tail[*at..*at + 4] == [0x50, 0x4b, 0x05, 0x06])
        .ok_or(ModelError::Damaged)?;
    let entries = u16::from_le_bytes([tail[at + 10], tail[at + 11]]) as u64;
    if entries != 0xffff {
        return Ok(entries);
    }
    // ZIP64: the locator sits just before the record and points at the ZIP64 record holding the real count.
    if at < 20 || tail[at - 20..at - 16] != [0x50, 0x4b, 0x06, 0x07] {
        return Err(ModelError::Damaged);
    }
    let mut offset = [0u8; 8];
    offset.copy_from_slice(&tail[at - 12..at - 4]);
    let record = u64::from_le_bytes(offset);
    reader
        .seek(SeekFrom::Start(record))
        .map_err(|_| ModelError::Damaged)?;
    let mut zip64 = [0u8; 40];
    reader
        .read_exact(&mut zip64)
        .map_err(|_| ModelError::Damaged)?;
    if zip64[..4] != [0x50, 0x4b, 0x06, 0x06] {
        return Err(ModelError::Damaged);
    }
    let mut count = [0u8; 8];
    count.copy_from_slice(&zip64[32..40]);
    Ok(u64::from_le_bytes(count))
}

/// Counts unpacked bytes against the budget shared by every part of one package.
pub(crate) struct Budgeted<'a, R> {
    pub(crate) inner: R,
    pub(crate) remaining: &'a Cell<u64>,
    pub(crate) exceeded: &'a Cell<bool>,
}

impl<R: Read> Read for Budgeted<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let read = self.inner.read(buf)?;
        let left = self.remaining.get();
        if read as u64 > left {
            self.exceeded.set(true);
            return Err(io::Error::other("unpacked size limit"));
        }
        self.remaining.set(left - read as u64);
        Ok(read)
    }
}

/// 3MF transform: the 3×4 matrix `m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32` applied to row vectors.
type Transform = [f32; 12];
const IDENTITY: Transform = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];

fn apply(transform: &Transform, point: [f32; 3]) -> [f32; 3] {
    let [x, y, z] = point;
    let m = transform;
    [
        x * m[0] + y * m[3] + z * m[6] + m[9],
        x * m[1] + y * m[4] + z * m[7] + m[10],
        x * m[2] + y * m[5] + z * m[8] + m[11],
    ]
}

/// `inner` then `outer`: a component's transform followed by its parent's.
fn compose(inner: &Transform, outer: &Transform) -> Transform {
    let mut out = [0.0f32; 12];
    for row in 0..3 {
        for column in 0..3 {
            out[row * 3 + column] = (0..3)
                .map(|k| inner[row * 3 + k] * outer[k * 3 + column])
                .sum();
        }
    }
    let translation = apply(outer, [inner[9], inner[10], inner[11]]);
    out[9..12].copy_from_slice(&translation);
    out
}

#[derive(Default)]
struct ObjectDef {
    positions: Vec<f32>,
    indices: Vec<u32>,
    components: Vec<Reference>,
    /// From the object's own material, for triangles without one.
    color: Option<u32>,
    /// One per triangle, or empty when no triangle has one.
    looks: Vec<Look>,
}

/// What one triangle says about its color.
#[derive(Clone, Copy, Default)]
struct Look {
    material: Option<u32>,
    /// Number of the filament it is painted with.
    filament: Option<u32>,
}

struct Reference {
    object_id: u32,
    /// Package part holding the object (3MF Production `p:path`); `None` means the same part.
    part: Option<String>,
    transform: Transform,
}

#[derive(Default)]
struct ModelPart {
    objects: HashMap<u32, ObjectDef>,
    build: Vec<Reference>,
}

/// Totals across every part read so far, so many small parts can't add up past the limits.
struct Stored {
    vertices: usize,
    triangles: usize,
}

fn unit_scale(unit: &str) -> Result<f32, ModelError> {
    Ok(match unit {
        "micron" => 0.001,
        "millimeter" => 1.0,
        "centimeter" => 10.0,
        "inch" => 25.4,
        "foot" => 304.8,
        "meter" => 1000.0,
        _ => return Err(ModelError::Damaged),
    })
}

/// Package part name for a relationship or `p:path` target: the leading `/` is dropped and `%XX` decoded.
/// Empty, `.` and `..` segments are refused.
fn part_name(target: &str) -> Option<String> {
    let trimmed = target.trim().trim_start_matches('/');
    let bytes = trimmed.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' && at + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[at + 1..at + 3]).ok()?;
            decoded.push(u8::from_str_radix(hex, 16).ok()?);
            at += 3;
        } else {
            decoded.push(bytes[at]);
            at += 1;
        }
    }
    let name = String::from_utf8(decoded).ok()?;
    if name.is_empty()
        || name.contains('\\')
        || name
            .split('/')
            .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        return None;
    }
    Some(name)
}

/// ZIP entry index for a part name: exact match first, then ASCII case-insensitive (OPC names ignore case).
fn find_part<R: Read + Seek>(archive: &zip::ZipArchive<R>, name: &str) -> Option<usize> {
    if let Some(index) = archive.index_for_name(name) {
        return Some(index);
    }
    archive.file_names().position(|entry| {
        entry
            .map(|entry| entry.eq_ignore_ascii_case(name))
            .unwrap_or(false)
    })
}

/// Receives the elements of one model part that are in the core namespace or the one for materials.
trait PartVisitor {
    fn element<B: BufRead>(
        &mut self,
        reader: &NsReader<B>,
        element: &BytesStart<'_>,
        empty: bool,
    ) -> Result<(), ModelError>;
    fn end(&mut self, name: &str) -> Result<(), ModelError>;
}

struct PackageReader<'a, R: Read + Seek> {
    archive: zip::ZipArchive<R>,
    remaining: Cell<u64>,
    exceeded: Cell<bool>,
    limits: &'a Limits,
    cancelled: &'a dyn Fn() -> bool,
    counter: usize,
    stored: Stored,
}

impl<R: Read + Seek> PackageReader<'_, R> {
    /// Streams the XML events of one part to `visitor`. A reader error is told apart by the budget flag.
    fn read_part(
        &mut self,
        index: usize,
        visitor: &mut impl PartVisitor,
    ) -> Result<(), ModelError> {
        let Self {
            archive,
            remaining,
            exceeded,
            cancelled,
            counter,
            ..
        } = self;
        let entry = archive.by_index(index).map_err(map_zip_error)?;
        if entry.encrypted() {
            return Err(ModelError::Unsupported("an encrypted package"));
        }
        let budgeted = Budgeted {
            inner: entry,
            remaining,
            exceeded,
        };
        let mut reader = NsReader::from_reader(BufReader::with_capacity(64 * 1024, budgeted));
        let mut buf = Vec::new();
        let mut depth = 0usize;
        loop {
            check_cancelled(counter, *cancelled)?;
            buf.clear();
            let (namespace, event) = match reader.read_resolved_event_into(&mut buf) {
                Ok(pair) => pair,
                Err(_) if exceeded.get() => return Err(ModelError::UnpackedTooLarge),
                Err(_) => return Err(ModelError::Damaged),
            };
            let core = matches!(namespace, ResolveResult::Bound(ns) if ns.0 == CORE_NS || ns.0 == MATERIAL_NS);
            match event {
                Event::Start(element) => {
                    depth += 1;
                    if depth > MAX_XML_DEPTH {
                        return Err(ModelError::Damaged);
                    }
                    if core {
                        visitor.element(&reader, &element, false)?;
                    }
                }
                Event::Empty(element) if core => visitor.element(&reader, &element, true)?,
                Event::End(element) => {
                    depth = depth.saturating_sub(1);
                    if core {
                        visitor.end(element.local_name().as_ref())?;
                    }
                }
                Event::DocType(_) => {
                    return Err(ModelError::Unsupported("an XML document type declaration"))
                }
                Event::Eof => return Ok(()),
                _ => {}
            }
        }
    }
}

fn map_zip_error(error: zip::result::ZipError) -> ModelError {
    match error {
        zip::result::ZipError::UnsupportedArchive(_)
        | zip::result::ZipError::CompressionMethodNotSupported(_) => {
            ModelError::Unsupported("a ZIP compression method")
        }
        zip::result::ZipError::InvalidPassword => ModelError::Unsupported("an encrypted package"),
        _ => ModelError::Damaged,
    }
}

/// Value of an unprefixed attribute, or of one in `namespace`. Values with entity references are normalized.
fn attribute(
    reader: &NsReader<impl BufRead>,
    element: &BytesStart<'_>,
    name: &str,
    namespace: Option<&str>,
) -> Result<Option<String>, ModelError> {
    for attribute in element.attributes() {
        let attribute = attribute.map_err(|_| ModelError::Damaged)?;
        let (bound, local) = reader.resolver().resolve_attribute(attribute.key);
        let matches_namespace = match (namespace, &bound) {
            (None, ResolveResult::Unbound) => true,
            (Some(expected), ResolveResult::Bound(ns)) => ns.0 == expected,
            _ => false,
        };
        if matches_namespace && local.as_ref() == name {
            let value = if attribute.value.contains('&') {
                attribute
                    .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                    .map_err(|_| ModelError::Damaged)?
                    .into_owned()
            } else {
                attribute.value.into_owned()
            };
            return Ok(Some(value));
        }
    }
    Ok(None)
}

fn required_number<T: std::str::FromStr>(
    reader: &NsReader<impl BufRead>,
    element: &BytesStart<'_>,
    name: &str,
) -> Result<T, ModelError> {
    attribute(reader, element, name, None)?
        .and_then(|value| value.trim().parse().ok())
        .ok_or(ModelError::Damaged)
}

fn transform_attribute(
    reader: &NsReader<impl BufRead>,
    element: &BytesStart<'_>,
    scale: f32,
) -> Result<Transform, ModelError> {
    let Some(value) = attribute(reader, element, "transform", None)? else {
        return Ok(IDENTITY);
    };
    let numbers: Vec<f32> = value
        .split_ascii_whitespace()
        .map(|token| token.parse::<f32>().map_err(|_| ModelError::Damaged))
        .collect::<Result<_, _>>()?;
    let mut transform: Transform = numbers.try_into().map_err(|_| ModelError::Damaged)?;
    if transform.iter().any(|value| !value.is_finite()) {
        return Err(ModelError::Damaged);
    }
    // Translations are in the part's unit; vertices are converted to millimetres as they are read.
    for value in &mut transform[9..12] {
        *value *= scale;
    }
    Ok(transform)
}

fn reference(
    reader: &NsReader<impl BufRead>,
    element: &BytesStart<'_>,
    scale: f32,
) -> Result<Reference, ModelError> {
    let part = match attribute(reader, element, "path", Some(PRODUCTION_NS))? {
        Some(path) => Some(part_name(&path).ok_or(ModelError::Damaged)?),
        None => None,
    };
    Ok(Reference {
        object_id: required_number(reader, element, "objectid")?,
        part,
        transform: transform_attribute(reader, element, scale)?,
    })
}

/// Builds one model part's objects and build items. Vertices are converted to millimetres as they are read.
struct PartBuilder<'a> {
    part: ModelPart,
    scale: f32,
    current: Option<(u32, ObjectDef)>,
    in_mesh: bool,
    in_build: bool,
    /// Colors of the material groups by their ID, and the group being read.
    materials: HashMap<u32, Vec<Option<u32>>>,
    group: u32,
    /// The group of the object being read.
    own_group: Option<u32>,
    stored: &'a mut Stored,
    limits: &'a Limits,
}

impl PartBuilder<'_> {
    fn object(&mut self) -> Result<&mut ObjectDef, ModelError> {
        self.current
            .as_mut()
            .map(|(_, object)| object)
            .ok_or(ModelError::Damaged)
    }

    fn material(&self, group: Option<u32>, place: Option<u32>) -> Option<u32> {
        let group = self.materials.get(&group?)?;
        *group.get(place.unwrap_or(0) as usize)?
    }

    /// Corners of a `triangle` element and, if it says something about it, its color. Goes over the attributes once,
    /// because a model has up to millions of these.
    fn triangle(&self, element: &BytesStart<'_>) -> Result<([u32; 3], Option<Look>), ModelError> {
        let mut corners = [None; 3];
        let (mut group, mut place, mut filament) = (None, None, None);
        for attribute in element.attributes() {
            let attribute = attribute.map_err(|_| ModelError::Damaged)?;
            let name = attribute.key.as_ref();
            let number = || -> Result<u32, ModelError> {
                let value = attribute
                    .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                    .map_err(|_| ModelError::Damaged)?;
                value.trim().parse().map_err(|_| ModelError::Damaged)
            };
            match name {
                "v1" => corners[0] = Some(number()?),
                "v2" => corners[1] = Some(number()?),
                "v3" => corners[2] = Some(number()?),
                "pid" => group = number().ok(),
                "p1" => place = number().ok(),
                _ if name == "paint_color" || name.ends_with(":mmu_segmentation") => {
                    filament = model_colors::painted_with(&attribute.value);
                }
                _ => {}
            }
        }
        let [Some(a), Some(b), Some(c)] = corners else {
            return Err(ModelError::Damaged);
        };
        // `p1` without a group counts in the object's own one.
        let material = match place {
            Some(_) => self.material(group.or(self.own_group), place),
            None => self.material(group, None),
        };
        let look =
            (material.is_some() || filament.is_some()).then_some(Look { material, filament });
        Ok(([a, b, c], look))
    }

    fn finish_object(&mut self, id: u32, object: ObjectDef) -> Result<(), ModelError> {
        let vertices = (object.positions.len() / 3) as u32;
        if object.indices.iter().any(|index| *index >= vertices) {
            return Err(ModelError::Damaged);
        }
        if self.part.objects.insert(id, object).is_some() {
            return Err(ModelError::Damaged);
        }
        Ok(())
    }
}

impl PartVisitor for PartBuilder<'_> {
    fn element<B: BufRead>(
        &mut self,
        reader: &NsReader<B>,
        element: &BytesStart<'_>,
        empty: bool,
    ) -> Result<(), ModelError> {
        match element.local_name().as_ref() {
            "model" => {
                if let Some(unit) = attribute(reader, element, "unit", None)? {
                    self.scale = unit_scale(unit.trim())?;
                }
            }
            "object" => {
                let id: u32 = required_number(reader, element, "id")?;
                if self.current.is_some() {
                    return Err(ModelError::Damaged);
                }
                let number = |name| -> Result<Option<u32>, ModelError> {
                    Ok(attribute(reader, element, name, None)?
                        .and_then(|value| value.trim().parse().ok()))
                };
                self.own_group = number("pid")?;
                let object = ObjectDef {
                    color: self.material(self.own_group, number("pindex")?),
                    ..ObjectDef::default()
                };
                if empty {
                    self.finish_object(id, object)?;
                } else {
                    self.current = Some((id, object));
                }
            }
            "basematerials" | "colorgroup" => {
                self.group = required_number(reader, element, "id")?;
                self.materials.entry(self.group).or_default();
            }
            name @ ("base" | "color") => {
                let value = attribute(
                    reader,
                    element,
                    if name == "base" {
                        "displaycolor"
                    } else {
                        "color"
                    },
                    None,
                )?;
                if let Some(group) = self.materials.get_mut(&self.group) {
                    group.push(value.as_deref().and_then(model_colors::parse_color));
                }
            }
            "mesh" if !empty => self.in_mesh = true,
            "vertex" if self.in_mesh => {
                if self.stored.vertices >= self.limits.max_vertices {
                    return Err(ModelError::TooManyVertices);
                }
                let scale = self.scale;
                let point = finite([
                    required_number::<f32>(reader, element, "x")? * scale,
                    required_number::<f32>(reader, element, "y")? * scale,
                    required_number::<f32>(reader, element, "z")? * scale,
                ])?;
                self.object()?.positions.extend_from_slice(&point);
                self.stored.vertices += 1;
            }
            "triangle" if self.in_mesh => {
                if self.stored.triangles >= self.limits.max_triangles {
                    return Err(ModelError::TooManyTriangles);
                }
                let (corners, look) = self.triangle(element)?;
                let object = self.object()?;
                if let Some(look) = look {
                    object
                        .looks
                        .resize(object.indices.len() / 3, Look::default());
                    object.looks.push(look);
                }
                object.indices.extend_from_slice(&corners);
                self.stored.triangles += 1;
            }
            "component" => {
                let component = reference(reader, element, self.scale)?;
                self.object()?.components.push(component);
            }
            "build" if !empty => self.in_build = true,
            "item" if self.in_build => {
                let item = reference(reader, element, self.scale)?;
                self.part.build.push(item);
            }
            _ => {}
        }
        Ok(())
    }

    fn end(&mut self, name: &str) -> Result<(), ModelError> {
        match name {
            "mesh" => self.in_mesh = false,
            "build" => self.in_build = false,
            "object" => {
                let (id, object) = self.current.take().ok_or(ModelError::Damaged)?;
                self.finish_object(id, object)?;
            }
            _ => {}
        }
        Ok(())
    }
}

fn parse_model_part<R: Read + Seek>(
    package: &mut PackageReader<'_, R>,
    index: usize,
) -> Result<ModelPart, ModelError> {
    let mut stored = Stored {
        vertices: package.stored.vertices,
        triangles: package.stored.triangles,
    };
    let limits = package.limits;
    let mut builder = PartBuilder {
        part: ModelPart::default(),
        scale: 1.0,
        current: None,
        in_mesh: false,
        in_build: false,
        materials: HashMap::new(),
        group: 0,
        own_group: None,
        stored: &mut stored,
        limits,
    };
    package.read_part(index, &mut builder)?;
    if builder.current.is_some() {
        return Err(ModelError::Damaged);
    }
    let part = builder.part;
    package.stored = stored;
    Ok(part)
}

/// Finds the root model part from the package relationships, falling back to the conventional name.
fn root_part_name<R: Read + Seek>(
    package: &mut PackageReader<'_, R>,
) -> Result<String, ModelError> {
    let Some(index) = find_part(&package.archive, "_rels/.rels") else {
        return Ok(DEFAULT_MODEL_PART.into());
    };
    let entry = package.archive.by_index(index).map_err(map_zip_error)?;
    let budgeted = Budgeted {
        inner: entry,
        remaining: &package.remaining,
        exceeded: &package.exceeded,
    };
    let mut reader = quick_xml::Reader::from_reader(BufReader::new(budgeted));
    let mut buf = Vec::new();
    let mut target = None;
    loop {
        buf.clear();
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(element) | Event::Empty(element))
                if element.local_name().as_ref() == "Relationship" =>
            {
                let mut kind = None;
                let mut found = None;
                for attribute in element.attributes() {
                    let attribute = attribute.map_err(|_| ModelError::Damaged)?;
                    match attribute.key.local_name().as_ref() {
                        "Type" => kind = Some(attribute.value.into_owned()),
                        "Target" => found = Some(attribute.value.into_owned()),
                        _ => {}
                    }
                }
                if kind.as_deref().map(str::trim) == Some(MODEL_RELATIONSHIP) && target.is_none() {
                    target = found;
                }
            }
            Ok(Event::DocType(_)) => {
                return Err(ModelError::Unsupported("an XML document type declaration"))
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) if package.exceeded.get() => return Err(ModelError::UnpackedTooLarge),
            Err(_) => return Err(ModelError::Damaged),
        }
    }
    match target {
        Some(target) => part_name(&target).ok_or(ModelError::Damaged),
        None => Ok(DEFAULT_MODEL_PART.into()),
    }
}

fn parse_3mf<R: Read + Seek>(
    mut reader: R,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Mesh, ModelError> {
    if zip_entry_count(&mut reader)? > MAX_ZIP_ENTRIES {
        return Err(ModelError::Unsupported("more than 10,000 package entries"));
    }
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| ModelError::Damaged)?;
    let archive = zip::ZipArchive::new(reader).map_err(map_zip_error)?;
    let mut package = PackageReader {
        archive,
        remaining: Cell::new(limits.max_unpacked),
        exceeded: Cell::new(false),
        limits,
        cancelled,
        counter: 0,
        stored: Stored {
            vertices: 0,
            triangles: 0,
        },
    };
    let root = root_part_name(&mut package)?;
    let mut parts: HashMap<String, ModelPart> = HashMap::new();
    let mut pending = vec![root.clone()];
    while let Some(name) = pending.pop() {
        if parts.contains_key(&name) {
            continue;
        }
        if parts.len() >= MAX_MODEL_PARTS {
            return Err(ModelError::Unsupported("more than 1,024 model parts"));
        }
        let index = find_part(&package.archive, &name).ok_or(ModelError::Damaged)?;
        let part = parse_model_part(&mut package, index)?;
        let referenced = part
            .objects
            .values()
            .flat_map(|object| object.components.iter())
            .chain(part.build.iter())
            .filter_map(|reference| reference.part.clone());
        pending.extend(referenced);
        parts.insert(name, part);
    }
    let filaments = Filaments::read(&mut package.archive);
    let mut builder = MeshBuilder::new(limits, true);
    let mut instances = 0usize;
    let mut path = HashSet::new();
    let root_part = &parts[&root];
    for item in &root_part.build {
        let part = item.part.as_deref().unwrap_or(&root);
        emit(
            &parts,
            part,
            item.object_id,
            &item.transform,
            &filaments,
            (item.object_id, None),
            0,
            &mut path,
            &mut instances,
            &mut builder,
            cancelled,
        )?;
    }
    Ok(builder.finish())
}

/// Adds one object, with its components, under `transform`. `path` holds the objects on the way here, so a
/// component cycle is caught; `instances` caps how many object copies one package may expand to.
#[allow(clippy::too_many_arguments)]
fn emit<'p>(
    parts: &'p HashMap<String, ModelPart>,
    part: &'p str,
    object_id: u32,
    transform: &Transform,
    filaments: &Filaments,
    // The object on the plate this belongs to, and the filament of the part.
    (owner, filament): (u32, Option<u32>),
    depth: usize,
    path: &mut HashSet<(&'p str, u32)>,
    instances: &mut usize,
    builder: &mut MeshBuilder<'_>,
    cancelled: &dyn Fn() -> bool,
) -> Result<(), ModelError> {
    if depth > MAX_COMPONENT_DEPTH {
        return Err(ModelError::Damaged);
    }
    *instances += 1;
    if *instances > MAX_INSTANCES {
        return Err(ModelError::TooManyTriangles);
    }
    if instances.is_multiple_of(1024) && cancelled() {
        return Err(ModelError::Cancelled);
    }
    let (part, model) = parts.get_key_value(part).ok_or(ModelError::Damaged)?;
    let object = model.objects.get(&object_id).ok_or(ModelError::Damaged)?;
    if !path.insert((part.as_str(), object_id)) {
        return Err(ModelError::Damaged);
    }
    if !object.indices.is_empty() {
        let base = builder.mesh.vertex_count();
        for point in object.positions.as_chunks::<3>().0 {
            builder.push_vertex(finite(apply(transform, *point))?)?;
        }
        for (number, triangle) in object.indices.as_chunks::<3>().0.iter().enumerate() {
            let look = object.looks.get(number).copied().unwrap_or_default();
            builder.color = if filaments.known() {
                let Some(whole) = filaments.of_triangle(owner, number) else {
                    continue;
                };
                filaments.color(look.filament.or(whole).or(filament), owner)
            } else {
                look.material.or(object.color).unwrap_or(NO_COLOR)
            };
            let offset = |index: u32| (base + index as usize) as u32;
            builder.push_triangle(
                offset(triangle[0]),
                offset(triangle[1]),
                offset(triangle[2]),
            )?;
        }
    }
    for component in &object.components {
        let child_part = component.part.as_deref().unwrap_or(part.as_str());
        let Some(own) = filaments.of_part(owner, component.object_id) else {
            continue;
        };
        emit(
            parts,
            child_part,
            component.object_id,
            &compose(&component.transform, transform),
            filaments,
            (owner, own.or(filament)),
            depth + 1,
            path,
            instances,
            builder,
            cancelled,
        )?;
    }
    path.remove(&(part.as_str(), object_id));
    Ok(())
}

#[cfg(test)]
#[path = "model_mesh_tests.rs"]
mod tests;

#[cfg(test)]
#[allow(clippy::unwrap_used)]
#[path = "model_colors_tests.rs"]
mod color_tests;
