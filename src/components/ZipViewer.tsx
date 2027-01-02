import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight, PackageOpen, X } from "lucide-react";
import { formatSize } from "../catalog";
import { plural } from "../plural";
import { foundInZip, openedAtFirst, zipItemKind, zipTree, type ZipContents, type ZipNode } from "../zipContents";
import { AssetIcon } from "./AssetIcon";

/** Rows drawn for one folder before "Show more". */
const PAGE = 200;
/** Found files further down than this stay behind "Show more". */
const MOST_FOUND = 2000;

const NO_WORDS: readonly string[] = [];

/** The files and folders in a ZIP, without unpacking it. `words` are what a search found it by: those files are marked and in view. A click on a file that can be shown draws it with `renderItem`. Names are text only and never used as a path. */
export function ZipViewer({ contents, words = NO_WORDS, renderItem, onUnpack, onShown, large = false }: { contents: ZipContents; words?: readonly string[]; renderItem?: (path: string) => ReactNode; onUnpack?: (path: string) => void; onShown?: () => void; large?: boolean }) {
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  useEffect(() => { onShownRef.current?.(); }, []);
  const root = useMemo(() => zipTree(contents.entries), [contents]);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(openedAtFirst(root)));
  const wordsKey = words.join("\n");
  const found = useMemo(() => foundInZip(contents.entries, wordsKey === "" ? [] : wordsKey.split("\n")), [contents, wordsKey]);
  useEffect(() => { if (found.folders.size > 0) setOpened((now) => new Set([...now, ...found.folders])); }, [found]);
  const treeRef = useRef<HTMLDivElement>(null);
  const scrolledTo = useRef<typeof found | null>(null);
  // Once its folders are open, and only then. Only the tree scrolls, never the panel around it.
  useEffect(() => {
    const row = treeRef.current?.querySelector<HTMLElement>(".zip-found");
    if (!row || !treeRef.current || scrolledTo.current === found) return;
    scrolledTo.current = found;
    treeRef.current.scrollTop += row.getBoundingClientRect().top - treeRef.current.getBoundingClientRect().top - 8;
  }, [found, opened]);
  const toggle = (path: string) => setOpened((now) => {
    const next = new Set(now);
    if (!next.delete(path)) next.add(path);
    return next;
  });
  const [item, setItem] = useState<string | null>(null);
  const shownRow = useRef<HTMLElement | null>(null);
  const show = renderItem && !contents.protected ? (path: string, row: HTMLElement) => { shownRow.current = row; setItem(path === item ? null : path); } : undefined;
  const canShow = useMemo(() => contents.entries.some((entry) => !entry.isFolder && zipItemKind(entry.path) !== null), [contents]) && show !== undefined;
  return (
    <div className={`document-viewer${item !== null ? " zip-showing" : ""}${large ? " document-viewer-large" : ""}`}>
      <p className="document-note">{plural(root.files, "file")}, {formatSize(root.sizeBytes)} unpacked{found.paths.size > 0 && ` · ${plural(found.paths.size, "match", "matches")}`}{canShow && ". Click a picture, text file or 3D model to see it."}</p>
      {root.children!.length === 0
        ? <p>This ZIP file is empty.</p>
        : <div ref={treeRef} className="document-scroll zip-tree" tabIndex={0} role="region" aria-label="Contents of the ZIP file"><Level nodes={root.children!} opened={opened} toggle={toggle} item={item} found={found.paths} show={show} onUnpack={contents.protected ? undefined : onUnpack} /></div>}
      {item !== null && renderItem && <section className="zip-item" aria-label={`Preview of ${item}`}>
        <div className="zip-item-heading"><span className="zip-name" title={item}>{item.split("/").pop()}</span><button type="button" className="icon-button zip-unpack" onClick={() => { setItem(null); shownRow.current?.focus(); }} aria-label="Close this file" title="Close this file"><X size={14} aria-hidden="true" /></button></div>
        {renderItem(item)}
      </section>}
      {contents.protected && <p className="document-note">Protected with a password, so the app can’t unpack it.</p>}
    </div>
  );
}

const file = (node: ZipNode, label: ReactNode) => <><span className="zip-arrow" /><AssetIcon asset={{ kind: "file", extension: node.name.includes(".") ? node.name.split(".").pop()! : null }} size={14} />{label}</>;

function Level({ nodes, opened, toggle, item, found, show, onUnpack }: { nodes: readonly ZipNode[]; opened: ReadonlySet<string>; toggle: (path: string) => void; item: string | null; found: ReadonlySet<string>; show?: (path: string, row: HTMLElement) => void; onUnpack?: (path: string) => void }) {
  const lastFound = found.size === 0 ? -1 : nodes.reduce((last, { path }, index) => index < MOST_FOUND && found.has(path) ? index : last, -1);
  const [asked, setShown] = useState(PAGE);
  const shown = Math.max(asked, lastFound + 1);
  const left = nodes.length - shown;
  return (
    <ul>
      {nodes.slice(0, shown).map((node, index) => {
        const open = node.children !== null && opened.has(node.path);
        const label = <><span className="zip-name" title={node.name}>{node.name}</span><span className="zip-size">{node.children ? plural(node.files, "file") : formatSize(node.sizeBytes)}</span></>;
        return (
          // A damaged or unusual ZIP can hold one path twice.
          <li key={`${index}:${node.path}`}>
            <div className={`zip-line${found.has(node.path) ? " zip-found" : ""}`}>{node.children
              ? <button type="button" className="zip-row" aria-expanded={open} onClick={() => toggle(node.path)}><ChevronRight size={13} aria-hidden="true" className="zip-arrow" /><AssetIcon asset={{ kind: "folder", extension: null }} size={14} />{label}</button>
              : show && zipItemKind(node.path)
                ? <button type="button" className="zip-row" aria-pressed={item === node.path} title={`Show ${node.name}`} onClick={(event) => show(node.path, event.currentTarget)}>{file(node, label)}</button>
                : <span className="zip-row">{file(node, label)}</span>}
              {onUnpack && <button type="button" className="icon-button zip-unpack" onClick={() => onUnpack(node.path)} aria-label={`Unpack ${node.name}…`} title="Unpack only this, beside the ZIP file"><PackageOpen size={14} aria-hidden="true" /></button>}
            </div>
            {open && <Level nodes={node.children!} opened={opened} toggle={toggle} item={item} found={found} show={show} onUnpack={onUnpack} />}
          </li>
        );
      })}
      {left > 0 && <li><button type="button" className="zip-row zip-more" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, left).toLocaleString("en-US")} more of {left.toLocaleString("en-US")}</button></li>}
    </ul>
  );
}
