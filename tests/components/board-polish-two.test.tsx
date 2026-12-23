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

test("dialog values override inherited label weight and keep the title and labels unchanged", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
  for (const name of ["Task status", "Task priority", "Due date", "Task recurrence", "New label text", "New checklist item"]) {
    expect(screen.getByLabelText(name).classList.contains("font-medium")).toBe(true);
  }
  const description = screen.getByRole("textbox", { name: "Description" });
  expect(description.classList.contains("font-normal")).toBe(true);
  expect(description.classList.contains("leading-relaxed")).toBe(true);
  expect(screen.getByRole("textbox", { name: "Task title" }).className).toContain("text-lg font-semibold");
  for (const name of ["Task status", "Task priority", "Due date", "Task recurrence", "Description"]) {
    expect(screen.getByLabelText(name).closest("label")!.className).toContain("text-xs font-semibold");
  }
});

test("label input, palette and add button wrap within the dialog", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
  const swatch = screen.getAllByRole("button", { name: /^Label color/ })[0];
  expect(swatch.parentElement!.classList.contains("flex-wrap")).toBe(true);
  const row = screen.getByRole("textbox", { name: "New label text" }).parentElement!;
  expect(row.classList.contains("flex-wrap")).toBe(true);
  expect(row.contains(screen.getByRole("button", { name: "Add label" }))).toBe(true);
});

test.each(["board", "list"])("%s actions reveal on their own hover or focus group, retain tab access and stay visible without hover", async (view) => {
  localStorage.setItem("wb.board.test-board.viewMode", view);
  show([task({ subtasks: [{ id: "subtask-1", title: "Draft outline", isComplete: false, priority: "NONE", sortOrder: 0 }] })]);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
  const actions = [
    [screen.getByRole("button", { name: "Mark Visible task done" }), "task"],
    [screen.getByRole("button", { name: "Edit task details" }), "task"],
    [screen.getByRole("button", { name: "Remove subtask" }), "subtask"],
  ] as const;
  for (const [button, group] of actions) {
    expect(button.classList.contains("opacity-0")).toBe(true);
    expect(button.classList.contains(`group-hover/${group}:opacity-100`)).toBe(true);
    expect(button.classList.contains(`group-focus-within/${group}:opacity-100`)).toBe(true);
    expect(button.classList.contains("[@media(hover:none)]:opacity-100")).toBe(true);
    expect(button.closest(`[class~="group/${group}"]`)).not.toBeNull();
    expect(button.tabIndex).toBe(0);
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(button.hidden).toBe(false);
    expect(button.getAttribute("aria-hidden")).toBeNull();
    expect(button.style.display).not.toBe("none");
    expect(button.style.visibility).not.toBe("hidden");
  }
  for (const name of ["Close subtasks menu", "Drag Visible task", "Reorder subtask"]) {
    expect(screen.getByRole("button", { name }).className).not.toMatch(/opacity-0|invisible|hidden/);
  }
  const row = screen.getByRole("button", { name: "Remove subtask" }).parentElement!;
  expect(row.className).not.toContain("transition");
});

test.each(["board", "list"])("%s confirmed modal deletion focuses the column Add task button", async (view) => {
  localStorage.setItem("wb.board.test-board.viewMode", view);
  show();
  await act(async () => {});
  const expected = screen.getByRole("button", { name: "Add task to Up Next" });
  const opener = screen.getByRole("button", { name: "Edit task details" });
  opener.focus();
  fireEvent.click(opener);
  vi.spyOn(window, "confirm").mockReturnValueOnce(true);
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(expected);
  expect(fetchMock).toHaveBeenCalledWith("/api/tasks/task-active", { method: "DELETE" });
});

test.each(["board", "list"])("%s modal deletion falls back to board New task when its archived column is hidden", async (view) => {
  localStorage.setItem("wb.board.test-board.viewMode", view);
  show();
  await act(async () => {});
  const expected = screen.getByRole("button", { name: "New task" });
  fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
  fetchMock.mockResolvedValueOnce(apiResponse({ task: task({ status: "ARCHIVED" }) }));
  fireEvent.change(screen.getByRole("combobox", { name: "Task status" }), { target: { value: "ARCHIVED" } });
  await waitFor(() => expect((screen.getByRole("combobox", { name: "Task status" }) as HTMLSelectElement).value).toBe("ARCHIVED"));
  expect(screen.queryByRole("button", { name: "Add task to Archived" })).toBeNull();
  vi.spyOn(window, "confirm").mockReturnValueOnce(true);
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(expected);
});
