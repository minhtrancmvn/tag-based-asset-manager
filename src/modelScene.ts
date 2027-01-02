import {
  BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, GridHelper, Group, HemisphereLight, Mesh,
  MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { ModelMesh } from "./modelMesh";

/** A live 3D view on one canvas. Draws only when the view changes, never in a loop. */
export interface ModelScene {
  resetView: () => void;
  resize: (width: number, height: number) => void;
  dispose: () => void;
}

export interface ModelSceneColors {
  model: string;
  grid: string;
}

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

  const { model, release } = modelObject(mesh, colors.model);
  const [width, depth, height] = [0, 1, 2].map((axis) => mesh.max[axis] - mesh.min[axis]);
  model.position.set(-(mesh.min[0] + width / 2), -(mesh.min[1] + depth / 2), -mesh.min[2]);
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

  const target = new Vector3(0, height / 2, 0);
  const radius = Math.hypot(width, depth, height) / 2 || span;
  // The bounding sphere is larger than most models' outline, so the view starts a little inside it.
  const distance = radius / Math.sin((camera.fov * Math.PI) / 360) * 0.9;
  const home = new Vector3(0.75, 0.55, 1).normalize().multiplyScalar(distance).add(target);

  const controls = new OrbitControls(camera, canvas);
  controls.screenSpacePanning = true;
  controls.minDistance = span / 50;
  controls.maxDistance = distance * 20;
  controls.listenToKeyEvents(canvas);

  const render = () => renderer.render(scene, camera);
  const resetView = () => {
    camera.position.copy(home);
    controls.target.copy(target);
    controls.update();
    render();
  };
  controls.addEventListener("change", render);
  const lost = (event: Event) => {
    event.preventDefault();
    onContextLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  resetView();

  return {
    resetView,
    resize: (nextWidth, nextHeight) => {
      if (nextWidth <= 0 || nextHeight <= 0) return;
      renderer.setSize(nextWidth, nextHeight, false);
      camera.aspect = nextWidth / nextHeight;
      camera.updateProjectionMatrix();
      render();
    },
    dispose: () => {
      canvas.removeEventListener("webglcontextlost", lost);
      controls.removeEventListener("change", render);
      controls.stopListenToKeyEvents();
      controls.dispose();
      release();
      grid.geometry.dispose();
      (Array.isArray(grid.material) ? grid.material : [grid.material]).forEach((item) => item.dispose());
      renderer.dispose();
      // WebViews allow only a few live WebGL contexts; give this one back now rather than at garbage collection.
      renderer.forceContextLoss();
    },
  };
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
 * grid, and returns it as a PNG data URL. Throws when WebGL is unavailable.
 */
export function renderModelThumbnail(mesh: ModelMesh, width: number, height: number, color: string): string {
  const renderer = sharedThumbnailRenderer(width, height);
  const { model, release } = modelObject(mesh, color);
  try {
    const [sizeX, sizeY, sizeZ] = [0, 1, 2].map((axis) => mesh.max[axis] - mesh.min[axis]);
    model.position.set(-(mesh.min[0] + sizeX / 2), -(mesh.min[1] + sizeY / 2), -mesh.min[2]);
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
    const target = new Vector3(0, sizeZ / 2, 0);
    const radius = Math.hypot(sizeX, sizeY, sizeZ) / 2 || span;
    // A little outside the viewer's start so the model stays whole when a folder collage crops the frame.
    const distance = radius / Math.sin((camera.fov * Math.PI) / 360) * 1.05;
    camera.position.set(0.75, 0.55, 1).normalize().multiplyScalar(distance).add(target);
    camera.lookAt(target);
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL("image/png");
  } finally {
    release();
  }
}
