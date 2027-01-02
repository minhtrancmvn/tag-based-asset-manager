/** A triangle mesh decoded from native `preview_model` bytes (layout in src-tauri/src/model_mesh.rs `encode`). */
export interface ModelMesh {
  /** x, y, z per vertex. */
  positions: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
  /** True when the file stated its unit (3MF) and positions are millimetres; otherwise millimetres are assumed. */
  millimetres: boolean;
  /** How many of the next triangles have which color; empty when the model has only one. */
  colors: { triangles: number; color: number | null }[];
  min: [number, number, number];
  max: [number, number, number];
}

const HEADER_BYTES = 20;
const FORMAT_VERSION = 1;
const FLAG_MILLIMETRES = 1;
const FLAG_COLORS = 2;
const NO_COLOR = 0xffffffff;

/** Decodes and checks native mesh bytes; throws on anything malformed, so a bad buffer never reaches WebGL. */
export function decodeModelMesh(buffer: ArrayBuffer): ModelMesh {
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error("Model preview needs a little-endian system");
  if (buffer.byteLength < HEADER_BYTES) throw new Error("Model data is truncated");
  const header = new DataView(buffer, 0, HEADER_BYTES);
  const magic = String.fromCharCode(header.getUint8(0), header.getUint8(1), header.getUint8(2), header.getUint8(3));
  if (magic !== "TAMM" || header.getUint32(4, true) !== FORMAT_VERSION) throw new Error("Model data has an unknown format");
  const vertexCount = header.getUint32(8, true);
  const triangleCount = header.getUint32(12, true);
  const flags = header.getUint32(16, true);
  const colorsAt = HEADER_BYTES + vertexCount * 12 + triangleCount * 12;
  const colored = (flags & FLAG_COLORS) !== 0;
  if (colored ? buffer.byteLength < colorsAt + 4 : buffer.byteLength !== colorsAt) throw new Error("Model data has the wrong length");
  const colors = colored ? decodeColors(new DataView(buffer, colorsAt), triangleCount) : [];
  const positions = new Float32Array(buffer, HEADER_BYTES, vertexCount * 3);
  const indices = new Uint32Array(buffer, HEADER_BYTES + vertexCount * 12, triangleCount * 3);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < positions.length; at += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[at + axis];
      if (!Number.isFinite(value)) throw new Error("Model data has an invalid coordinate");
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  for (let at = 0; at < indices.length; at++) {
    if (indices[at] >= vertexCount) throw new Error("Model data has an invalid triangle");
  }
  if (triangleCount === 0) throw new Error("Model data has no triangles");
  return { positions, indices, vertexCount, triangleCount, millimetres: (flags & FLAG_MILLIMETRES) !== 0, colors, min, max };
}

function decodeColors(data: DataView, triangleCount: number): ModelMesh["colors"] {
  const count = data.getUint32(0, true);
  if (data.byteLength !== 4 + count * 8) throw new Error("Model data has the wrong length");
  const colors: ModelMesh["colors"] = [];
  let covered = 0;
  for (let at = 4; at < data.byteLength; at += 8) {
    const triangles = data.getUint32(at, true);
    const color = data.getUint32(at + 4, true);
    if (color > 0xffffff && color !== NO_COLOR) throw new Error("Model data has an invalid color");
    covered += triangles;
    colors.push({ triangles, color: color === NO_COLOR ? null : color });
  }
  if (covered !== triangleCount) throw new Error("Model data has colors that don't fit its triangles");
  return colors;
}

/** "120.5 × 80 × 45.2 mm": width, depth and height of the bounding box, as the viewer shows them. */
export function formatModelSize(mesh: Pick<ModelMesh, "min" | "max">): string {
  const sizes = [0, 1, 2].map((axis) => mesh.max[axis] - mesh.min[axis]);
  const format = (value: number) => {
    const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
    return Number(value.toFixed(digits)).toLocaleString("en-US");
  };
  return `${sizes.map(format).join(" × ")} mm`;
}

/** Bytes in the native layout, for tests and the visual harness. */
export function encodeModelMesh(positions: number[], indices: number[], millimetres = true, colors: ModelMesh["colors"] = []): ArrayBuffer {
  const vertexCount = positions.length / 3;
  const triangleCount = indices.length / 3;
  const colorsAt = HEADER_BYTES + vertexCount * 12 + triangleCount * 12;
  const buffer = new ArrayBuffer(colorsAt + (colors.length ? 4 + colors.length * 8 : 0));
  const header = new DataView(buffer);
  "TAMM".split("").forEach((char, at) => header.setUint8(at, char.charCodeAt(0)));
  header.setUint32(4, FORMAT_VERSION, true);
  header.setUint32(8, vertexCount, true);
  header.setUint32(12, triangleCount, true);
  header.setUint32(16, (millimetres ? FLAG_MILLIMETRES : 0) | (colors.length ? FLAG_COLORS : 0), true);
  if (colors.length) new Uint32Array(buffer, colorsAt).set([colors.length, ...colors.flatMap((item) => [item.triangles, item.color ?? NO_COLOR])]);
  new Float32Array(buffer, HEADER_BYTES, vertexCount * 3).set(positions);
  new Uint32Array(buffer, HEADER_BYTES + vertexCount * 12, triangleCount * 3).set(indices);
  return buffer;
}
