import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  ARCHIVE_MODE_DEFAULT,
  DASHBOARD_SECTION_ORDER_DEFAULT,
  NOTES_OPEN_DEFAULT,
  VIEW_MODE_DEFAULT,
  readArchiveMode,
  readDashboardSectionOrder,
  readNotesOpen,
  readViewMode,
  writeArchiveMode,
  writeDashboardSectionOrder,
  writeNotesOpen,
  writeViewMode,
} from "@/lib/board-preferences";

function installWindowStorage() {
  vi.stubGlobal("window", {
    localStorage: globalThis.localStorage,
  });
}

beforeEach(() => {
  localStorage.clear();
  installWindowStorage();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("board preferences", () => {
  test("exports expected defaults", () => {
    expect(ARCHIVE_MODE_DEFAULT).toBe("off");
    expect(VIEW_MODE_DEFAULT).toBe("board");
    expect(NOTES_OPEN_DEFAULT).toBe(false);
  });

  test("readArchiveMode returns null when localStorage is empty", () => {
    expect(readArchiveMode("alpha")).toBeNull();
  });

  test("readArchiveMode returns a written archive mode", () => {
    writeArchiveMode("alpha", "off");

    expect(readArchiveMode("alpha")).toBe("off");
  });

  test("readArchiveMode returns null for garbage stored values", () => {
    localStorage.setItem("wb.board.alpha.archiveMode", "banana");

    expect(readArchiveMode("alpha")).toBeNull();
  });

  test("archive mode preferences are isolated by board slug", () => {
    writeArchiveMode("beta", "on");

    expect(readArchiveMode("alpha")).toBeNull();
    expect(readArchiveMode("beta")).toBe("on");
  });

  test("readViewMode returns null when localStorage is empty", () => {
    expect(readViewMode("alpha")).toBeNull();
  });

  test("readViewMode returns a written view mode", () => {
    writeViewMode("alpha", "board");

    expect(readViewMode("alpha")).toBe("board");
  });

  test("readViewMode returns null for garbage stored values", () => {
    localStorage.setItem("wb.board.alpha.viewMode", "banana");

    expect(readViewMode("alpha")).toBeNull();
  });

  test("view mode preferences are isolated by board slug", () => {
    writeViewMode("beta", "list");

    expect(readViewMode("alpha")).toBeNull();
    expect(readViewMode("beta")).toBe("list");
  });

  test("readNotesOpen returns null when localStorage is empty", () => {
    expect(readNotesOpen("alpha")).toBeNull();
  });

  test("readNotesOpen returns a written notes-open value", () => {
    writeNotesOpen("alpha", false);

    expect(readNotesOpen("alpha")).toBe(false);
    expect(localStorage.getItem("wb.board.alpha.notesOpen")).toBe("false");
  });

  test("readNotesOpen returns null for garbage stored values", () => {
    localStorage.setItem("wb.board.alpha.notesOpen", "banana");

    expect(readNotesOpen("alpha")).toBeNull();
  });

  test("notes-open preferences are isolated by board slug", () => {
    writeNotesOpen("beta", true);

    expect(readNotesOpen("alpha")).toBeNull();
    expect(readNotesOpen("beta")).toBe(true);
    expect(localStorage.getItem("wb.board.beta.notesOpen")).toBe("true");
  });

  test("readers return null when localStorage.getItem throws", () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });

    expect(readArchiveMode("alpha")).toBeNull();
    expect(readViewMode("alpha")).toBeNull();
    expect(readNotesOpen("alpha")).toBeNull();
  });

  test("writers no-op when localStorage.setItem throws", () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });

    expect(() => writeArchiveMode("alpha", "on")).not.toThrow();
    expect(() => writeViewMode("alpha", "list")).not.toThrow();
    expect(() => writeNotesOpen("alpha", true)).not.toThrow();
  });

  test("readers and writers are safe without window", () => {
    vi.stubGlobal("window", undefined);

    try {
      expect(readArchiveMode("alpha")).toBeNull();
      expect(readViewMode("alpha")).toBeNull();
      expect(readNotesOpen("alpha")).toBeNull();
      expect(readDashboardSectionOrder()).toBeNull();
      expect(() => writeArchiveMode("alpha", "on")).not.toThrow();
      expect(() => writeViewMode("alpha", "list")).not.toThrow();
      expect(() => writeNotesOpen("alpha", true)).not.toThrow();
      expect(() => writeDashboardSectionOrder(DASHBOARD_SECTION_ORDER_DEFAULT)).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("DASHBOARD_SECTION_ORDER_DEFAULT contains the dashboard sections in default order", () => {
    expect(DASHBOARD_SECTION_ORDER_DEFAULT).toEqual([
      "focus",
      "snapshot",
      "overdue-due-soon",
      "in-progress-personal",
      "in-progress-work",
      "this-week",
      "recently-completed",
      "needs-attention",
      "board-health",
      "active-tokens",
    ]);
  });

  test("readDashboardSectionOrder returns null when localStorage is empty", () => {
    expect(readDashboardSectionOrder()).toBeNull();
  });

  test("readDashboardSectionOrder returns null when stored JSON is not an array", () => {
    localStorage.setItem("wb.dashboard.section-order", JSON.stringify({ a: 1 }));

    expect(readDashboardSectionOrder()).toBeNull();
  });

  test("readDashboardSectionOrder returns a written dashboard section order", () => {
    writeDashboardSectionOrder([
      "focus",
      "in-progress-personal",
      "in-progress-work",
      "snapshot",
      "overdue-due-soon",
      "this-week",
      "recently-completed",
      "needs-attention",
      "board-health",
      "active-tokens",
    ]);

    expect(readDashboardSectionOrder()).toEqual([
      "focus",
      "in-progress-personal",
      "in-progress-work",
      "snapshot",
      "overdue-due-soon",
      "this-week",
      "recently-completed",
      "needs-attention",
      "board-health",
      "active-tokens",
    ]);
  });

  test("readDashboardSectionOrder falls back to the default when a stored order predates a new section", () => {
    localStorage.setItem("wb.dashboard.section-order", JSON.stringify(["in-progress-personal", "in-progress-work", "snapshot"]));

    expect(readDashboardSectionOrder()).toBeNull();
  });

  test("readDashboardSectionOrder falls back to the default when a stored order predates active-tokens", () => {
    localStorage.setItem(
      "wb.dashboard.section-order",
      JSON.stringify([
        "board-health",
        "needs-attention",
        "recently-completed",
        "this-week",
        "overdue-due-soon",
        "in-progress-personal",
        "in-progress-work",
        "snapshot",
      ]),
    );

    expect(readDashboardSectionOrder()).toBeNull();
  });

  test("readDashboardSectionOrder falls back to the default when a stored order predates this-week", () => {
    localStorage.setItem(
      "wb.dashboard.section-order",
      JSON.stringify(["overdue-due-soon", "in-progress-personal", "in-progress-work", "snapshot"]),
    );

    expect(readDashboardSectionOrder()).toBeNull();
  });

  test("readDashboardSectionOrder falls back to the default when a stored order predates recently-completed", () => {
    localStorage.setItem(
      "wb.dashboard.section-order",
      JSON.stringify(["this-week", "overdue-due-soon", "in-progress-personal", "in-progress-work", "snapshot"]),
    );

    expect(readDashboardSectionOrder()).toBeNull();
  });

  test("readDashboardSectionOrder falls back to the default when a stored order predates needs-attention", () => {
    localStorage.setItem(
      "wb.dashboard.section-order",
      JSON.stringify([
        "recently-completed",
        "this-week",
        "overdue-due-soon",
        "in-progress-personal",
        "in-progress-work",
        "snapshot",
      ]),
    );

    expect(readDashboardSectionOrder()).toBeNull();
  });

  test("readDashboardSectionOrder drops a stored on-deck entry left over from before it was removed", () => {
    localStorage.setItem(
      "wb.dashboard.section-order",
      JSON.stringify([
        "in-progress-personal",
        "in-progress-work",
        "snapshot",
        "on-deck",
        "overdue-due-soon",
        "this-week",
        "recently-completed",
        "needs-attention",
        "board-health",
        "active-tokens",
      ]),
    );

    expect(readDashboardSectionOrder()).toEqual([
      "focus",
      "in-progress-personal",
      "in-progress-work",
      "snapshot",
      "overdue-due-soon",
      "this-week",
      "recently-completed",
      "needs-attention",
      "board-health",
      "active-tokens",
    ]);
  });

  test("readDashboardSectionOrder falls back to the default when a stored order predates board-health", () => {
    localStorage.setItem(
      "wb.dashboard.section-order",
      JSON.stringify([
        "needs-attention",
        "recently-completed",
        "this-week",
        "overdue-due-soon",
        "in-progress-personal",
        "in-progress-work",
        "snapshot",
      ]),
    );

    expect(readDashboardSectionOrder()).toBeNull();
  });

  test("readDashboardSectionOrder returns null for garbage dashboard section values", () => {
    localStorage.setItem("wb.dashboard.section-order", '["bogus"]');
    expect(readDashboardSectionOrder()).toBeNull();

    localStorage.setItem("wb.dashboard.section-order", "not json");
    expect(readDashboardSectionOrder()).toBeNull();
  });
});

test("upgrades a complete legacy section order in place away from the second slot", () => {
  localStorage.setItem("wb.dashboard.section-order", JSON.stringify([
    "board-health", "snapshot", "this-week", "in-progress", "overdue-due-soon",
    "recently-completed", "needs-attention", "active-tokens",
  ]));
  expect(readDashboardSectionOrder()).toEqual([
    "focus", "board-health", "snapshot", "this-week", "in-progress-personal", "in-progress-work",
    "overdue-due-soon", "recently-completed", "needs-attention", "active-tokens",
  ]);
  localStorage.clear();
});


test("upgrades a saved pre-Focus order by prepending Focus and preserving the saved order", () => {
  const previous = ["active-tokens", "in-progress-work", "this-week", "snapshot", "board-health", "recently-completed", "needs-attention", "overdue-due-soon", "in-progress-personal"];
  localStorage.setItem("wb.dashboard.section-order", JSON.stringify(previous));
  expect(readDashboardSectionOrder()).toEqual(["focus", ...previous]);
});

test("an already-upgraded order keeps Focus in its saved position", () => {
  const saved = [...DASHBOARD_SECTION_ORDER_DEFAULT.slice(1), "focus" as const];
  writeDashboardSectionOrder(saved);
  expect(readDashboardSectionOrder()).toEqual(saved);
});
