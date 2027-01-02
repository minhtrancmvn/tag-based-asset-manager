import type { PrintFacts } from "./printFacts";
import { amount, printLines, printTime } from "./printFacts";

/** What a 3MF, FreeCAD or Blender file says about itself, as `preview_model_facts` returns it. */
export interface ModelFacts {
  /** A PNG or JPEG data address. */
  picture: string | null;
  title: string | null;
  designer: string | null;
  license: string | null;
  description: string | null;
  application: string | null;
  /** How a 3MF project is or was sliced. */
  print: PrintFacts | null;
  /** The plates of a slicer project; empty when there is only one. */
  plates: Plate[];
}

export interface Plate {
  number: number;
  name: string | null;
  objects: number | null;
  /** Only known for a plate that was sliced. */
  seconds: number | null;
  grams: number | null;
  picture: string | null;
}

/** "1 h 20 min · 12.5 g" for a sliced plate, else how much stands on it. */
export function plateLine({ objects, seconds, grams }: Plate): string {
  const sliced = [seconds !== null && printTime(seconds), grams !== null && `${amount(grams)} g`].filter(Boolean).join(" · ");
  return sliced || (objects !== null ? `${objects} ${objects === 1 ? "object" : "objects"}` : "");
}

/** 3MF files have their shapes drawn, and these facts below. Other models that say nothing aren't asked. */
export const modelHasFacts = (extension: string | null): boolean => extension?.toLowerCase() === "3mf";

/** The lines to show, without those the file says nothing about. */
export function modelLines({ title, designer, license, application, print }: ModelFacts): { label: string; value: string }[] {
  return [
    { label: "Title", value: title },
    { label: "Designer", value: designer },
    { label: "License", value: license },
    ...(print ? printLines(print) : []),
    { label: "Made with", value: application },
  ].flatMap(({ label, value }) => value ? [{ label, value }] : []);
}

/** Who made it and what is allowed, for the notes, where search finds it. Null when the file says neither. */
export function creditNote({ title, designer, license }: ModelFacts): string | null {
  if (!designer && !license) return null;
  return [title, designer && `Designer: ${designer}`, license && `License: ${license}`].filter(Boolean).join("\n");
}
