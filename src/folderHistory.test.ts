import { expect, it } from "vitest";
import { followHistory, NO_HISTORY, stepHistory, visitFolder, type FolderVisit } from "./folderHistory";

const at = (folder: string): FolderVisit => ({ folder, filters: { query: folder, view: "all", matchMode: "all", kind: "all" } });
const anywhere = () => true;

it("goes back and forward, and drops what was ahead once another folder is opened", () => {
  const there = visitFolder(visitFolder(NO_HISTORY, at("")), at("a"));
  const back = stepHistory(there, "back", at("b"), anywhere)!;
  expect(back.visit).toEqual(at("a"));
  const forward = stepHistory(back.history, "forward", at("a"), anywhere)!;
  expect(forward.visit).toEqual(at("b"));
  expect(forward.history).toEqual(there);
  expect(visitFolder(back.history, at("a")).forward).toEqual([]);
  expect(stepHistory(NO_HISTORY, "back", at(""), anywhere)).toBeNull();
});

it("passes over folders that are gone and the one already open", () => {
  const history = { back: [at(""), at("gone"), at("b")], forward: [] };
  expect(stepHistory(history, "back", at("b"), (folder) => folder !== "gone")!.visit).toEqual(at(""));
});

it("follows renamed folders and keeps no more than 100", () => {
  let history = NO_HISTORY;
  for (let count = 0; count < 150; count += 1) history = visitFolder(history, at(String(count)));
  expect(history.back).toHaveLength(100);
  expect(followHistory(history, (folder) => `new/${folder}`).back[99]!.folder).toBe("new/149");
});
