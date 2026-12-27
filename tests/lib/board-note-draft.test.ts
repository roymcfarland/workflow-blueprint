// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clearNoteDrafts, NOTE_DRAFTS_CLEARED_EVENT, readNoteDraft, removeNoteDraft, writeNoteDraft } from "@/lib/board-note-draft";

const copy = { draft: "Unsaved", base: "Confirmed" };
beforeEach(() => localStorage.clear());
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

test("writes and reads a draft and base by stable board ID", () => {
  expect(readNoteDraft("board-1")).toBeNull();
  writeNoteDraft("board-1", copy);
  expect(JSON.parse(localStorage.getItem("wb.note-draft.board-1")!)).toEqual(copy);
  expect(readNoteDraft("board-1")).toEqual(copy);
  expect(readNoteDraft("board-2")).toBeNull();
});

test("removes only the requested copy", () => {
  writeNoteDraft("board-1", copy);
  writeNoteDraft("board-2", copy);
  removeNoteDraft("board-1");
  expect(readNoteDraft("board-1")).toBeNull();
  expect(readNoteDraft("board-2")).toEqual(copy);
});

test("clear-all removes every copy while retaining preferences and unrelated storage", () => {
  writeNoteDraft("board-1", copy);
  writeNoteDraft("board-2", copy);
  localStorage.setItem("wb.board.alpha.notesOpen", "true");
  localStorage.setItem("unrelated", "keep");
  const cleared = vi.fn();
  window.addEventListener(NOTE_DRAFTS_CLEARED_EVENT, cleared);
  clearNoteDrafts();
  expect(readNoteDraft("board-1")).toBeNull();
  expect(readNoteDraft("board-2")).toBeNull();
  expect(localStorage.length).toBe(2);
  expect(localStorage.getItem("wb.board.alpha.notesOpen")).toBe("true");
  expect(localStorage.getItem("unrelated")).toBe("keep");
  expect(cleared).toHaveBeenCalledOnce();
  window.removeEventListener(NOTE_DRAFTS_CLEARED_EVENT, cleared);
});

test("clearing a deleted board retains other boards", () => {
  writeNoteDraft("board-1", copy);
  writeNoteDraft("board-2", copy);
  clearNoteDrafts("board-1");
  expect(readNoteDraft("board-1")).toBeNull();
  expect(readNoteDraft("board-2")).toEqual(copy);
});

test.each(["not json", "null", "4", "{}", '{"draft":4}', '{"draft":"text"}', '{"draft":"text","base":null}'])("ignores malformed stored value %s", (raw) => {
  localStorage.setItem("wb.note-draft.board-1", raw);
  expect(readNoteDraft("board-1")).toBeNull();
});

test("all operations are safe during SSR", () => {
  vi.stubGlobal("window", undefined);
  expect(readNoteDraft("board-1")).toBeNull();
  expect(() => writeNoteDraft("board-1", copy)).not.toThrow();
  expect(() => removeNoteDraft("board-1")).not.toThrow();
  expect(() => clearNoteDrafts()).not.toThrow();
});

test("swallows storage access exceptions", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("denied"); });
  expect(readNoteDraft("board-1")).toBeNull();
  expect(() => writeNoteDraft("board-1", copy)).not.toThrow();
  expect(() => removeNoteDraft("board-1")).not.toThrow();
  expect(() => clearNoteDrafts()).not.toThrow();
});

test("handles a storage key disappearing during enumeration", () => {
  writeNoteDraft("board-1", copy);
  vi.spyOn(Storage.prototype, "key").mockReturnValue(null);
  expect(() => clearNoteDrafts()).not.toThrow();
  expect(readNoteDraft("board-1")).toEqual(copy);
});
