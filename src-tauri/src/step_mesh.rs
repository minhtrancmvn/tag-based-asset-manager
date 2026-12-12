//! STEP (ISO 10303-21) to one triangle mesh, through monstertruck's reader and tessellator.
//!
//! Runs only inside the STEP helper process (`step_helper.rs`): the tessellator has no way to stop from outside and
//! some files make it loop, so the app runs it where it can be killed. Assembly placements and the file's length unit
//! are applied; the output is in millimetres. Colours are ignored.

use crate::model_mesh::{Limits, Mesh, ModelError};
use monstertruck_core::cgmath64::{Matrix4, SquareMatrix, Transform};
use monstertruck_io::step::load::Table;
use monstertruck_meshing::prelude::*;
use std::collections::HashMap;

/// Chord tolerance as a share of the model's size: fine enough to look smooth, coarse enough to stay well under the
/// triangle limit for ordinary parts.
const TOLERANCE_SHARE: f64 = 0.0002;

/// Millimetres per unit of the file's length unit. The first `LENGTH_UNIT` record wins; a `CONVERSION_BASED_UNIT`
/// (inch, foot) wins over the SI unit it is defined from. Unknown units are taken as millimetres.
pub fn length_unit_mm(source: &[u8]) -> f64 {
    let needle = b"LENGTH_UNIT";
    let mut first_si: Option<f64> = None;
    let mut at = 0;
    while let Some(found) = find(&source[at..], needle) {
        let hit = at + found;
        at = hit + needle.len();
        let start = source[..hit]
            .iter()
            .rposition(|byte| *byte == b';')
            .map_or(0, |end| end + 1);
        let end = source[hit..]
            .iter()
            .position(|byte| *byte == b';')
            .map_or(source.len(), |end| hit + end);
        let record = String::from_utf8_lossy(&source[start..end]).to_ascii_uppercase();
        let record: String = record
            .chars()
            .filter(|char| !char.is_whitespace())
            .collect();
        if let Some(rest) = record.split("CONVERSION_BASED_UNIT('").nth(1) {
            let name = rest.split('\'').next().unwrap_or("");
            match name {
                "INCH" | "INCHES" => return 25.4,
                "FOOT" | "FEET" => return 304.8,
                "MIL" | "THOU" => return 0.0254,
                _ => {}
            }
        } else if first_si.is_none() {
            if let Some(rest) = record.split("SI_UNIT(").nth(1) {
                let prefix = rest.split(',').next().unwrap_or("");
                first_si = Some(match prefix {
                    ".MICRO." => 0.001,
                    ".MILLI." => 1.0,
                    ".CENTI." => 10.0,
                    ".DECI." => 100.0,
                    ".KILO." => 1_000_000.0,
                    // `$`: plain metres.
                    _ => 1000.0,
                });
            }
        }
    }
    first_si.unwrap_or(1.0)
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

/// Collects triangles in millimetres under the preview limits.
struct Output<'a> {
    mesh: Mesh,
    limits: &'a Limits,
    scale: f64,
}

impl Output<'_> {
    fn add(&mut self, polygon: &PolygonMesh, placement: &Matrix4) -> Result<(), ModelError> {
        let base = self.mesh.positions.len() / 3;
        let positions = polygon.positions();
        if base + positions.len() > self.limits.max_vertices {
            return Err(ModelError::TooManyVertices);
        }
        for point in positions {
            let placed = placement.transform_point(*point);
            let values = [
                placed.x * self.scale,
                placed.y * self.scale,
                placed.z * self.scale,
            ];
            if values
                .iter()
                .any(|value| !value.is_finite() || value.abs() > f32::MAX as f64)
            {
                return Err(ModelError::Damaged);
            }
            self.mesh.positions.extend(values.map(|value| value as f32));
        }
        for [a, b, c] in polygon.faces().triangle_iter() {
            if a.pos == b.pos || b.pos == c.pos || a.pos == c.pos {
                continue;
            }
            if self.mesh.indices.len() / 3 >= self.limits.max_triangles {
                return Err(ModelError::TooManyTriangles);
            }
            if [a.pos, b.pos, c.pos]
                .iter()
                .any(|index| *index >= positions.len())
            {
                return Err(ModelError::Damaged);
            }
            self.mesh
                .indices
                .extend([a.pos, b.pos, c.pos].map(|index| (base + index) as u32));
        }
        Ok(())
    }
}

/// Size of the model in file units, from every point the file states; used to pick the chord tolerance.
fn model_span(table: &Table) -> f64 {
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for point in table.cartesian_point.values() {
        for (axis, value) in point.coordinates.iter().take(3).enumerate() {
            if value.is_finite() {
                min[axis] = min[axis].min(*value);
                max[axis] = max[axis].max(*value);
            }
        }
    }
    let span = (0..3)
        .map(|axis| (max[axis] - min[axis]).max(0.0))
        .fold(0.0f64, |sum, side| sum + side * side)
        .sqrt();
    if span.is_finite() && span > 0.0 {
        span
    } else {
        1.0
    }
}

/// Tessellates one solid, shell or surface model once; later placements reuse it.
fn tessellate(
    table: &Table,
    id: u64,
    tolerance: f64,
    cache: &mut HashMap<u64, Option<PolygonMesh>>,
) -> Option<PolygonMesh> {
    if let Some(mesh) = cache.get(&id) {
        return mesh.clone();
    }
    let mesh = if let Some(solid) = table.manifold_solid_brep.get(&id) {
        table
            .to_compressed_solid(solid)
            .ok()
            .map(|solid| solid.robust_triangulation(tolerance).to_polygon())
    } else if let Some(shell) = table.shell.get(&id) {
        table
            .to_compressed_shell(shell)
            .ok()
            .map(|shell| shell.robust_triangulation(tolerance).to_polygon())
    } else if let Some(model) = table.shell_based_surface_model.get(&id) {
        table.to_compressed_shells(model).ok().map(|shells| {
            let mut all = PolygonMesh::default();
            for shell in shells {
                all.merge(shell.robust_triangulation(tolerance).to_polygon());
            }
            all
        })
    } else {
        None
    };
    cache.insert(id, mesh.clone());
    mesh
}

/// Meshes a whole STEP file. Placed assembly instances are drawn where the assembly puts them; a file without a usable
/// assembly structure draws every solid, shell and surface model where the file defines it.
pub fn mesh_step(source: &[u8], limits: &Limits) -> Result<Mesh, ModelError> {
    let table = Table::from_step_bytes(source).map_err(|_| ModelError::Damaged)?;
    let tolerance = model_span(&table) * TOLERANCE_SHARE;
    let mut output = Output {
        mesh: Mesh {
            millimetres: true,
            ..Mesh::default()
        },
        limits,
        scale: length_unit_mm(source),
    };
    let mut cache = HashMap::new();
    let mut placed = false;
    if let Ok(assembly) = table.step_assy() {
        for top in assembly.top_nodes() {
            for path in assembly.paths_iter(top.index()) {
                let node = path.terminal_node();
                let mut items: Vec<u64> = node.shape().clone();
                // The node's own representation id; matching by item list could pick another part listing the same items.
                if let Some(representation) = table.shape_representation_of_node(node.entity()) {
                    items.extend(table.solids_via_shape_relationship(representation).0);
                }
                let mut placement = Matrix4::identity();
                for edge in path.edges() {
                    let step: Matrix4 =
                        edge.matrix().try_into().map_err(|_| ModelError::Damaged)?;
                    placement = placement * step;
                }
                for id in items {
                    if let Some(polygon) = tessellate(&table, id, tolerance, &mut cache) {
                        output.add(&polygon, &placement)?;
                        placed = true;
                    }
                }
            }
        }
    }
    if !placed {
        let mut ids: Vec<u64> = table
            .manifold_solid_brep
            .keys()
            .chain(table.shell_based_surface_model.keys())
            .copied()
            .collect();
        if ids.is_empty() {
            ids = table.shell.keys().copied().collect();
        }
        ids.sort_unstable();
        for id in ids {
            if let Some(polygon) = tessellate(&table, id, tolerance, &mut cache) {
                output.add(&polygon, &Matrix4::identity())?;
            }
        }
    }
    Ok(output.mesh)
}

#[cfg(test)]
#[path = "step_mesh_tests.rs"]
pub(crate) mod tests;
