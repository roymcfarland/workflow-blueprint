// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BoardWorkspace } from "@/components/board-workspace";
import { DashboardOverview } from "@/components/dashboard-overview";
import { ToastProvider } from "@/components/providers/toast-provider";
import { OFFLINE_MESSAGE, SIGNED_OUT_MESSAGE } from "@/lib/client-fetch";
import type { BoardSnapshot, DashboardSnapshot, DashboardTaskSummary, SerializedTask } from "@/lib/data";

const navigation = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
let fetchMock: ReturnType<typeof vi.fn>;

const subtask = (title: string, sortOrder: number, isComplete: boolean) => ({ id: title, title, sortOrder, isComplete, priority: "NONE" as const });
function task(isComplete = true): SerializedTask {
  return { id: "parent", title: "Parent", description: null, dueDate: null, archivedAt: null, completedAt: null,
    status: "IN_PROGRESS", sortOrder: 0, priority: "NONE", recurrence: "NONE",
    subtasks: [subtask("First", 0, false), subtask("Removed", 1, isComplete), subtask("Last", 2, true)],
    checklist: [{ id: "first", text: "First check", sortOrder: 0, isComplete: false }, { id: "removed", text: "Removed check", sortOrder: 1, isComplete }, { id: "last", text: "Last check", sortOrder: 2, isComplete: true }],
  };
}
function board(nextTask: SerializedTask): BoardSnapshot {
  return { id: "board", name: "Board", slug: "board", iconKey: "briefcase", description: "Current board description", noteContent: "", tasks: [nextTask] };
}
function dashboard(nextTask: SerializedTask): DashboardSnapshot {
  const summary: DashboardTaskSummary = { ...nextTask, focused: false, boardName: "Board", boardSlug: "board", boardIconKey: "briefcase", boardAccentColor: null, updatedAt: "2026-12-25T00:00:00Z", createdAt: "2026-12-25T00:00:00Z" };
  return {
    focusTasks: [], focusDoneTodayTasks: [],
    today: "2026-07-14", activeTaskCount: 1, activeTokens: [], boardBreakdown: [], boardHealth: [], closedLastSevenDays: 0, completionRate: 0, doneCount: 0, inProgressCount: 1, inProgressTasks: [summary], overdueCount: 0, dueTodayCount: 0, dueSoonCount: 0, weekDayCounts: [0, 0, 0, 0, 0, 0, 0], overdueTasks: [], recentlyCompletedTasks: [], staleTasks: [], dueTodayTasks: [], dueSoonTasks: [], totalTaskCount: 1, upcomingTasks: [] };
}
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  localStorage.clear();
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: vi.fn((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  Object.values(navigation).forEach((mock) => mock.mockReset());
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

type Site = "board subtask" | "checklist" | "dashboard subtask";
function open(site: Site, initialTask = task()) {
  render(<ToastProvider>{site === "dashboard subtask" ? <DashboardOverview data={dashboard(initialTask)} /> : <BoardWorkspace board={board(initialTask)} />}</ToastProvider>);
  expand(site);
}
function expand(site: Site) {
  if (site === "board subtask") fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
  if (site === "checklist") fireEvent.click(screen.getByRole("button", { name: "Edit task details" }));
  if (site === "dashboard subtask") fireEvent.click(screen.getByRole("button", { name: "Show subtasks for Parent" }));
}
function remove(site: Site) {
  fireEvent.click(site === "checklist" ? screen.getByRole("button", { name: "Remove checklist item Removed check" }) : screen.getAllByRole("button", { name: "Remove subtask" })[1]);
}
function close(site: Site) {
  if (site === "checklist") fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  if (site === "board subtask") fireEvent.keyDown(screen.getByRole("textbox", { name: "Add subtask" }), { key: "Escape" });
  if (site === "dashboard subtask") fireEvent.click(screen.getByRole("button", { name: "Hide subtasks for Parent" }));
}
function expectRows(site: Site, complete: boolean) {
  if (site === "board subtask") {
    expect(screen.getAllByRole("textbox", { name: "Subtask title" }).map((item) => (item as HTMLTextAreaElement).value)).toEqual(["First", "Removed", "Last"]);
    expect(within(screen.getByDisplayValue("Removed").parentElement!).getByRole("button", { name: complete ? "Mark subtask incomplete" : "Mark subtask complete" }).getAttribute("aria-pressed")).toBe(String(complete));
  } else if (site === "dashboard subtask") {
    expect(screen.getAllByRole("button", { name: /^Edit subtask / }).map((item) => item.textContent)).toEqual(["First", "Removed", "Last"]);
    expect(within(screen.getByRole("button", { name: "Edit subtask Removed" }).parentElement!).getByRole("button", { name: complete ? "Mark subtask incomplete" : "Mark subtask complete" }).getAttribute("aria-pressed")).toBe(String(complete));
  } else {
    expect(screen.getAllByRole("button", { name: /^Remove checklist item/ }).map((item) => item.getAttribute("aria-label"))).toEqual(["Remove checklist item First check", "Remove checklist item Removed check", "Remove checklist item Last check"]);
    expect(within(screen.getByText("Removed check").parentElement!).getByRole("button", { name: complete ? "Mark checklist item incomplete" : "Mark checklist item complete" }).getAttribute("aria-pressed")).toBe(String(complete));
  }
}

for (const site of ["board subtask", "checklist", "dashboard subtask"] as const) {
  const kind = site === "checklist" ? "checklist" : "subtasks";
  const message = site === "checklist" ? "Checklist item removed." : "Subtask removed.";
  const fallback = site === "checklist" ? "Unable to restore the checklist item." : "Unable to restore the subtask.";
  function deleted(initialTask: SerializedTask) {
    return { ...initialTask, [kind]: initialTask[kind]!.filter((_, index) => index !== 1) };
  }
  describe(site, () => {
    test.each([false, true])("Undo sends original index and state (%s), and applies returned task", async (isComplete) => {
      const initialTask = task(isComplete);
      fetchMock.mockResolvedValueOnce(response({ task: deleted(initialTask) })).mockResolvedValueOnce(response({ task: initialTask }));
      open(site, initialTask);
      remove(site);
      expect(await screen.findByText(message)).toBeDefined();
      expect(site === "board subtask" ? screen.queryByDisplayValue("Removed") : site === "checklist" ? screen.queryByText("Removed check") : screen.queryByRole("button", { name: "Edit subtask Removed" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const [url, init] = fetchMock.mock.calls[1];
      expect(url).toBe(`/api/tasks/parent/${kind}`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({ ...(kind === "checklist" ? { text: "Removed check" } : { title: "Removed" }), position: 1, isComplete });
      await waitFor(() => expectRows(site, isComplete));
    });

    test("Undo survives a closed editor or collapsed row", async () => {
      const initialTask = task();
      fetchMock.mockResolvedValueOnce(response({ task: deleted(initialTask) })).mockResolvedValueOnce(response({ task: initialTask }));
      open(site, initialTask);
      remove(site);
      await screen.findByText(message);
      close(site);
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expand(site);
      await waitFor(() => expectRows(site, true));
    });

    test.each(["offline", "signed-out", "server", "empty", "malformed", "unexpected", "missing-task", "null"])("Undo reports %s failure", async (failure) => {
      fetchMock.mockResolvedValueOnce(response({ task: deleted(task()) }));
      if (failure === "offline") fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      if (failure === "signed-out") fetchMock.mockResolvedValueOnce(response({ message: "hidden" }, 401));
      if (failure === "server") fetchMock.mockResolvedValueOnce(response({ message: "Restore was rejected" }, 400));
      if (failure === "empty") fetchMock.mockResolvedValueOnce(response({}, 400));
      if (failure === "malformed") fetchMock.mockResolvedValueOnce(new Response("bad json", { status: 500 }));
      if (failure === "unexpected") fetchMock.mockRejectedValueOnce(new Error("Not a server message"));
      if (failure === "missing-task") fetchMock.mockResolvedValueOnce(response({}));
      if (failure === "null") fetchMock.mockResolvedValueOnce(response(null));
      open(site);
      remove(site);
      await screen.findByText(message);
      close(site);
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(await screen.findByText(failure === "offline" ? OFFLINE_MESSAGE : failure === "signed-out" ? SIGNED_OUT_MESSAGE : failure === "server" ? "Restore was rejected" : fallback)).toBeDefined();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    test("failed removal never offers Undo", async () => {
      fetchMock.mockResolvedValueOnce(response({ message: "Cannot remove" }, 400));
      open(site);
      remove(site);
      await screen.findByText(site === "dashboard subtask" ? "Unable to delete the subtask." : "Cannot remove");
      expect(screen.queryByText(message)).toBeNull();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      expectRows(site, true);
    });
  });
}

test("workspace shows the description and supplies it and the Dashboard group to the edit dialog", () => {
  render(<BoardWorkspace board={{ ...board(task()), dashboardGroup: "WORK" }} />);
  expect(screen.getByText("Current board description")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Edit Board" }));
  expect((screen.getByRole("textbox", { name: "Description (optional)" }) as HTMLTextAreaElement).value).toBe("Current board description");
  expect(screen.getByRole("button", { name: "Work", pressed: true })).toBeDefined();
});
