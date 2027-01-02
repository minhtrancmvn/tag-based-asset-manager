import { useEffect, useState } from "react";
import { downloadedFrom } from "../fileSource";
import type { Asset, FileSource } from "../types";
import { WebLinks } from "./NotesText";

/** The line of the file details that says where a file was downloaded from. Nothing when that isn't known. */
export function SourceDetail({ asset, disabled, load, onKeep }: {
  asset: Asset;
  disabled: boolean;
  load: (asset: Asset) => Promise<FileSource | null>;
  /** Adds the address to the notes; left out when they can't be changed now. */
  onKeep?: (url: string) => void;
}) {
  const [found, setFound] = useState<{ key: string; source: FileSource | null } | null>(null);
  const key = `${asset.id}\n${asset.modifiedAt}\n${asset.sizeBytes}`;
  const known = found?.key === key;
  useEffect(() => {
    if (disabled || known || asset.kind !== "file" || asset.status === "missing") return;
    let stale = false;
    // Not worth a message: the line is only there when something was found.
    load(asset).then((source) => { if (!stale) setFound({ key, source }); }, () => {});
    return () => { stale = true; };
  }, [asset, disabled, key, known, load]);
  const from = known ? downloadedFrom(found.source) : null;
  if (!from) return null;
  return (
    <div><dt>Downloaded from</dt><dd className="source-detail">
      <WebLinks>{(ask) => <span role="link" tabIndex={0} className="note-link" title={from.url} onClick={(event) => ask(from.url, event.currentTarget)} onKeyDown={(event) => { if (event.key === "Enter") ask(from.url, event.currentTarget); }}>{from.site}</span>}</WebLinks>
      {onKeep && !(asset.notes ?? "").includes(from.url) && <button type="button" className="notes-edit-button" disabled={disabled} title="The address is stored only with the file on this computer and can get lost when the file is copied. In the notes it stays." onClick={() => onKeep(from.url)}>Add to notes</button>}
    </dd></div>
  );
}
