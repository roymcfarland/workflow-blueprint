// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactNode } from "react";
import { ToastProvider } from "@/components/providers/toast-provider";
import { boardStatuses, statusLabels } from "@/lib/domain";
import { TouchSensor, useSensor } from "@dnd-kit/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

import { BoardWorkspace } from "@/components/board-workspace";
import type { BoardSnapshot, SerializedTask } from "@/lib/data";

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
    subtasks: [],
    title: "Visible task",
    ...overrides,
  };
}

function boardSnapshot(nextTask: SerializedTask | SerializedTask[]): BoardSnapshot {
  return {
    description: null,
    iconKey: "briefcase",
    id: "board-test",
    name: "Test Board",
    noteContent: "",
    slug: "test-board",
    tasks: Array.isArray(nextTask) ? nextTask : [nextTask],
  };
}

function apiResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}


beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  replace.mockClear();
  window.history.replaceState(null, "", "/boards/test-board");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
function show(tasks = [task()], initialTaskId?: string, autoOpenNewTask = false) {
  return render(<ToastProvider><BoardWorkspace board={boardSnapshot(tasks)} initialTaskId={initialTaskId} autoOpenNewTask={autoOpenNewTask} /></ToastProvider>);
}
function column(title: string) { return screen.getByRole("heading", { name: title }).parentElement!.parentElement!.parentElement!; }

test.each(["board", "list"])("%s complete controls, optimistic movement, response and undo", async (view) => {
  localStorage.setItem("wb.board.test-board.archiveMode", "on");
  localStorage.setItem("wb.board.test-board.viewMode", view);
  const tasks = boardStatuses.map((status) => task({ id: status, title: status, status }));
  show(tasks);
  await act(async () => {});
  for (const status of boardStatuses) expect(Boolean(screen.queryByRole("button", { name: `Mark ${status} done` }))).toBe(!["DONE", "ARCHIVED"].includes(status));
  let resolve!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise<Response>((r) => { resolve = r; }));
  const button = screen.getByRole("button", { name: "Mark ON_DECK done" });
  expect(button.className).toContain("h-7 w-7");
  expect(button.parentElement!.firstElementChild).toBe(button);
  fireEvent.mouseDown(button);
  fireEvent.click(button);
  expect(within(column("Done")).getByText("ON_DECK")).toBeDefined();
  await act(async () => resolve(apiResponse({ task: { id: "ON_DECK", status: "DONE", sortOrder: 1 } })));
  expect(fetchMock).toHaveBeenCalledWith("/api/tasks/ON_DECK/done", { method: "POST" });
  expect(screen.getByText("Marked done")).toBeDefined();
  fetchMock.mockResolvedValueOnce(apiResponse({ task: tasks[1] }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(within(column("Up Next")).getByText("ON_DECK")).toBeDefined());
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ status: "ON_DECK" });
});

test.each(["server", "network", "non-error"])("complete rolls back on %s failure", async (kind) => {
  show();
  if (kind === "server") fetchMock.mockResolvedValueOnce(apiResponse({ message: "Denied" }, 400));
  else fetchMock.mockRejectedValueOnce(kind === "network" ? new Error("Offline") : null);
  fireEvent.click(screen.getByRole("button", { name: "Mark Visible task done" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Mark Visible task done" })).toBeDefined());
  expect(screen.getByText(kind === "server" ? "Denied" : kind === "network" ? "Offline" : "Unable to mark the task done.")).toBeDefined();
});

test.each(["IN_PROGRESS", "ARCHIVED", "DONE"] as const)("dialog lists statuses, saves only status, stays open and undoes %s", async (status) => {
  localStorage.setItem("wb.board.test-board.archiveMode", "on");
  show([task(), task({ id: "existing", title: "Already there", status })]);
  await act(async () => {});
  fireEvent.click(screen.getAllByRole("button", { name: "Edit task details" })[0]);
  const select = screen.getByRole("combobox", { name: "Task status" });
  expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(boardStatuses.map((s) => statusLabels[s]));
  fetchMock.mockResolvedValueOnce(apiResponse({ task: task({ status, sortOrder: 2 }) }));
  fireEvent.change(select, { target: { value: status } });
  await waitFor(() => expect((select as HTMLSelectElement).value).toBe(status));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ status });
  expect(screen.getByRole("dialog")).toBeDefined();
  const cards = column(statusLabels[status]).querySelectorAll("[data-task-id]");
  expect(Array.from(cards).map((card) => card.getAttribute("data-task-id"))).toEqual(["existing", "task-active"]);
  expect(screen.getByRole("button", { name: "Undo" }).parentElement!.textContent).toContain(status === "DONE" ? "Marked done" : status === "ARCHIVED" ? "Archived" : "Moved to In Progress");
  const undo = screen.getByRole("button", { name: "Undo" });
  undo.focus();
  expect(document.activeElement).toBe(undo);
  fetchMock.mockResolvedValueOnce(apiResponse({ task: task() }));
  fireEvent.click(undo);
  await waitFor(() => expect((select as HTMLSelectElement).value).toBe("ON_DECK"));
  expect(screen.getByRole("dialog")).toBeDefined();
});

test.each([true, false])("failed undo leaves completed task (Error=%s)", async (isError) => {
  show();
  fetchMock.mockResolvedValueOnce(apiResponse({ task: task({ status: "DONE" }) }));
  fireEvent.click(screen.getByRole("button", { name: "Mark Visible task done" }));
  await screen.findByRole("button", { name: "Undo" });
  if (isError) fetchMock.mockResolvedValueOnce(apiResponse({ message: "Undo denied" }, 400));
  else fetchMock.mockRejectedValueOnce(null);
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("alert");
  expect(within(column("Done")).getByText("Visible task")).toBeDefined();
});

test.each(["ON_DECK", "ARCHIVED"] as const)("opens and scrolls known %s deep link, clears only task on close", async (status) => {
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  window.history.replaceState(null, "", "/boards/test-board?task=task-active&keep=yes#anchor");
  show([task({ status })], "task-active");
  await act(async () => {});
  expect(screen.getByRole("dialog")).toBeDefined();
  expect(document.querySelector('[data-task-id="task-active"]')).not.toBeNull();
  expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  fireEvent.click(screen.getByRole("button", { name: "Close details" }));
  expect(replace).toHaveBeenCalledWith("/boards/test-board?keep=yes#anchor", { scroll: false });
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("ignores an unknown task and consumes new=1 while keeping other query params", async () => {
  window.history.replaceState(null, "", "/boards/test-board?new=1&keep=yes");
  show([task()], "missing", true);
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByPlaceholderText("Task title, then press Enter")).toBeDefined();
  expect(replace).toHaveBeenCalledWith("/boards/test-board?keep=yes", { scroll: false });
});

test("subtask panel retains touch sensor with 150ms delay and 6px tolerance", () => {
  show();
  vi.mocked(useSensor).mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
  expect(useSensor).toHaveBeenCalledWith(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } });
});
