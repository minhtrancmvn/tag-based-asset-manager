import { useEffect, useRef, useState, type ReactNode } from "react";
import { printLines, type PrintFacts } from "../printFacts";

/** What the slicer noted in a print file. `text` shows the beginning of the file itself, for those that are text. */
export function PrintViewer({ facts, label, text, onShown, large = false }: { facts: PrintFacts; label: string; text?: () => ReactNode; onShown?: () => void; large?: boolean }) {
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  useEffect(() => { onShownRef.current?.(); }, []);
  const [textOpen, setTextOpen] = useState(false);
  const lines = printLines(facts);
  const nothing = lines.length === 0 && !facts.picture;
  if (nothing) return text ? <>{text()}</> : <p>This file says nothing about the print.</p>;
  return (
    <div className={`print-viewer${large ? " print-viewer-large" : ""}`}>
      {facts.picture && <img src={facts.picture} alt={`Picture of the print in ${label}`} />}
      {lines.length > 0 && <dl className="detail-list">{lines.map(({ label: name, value }) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
      {text && <button type="button" className="quiet-button print-text-button" aria-expanded={textOpen} onClick={() => setTextOpen(!textOpen)}>{textOpen ? "Hide G-code" : "Show G-code"}</button>}
      {text && textOpen && text()}
    </div>
  );
}
