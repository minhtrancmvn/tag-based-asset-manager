import { describe, expect, it } from "vitest";
import { measurement, turnedBox, turnPoint } from "./modelView";

describe("modelView", () => {
  it("turns a model lying on its back upright, and comes back after four turns", () => {
    // What points to the back (y) points up after one turn.
    expect(turnPoint([1, 2, 3], 1)).toEqual([1, -3, 2]);
    expect(turnPoint([1, 2, 3], 2)).toEqual([1, -2, -3]);
    expect(turnPoint([1, 2, 3], 4)).toEqual([1, 2, 3]);
    expect(turnedBox({ min: [0, 0, 0], max: [10, 20, 30] }, 1)).toEqual({ min: [0, -30, 0], max: [10, 0, 20] });
  });

  it("names the distance and its parts along each axis", () => {
    expect(measurement([0, 0, 0], [3, -4, 0])).toBe("5 mm · X 3 · Y 4 · Z 0");
    expect(measurement([1, 1, 1], [1, 1, 1235.678])).toBe("1,234.7 mm · X 0 · Y 0 · Z 1,234.7");
    expect(measurement([0, 0, 0], [0.126, 0, 0])).toBe("0.13 mm · X 0.13 · Y 0 · Z 0");
  });
});
