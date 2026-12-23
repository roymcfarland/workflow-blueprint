// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  SortableContext: ({ children }: { children: ReactNode }) => (
    <div data-testid="task-lane" data-tasks={JSON.stringify(
      (children as { props: { task: SerializedTask } }[]).map((child) => child.props.task),
    )}>{children}</div>
  ),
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

function renderedTasks() {
  return screen.getAllByTestId("task-lane").flatMap((lane) =>
    JSON.parse(lane.getAttribute("data-tasks")!) as SerializedTask[],
  );
}

test.each(["server", "network"])("mark-done %s failure restores the exact whole-board snapshot", async (failure) => {
  const first = task({ id: "first", title: "First task", subtasks: [{ id: "subtask", title: "Keep this subtask", isComplete: false, priority: "LOW", sortOrder: 0 }] });
  const second = task({ id: "second", title: "Second task", sortOrder: 1 });
  const completed = task({ id: "completed", title: "Completed task", status: "DONE" });
  const startingTasks = [first, second, completed];
  show(startingTasks);
  await act(async () => {});
  let reject!: (error: Error) => void;
  let resolve!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise<Response>((res, rej) => { resolve = res; reject = rej; }));
  fireEvent.click(screen.getByRole("button", { name: "Mark First task done" }));
  expect(within(column("Done")).getByText("First task")).toBeDefined();
  expect(renderedTasks().find((item) => item.id === second.id)?.sortOrder).toBe(0);
  await act(async () => {
    if (failure === "server") resolve(apiResponse({ message: "Denied" }, 400));
    else reject(new Error("Offline"));
  });
  expect(screen.getByText(failure === "server" ? "Denied" : "Offline")).toBeDefined();
  expect(Array.from(column("Up Next").querySelectorAll("[data-task-id]")).map((card) => card.getAttribute("data-task-id"))).toEqual(["first", "second"]);
  expect(renderedTasks()).toEqual(startingTasks);
});

test.each(["ON_DECK", "ARCHIVED"] as const)("closed %s deep link stays closed across refreshed board task arrays", async (status) => {
  window.history.replaceState(null, "", "/boards/test-board?task=task-active");
  const original = task({ status });
  const content = (tasks: SerializedTask[]) => <ToastProvider><BoardWorkspace board={boardSnapshot(tasks)} initialTaskId={original.id} /></ToastProvider>;
  const view = render(content([original]));
  await act(async () => {});
  expect(screen.getByRole("dialog")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Close details" }));
  expect(replace).toHaveBeenCalledWith("/boards/test-board", { scroll: false });
  expect(screen.queryByRole("dialog")).toBeNull();
  // Simulate router.refresh() returning a fresh array before the URL prop changes.
  view.rerender(content([{ ...original }]));
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(content([{ ...original }]));
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("board Undo PATCH restores IN_PROGRESS", async () => {
  const original = task({ status: "IN_PROGRESS" });
  show([original]);
  fetchMock.mockResolvedValueOnce(apiResponse({ task: { id: original.id, status: "DONE", sortOrder: 0 } }));
  fireEvent.click(screen.getByRole("button", { name: "Mark Visible task done" }));
  await screen.findByRole("button", { name: "Undo" });
  fetchMock.mockResolvedValueOnce(apiResponse({ task: original }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(within(column("In Progress")).getByText(original.title)).toBeDefined());
  expect(fetchMock.mock.calls[1][0]).toBe(`/api/tasks/${original.id}`);
  expect(fetchMock.mock.calls[1][1].method).toBe("PATCH");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ status: "IN_PROGRESS" });
});
