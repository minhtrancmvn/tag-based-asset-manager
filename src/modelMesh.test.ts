import { describe, expect, it } from "vitest";
import { decodeModelMesh, encodeModelMesh, formatModelSize } from "./modelMesh";

const triangle = () => encodeModelMesh([0, 0, 0, 10, 0, 0, 0, 20, 5], [0, 1, 2]);

describe("model mesh decoding", () => {
  it("reads the native layout and measures the bounding box", () => {
    const mesh = decodeModelMesh(triangle());
    expect(mesh.vertexCount).toBe(3);
    expect(mesh.triangleCount).toBe(1);
    expect([...mesh.indices]).toEqual([0, 1, 2]);
    expect(mesh.millimetres).toBe(true);
    expect(mesh.min).toEqual([0, 0, 0]);
    expect(mesh.max).toEqual([10, 20, 5]);
    expect(decodeModelMesh(encodeModelMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2], false)).millimetres).toBe(false);
  });

  it("rejects a wrong magic, version or length", () => {
    const wrongMagic = triangle();
    new DataView(wrongMagic).setUint8(0, 0x58);
    expect(() => decodeModelMesh(wrongMagic)).toThrow(/unknown format/);
    const wrongVersion = triangle();
    new DataView(wrongVersion).setUint32(4, 2, true);
    expect(() => decodeModelMesh(wrongVersion)).toThrow(/unknown format/);
    expect(() => decodeModelMesh(triangle().slice(0, 40))).toThrow(/wrong length/);
    expect(() => decodeModelMesh(new ArrayBuffer(8))).toThrow(/truncated/);
  });

  it("rejects an out-of-range index, a non-finite coordinate and an empty mesh", () => {
    expect(() => decodeModelMesh(encodeModelMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 3]))).toThrow(/invalid triangle/);
    expect(() => decodeModelMesh(encodeModelMesh([0, 0, Number.NaN, 1, 0, 0, 0, 1, 0], [0, 1, 2]))).toThrow(/invalid coordinate/);
    expect(() => decodeModelMesh(encodeModelMesh([0, 0, 0], []))).toThrow(/no triangles/);
  });

  it("formats the size as width × depth × height in millimetres", () => {
    expect(formatModelSize({ min: [0, 0, 0], max: [120.46, 8.04, 0.5] })).toBe("120 × 8.04 × 0.5 mm");
    expect(formatModelSize({ min: [-5, -5, 0], max: [5, 5, 12.25] })).toBe("10 × 10 × 12.3 mm");
  });

  it("reads the colors of a multi-color model and refuses ones that don't fit", () => {
    const two = (colors: { triangles: number; color: number | null }[]) => encodeModelMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2, 0, 2, 1], true, colors);
    const colors = [{ triangles: 1, color: 0xff8000 }, { triangles: 1, color: null }];
    expect(decodeModelMesh(two(colors)).colors).toEqual(colors);
    expect(decodeModelMesh(triangle()).colors).toEqual([]);
    expect(() => decodeModelMesh(two([{ triangles: 1, color: 1 }]))).toThrow(/don't fit/);
    expect(() => decodeModelMesh(two([{ triangles: 2, color: 0x1000000 }]))).toThrow(/invalid color/);
    expect(() => decodeModelMesh(two(colors).slice(0, -4))).toThrow(/wrong length/);
  });
});
