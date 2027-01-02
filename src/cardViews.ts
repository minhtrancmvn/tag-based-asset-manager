import { followMoves } from "./folderBrowse";
import { keptByLibrary } from "./keptByLibrary";
import type { Point } from "./modelView";

/** The direction to look from, on the screen's axes with y up, and the quarter turns of the model. Mirrors native `CardViews`. */
export type CardView = readonly [x: number, y: number, z: number, turns: number];

/** Views of models on their cards, by path (docs/design/card-view.md). By library; pinned by fixtures/card-views.json. */
const kept = keptByLibrary<Readonly<Record<string, CardView>>>({ load: "load_card_views", save: "save_card_views", argument: "views", failed: "The view of the card could not be saved" });

/** From where every card looks that has no view of its own. */
export const USUAL_DIRECTION: Point = [0.75, 0.55, 1];

/** A file can be called `constructor`. */
const has = (views: object, path: string) => Object.prototype.hasOwnProperty.call(views, path);

const unit = ([x, y, z]: Point): Point => {
  const length = Math.hypot(x, y, z) || 1;
  const round = (value: number) => Math.round(value / length * 1000) / 1000 || 0;
  return [round(x), round(y), round(z)];
};

/** The view to remember, or null for the usual one. */
export function cardView(direction: Point, turns: number): CardView | null {
  const from = unit(direction);
  const usual = unit(USUAL_DIRECTION);
  return turns === 0 && from.every((value, axis) => Math.abs(value - usual[axis]!) < 0.005) ? null : [...from, turns];
}

/** Null goes back to the usual view. Answers why it could not be saved, or null. */
export function setCardView(libraryId: string, path: string, view: CardView | null): Promise<string | null> {
  return kept.change(libraryId, (now = {}) => {
    if (view === null && !has(now, path)) return now;
    const others = Object.entries(now).filter(([other]) => other !== path);
    const next = view === null ? others : [...others, [path, view] as const];
    return next.length === 0 ? null : Object.fromEntries(next);
  });
}

/** A model keeps its view under a new name or in another folder. */
export function followCardViews(libraryId: string, moves: readonly { from: string; to: string }[]): Promise<string | null> {
  return kept.change(libraryId, (now) => {
    if (!now || Object.keys(now).every((path) => followMoves(path, moves) === path)) return now;
    return Object.fromEntries(Object.entries(now).map(([path, view]) => [followMoves(path, moves), view]));
  });
}

/** Forgets libraries that were removed. */
export const keepCardViewsOf = kept.keepOnly;

/** The view of this file now, or null for the usual one. */
export function cardViewOf(libraryId: string, path: string): CardView | null {
  const views = kept.get(libraryId);
  return views && has(views, path) ? views[path]! : null;
}

/** Calls `listener` when a view changed. */
export const subscribeCardViews = kept.subscribe;
