import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { printLines, printTime, type PrintFacts } from "./printFacts";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/print-facts.json", import.meta.url), "utf8")) as Record<"full" | "empty", PrintFacts>;

describe("print facts", () => {
  it("lists what the native fixture says, and nothing for an empty one", () => {
    expect(printLines(fixture.full).map(({ label, value }) => `${label}: ${value}`)).toEqual([
      "Print time: 1 h 10 min", "Filament: PLA, PETG · 9.5 g · 3.3 m", "Layers: 0.2 mm · 85 layers", "Nozzle: 0.4 mm", "Printer: MK4", "Sliced with: PrusaSlicer 2.8.0",
    ]);
    expect(printLines(fixture.empty)).toEqual([]);
    expect(printLines({ ...fixture.empty, grams: 1234.4 })).toEqual([{ label: "Filament", value: "1,234 g" }]);
  });

  it.each([[45, "45 s"], [60, "1 min"], [3_540, "59 min"], [3_599, "1 h"], [7_500, "2 h 5 min"], [86_400, "1 d"], [93_784, "1 d 2 h"]])("writes %s seconds as %s", (seconds, text) => {
    expect(printTime(seconds)).toBe(text);
  });
});
