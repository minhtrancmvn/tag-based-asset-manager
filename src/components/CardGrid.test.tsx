// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef, type ComponentProps } from "react";
import { CardGrid } from "./CardGrid";
import { collageFor } from "./AssetCard";
import type { ThumbnailApi } from "../thumbnailApi";
import { IDLE_THUMBNAIL, thumbnailKind, type ThumbnailState } from "../thumbnails";
import type { Asset } from "../types";
import { filmOf, keepPlace } from "../watchPlace";

afterEach(cleanup);

function asset(name: string, extra: Partial<Asset> = {}): Asset {
  const extension = name.includes(".") ? (name.split(".").pop() as string).toLowerCase() : null;
  return {
    id: `path:${extra.relativePath ?? name}`, name, relativePath: name, kind: "file", extension, modifiedAt: "2026-01-02T00:00:00.000Z",
    sizeBytes: 2048, tags: [], status: "ready", metadataState: "valid", ...extra,
  };
}
const folder = (name: string, extra: Partial<Asset> = {}) => asset(name, { kind: "folder", extension: null, sizeBytes: null, ...extra });

/** A thumbnail source the test controls: `states` maps a card's key to what it shows. */
function fakeThumbnails(states: Record<string, ThumbnailState> = {}) {
  const listeners = new Map<string, Set<() => void>>();
  const requested: string[] = [];
  const released: string[] = [];
  const api: ThumbnailApi = {
    keyFor: (item) => (thumbnailKind(item) ? `key:${item.id}` : null),
    get: (key) => states[key] ?? IDLE_THUMBNAIL,
    subscribe: (key, listener) => {
      const set = listeners.get(key) ?? new Set();
      set.add(listener);
      listeners.set(key, set);
      return () => set.delete(listener);
    },
    live: () => true,
    request: (item) => {
      requested.push(item.id);
      return () => { released.push(item.id); };
    },
  };
  const set = (key: string, state: ThumbnailState) => {
    states[key] = state;
    act(() => { listeners.get(key)?.forEach((listener) => listener()); });
  };
  return { api, requested, released, set };
}

function grid(assets: Asset[], overrides: Partial<ComponentProps<typeof CardGrid>> = {}) {
  const handlers = { onSelect: vi.fn(), onOpen: vi.fn(), onContextMenu: vi.fn(), onChoose: vi.fn(), onExtend: vi.fn(), onEditTags: vi.fn() };
  const thumbs = fakeThumbnails();
  const folderTree = new Map<string, Asset[]>();
  const props: ComponentProps<typeof CardGrid> = {
    assets, libraryId: "one", showFolders: false, searchWords: [], selectedIds: [], folderTree, thumbnails: thumbs.api, scrollRef: createRef<HTMLDivElement>(),
    scrollTop: 0, viewportHeight: 600, ...handlers, ...overrides,
  };
  const view = render(<div ref={props.scrollRef as React.RefObject<HTMLDivElement>}><CardGrid {...props} /></div>);
  return { ...view, ...handlers, thumbs, props };
}

describe("CardGrid cards", () => {
  it("shows each item's name, type and size, its first two tags and how many more", () => {
    grid([asset("Dragon.stl", { sizeBytes: 3 * 1024 * 1024, tags: ["status:printed", "style:flexi", "theme:fantasy", "size:small"] })]);
    const card = screen.getByRole("option");
    expect(within(card).getByText("Dragon.stl")).toBeTruthy();
    expect(within(card).getByText("STL · 3.0 MB")).toBeTruthy();
    expect(within(card).getByText("status:printed")).toBeTruthy();
    expect(within(card).getByText("style:flexi")).toBeTruthy();
    expect(within(card).queryByText("theme:fantasy")).toBeNull();
    expect(within(card).getByText("+2").getAttribute("title")).toBe("theme:fantasy, size:small");
  });

  it("labels folders, untagged items and items that need attention", () => {
    grid([
      folder("Models"),
      asset("plain.txt"),
      asset("gone.png", { status: "missing" }),
      asset("odd.stl", { metadataState: "blocked", tags: ["a"] }),
    ]);
    expect(within(screen.getByRole("option", { name: /Models/ })).getByText("Folder")).toBeTruthy();
    expect(within(screen.getByRole("option", { name: /plain\.txt/ })).getByText("Untagged")).toBeTruthy();
    expect(within(screen.getByRole("option", { name: /gone\.png/ })).getByText("Missing")).toBeTruthy();
    expect(within(screen.getByRole("option", { name: /odd\.stl/ })).getByText("Metadata issue")).toBeTruthy();
  });

  it("has a tag button only where tags can be changed, which doesn't select or open the card", () => {
    const items = [
      asset("plain.txt", { metadataRevision: "r1" }), folder("Models", { metadataRevision: "r2", tags: ["a"] }),
      asset("new.txt"), asset("gone.png", { status: "missing", metadataRevision: "r3" }), asset("odd.stl", { metadataState: "blocked", metadataRevision: "r4" }),
    ];
    const { onEditTags, onSelect, onOpen, unmount } = grid(items);
    const buttons = () => [...document.querySelectorAll<HTMLElement>(".card-edit-tags")];
    expect(buttons().map((button) => [button.closest("[data-asset-id]")!.getAttribute("data-asset-id"), button.textContent])).toEqual([["path:plain.txt", "Add tag"], ["path:Models", ""]]);
    fireEvent.click(buttons()[1]);
    expect(onEditTags).toHaveBeenCalledWith(items[1], buttons()[1]);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    unmount();
    grid(items, { onEditTags: null });
    expect(buttons()).toHaveLength(0);
  });

  it("is a multi-select listbox whose options know their place in the whole list", () => {
    grid([asset("a.txt"), asset("b.txt")], { selectedIds: ["path:b.txt"] });
    const list = screen.getByRole("listbox", { name: "Assets" });
    expect(list.getAttribute("aria-multiselectable")).toBe("true");
    const [first, second] = screen.getAllByRole("option");
    expect(first.getAttribute("aria-selected")).toBe("false");
    expect(second.getAttribute("aria-selected")).toBe("true");
    expect(second.getAttribute("aria-posinset")).toBe("2");
    expect(second.getAttribute("aria-setsize")).toBe("2");
  });

  it("draws only the cards near the viewport but reports the full count", () => {
    const many = Array.from({ length: 600 }, (_, index) => asset(`file-${String(index).padStart(3, "0")}.txt`));
    grid(many);
    const drawn = screen.getAllByRole("option");
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.length).toBeLessThan(80);
    expect(drawn[0].getAttribute("aria-setsize")).toBe("600");
  });

  it("puts exactly one card in the tab order: the selected one when there is one", () => {
    grid([asset("a.txt"), asset("b.txt"), asset("c.txt")], { selectedIds: ["path:b.txt"] });
    const tabbable = screen.getAllByRole("option").filter((card) => card.getAttribute("tabindex") === "0");
    expect(tabbable.map((card) => card.getAttribute("data-asset-id"))).toEqual(["path:b.txt"]);
  });
});

describe("CardGrid interaction", () => {
  it("hands clicks, double clicks and the context menu to the page with the item", () => {
    const a = asset("a.txt");
    const { onSelect, onOpen, onContextMenu } = grid([a]);
    const card = screen.getByRole("option");
    fireEvent.click(card);
    fireEvent.doubleClick(card);
    fireEvent.contextMenu(card);
    expect(onSelect).toHaveBeenCalledWith(expect.anything(), a);
    expect(onOpen).toHaveBeenCalledWith(expect.anything(), a);
    expect(onContextMenu).toHaveBeenCalledWith(expect.anything(), a);
  });

  it("selects on Enter and also opens the preview on Space", () => {
    const a = asset("a.txt");
    const { onChoose } = grid([a]);
    const card = screen.getByRole("option");
    fireEvent.keyDown(card, { key: "Enter" });
    fireEvent.keyDown(card, { key: " " });
    expect(onChoose.mock.calls).toEqual([[a, false], [a, true]]);
  });

  it("ignores keys that come from something inside the card", () => {
    const { onChoose } = grid([asset("a.txt")]);
    const inner = screen.getByText("a.txt");
    fireEvent.keyDown(inner, { key: "Enter" });
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("moves focus with the arrow keys, by one across and by a row down", () => {
    const items = Array.from({ length: 12 }, (_, index) => asset(`f${String(index).padStart(2, "0")}.txt`));
    grid(items);
    const cards = () => screen.getAllByRole("option");
    cards()[0].focus();
    fireEvent.keyDown(cards()[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(cards()[1]);
    fireEvent.keyDown(cards()[1], { key: "ArrowLeft" });
    expect(document.activeElement).toBe(cards()[0]);
    fireEvent.keyDown(cards()[0], { key: "End" });
    expect(document.activeElement).toBe(cards()[11]);
    fireEvent.keyDown(cards()[11], { key: "Home" });
    expect(document.activeElement).toBe(cards()[0]);
  });

  it("moves by whole pages in the same column, and leaves keys with Cmd, Ctrl or Alt to the app", () => {
    const items = Array.from({ length: 40 }, (_, index) => asset(`f${String(index).padStart(2, "0")}.txt`));
    grid(items);
    const focused = () => Number((document.activeElement as HTMLElement).getAttribute("aria-posinset"));
    screen.getAllByRole("option")[1].focus();
    fireEvent.keyDown(document.activeElement!, { key: "PageDown" });
    const below = focused();
    expect(below).toBeGreaterThan(2);
    for (const modifier of [{ metaKey: true }, { altKey: true }, { ctrlKey: true }]) expect(fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", ...modifier })).toBe(true);
    expect(focused()).toBe(below);
    fireEvent.keyDown(document.activeElement!, { key: "PageUp" });
    expect(focused()).toBe(2);
  });

  it("extends the selection with Shift", () => {
    const { onExtend } = grid([asset("a.txt"), asset("b.txt")]);
    const cards = screen.getAllByRole("option");
    cards[0].focus();
    fireEvent.keyDown(cards[0], { key: "ArrowRight", shiftKey: true });
    expect(onExtend.mock.calls.map(([from, to]) => [from.name, to.name])).toEqual([["a.txt", "b.txt"]]);
    expect(document.activeElement).toBe(cards[1]);
  });

  it("never selects anything by arrowing", () => {
    const { onChoose, onSelect } = grid([asset("a.txt"), asset("b.txt")]);
    const cards = screen.getAllByRole("option");
    cards[0].focus();
    fireEvent.keyDown(cards[0], { key: "ArrowRight" });
    expect(onChoose).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("CardGrid thumbnails", () => {
  it("asks for a thumbnail only for files that can have one, and lets go when the card goes", () => {
    const thumbs = fakeThumbnails();
    const view = grid([asset("a.png"), asset("notes.txt"), asset("b.step")], { thumbnails: thumbs.api });
    expect(thumbs.requested).toEqual(["path:a.png", "path:b.step"]);
    view.unmount();
    expect(thumbs.released).toEqual(["path:a.png", "path:b.step"]);
  });

  it("shows the default icon until the picture is ready, then the picture", () => {
    const thumbs = fakeThumbnails();
    const a = asset("a.png");
    grid([a], { thumbnails: thumbs.api });
    const card = screen.getByRole("option");
    expect(card.querySelector("img")).toBeNull();
    expect(card.querySelector(".card-icon svg")).not.toBeNull();
    thumbs.set(`key:${a.id}`, { status: "loading" });
    expect(card.querySelector(".card-icon-loading")).not.toBeNull();
    thumbs.set(`key:${a.id}`, { status: "ready", url: "data:image/jpeg;base64,AAAA" });
    const picture = card.querySelector("img");
    expect(picture?.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");
    expect(picture?.getAttribute("alt")).toBe("");
    expect(card.querySelector(".card-icon-hidden")).not.toBeNull();
  });

  it("keeps the icon for a file that has no thumbnail", () => {
    const thumbs = fakeThumbnails();
    const a = asset("a.png");
    grid([a], { thumbnails: thumbs.api });
    thumbs.set(`key:${a.id}`, { status: "none" });
    const card = screen.getByRole("option");
    expect(card.querySelector("img")).toBeNull();
    expect(card.querySelector(".card-icon-hidden")).toBeNull();
  });

  it("shows a folder as a collage of the first pictures inside it", () => {
    const thumbs = fakeThumbnails();
    const inside = ["c.png", "a.png", "b.pdf", "readme.txt", "d.stl", "e.png"].map((name) => asset(name, { relativePath: `Art/${name}` }));
    const art = folder("Art");
    const folderTree = new Map([["Art", inside]]);
    grid([art], { thumbnails: thumbs.api, folderTree });
    // The four first by name that can have a thumbnail: a.png, b.pdf, c.png, d.stl.
    expect(thumbs.requested.sort()).toEqual(["path:Art/a.png", "path:Art/b.pdf", "path:Art/c.png", "path:Art/d.stl"]);
    thumbs.set("key:path:Art/a.png", { status: "ready", url: "data:image/jpeg;base64,AA" });
    const card = screen.getByRole("option");
    expect(card.querySelectorAll(".card-collage-tile")).toHaveLength(4);
    expect(card.querySelector(".card-collage-4")).not.toBeNull();
    expect(card.querySelectorAll("img")).toHaveLength(1);
    expect(card.querySelector(".card-folder-badge")).not.toBeNull();
  });

  it("shows the folder icon when nothing inside can have a thumbnail", () => {
    const thumbs = fakeThumbnails();
    const art = folder("Docs");
    grid([art], { thumbnails: thumbs.api, folderTree: new Map([["Docs", [asset("a.txt", { relativePath: "Docs/a.txt" })]]]) });
    const card = screen.getByRole("option");
    expect(card.querySelector(".card-collage")).toBeNull();
    expect(card.querySelector(".card-icon .icon-folder")).not.toBeNull();
    expect(thumbs.requested).toEqual([]);
  });
});

describe("collageFor", () => {
  it("is empty for files and folders without thumbnailed files, and orders names naturally", () => {
    expect(collageFor(asset("a.png"), [asset("b.png")])).toEqual([]);
    expect(collageFor(folder("F"), undefined)).toEqual([]);
    const names = ["img10.png", "img2.png", "img1.png"].map((name) => asset(name));
    expect(collageFor(folder("F"), names).map((item) => item.name)).toEqual(["img1.png", "img2.png", "img10.png"]);
    expect(collageFor(folder("F"), Array.from({ length: 9 }, (_, index) => asset(`p${index}.png`)))).toHaveLength(4);
  });
});

describe("how far a film was watched", () => {
  const bar = (card: HTMLElement) => card.querySelector<HTMLElement>(".card-progress > span")?.style.width ?? null;
  // Places last as long as the app, so every test has films of its own size.
  const film = (name: string, sizeBytes: number, extra: Partial<Asset> = {}) => asset(name, { sizeBytes, ...extra });
  const stopAt = (item: Asset, at: number | null) => act(() => keepPlace(filmOf("one", item)!, at === null ? null : { at, length: 6900 }));

  it("shows a bar, a tooltip and words for a stopped film, and follows it until it is forgotten", () => {
    const movie = film("Film.mkv", 91);
    stopAt(movie, 2530);
    grid([movie]);
    const card = screen.getByRole("option");
    expect(bar(card)).toBe("37%");
    expect(card.title).toBe("Film.mkv\nStopped at 42:10 of 1:55:00");
    expect(within(card).getByText("37% watched")).toBeTruthy();
    stopAt(movie, 3450);
    expect(bar(card)).toBe("50%");
    stopAt(movie, null);
    expect(bar(card)).toBeNull();
    expect(card.title).toBe("Film.mkv");
    expect(within(card).queryByText(/watched/)).toBeNull();
  });

  it("shows none on other cards, and draws only the film's own card again", () => {
    const [movie, other] = [film("a.mp4", 92), film("b.mp4", 93)];
    const missing = film("c.mp4", 92, { status: "missing" });
    const { thumbs } = grid([movie, other, missing, film("d.png", 92), folder("e")]);
    const drawn = vi.spyOn(thumbs.api, "keyFor");
    stopAt(movie, 690);
    expect(screen.getAllByRole("option").map(bar)).toEqual(["10%", null, null, null, null]);
    expect(new Set(drawn.mock.calls.map(([item]) => item.name))).toEqual(new Set(["a.mp4"]));
  });
});

describe("reconcile: CardGrid restored focus", () => {
  const many = Array.from({ length: 300 }, (_, index) => asset(`file-${index}.txt`));

  function setup(active: HTMLElement | null = null) {
    const scrollRef = createRef<HTMLDivElement>();
    const thumbs = fakeThumbnails();
    const props: ComponentProps<typeof CardGrid> = {
      assets: many, libraryId: "one", showFolders: false, searchWords: [], selectedIds: [], folderTree: new Map(), thumbnails: thumbs.api, scrollRef, scrollTop: 0, viewportHeight: 600,
      onSelect: vi.fn(), onOpen: vi.fn(), onContextMenu: vi.fn(), onChoose: vi.fn(), onExtend: vi.fn(), onEditTags: null,
    };
    const draw = (extra: Partial<ComponentProps<typeof CardGrid>>) => (
      <div ref={scrollRef as React.RefObject<HTMLDivElement>}><input aria-label="other" /><CardGrid {...props} {...extra} /></div>
    );
    const view = render(draw({}));
    active?.focus();
    return { scrollRef, show: (extra: Partial<ComponentProps<typeof CardGrid>>) => view.rerender(draw(extra)) };
  }

  it("reconcile: focuses the asked card when it is drawn", () => {
    const { show } = setup();
    show({ restoreFocus: { id: "path:file-1.txt" } });
    expect(document.activeElement?.getAttribute("data-asset-id")).toBe("path:file-1.txt");
  });

  it("reconcile: scrolls to a card that isn't drawn and focuses it once it is", () => {
    const { scrollRef, show } = setup();
    const request = { id: "path:file-250.txt" };
    show({ restoreFocus: request });
    const top = scrollRef.current!.scrollTop;
    expect(top).toBeGreaterThan(0);
    expect(document.activeElement).toBe(document.body);
    show({ restoreFocus: request, scrollTop: top });
    expect(document.activeElement?.getAttribute("data-asset-id")).toBe(request.id);
  });

  it("reconcile: ignores a request that is older than the grid", () => {
    const scrollRef = createRef<HTMLDivElement>();
    grid(many, { scrollRef, restoreFocus: { id: "path:file-1.txt" } });
    expect(document.activeElement).toBe(document.body);
  });

  it("reconcile: never takes focus from another control", () => {
    const { show } = setup();
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "other" });
    input.focus();
    show({ restoreFocus: { id: "path:file-1.txt" } });
    expect(document.activeElement).toBe(input);
  });
});

it("shows where the notes hold a searched word in place of the type and size, as plain text", () => {
  const found = asset("part.stl", { notes: "printed in PETG <b>slowly</b>" });
  const named = asset("petg box.stl", { notes: "petg" });
  const props: ComponentProps<typeof CardGrid> = {
    assets: [found, named], libraryId: "one", showFolders: true, searchWords: ["petg"], selectedIds: [], folderTree: new Map(), thumbnails: fakeThumbnails().api,
    scrollRef: createRef<HTMLDivElement>(), scrollTop: 0, viewportHeight: 600, onSelect: vi.fn(), onOpen: vi.fn(), onContextMenu: vi.fn(), onChoose: vi.fn(), onExtend: vi.fn(), onEditTags: null,
  };
  render(<CardGrid {...props} />);
  const [first, second] = screen.getAllByRole("option");
  expect(first.querySelector(".card-notes")!.textContent).toBe("Notes: printed in PETG <b>slowly</b>");
  expect(first.querySelector("mark")!.textContent).toBe("PETG");
  expect(first.querySelector("b")).toBeNull();
  expect(first.querySelector(".card-meta")).toBeNull();
  expect(first.querySelector(".card-folder")!.textContent).toBe("Library folder");
  expect(second.querySelector(".card-notes")).toBeNull();
  expect(second.querySelector(".card-meta")!.textContent).toContain("STL");
});
