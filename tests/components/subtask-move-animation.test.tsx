// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import type { DragEndEvent } from "@dnd-kit/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { BoardWorkspace } from "@/components/board-workspace";
import { DashboardOverview } from "@/components/dashboard-overview";
import type { BoardSnapshot, DashboardSnapshot, DashboardTaskSummary, SerializedTask } from "@/lib/data";
import { SUBTASK_COMPLETION_MOVE_ANIMATION_MS as duration, SUBTASK_COMPLETION_MOVE_DELAY_MS as delay } from "@/lib/subtask-order";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  dragStarts: new Map<string, () => void>(),
  dragHandlers: new Map<string, (event: DragEndEvent) => void>(),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@dnd-kit/core", () => ({
  closestCenter: vi.fn(), pointerWithin: vi.fn(() => []),
  DndContext: ({ id, children, onDragEnd, onDragStart }: { id: string; children: ReactNode; onDragEnd: (event: DragEndEvent) => void; onDragStart: () => void }) => {
    mocks.dragStarts.set(id, onDragStart);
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


const running: { element: Element; animation: Animation }[] = [];
const animate = vi.fn<Element["animate"]>(function (this: Element) {
  const animation = { cancel: vi.fn(), onfinish: null, oncancel: null } as unknown as Animation;
  running.push({ element: this, animation });
  return animation;
});

beforeEach(() => {
  running.length = 0;
  animate.mockClear();
  mocks.dragStarts.clear();
  Object.defineProperty(Element.prototype, "animate", { configurable: true, writable: true, value: animate });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return { top: Array.from(this.parentElement!.children).indexOf(this) * 40 } as DOMRect;
  });
});
afterEach(() => { delete (Element.prototype as Partial<Element>).animate; });

for (const surface of ["board", "list", "dashboard"] as const) {
  describe(`${surface} completion slide`, () => {
    test("animates only moved rows with the signed FLIP delta after the delay", async () => {
      await open(surface);
      const a = row(surface, "A"), b = row(surface, "B"), c = row(surface, "C");
      await toggle(surface, "B");
      expect(animate).not.toHaveBeenCalled();
      await tick(delay - 1); expect(animate).not.toHaveBeenCalled();
      await tick(1);
      expect(titles(surface)).toEqual(["A", "C", "B"]);
      expect(animate).toHaveBeenCalledTimes(2);
      expect(animate.mock.contexts).not.toContain(a);
      for (const [element, delta] of [[b, -40], [c, 40]] as const) {
        const call = animate.mock.contexts.indexOf(element);
        expect(animate.mock.calls[call]).toEqual([
          [{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }],
          { duration, easing: "cubic-bezier(0.2, 0, 0, 1)" },
        ]);
        expect(element.getAttribute("style")).toBeNull();
      }
    });

    test("reduced motion applies the order instantly without animation", async () => {
      vi.mocked(window.matchMedia).mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
      await open(surface); await toggle(surface, "B"); await tick(delay);
      expect(titles(surface)).toEqual(["A", "C", "B"]);
      expect(animate).not.toHaveBeenCalled();
    });

    test("missing animate applies the order without throwing", async () => {
      delete (Element.prototype as Partial<Element>).animate;
      await open(surface); await toggle(surface, "B"); await tick(delay);
      expect(titles(surface)).toEqual(["A", "C", "B"]);
      expect(animate).not.toHaveBeenCalled();
    });

    test("prop refreshes do not animate, including a refreshed server order", async () => {
      const result = await open(surface);
      serverTask = { ...serverTask, subtasks: [...serverTask.subtasks].reverse().map((subtask, sortOrder) => ({ ...subtask, sortOrder })) };
      if (surface === "dashboard") {
        result.rerender(view(surface)); await act(async () => {});
      } else {
        // BoardWorkspace owns its task state. A sibling editor supplies refreshed
        // task props to the still-mounted subtask panel through the real UI.
        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ task: serverTask }), { status: 200 }));
        fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
        await act(async () => fireEvent.change(screen.getByLabelText("Task priority"), { target: { value: "HIGH" } }));
        fireEvent.click(screen.getByRole("button", { name: "Close details" }));
      }
      expect(titles(surface)).toEqual(["C", "B", "A"]);
      await tick(delay);
      expect(animate).not.toHaveBeenCalled();
    });

    test("title saves, deletion and manual reorder never arm animation", async () => {
      await open(surface);
      if (surface === "dashboard") {
        fireEvent.click(screen.getByRole("button", { name: "Edit subtask B" }));
        const title = screen.getByRole("textbox", { name: "Subtask title for B" });
        fireEvent.change(title, { target: { value: "B renamed" } });
        await act(async () => fireEvent.keyDown(title, { key: "Enter" }));
      } else {
        const title = screen.getByDisplayValue("B");
        fireEvent.focus(title); fireEvent.change(title, { target: { value: "B renamed" } });
        await act(async () => fireEvent.blur(title));
        const add = screen.getByRole("textbox", { name: "Add subtask" });
        fireEvent.change(add, { target: { value: "D" } });
        await act(async () => fireEvent.keyDown(add, { key: "Enter" }));
        expect(titles(surface)).toContain("D");
      }
      expect(titles(surface)).toContain("B renamed");
      await act(async () => fireEvent.click(within(row(surface, "B renamed")).getByRole("button", { name: "Remove subtask" })));
      await drag(surface);
      await tick(delay);
      expect(animate).not.toHaveBeenCalled();
    });

    test("a failed completion rolls back without animation", async () => {
      await open(surface);
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: "Denied" }), { status: 400 }));
      await toggle(surface, "B"); await tick(delay);
      expect(titles(surface)).toEqual(["A", "B", "C"]);
      expect(animate).not.toHaveBeenCalled();
    });

    test.each(["drag", "unmount"] as const)("%s cancels every running animation", async (action) => {
      const result = await open(surface); await toggle(surface, "B"); await tick(delay);
      expect(running).toHaveLength(2);
      if (action === "drag") {
        act(() => mocks.dragStarts.get(`${surface === "dashboard" ? "dashboard" : "card"}-subtasks-parent`)!());
      } else {
        result.unmount();
      }
      for (const { animation } of running) expect(animation.cancel).toHaveBeenCalledTimes(1);
      expect(running.map(({ element }) => element.getAttribute("style"))).toEqual([null, null]);
    });
  });
}
