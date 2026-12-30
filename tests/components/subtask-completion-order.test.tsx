// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import type { DragEndEvent } from "@dnd-kit/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { BoardWorkspace } from "@/components/board-workspace";
import { DashboardOverview } from "@/components/dashboard-overview";
import type { BoardSnapshot, DashboardSnapshot, DashboardTaskSummary, SerializedTask } from "@/lib/data";
import { SUBTASK_COMPLETION_MOVE_DELAY_MS as delay } from "@/lib/subtask-order";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  dragHandlers: new Map<string, (event: DragEndEvent) => void>(),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@dnd-kit/core", () => ({
  closestCenter: vi.fn(), pointerWithin: vi.fn(() => []),
  DndContext: ({ id, children, onDragEnd }: { id: string; children: ReactNode; onDragEnd: (event: DragEndEvent) => void }) => {
    mocks.dragHandlers.set(id, onDragEnd);
    return <div>{children}</div>;
  },
  DragOverlay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MouseSensor: vi.fn(), TouchSensor: vi.fn(), KeyboardSensor: vi.fn(),
  useSensor: vi.fn(() => ({})), useSensors: vi.fn(() => []),
  useDroppable: () => ({ isOver: false, setNodeRef: vi.fn() }),
}));
vi.mock("@dnd-kit/sortable", () => ({
  arrayMove: <T,>(items: T[], from: number, to: number) => {
    const next = [...items]; const [moved] = next.splice(from, 1); next.splice(to, 0, moved); return next;
  },
  SortableContext: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  sortableKeyboardCoordinates: vi.fn(), verticalListSortingStrategy: {}, rectSortingStrategy: {},
  useSortable: () => ({ attributes: {}, listeners: {}, isDragging: false, setActivatorNodeRef: vi.fn(), setNodeRef: vi.fn(), transform: null, transition: undefined }),
}));
vi.mock("@dnd-kit/utilities", () => ({ CSS: { Transform: { toString: () => undefined } } }));

type Surface = "board" | "list" | "dashboard";
let serverTask: SerializedTask;
let fetchMock: ReturnType<typeof vi.fn>;

function board(): BoardSnapshot {
  return { id: "board", slug: "test-board", name: "Test Board", iconKey: "briefcase", description: null, noteContent: "", tasks: [serverTask] };
}
function summary(): DashboardTaskSummary {
  return { ...serverTask, focused: false, boardName: "Test Board", boardSlug: "test-board", boardIconKey: "briefcase", boardAccentColor: null,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
}
function dashboard(extra: Partial<DashboardSnapshot> = {}): DashboardSnapshot {
  return {
    focusTasks: [], focusDoneTodayTasks: [],
    today: "2026-07-14", activeTaskCount: 1, activeTokens: [], boardBreakdown: [], boardHealth: [], closedLastSevenDays: 0,
    completionRate: 0, doneCount: 0, inProgressCount: 1, inProgressTasks: [summary()], overdueTasks: [], recentlyCompletedTasks: [],
    overdueCount: 0, dueTodayCount: 0, dueSoonCount: 0, weekDayCounts: [0, 0, 0, 0, 0, 0, 0],
    staleTasks: [], dueTodayTasks: [], dueSoonTasks: [], totalTaskCount: 1, upcomingTasks: [], ...extra };
}
function view(surface: Surface, extra?: Partial<DashboardSnapshot>) {
  return surface === "dashboard" ? <DashboardOverview data={dashboard(extra)} /> : <BoardWorkspace board={board()} />;
}
async function open(surface: Surface) {
  if (surface === "list") localStorage.setItem("wb.board.test-board.viewMode", "list");
  const result = render(view(surface));
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: surface === "dashboard" ? "Show subtasks for Parent" : "Open subtasks menu" }));
  await act(async () => {});
  return result;
}
function titles(surface: Surface) {
  return surface === "dashboard"
    ? screen.getAllByRole("button", { name: /^Edit subtask / }).map((el) => el.textContent)
    : screen.getAllByRole("textbox", { name: "Subtask title" }).map((el) => (el as HTMLTextAreaElement).value);
}
function row(surface: Surface, title: string) {
  return surface === "dashboard"
    ? screen.getByRole("button", { name: `Edit subtask ${title}` }).closest("div.flex.items-center.gap-2.text-sm") as HTMLElement
    : screen.getByDisplayValue(title).closest(".group") as HTMLElement;
}
async function toggle(surface: Surface, title: string, complete = true) {
  await act(async () => fireEvent.click(within(row(surface, title)).getByRole("button", { name: complete ? "Mark subtask complete" : "Mark subtask incomplete" })));
}
async function tick(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
async function drag(surface: Surface, active = "a", over = "c") {
  await act(async () => mocks.dragHandlers.get(`${surface === "dashboard" ? "dashboard" : "card"}-subtasks-parent`)!(
    { active: { id: active }, over: { id: over } } as DragEndEvent,
  ));
}

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); mocks.refresh.mockReset(); mocks.dragHandlers.clear();
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
  serverTask = { id: "parent", title: "Parent", status: "IN_PROGRESS", priority: "NONE", recurrence: "NONE", description: null,
    dueDate: null, completedAt: null, archivedAt: null, sortOrder: 0,
    subtasks: ["a", "b", "c"].map((id, sortOrder) => ({ id, title: id.toUpperCase(), isComplete: false, priority: "NONE", sortOrder })),
  };
  fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(init.body as string) : {};
    if (init.method === "PATCH") {
      const id = url.split("/").at(-1);
      const target = serverTask.subtasks.find((subtask) => subtask.id === id)!;
      Object.assign(target, body);
      if ("isComplete" in body) {
        const others = serverTask.subtasks.filter((subtask) => subtask !== target);
        serverTask.subtasks = [...others.filter((subtask) => !subtask.isComplete), target, ...others.filter((subtask) => subtask.isComplete)];
      }
    } else if (init.method === "DELETE") {
      serverTask.subtasks = serverTask.subtasks.filter((subtask) => !url.endsWith(`/${subtask.id}`));
    } else if (body.subtaskIds) {
      serverTask.subtasks = body.subtaskIds.map((id: string) => serverTask.subtasks.find((subtask) => subtask.id === id)!);
    } else {
      serverTask.subtasks.push({ id: "new", title: body.title, isComplete: false, priority: "NONE", sortOrder: 3 });
    }
    serverTask = { ...serverTask, subtasks: serverTask.subtasks.map((subtask, sortOrder) => ({ ...subtask, sortOrder })) };
    return new Response(JSON.stringify({ task: serverTask }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

for (const surface of ["board", "list", "dashboard"] as const) {
  describe(`${surface} completion move`, () => {
    test("holds a successful toggle until the delay, including refreshed props", async () => {
      const result = await open(surface);
      await toggle(surface, "A");
      expect(within(row(surface, "A")).getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed")).toBe("true");
      expect(titles(surface)).toEqual(["A", "B", "C"]);
      if (surface === "dashboard") expect(screen.getByText("Test Board · 1/3")).toBeDefined();
      result.rerender(view(surface)); await act(async () => {});
      expect(titles(surface)).toEqual(["A", "B", "C"]);
      await tick(delay - 1); expect(titles(surface)).toEqual(["A", "B", "C"]);
      await tick(1); expect(titles(surface)).toEqual(["B", "C", "A"]);
      if (surface === "dashboard") expect(screen.getByRole("button", { name: "Hide subtasks for Parent" }).getAttribute("aria-expanded")).toBe("true");
    });

    test("restarts the delay on a second successful toggle and batches moves", async () => {
      await open(surface); await toggle(surface, "A"); await tick(delay / 2);
      await toggle(surface, "B");
      await tick(delay / 2); expect(titles(surface)).toEqual(["A", "B", "C"]);
      await tick(delay / 2 - 1); expect(titles(surface)).toEqual(["A", "B", "C"]);
      await tick(1); expect(titles(surface)).toEqual(["C", "B", "A"]);
    });

    test("a failed toggle rolls back without moving or scheduling a move", async () => {
      await open(surface); fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: "Denied" }), { status: 400 }));
      await toggle(surface, "A");
      expect(within(row(surface, "A")).getByRole("button", { name: "Mark subtask complete" }).getAttribute("aria-pressed")).toBe("false");
      expect(vi.getTimerCount()).toBe(0);
      await tick(delay); expect(titles(surface)).toEqual(["A", "B", "C"]);
    });

    test("unmount clears the scheduled move and its callback never fires", async () => {
      const result = await open(surface); await toggle(surface, "A");
      expect(vi.getTimerCount()).toBe(1);
      const refreshes = mocks.refresh.mock.calls.length;
      result.unmount(); expect(vi.getTimerCount()).toBe(0);
      await tick(delay); expect(mocks.refresh).toHaveBeenCalledTimes(refreshes);
    });

    test("manual drag cancels the pending move and keeps the order sent", async () => {
      await open(surface); await toggle(surface, "A");
      await drag(surface, "b", "c");
      expect(JSON.parse((fetchMock.mock.calls.at(-1)![1] as RequestInit).body as string)).toEqual({ subtaskIds: ["a", "c", "b"] });
      expect(titles(surface)).toEqual(["A", "C", "B"]);
      await tick(delay); expect(titles(surface)).toEqual(["A", "C", "B"]);
    });

    test("reopening updates styling immediately then moves to the open boundary", async () => {
      serverTask.subtasks = serverTask.subtasks.map((subtask) => ({ ...subtask, isComplete: subtask.id !== "a" }));
      await open(surface); await toggle(surface, "C", false);
      expect(titles(surface)).toEqual(["A", "B", "C"]);
      await tick(delay); expect(titles(surface)).toEqual(["A", "C", "B"]);
    });
  });
}

for (const surface of ["board", "list"] as const) {
  test(`${surface} title save, add, delete and sibling props respect the pending move`, async () => {
    const result = await open(surface); await toggle(surface, "A");
    const title = screen.getByDisplayValue("B");
    fireEvent.focus(title); fireEvent.change(title, { target: { value: "B renamed" } });
    await act(async () => fireEvent.blur(title));
    expect(titles(surface)).toEqual(["A", "B renamed", "C"]);
    const add = screen.getByRole("textbox", { name: "Add subtask" });
    fireEvent.change(add, { target: { value: "D" } }); await act(async () => fireEvent.keyDown(add, { key: "Enter" }));
    expect(titles(surface)).toEqual(["A", "B renamed", "C", "D"]);
    result.rerender(view(surface)); await act(async () => {});
    expect(titles(surface)).toEqual(["A", "B renamed", "C", "D"]);
    await act(async () => fireEvent.click(within(row(surface, "C")).getByRole("button", { name: "Remove subtask" })));
    expect(titles(surface)).toEqual(["A", "B renamed", "D"]);
    await tick(delay); expect(titles(surface)).toEqual(serverTask.subtasks.map((subtask) => subtask.title));
  });

  test(`${surface} closing cancels the move and reopening shows canonical order`, async () => {
    await open(surface); await toggle(surface, "A");
    fireEvent.click(screen.getByRole("button", { name: "Close subtasks menu" }));
    expect(vi.getTimerCount()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
    expect(titles(surface)).toEqual(["B", "C", "A"]);
  });
}

test("dashboard deletion refresh keeps expansion and accepts changed task membership and titles", async () => {
  const result = await open("dashboard");
  await act(async () => fireEvent.click(within(row("dashboard", "A")).getByRole("button", { name: "Remove subtask" })));
  const other = { ...summary(), id: "other", title: "Other", subtasks: [] };
  result.rerender(view("dashboard", { inProgressTasks: [{ ...summary(), title: "Parent renamed", updatedAt: "2026-02-01", subtasks: serverTask.subtasks }, other] }));
  await act(async () => {});
  expect(screen.getByRole("button", { name: "Hide subtasks for Parent renamed" }).getAttribute("aria-expanded")).toBe("true");
  expect(titles("dashboard")).toEqual(["B", "C"]); expect(screen.getByText("Other")).toBeDefined();
  result.rerender(view("dashboard", { inProgressTasks: [other] })); await act(async () => {});
  expect(screen.queryByText("Parent renamed")).toBeNull();
});

test("dashboard rename and delete during a delay cannot be undone by the move", async () => {
  await open("dashboard"); await toggle("dashboard", "A");
  fireEvent.click(screen.getByRole("button", { name: "Edit subtask B" }));
  const title = screen.getByRole("textbox", { name: "Subtask title for B" });
  fireEvent.change(title, { target: { value: "B renamed" } });
  await act(async () => fireEvent.keyDown(title, { key: "Enter" }));
  await act(async () => fireEvent.click(within(row("dashboard", "C")).getByRole("button", { name: "Remove subtask" })));
  await tick(delay); expect(titles("dashboard")).toEqual(["B renamed", "A"]);
});

for (const phase of ["panel", "row"] as const) {
  test(`dashboard discards a queued ${phase} refresh after unmount`, async () => {
    const result = await open("dashboard");
    const queued: VoidFunction[] = [];
    vi.stubGlobal("queueMicrotask", (callback: VoidFunction) => queued.push(callback));
    serverTask = { ...serverTask, subtasks: serverTask.subtasks.map((subtask) => ({ ...subtask, title: `${subtask.title} refreshed` })) };
    result.rerender(view("dashboard"));
    expect(queued.length).toBeGreaterThan(0);
    if (phase === "row") {
      // Both group panels queue refreshes; flush them before testing row cleanup.
      const panelRefreshCount = queued.length;
      act(() => { for (let i = 0; i < panelRefreshCount; i++) queued.shift()!(); });
      expect(queued.length).toBeGreaterThan(0);
    }
    result.unmount();
    act(() => { for (const callback of queued) callback(); });
    expect(screen.queryByText("Parent")).toBeNull();
  });
}

test("dashboard keyed due and stale panels pick up refreshed task content", async () => {
  const result = render(view("dashboard", { overdueTasks: [summary()], staleTasks: [summary()] }));
  await act(async () => {});
  expect(screen.getAllByText("Parent")).toHaveLength(3);
  serverTask = { ...serverTask, title: "Renamed parent" };
  result.rerender(view("dashboard", { overdueTasks: [summary()], staleTasks: [summary()] }));
  await act(async () => {});
  expect(screen.queryByText("Parent")).toBeNull();
  expect(screen.getAllByText("Renamed parent")).toHaveLength(3);
});

test.each(["unreadable", "missing-task"] as const)("dashboard keeps a saved toggle with an %s response body", async (body) => {
  const result = await open("dashboard");
  const json = vi.fn();
  if (body === "unreadable") {
    json.mockRejectedValue(new SyntaxError("Unexpected saved response body"));
  } else {
    json.mockResolvedValue({ ok: true });
  }
  fetchMock.mockResolvedValueOnce({ ok: true, json });

  await toggle("dashboard", "A");
  expect(json).toHaveBeenCalledTimes(1);
  expect(within(row("dashboard", "A")).getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByText("Unexpected saved response body")).toBeNull();
  expect(screen.queryByText("Unable to update the subtask.")).toBeNull();
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(1);
  expect(titles("dashboard")).toEqual(["A", "B", "C"]);

  await tick(delay - 1);
  expect(titles("dashboard")).toEqual(["A", "B", "C"]);
  await tick(1);
  expect(vi.getTimerCount()).toBe(0);
  expect(titles("dashboard")).toEqual(["A", "B", "C"]);
  expect(within(row("dashboard", "A")).getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed")).toBe("true");

  const [toggled, ...others] = serverTask.subtasks;
  serverTask = { ...serverTask, subtasks: [...others, { ...toggled, isComplete: true }].map((subtask, sortOrder) => ({ ...subtask, sortOrder })) };
  result.rerender(view("dashboard"));
  await act(async () => {});
  expect(titles("dashboard")).toEqual(["B", "C", "A"]);
  expect(within(row("dashboard", "A")).getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByText("Unexpected saved response body")).toBeNull();
  expect(screen.queryByText("Unable to update the subtask.")).toBeNull();
});
