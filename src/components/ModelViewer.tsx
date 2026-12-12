import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { formatModelSize, type ModelMesh } from "../modelMesh";
import type { ModelScene } from "../modelScene";

interface ModelViewerProps {
  mesh: ModelMesh;
  /** File name, for the canvas's accessible name. */
  label: string;
  large?: boolean;
  /** Called once the model is first drawn. */
  onShown?: () => void;
}

type ViewerState = "loading" | "ready" | "failed" | "lost";

function themeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** Interactive view of one mesh. three.js loads with the first viewer, so the app's start-up bundle stays small. */
export function ModelViewer({ mesh, label, large = false, onShown }: ModelViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ModelScene | null>(null);
  const [state, setState] = useState<ViewerState>("loading");
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;

  useEffect(() => {
    let disposed = false;
    let observer: ResizeObserver | null = null;
    setState("loading");
    void import("../modelScene").then(({ createModelScene }) => {
      const canvas = canvasRef.current;
      const frame = frameRef.current;
      if (disposed || !canvas || !frame) return;
      let scene: ModelScene;
      try {
        scene = createModelScene(canvas, mesh, { model: "#9aa1a8", grid: themeColor("--line", "#cccccc") }, () => setState("lost"));
      } catch {
        setState("failed");
        return;
      }
      sceneRef.current = scene;
      const fit = () => scene.resize(frame.clientWidth, frame.clientHeight);
      fit();
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(fit);
        observer.observe(frame);
      }
      setState("ready");
      onShownRef.current?.();
    }).catch(() => { if (!disposed) setState("failed"); });
    return () => {
      disposed = true;
      observer?.disconnect();
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [mesh]);

  return (
    <div className={`model-viewer${large ? " model-viewer-large" : ""}`}>
      <div ref={frameRef} className="model-viewer-frame">
        <canvas ref={canvasRef} tabIndex={0} aria-label={`3D view of ${label}. Drag to rotate, scroll to zoom, right-drag to pan.`} />
        {state === "loading" && <p className="model-viewer-status" role="status">Loading 3D view…</p>}
        {state === "failed" && <p className="model-viewer-status" role="alert">3D view isn't available on this computer.</p>}
        {state === "lost" && <p className="model-viewer-status" role="alert">3D view stopped. Select the file again to reload it.</p>}
      </div>
      <div className="model-viewer-meta">
        <span className="model-viewer-facts"><span>{formatModelSize(mesh)}{mesh.millimetres ? "" : " (assumed)"}</span><span>{mesh.triangleCount.toLocaleString("en-US")} {mesh.triangleCount === 1 ? "triangle" : "triangles"}</span></span>
        <button type="button" className="quiet-button model-reset" disabled={state !== "ready"} onClick={() => sceneRef.current?.resetView()}><RotateCcw size={13} /> Reset view</button>
      </div>
    </div>
  );
}
