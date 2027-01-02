import type { ModelMesh } from "./modelMesh";

/** From where the model is looked at, as it stands on the printer. */
export type ViewSide = "front" | "side" | "top" | "bottom";

export const VIEW_SIDES: readonly { side: ViewSide; label: string }[] = [
  { side: "front", label: "Front" }, { side: "side", label: "Side" }, { side: "top", label: "Top" }, { side: "bottom", label: "Bottom" },
];

/** x, y and z as on the printer: z is up. */
export type Point = readonly [number, number, number];

/** Where a point of the model is after `turns` quarter turns towards the viewer in front. */
export function turnPoint([x, y, z]: Point, turns: number): Point {
  // Which way is up changes: back goes up, up comes to the front.
  for (let turn = 0; turn < ((turns % 4) + 4) % 4; turn++) [y, z] = [-z || 0, y];
  return [x, y, z];
}

/** The corners of the box around the turned model. */
export function turnedBox(mesh: Pick<ModelMesh, "min" | "max">, turns: number): { min: [number, number, number]; max: [number, number, number] } {
  const [a, b] = [turnPoint(mesh.min, turns), turnPoint(mesh.max, turns)];
  const corner = (pick: (...values: number[]) => number): [number, number, number] => [pick(a[0], b[0]), pick(a[1], b[1]), pick(a[2], b[2])];
  return { min: corner(Math.min), max: corner(Math.max) };
}

const millimetres = (value: number) => {
  const digits = Math.abs(value) >= 100 ? 1 : 2;
  return Number(value.toFixed(digits)).toLocaleString("en-US");
};

/** "12.5 mm · X 3 · Y 12 · Z 1.5": the distance between two points, and how far apart they are along each axis. */
export function measurement(from: Point, to: Point): string {
  const apart = [0, 1, 2].map((axis) => Math.abs(to[axis]! - from[axis]!));
  return `${millimetres(Math.hypot(...apart))} mm · ${["X", "Y", "Z"].map((axis, at) => `${axis} ${millimetres(apart[at]!)}`).join(" · ")}`;
}
