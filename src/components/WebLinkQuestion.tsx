/** Asks before a web address from a file or a note is opened. The address shown is the one that opens. */
export function WebLinkQuestion({ url, className = "pdf-link-question", onAnswer }: { url: string; className?: string; onAnswer: (open: boolean) => void }) {
  return (
    <div className={className} role="group" aria-label="Open web link">
      <p>Open this address in your browser?</p>
      <p className="pdf-link-address">{url}</p>
      <div><button type="button" className="quiet-button" autoFocus onClick={() => onAnswer(false)}>Cancel</button><button type="button" className="quiet-button" onClick={() => onAnswer(true)}>Open in browser</button></div>
    </div>
  );
}
