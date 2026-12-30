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

function apiResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}


beforeEach(() => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  navigationMock.refresh.mockClear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const lists = ["inProgressTasks", "overdueTasks", "dueTodayTasks", "dueSoonTasks", "staleTasks", "recentlyCompletedTasks"] as const;
test.each(lists)("%s links directly to its task", (list) => {
  const data = dashboardSnapshot({ inProgressTasks: [], [list]: [taskSummary({ title: "Linked task" })] });
  render(<DashboardOverview data={data} />);
  expect(screen.getByRole("link", { name: /Linked task/ }).getAttribute("href")).toBe("/boards/launch-plan?task=task-launch");
});
test.each(lists.slice(0, 5))("%s mark done and undo restore row and header count", async (list) => {
  const data = dashboardSnapshot({ inProgressTasks: [], [list]: [taskSummary({ title: "Undo task", status: "ON_DECK" })], overdueCount: 13, dueTodayCount: 14, dueSoonCount: 15 });
  render(<ToastProvider><DashboardOverview data={data} /></ToastProvider>);
  const label = list === "inProgressTasks" ? "Personal Tasks - In Progress" : list === "overdueTasks" ? "Overdue" : list === "dueTodayTasks" ? "Due Today" : list === "dueSoonTasks" ? "Due Soon" : "Needs Attention";
  const heading = screen.getByRole("heading", { name: label });
  const header = heading.parentElement!.parentElement!;
  const before = header.textContent;
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Mark Undo task done" }));
  await screen.findByRole("button", { name: "Undo" });
  expect(screen.queryByRole("link", { name: /Undo task/ })).toBeNull();
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("link", { name: /Undo task/ });
  expect(header.textContent).toBe(before);
  expect(fetchMock.mock.calls[1][0]).toBe("/api/tasks/task-launch");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ status: "ON_DECK" });
  expect(navigationMock.refresh).toHaveBeenCalledTimes(2);
});
test.each(["response", "network"])("dashboard failed undo (%s) keeps row absent", async (failure) => {
  render(<ToastProvider><DashboardOverview data={dashboardSnapshot()} /></ToastProvider>);
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Mark Draft launch checklist done" }));
  await screen.findByRole("button", { name: "Undo" });
  if (failure === "response") fetchMock.mockResolvedValueOnce(apiResponse({}, 400));
  else fetchMock.mockRejectedValueOnce(new Error("Offline"));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("link", { name: /Draft launch checklist/ })).toBeNull();
});

test("Needs Attention undo survives a server refresh that touches updatedAt, and can complete again", async () => {
  const stale = taskSummary({ title: "Stale task", status: "ON_DECK" });
  const initial = dashboardSnapshot({ inProgressTasks: [], staleTasks: [stale] });
  const done = dashboardSnapshot({ inProgressTasks: [], staleTasks: [], recentlyCompletedTasks: [{ ...stale, status: "DONE" }] });
  const content = (data: DashboardSnapshot) => <ToastProvider><DashboardOverview data={data} /></ToastProvider>;
  const view = render(content(initial));
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Mark Stale task done" }));
  await screen.findByRole("button", { name: "Undo" });
  view.rerender(content(done));
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("button", { name: "Mark Stale task done" });
  const refreshed = dashboardSnapshot({ inProgressTasks: [], staleTasks: [] });
  view.rerender(content(refreshed));
  expect(screen.getByRole("button", { name: "Mark Stale task done" })).toBeDefined();
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Mark Stale task done" }));
  await screen.findByRole("button", { name: "Undo" });
  expect(screen.queryByRole("link", { name: /Stale task/ })).toBeNull();
});

test("undo restores only its task and preserves other visible and restored rows", async () => {
  const first = taskSummary({ id: "first", title: "First stale", status: "ON_DECK" });
  const second = taskSummary({ id: "second", title: "Second stale", status: "ON_DECK" });
  render(<ToastProvider><DashboardOverview data={dashboardSnapshot({ inProgressTasks: [], staleTasks: [first, second] })} /></ToastProvider>);
  fetchMock.mockResolvedValue(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Mark First stale done" }));
  await screen.findByRole("button", { name: "Undo" });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("button", { name: "Mark First stale done" });
  expect(screen.getByRole("button", { name: "Mark Second stale done" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Mark Second stale done" }));
  await screen.findByRole("button", { name: "Undo" });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("button", { name: "Mark Second stale done" });
  expect(screen.getAllByRole("button", { name: /Mark .* stale done/ })).toHaveLength(2);
});


test("dashboard Undo PATCH restores IN_PROGRESS", async () => {
  const original = taskSummary({ status: "IN_PROGRESS" });
  render(<ToastProvider><DashboardOverview data={dashboardSnapshot({ inProgressTasks: [original] })} /></ToastProvider>);
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Mark Draft launch checklist done" }));
  await screen.findByRole("button", { name: "Undo" });
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("button", { name: "Mark Draft launch checklist done" });
  expect(fetchMock.mock.calls[1][0]).toBe(`/api/tasks/${original.id}`);
  expect(fetchMock.mock.calls[1][1].method).toBe("PATCH");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ status: "IN_PROGRESS" });
});

test.each(["offline", "signed-out", "other"])("dashboard Undo preserves the fallback except for recognized %s request failures", async (kind) => {
  const { OFFLINE_MESSAGE, SIGNED_OUT_MESSAGE } = await import("@/lib/client-fetch");
  render(<ToastProvider><DashboardOverview data={dashboardSnapshot()} /></ToastProvider>);
  fetchMock.mockResolvedValueOnce(apiResponse({}));
  fireEvent.click(screen.getByRole("button", { name: "Mark Draft launch checklist done" }));
  await screen.findByRole("button", { name: "Undo" });
  if (kind === "signed-out") fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
  else fetchMock.mockRejectedValueOnce(kind === "offline" ? new TypeError("Failed to fetch") : new Error(OFFLINE_MESSAGE));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain(kind === "offline" ? OFFLINE_MESSAGE : kind === "signed-out" ? SIGNED_OUT_MESSAGE : "Unable to undo status change.");
  expect(screen.queryByText("Failed to fetch")).toBeNull();
  expect(screen.queryByRole("link", { name: /Draft launch checklist/ })).toBeNull();
});
