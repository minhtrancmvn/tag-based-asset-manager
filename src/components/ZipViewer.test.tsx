// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZipViewer } from "./ZipViewer";

afterEach(cleanup);
const file = (path: string, sizeBytes = 1024) => ({ path, isFolder: false, sizeBytes });

describe("ZipViewer", () => {
  it("shows totals and opens and closes folders", () => {
    const onShown = vi.fn();
    render(<ZipViewer contents={{ entries: [file("Parts/wing.stl"), file("Pictures/front.png"), file("read me.txt")], protected: false }} onShown={onShown} />);
    expect(onShown).toHaveBeenCalledOnce();
    expect(screen.getByText("3 files, 3.0 KB unpacked")).toBeTruthy();
    expect(screen.queryByText("wing.stl")).toBeNull();
    const folder = screen.getByRole("button", { name: /Parts/ });
    fireEvent.click(folder);
    expect(folder.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("wing.stl")).toBeTruthy();
    fireEvent.click(folder);
    expect(screen.queryByText("wing.stl")).toBeNull();
    expect(screen.queryByText(/password/)).toBeNull();
  });

  it("starts inside the only folder, and draws long folders in parts", () => {
    render(<ZipViewer contents={{ entries: Array.from({ length: 450 }, (_, index) => file(`Pack/part ${index + 1}.stl`)), protected: true }} />);
    expect(screen.getByText("part 200.stl")).toBeTruthy();
    expect(screen.queryByText("part 201.stl")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 200 more of 250" }));
    fireEvent.click(screen.getByRole("button", { name: "Show 50 more of 50" }));
    expect(screen.getByText("part 450.stl")).toBeTruthy();
    expect(screen.getByText(/Protected with a password/)).toBeTruthy();
  });

  it("unpacks one file or folder by its path, and nothing that needs a password", () => {
    const onUnpack = vi.fn();
    const entries = [file("Parts/wing.stl"), file("read me.txt")];
    const { rerender } = render(<ZipViewer contents={{ entries, protected: false }} onUnpack={onUnpack} />);
    fireEvent.click(screen.getByRole("button", { name: "Unpack Parts…" }));
    fireEvent.click(screen.getByRole("button", { name: /^Parts/ }));
    fireEvent.click(screen.getByRole("button", { name: "Unpack wing.stl…" }));
    expect(onUnpack.mock.calls).toEqual([["Parts"], ["Parts/wing.stl"]]);
    rerender(<ZipViewer contents={{ entries, protected: true }} onUnpack={onUnpack} />);
    expect(screen.queryByRole("button", { name: /^Unpack/ })).toBeNull();
  });

  it("says when there is nothing in it", () => {
    render(<ZipViewer contents={{ entries: [], protected: false }} />);
    expect(screen.getByText("This ZIP file is empty.")).toBeTruthy();
  });
});
