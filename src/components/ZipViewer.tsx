import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, PackageOpen } from "lucide-react";
import { formatSize } from "../catalog";
import { plural } from "../plural";
import { openedAtFirst, zipTree, type ZipContents, type ZipNode } from "../zipContents";
import { AssetIcon } from "./AssetIcon";

/** Rows drawn for one folder before "Show more". */
const PAGE = 200;

/** The files and folders in a ZIP, without unpacking it. Names are text only and never used as a path. */
export function ZipViewer({ contents, onUnpack, onShown, large = false }: { contents: ZipContents; onUnpack?: (path: string) => void; onShown?: () => void; large?: boolean }) {
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  useEffect(() => { onShownRef.current?.(); }, []);
  const root = useMemo(() => zipTree(contents.entries), [contents]);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(openedAtFirst(root)));
  const toggle = (path: string) => setOpened((now) => {
    const next = new Set(now);
    if (!next.delete(path)) next.add(path);
    return next;
  });
  return (
    <div className={`document-viewer${large ? " document-viewer-large" : ""}`}>
      <p className="document-note">{plural(root.files, "file")}, {formatSize(root.sizeBytes)} unpacked</p>
      {root.children!.length === 0
        ? <p>This ZIP file is empty.</p>
        : <div className="document-scroll zip-tree" tabIndex={0} role="region" aria-label="Contents of the ZIP file"><Level nodes={root.children!} opened={opened} toggle={toggle} onUnpack={contents.protected ? undefined : onUnpack} /></div>}
      {contents.protected && <p className="document-note">Protected with a password, so the app can’t unpack it.</p>}
    </div>
  );
}

function Level({ nodes, opened, toggle, onUnpack }: { nodes: readonly ZipNode[]; opened: ReadonlySet<string>; toggle: (path: string) => void; onUnpack?: (path: string) => void }) {
  const [shown, setShown] = useState(PAGE);
  const left = nodes.length - shown;
  return (
    <ul>
      {nodes.slice(0, shown).map((node, index) => {
        const open = node.children !== null && opened.has(node.path);
        const label = <><span className="zip-name" title={node.name}>{node.name}</span><span className="zip-size">{node.children ? plural(node.files, "file") : formatSize(node.sizeBytes)}</span></>;
        return (
          // A damaged or unusual ZIP can hold one path twice.
          <li key={`${index}:${node.path}`}>
            <div className="zip-line">{node.children
              ? <button type="button" className="zip-row" aria-expanded={open} onClick={() => toggle(node.path)}><ChevronRight size={13} aria-hidden="true" className="zip-arrow" /><AssetIcon asset={{ kind: "folder", extension: null }} size={14} />{label}</button>
              : <span className="zip-row"><span className="zip-arrow" /><AssetIcon asset={{ kind: "file", extension: node.name.includes(".") ? node.name.split(".").pop()! : null }} size={14} />{label}</span>}
              {onUnpack && <button type="button" className="icon-button zip-unpack" onClick={() => onUnpack(node.path)} aria-label={`Unpack ${node.name}…`} title="Unpack only this, beside the ZIP file"><PackageOpen size={14} aria-hidden="true" /></button>}
            </div>
            {open && <Level nodes={node.children!} opened={opened} toggle={toggle} onUnpack={onUnpack} />}
          </li>
        );
      })}
      {left > 0 && <li><button type="button" className="zip-row zip-more" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, left).toLocaleString("en-US")} more of {left.toLocaleString("en-US")}</button></li>}
    </ul>
  );
}
