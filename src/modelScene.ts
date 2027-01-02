import {
  BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, GridHelper, Group, HemisphereLight, Line,
  LineBasicMaterial, Mesh, MeshStandardMaterial, PerspectiveCamera, Points, PointsMaterial, Raycaster, Scene, Vector2,
  Vector3, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { USUAL_DIRECTION, type CardView } from "./cardViews";
import type { ModelMesh } from "./modelMesh";
import { turnedBox, type Point, type ViewSide } from "./modelView";
import type { LinkedView, View } from "./viewLink";

/** A live 3D view on one canvas. Draws only when the view changes, never in a loop. */
export interface ModelScene extends LinkedView {
  resetView: () => void;
  /** Looks at the whole model from one side. */
  lookFrom: (side: ViewSide) => void;
  /** Stands the model up after this many quarter turns from how it is in the file. */
  turnTo: (turns: number) => void;
  /** From where the view looks at its middle now. */
  direction: () => Point;
  /** Called whenever the user moved the view, not after `show`. */
  onView: (view: View) => void;
  /** Clicks on the model set points to measure between, and `onPoints` gets them, until it is called with null. */
  measure: (onPoints: ((points: Point[]) => void) | null) => void;
  resize: (width: number, height: number) => void;
  dispose: () => void;
}

export interface ModelSceneColors {
  model: string;
  grid: string;
  mark: string;
}

/** A press that moves further than this turns the view and sets no point. */
const CLICK_MOVE = 4;

/** The model in its own colors, or in `plain` where it has none, and how to give its memory back. */
function modelObject(mesh: ModelMesh, plain: string): { model: Mesh; release: () => void } {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  // Flat shading takes face normals in the shader, so no normal array is built; both sides draw because some
  // exported meshes face inward.
  const material = (color: Color) => new MeshStandardMaterial({ color, flatShading: true, roughness: 0.7, metalness: 0.05, side: DoubleSide });
  const materials = mesh.colors.length
    ? mesh.colors.map(({ color }) => material(color === null ? new Color(plain) : visibleColor(color)))
    : [material(new Color(plain))];
  let start = 0;
  mesh.colors.forEach(({ triangles }, at) => {
    geometry.addGroup(start * 3, triangles * 3, at);
    start += triangles;
  });
  return {
    model: new Mesh(geometry, mesh.colors.length ? materials : materials[0]),
    release: () => {
      geometry.dispose();
      materials.forEach((item) => item.dispose());
    },
  };
}

/** Black reflects nothing, so its edges would not be seen; the darkest colors are drawn a little lighter. */
function visibleColor(color: number): Color {
  const lifted = (shift: number) => 0x2c + Math.round(((color >> shift) & 0xff) * (0xff - 0x2c) / 0xff);
  return new Color((lifted(16) << 16) | (lifted(8) << 8) | lifted(0));
}

/**
 * Draws `mesh` on `canvas` with neutral flat shading, a bed grid and orbit, zoom and pan controls. Print files are
 * Z-up, so the model is turned onto three.js's Y-up axis and set on the grid. The mesh's arrays are only read, never
 * changed, so a cached mesh can be shown again. Throws when WebGL is unavailable.
 */
export function createModelScene(canvas: HTMLCanvasElement, mesh: ModelMesh, colors: ModelSceneColors, onContextLost: () => void): ModelScene {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const { model, release: releaseModel } = modelObject(mesh, colors.model);
  const [width, depth, height] = [0, 1, 2].map((axis) => mesh.max[axis] - mesh.min[axis]);
  const target = new Vector3();
  const stand = (turns: number) => {
    const { min, max } = turnedBox(mesh, turns);
    model.rotation.x = turns * Math.PI / 2;
    model.position.set(-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -min[2]);
    target.set(0, (max[2] - min[2]) / 2, 0);
  };
  stand(0);
  const upright = new Group();
  upright.rotation.x = -Math.PI / 2;
  upright.add(model);

  const scene = new Scene();
  scene.add(upright);
  const span = Math.max(width, depth, height, 1e-3);
  const gridSize = niceGridSize(Math.max(width, depth) * 1.6);
  const grid = new GridHelper(gridSize, 10, new Color(colors.grid), new Color(colors.grid));
  scene.add(grid);
  scene.add(new HemisphereLight(0xffffff, 0x8a8f86, 1.6));

  const camera = new PerspectiveCamera(35, 1, span / 1000, span * 100);
  const headlight = new DirectionalLight(0xffffff, 1.8);
  headlight.position.set(0.4, 0.6, 1);
  camera.add(headlight);
  scene.add(camera);

  const radius = Math.hypot(width, depth, height) / 2 || span;
  // The bounding sphere is larger than most models' outline, so the view starts a little inside it.
  const reach = radius / Math.sin((camera.fov * Math.PI) / 360) * 0.9;
  let distance = reach;
  const home = new Vector3(...USUAL_DIRECTION);

  const controls = new OrbitControls(camera, canvas);
  controls.screenSpacePanning = true;
  controls.minDistance = span / 50;
  controls.maxDistance = distance * 20;
  controls.listenToKeyEvents(canvas);

  const render = () => renderer.render(scene, camera);
  // Moved by another view, so nobody else has to hear of it.
  let following = false;
  const offset = (point: Vector3): Point => [point.x - target.x, point.y - target.y, point.z - target.z];
  const changed = () => {
    render();
    if (!following) result.onView({ from: offset(camera.position), at: offset(controls.target) });
  };
  const look = (from: Vector3) => {
    camera.position.copy(from).normalize().multiplyScalar(distance).add(target);
    controls.target.copy(target);
    controls.update();
    render();
  };
  const resetView = () => look(home);

  // What is measured: one or two points with a line between them, drawn over the model.
  const marks = new BufferGeometry();
  const dots = new Points(marks, new PointsMaterial({ color: new Color(colors.mark), size: 9, sizeAttenuation: false, depthTest: false }));
  const line = new Line(marks, new LineBasicMaterial({ color: new Color(colors.mark), depthTest: false }));
  for (const item of [dots, line]) { item.renderOrder = 1; item.frustumCulled = false; item.visible = false; scene.add(item); }
  let onPoints: ((points: Point[]) => void) | null = null;
  let points: Vector3[] = [];
  const showPoints = (next: Vector3[]) => {
    points = next;
    dots.visible = line.visible = next.length > 0;
    marks.setAttribute("position", new BufferAttribute(new Float32Array(next.flatMap((point) => point.toArray())), 3));
    // The screen's axes have y up, the printer's z.
    onPoints?.(next.map(({ x, y, z }) => [x, -z, y]));
    render();
  };
  let pressed: { x: number; y: number } | null = null;
  const press = (event: PointerEvent) => { pressed = event.button === 0 ? { x: event.clientX, y: event.clientY } : null; };
  const release = (event: PointerEvent) => {
    const from = pressed;
    pressed = null;
    if (!onPoints || !from || Math.hypot(event.clientX - from.x, event.clientY - from.y) > CLICK_MOVE) return;
    const box = canvas.getBoundingClientRect();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2), camera);
    const hit = ray.intersectObject(model)[0];
    if (hit) showPoints(points.length === 1 ? [points[0], hit.point] : [hit.point]);
  };
  canvas.addEventListener("pointerdown", press);
  canvas.addEventListener("pointerup", release);
  controls.addEventListener("change", changed);
  const lost = (event: Event) => {
    event.preventDefault();
    onContextLost();
  };
  canvas.addEventListener("webglcontextlost", lost);

  const result: ModelScene = {
    reach,
    setReach: (next) => {
      distance = next;
      controls.maxDistance = distance * 20;
      camera.near = Math.min(span / 1000, distance / 1000);
      camera.far = Math.max(span * 100, distance * 40);
      camera.updateProjectionMatrix();
      following = true;
      resetView();
      following = false;
    },
    show: ({ from, at }) => {
      following = true;
      camera.position.set(...from).add(target);
      controls.target.set(...at).add(target);
      controls.update();
      render();
      following = false;
    },
    onView: () => {},
    direction: () => camera.position.clone().sub(controls.target).toArray(),
    resetView,
    // Straight from above or below the view would have no "up", so it is off by next to nothing.
    lookFrom: (side) => look({ front: new Vector3(0, 0, 1), side: new Vector3(1, 0, 0), top: new Vector3(0, 1, 1e-4), bottom: new Vector3(0, -1, 1e-4) }[side]),
    turnTo: (turns) => {
      stand(turns);
      upright.updateMatrixWorld(true);
      showPoints([]);
      resetView();
    },
    measure: (next) => {
      onPoints = next;
      showPoints([]);
    },
    resize: (nextWidth, nextHeight) => {
      if (nextWidth <= 0 || nextHeight <= 0) return;
      renderer.setSize(nextWidth, nextHeight, false);
      camera.aspect = nextWidth / nextHeight;
      camera.updateProjectionMatrix();
      render();
    },
    dispose: () => {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("pointerdown", press);
      canvas.removeEventListener("pointerup", release);
      marks.dispose();
      dots.material.dispose();
      line.material.dispose();
      controls.removeEventListener("change", changed);
      controls.stopListenToKeyEvents();
      controls.dispose();
      releaseModel();
      grid.geometry.dispose();
      (Array.isArray(grid.material) ? grid.material : [grid.material]).forEach((item) => item.dispose());
      renderer.dispose();
      // WebViews allow only a few live WebGL contexts; give this one back now rather than at garbage collection.
      renderer.forceContextLoss();
    },
  };
  resetView();
  return result;
}

/** Grid edge a little past the model, rounded to 1, 2 or 5 times a power of ten (millimetres). */
function niceGridSize(value: number): number {
  const safe = Math.max(value, 1);
  const power = 10 ** Math.floor(Math.log10(safe));
  const step = [1, 2, 5, 10].find((factor) => factor * power >= safe) ?? 10;
  return step * power;
}

let thumbnailRenderer: WebGLRenderer | null = null;
let thumbnailIdle: ReturnType<typeof setTimeout> | null = null;

/** The one WebGL context thumbnails share, given back a few seconds after the last one so the viewers keep theirs. */
function sharedThumbnailRenderer(width: number, height: number): WebGLRenderer {
  if (thumbnailIdle !== null) clearTimeout(thumbnailIdle);
  thumbnailIdle = setTimeout(() => {
    thumbnailRenderer?.dispose();
    thumbnailRenderer?.forceContextLoss();
    thumbnailRenderer = null;
    thumbnailIdle = null;
  }, 4000);
  if (!thumbnailRenderer) {
    const canvas = document.createElement("canvas");
    thumbnailRenderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    thumbnailRenderer.setPixelRatio(1);
  }
  thumbnailRenderer.setSize(width, height, false);
  return thumbnailRenderer;
}

/**
 * Draws `mesh` once, from the same three-quarter view the 3D viewer opens with, on a transparent ground with no bed
 * grid, and returns it as a PNG data URL; or from `view`, where the user chose one. Throws when WebGL is unavailable.
 */
export function renderModelThumbnail(mesh: ModelMesh, width: number, height: number, color: string, view: CardView | null = null): string {
  const renderer = sharedThumbnailRenderer(width, height);
  const { model, release } = modelObject(mesh, color);
  try {
    const [sizeX, sizeY, sizeZ] = [0, 1, 2].map((axis) => mesh.max[axis] - mesh.min[axis]);
    const [lookX, lookY, lookZ, turns] = view ?? [...USUAL_DIRECTION, 0];
    const { min, max } = turnedBox(mesh, turns);
    model.rotation.x = turns * Math.PI / 2;
    model.position.set(-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -min[2]);
    const upright = new Group();
    upright.rotation.x = -Math.PI / 2;
    upright.add(model);
    const scene = new Scene();
    scene.add(upright);
    scene.add(new HemisphereLight(0xffffff, 0x8a8f86, 1.6));
    const span = Math.max(sizeX, sizeY, sizeZ, 1e-3);
    const camera = new PerspectiveCamera(35, width / height, span / 1000, span * 100);
    const headlight = new DirectionalLight(0xffffff, 1.8);
    headlight.position.set(0.4, 0.6, 1);
    camera.add(headlight);
    scene.add(camera);
    const target = new Vector3(0, (max[2] - min[2]) / 2, 0);
    const radius = Math.hypot(sizeX, sizeY, sizeZ) / 2 || span;
    // A little outside the viewer's start so the model stays whole when a folder collage crops the frame.
    const distance = radius / Math.sin((camera.fov * Math.PI) / 360) * 1.05;
    camera.position.set(lookX, lookY, lookZ).normalize().multiplyScalar(distance).add(target);
    camera.lookAt(target);
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL("image/png");
  } finally {
    release();
  }
}
