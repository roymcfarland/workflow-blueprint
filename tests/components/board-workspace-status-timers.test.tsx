// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { BoardWorkspace } from "@/components/board-workspace";
import type { BoardSnapshot, SerializedTask } from "@/lib/data";
import { expectCancelledOnUnmount, trackTimeoutCallbacks } from "../helpers/timer-callbacks";

const dnd = vi.hoisted(() => ({
  onDragStart: vi.fn<(event: { active: { id: string } }) => void>(),
  onDragEnd: vi.fn<(event: { active: { id: string }; over: { id: string } }) => Promise<void>>(),
}));

vi.mock("@dnd-kit/core", () => ({
  closestCenter: vi.fn(),
  DndContext: ({ children, onDragStart, onDragEnd }: {
    children: ReactNode;
    onDragStart: typeof dnd.onDragStart;
    onDragEnd: typeof dnd.onDragEnd;
  }) => {
    dnd.onDragStart = onDragStart;
    dnd.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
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

function boardSnapshot(): BoardSnapshot {
  return {
    description: null, iconKey: "briefcase", id: "board-test", name: "Test Board",
    noteContent: "", slug: "test-board", tasks: [task()],
  };
}

function apiResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" }, status,
  });
}


beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

async function saveTask() {
  fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
  await act(async () => {
    fireEvent.change(screen.getByLabelText("Task priority"), { target: { value: "HIGH" } });
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("Task updated")).toBeDefined();
}

async function removeTask() {
  if (!screen.queryByRole("dialog")) {
    fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
  }
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("Task removed")).toBeDefined();
}

async function saveNote(content: string) {
  fireEvent.change(screen.getByPlaceholderText("Drop links, decisions, and follow-ups here. Saved automatically."), {
    target: { value: content },
  });
  await act(() => vi.advanceTimersByTimeAsync(800));
  expect(screen.getByText("Saved")).toBeDefined();
}

test.each(["save", "remove", "reorder", "note"] as const)(
  "cancels the %s status callback on workspace unmount", async (site) => {
    const callbacks = trackTimeoutCallbacks(site === "note" ? 1600 : site === "reorder" ? 2400 : 1800);
    fetchMock.mockImplementation(() => Promise.resolve(apiResponse(
      site === "reorder" ? { message: "Reorder rejected" } : { ok: true, task: task({ priority: "HIGH" }) },
      site === "reorder" ? 500 : 200,
    )));
    const { unmount } = render(<BoardWorkspace board={boardSnapshot()} />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    if (site === "save") await saveTask();
    if (site === "remove") await removeTask();
    if (site === "note") {
      fireEvent.click(screen.getByRole("button", { name: "Show notes" }));
      await saveNote("A saved note");
    }
    if (site === "reorder") {
      act(() => dnd.onDragStart({ active: { id: "task-active" } }));
      await act(async () => {
        await dnd.onDragEnd({ active: { id: "task-active" }, over: { id: "column:DONE" } });
      });
      expect(screen.getByText("Reorder rejected")).toBeDefined();
    }
    await expectCancelledOnUnmount(unmount, callbacks);
  },
);

test("a removal message gets its full duration after a task save", async () => {
  fetchMock.mockResolvedValueOnce(apiResponse({ task: task({ priority: "HIGH" }) }))
    .mockResolvedValueOnce(apiResponse({ ok: true }));
  render(<BoardWorkspace board={boardSnapshot()} />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  await saveTask();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  await removeTask();
  await act(() => vi.advanceTimersByTimeAsync(900));
  expect(screen.getByText("Task removed")).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(899));
  expect(screen.getByText("Task removed")).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.queryByRole("status")).toBeNull();
});

test("a second saved note gets its full duration", async () => {
  fetchMock.mockImplementation(() => Promise.resolve(apiResponse({ ok: true })));
  render(<BoardWorkspace board={boardSnapshot()} />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(screen.getByRole("button", { name: "Show notes" }));
  await saveNote("First note");
  await act(() => vi.advanceTimersByTimeAsync(200));
  await saveNote("Second note");
  await act(() => vi.advanceTimersByTimeAsync(900));
  expect(screen.getByText("Saved")).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(699));
  expect(screen.getByText("Saved")).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.queryByRole("status")).toBeNull();
});
