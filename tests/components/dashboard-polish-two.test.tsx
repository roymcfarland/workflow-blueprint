// @vitest-environment jsdom




import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ToastProvider } from "@/components/providers/toast-provider";

import { DashboardOverview } from "@/components/dashboard-overview";
import type { DashboardSnapshot, DashboardTaskSummary } from "@/lib/data";

const navigationMock = vi.hoisted(() => ({
  refresh: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: navigationMock.refresh,
  }),
}));

let fetchMock: ReturnType<typeof vi.fn>;

function taskSummary(overrides: Partial<DashboardTaskSummary>): DashboardTaskSummary {
  return {
    focused: false,
    boardAccentColor: null,
    boardIconKey: "briefcase",
    boardName: "Launch Plan",
    boardSlug: "launch-plan",
    completedAt: null,
    dueDate: null,
    id: "task-launch",
    priority: "NONE",
    status: "IN_PROGRESS",
    subtasks: [],
    title: "Draft launch checklist",
    updatedAt: "2026-07-01T00:00:00.000Z",
    createdAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

function dashboardSnapshot(overrides: Partial<DashboardSnapshot> = {}): DashboardSnapshot {
  const inProgressTasks =
    overrides.inProgressTasks ?? [
      taskSummary({ id: "task-launch", title: "Draft launch checklist" }),
      taskSummary({
        boardIconKey: "kanban",
        boardName: "Customer Research",
        boardSlug: "customer-research",
        id: "task-retro",
        title: "Interview beta customer",
      }),
    ];

  return {
    focusTasks: [], focusDoneTodayTasks: [],
    today: "2026-07-14",
    activeTaskCount: 3,
    activeTokens: [],
    boardBreakdown: [
      {
        iconKey: "briefcase",
        name: "Launch Plan",
        percentage: 67,
        slug: "launch-plan",
        totalTasks: 2,
      },
      {
        iconKey: "kanban",
        name: "Customer Research",
        percentage: 33,
        slug: "customer-research",
        totalTasks: 1,
      },
    ],
    boardHealth: [],
    closedLastSevenDays: 1,
    completionRate: 33,
    doneCount: 1,
    inProgressCount: inProgressTasks.length,
    inProgressTasks,
    overdueCount: overrides.overdueTasks?.length ?? 0,
    dueTodayCount: overrides.dueTodayTasks?.length ?? 0,
    dueSoonCount: overrides.dueSoonTasks?.length ?? 0,
    weekDayCounts: [0, 0, 0, 0, 0, 0, 0],
    overdueTasks: [],
    recentlyCompletedTasks: [],
    staleTasks: [],
    dueTodayTasks: [],
    dueSoonTasks: [],
    totalTaskCount: 3,
    upcomingTasks: [],
    ...overrides,
  };
}

beforeEach(() => { localStorage.clear(); fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); navigationMock.refresh.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
test("completed dashboard subtask loses completed styling during editing and regains it on blur", () => {
  const data = dashboardSnapshot({ inProgressTasks: [taskSummary({ subtasks: [{ id: "finished", title: "Finished step", isComplete: true }] })] });
  render(<ToastProvider><DashboardOverview data={data} /></ToastProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Show subtasks for Draft launch checklist" }));
  const row = screen.getByRole("button", { name: "Edit subtask Finished step" }).parentElement!;
  expect(row.classList.contains("line-through")).toBe(true);
  expect(row.classList.contains("text-text-muted")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Edit subtask Finished step" }));
  const input = screen.getByRole("textbox", { name: "Subtask title for Finished step" });
  for (let element: HTMLElement | null = input; element; element = element.parentElement) {
    expect(element.classList.contains("line-through")).toBe(false);
    expect(element.classList.contains("text-text-muted")).toBe(false);
    expect(element.classList.contains("opacity-60")).toBe(false);
  }
  fireEvent.blur(input);
  expect(screen.getByRole("button", { name: "Edit subtask Finished step" })).toBeDefined();
  expect(row.classList.contains("line-through")).toBe(true);
  expect(row.classList.contains("text-text-muted")).toBe(true);
});
