import { useState } from "react";
import { lackingTagsOf } from "../relatedFiles";
import { parentFolder } from "../folderBrowse";
import { plural } from "../plural";
import type { Asset } from "../types";
import { AssetIcon } from "./AssetIcon";

const SHOWN = 8;

/** The files that belong to the selected one by their names, each a way to go to it. */
export function RelatedFilesList({ asset, related, disabled, tagging, onShow, onTag }: { asset: Asset; related: readonly Asset[]; disabled: boolean; tagging: boolean; onShow: (asset: Asset) => void; onTag: (targets: Asset[]) => void }) {
  const [all, setAll] = useState(false);
  if (related.length === 0) return null;
  const folder = parentFolder(asset.relativePath);
  const lacking = lackingTagsOf(asset, related);
  return (
    <section className="folder-contents related-files" aria-label="Files that belong together">
      <div className="detail-heading"><span>Belongs together</span><small>{plural(related.length, "other file")}</small></div>
      <ul>
        {(all ? related : related.slice(0, SHOWN)).map((other) => {
          const where = parentFolder(other.relativePath);
          return <li key={other.id}><button type="button" disabled={disabled} title={`Show ${other.relativePath} in its folder`} onClick={() => onShow(other)}><AssetIcon asset={other} size={15} /><span>{other.name}</span>{where !== folder && <em>{where === "" ? "Library" : where.slice(where.lastIndexOf("/") + 1)}</em>}</button></li>;
        })}
      </ul>
      {(lacking.length > 0 || !all && related.length > SHOWN) && <div className="related-actions">
        {!all && related.length > SHOWN && <button type="button" className="quiet-button" onClick={() => setAll(true)}>{`Show ${related.length - SHOWN} more`}</button>}
        {lacking.length > 0 && <button type="button" className="quiet-button" disabled={!tagging} title={`Adds ${asset.tags.join(", ")}. Tags they have stay.`} onClick={() => onTag(lacking)}>{`Add its tags to ${lacking.length === 1 ? lacking[0]!.name : `${lacking.length} files`}`}</button>}
      </div>}
    </section>
  );
}
