// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  navigationMock.refresh.mockClear();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });
function focusCard() { return screen.getByRole("heading", { name: "Focus" }).closest(".blueprint-surface-flat") as HTMLElement; }
function progressCard() { return screen.getByRole("heading", { name: "Personal Tasks - In Progress" }).closest(".blueprint-surface-flat") as HTMLElement; }
const focused = taskSummary({ focused: true });
const second = taskSummary({ id: "second", title: "Second focus", focused: true, boardAccentColor: "#ff5500" });
const done = taskSummary({ id: "done", title: "Finished today", status: "DONE", focused: true, completedAt: "2026-07-14T12:00:00Z" });
function view(data: DashboardSnapshot) { return <ToastProvider><DashboardOverview data={data} /></ToastProvider>; }

test.each(["light", "dark"])("Focus rows, progress and targets in %s theme, with finished tasks counted but not listed", theme => {
  document.documentElement.classList.toggle("dark", theme === "dark");
  render(view(dashboardSnapshot({ focusTasks: [focused, second], focusDoneTodayTasks: [done] })));
  const card = within(focusCard());
  expect(card.getByText("1 of 3 done today")).toBeDefined();
  const bar = card.getByRole("progressbar", { name: "Focus tasks done today" });
  expect(bar.getAttribute("aria-valuenow")).toBe("1");
  expect(bar.getAttribute("aria-valuemin")).toBe("0");
  expect(bar.getAttribute("aria-valuemax")).toBe("3");
  expect(bar.getAttribute("aria-valuetext")).toBe("1 of 3 done today");
  expect(parseFloat((bar.firstElementChild as HTMLElement).style.width)).toBeCloseTo(100 / 3, 3);
  expect(card.getAllByRole("link").map(link => link.textContent)).toEqual([focused.title, second.title]);
  expect(card.getByRole("link", { name: focused.title }).getAttribute("href")).toBe("/boards/launch-plan?task=task-launch");
  expect(card.getAllByText("Launch Plan")).toHaveLength(2);
  expect(card.queryByRole("link", { name: done.title })).toBeNull();
  expect(card.queryByText(done.title)).toBeNull();
  expect(card.queryByRole("button", { name: /subtask/i })).toBeNull();
  for (const button of card.getAllByRole("button").filter(button => !button.getAttribute("aria-label")?.startsWith("Reorder"))) {
    expect(button.className).toContain("h-7 w-7");
    expect(button.className).toContain("focus-visible:outline-brand");
  }
  document.documentElement.classList.remove("dark");
});
test("empty Focus has guidance without a progress bar", () => {
  render(view(dashboardSnapshot()));
  const card = within(focusCard());
  expect(card.getByText("Nothing in focus yet. Use the target button on an In Progress task to add it.")).toBeDefined();
  expect(card.queryByRole("progressbar")).toBeNull();
});
test("Focus with only finished tasks has a full progress bar", () => {
  render(view(dashboardSnapshot({ focusDoneTodayTasks: [done] })));
  expect(within(focusCard()).getByText("1 of 1 done today")).toBeDefined();
  expect((within(focusCard()).getByRole("progressbar").firstElementChild as HTMLElement).style.width).toBe("100%");
  expect(within(focusCard()).queryByRole("link", { name: done.title })).toBeNull();
});
test("In Progress toggle turns on and off optimistically with aria-pressed and refresh", async () => {
  render(view(dashboardSnapshot()));
  const row = within(progressCard());
  let resolve!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(r => { resolve = r; }));
  const add = row.getByRole("button", { name: `Add ${focused.title} to Focus` });
  expect(add.getAttribute("aria-pressed")).toBe("false");
  expect(add.className).toContain("h-7 w-7");
  expect(add.className).toContain("focus-visible:outline-brand");
  fireEvent.click(add);
  const remove = row.getByRole("button", { name: `Remove ${focused.title} from Focus` });
  expect(remove.getAttribute("aria-pressed")).toBe("true");
  expect(remove.className).toContain("text-brand");
  expect((remove as HTMLButtonElement).disabled).toBe(true);
  expect(remove.nextElementSibling?.getAttribute("aria-label")).toBe(`Mark ${focused.title} done`);
  resolve(apiResponse({ ok: true }));
  await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenLastCalledWith("/api/tasks/task-launch/focus", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ focused: true }) }));
  fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
  fireEvent.click(remove);
  expect(row.getByRole("button", { name: `Add ${focused.title} to Focus` }).getAttribute("aria-pressed")).toBe("false");
  await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(2));
  expect(fetchMock).toHaveBeenLastCalledWith("/api/tasks/task-launch/focus", expect.objectContaining({ body: JSON.stringify({ focused: false }) }));
});
test.each(["response", "network"])("failed In Progress toggle reverts and shows an error (%s)", async failure => {
  render(view(dashboardSnapshot({ inProgressTasks: [focused] })));
  if (failure === "response") fetchMock.mockResolvedValueOnce(apiResponse({}, 409));
  else fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  fireEvent.click(within(progressCard()).getByRole("button", { name: `Remove ${focused.title} from Focus` }));
  await screen.findByRole("alert");
  const button = within(progressCard()).getByRole("button", { name: `Remove ${focused.title} from Focus` });
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(navigationMock.refresh).not.toHaveBeenCalled();
});
test("removing from Focus is optimistic and refresh updates In Progress without moving tasks", async () => {
  const initial = dashboardSnapshot({ inProgressTasks: [focused, second], focusTasks: [focused, second] });
  const rendered = render(view(initial));
  fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
  fireEvent.click(within(focusCard()).getByRole("button", { name: `Remove ${focused.title} from Focus` }));
  expect(within(focusCard()).queryByRole("link", { name: focused.title })).toBeNull();
  await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledOnce());
  rendered.rerender(view(dashboardSnapshot({ inProgressTasks: [{ ...focused, focused: false }, second], focusTasks: [second] })));
  await waitFor(() => expect(within(progressCard()).getByRole("button", { name: `Add ${focused.title} to Focus` }).getAttribute("aria-pressed")).toBe("false"));
  expect(within(progressCard()).getAllByRole("link").map(link => link.textContent)).toEqual([focused.title, second.title]);
});
test.each(["response", "network"])("failed removal restores the Focus row (%s)", async failure => {
  render(view(dashboardSnapshot({ focusTasks: [focused] })));
  if (failure === "response") fetchMock.mockResolvedValueOnce(apiResponse({}, 400));
  else fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  fireEvent.click(within(focusCard()).getByRole("button", { name: `Remove ${focused.title} from Focus` }));
  expect(within(focusCard()).queryByRole("link", { name: focused.title })).toBeNull();
  await screen.findByRole("alert");
  expect(within(focusCard()).getByRole("link", { name: focused.title })).toBeDefined();
  expect(within(focusCard()).getByText("0 of 1 done today")).toBeDefined();
  expect(navigationMock.refresh).not.toHaveBeenCalled();
});
test("done from Focus offers Undo and restores progress and the focused row", async () => {
  render(view(dashboardSnapshot({ focusTasks: [focused, second], focusDoneTodayTasks: [done] })));
  fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
  fireEvent.click(within(focusCard()).getByRole("button", { name: `Mark ${focused.title} done` }));
  await screen.findByRole("button", { name: "Undo" });
  expect(within(focusCard()).getByText("2 of 3 done today")).toBeDefined();
  expect(within(focusCard()).queryByRole("button", { name: `Mark ${focused.title} done` })).toBeNull();
  expect(within(focusCard()).queryByRole("link", { name: focused.title })).toBeNull();
  expect(fetchMock).toHaveBeenLastCalledWith("/api/tasks/task-launch/done", expect.objectContaining({ method: "POST" }));
  fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(within(focusCard()).getByText("1 of 3 done today")).toBeDefined());
  expect(within(focusCard()).getByRole("button", { name: `Mark ${focused.title} done` })).toBeDefined();
  expect(fetchMock).toHaveBeenLastCalledWith("/api/tasks/task-launch", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ status: "IN_PROGRESS" }) }));
});
test.each(["response", "network"])("failed Focus completion restores row and progress (%s)", async failure => {
  render(view(dashboardSnapshot({ focusTasks: [focused] })));
  if (failure === "response") fetchMock.mockResolvedValueOnce(apiResponse({}, 400));
  else fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  fireEvent.click(within(focusCard()).getByRole("button", { name: `Mark ${focused.title} done` }));
  await screen.findByRole("alert");
  expect(within(focusCard()).getByText("0 of 1 done today")).toBeDefined();
  expect(within(focusCard()).getByRole("button", { name: `Mark ${focused.title} done` })).toBeDefined();
  expect(navigationMock.refresh).not.toHaveBeenCalled();
});
test.each(["Focus", "In Progress"])("refresh after done in %s leaves no stale open row in either card", async source => {
  const initial = dashboardSnapshot({ inProgressTasks: [focused], focusTasks: [focused] });
  const rendered = render(view(initial));
  fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
  fireEvent.click(within(source === "Focus" ? focusCard() : progressCard()).getByRole("button", { name: `Mark ${focused.title} done` }));
  await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledOnce());
  const completedTask = { ...focused, status: "DONE" as const, completedAt: "2026-07-14T12:00:00Z" };
  rendered.rerender(view(dashboardSnapshot({ inProgressTasks: [], focusTasks: [], focusDoneTodayTasks: [completedTask] })));
  await waitFor(() => expect(within(progressCard()).queryByRole("link", { name: focused.title })).toBeNull());
  const card = within(focusCard());
  expect(card.getByText("1 of 1 done today")).toBeDefined();
  expect(card.queryByRole("link", { name: focused.title })).toBeNull();
  expect(card.queryByRole("button", { name: `Mark ${focused.title} done` })).toBeNull();
});
test("refresh after adding and removing in In Progress updates Focus", async () => {
  const initial = dashboardSnapshot({ inProgressTasks: [{ ...focused, focused: false }] });
  const rendered = render(view(initial));
  fetchMock.mockResolvedValue(apiResponse({ ok: true }));
  fireEvent.click(within(progressCard()).getByRole("button", { name: `Add ${focused.title} to Focus` }));
  await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(1));
  rendered.rerender(view(dashboardSnapshot({ inProgressTasks: [focused], focusTasks: [focused] })));
  expect(within(focusCard()).getByRole("link", { name: focused.title })).toBeDefined();
  await waitFor(() => expect(within(progressCard()).getByRole("button", { name: `Remove ${focused.title} from Focus` })).toBeDefined());
  fireEvent.click(within(progressCard()).getByRole("button", { name: `Remove ${focused.title} from Focus` }));
  await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(2));
  rendered.rerender(view(dashboardSnapshot({ inProgressTasks: [{ ...focused, focused: false }] })));
  expect(within(focusCard()).queryByRole("link", { name: focused.title })).toBeNull();
});

function rect(overrides: Partial<DOMRect>): DOMRect {
  return {
    bottom: 50,
    height: 50,
    left: 0,
    right: 200,
    top: 0,
    width: 200,
    x: 0,
    y: 0,
    toJSON() {
      return this;
    },
    ...overrides,
  } as DOMRect;
}


async function dragFirstRowAfterSecond(
  firstRow: HTMLElement,
  secondRow: HTMLElement,
  handle: HTMLElement,
) {
  firstRow.getBoundingClientRect = vi.fn(() =>
    rect({ left: 0, right: 200, top: 0, bottom: 50 }),
  );
  secondRow.getBoundingClientRect = vi.fn(() =>
    rect({ left: 0, right: 200, top: 60, bottom: 110 }),
  );
  handle.getBoundingClientRect = vi.fn(() =>
    rect({ left: 10, right: 30, top: 10, bottom: 30 }),
  );

  fireEvent.mouseDown(handle, { button: 0, clientX: 20, clientY: 20 });
  fireEvent.mouseMove(document, { clientX: 20, clientY: 35 });
  fireEvent.mouseMove(document, { clientX: 20, clientY: 55 });
  fireEvent.mouseMove(document, { clientX: 20, clientY: 75 });
  fireEvent.mouseMove(document, { clientX: 20, clientY: 85 });
  fireEvent.mouseMove(document, { clientX: 20, clientY: 85 });
  fireEvent.mouseUp(document, { button: 0, clientX: 20, clientY: 85 });

  await new Promise((resolve) => setTimeout(resolve, 50));
}

async function dragRowOntoItself(row: HTMLElement, handle: HTMLElement) {
  row.getBoundingClientRect = vi.fn(() => rect({ left: 0, right: 200, top: 0, bottom: 50 }));
  handle.getBoundingClientRect = vi.fn(() =>
    rect({ left: 10, right: 30, top: 10, bottom: 30 }),
  );

  fireEvent.mouseDown(handle, { button: 0, clientX: 20, clientY: 20 });
  fireEvent.mouseMove(document, { clientX: 20, clientY: 35 });
  fireEvent.mouseMove(document, { clientX: 20, clientY: 35 });
  expect(row.className).toContain("opacity-60");
  fireEvent.mouseUp(document, { button: 0, clientX: 20, clientY: 35 });

  await new Promise((resolve) => setTimeout(resolve, 50));
}


function focusOrder() { return within(focusCard()).getAllByRole("link").map(link => link.textContent); }
function focusRow(task: DashboardTaskSummary) {
  const handle = within(focusCard()).getByRole("button", { name: `Reorder ${task.title}` });
  return { handle, row: handle.closest("div.rounded-lg.border") as HTMLElement };
}
test("Focus grips have labels and the same dimensions as In Progress grips", () => {
  render(view(dashboardSnapshot({ focusTasks: [focused, second] })));
  for (const task of [focused, second]) {
    const { handle } = focusRow(task);
    expect(handle.className).toContain("h-6 w-6");
    expect(handle.querySelector("svg")?.getAttribute("class")).toContain("h-4 w-4");
    expect(handle.nextElementSibling?.tagName.toLowerCase()).toBe("svg");
  }
});
test("Focus drag saves the optimistic order, disables handles while pending and leaves section order alone", async () => {
  let resolve!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise<Response>(r => { resolve = r; }));
  render(view(dashboardSnapshot({ focusTasks: [focused, second] })));
  const sections = [...document.querySelectorAll("[data-dashboard-section]")].map(el => el.getAttribute("data-dashboard-section"));
  const firstRow = focusRow(focused);
  const secondRow = focusRow(second);
  await dragFirstRowAfterSecond(firstRow.row, secondRow.row, firstRow.handle);
  expect(focusOrder()).toEqual([second.title, focused.title]);
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/dashboard/focus/reorder", expect.objectContaining({
    method: "POST", body: JSON.stringify({ taskIds: [second.id, focused.id] }),
    headers: { "Content-Type": "application/json" },
  }));
  for (const task of [focused, second]) expect((focusRow(task).handle as HTMLButtonElement).disabled).toBe(true);
  expect([...document.querySelectorAll("[data-dashboard-section]")].map(el => el.getAttribute("data-dashboard-section"))).toEqual(sections);
  await act(async () => resolve(apiResponse({ ok: true })));
  await waitFor(() => expect((focusRow(focused).handle as HTMLButtonElement).disabled).toBe(false));
  expect(focusOrder()).toEqual([second.title, focused.title]);
});
test.each(["response", "network"])("failed Focus reorder restores the order and error line (%s)", async failure => {
  let settle!: () => void;
  fetchMock.mockReturnValueOnce(new Promise<Response>((resolve, reject) => {
    settle = () => failure === "response" ? resolve(apiResponse({}, 500)) : reject(new TypeError("Failed to fetch"));
  }));
  render(view(dashboardSnapshot({ focusTasks: [focused, second] })));
  const firstRow = focusRow(focused);
  await dragFirstRowAfterSecond(firstRow.row, focusRow(second).row, firstRow.handle);
  expect(focusOrder()).toEqual([second.title, focused.title]);
  await act(async () => settle());
  expect(await within(focusCard()).findByRole("alert")).toHaveProperty("textContent", "Unable to save the new order.");
  expect(focusOrder()).toEqual([focused.title, second.title]);
  expect((focusRow(focused).handle as HTMLButtonElement).disabled).toBe(false);
});
test("dropping a Focus task onto itself does not save", async () => {
  render(view(dashboardSnapshot({ focusTasks: [focused, second] })));
  const firstRow = focusRow(focused);
  await dragRowOntoItself(firstRow.row, firstRow.handle);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(focusOrder()).toEqual([focused.title, second.title]);
});
