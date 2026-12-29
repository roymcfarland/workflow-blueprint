// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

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

function apiResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

type DashboardSubtaskSummary = DashboardTaskSummary["subtasks"][number];

function renderExpandedSubtasks(subtasks: DashboardSubtaskSummary[]) {
  render(
    <DashboardOverview
      data={dashboardSnapshot({
        inProgressTasks: [
          taskSummary({
            subtasks,
          }),
        ],
      })}
    />,
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Show subtasks for Draft launch checklist" }),
  );
}


beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("New Task menu focuses, navigates, wraps, closes on Tab and outside events, and exposes expanded state", () => {
  render(<DashboardOverview data={dashboardSnapshot()} />);
  const trigger = screen.getByRole("button", { name: "New Task" });
  expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  trigger.focus();
  fireEvent.click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  const [first, last] = screen.getAllByRole("menuitem");
  expect(document.activeElement).toBe(first);
  for (const [key, expected] of [["ArrowUp", last], ["ArrowDown", first], ["End", last], ["Home", first], ["ArrowDown", last], ["ArrowDown", first]] as const) {
    fireEvent.keyDown(document.activeElement!, { key });
    expect(document.activeElement).toBe(expected);
  }
  fireEvent.keyDown(first, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(trigger);
  fireEvent.keyDown(screen.getAllByRole("menuitem")[0], { key: "Tab" });
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("heading", { name: "Dashboard" }));
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
});

test.each(["Escape", "Enter", "blur", "unchanged", "empty"])("dashboard subtask edit restores its control after %s", async (route) => {
  fetchMock.mockResolvedValue(apiResponse({ ok: true }));
  renderExpandedSubtasks([{ id: "s-1", title: "Draft outline", isComplete: false }]);
  const opener = screen.getByRole("button", { name: "Edit subtask Draft outline" });
  opener.focus();
  fireEvent.click(opener);
  const input = screen.getByRole("textbox", { name: "Subtask title for Draft outline" });
  if (route !== "unchanged") fireEvent.change(input, { target: { value: route === "empty" ? "" : "New title" } });
  if (route === "blur") fireEvent.blur(input);
  else fireEvent.keyDown(input, { key: route === "Escape" ? "Escape" : "Enter" });
  const name = ["Escape", "unchanged", "empty"].includes(route) ? "Draft outline" : "New title";
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: `Edit subtask ${name}` })));
});
