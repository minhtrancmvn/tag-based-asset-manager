import { useEffect, useRef, useState } from "react";
import type { DocumentPreview } from "../documentPreview";

interface DocumentViewerProps {
  preview: DocumentPreview;
  /** Called once the preview is on screen. */
  onShown?: () => void;
  large?: boolean;
}

const HEADING_TAGS = ["h3", "h3", "h4", "h5", "h6", "h6", "h6"] as const;

/** Says how many pictures of the file aren't in the preview, so their absence is never silent. */
function PicturesNote({ count }: { count: number }) {
  return count > 0 ? <p className="document-note">{count === 1 ? "1 picture isn't shown." : `${count.toLocaleString("en-US")} pictures aren't shown.`}</p> : null;
}

/** An Office file's text with its pictures: headings and paragraphs, a table per sheet, or each slide. Never HTML. */
export function DocumentViewer({ preview, onShown, large = false }: DocumentViewerProps) {
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  useEffect(() => { onShownRef.current?.(); }, []);
  const className = `document-viewer${large ? " document-viewer-large" : ""}`;
  switch (preview.kind) {
    case "text":
      return (
        <div className={className}>
          <div className="document-scroll" tabIndex={0} aria-label="Document text">
            {preview.blocks.length === 0 && <p>This document has no text.</p>}
            {preview.blocks.map((block, index) => {
              if (block.style === "heading") {
                const Heading = HEADING_TAGS[Math.min(Math.max(block.level, 1), 6)];
                return <Heading key={index} className="document-heading">{block.text}</Heading>;
              }
              if (block.style === "picture") return block.picture ? <img key={index} className="document-picture" src={block.picture} alt="Picture in the document" /> : null;
              return <p key={index} className={block.style === "row" ? "document-row" : undefined}>{block.text}</p>;
            })}
          </div>
          {preview.truncated && <p className="document-note">Showing the first 100,000 characters.</p>}
          <PicturesNote count={preview.picturesLeftOut} />
        </div>
      );
    case "slides":
      return (
        <div className={className}>
          <div className="document-scroll" tabIndex={0} aria-label="Slides">
            {preview.slides.length === 0 && <p>This presentation has no slides.</p>}
            {preview.slides.map((slide) => (
              <section key={slide.number} className="document-slide" aria-label={`Slide ${slide.number}`}>
                <h4 className="document-slide-number">Slide {slide.number}</h4>
                {slide.paragraphs.length === 0 && slide.pictures.length === 0 ? <p className="document-note">No text on this slide.</p> : slide.paragraphs.map((text, index) => <p key={index}>{text}</p>)}
                {slide.pictures.map((picture, index) => <img key={index} className="document-picture" src={picture} alt={`Picture on slide ${slide.number}`} />)}
              </section>
            ))}
          </div>
          {(preview.truncated || preview.totalSlides > preview.slides.length) && (
            <p className="document-note">Showing the text of {preview.slides.length} of {preview.totalSlides} slides.</p>
          )}
          <PicturesNote count={preview.picturesLeftOut} />
        </div>
      );
    case "sheets":
      return <SheetsView preview={preview} className={className} />;
  }
}

function SheetsView({ preview, className }: { preview: Extract<DocumentPreview, { kind: "sheets" }>; className: string }) {
  const [selected, setSelected] = useState(0);
  const sheet = preview.sheets[Math.min(selected, preview.sheets.length - 1)];
  if (!sheet) return <p>This workbook has no visible sheets.</p>;
  const columns = sheet.rows.reduce((most, row) => Math.max(most, row.length), 0);
  const cutRows = sheet.totalRows > sheet.rows.length;
  const cutColumns = sheet.totalColumns > columns;
  return (
    <div className={className}>
      {preview.sheets.length > 1 && (
        <div className="document-tabs" role="tablist" aria-label="Sheets">
          {preview.sheets.map((item, index) => (
            <button key={item.name} type="button" role="tab" aria-selected={index === selected} className={`document-tab${index === selected ? " document-tab-on" : ""}`} onClick={() => setSelected(index)}>{item.name}</button>
          ))}
        </div>
      )}
      <div className="document-scroll" tabIndex={0} role={preview.sheets.length > 1 ? "tabpanel" : undefined} aria-label={`Sheet ${sheet.name}`}>
        {sheet.rows.length === 0 ? <p>This sheet is empty.</p> : (
          <table className="document-table">
            <tbody>
              {sheet.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>{Array.from({ length: columns }, (_, column) => <td key={column}>{row[column] ?? ""}</td>)}</tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {(cutRows || cutColumns) && (
        <p className="document-note">Showing {cutRows ? `the first ${sheet.rows.length.toLocaleString("en-US")} of ${sheet.totalRows.toLocaleString("en-US")} rows` : `all ${sheet.totalRows.toLocaleString("en-US")} rows`}{cutColumns ? ` and the first ${columns} of ${sheet.totalColumns} columns` : ""}.</p>
      )}
      {preview.totalSheets > preview.sheets.length && <p className="document-note">Showing the first {preview.sheets.length} of {preview.totalSheets} sheets.</p>}
    </div>
  );
}
