/** Text previews of Office files, as `preview_document` returns them (src-tauri/src/document_preview.rs). */

export interface TextBlock {
  style: "heading" | "paragraph" | "row" | "picture";
  /** 1 to 6 for a heading, 0 otherwise. */
  level: number;
  text: string;
  /** A data URL; only when `style` is "picture". */
  picture?: string;
}

export interface SheetPreview {
  name: string;
  rows: string[][];
  /** Rows and columns in the sheet's used range; `rows` holds only the first ones. */
  totalRows: number;
  totalColumns: number;
}

export interface SlidePreview {
  number: number;
  paragraphs: string[];
  /** Data URLs. */
  pictures: string[];
}

export type DocumentPreview =
  | { kind: "text"; blocks: TextBlock[]; truncated: boolean; picturesLeftOut: number }
  | { kind: "sheets"; sheets: SheetPreview[]; totalSheets: number }
  | { kind: "slides"; slides: SlidePreview[]; totalSlides: number; truncated: boolean; picturesLeftOut: number };
