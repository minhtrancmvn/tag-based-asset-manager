/** What a slicer noted in a print file, as `preview_print` returns it. What it doesn't say is null. */
export interface PrintFacts {
  /** A PNG or JPEG data address. */
  picture: string | null;
  seconds: number | null;
  grams: number | null;
  metres: number | null;
  materials: string[];
  layerHeight: number | null;
  layers: number | null;
  nozzle: number | null;
  printer: string | null;
  slicer: string | null;
}

/** "45 s", "12 min", "3 h 5 min" or "2 d 4 h": never more exact than an estimate is. */
export function printTime(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const [large, largeUnit, small, smallUnit] = hours < 24 ? [hours, "h", minutes % 60, "min"] : [Math.floor(hours / 24), "d", hours % 24, "h"];
  return small ? `${large} ${largeUnit} ${small} ${smallUnit}` : `${large} ${largeUnit}`;
}

const rounded = (value: number, digits: number) => value.toLocaleString("en-US", { maximumFractionDigits: digits });
export const amount = (value: number) => rounded(value, value < 100 ? 1 : 0);

/** The lines to show, without those the file says nothing about. */
export function printLines(facts: PrintFacts): { label: string; value: string }[] {
  const filament = [facts.materials.join(", "), facts.grams !== null && `${amount(facts.grams)} g`, facts.metres !== null && `${amount(facts.metres)} m`].filter(Boolean).join(" · ");
  const layers = [facts.layerHeight !== null && `${rounded(facts.layerHeight, 3)} mm`, facts.layers !== null && `${rounded(facts.layers, 0)} layers`].filter(Boolean).join(" · ");
  return [
    { label: "Print time", value: facts.seconds !== null && printTime(facts.seconds) },
    { label: "Filament", value: filament },
    { label: "Layers", value: layers },
    { label: "Nozzle", value: facts.nozzle !== null && `${rounded(facts.nozzle, 2)} mm` },
    { label: "Printer", value: facts.printer },
    { label: "Sliced with", value: facts.slicer },
  ].flatMap(({ label, value }) => value ? [{ label, value }] : []);
}
