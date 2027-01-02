import { useEffect, useRef, useState } from "react";
import { creditNote, modelLines, plateLine, type ModelFacts } from "../modelFacts";
import type { Asset } from "../types";

const LONG_TEXT = 180;

/** What a model file says about itself. `picture` shows the one stored in it, for models that aren't drawn. */
export function ModelFactsView({ facts, asset, picture = false, large = false, disabled = false, onKeep, onShown }: {
  facts: ModelFacts;
  asset: Asset;
  picture?: boolean;
  large?: boolean;
  disabled?: boolean;
  /** Adds a text to the notes; left out when they can't be changed now. */
  onKeep?: (text: string) => void;
  onShown?: () => void;
}) {
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  useEffect(() => { onShownRef.current?.(); }, []);
  const [whole, setWhole] = useState(false);
  const lines = modelLines(facts);
  const note = creditNote(facts);
  const { description, plates } = facts;
  const long = description !== null && (description.length > LONG_TEXT || description.split("\n").length > 3);
  if (lines.length === 0 && !description && plates.length === 0 && !(picture && facts.picture)) return picture ? <p>This file holds no picture and says nothing about itself.</p> : null;
  return (
    <div className={`print-viewer model-facts${large ? " print-viewer-large" : ""}`}>
      {picture && facts.picture && <img src={facts.picture} alt={`Picture stored in ${asset.name}`} />}
      {lines.length > 0 && <dl className="detail-list">{lines.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
      {plates.length > 0 && <section className="model-plates" aria-label="Plates">
        <h4>{plates.length} plates</h4>
        <ul>{plates.map((plate) => <li key={plate.number}>
          {plate.picture ? <img src={plate.picture} alt="" loading="lazy" /> : <span className="model-plate-empty" aria-hidden="true" />}
          <span className="model-plate-name" title={plate.name ?? undefined}>{plate.name ? `${plate.number} · ${plate.name}` : `Plate ${plate.number}`}</span>
          <small>{plateLine(plate)}</small>
        </li>)}</ul>
      </section>}
      {description && <p className={long && !whole ? "model-description model-description-short" : "model-description"}>{description}</p>}
      {(long || note && onKeep) && <div className="model-facts-actions">
        {long && <button type="button" className="quiet-button" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? "Show less" : "Show more"}</button>}
        {note && onKeep && !(asset.notes ?? "").includes(note) && <button type="button" className="quiet-button" disabled={disabled} title="Search looks in notes, so the designer and license can then be found" onClick={() => onKeep(note)}>Add designer to notes</button>}
      </div>}
    </div>
  );
}
