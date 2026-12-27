// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { ToastProvider } from "@/components/providers/toast-provider";
import { UnsavedNoteProvider } from "@/components/unsaved-note-navigation";
import { clearNoteDrafts, readNoteDraft, writeNoteDraft } from "@/lib/board-note-draft";

import { BoardWorkspace } from "@/components/board-workspace";
import type { BoardSnapshot, SerializedTask } from "@/lib/data";

const dndMockState = vi.hoisted(() => ({ overId: null as string | null }));

vi.mock("@dnd-kit/core", () => ({
  closestCenter: vi.fn(),
  DndContext: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DragOverlay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  KeyboardSensor: vi.fn(),
  MouseSensor: vi.fn(),
  pointerWithin: vi.fn(() => []),
  TouchSensor: vi.fn(),
  useDroppable: ({ id }: { id: string }) => ({
    isOver: id === dndMockState.overId,
    setNodeRef: vi.fn(),
  }),
  useSensor: vi.fn(() => ({})),
  useSensors: vi.fn((...sensors: unknown[]) => sensors),
}));

vi.mock("@dnd-kit/sortable", () => ({
  arrayMove: <T,>(items: T[], fromIndex: number, toIndex: number) => {
    const nextItems = [...items];
    const [movedItem] = nextItems.splice(fromIndex, 1);
    nextItems.splice(toIndex, 0, movedItem);
    return nextItems;
  },
  SortableContext: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  sortableKeyboardCoordinates: vi.fn(),
  useSortable: () => ({
    attributes: {},
    isDragging: false,
    listeners: {},
    setActivatorNodeRef: vi.fn(),
    setNodeRef: vi.fn(),
    transform: null,
    transition: "transform 200ms",
  }),
  verticalListSortingStrategy: {},
}));

vi.mock("@dnd-kit/utilities", () => ({
  CSS: {
    Transform: {
      toString: () => undefined,
    },
  },
}));

const notesPlaceholder = "Drop links, decisions, and follow-ups here. Saved automatically.";

function task(overrides: Partial<SerializedTask>): SerializedTask {
  return {
    archivedAt: null,
    completedAt: null,
    description: null,
    dueDate: null,
    id: "task-active",
    priority: "NONE",
    recurrence: "NONE",
    sortOrder: 0,
    status: "ON_DECK",
    subtasks: [],
    title: "Visible task",
    ...overrides,
  };
}

function boardSnapshot(slug = "alpha"): BoardSnapshot {
  return {
    description: null,
    iconKey: "briefcase",
    id: `board-${slug}`,
    name: "Test Board",
    noteContent: "",
    slug,
    tasks: [task({ id: `task-${slug}`, status: "ON_DECK", title: `Visible task ${slug}` })],
  };
}

function renderWorkspace(slug = "alpha") {
  return render(<BoardWorkspace board={boardSnapshot(slug)} />);
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
  });
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });

  return { promise, reject, resolve };
}

function malformedResponse(status = 500) {
  return new Response("<!doctype html><title>502</title>", {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

async function renderListWorkspace() {
  localStorage.setItem("wb.board.alpha.viewMode", "list");
  const result = renderWorkspace();
  await flushMicrotasks();
  return result;
}

function expectViewMode(value: "board" | "list") {
  expect(screen.getByRole("button", { name: "Board" }).getAttribute("aria-pressed")).toBe(
    String(value === "board"),
  );
  expect(screen.getByRole("button", { name: "List" }).getAttribute("aria-pressed")).toBe(
    String(value === "list"),
  );
}

function getNotesToolbarToggle(name: "Show notes" | "Hide notes") {
  return screen.getAllByRole("button", { name })[0];
}

beforeEach(() => {
  dndMockState.overId = null;
  localStorage.clear();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
    writable: true,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("BoardWorkspace per-board preferences", () => {
  test("view mode defaults to Board on first render", () => {
    renderWorkspace();

    expectViewMode("board");
  });

  test("view mode rehydrates a persisted List value", async () => {
    localStorage.setItem("wb.board.alpha.viewMode", "list");

    renderWorkspace();
    await flushMicrotasks();

    expectViewMode("list");
  });

  test("view mode toggle persists the selected value", () => {
    renderWorkspace();

    fireEvent.click(screen.getByRole("button", { name: "List" }));

    expect(localStorage.getItem("wb.board.alpha.viewMode")).toBe("list");
  });

  test("styles a transiently empty list destination while it is hovered", () => {
    dndMockState.overId = "column:DONE";
    renderWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "List" }));

    const doneCard = screen.getByRole("heading", { name: "Done" }).closest(
      ".blueprint-surface-flat",
    );
    const doneBody = doneCard?.lastElementChild;
    expect(doneBody).toBeInstanceOf(HTMLElement);
    expect((doneBody as HTMLElement).className).toContain("bg-brand-soft");
    expect((doneBody as HTMLElement).className).not.toContain("outline-brand/35");
  });

  test("view mode ignores garbage stored values without overwriting them", async () => {
    localStorage.setItem("wb.board.alpha.viewMode", "banana");

    renderWorkspace();
    await flushMicrotasks();

    expectViewMode("board");
    expect(localStorage.getItem("wb.board.alpha.viewMode")).toBe("banana");
  });

  test("notes panel defaults to closed on first render", () => {
    renderWorkspace();

    expect(screen.queryByPlaceholderText(notesPlaceholder)).toBeNull();
  });

  test("notes panel rehydrates a persisted open state", async () => {
    localStorage.setItem("wb.board.alpha.notesOpen", "true");

    renderWorkspace();
    await flushMicrotasks();

    expect(screen.getByPlaceholderText(notesPlaceholder)).toBeDefined();
  });

  test("notes toggle persists open and closed states", () => {
    renderWorkspace();

    fireEvent.click(getNotesToolbarToggle("Show notes"));
    expect(localStorage.getItem("wb.board.alpha.notesOpen")).toBe("true");

    fireEvent.click(getNotesToolbarToggle("Hide notes"));
    expect(localStorage.getItem("wb.board.alpha.notesOpen")).toBe("false");
  });

  test("notes panel close button persists the closed state and unmounts the panel", async () => {
    localStorage.setItem("wb.board.alpha.notesOpen", "true");

    renderWorkspace();
    await flushMicrotasks();

    const closeButtons = screen.getAllByRole("button", { name: "Hide notes" });
    fireEvent.click(closeButtons[closeButtons.length - 1]);

    expect(localStorage.getItem("wb.board.alpha.notesOpen")).toBe("false");
    expect(screen.queryByPlaceholderText(notesPlaceholder)).toBeNull();
  });

  test("view and notes preferences are isolated per board", () => {
    const alpha = renderWorkspace("alpha");
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    alpha.unmount();

    renderWorkspace("beta");
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    fireEvent.click(getNotesToolbarToggle("Hide notes"));

    expect(localStorage.getItem("wb.board.alpha.viewMode")).toBe("list");
    expect(localStorage.getItem("wb.board.alpha.notesOpen")).toBe("true");
    expect(localStorage.getItem("wb.board.beta.viewMode")).toBe("board");
    expect(localStorage.getItem("wb.board.beta.notesOpen")).toBe("false");
  });

  test("rehydrating non-default preferences does not emit hydration warnings", async () => {
    localStorage.setItem("wb.board.alpha.viewMode", "list");
    localStorage.setItem("wb.board.alpha.notesOpen", "true");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    renderWorkspace();
    await flushMicrotasks();

    const hydrationWarnings = consoleError.mock.calls.filter((call) =>
      call.some(
        (part) =>
          typeof part === "string" &&
          (part.includes("hydration") || part.includes("did not match")),
      ),
    );
    expect(hydrationWarnings).toHaveLength(0);
  });

  test("removes sortable-card transitions when reduced motion is requested", async () => {
    const defaultRender = renderWorkspace();
    const defaultCard = screen
      .getByRole("button", { name: "Drag Visible task alpha" })
      .closest(".relative.isolate") as HTMLElement;
    expect(defaultCard.style.transition).toBe("transform 200ms");
    defaultRender.unmount();

    const matchMedia = vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    vi.stubGlobal("matchMedia", matchMedia);

    try {
      renderWorkspace();
      const reducedMotionCard = screen
        .getByRole("button", { name: "Drag Visible task alpha" })
        .closest(".relative.isolate") as HTMLElement;

      await waitFor(() => expect(reducedMotionCard.style.transition).toBe(""));
      expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("BoardWorkspace list-view task row", () => {
  test("opens the task detail modal from the list-row pencil", async () => {
    await renderListWorkspace();
    const dialogName = "Details for Visible task alpha";
    const editButton = screen.getByRole("button", { name: "Edit task details" });

    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();

    fireEvent.mouseDown(editButton);
    fireEvent.click(editButton);

    expect(screen.getByRole("dialog", { name: dialogName })).toBeDefined();
  });

  test("opens the subtasks panel from the list-row toggle", async () => {
    await renderListWorkspace();
    const panelName = "Subtasks for Visible task alpha";
    const openButton = screen.getByRole("button", { name: "Open subtasks menu" });

    expect(openButton.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: panelName })).toBeNull();

    fireEvent.mouseDown(openButton);
    fireEvent.click(openButton);

    const closeButton = screen.getByRole("button", { name: "Close subtasks menu" });
    expect(closeButton.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("region", { name: panelName })).toBeDefined();
  });

  test("suppresses the default action and event propagation when the drag handle is clicked", async () => {
    await renderListWorkspace();
    const dialogName = "Details for Visible task alpha";
    const panelName = "Subtasks for Visible task alpha";
    const dragButton = screen.getByRole("button", { name: "Drag Visible task alpha" });
    const openButton = screen.getByRole("button", { name: "Open subtasks menu" });

    expect(openButton.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(screen.queryByRole("region", { name: panelName })).toBeNull();

    const documentClickSpy = vi.fn();
    document.addEventListener("click", documentClickSpy);

    try {
      // Returns false only because the handler called preventDefault().
      expect(fireEvent.click(dragButton)).toBe(false);
      // Never reaches document only because the handler called stopPropagation().
      expect(documentClickSpy).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("click", documentClickSpy);
    }

    expect(screen.getByRole("button", { name: "Open subtasks menu" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(screen.queryByRole("region", { name: panelName })).toBeNull();
  });

  test("removes list-row transitions when reduced motion is requested", async () => {
    const defaultRender = await renderListWorkspace();
    const defaultRow = screen
      .getByRole("button", { name: "Drag Visible task alpha" })
      .closest(".relative.isolate") as HTMLElement;
    expect(defaultRow.style.transition).toBe("transform 200ms");
    defaultRender.unmount();

    const matchMedia = vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    vi.stubGlobal("matchMedia", matchMedia);

    try {
      await renderListWorkspace();
      const reducedMotionRow = screen
        .getByRole("button", { name: "Drag Visible task alpha" })
        .closest(".relative.isolate") as HTMLElement;

      await waitFor(() => expect(reducedMotionRow.style.transition).toBe(""));
      expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("BoardWorkspace note autosave", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("flushes a pending draft once on unmount without an abort signal", async () => {
    const { unmount } = renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), { target: { value: "Leaving early" } });
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/boards/alpha/note", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Leaving early", base: "" }), keepalive: true,
    });
  });

  test("pagehide flush survives unmount and sends a pending draft only once", async () => {
    const flush = deferred<Response>();
    fetchMock.mockImplementationOnce(() => flush.promise);
    const { unmount } = renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), { target: { value: "Hidden page" } });
    fireEvent(window, new Event("pagehide"));
    expect(fetchMock).toHaveBeenCalledOnce();
    fireEvent(window, new Event("pagehide"));
    unmount();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1]).toEqual({
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Hidden page", base: "" }), keepalive: true,
    });
    await act(async () => { flush.resolve(new Response(null, { status: 200 })); await flush.promise; });
  });

  test("does not flush when the draft is unchanged or already saved", async () => {
    const { unmount } = renderWorkspace();
    fireEvent(window, new Event("pagehide"));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), { target: { value: "Already saved" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    fireEvent(window, new Event("pagehide"));
    unmount();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1].keepalive).toBeUndefined();
  });

  test("flushes an in-flight autosave independently of its aborted controller", async () => {
    const autosave = deferred<Response>();
    fetchMock.mockImplementationOnce(() => autosave.promise);
    const { unmount } = renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), { target: { value: "In flight" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    unmount();
    expect(signal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ keepalive: true });
    expect(fetchMock.mock.calls[1][1].signal).toBeUndefined();
    await act(async () => { autosave.reject(new Error("aborted")); await Promise.resolve(); });
  });

  test.each(["reject", "http"])("a failed %s flush can be retried on unmount", async (failure) => {
    if (failure === "reject") fetchMock.mockRejectedValueOnce(new Error("offline"));
    else fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const { unmount } = renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), { target: { value: "Retry draft" } });
    fireEvent(window, new Event("pagehide"));
    await act(async () => { await Promise.resolve(); });
    unmount();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].keepalive).toBe(true);
  });

  test("unmount without edits never flushes", () => {
    const { unmount } = renderWorkspace();
    unmount();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("an older flush finishing cannot clear the newer flush's deduplication", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    fetchMock.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const { unmount } = renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    const textarea = screen.getByPlaceholderText(notesPlaceholder);
    fireEvent.change(textarea, { target: { value: "First hidden draft" } });
    fireEvent(window, new Event("pagehide"));
    fireEvent.change(textarea, { target: { value: "Second hidden draft" } });
    fireEvent(window, new Event("pagehide"));
    await act(async () => { first.resolve(new Response(null, { status: 200 })); await first.promise; });
    fireEvent(window, new Event("pagehide"));
    unmount();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].body).toBe(JSON.stringify({ content: "Second hidden draft", base: "" }));
    await act(async () => { second.resolve(new Response(null, { status: 200 })); await second.promise; });
  });

  test("saves after the debounce and returns the indicator to idle", async () => {
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));

    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), {
      target: { value: "A decision worth saving" },
    });

    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/boards/alpha/note",
      expect.objectContaining({
        body: JSON.stringify({ content: "A decision worth saving", base: "" }),
        method: "PATCH",
      }),
    );
    expect(screen.getByRole("status").textContent).toContain("Saved");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });

    expect(screen.queryByRole("status")).toBeNull();
  });

  test("collapses rapid edits into one save with the latest content", async () => {
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    const textarea = screen.getByPlaceholderText(notesPlaceholder);

    fireEvent.change(textarea, { target: { value: "First draft" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    fireEvent.change(textarea, { target: { value: "Latest draft" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/boards/alpha/note",
      expect.objectContaining({
        body: JSON.stringify({ content: "Latest draft", base: "" }),
        method: "PATCH",
      }),
    );
  });

  test("preserves a newer save status when the prior saved reset fires", async () => {
    const secondSave = deferred<Response>();
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockImplementationOnce(() => secondSave.promise);
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    const textarea = screen.getByPlaceholderText(notesPlaceholder);

    fireEvent.change(textarea, { target: { value: "First saved draft" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(screen.getByRole("status").textContent).toContain("Saved");

    fireEvent.change(textarea, { target: { value: "Newer pending draft" } });
    expect(screen.getByRole("status").textContent).toContain("Saving");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status").textContent).toContain("Saving");

    await act(async () => {
      secondSave.resolve(new Response(null, { status: 200 }));
      await secondSave.promise;
    });
    expect(screen.getByRole("status").textContent).toContain("Saved");
  });

  test.each([
    { expected: "Note request failed", reason: new Error("Note request failed") },
    { expected: "Unable to save notes.", reason: "network down" },
  ])("shows $expected when the note request rejects", async ({ expected, reason }) => {
    fetchMock.mockRejectedValueOnce(reason);
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));

    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), {
      target: { value: `Rejected note: ${expected}` },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(screen.getByRole("status").textContent).toContain(expected);
  });

  test("ignores an aborted failure after a newer save replaces its controller", async () => {
    const firstSave = deferred<Response>();
    const secondSave = deferred<Response>();
    fetchMock
      .mockImplementationOnce(() => firstSave.promise)
      .mockImplementationOnce(() => secondSave.promise);
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    const textarea = screen.getByPlaceholderText(notesPlaceholder);

    fireEvent.change(textarea, { target: { value: "Superseded draft" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(screen.getByRole("status").textContent).toContain("Saving");

    fireEvent.change(textarea, { target: { value: "Replacement draft" } });
    await act(async () => {
      firstSave.reject(new Error("Superseded request failed"));
      await Promise.resolve();
    });

    expect(screen.getByRole("status").textContent).toContain("Saving");
    expect(screen.queryByText("Superseded request failed")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      secondSave.resolve(new Response(null, { status: 200 }));
      await secondSave.promise;
    });
    expect(screen.getByRole("status").textContent).toContain("Saved");
  });

  test("shows the server message when saving fails", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: "Notes are temporarily unavailable" }), {
        headers: { "Content-Type": "application/json" },
        status: 500,
      }),
    );
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));

    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), {
      target: { value: "This save will fail" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(screen.getByRole("status").textContent).toContain(
      "Notes are temporarily unavailable",
    );
  });

  test("shows the fallback when a failed note response body is malformed", async () => {
    fetchMock.mockResolvedValueOnce(malformedResponse());
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));

    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), {
      target: { value: "This malformed save will fail" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(screen.getByRole("status").textContent).toBe("Not saved. Unable to save notes.");
  });

  test.each([
    { expected: "Notes are throttled Try again in 7s.", retryAfter: "7" },
    { expected: "Notes are throttled", retryAfter: undefined },
  ])("formats 429 note failures with Retry-After $retryAfter", async ({ expected, retryAfter }) => {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (retryAfter) {
      headers.set("Retry-After", retryAfter);
    }
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: "Notes are throttled" }), {
        headers,
        status: 429,
      }),
    );
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));

    fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), {
      target: { value: `Rate-limited note ${retryAfter ?? "without retry"}` },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(screen.getByRole("status").textContent).toBe(`Not saved. ${expected}`);
  });

  test("throws a clear error when abort support is unavailable", () => {
    renderWorkspace();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    vi.stubGlobal("AbortController", undefined);

    try {
      expect(globalThis.AbortController).toBeUndefined();
      expect(() =>
        fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), {
          target: { value: "Cannot create an abort handle" },
        }),
      ).toThrow("Abort support is unavailable.");
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/boards/alpha/note", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "Cannot create an abort handle", base: "" }), keepalive: true,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("BoardWorkspace device note recovery", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const conflictMessage = "An unsaved draft from this device was not restored because these notes changed elsewhere.";
  const restoredMessage = "Restored unsaved notes from this device.";
  const copy = { owner: "user-1", draft: "Device draft", base: "Server note" };
  const board = { ...boardSnapshot(), noteContent: "Server note" };
  async function advance(ms = 0) { await act(() => vi.advanceTimersByTimeAsync(ms)); }
  function edit(value: string) { fireEvent.change(screen.getByPlaceholderText(notesPlaceholder), { target: { value } }); }
  function mount(snapshot = board) {
    return render(<UnsavedNoteProvider ownerId={copy.owner}><ToastProvider><BoardWorkspace board={snapshot} /></ToastProvider></UnsavedNoteProvider>);
  }
  async function open() {
    const result = mount();
    await advance();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    return result;
  }
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(null, { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(async () => {
    cleanup();
    await advance();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test.each([
    { base: "Server note", kind: "matching-base" },
    { base: "Older server note", kind: "older-base" },
  ])("foreign $kind copy is removed without restoration, conflict or a request", async ({ base }) => {
    writeNoteDraft(board.id, { owner: "other-user", draft: "Foreign private draft", base });
    const result = mount(); // Provider and editor only: no AppShell or shell purge.
    await advance();
    expect(readNoteDraft(board.id)).toBeNull();
    expect(screen.queryByPlaceholderText(notesPlaceholder)).toBeNull();
    expect(screen.queryByText(restoredMessage)).toBeNull();
    expect(screen.queryByText(conflictMessage)).toBeNull();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    expect((screen.getByPlaceholderText(notesPlaceholder) as HTMLTextAreaElement).value).toBe(board.noteContent);
    await advance(800);
    fireEvent(window, new Event("pagehide"));
    result.unmount();
    await advance();
    expect(readNoteDraft(board.id)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a null current owner removes the copy without restoring or offering it", async () => {
    writeNoteDraft(board.id, copy);
    // Outside the provider, the navigation context's current owner is null.
    const result = render(<ToastProvider><BoardWorkspace board={board} /></ToastProvider>);
    await advance();
    expect(readNoteDraft(board.id)).toBeNull();
    expect(screen.queryByPlaceholderText(notesPlaceholder)).toBeNull();
    expect(screen.queryByText(restoredMessage)).toBeNull();
    expect(screen.queryByText(conflictMessage)).toBeNull();
    fireEvent.click(getNotesToolbarToggle("Show notes"));
    expect((screen.getByPlaceholderText(notesPlaceholder) as HTMLTextAreaElement).value).toBe(board.noteContent);
    await advance(800);
    fireEvent(window, new Event("pagehide"));
    result.unmount();
    await advance();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("every edit writes the current draft and its confirmed base; successful save removes it", async () => {
    await open();
    edit("First edit");
    expect(readNoteDraft(board.id)).toEqual({ owner: copy.owner, draft: "First edit", base: "Server note" });
    edit("Latest edit");
    expect(readNoteDraft(board.id)).toEqual({ owner: copy.owner, draft: "Latest edit", base: "Server note" });
    await advance(799);
    expect(fetchMock).not.toHaveBeenCalled();
    await advance(1);
    expect(readNoteDraft(board.id)).toBeNull();
    expect(screen.getByText("Saved")).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a failed save retains the copy; returning to confirmed text removes it without another request", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    await open();
    edit(copy.draft);
    await advance(800);
    expect(readNoteDraft(board.id)).toEqual(copy);
    expect(screen.getByText("Not saved. Unable to save notes.")).toBeDefined();
    edit(copy.base);
    expect(readNoteDraft(board.id)).toBeNull();
    await advance(800);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test.each([200, 500])("unmount writes the copy and a %s flush removes it only on success", async (status) => {
    const flush = deferred<Response>();
    fetchMock.mockImplementationOnce(() => flush.promise);
    const { unmount } = await open();
    edit(copy.draft);
    localStorage.removeItem(`wb.note-draft.${board.id}`);
    unmount();
    expect(readNoteDraft(board.id)).toEqual(copy);
    await act(async () => { flush.resolve(new Response(null, { status })); await flush.promise; });
    expect(readNoteDraft(board.id)).toEqual(status === 200 ? null : copy);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("pagehide rewrites a dirty copy if storage was cleared", async () => {
    await open();
    edit(copy.draft);
    localStorage.removeItem(`wb.note-draft.${board.id}`);
    fireEvent(window, new Event("pagehide"));
    expect(readNoteDraft(board.id)).toEqual(copy);
    await advance();
    expect(readNoteDraft(board.id)).toBeNull();
  });

  test("reads after mount and silently removes a copy equal to trimmed server text", async () => {
    writeNoteDraft(board.id, { owner: copy.owner, draft: "  Server note \n", base: "Old base" });
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    mount();
    expect(getItem).not.toHaveBeenCalledWith(`wb.note-draft.${board.id}`);
    expect(screen.queryByPlaceholderText(notesPlaceholder)).toBeNull();
    await advance();
    expect(readNoteDraft(board.id)).toBeNull();
    expect(screen.queryByText(restoredMessage)).toBeNull();
    expect(screen.queryByText(conflictMessage)).toBeNull();
    expect(screen.queryByPlaceholderText(notesPlaceholder)).toBeNull();
    await advance(800);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("matching trimmed base restores, opens notes, toasts, and autosaves", async () => {
    writeNoteDraft(board.id, { owner: copy.owner, draft: copy.draft, base: "  Server note\n" });
    mount();
    await advance();
    expect((screen.getByPlaceholderText(notesPlaceholder) as HTMLTextAreaElement).value).toBe(copy.draft);
    expect(screen.getByText(restoredMessage)).toBeDefined();
    expect(screen.queryByText(conflictMessage)).toBeNull();
    await advance(800);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/boards/alpha/note", expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ content: copy.draft, base: board.noteContent }),
    }));
    expect(readNoteDraft(board.id)).toBeNull();
    expect(screen.getByText("Saved")).toBeDefined();
  });

  test.each(["Restore draft", "Discard draft"])("changed base keeps server text and waits for %s", async (action) => {
    writeNoteDraft(board.id, { ...copy, base: "Older notes" });
    const result = mount();
    await advance();
    expect((screen.getByPlaceholderText(notesPlaceholder) as HTMLTextAreaElement).value).toBe(board.noteContent);
    expect(screen.getByText(conflictMessage)).toBeDefined();
    expect(screen.queryByText(restoredMessage)).toBeNull();
    await advance(800);
    expect(fetchMock).not.toHaveBeenCalled();
    // An unresolved conflict survives pagehide and a remount.
    fireEvent(window, new Event("pagehide"));
    result.unmount();
    expect(readNoteDraft(board.id)).toEqual({ ...copy, base: "Older notes" });
    mount();
    await advance();
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(screen.queryByText(conflictMessage)).toBeNull();
    await advance(800);
    if (action === "Restore draft") {
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/boards/alpha/note", expect.objectContaining({
        method: "PATCH", body: JSON.stringify({ content: copy.draft, base: board.noteContent }),
      }));
    } else {
      expect(fetchMock).not.toHaveBeenCalled();
      expect((screen.getByPlaceholderText(notesPlaceholder) as HTMLTextAreaElement).value).toBe(board.noteContent);
    }
    expect(readNoteDraft(board.id)).toBeNull();
  });

  test("without a device copy the panel stays closed and no toast or request appears", async () => {
    mount();
    await advance(800);
    expect(screen.queryByPlaceholderText(notesPlaceholder)).toBeNull();
    expect(screen.queryByText(restoredMessage)).toBeNull();
    expect(screen.queryByText(conflictMessage)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("remount after a slug-changing rename restores by ID and saves to the new slug", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const first = await open();
    edit(copy.draft);
    first.unmount();
    await advance();
    expect(readNoteDraft(board.id)).toEqual(copy);
    fetchMock.mockClear();
    mount({ ...board, slug: "renamed-alpha" });
    await advance();
    expect(screen.getByText(restoredMessage)).toBeDefined();
    expect((screen.getByPlaceholderText(notesPlaceholder) as HTMLTextAreaElement).value).toBe(copy.draft);
    await advance(800);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/boards/renamed-alpha/note", expect.objectContaining({
      body: JSON.stringify({ content: copy.draft, base: board.noteContent }), method: "PATCH",
    }));
    expect(readNoteDraft(board.id)).toBeNull();
  });

  test("an older flush success saves the current reverted draft exactly once and ends saved", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await open();
    edit(copy.draft);
    await advance(800);
    const flush = deferred<Response>();
    fetchMock.mockImplementationOnce(() => flush.promise);
    fireEvent(window, new Event("pagehide"));
    edit(board.noteContent);
    expect(readNoteDraft(board.id)).toBeNull();
    await advance(800);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => { flush.resolve(new Response(null, { status: 200 })); await flush.promise; });
    expect(readNoteDraft(board.id)).toEqual({ owner: copy.owner, draft: board.noteContent, base: copy.draft });
    await advance(800);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2]).toEqual(["/api/boards/alpha/note", expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ content: board.noteContent, base: copy.draft }),
    })]);
    expect(screen.getByText("Saved")).toBeDefined();
    expect(readNoteDraft(board.id)).toBeNull();
    await advance(2400);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test.each([undefined, "board-alpha"])("successful cleanup for %s is not undone by unmount or a pending flush", async (boardId) => {
    const flush = deferred<Response>();
    fetchMock.mockImplementationOnce(() => flush.promise);
    const result = await open();
    edit(copy.draft);
    fireEvent(window, new Event("pagehide"));
    act(() => clearNoteDrafts("other-board"));
    expect(readNoteDraft(board.id)).toEqual(copy);
    act(() => clearNoteDrafts(boardId));
    expect(readNoteDraft(board.id)).toBeNull();
    result.unmount();
    await act(async () => { flush.resolve(new Response(null, { status: 200 })); await flush.promise; });
    expect(readNoteDraft(board.id)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  test("clearing an idle editor cancels no timer and never recreates a copy", async () => {
    const result = await open();
    act(() => clearNoteDrafts());
    fireEvent(window, new Event("online"));
    result.unmount();
    await advance(800);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readNoteDraft(board.id)).toBeNull();
  });

  test("cleanup while a flush is pending prevents queued saves in a mounted editor", async () => {
    const flush = deferred<Response>();
    fetchMock.mockImplementationOnce(() => flush.promise);
    await open();
    edit(copy.draft);
    fireEvent(window, new Event("pagehide"));
    edit("Newer draft");
    await advance(800);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => clearNoteDrafts());
    await act(async () => { flush.resolve(new Response(null, { status: 200 })); await flush.promise; });
    await advance(800);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readNoteDraft(board.id)).toBeNull();
  });

  test("an edit during a pagehide flush waits and saves the latest draft just once", async () => {
    const flush = deferred<Response>();
    fetchMock.mockImplementationOnce(() => flush.promise);
    await open();
    edit(copy.draft);
    fireEvent(window, new Event("pagehide"));
    edit("Latest during flush");
    await advance(800);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { flush.resolve(new Response(null, { status: 200 })); await flush.promise; });
    await advance(800);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].body).toBe(JSON.stringify({ content: "Latest during flush", base: copy.draft }));
    expect(screen.getByText("Saved")).toBeDefined();
    expect(readNoteDraft(board.id)).toBeNull();
    await advance(1600);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

});
