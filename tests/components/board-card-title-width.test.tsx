// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { ToastProvider } from "@/components/providers/toast-provider";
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
afterEach(() => { vi.restoreAllMocks(); cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
function show(tasks = [task()], initialTaskId?: string, autoOpenNewTask = false) {
  return render(<ToastProvider><BoardWorkspace board={boardSnapshot(tasks)} initialTaskId={initialTaskId} autoOpenNewTask={autoOpenNewTask} /></ToastProvider>);
}

test("card actions overlay only on hover devices, leaving touch flow and DOM order intact", () => {
  show();
  const done = screen.getByRole("button", { name: "Mark Visible task done" });
  const edit = screen.getByRole("button", { name: "Edit task details" });
  const overlay = done.parentElement!;
  expect(overlay).toBe(edit.parentElement);
  expect(overlay.firstElementChild).toBe(done);
  expect(Array.from(overlay.children)).toEqual([done, edit]);
  expect(overlay.classList.contains("contents")).toBe(true);
  for (const utility of ["absolute", "right-full", "mr-1", "flex", "rounded-md", "bg-[rgb(from_var(--surface-raised)_r_g_b/1)]", "opacity-0", "pointer-events-none"]) {
    expect(overlay.classList.contains(`[@media(hover:hover)]:${utility}`)).toBe(true);
  }
  for (const state of ["group-hover/task", "group-focus-within/task"]) {
    expect(overlay.classList.contains(`[@media(hover:hover)]:${state}:opacity-100`)).toBe(true);
    expect(overlay.classList.contains(`[@media(hover:hover)]:${state}:pointer-events-auto`)).toBe(true);
  }
  expect(overlay.classList.contains("transition-opacity")).toBe(true);
  expect(overlay.classList.contains("duration-150")).toBe(true);
  const actions = overlay.parentElement!;
  expect(actions.classList.contains("[@media(hover:hover)]:relative")).toBe(true);
  expect(Array.from(actions.children).slice(1)).toEqual([
    screen.getByRole("button", { name: "Open subtasks menu" }),
    screen.getByRole("button", { name: "Drag Visible task" }),
  ]);
  for (const element of [overlay, actions, done, edit]) {
    for (const utility of element.classList) {
      if (/^(absolute|relative|fixed|sticky|inset-|top-|right-|bottom-|left-|pointer-events-)/.test(utility)) {
        throw new Error(`Unconditional overlay utility: ${utility}`);
      }
    }
  }
});

test("list actions retain their original classes and shared parent", async () => {
  localStorage.setItem("wb.board.test-board.viewMode", "list");
  show();
  await act(async () => {});
  const done = screen.getByRole("button", { name: "Mark Visible task done" });
  const edit = screen.getByRole("button", { name: "Edit task details" });
  expect(done.className).toBe("blueprint-action flex h-7 w-7 shrink-0 items-center justify-center rounded-md p-1 opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100 [@media(hover:none)]:opacity-100");
  expect(edit.className).toBe("blueprint-action rounded-md p-1 opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100 [@media(hover:none)]:opacity-100");
  expect(done.parentElement).toBe(edit.parentElement);
  expect(done.parentElement!.className).toBe("flex shrink-0 items-center gap-1");
});

function pendingDelete() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((next) => { resolve = next; });
  fetchMock.mockReturnValueOnce(promise);
  fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
  return resolve;
}

test("a DELETE resolving after workspace unmount still completes successfully without an unhandled error", async () => {
  const board = boardSnapshot([task()]);
  const view = render(<ToastProvider><BoardWorkspace board={board} /></ToastProvider>);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const unhandled = vi.fn();
  window.addEventListener("unhandledrejection", unhandled);
  try {
    const resolve = pendingDelete();
    view.rerender(<ToastProvider><span>Workspace closed</span></ToastProvider>);
    await act(async () => { resolve(apiResponse({})); });
    expect(screen.getByText("Task deleted.")).toBeDefined();
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("unhandledrejection", unhandled);
  }
});

test("a pending DELETE whose task was already removed skips focus selection and keeps its success path", async () => {
  show();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  let resolveFirst!: (response: Response) => void;
  let resolveSecond!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { resolveFirst = resolve; }));
  fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { resolveSecond = resolve; }));
  fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
  const button = screen.getByRole("button", { name: "Delete task" });
  // Two requests can start in one event batch before saving disables the button.
  act(() => { fireEvent.click(button); fireEvent.click(button); });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => { resolveSecond(apiResponse({})); });
  expect(screen.queryByRole("button", { name: "Mark Visible task done" })).toBeNull();
  const other = screen.getAllByRole("button", { name: "New task" })[0];
  other.focus();
  await act(async () => { resolveFirst(apiResponse({})); });
  expect(screen.getAllByText("Task deleted.")).toHaveLength(2);
  expect(screen.getByText("Task removed")).toBeDefined();
  expect(document.activeElement).toBe(other);
});

test.each(["board", "list"])("%s delete focus is consumed once and never replays on another tasks change", async (view) => {
  localStorage.setItem("wb.board.test-board.viewMode", view);
  show([task(), task({ id: "task-other", title: "Other task", sortOrder: 1 })]);
  await act(async () => {});
  vi.spyOn(window, "confirm").mockReturnValue(true);
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getAllByRole("button", { name: "Edit task details" })[0]);
  fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add task to Up Next" }));
  const other = screen.getAllByRole("button", { name: "New task" })[0];
  other.focus();
  fetchMock.mockResolvedValueOnce(apiResponse({ task: task({ id: "task-other", title: "Other task", status: "DONE" }) }));
  fireEvent.click(screen.getByRole("button", { name: "Mark Other task done" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Mark Other task done" })).toBeNull());
  await act(async () => {});
  expect(document.activeElement).toBe(other);
});
