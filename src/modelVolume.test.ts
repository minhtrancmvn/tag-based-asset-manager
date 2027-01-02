import { describe, expect, it } from "vitest";
import { decodeModelMesh, encodeModelMesh } from "./modelMesh";
import { modelVolume, volumeText } from "./modelVolume";

const QUADS = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];

/** A box as an STL has it: every triangle with corners of its own. */
function box(at: [number, number, number], size: [number, number, number], quads = QUADS): number[] {
  const corner = (n: number) => [n === 1 || n === 2 || n === 5 || n === 6 ? 1 : 0, n === 2 || n === 3 || n === 6 || n === 7 ? 1 : 0, n > 3 ? 1 : 0].map((on, axis) => at[axis]! + on * size[axis]!);
  return quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flatMap((n) => corner(n!)));
}
const volume = (positions: number[], turned = false) => {
  const indices = Array.from({ length: positions.length / 3 }, (_, index) => turned ? index - index % 3 + 2 - index % 3 : index);
  return modelVolume(decodeModelMesh(encodeModelMesh(positions, indices)));
};

describe("volume of a model", () => {
  it("is that of a closed surface, wherever it stands and whichever way its faces look", () => {
    expect(volume(box([0, 0, 0], [20, 10, 5]))).toBeCloseTo(1000, 3);
    expect(volume(box([-500, 200, -0], [20, 10, 5]))).toBeCloseTo(1000, 2);
    expect(volume(box([0, 0, 0], [20, 10, 5]), true)).toBeCloseTo(1000, 3);
    expect(volume([...box([0, 0, 0], [20, 10, 5]), ...box([50, 0, 0], [10, 10, 10])])).toBeCloseTo(2000, 3);
  });

  it("is unknown for a surface with a hole, also where the holes are opposite each other", () => {
    expect(volume(box([0, 0, 0], [20, 10, 5], QUADS.slice(1)))).toBeNull();
    expect(volume(box([0, 0, 0], [20, 10, 5], QUADS.slice(2)))).toBeNull();
    expect(volume([0, 0, 0, 1, 0, 0, 0, 1, 0])).toBeNull();
  });

  it("is given in cubic centimetres and grams", () => {
    expect(volumeText(12_440)).toBe("12.4 cm³ · 15.4 g in solid PLA");
    expect(volumeText(1_234_000)).toBe("1,230 cm³ · 1,530 g in solid PLA");
    expect(volumeText(40)).toBe("0.04 cm³ · 0.0496 g in solid PLA");
  });
});
