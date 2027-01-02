import { useEffect, useMemo, useRef, useState } from "react";
import { Image as ImageIcon, Rotate3d, RotateCcw, Ruler } from "lucide-react";
import { formatModelSize, type ModelMesh } from "../modelMesh";
import { measurement, turnedBox, VIEW_SIDES, type Point } from "../modelView";
import { modelVolume, volumeText } from "../modelVolume";
import { cardView, type CardView } from "../cardViews";
import type { ModelScene } from "../modelScene";
import type { ViewLink } from "../viewLink";

interface ModelViewerProps {
  mesh: ModelMesh;
  /** File name, for the canvas's accessible name. */
  label: string;
  large?: boolean;
  /** Turns together with the other views of this link, at the same scale. */
  link?: ViewLink;
  /** Shows the model on its card from this view; null is the usual one. Answers why it could not, or null. */
  onUseOnCard?: (view: CardView | null) => Promise<string | null>;
  /** Called once the model is first drawn. */
  onShown?: () => void;
}

type ViewerState = "loading" | "ready" | "failed" | "lost";

function themeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** Interactive view of one mesh. three.js loads with the first viewer, so the app's start-up bundle stays small. */
export function ModelViewer({ mesh, label, large = false, link, onUseOnCard, onShown }: ModelViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ModelScene | null>(null);
  const [state, setState] = useState<ViewerState>("loading");
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  const [turns, setTurns] = useState(0);
  /** The points set so far, or null while nothing is measured. */
  const [points, setPoints] = useState<Point[] | null>(null);

  useEffect(() => {
    let disposed = false;
    let observer: ResizeObserver | null = null;
    let leave: (() => void) | undefined;
    setState("loading");
    setTurns(0);
    setPoints(null);
    void import("../modelScene").then(({ createModelScene }) => {
      const canvas = canvasRef.current;
      const frame = frameRef.current;
      if (disposed || !canvas || !frame) return;
      let scene: ModelScene;
      try {
        scene = createModelScene(canvas, mesh, { model: "#9aa1a8", grid: themeColor("--line", "#cccccc"), mark: themeColor("--accent", "#2f6fed") }, () => setState("lost"));
      } catch {
        setState("failed");
        return;
      }
      sceneRef.current = scene;
      const fit = () => scene.resize(frame.clientWidth, frame.clientHeight);
      fit();
      if (link) {
        scene.onView = (view) => link.moved(scene, view);
        leave = link.join(scene);
      }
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
      leave?.();
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [mesh, link]);

  const [cardNote, setCardNote] = useState<string | null>(null);
  useEffect(() => {
    if (cardNote === null) return undefined;
    const timer = setTimeout(() => setCardNote(null), 4000);
    return () => clearTimeout(timer);
  }, [cardNote]);
  const ready = state === "ready";
  const useOnCard = async () => {
    const direction = sceneRef.current?.direction();
    if (!direction || !onUseOnCard) return;
    const view = cardView(direction, turns);
    setCardNote(await onUseOnCard(view) ?? (view ? "The card shows it from here now." : "The card shows the usual view again."));
  };
  const volume = useMemo(() => modelVolume(mesh), [mesh]);
  const unit = mesh.millimetres ? "" : " (assumed)";
  const measure = () => {
    sceneRef.current?.measure(points ? null : setPoints);
    setPoints(points ? null : []);
  };
  const turn = () => {
    sceneRef.current?.turnTo((turns + 1) % 4);
    setTurns((turns + 1) % 4);
  };

  return (
    <div className={`model-viewer${large ? " model-viewer-large" : ""}`}>
      <div ref={frameRef} className={`model-viewer-frame${points ? " model-measuring" : ""}`}>
        <canvas ref={canvasRef} tabIndex={0} aria-label={`3D view of ${label}. Drag to rotate, scroll to zoom, right-drag to pan.`} />
        {state === "loading" && <p className="model-viewer-status" role="status">Loading 3D view…</p>}
        {state === "failed" && <p className="model-viewer-status" role="alert">3D view isn't available on this computer.</p>}
        {ready && points && <p className="model-viewer-status model-measured" role="status">{points.length === 2 ? `${measurement(points[0], points[1])}${unit}` : points.length === 1 ? "Click the second point." : "Click two points on the model."}</p>}
        {ready && !points && cardNote && <p className="model-viewer-status model-measured" role="status">{cardNote}</p>}
        {state === "lost" && <p className="model-viewer-status" role="alert">3D view stopped. Select the file again to reload it.</p>}
      </div>
      <div className="model-viewer-meta">
        <span className="model-viewer-facts"><span>{formatModelSize(turnedBox(mesh, turns))}{unit}</span><span>{mesh.triangleCount.toLocaleString("en-US")} {mesh.triangleCount === 1 ? "triangle" : "triangles"}</span>{volume !== null && <span title="For a solid body. With walls and infill a print takes less, and supports come on top.">{volumeText(volume)}</span>}</span>
        <span className="model-viewer-tools">
          {large && <>
            <span className="model-viewer-sides" role="group" aria-label="Look from">{VIEW_SIDES.map(({ side, label: name }) => <button key={side} type="button" className="quiet-button model-reset" disabled={!ready} onClick={() => sceneRef.current?.lookFrom(side)}>{name}</button>)}</span>
            <button type="button" className="quiet-button model-reset" disabled={!ready} title="Turn the model a quarter, when it lies on its back" onClick={turn}><Rotate3d size={13} /> Turn</button>
            <button type="button" className="quiet-button model-reset" disabled={!ready} aria-pressed={points !== null} title="Measure between two points" onClick={measure}><Ruler size={13} /> Measure</button>
            {onUseOnCard && <button type="button" className="quiet-button model-reset" disabled={!ready} title="Show the model on its card and in the list from here. After Reset view it shows the usual view again" onClick={() => void useOnCard()}><ImageIcon size={13} /> Use on card</button>}
          </>}
          <button type="button" className="quiet-button model-reset" disabled={!ready} onClick={() => sceneRef.current?.resetView()}><RotateCcw size={13} /> Reset view</button>
        </span>
      </div>
    </div>
  );
}
