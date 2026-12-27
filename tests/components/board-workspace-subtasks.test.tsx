// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { BoardWorkspace } from "@/components/board-workspace";
import type { BoardSnapshot, SerializedSubtask, SerializedTask } from "@/lib/data";

vi.mock("@dnd-kit/core", () => ({
  closestCenter: vi.fn(),
  DndContext: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DragOverlay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  KeyboardSensor: vi.fn(),
  MouseSensor: vi.fn(),
  pointerWithin: vi.fn(() => []),
  TouchSensor: vi.fn(),
  useDroppable: () => ({
    isOver: false,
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
    transition: undefined,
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

let fetchMock: ReturnType<typeof vi.fn>;

function subtask(overrides: Partial<SerializedSubtask> = {}): SerializedSubtask {
  return {
    id: "subtask-1",
    isComplete: false,
    priority: "LOW",
    sortOrder: 0,
    title: "Draft outline",
    ...overrides,
  };
}

function task(overrides: Partial<SerializedTask> = {}): SerializedTask {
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
    subtasks: [subtask()],
    title: "Visible task",
    ...overrides,
  };
}

function boardSnapshot(nextTask: SerializedTask): BoardSnapshot {
  return {
    description: null,
    iconKey: "briefcase",
    id: "board-test",
    name: "Test Board",
    noteContent: "",
    slug: "test-board",
    tasks: [nextTask],
  };
}

function apiResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

function malformedResponse(status = 500) {
  return new Response("<!doctype html><title>502</title>", {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function selectAttachmentForUpload() {
  const file = new File(["pdf-bytes"], "spec.pdf", { type: "application/pdf" });
  fireEvent.change(screen.getByLabelText("Upload attachment"), {
    target: { files: [file] },
  });
}

function requestJsonBody(init: unknown) {
  if (!init || typeof init !== "object" || !("body" in init)) {
    return null;
  }

  const body = (init as RequestInit).body;
  return typeof body === "string" ? JSON.parse(body) : null;
}

function usedWholeTaskSubtaskPatch(taskId: string) {
  return fetchMock.mock.calls.some(([url, init]) => {
    const request = init as RequestInit | undefined;
    return (
      String(url) === `/api/tasks/${taskId}` &&
      request?.method === "PATCH" &&
      Array.isArray(requestJsonBody(request)?.subtasks)
    );
  });
}

function openSubtasksPanel() {
  fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
  return screen.getByRole("region", { name: "Subtasks for Visible task" });
}

beforeEach(() => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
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
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("BoardWorkspace subtask panel granular API", () => {
  test("keeps the panel open for other keys and closes it on Escape", () => {
    render(<BoardWorkspace board={boardSnapshot(task())} />);
    const panelName = "Subtasks for Visible task";

    expect(screen.queryByRole("region", { name: panelName })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
    expect(screen.getByRole("region", { name: panelName })).toBeDefined();

    fireEvent.keyDown(window, { key: "Enter" });
    expect(screen.getByRole("region", { name: panelName })).toBeDefined();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: panelName })).toBeNull();
    expect(screen.getByRole("button", { name: "Open subtasks menu" })).toBeDefined();
  });

  test("closes the subtask panel when its toggle is clicked a second time", () => {
    render(<BoardWorkspace board={boardSnapshot(task())} />);
    const panelName = "Subtasks for Visible task";
    const openButton = screen.getByRole("button", { name: "Open subtasks menu" });

    expect(openButton.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: panelName })).toBeNull();
    fireEvent.click(openButton);

    const closeButton = screen.getByRole("button", { name: "Close subtasks menu" });
    expect(closeButton.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("region", { name: panelName })).toBeDefined();
    fireEvent.click(closeButton);

    expect(screen.queryByRole("region", { name: panelName })).toBeNull();
    expect(screen.getByRole("button", { name: "Open subtasks menu" })).toBeDefined();
  });

  test("flushes an edited subtask title on Enter", async () => {
    const initialTask = task();
    const renamedTask = task({
      subtasks: [subtask({ title: "Ready for review" })],
    });
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: renamedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);
    openSubtasksPanel();

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: "Ready for review" } });

    expect(fireEvent.keyDown(titleInput, { key: "Enter" })).toBe(false);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/subtasks/subtask-1");
    expect(init.method).toBe("PATCH");
    expect(requestJsonBody(init)).toEqual({ title: "Ready for review" });
    expect(await screen.findByDisplayValue("Ready for review")).toBeDefined();
  });

  test("reverts an edited subtask title on Escape", () => {
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />,
    );
    openSubtasksPanel();

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.focus(titleInput);
    fireEvent.change(titleInput, { target: { value: "Discard this edit" } });
    expect(titleInput.value).toBe("Discard this edit");

    const keepPanelOpen = (event: KeyboardEvent) => event.stopPropagation();
    document.addEventListener("keydown", keepPanelOpen);
    try {
      expect(fireEvent.keyDown(titleInput, { key: "Escape" })).toBe(false);
    } finally {
      document.removeEventListener("keydown", keepPanelOpen);
    }

    expect(screen.getByDisplayValue("Draft outline")).toBe(titleInput);
    expect(screen.getByDisplayValue("Check copy")).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("skips an unchanged subtask title and leaves the row available for reconciliation", async () => {
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    const reconciledTask = task({
      subtasks: [
        subtask({ title: "Server-reconciled title" }),
        { ...secondSubtask, isComplete: true },
      ],
    });
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: reconciledTask }));

    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />,
    );
    openSubtasksPanel();

    const unchangedTitle = screen.getByDisplayValue("Draft outline");
    expect(fireEvent.keyDown(unchangedTitle, { key: "Enter" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    const siblingRow = screen.getByDisplayValue("Check copy").closest(".group") as HTMLElement;
    fireEvent.click(within(siblingRow).getByRole("button", { name: "Mark subtask complete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/subtasks/subtask-2");
    expect(requestJsonBody(init)).toEqual({ isComplete: true });
    expect(await screen.findByDisplayValue("Server-reconciled title")).toBeDefined();
  });

  test("preserves an in-progress title for a subtask without a server id during reconciliation", async () => {
    const idlessSubtask = subtask({ id: "", title: "Original title" });
    const sibling = subtask({ id: "subtask-2", sortOrder: 1, title: "Check copy" });
    const response = deferred<Response>();
    fetchMock.mockReturnValueOnce(response.promise);

    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [idlessSubtask, sibling] }))} />,
    );
    const panel = within(openSubtasksPanel());
    const siblingRow = panel.getByDisplayValue("Check copy").closest(".group") as HTMLElement;
    fireEvent.click(within(siblingRow).getByRole("button", { name: "Mark subtask complete" }));

    const title = panel.getByDisplayValue("Original title");
    act(() => title.focus());
    fireEvent.change(title, { target: { value: "In-progress draft" } });

    await act(async () => {
      response.resolve(
        apiResponse({
          ok: true,
          task: task({
            subtasks: [
              { ...idlessSubtask, title: "Server copy" },
              { ...sibling, isComplete: true, title: "Reviewed copy" },
            ],
          }),
        }),
      );
    });

    expect(panel.getByDisplayValue("Reviewed copy")).toBeDefined();
    expect(panel.getByDisplayValue("In-progress draft")).toBe(title);
    expect(panel.queryByDisplayValue("Server copy")).toBeNull();
    expect(document.activeElement).toBe(title);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/subtasks/subtask-2",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  test("ignores superseded subtask title successes and failures", async () => {
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    const firstRequest = deferred<Response>();
    const secondRequest = deferred<Response>();
    const thirdRequest = deferred<Response>();
    fetchMock
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise)
      .mockReturnValueOnce(thirdRequest.promise);

    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />,
    );
    openSubtasksPanel();

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: "First rename" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    expect(titleInput.disabled).toBe(false);
    fireEvent.change(titleInput, { target: { value: "Second rename" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    await act(async () => {
      firstRequest.resolve(
        apiResponse({
          ok: true,
          task: task({
            subtasks: [
              subtask({ title: "First rename" }),
              { ...secondSubtask, title: "Stale sibling title" },
            ],
          }),
        }),
      );
      await firstRequest.promise;
    });

    expect(screen.getByDisplayValue("Second rename")).toBe(titleInput);
    expect(screen.getByDisplayValue("Check copy")).toBeDefined();
    expect(screen.queryByDisplayValue("Stale sibling title")).toBeNull();

    fireEvent.change(titleInput, { target: { value: "Final rename" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    await act(async () => {
      secondRequest.reject(new Error("Superseded rename failed."));
      await secondRequest.promise.catch(() => undefined);
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByDisplayValue("Final rename")).toBe(titleInput);

    await act(async () => {
      thirdRequest.resolve(
        apiResponse({
          ok: true,
          task: task({ subtasks: [subtask({ title: "Final rename" }), secondSubtask] }),
        }),
      );
      await thirdRequest.promise;
    });

    expect(await screen.findByDisplayValue("Final rename")).toBe(titleInput);
  });

  test("reverts a failed subtask title without changing sibling rows", async () => {
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    const request = deferred<Response>();
    fetchMock.mockReturnValueOnce(request.promise);

    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />,
    );
    openSubtasksPanel();

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: "Rejected rename" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.getByDisplayValue("Rejected rename")).toBe(titleInput);
    expect(screen.getByDisplayValue("Check copy")).toBeDefined();

    await act(async () => {
      request.reject(new Error("Rename request failed."));
      await request.promise.catch(() => undefined);
    });

    expect((await screen.findByRole("alert")).textContent).toBe("Rename request failed.");
    expect(screen.getByDisplayValue("Draft outline")).toBe(titleInput);
    expect(screen.getByDisplayValue("Check copy")).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("uses a rollback row title when a server reconcile evicted its title cache", async () => {
    vi.useFakeTimers();
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    const removeRequest = deferred<Response>();
    const siblingRequest = deferred<Response>();
    fetchMock
      .mockReturnValueOnce(removeRequest.promise)
      .mockReturnValueOnce(siblingRequest.promise);

    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />,
    );
    openSubtasksPanel();
    await act(async () => {
      await Promise.resolve();
    });

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: "Dirty rollback title" } });
    const removedRow = titleInput.closest(".group") as HTMLElement;
    fireEvent.click(within(removedRow).getByRole("button", { name: "Remove subtask" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue("Dirty rollback title")).toBeNull();

    const siblingRow = screen.getByDisplayValue("Check copy").closest(".group") as HTMLElement;
    fireEvent.click(within(siblingRow).getByRole("button", { name: "Mark subtask complete" }));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      siblingRequest.resolve(
        apiResponse({
          ok: true,
          task: task({ subtasks: [{ ...secondSubtask, isComplete: true }] }),
        }),
      );
      await siblingRequest.promise;
      await Promise.resolve();
    });
    expect(
      within(siblingRow).getByRole("button", { name: "Mark subtask incomplete" }),
    ).toBeDefined();

    await act(async () => {
      removeRequest.resolve(apiResponse({ message: "Subtask removal failed." }, 500));
      await removeRequest.promise;
      await Promise.resolve();
    });

    const restoredTitle = screen.getByDisplayValue("Dirty rollback title");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fireEvent.keyDown(restoredTitle, { key: "Enter" })).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("falls back to a restored row title after a reconcile evicts its title cache", async () => {
    vi.useFakeTimers();
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    const removeRequest = deferred<Response>();
    const siblingRequest = deferred<Response>();
    fetchMock
      .mockReturnValueOnce(removeRequest.promise)
      .mockReturnValueOnce(siblingRequest.promise);

    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />,
    );
    openSubtasksPanel();
    await act(async () => {
      await Promise.resolve();
    });

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: "Dirty cached title" } });
    const removedRow = titleInput.closest(".group") as HTMLElement;
    fireEvent.click(within(removedRow).getByRole("button", { name: "Remove subtask" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue("Dirty cached title")).toBeNull();

    const siblingRow = screen.getByDisplayValue("Check copy").closest(".group") as HTMLElement;
    fireEvent.click(within(siblingRow).getByRole("button", { name: "Mark subtask complete" }));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      siblingRequest.resolve(
        apiResponse({
          ok: true,
          task: task({ subtasks: [{ ...secondSubtask, isComplete: true }] }),
        }),
      );
      await siblingRequest.promise;
      await Promise.resolve();
    });

    await act(async () => {
      removeRequest.resolve(apiResponse({ message: "Subtask removal failed." }, 500));
      await removeRequest.promise;
      await Promise.resolve();
    });

    const restoredTitle = screen.getByDisplayValue("Dirty cached title") as HTMLTextAreaElement;
    fireEvent.change(restoredTitle, { target: { value: "Cache-miss edit" } });
    expect(restoredTitle.value).toBe("Cache-miss edit");
    expect(vi.getTimerCount()).toBe(0);

    const keepPanelOpen = (event: KeyboardEvent) => event.stopPropagation();
    document.addEventListener("keydown", keepPanelOpen);
    try {
      expect(fireEvent.keyDown(restoredTitle, { key: "Escape" })).toBe(false);
    } finally {
      document.removeEventListener("keydown", keepPanelOpen);
    }

    expect(restoredTitle.value).toBe("Cache-miss edit");
    expect(screen.getByDisplayValue("Check copy")).toBeDefined();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(650);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("uses the generic rename error after a concurrent removal evicts the title cache", async () => {
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    const renameRequest = deferred<Response>();
    fetchMock
      .mockReturnValueOnce(renameRequest.promise)
      .mockResolvedValueOnce(
        apiResponse({
          ok: true,
          task: task({ subtasks: [{ ...secondSubtask, title: "Sibling after delete" }] }),
        }),
      );

    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />,
    );
    openSubtasksPanel();

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: "Rejected after removal" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const renamedRow = screen.getByDisplayValue("Rejected after removal").closest(
      ".group",
    ) as HTMLElement;
    const removeButton = within(renamedRow).getByRole("button", {
      name: "Remove subtask",
    }) as HTMLButtonElement;
    expect(removeButton.disabled).toBe(false);
    fireEvent.click(removeButton);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByDisplayValue("Sibling after delete")).toBeDefined();
    expect(screen.queryByDisplayValue("Rejected after removal")).toBeNull();

    await act(async () => {
      renameRequest.reject("network down");
      await renameRequest.promise.catch(() => undefined);
    });

    expect((await screen.findByRole("alert")).textContent).toBe("Unable to rename subtask.");
    expect(screen.queryByDisplayValue("Rejected after removal")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("keeps a newer dirty title through a vanished-row commit and failed removal", async () => {
    vi.useFakeTimers();
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    const renameRequest = deferred<Response>();
    const removeRequest = deferred<Response>();
    const reconcileRequest = deferred<Response>();
    fetchMock
      .mockReturnValueOnce(renameRequest.promise)
      .mockReturnValueOnce(removeRequest.promise)
      .mockReturnValueOnce(reconcileRequest.promise);

    render(
      <BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />,
    );
    openSubtasksPanel();

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: "First saved title" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(titleInput, { target: { value: "Newer local draft" } });
    await act(async () => {
      renameRequest.resolve(
        apiResponse({
          ok: true,
          task: task({ subtasks: [subtask({ title: "First saved title" }), secondSubtask] }),
        }),
      );
      await renameRequest.promise;
      await Promise.resolve();
    });
    expect(screen.getByDisplayValue("Newer local draft")).toBe(titleInput);

    const editedRow = titleInput.closest(".group") as HTMLElement;
    const removeButton = within(editedRow).getByRole("button", {
      name: "Remove subtask",
    }) as HTMLButtonElement;
    expect(removeButton.disabled).toBe(false);
    fireEvent.click(removeButton);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByDisplayValue("Newer local draft")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(650);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      removeRequest.resolve(apiResponse({ message: "Subtask removal failed." }, 500));
      await removeRequest.promise;
      await Promise.resolve();
    });
    expect(screen.getByDisplayValue("Newer local draft")).toBeDefined();

    const siblingRow = screen.getByDisplayValue("Check copy").closest(".group") as HTMLElement;
    fireEvent.click(within(siblingRow).getByRole("button", { name: "Mark subtask complete" }));
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await act(async () => {
      reconcileRequest.resolve(
        apiResponse({
          ok: true,
          task: task({
            subtasks: [
              subtask({ title: "Server-reconciled title" }),
              { ...secondSubtask, isComplete: true },
            ],
          }),
        }),
      );
      await reconcileRequest.promise;
      await Promise.resolve();
    });
    expect(screen.getByDisplayValue("Newer local draft")).toBeDefined();
    expect(screen.queryByDisplayValue("Server-reconciled title")).toBeNull();
  });

  test("rolls back a failed subtask patch without changing sibling rows", async () => {
    const secondSubtask = subtask({
      id: "subtask-2",
      priority: "NONE",
      sortOrder: 1,
      title: "Check copy",
    });
    const request = deferred<Response>();
    fetchMock.mockReturnValueOnce(request.promise);

    render(<BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), secondSubtask] }))} />);
    openSubtasksPanel();

    const changedRow = screen.getByDisplayValue("Draft outline").closest(".group") as HTMLElement;
    const siblingRow = screen.getByDisplayValue("Check copy").closest(".group") as HTMLElement;
    fireEvent.click(within(changedRow).getByRole("button", { name: "Mark subtask complete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      within(changedRow)
        .getByRole("button", { name: "Mark subtask incomplete" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      within(siblingRow)
        .getByRole("button", { name: "Mark subtask complete" })
        .getAttribute("aria-pressed"),
    ).toBe("false");

    await act(async () => {
      request.reject(new Error("Subtask patch failed."));
      await request.promise.catch(() => undefined);
    });

    expect((await screen.findByRole("alert")).textContent).toBe("Subtask patch failed.");
    expect(
      within(changedRow)
        .getByRole("button", { name: "Mark subtask complete" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    expect(
      within(siblingRow)
        .getByRole("button", { name: "Mark subtask complete" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  test("shows the generic error and rolls back a non-Error subtask patch rejection", async () => {
    fetchMock.mockRejectedValueOnce("network down");

    render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    const row = screen.getByDisplayValue("Draft outline").closest(".group") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Mark subtask complete" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Unable to save.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      within(row)
        .getByRole("button", { name: "Mark subtask complete" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  test("toggles and adds subtasks through granular endpoints", async () => {
    const initialTask = task();
    const toggledTask = task({
      subtasks: [subtask({ isComplete: true })],
    });
    const addedTask = task({
      subtasks: [
        subtask({ isComplete: true }),
        subtask({
          id: "subtask-2",
          isComplete: false,
          priority: "NONE",
          sortOrder: 1,
          title: "Review copy",
        }),
      ],
    });

    fetchMock
      .mockResolvedValueOnce(apiResponse({ ok: true, task: toggledTask }))
      .mockResolvedValueOnce(apiResponse({ ok: true, task: addedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));

    expect(screen.getByDisplayValue("Draft outline")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Mark subtask complete" }).getAttribute("aria-pressed"),
    ).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Mark subtask complete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [toggleUrl, toggleInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(toggleUrl).toMatch(/^\/api\/subtasks\/subtask-1$/);
    expect(toggleInit.method).toBe("PATCH");
    expect(requestJsonBody(toggleInit)).toEqual({ isComplete: true });
    expect(usedWholeTaskSubtaskPatch(initialTask.id)).toBe(false);

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed"),
      ).toBe("true");
    });

    const addInput = screen.getByRole("textbox", { name: "Add subtask" }) as HTMLInputElement;
    addInput.focus();
    fireEvent.change(addInput, { target: { value: "Review copy" } });
    fireEvent.keyDown(addInput, { key: "Enter" });

    expect(addInput.value).toBe("");
    await waitFor(() => expect(document.activeElement).toBe(addInput));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const [addUrl, addInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(addUrl).toBe(`/api/tasks/${initialTask.id}/subtasks`);
    expect(addInit.method).toBe("POST");
    expect(requestJsonBody(addInit)).toEqual({ priority: "NONE", title: "Review copy" });

    await waitFor(() => expect(screen.getByDisplayValue("Review copy")).toBeDefined());
    expect(
      screen.getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  test("ignores empty and whitespace-only subtask additions", () => {
    render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    const addInput = screen.getByRole("textbox", { name: "Add subtask" }) as HTMLInputElement;
    expect(addInput.disabled).toBe(false);
    fireEvent.blur(addInput);
    fireEvent.change(addInput, { target: { value: "   " } });
    expect(fireEvent.keyDown(addInput, { key: "Enter" })).toBe(false);

    expect(addInput.value).toBe("   ");
    expect(screen.getAllByRole("textbox", { name: "Subtask title" })).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("removes an optimistic add when the server returns no created subtask", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: task() }));

    render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    const addInput = screen.getByRole("textbox", { name: "Add subtask" });
    fireEvent.change(addInput, { target: { value: "Missing from response" } });
    fireEvent.keyDown(addInput, { key: "Enter" });

    expect(screen.getByDisplayValue("Missing from response")).toBeDefined();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByDisplayValue("Missing from response")).toBeNull());
    expect(screen.getByDisplayValue("Draft outline")).toBeDefined();
  });

  test.each([
    {
      error: new Error("Subtask creation failed."),
      kind: "Error",
      message: "Subtask creation failed.",
    },
    { error: "network down", kind: "non-Error", message: "Unable to add subtask." },
  ])("removes a failed optimistic add and shows the $kind rejection message", async ({
    error,
    message,
  }) => {
    fetchMock.mockRejectedValueOnce(error);

    render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    const addInput = screen.getByRole("textbox", { name: "Add subtask" });
    fireEvent.change(addInput, { target: { value: "Rejected subtask" } });
    fireEvent.keyDown(addInput, { key: "Enter" });

    expect(screen.getByDisplayValue("Rejected subtask")).toBeDefined();
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(screen.queryByDisplayValue("Rejected subtask")).toBeNull();
    expect(screen.getByDisplayValue("Draft outline")).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("shows the fallback when a failed create response body is malformed", async () => {
    fetchMock.mockResolvedValueOnce(malformedResponse());

    render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    const addInput = screen.getByRole("textbox", { name: "Add subtask" });
    fireEvent.change(addInput, { target: { value: "Malformed response subtask" } });
    fireEvent.keyDown(addInput, { key: "Enter" });

    expect(screen.getByDisplayValue("Malformed response subtask")).toBeDefined();
    expect((await screen.findByRole("alert")).textContent).toBe("Unable to add subtask.");
    expect(screen.queryByDisplayValue("Malformed response subtask")).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  test("adds a subtask on blur without refocusing the add input", async () => {
    const addedTask = task({
      subtasks: [
        subtask(),
        subtask({
          id: "subtask-2",
          priority: "NONE",
          sortOrder: 1,
          title: "Added on blur",
        }),
      ],
    });
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: addedTask }));

    render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    const addInput = screen.getByRole("textbox", { name: "Add subtask" }) as HTMLInputElement;
    fireEvent.focus(addInput);
    fireEvent.change(addInput, { target: { value: "Added on blur" } });
    fireEvent.blur(addInput);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/tasks/task-active/subtasks");
    expect(init.method).toBe("POST");
    expect(requestJsonBody(init)).toEqual({ priority: "NONE", title: "Added on blur" });
    expect(await screen.findByDisplayValue("Added on blur")).toBeDefined();
    expect(document.activeElement).not.toBe(addInput);
  });

  test("leaves a non-Enter key in the add input unhandled", () => {
    render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    const addInput = screen.getByRole("textbox", { name: "Add subtask" }) as HTMLInputElement;
    fireEvent.change(addInput, { target: { value: "Keep typing" } });

    expect(fireEvent.keyDown(addInput, { key: "a" })).toBe(true);
    expect(addInput.value).toBe("Keep typing");
    expect(screen.getAllByRole("textbox", { name: "Subtask title" })).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("debounces inline title edits through the granular endpoint", async () => {
    vi.useFakeTimers();
    const initialTask = task();
    const renamedTask = task({
      subtasks: [subtask({ title: "Draft outline updated" })],
    });

    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: renamedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Draft outline updated" } });

    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(650);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [renameUrl, renameInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(renameUrl).toBe("/api/subtasks/subtask-1");
    expect(renameInit.method).toBe("PATCH");
    expect(requestJsonBody(renameInit)).toEqual({ title: "Draft outline updated" });
    expect(usedWholeTaskSubtaskPatch(initialTask.id)).toBe(false);
  });

  test("clears a pending inline title save when the panel unmounts", async () => {
    vi.useFakeTimers();
    const { unmount } = render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    fireEvent.change(screen.getByDisplayValue("Draft outline"), {
      target: { value: "Edited before unmount" },
    });
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(650);
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("cancels a pending title debounce when the original title is restored", async () => {
    vi.useFakeTimers();

    render(<BoardWorkspace board={boardSnapshot(task())} />);
    openSubtasksPanel();

    const titleInput = screen.getByDisplayValue("Draft outline") as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: "Temporary title" } });
    expect(vi.getTimerCount()).toBe(1);

    fireEvent.change(titleInput, { target: { value: "Draft outline" } });
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(650);
    });

    expect(titleInput.value).toBe("Draft outline");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("normalizes a whitespace-only subtask title to Untitled", async () => {
    const initialTask = task();
    const renamedTask = task({
      subtasks: [subtask({ title: "Untitled" })],
    });
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: renamedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);
    fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
    const titleInput = screen.getByDisplayValue("Draft outline");
    fireEvent.change(titleInput, { target: { value: "   " } });
    fireEvent.blur(titleInput);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [renameUrl, renameInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(renameUrl).toBe("/api/subtasks/subtask-1");
    expect(requestJsonBody(renameInit)).toEqual({ title: "Untitled" });
    expect(await screen.findByDisplayValue("Untitled")).toBeDefined();
  });

  test("keeps a focused dirty title while toggling another row", async () => {
    vi.useFakeTimers();
    const initialTask = task({
      subtasks: [
        subtask(),
        subtask({
          id: "subtask-2",
          priority: "NONE",
          sortOrder: 1,
          title: "Check copy",
        }),
      ],
    });
    const titleSavedTask = task({
      subtasks: [
        subtask({ title: "Half-written title" }),
        subtask({
          id: "subtask-2",
          priority: "NONE",
          sortOrder: 1,
          title: "Check copy",
        }),
      ],
    });
    const staleToggleTask = task({
      subtasks: [
        subtask(),
        subtask({
          id: "subtask-2",
          isComplete: true,
          priority: "NONE",
          sortOrder: 1,
          title: "Check copy",
        }),
      ],
    });

    fetchMock
      .mockResolvedValueOnce(apiResponse({ ok: true, task: titleSavedTask }))
      .mockResolvedValueOnce(apiResponse({ ok: true, task: staleToggleTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));

    const firstTitle = screen.getByDisplayValue("Draft outline") as HTMLInputElement;
    fireEvent.focus(firstTitle);
    fireEvent.change(firstTitle, { target: { value: "Half-written title" } });
    fireEvent.blur(firstTitle);

    const secondToggle = screen.getAllByRole("button", { name: "Mark subtask complete" })[1];
    fireEvent.click(secondToggle);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [renameUrl, renameInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(renameUrl).toBe("/api/subtasks/subtask-1");
    expect(renameInit.method).toBe("PATCH");
    expect(requestJsonBody(renameInit)).toEqual({ title: "Half-written title" });

    const [toggleUrl, toggleInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(toggleUrl).toBe("/api/subtasks/subtask-2");
    expect(toggleInit.method).toBe("PATCH");
    expect(requestJsonBody(toggleInit)).toEqual({ isComplete: true });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByDisplayValue("Half-written title")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(usedWholeTaskSubtaskPatch(initialTask.id)).toBe(false);
  });

  test("editing priority in the detail modal patches the task", async () => {
    const initialTask = task();
    const updatedTask = task({ priority: "URGENT" });

    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: updatedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Task priority" }), {
      target: { value: "URGENT" },
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/tasks/task-active");
    expect(init.method).toBe("PATCH");
    expect(requestJsonBody(init)?.priority).toBe("URGENT");

    // The server response is applied asynchronously, and the task renders in both
    // the card and the open detail modal. Await the re-render so PriorityBadge's
    // non-NONE branch is exercised deterministically rather than racing teardown.
    expect((await screen.findAllByText("Urgent")).length).toBeGreaterThan(0);
  });

  test("editing recurrence in the detail modal patches the task", async () => {
    const initialTask = task();
    const updatedTask = task({ recurrence: "WEEKLY" });

    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: updatedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Task recurrence" }), {
      target: { value: "WEEKLY" },
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/tasks/task-active");
    expect(init.method).toBe("PATCH");
    expect(requestJsonBody(init)?.recurrence).toBe("WEEKLY");
  });

  test("editing the title in the detail modal patches the task", async () => {
    const initialTask = task({ title: "Original title" });
    const updatedTask = task({ title: "Renamed in modal" });
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: updatedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    const input = screen.getByRole("textbox", { name: "Task title" });
    fireEvent.change(input, { target: { value: "Renamed in modal" } });
    fireEvent.blur(input);

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === `/api/tasks/${initialTask.id}` &&
            (init as RequestInit)?.method === "PATCH",
        ),
      ).toBe(true),
    );
    const patch = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === `/api/tasks/${initialTask.id}` &&
        (init as RequestInit)?.method === "PATCH",
    );
    expect(requestJsonBody(patch![1])?.title).toBe("Renamed in modal");
  });

  test("an empty title in the detail modal is not saved", async () => {
    const initialTask = task({ title: "Keep me" });

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    const input = screen.getByRole("textbox", { name: "Task title" });
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.blur(input);

    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url) === `/api/tasks/${initialTask.id}` &&
          (init as RequestInit)?.method === "PATCH",
      ),
    ).toBe(false);
  });

  test("adds a label in the detail modal", async () => {
    const initialTask = task();
    const updatedTask = task({
      labels: [{ id: "label-1", text: "Urgent", color: "#ef4444", sortOrder: 0 }],
    });

    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: updatedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.change(screen.getByRole("textbox", { name: "New label text" }), {
      target: { value: "Urgent" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add label" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/api/tasks/${initialTask.id}/labels`);
    expect(init.method).toBe("POST");
    expect(requestJsonBody(init)?.text).toBe("Urgent");

    await waitFor(() => expect(screen.getAllByText("Urgent").length).toBeGreaterThan(0));
  });

  test("shows an error when adding a label fails", async () => {
    const initialTask = task();
    fetchMock.mockResolvedValueOnce(apiResponse({ message: "That label already exists." }, 409));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    const input = screen.getByRole("textbox", { name: "New label text" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Urgent" } });
    fireEvent.click(screen.getByRole("button", { name: "Add label" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("That label already exists."),
    );
    expect(input.value).toBe("Urgent");
  });

  test("shows an error and keeps the label when removing it fails", async () => {
    const initialTask = task({
      labels: [{ id: "label-1", text: "Urgent", color: "#ef4444", sortOrder: 0 }],
    });
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove label Urgent" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to remove label."),
    );
    expect(screen.getByRole("button", { name: "Remove label Urgent" })).toBeDefined();
  });

  test("adds a checklist item in the detail modal", async () => {
    const initialTask = task();
    const updatedTask = task({
      checklist: [{ id: "check-1", text: "Verify copy", isComplete: false, sortOrder: 0 }],
    });

    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true, task: updatedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.change(screen.getByRole("textbox", { name: "New checklist item" }), {
      target: { value: "Verify copy" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add checklist item" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/api/tasks/${initialTask.id}/checklist`);
    expect(init.method).toBe("POST");
    expect(requestJsonBody(init)?.text).toBe("Verify copy");

    await waitFor(() => expect(screen.getByText("Verify copy")).toBeDefined());
  });

  test("shows an error when adding a checklist item fails", async () => {
    const initialTask = task();
    fetchMock.mockResolvedValueOnce(
      apiResponse({ message: "Checklist items are temporarily unavailable." }, 503),
    );

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    const input = screen.getByRole("textbox", {
      name: "New checklist item",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Verify copy" } });
    fireEvent.click(screen.getByRole("button", { name: "Add checklist item" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Checklist items are temporarily unavailable.",
      ),
    );
    expect(input.value).toBe("Verify copy");
  });

  test("shows an error and keeps a checklist item incomplete when toggling fails", async () => {
    const initialTask = task({
      checklist: [{ id: "check-1", text: "Verify copy", isComplete: false, sortOrder: 0 }],
    });
    fetchMock.mockResolvedValueOnce(
      apiResponse({ message: "Checklist update was rejected." }, 409),
    );

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark checklist item complete" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Checklist update was rejected."),
    );
    expect(
      screen
        .getByRole("button", { name: "Mark checklist item complete" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  test("shows an error and keeps the checklist item when removing it fails", async () => {
    const initialTask = task({
      checklist: [{ id: "check-1", text: "Verify copy", isComplete: false, sortOrder: 0 }],
    });
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove checklist item Verify copy" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to remove checklist item."),
    );
    expect(
      screen.getByRole("button", { name: "Remove checklist item Verify copy" }),
    ).toBeDefined();
    expect(screen.getByText("Verify copy")).toBeDefined();
  });

  test("uploads an attachment in the detail modal", async () => {
    const initialTask = task();
    const updatedTask = task({
      attachments: [
        {
          contentType: "application/pdf",
          createdAt: "2026-01-01T00:00:00.000Z",
          fileName: "spec.pdf",
          id: "att-1",
          size: 2048,
        },
      ],
    });

    fetchMock
      .mockResolvedValueOnce(
        apiResponse({
          ok: true,
          path: "tasks/task-active/abc",
          token: "tok",
          uploadUrl: "https://signed.example/upload",
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(apiResponse({ ok: true, task: updatedTask }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));

    const file = new File(["pdf-bytes"], "spec.pdf", { type: "application/pdf" });
    const input = screen.getByLabelText("Upload attachment") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    const [urlUrl, urlInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(urlUrl).toBe(`/api/tasks/${initialTask.id}/attachments/upload-url`);
    expect(requestJsonBody(urlInit)?.fileName).toBe("spec.pdf");

    const [putUrl, putInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(putUrl).toBe("https://signed.example/upload");
    expect(putInit.method).toBe("PUT");

    const [recordUrl, recordInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(recordUrl).toBe(`/api/tasks/${initialTask.id}/attachments`);
    expect(requestJsonBody(recordInit)?.storagePath).toBe("tasks/task-active/abc");

    await waitFor(() => expect(screen.getByText("spec.pdf")).toBeDefined());
  });

  test("stops when starting an attachment upload fails", async () => {
    const initialTask = task();
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    selectAttachmentForUpload();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to start the upload."),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("stops when the attachment upload response is malformed", async () => {
    const initialTask = task();
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    selectAttachmentForUpload();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to start the upload."),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("stops when uploading an attachment to storage fails", async () => {
    const initialTask = task();
    fetchMock
      .mockResolvedValueOnce(
        apiResponse({
          ok: true,
          path: "tasks/task-active/abc",
          uploadUrl: "https://signed.example/upload",
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 500 }));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    selectAttachmentForUpload();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("The file upload failed."),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("shows an error when saving an uploaded attachment fails", async () => {
    const initialTask = task();
    fetchMock
      .mockResolvedValueOnce(
        apiResponse({
          ok: true,
          path: "tasks/task-active/abc",
          uploadUrl: "https://signed.example/upload",
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(apiResponse({}, 500));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    selectAttachmentForUpload();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to save the attachment."),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test("does not open an attachment when its download fails", async () => {
    const initialTask = task({
      attachments: [
        {
          contentType: "application/pdf",
          createdAt: "2026-01-01T00:00:00.000Z",
          fileName: "spec.pdf",
          id: "att-1",
          size: 2048,
        },
      ],
    });
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.click(screen.getByRole("button", { name: "spec.pdf" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to download the attachment."),
    );
    expect(openSpy).not.toHaveBeenCalled();
  });

  test("shows an error and keeps the attachment when removing it fails", async () => {
    const initialTask = task({
      attachments: [
        {
          contentType: "application/pdf",
          createdAt: "2026-01-01T00:00:00.000Z",
          fileName: "spec.pdf",
          id: "att-1",
          size: 2048,
        },
      ],
    });
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove attachment spec.pdf" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to remove the attachment."),
    );
    expect(screen.getByRole("button", { name: "spec.pdf" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Remove attachment spec.pdf" })).toBeDefined();
  });

  test("keeps the task detail modal open when deletion is cancelled", () => {
    const initialTask = task();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));

    expect(confirmSpy).toHaveBeenCalledWith("Delete this task?");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Details for Visible task" })).toBeDefined();
  });

  test("shows an error and keeps the task detail modal open when deletion fails", async () => {
    const initialTask = task();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));

    render(<BoardWorkspace board={boardSnapshot(initialTask)} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to delete task."),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/api/tasks/${initialTask.id}`);
    expect(init.method).toBe("DELETE");
    expect(screen.getByRole("dialog", { name: "Details for Visible task" })).toBeDefined();
  });
});

test.each(["offline", "signed-out"])("subtask request %s shows a plain message and rolls back the optimistic toggle", async (kind) => {
  const { OFFLINE_MESSAGE, SIGNED_OUT_MESSAGE } = await import("@/lib/client-fetch");
  let reject!: (error: unknown) => void;
  let resolve!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise<Response>((res, rej) => { resolve = res; reject = rej; }));
  render(<BoardWorkspace board={boardSnapshot(task())} />);
  openSubtasksPanel();
  fireEvent.click(screen.getByRole("button", { name: "Mark subtask complete" }));
  expect(screen.getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed")).toBe("true");
  await act(async () => {
    if (kind === "offline") reject(new TypeError("Failed to fetch"));
    else resolve(new Response(null, { status: 401 }));
  });
  expect(await screen.findByText(kind === "offline" ? OFFLINE_MESSAGE : SIGNED_OUT_MESSAGE)).toBeTruthy();
  expect(screen.queryByText("Failed to fetch")).toBeNull();
  const toggle = screen.getByRole("button", { name: "Mark subtask complete" });
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect((toggle as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByDisplayValue("Draft outline")).toBeTruthy();
});
