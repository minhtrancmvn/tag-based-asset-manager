import type { Point } from "./modelView";

/** From where a 3D view looks and at what, both from the middle of its model. */
export interface View {
  from: Point;
  at: Point;
}

/** What a linked 3D view must be able to do. */
export interface LinkedView {
  /** How far away the whole model is in sight. */
  reach: number;
  /** Starts over from this far away. */
  setReach: (reach: number) => void;
  show: (view: View) => void;
}

/** Keeps several 3D views at the same scale and turned the same way. */
export class ViewLink {
  private readonly views = new Set<LinkedView>();

  /** Returns how to leave. */
  join(view: LinkedView): () => void {
    this.views.add(view);
    this.fit();
    return () => { if (this.views.delete(view)) this.fit(); };
  }

  /** `source` was moved by the user. */
  moved(source: LinkedView, view: View): void {
    for (const other of this.views) if (other !== source) other.show(view);
  }

  private fit(): void {
    // A little further away than one model alone, because the frames are smaller.
    const reach = Math.max(...[...this.views].map((view) => view.reach)) * (this.views.size > 1 ? 1.1 : 1);
    for (const view of this.views) view.setReach(reach);
  }
}
