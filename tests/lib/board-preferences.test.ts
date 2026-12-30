import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  ARCHIVE_MODE_DEFAULT,
  DASHBOARD_SECTION_COLUMNS_DEFAULT,
  readDashboardSectionColumns,
  writeDashboardSectionColumns,
  moveDashboardSection,
  DASHBOARD_SECTION_ORDER_DEFAULT,
  NOTES_OPEN_DEFAULT,
  VIEW_MODE_DEFAULT,
  readArchiveMode,
  readDashboardSectionOrder,
  readNotesOpen,
  readViewMode,
  writeArchiveMode,
  writeNotesOpen,
  writeViewMode,
} from "@/lib/board-preferences";

function seedLegacyOrder(order: readonly string[]) {
  localStorage.setItem("wb.dashboard.section-order", JSON.stringify(order));
}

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

  test("readDashboardSectionOrder reads a saved dashboard section order", () => {
    seedLegacyOrder([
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
  seedLegacyOrder(saved);
  expect(readDashboardSectionOrder()).toEqual(saved);
});


describe("dashboard section columns", () => {
  const key = "wb.dashboard.section-columns";
  const legacy = "wb.dashboard.section-order";
  const defaults = DASHBOARD_SECTION_COLUMNS_DEFAULT;
  test("deals defaults alternately and returns fresh arrays", () => {
    expect(readDashboardSectionColumns()).toEqual({
      left: ["focus", "overdue-due-soon", "in-progress-work", "recently-completed", "board-health"],
      right: ["snapshot", "in-progress-personal", "this-week", "needs-attention", "active-tokens"],
    });
    expect(readDashboardSectionColumns()).not.toBe(defaults);
  });
  test("upgrades legacy ids and deals the upgraded order without changing the legacy key", () => {
    const old = ["board-health", "snapshot", "this-week", "in-progress", "overdue-due-soon", "recently-completed", "needs-attention", "active-tokens"];
    localStorage.setItem(legacy, JSON.stringify(old));
    const spy = vi.spyOn(window.localStorage, "setItem");
    expect(readDashboardSectionColumns()).toEqual({
      left: ["focus", "snapshot", "in-progress-personal", "overdue-due-soon", "needs-attention"],
      right: ["board-health", "this-week", "in-progress-work", "recently-completed", "active-tokens"],
    });
    expect(spy).not.toHaveBeenCalled();
    expect(localStorage.getItem(legacy)).toBe(JSON.stringify(old));
  });
  test.each([null, [], {}, { left: [] }, { left: [], right: null }, { left: "focus", right: [] }, 3, "bad"])("invalid shape %j falls back to legacy order", (value) => {
    const order = [...DASHBOARD_SECTION_ORDER_DEFAULT].reverse();
    localStorage.setItem(legacy, JSON.stringify(order));
    localStorage.setItem(key, JSON.stringify(value));
    expect(readDashboardSectionColumns()).toEqual({
      left: order.filter((_, i) => i % 2 === 0), right: order.filter((_, i) => i % 2 === 1),
    });
  });
  test("malformed JSON falls back to defaults", () => {
    localStorage.setItem(key, "{");
    expect(readDashboardSectionColumns()).toEqual(defaults);
  });
  test("normalises duplicates and unknowns, filling missing ids in default order into the shorter column", () => {
    localStorage.setItem(key, JSON.stringify({ left: ["snapshot", "snapshot", null, "bogus"], right: ["snapshot", "focus", "focus"] }));
    expect(readDashboardSectionColumns()).toEqual({
      left: ["snapshot", "overdue-due-soon", "in-progress-work", "recently-completed", "board-health"],
      right: ["focus", "in-progress-personal", "this-week", "needs-attention", "active-tokens"],
    });
  });
  test("normalises empty arrays and fills a shorter right column", () => {
    localStorage.setItem(key, JSON.stringify({ left: [], right: [] }));
    expect(readDashboardSectionColumns()).toEqual(defaults);
    localStorage.setItem(key, JSON.stringify({ left: ["focus", "snapshot", "overdue-due-soon"], right: [] }));
    expect(readDashboardSectionColumns()).toEqual({
      left: ["focus", "snapshot", "overdue-due-soon", "recently-completed", "board-health"],
      right: ["in-progress-personal", "in-progress-work", "this-week", "needs-attention", "active-tokens"],
    });
  });
  test("writes only the new key and round trips a valid empty column", () => {
    const layout = { left: [], right: [...DASHBOARD_SECTION_ORDER_DEFAULT] };
    const spy = vi.spyOn(window.localStorage, "setItem");
    writeDashboardSectionColumns(layout);
    expect(spy).toHaveBeenCalledExactlyOnceWith(key, JSON.stringify(layout));
    expect(readDashboardSectionColumns()).toEqual(layout);
  });
  test("reads the new key before a different legacy order", () => {
    seedLegacyOrder([...DASHBOARD_SECTION_ORDER_DEFAULT].reverse());
    writeDashboardSectionColumns(defaults);
    expect(readDashboardSectionColumns()).toEqual(defaults);
  });
  test("storage exceptions and SSR are safe", () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => { throw Error("denied"); });
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw Error("denied"); });
    expect(readDashboardSectionColumns()).toEqual(defaults);
    expect(() => writeDashboardSectionColumns(defaults)).not.toThrow();
    vi.stubGlobal("window", undefined);
    expect(readDashboardSectionColumns()).toEqual(defaults);
    expect(() => writeDashboardSectionColumns(defaults)).not.toThrow();
  });
  test("moves within and across columns, clamps indexes, preserves all ids and never mutates input", () => {
    const original = structuredClone(defaults);
    const within = moveDashboardSection(defaults, "focus", "left", 2);
    expect(within.left).toEqual(["overdue-due-soon", "in-progress-work", "focus", "recently-completed", "board-health"]);
    const across = moveDashboardSection(within, "focus", "right", 1);
    expect(across.right).toEqual(["snapshot", "focus", "in-progress-personal", "this-week", "needs-attention", "active-tokens"]);
    expect(across.left).not.toContain("focus");
    const clamped = moveDashboardSection(across, "snapshot", "left", 999);
    expect(clamped.left.at(-1)).toBe("snapshot");
    expect(moveDashboardSection(clamped, "snapshot", "right", -1).right[0]).toBe("snapshot");
    const empty = moveDashboardSection({ left: [...DASHBOARD_SECTION_ORDER_DEFAULT], right: [] }, "focus", "right", 0);
    expect(empty.right).toEqual(["focus"]);
    for (const layout of [within, across, clamped, empty]) {
      expect([...layout.left, ...layout.right].sort()).toEqual([...DASHBOARD_SECTION_ORDER_DEFAULT].sort());
    }
    expect(defaults).toEqual(original);
    expect(moveDashboardSection(defaults, "focus", "left", 0)).toBe(defaults);
    expect(moveDashboardSection(defaults, "active-tokens", "right", 999)).toBe(defaults);
  });
});
