import { useState, type ReactNode } from "react";
import { noteParts } from "../noteLinks";
import { openWebLink } from "../webLink";
import { WebLinkQuestion } from "./WebLinkQuestion";

/** Shows links and asks before one opens. `children` gets what a link calls when it is clicked. */
export function WebLinks({ children }: { children: (ask: (url: string, from: HTMLElement) => void) => ReactNode }) {
  const [asking, setAsking] = useState<{ url: string; from: HTMLElement } | null>(null);
  const [failed, setFailed] = useState(false);
  function answer(open: boolean) {
    const request = asking;
    setAsking(null);
    if (!request) return;
    if (request.from.isConnected) request.from.focus();
    if (open) void openWebLink(request.url).catch(() => setFailed(true));
  }
  return (
    <>
      {children((url, from) => { setFailed(false); setAsking({ url, from }); })}
      {asking && <div onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); answer(false); } }}><WebLinkQuestion url={asking.url} className="pdf-link-question note-link-question" onAnswer={answer} /></div>}
      {failed && <p className="note-link-failed" role="alert">The link could not be opened.</p>}
    </>
  );
}

/** The notes in the details panel, with web addresses as links. Not buttons, whose text can't be marked and copied with the rest, and not real links, which the web view itself could follow. */
export function NotesText({ notes }: { notes: string }) {
  return (
    <WebLinks>
      {(ask) => <p className="notes-text">{noteParts(notes).map(({ text, url }, index) => url
        ? <span key={index} role="link" tabIndex={0} className="note-link" title={url} onClick={(event) => ask(url, event.currentTarget)} onKeyDown={(event) => { if (event.key === "Enter") ask(url, event.currentTarget); }}>{text}</span>
        : text)}</p>}
    </WebLinks>
  );
}
