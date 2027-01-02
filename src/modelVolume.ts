import type { ModelMesh } from "./modelMesh";

/** Grams per cubic centimetre of PLA, the plastic most people print with. */
const PLA = 1.24;

const mix = (hash: number, value: number) => {
  const mixed = Math.imul(hash ^ value, 0x9e3779b1);
  return mixed ^ (mixed >>> 15);
};

/**
 * Cubic millimetres inside the surface, or null when it has a hole or faces that don't fit together, since then there
 * is no inside (docs/design/model-volume.md). Every edge of a closed surface is passed once in each direction; instead
 * of a list of millions of edges two sums are kept that only come out as zero when all of them pair up.
 */
export function modelVolume({ positions, indices, min }: Pick<ModelMesh, "positions" | "indices" | "min">): number | null {
  const vertices = positions.length / 3;
  // STL repeats a corner for every triangle, so corners are told apart by where they are. Adding 0 makes -0 a plain 0.
  const places = new Uint32Array(vertices);
  const plain = new Float32Array(3);
  const bits = new Uint32Array(plain.buffer);
  for (let vertex = 0, at = 0; vertex < vertices; vertex++, at += 3) {
    for (let axis = 0; axis < 3; axis++) plain[axis] = positions[at + axis]! + 0;
    places[vertex] = mix(mix(mix(0x2545f491, bits[0]!), bits[1]!), bits[2]!);
  }
  let first = 0, second = 0, sixfold = 0;
  const edge = (from: number, to: number) => {
    const there = mix(mix(1, from), to);
    const back = mix(mix(1, to), from);
    first = (first + there - back) | 0;
    second = (second + mix(there, 0x5bd1e995) - mix(back, 0x5bd1e995)) | 0;
  };
  for (let at = 0; at < indices.length; at += 3) {
    const a = indices[at]!, b = indices[at + 1]!, c = indices[at + 2]!;
    edge(places[a]!, places[b]!);
    edge(places[b]!, places[c]!);
    edge(places[c]!, places[a]!);
    const ax = positions[a * 3]! - min[0], ay = positions[a * 3 + 1]! - min[1], az = positions[a * 3 + 2]! - min[2];
    const bx = positions[b * 3]! - min[0], by = positions[b * 3 + 1]! - min[1], bz = positions[b * 3 + 2]! - min[2];
    const cx = positions[c * 3]! - min[0], cy = positions[c * 3 + 1]! - min[1], cz = positions[c * 3 + 2]! - min[2];
    sixfold += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  // Some programs turn every face inward, which only changes the sign.
  const volume = Math.abs(sixfold) / 6;
  return first === 0 && second === 0 && volume > 0 ? volume : null;
}

const amount = (value: number) => value.toLocaleString("en-US", { maximumSignificantDigits: 3 });

/** "12.4 cm³ · 15.4 g in solid PLA" */
export function volumeText(cubicMillimetres: number): string {
  const cubicCentimetres = cubicMillimetres / 1000;
  return `${amount(cubicCentimetres)} cm³ · ${amount(cubicCentimetres * PLA)} g in solid PLA`;
}
