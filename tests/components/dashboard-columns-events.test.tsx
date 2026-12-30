// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { DragEndEvent } from "@dnd-kit/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DashboardOverview } from "@/components/dashboard-overview";
import type { DashboardSnapshot } from "@/lib/data";

const events = vi.hoisted(() => new Map<string, (event: DragEndEvent) => void>());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const original = await importOriginal<typeof import("@dnd-kit/core")>();
  return { ...original, DndContext: ({ id, children, onDragEnd }: {
    id: string; children: ReactNode; onDragEnd: (event: DragEndEvent) => void;
  }) => { events.set(id, onDragEnd); return <div>{children}</div>; } };
});

beforeEach(() => { events.clear(); localStorage.clear(); });
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

test("an unrecognised drop target leaves the layout and storage alone", async () => {
  const data: DashboardSnapshot = {
    focusTasks: [], focusDoneTodayTasks: [], today: "2026-12-30", activeTaskCount: 1, activeTokens: [],
    boardBreakdown: [], boardHealth: [], closedLastSevenDays: 0, completionRate: 0, doneCount: 0,
    inProgressCount: 0, inProgressTasks: [], overdueTasks: [], recentlyCompletedTasks: [], overdueCount: 0,
    dueTodayCount: 0, dueSoonCount: 0, weekDayCounts: [0, 0, 0, 0, 0, 0, 0], staleTasks: [],
    dueTodayTasks: [], dueSoonTasks: [], totalTaskCount: 1, upcomingTasks: [],
  };
  const view = render(<DashboardOverview data={data} />);
  await act(async () => {});
  const before = view.container.innerHTML;
  const spy = vi.spyOn(Storage.prototype, "setItem");
  await act(async () => events.get("dashboard-sections")!({ active: { id: "focus" }, over: { id: "removed-target" } } as DragEndEvent));
  expect(view.container.innerHTML).toBe(before);
  expect(spy).not.toHaveBeenCalled();
});
