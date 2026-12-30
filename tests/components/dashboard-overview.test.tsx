// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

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

function relativeLuminance(hex: string) {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((channel) => Number.parseInt(channel, 16) / 255)
    .map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );

  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrastRatio(foreground: string, background: string) {
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background));
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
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

function sortableTaskRow(title: string) {
  const handle = screen.getByRole("button", { name: `Reorder ${title}` });
  const row = handle.closest("div.rounded-lg.border") as HTMLElement | null;
  if (!row) {
    throw new Error(`Could not find sortable task row for ${title}.`);
  }

  return { handle, row };
}

function sortableSubtaskRow(title: string) {
  const row = screen
    .getByText(title)
    .closest("div.flex.items-center.gap-2.text-sm") as HTMLElement | null;
  if (!row) {
    throw new Error(`Could not find sortable subtask row for ${title}.`);
  }

  return {
    handle: within(row).getByRole("button", { name: "Reorder subtask" }),
    row,
  };
}

function sortableSection(label: string) {
  const handle = screen.getByRole("button", { name: `Reorder ${label} section` });
  const row = handle.closest("[data-dashboard-section]");
  if (!row) {
    throw new Error(`Could not find sortable dashboard section for ${label}.`);
  }

  return { handle, row: row as HTMLElement };
}

function expectTwentyFourPixelTarget(button: HTMLElement) {
  expect(button.className).toContain("h-6");
  expect(button.className).toContain("w-6");
  expect(button.className).toContain("items-center");
  expect(button.className).toContain("justify-center");
  expect(button.querySelector("svg")?.getAttribute("class")).toContain("h-4 w-4");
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

function inProgressTaskOrder() {
  return screen
    .getAllByRole("button", { name: /^Reorder / })
    .filter((button) => {
      const label = button.getAttribute("aria-label");
      return label !== "Reorder subtask" && !label?.endsWith(" section");
    })
    .map((button) => button.getAttribute("aria-label")?.replace("Reorder ", ""));
}

function subtaskOrder() {
  return screen
    .getAllByRole("button", { name: /^Edit subtask / })
    .map((button) => button.getAttribute("aria-label")?.replace("Edit subtask ", ""));
}

function sectionOrder() {
  return screen
    .getAllByRole("button", { name: /^Reorder .+ section$/ })
    .map((button) =>
      button.getAttribute("aria-label")?.replace(/^Reorder | section$/g, ""),
    );
}

// Vitest globals are disabled, so Testing Library does not install automatic cleanup.
// Every panel group must unmount its dashboard before the next test starts.
afterEach(cleanup);

describe("DashboardOverview in-progress panel", () => {
  beforeEach(() => {
    fetchMock = vi.fn();
    navigationMock.refresh.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  test("renders in-progress tasks without the Boards section", () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);

    expect(screen.getByText("Draft launch checklist")).toBeDefined();
    expect(screen.getByText("Interview beta customer")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Boards" })).toBeNull();
  });

  test("keeps dashboard drag and disclosure targets at least 24 by 24 pixels", () => {
    renderExpandedSubtasks([
      {
        id: "subtask-one",
        isComplete: false,
        title: "Outline release notes",
      },
    ]);

    [
      screen.getByRole("button", { name: "Hide subtasks for Draft launch checklist" }),
      screen.getByRole("button", { name: "Reorder Draft launch checklist" }),
      screen.getByRole("button", { name: "Reorder subtask" }),
      screen.getByRole("button", { name: "Reorder Snapshot section" }),
    ].forEach(expectTwentyFourPixelTarget);
  });

  test("gives the dashboard section grid a zero-floor base column", () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);

    const sectionGrid = screen
      .getByRole("button", { name: "Reorder Snapshot section" })
      .closest("div.grid.gap-6");
    expect(sectionGrid?.className).toContain("grid-cols-1");
  });

  test("keeps the light done-status text token at WCAG AA contrast", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const rootBlock = css.match(/:root\s*{([^}]*)}/)?.[1];
    const statusDone = rootBlock?.match(/--status-done:\s*(#[\da-f]{6})\s*;/i)?.[1];

    expect(statusDone).toBeDefined();
    expect(contrastRatio(statusDone!, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  test("reorders in-progress tasks and persists the new order", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));

    render(<DashboardOverview data={dashboardSnapshot()} />);

    const first = sortableTaskRow("Draft launch checklist");
    const second = sortableTaskRow("Interview beta customer");
    await dragFirstRowAfterSecond(first.row, second.row, first.handle);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/dashboard/in-progress/reorder");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      taskIds: ["task-retro", "task-launch"],
    });
    await waitFor(() =>
      expect(inProgressTaskOrder()).toEqual([
        "Interview beta customer",
        "Draft launch checklist",
      ]),
    );
  });

  test("does not persist an in-progress task dropped onto itself", async () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);

    const task = sortableTaskRow("Draft launch checklist");
    await dragRowOntoItself(task.row, task.handle);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(inProgressTaskOrder()).toEqual([
      "Draft launch checklist",
      "Interview beta customer",
    ]);
  });

  test("shows an error and restores the task order when reordering fails", async () => {
    let resolveFetch!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(<DashboardOverview data={dashboardSnapshot()} />);

    const first = sortableTaskRow("Draft launch checklist");
    const second = sortableTaskRow("Interview beta customer");
    await dragFirstRowAfterSecond(first.row, second.row, first.handle);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(inProgressTaskOrder()).toEqual([
        "Interview beta customer",
        "Draft launch checklist",
      ]),
    );

    resolveFetch(apiResponse({}, 500));

    const error = await screen.findByText("Unable to save the new order.");
    expect(error.className).toContain("text-sm");
    await waitFor(() =>
      expect(inProgressTaskOrder()).toEqual([
        "Draft launch checklist",
        "Interview beta customer",
      ]),
    );
  });

  test("marks an in-progress task done and removes it from the list", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));

    render(<DashboardOverview data={dashboardSnapshot()} />);

    fireEvent.click(screen.getByRole("button", { name: "Mark Draft launch checklist done" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/tasks/task-launch/done");
    expect(init.method).toBe("POST");
    await waitFor(() => expect(screen.queryByText("Draft launch checklist")).toBeNull());
  });

  test("shows an error and restores the task when marking it done fails", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));

    render(<DashboardOverview data={dashboardSnapshot()} />);

    fireEvent.click(screen.getByRole("button", { name: "Mark Draft launch checklist done" }));

    expect(screen.queryByText("Draft launch checklist")).toBeNull();

    await waitFor(() =>
      expect(screen.getByText("Unable to mark the task done.")).toBeDefined(),
    );
    expect(screen.getByText("Draft launch checklist")).toBeDefined();
  });

  test("expands and hides subtasks from the in-progress row caret", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          inProgressTasks: [
            taskSummary({
              subtasks: [
                { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
                { id: "subtask-review", isComplete: true, title: "Review launch notes" },
              ],
            }),
            taskSummary({
              id: "task-retro",
              title: "Interview beta customer",
            }),
          ],
        })}
      />,
    );

    const showButton = screen.getByRole("button", {
      name: "Show subtasks for Draft launch checklist",
    });

    fireEvent.click(showButton);

    expect(screen.getByText("Draft intro copy")).toBeDefined();
    expect(screen.getByText("Review launch notes")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Hide subtasks for Draft launch checklist" }),
    );

    expect(screen.queryByText("Draft intro copy")).toBeNull();
    expect(screen.queryByText("Review launch notes")).toBeNull();
  });

  test("toggles a subtask via the toggle button optimistically and patches the subtask", async () => {
    let resolveFetch!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(
      <DashboardOverview
        data={dashboardSnapshot({
          inProgressTasks: [
            taskSummary({
              subtasks: [
                { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
                { id: "subtask-review", isComplete: false, title: "Review launch notes" },
              ],
            }),
          ],
        })}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Show subtasks for Draft launch checklist" }),
    );

    const changedRow = sortableSubtaskRow("Draft intro copy").row;
    const untouchedRow = sortableSubtaskRow("Review launch notes").row;
    const toggle = within(changedRow).getByRole("button", { name: "Mark subtask complete" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(toggle);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Mark subtask incomplete" })
          .getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    expect(
      within(untouchedRow)
        .getByRole("button", { name: "Mark subtask complete" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    const disabledEditor = within(untouchedRow).getByRole("button", {
      name: "Edit subtask Review launch notes",
    }) as HTMLButtonElement;
    expect(disabledEditor.disabled).toBe(true);
    fireEvent.click(disabledEditor);
    expect(screen.queryByRole("textbox", { name: "Subtask title for Review launch notes" })).toBeNull();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/subtasks/subtask-brief");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ isComplete: true });

    resolveFetch(apiResponse({ ok: true }));

    await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(1));
  });

  test("shows an error and restores a subtask toggle when the patch fails", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Mark subtask complete" }));

    expect(
      screen
        .getByRole("button", { name: "Mark subtask incomplete" })
        .getAttribute("aria-pressed"),
    ).toBe("true");

    const error = await screen.findByText("Unable to update the subtask.");
    expect(error.className).toContain("text-xs");
    expect(
      screen
        .getByRole("button", { name: "Mark subtask complete" })
        .getAttribute("aria-pressed"),
    ).toBe("false");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/subtasks/subtask-brief");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ isComplete: true });
  });

  test("renames a subtask title optimistically and patches the subtask", async () => {
    let resolveFetch!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
      { id: "subtask-review", isComplete: false, title: "Review launch notes" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Edit subtask Draft intro copy" }));

    const input = screen.getByRole("textbox", {
      name: "Subtask title for Draft intro copy",
    });

    fireEvent.change(input, { target: { value: "Revise intro copy" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Edit subtask Revise intro copy" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Edit subtask Review launch notes" })).toBeDefined();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/subtasks/subtask-brief");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ title: "Revise intro copy" });

    resolveFetch(apiResponse({ ok: true }));

    await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(1));
  });

  test("shows an error and restores a subtask title when the rename fails", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Edit subtask Draft intro copy" }));
    const input = screen.getByRole("textbox", {
      name: "Subtask title for Draft intro copy",
    });
    fireEvent.change(input, { target: { value: "Revise intro copy" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.getByRole("button", { name: "Edit subtask Revise intro copy" })).toBeDefined();

    const error = await screen.findByText("Unable to update the subtask.");
    expect(error.className).toContain("text-xs");
    expect(screen.getByRole("button", { name: "Edit subtask Draft intro copy" })).toBeDefined();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/subtasks/subtask-brief");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ title: "Revise intro copy" });
  });

  test("reverts an empty subtask title without patching", () => {
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Edit subtask Draft intro copy" }));
    const input = screen.getByRole("textbox", {
      name: "Subtask title for Draft intro copy",
    });

    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.blur(input);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit subtask Draft intro copy" })).toBeDefined();
  });

  test("cancels subtask title editing with Escape without patching", () => {
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Edit subtask Draft intro copy" }));
    const input = screen.getByRole("textbox", {
      name: "Subtask title for Draft intro copy",
    });

    fireEvent.change(input, { target: { value: "Revise intro copy" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit subtask Draft intro copy" })).toBeDefined();
  });

  test("keeps editing when an unhandled subtask title key is pressed", () => {
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Edit subtask Draft intro copy" }));
    const input = screen.getByRole("textbox", {
      name: "Subtask title for Draft intro copy",
    }) as HTMLInputElement;

    fireEvent.change(input, { target: { value: "Revise intro copy" } });
    fireEvent.keyDown(input, { key: "a" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(input.value).toBe("Revise intro copy");
    expect(screen.getByRole("textbox", { name: "Subtask title for Draft intro copy" })).toBe(input);
  });

  test("reverts an unchanged subtask title without patching", () => {
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Edit subtask Draft intro copy" }));
    fireEvent.keyDown(
      screen.getByRole("textbox", { name: "Subtask title for Draft intro copy" }),
      { key: "Enter" },
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit subtask Draft intro copy" })).toBeDefined();
  });

  test("deletes a subtask via the trash button", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));

    render(
      <DashboardOverview
        data={dashboardSnapshot({
          inProgressTasks: [
            taskSummary({
              subtasks: [
                { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
              ],
            }),
          ],
        })}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Show subtasks for Draft launch checklist" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove subtask" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/subtasks/subtask-brief");
    expect(init.method).toBe("DELETE");

    await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalled());
  });

  test("shows an error and restores a subtask when deletion fails", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Remove subtask" }));

    expect(screen.queryByText("Draft intro copy")).toBeNull();

    const error = await screen.findByText("Unable to delete the subtask.");
    expect(error.className).toContain("text-xs");
    expect(screen.getByText("Draft intro copy")).toBeDefined();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/subtasks/subtask-brief");
    expect(init.method).toBe("DELETE");
  });

  test("reorders subtasks and persists the new order", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
      { id: "subtask-review", isComplete: false, title: "Review launch notes" },
    ]);

    const first = sortableSubtaskRow("Draft intro copy");
    const second = sortableSubtaskRow("Review launch notes");
    await dragFirstRowAfterSecond(first.row, second.row, first.handle);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/tasks/task-launch/subtasks/reorder");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      subtaskIds: ["subtask-review", "subtask-brief"],
    });
  });

  test("does not persist a subtask dropped onto itself", async () => {
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
      { id: "subtask-review", isComplete: false, title: "Review launch notes" },
    ]);

    const subtask = sortableSubtaskRow("Draft intro copy");
    await dragRowOntoItself(subtask.row, subtask.handle);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(subtaskOrder()).toEqual(["Draft intro copy", "Review launch notes"]);
  });

  test("shows an error and restores the subtask order when reordering fails", async () => {
    let resolveFetch!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );
    renderExpandedSubtasks([
      { id: "subtask-brief", isComplete: false, title: "Draft intro copy" },
      { id: "subtask-review", isComplete: false, title: "Review launch notes" },
    ]);

    const first = sortableSubtaskRow("Draft intro copy");
    const second = sortableSubtaskRow("Review launch notes");
    await dragFirstRowAfterSecond(first.row, second.row, first.handle);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(subtaskOrder()).toEqual(["Review launch notes", "Draft intro copy"]),
    );

    resolveFetch(apiResponse({}, 500));

    expect(await screen.findByText("Unable to reorder subtasks.")).toBeDefined();
    await waitFor(() =>
      expect(subtaskOrder()).toEqual(["Draft intro copy", "Review launch notes"]),
    );
  });

  test("does not render a subtask caret for tasks without subtasks", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          inProgressTasks: [
            taskSummary({
              subtasks: [],
            }),
          ],
        })}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Show subtasks for Draft launch checklist" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Mark Draft launch checklist done" })).toBeDefined();
  });
});

describe("DashboardOverview board health panel", () => {
  test("renders boards with open and overdue counts", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          boardHealth: [
            {
              accentColor: null,
              iconKey: "briefcase",
              name: "Launch Plan",
              openCount: 3,
              overdueCount: 1,
              slug: "launch-plan",
            },
          ],
        })}
      />,
    );

    const boardHealthLink = screen.getByText("1 overdue").closest("a");

    expect(boardHealthLink?.getAttribute("href")).toBe("/boards/launch-plan");
    expect(boardHealthLink?.textContent).toContain("Launch Plan");
    expect(screen.getByText("1 overdue")).toBeDefined();
    expect(screen.getByText("3 open")).toBeDefined();
  });

  test("omits the overdue count when a board has none", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          boardHealth: [
            {
              accentColor: null,
              iconKey: "briefcase",
              name: "Launch Plan",
              openCount: 2,
              overdueCount: 0,
              slug: "launch-plan",
            },
          ],
        })}
      />,
    );

    expect(screen.queryByText("0 overdue")).toBeNull();
    expect(screen.getByText("2 open")).toBeDefined();
  });

  test("shows an all-caught-up empty state when no board has open work", () => {
    render(<DashboardOverview data={dashboardSnapshot({ boardHealth: [] })} />);

    expect(screen.getByText("Every board is caught up.")).toBeDefined();
  });
});

describe("DashboardOverview snapshot ring", () => {
  afterEach(() => {
    cleanup();
  });

  test("the ring reflects completion rate, not total task volume", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          activeTaskCount: 4,
          completionRate: 40,
          doneCount: 2,
          totalTaskCount: 20,
        })}
      />,
    );

    expect(screen.getByRole("img", { name: "40% of active work is done" })).toBeDefined();
    expect(screen.queryByText("20")).toBeNull();
    expect(screen.queryByRole("img", { name: /task breakdown/i })).toBeNull();
  });

  test("shows 0% when every task is archived and none are active", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          activeTaskCount: 0,
          completionRate: 0,
          doneCount: 0,
          inProgressTasks: [],
        })}
      />,
    );

    expect(screen.getByRole("img", { name: "0% of active work is done" })).toBeDefined();
  });

  test("the completion arc uses a hatched pattern fill instead of a flat color", () => {
    render(
      <DashboardOverview data={dashboardSnapshot({ completionRate: 40 })} />,
    );

    const svg = screen.getByRole("img", { name: "40% of active work is done" });
    const pattern = svg.querySelector("pattern");
    const circles = svg.querySelectorAll("circle");

    expect(pattern).not.toBeNull();
    expect(circles[1]?.getAttribute("stroke")).toBe(`url(#${pattern?.id})`);
    expect(circles[0]?.getAttribute("stroke")).toBe("var(--brand-soft)");
  });
});

describe("DashboardOverview overdue and due soon panel", () => {
  beforeEach(() => {
    fetchMock = vi.fn();
    navigationMock.refresh.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  test.each([
    { heading: "Overdue", tasksKey: "overdueTasks", countKey: "overdueCount" },
    { heading: "Due Today", tasksKey: "dueTodayTasks", countKey: "dueTodayCount" },
    { heading: "Due Soon", tasksKey: "dueSoonTasks", countKey: "dueSoonCount" },
  ])("$heading shows true totals and overflow, decrementing on completion", async ({ heading, tasksKey, countKey }) => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    render(<DashboardOverview data={dashboardSnapshot({
      [tasksKey]: Array.from({ length: 6 }, (_, index) => taskSummary({ id: `due-${index}`, title: `Due row ${index}` })),
      [countKey]: 8,
    })} />);
    const section = screen.getByRole("heading", { name: heading }).parentElement!.parentElement!;
    expect(within(section).getByText("8")).toBeDefined();
    expect(screen.getByText("+2 more").className).toContain("text-text-muted");
    fireEvent.click(screen.getByRole("button", { name: "Mark Due row 0 done" }));
    await waitFor(() => expect(within(section).getByText("7")).toBeDefined());
    expect(screen.getByText("+2 more")).toBeDefined();
  });

  test("renders overdue tasks with an upbeat empty state for due today and due soon", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          overdueTasks: [
            taskSummary({
              dueDate: "2026-01-01T00:00:00.000Z",
              id: "task-overdue",
              title: "Renew SSL certificate",
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText("Renew SSL certificate")).toBeDefined();
    expect(screen.getByText("Jan 1")).toBeDefined();
    expect(screen.getByText("Nothing due today.")).toBeDefined();
    expect(screen.getByText("Nothing due in the next 3 days.")).toBeDefined();
  });

  test("renders due-today tasks with upbeat empty states for overdue and due soon", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          dueTodayTasks: [
            taskSummary({
              dueDate: "2026-07-20T00:00:00.000Z",
              id: "task-due-today",
              title: "File quarterly report",
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText("File quarterly report")).toBeDefined();
    expect(screen.getByText("Nothing overdue — nice work.")).toBeDefined();
    expect(screen.getByText("Nothing due in the next 3 days.")).toBeDefined();
  });

  test("renders due-soon tasks with upbeat empty states for overdue and due today", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          dueSoonTasks: [
            taskSummary({
              dueDate: "2026-07-21T00:00:00.000Z",
              id: "task-due-soon",
              title: "Renew domain",
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText("Renew domain")).toBeDefined();
    expect(screen.getByText("Nothing overdue — nice work.")).toBeDefined();
    expect(screen.getByText("Nothing due today.")).toBeDefined();
  });

  test("marks an overdue task done and removes it from the list", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));

    render(
      <DashboardOverview
        data={dashboardSnapshot({
          overdueTasks: [taskSummary({ id: "task-overdue", title: "Renew SSL certificate" })],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mark Renew SSL certificate done" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tasks/task-overdue/done",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await waitFor(() => expect(screen.queryByText("Renew SSL certificate")).toBeNull());
  });

  test("marks a due-today task done and removes it from the list", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));

    render(
      <DashboardOverview
        data={dashboardSnapshot({
          dueTodayTasks: [
            taskSummary({ id: "task-due-today", title: "File quarterly report" }),
          ],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mark File quarterly report done" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tasks/task-due-today/done",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await waitFor(() => expect(screen.queryByText("File quarterly report")).toBeNull());
  });

  test("marks a due-soon task done and removes it from the list", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));

    render(
      <DashboardOverview
        data={dashboardSnapshot({
          dueSoonTasks: [taskSummary({ id: "task-due-soon", title: "Renew domain" })],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mark Renew domain done" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tasks/task-due-soon/done",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await waitFor(() => expect(screen.queryByText("Renew domain")).toBeNull());
  });

  test("shows an error and restores the task when marking it done fails", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));

    render(
      <DashboardOverview
        data={dashboardSnapshot({
          overdueTasks: [taskSummary({ id: "task-overdue", title: "Renew SSL certificate" })],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mark Renew SSL certificate done" }));

    expect(screen.queryByText("Renew SSL certificate")).toBeNull();

    await waitFor(() =>
      expect(screen.getAllByText("Unable to mark the task done.")).toHaveLength(1),
    );
    expect(screen.getByText("Renew SSL certificate")).toBeDefined();
  });
});

describe("DashboardOverview this week panel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-14T12:00:00.000Z"));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test("week labels follow snapshot today even when the browser is a day ahead", () => {
    vi.setSystemTime(new Date("2026-12-29T04:30:00Z"));
    render(<DashboardOverview data={dashboardSnapshot({ today: "2026-12-28", weekDayCounts: [2, 1, 0, 0, 0, 0, 0] })} />);
    expect(screen.getByLabelText("Today: 2 due")).toBeDefined();
    expect(screen.getByLabelText("Tue: 1 due")).toBeDefined();
    expect(screen.getByLabelText("Wed: 0 due")).toBeDefined();
  });

  test("uses the snapshot weekday counts and labels today", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          weekDayCounts: [2, 0, 1, 0, 0, 0, 0],
        })}
      />,
    );

    expect(screen.getByLabelText("Today: 2 due")).toBeDefined();
    expect(screen.getByLabelText("Thu: 1 due")).toBeDefined();
    expect(screen.getByLabelText("Wed: 0 due")).toBeDefined();
  });

  test("shows counts beyond the six-row display cap", () => {
    render(<DashboardOverview data={dashboardSnapshot({ weekDayCounts: [8, 0, 0, 0, 0, 0, 9], upcomingTasks: [] })} />);
    expect(screen.getByLabelText("Today: 8 due")).toBeDefined();
    expect(screen.getByLabelText("Mon: 9 due")).toBeDefined();
  });

  test("shows an empty state when nothing is due this week", () => {
    render(<DashboardOverview data={dashboardSnapshot({ upcomingTasks: [] })} />);

    expect(screen.getByText("Nothing on the calendar this week.")).toBeDefined();
  });
});

describe("DashboardOverview recently completed panel", () => {
  test("renders completed tasks with a completion date", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          recentlyCompletedTasks: [
            taskSummary({
              completedAt: "2026-07-12T00:00:00.000Z",
              id: "task-done",
              status: "DONE",
              title: "Ship the release notes",
            }),
            taskSummary({
              completedAt: null,
              id: "task-missing-date",
              status: "DONE",
              title: "Close the follow-up",
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText("Ship the release notes")).toBeDefined();
    expect(screen.getByText("Jul 12")).toBeDefined();
    const undatedTask = screen.getByText("Close the follow-up").closest("div.flex.items-center");
    expect(undatedTask?.querySelector("span")).toBeNull();
  });

  test("shows an empty state when nothing has been completed recently", () => {
    render(<DashboardOverview data={dashboardSnapshot({ recentlyCompletedTasks: [] })} />);

    expect(screen.getByText("Nothing completed in the last 7 days yet.")).toBeDefined();
  });
});

describe("DashboardOverview needs attention panel", () => {
  beforeEach(() => {
    fetchMock = vi.fn();
    navigationMock.refresh.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  test("renders stale tasks with a last-touched date", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          staleTasks: [
            taskSummary({
              id: "task-stale",
              title: "Forgotten migration doc",
              updatedAt: "2026-06-01T00:00:00.000Z",
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText("Forgotten migration doc")).toBeDefined();
    expect(screen.getByText(/Last touched Jun 1/)).toBeDefined();
  });

  test("shows an upbeat empty state when nothing is stale", () => {
    render(<DashboardOverview data={dashboardSnapshot({ staleTasks: [] })} />);

    expect(
      screen.getByText("Nothing's been sitting untouched — you're on top of it."),
    ).toBeDefined();
  });

  test("marks a stale task done and removes it from the list", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));

    render(
      <DashboardOverview
        data={dashboardSnapshot({
          staleTasks: [taskSummary({ id: "task-stale", title: "Forgotten migration doc" })],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mark Forgotten migration doc done" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tasks/task-stale/done",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await waitFor(() => expect(screen.queryByText("Forgotten migration doc")).toBeNull());
  });

  test("shows an error and restores the task when marking it done fails", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));

    render(
      <DashboardOverview
        data={dashboardSnapshot({
          staleTasks: [taskSummary({ id: "task-stale", title: "Forgotten migration doc" })],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mark Forgotten migration doc done" }));

    expect(screen.queryByText("Forgotten migration doc")).toBeNull();

    await waitFor(() =>
      expect(screen.getByText("Unable to mark the task done.")).toBeDefined(),
    );
    expect(screen.getByText("Forgotten migration doc")).toBeDefined();
  });
});

describe("DashboardOverview active tokens panel", () => {
  test("does not render the section for a non-admin, even with tokens present", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          activeTokens: [
            {
              createdAt: "2026-06-01T00:00:00.000Z",
              expiresAt: null,
              id: "token-1",
              label: "My Agent",
              lastUsedAt: "2026-07-10T00:00:00.000Z",
              scopes: ["TASKS_READ"],
            },
          ],
        })}
      />,
    );

    expect(screen.queryByText("Active Tokens")).toBeNull();
    expect(screen.queryByText("My Agent")).toBeNull();
  });

  test("renders tokens with scopes and last-used freshness for an admin", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          activeTokens: [
            {
              createdAt: "2026-06-01T00:00:00.000Z",
              expiresAt: null,
              id: "token-1",
              label: "My Agent",
              lastUsedAt: "2026-07-10T00:00:00.000Z",
              scopes: ["TASKS_READ"],
            },
          ],
        })}
        isAdmin
      />,
    );

    expect(screen.getByText("Active Tokens")).toBeDefined();
    expect(screen.getByText("My Agent")).toBeDefined();
    expect(screen.getByText("Tasks read")).toBeDefined();
    expect(screen.getByText(/Used Jul 10/)).toBeDefined();
  });

  test("shows never-used tokens distinctly and an empty state when there are none", () => {
    render(
      <DashboardOverview
        data={dashboardSnapshot({
          activeTokens: [
            {
              createdAt: "2026-06-01T00:00:00.000Z",
              expiresAt: null,
              id: "token-1",
              label: "Fresh Token",
              lastUsedAt: null,
              scopes: ["BOARDS_READ"],
            },
          ],
        })}
        isAdmin
      />,
    );

    expect(screen.getByText("Never used")).toBeDefined();

    cleanup();

    render(<DashboardOverview data={dashboardSnapshot({ activeTokens: [] })} isAdmin />);

    expect(screen.getByText("No active API tokens yet.")).toBeDefined();
  });
});

describe("DashboardOverview new task menu", () => {
  beforeEach(() => {
    cleanup();
  });

  afterEach(() => {
    cleanup();
  });

  test("renders nothing with no boards", () => {
    render(<DashboardOverview data={dashboardSnapshot({ boardBreakdown: [] })} />);

    expect(screen.queryByRole("button", { name: "New Task" })).toBeNull();
  });

  test("renders the empty dashboard with and without a board available", () => {
    const emptyDashboard = {
      activeTaskCount: 0,
      doneCount: 0,
      inProgressCount: 0,
      inProgressTasks: [],
      totalTaskCount: 0,
    };

    render(<DashboardOverview data={dashboardSnapshot(emptyDashboard)} />);

    expect(screen.getByText("Your blueprint is blank")).toBeDefined();
    expect(screen.getByRole("button", { name: "New Task" })).toBeDefined();

    cleanup();

    render(
      <DashboardOverview
        data={dashboardSnapshot({ ...emptyDashboard, boardBreakdown: [] })}
      />,
    );

    expect(screen.getByText("Your blueprint is blank")).toBeDefined();
    expect(screen.queryByRole("button", { name: "New Task" })).toBeNull();
  });

  test("opens the board picker and closes it via the backdrop", () => {
    const { container } = render(<DashboardOverview data={dashboardSnapshot()} />);

    fireEvent.click(screen.getByRole("button", { name: "New Task" }));

    expect(screen.getByRole("menu")).toBeDefined();
    expect(screen.getAllByRole("menuitem")).toHaveLength(2);

    const backdrop = container.querySelector('button[aria-hidden="true"]');
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop as HTMLButtonElement);

    expect(screen.queryByRole("menu")).toBeNull();
  });

  test("closes the board picker after selecting a board", () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);

    fireEvent.click(screen.getByRole("button", { name: "New Task" }));

    const boardItem = screen.getByRole("menuitem", { name: "Launch Plan" });
    expect(boardItem.getAttribute("href")).toBe("/boards/launch-plan?new=1");
    boardItem.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(boardItem);

    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("DashboardOverview section reordering", () => {
  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  test("hydrates the complete section order stored in localStorage", async () => {
    const { DASHBOARD_SECTION_ORDER_DEFAULT } = await import(
      "@/lib/board-preferences"
    );
    const storedOrder = [...DASHBOARD_SECTION_ORDER_DEFAULT].reverse();
    localStorage.setItem("wb.dashboard.section-order", JSON.stringify(storedOrder));

    render(<DashboardOverview data={dashboardSnapshot()} isAdmin />);

    await waitFor(() =>
      expect(sectionOrder()).toEqual([
        "Active Tokens",
        "Needs Attention",
        "This Week",
        "Personal Tasks - In Progress",
        "Snapshot",
        "Board Health",
        "Recently Completed",
        "Work Tasks - In Progress",
        "Overdue & Due Soon",
        "Focus",
      ]),
    );
  });

  test("does not persist a dashboard section dropped onto itself", async () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);

    const section = sortableSection("Snapshot");
    await dragRowOntoItself(section.row, section.handle);

    expect(localStorage.getItem("wb.dashboard.section-columns")).toBeNull();
    expect(sectionOrder().slice(0, 3)).toEqual(["Focus", "Overdue & Due Soon", "Work Tasks - In Progress"]);
  });

  test("reorders within a column and persists the complete layout across remounts", async () => {
    const view = render(<DashboardOverview data={dashboardSnapshot()} />);
    const snapshot = sortableSection("Snapshot");
    const inProgress = sortableSection("Personal Tasks - In Progress");
    await dragFirstRowAfterSecond(snapshot.row, inProgress.row, snapshot.handle);
    const { DASHBOARD_SECTION_COLUMNS_DEFAULT, readDashboardSectionColumns } = await import("@/lib/board-preferences");
    const expected = { ...DASHBOARD_SECTION_COLUMNS_DEFAULT,
      right: ["in-progress-personal", "snapshot", "this-week", "needs-attention", "active-tokens"] };
    await waitFor(() => expect(readDashboardSectionColumns()).toEqual(expected));
    expect(localStorage.getItem("wb.dashboard.section-order")).toBeNull();
    view.unmount();
    render(<DashboardOverview data={dashboardSnapshot()} />);
    await waitFor(() => expect(within(document.querySelector('[data-dashboard-column="right"]') as HTMLElement)
      .getAllByRole("button", { name: /^Reorder .+ section$/ }).slice(0, 2).map((b) => b.getAttribute("aria-label")))
      .toEqual(["Reorder Personal Tasks - In Progress section", "Reorder Snapshot section"]));
  });

  function measureColumns() {
    for (const [i, column] of [...document.querySelectorAll<HTMLElement>("[data-dashboard-column]")].entries()) {
      column.getBoundingClientRect = vi.fn(() => rect({ left: i * 300, right: i * 300 + 200, width: 200, top: 0, bottom: 650, height: 650 }));
      for (const [j, row] of [...column.querySelectorAll<HTMLElement>("[data-dashboard-section]")].entries()) {
        row.getBoundingClientRect = vi.fn(() => rect({ left: i * 300, right: i * 300 + 200, width: 200, top: j * 110, bottom: j * 110 + 86, height: 86 }));
      }
    }
  }
  async function moveSection(label: string, x: number, y: number) {
    await act(async () => {});
    measureColumns();
    const { row, handle } = sortableSection(label);
    const box = row.getBoundingClientRect();
    fireEvent.mouseDown(handle, { button: 0, clientX: box.left + 20, clientY: box.top + 20 });
    fireEvent.mouseMove(document, { clientX: box.left + 28, clientY: box.top + 20 });
    fireEvent.mouseMove(document, { clientX: x, clientY: y });
    fireEvent.mouseMove(document, { clientX: x, clientY: y });
    fireEvent.mouseUp(document, { button: 0, clientX: x, clientY: y });
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  test("renders two independent vertical stacks with left then right mobile order", () => {
    render(<DashboardOverview data={dashboardSnapshot()} isAdmin />);
    const columns = [...document.querySelectorAll<HTMLElement>("[data-dashboard-column]")];
    expect(columns.map((column) => column.dataset.dashboardColumn)).toEqual(["left", "right"]);
    expect(columns[0].parentElement?.className).toContain("lg:grid-cols-2");
    for (const column of columns) expect(column.className).toContain("flex-col gap-6");
    expect(columns.map((column) => [...column.children].filter((child) => child.hasAttribute("data-dashboard-section")).map((child) => child.getAttribute("data-dashboard-section")))).toEqual([
      ["focus", "overdue-due-soon", "in-progress-work", "recently-completed", "board-health"],
      ["snapshot", "in-progress-personal", "this-week", "needs-attention", "active-tokens"],
    ]);
  });
  test("moves across columns onto a card and saves exactly once", async () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);
    const spy = vi.spyOn(Storage.prototype, "setItem");
    await moveSection("Focus", 320, 130);
    const { readDashboardSectionColumns } = await import("@/lib/board-preferences");
    const layout = readDashboardSectionColumns();
    expect(layout.left).not.toContain("focus");
    expect(layout.right.slice(0, 3)).toEqual(["snapshot", "focus", "in-progress-personal"]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-dashboard-column="right"] [data-dashboard-section="focus"]')).not.toBeNull();
    spy.mockRestore();
  });
  test("drops below the last card, while an outside drop and an end-position drop write nothing", async () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);
    await moveSection("Focus", 320, 620);
    const { readDashboardSectionColumns } = await import("@/lib/board-preferences");
    expect(readDashboardSectionColumns().right.at(-1)).toBe("focus");
    const saved = localStorage.getItem("wb.dashboard.section-columns");
    const spy = vi.spyOn(Storage.prototype, "setItem");
    await moveSection("Focus", 320, 620);
    await moveSection("Snapshot", 900, 900);
    expect(spy).not.toHaveBeenCalled();
    expect(localStorage.getItem("wb.dashboard.section-columns")).toBe(saved);
    spy.mockRestore();
  });
  test("a drop in the gap between two cards goes to the nearest card, not the bottom of the column", async () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);
    const { readDashboardSectionColumns } = await import("@/lib/board-preferences");
    // Left cards sit at y 0-86, 110-196, 220-306...; y=212 is in the gap, nearer the third card.
    await moveSection("Focus", 20, 212);
    expect(readDashboardSectionColumns().left).toEqual(["overdue-due-soon", "in-progress-work", "focus", "recently-completed", "board-health"]);
    // y=96 in the other column is in the gap between its first two cards, nearer the upper one.
    await moveSection("Focus", 320, 96);
    expect(readDashboardSectionColumns().right.slice(0, 2)).toEqual(["focus", "snapshot"]);
    expect(readDashboardSectionColumns().left).not.toContain("focus");
  });
  test("drops into an empty column, showing a six-rem dashed target during dragging and hiding it on cancel", async () => {
    const { DASHBOARD_SECTION_ORDER_DEFAULT, writeDashboardSectionColumns, readDashboardSectionColumns } = await import("@/lib/board-preferences");
    writeDashboardSectionColumns({ left: [...DASHBOARD_SECTION_ORDER_DEFAULT], right: [] });
    render(<DashboardOverview data={dashboardSnapshot()} />);
    await waitFor(() => expect(document.querySelector('[data-dashboard-column="right"]')?.querySelectorAll("[data-dashboard-section]").length).toBe(0));
    measureColumns();
    const handle = sortableSection("Focus").handle;
    fireEvent.mouseDown(handle, { button: 0, clientX: 20, clientY: 20 });
    fireEvent.mouseMove(document, { clientX: 28, clientY: 20 });
    const target = document.querySelector('[data-dashboard-column="right"]')!;
    expect(target.className).toContain("min-h-24");
    expect(target.className).toContain("border-dashed");
    fireEvent.keyDown(document, { code: "Escape" });
    expect(target.className).not.toContain("min-h-24");
    await moveSection("Focus", 320, 20);
    expect(readDashboardSectionColumns().right).toEqual(["focus"]);
  });
  test("non-admins retain active-tokens in storage through moves while never rendering it", async () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);
    expect(screen.queryByRole("button", { name: "Reorder Active Tokens section" })).toBeNull();
    await moveSection("Focus", 320, 130);
    const { readDashboardSectionColumns } = await import("@/lib/board-preferences");
    expect([...readDashboardSectionColumns().left, ...readDashboardSectionColumns().right].filter((id) => id === "active-tokens")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Reorder Active Tokens section" })).toBeNull();
  });
  test("keyboard arrows move within and across columns, including an empty column", async () => {
    render(<DashboardOverview data={dashboardSnapshot()} />);
    measureColumns();
    const handle = sortableSection("Focus").handle;
    handle.focus();
    fireEvent.keyDown(handle, { code: "Space" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    fireEvent.keyDown(document, { code: "ArrowDown" });
    fireEvent.keyDown(document, { code: "Space" });
    const { readDashboardSectionColumns, writeDashboardSectionColumns, DASHBOARD_SECTION_ORDER_DEFAULT } = await import("@/lib/board-preferences");
    await waitFor(() => expect(readDashboardSectionColumns().left.slice(0, 2)).toEqual(["overdue-due-soon", "focus"]));
    measureColumns();
    const nextHandle = sortableSection("Focus").handle;
    nextHandle.focus();
    fireEvent.keyDown(nextHandle, { code: "Space" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    fireEvent.keyDown(document, { code: "ArrowRight" });
    fireEvent.keyDown(document, { code: "Space" });
    await waitFor(() => expect(readDashboardSectionColumns().right).toContain("focus"));
    cleanup();
    writeDashboardSectionColumns({ left: [], right: [...DASHBOARD_SECTION_ORDER_DEFAULT] });
    render(<DashboardOverview data={dashboardSnapshot()} />);
    await waitFor(() => expect(document.querySelector('[data-dashboard-column="left"] [data-dashboard-section]')).toBeNull());
    measureColumns();
    const emptyHandle = sortableSection("Focus").handle;
    emptyHandle.focus();
    fireEvent.keyDown(emptyHandle, { code: "Space" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    fireEvent.keyDown(document, { code: "ArrowLeft" });
    fireEvent.keyDown(document, { code: "Space" });
    await waitFor(() => expect(readDashboardSectionColumns().left).toEqual(["focus"]));
  });



});


describe("DashboardOverview request failure messages", () => {
  beforeEach(() => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fetchMock = vi.fn();
    navigationMock.refresh.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

test.each(["offline", "signed-out"])("dashboard subtask %s shows a plain message and restores the optimistic toggle", async (kind) => {
  const { OFFLINE_MESSAGE, SIGNED_OUT_MESSAGE } = await import("@/lib/client-fetch");
  if (kind === "offline") fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  else fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
  renderExpandedSubtasks([{ id: "subtask-brief", isComplete: false, title: "Draft intro copy" }]);
  fireEvent.click(screen.getByRole("button", { name: "Mark subtask complete" }));
  expect(screen.getByRole("button", { name: "Mark subtask incomplete" }).getAttribute("aria-pressed")).toBe("true");
  expect(await screen.findByText(kind === "offline" ? OFFLINE_MESSAGE : SIGNED_OUT_MESSAGE)).toBeTruthy();
  expect(screen.queryByText("Failed to fetch")).toBeNull();
  const toggle = screen.getByRole("button", { name: "Mark subtask complete" });
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect((toggle as HTMLButtonElement).disabled).toBe(false);
  expect(navigationMock.refresh).not.toHaveBeenCalled();
});
});

describe("Personal and Work in-progress cards", () => {
  beforeEach(() => {
    window.localStorage.clear();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    navigationMock.refresh.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  function groupedTasks() {
    return [
      taskSummary({ id: "personal-first", title: "Personal first", boardGroup: "PERSONAL" }),
      taskSummary({ id: "work-first", title: "Work first", boardGroup: "WORK" }),
      taskSummary({ id: "personal-second", title: "Personal second" }),
      taskSummary({ id: "work-second", title: "Work second", boardGroup: "WORK" }),
    ];
  }

  test("renders both headings and assigns Personal, Work and untagged tasks only to their own cards", () => {
    render(<DashboardOverview data={dashboardSnapshot({ inProgressTasks: groupedTasks() })} />);
    const personal = within(sortableSection("Personal Tasks - In Progress").row);
    const work = within(sortableSection("Work Tasks - In Progress").row);
    expect(personal.getByRole("heading", { name: "Personal Tasks - In Progress" })).toBeDefined();
    expect(work.getByRole("heading", { name: "Work Tasks - In Progress" })).toBeDefined();
    for (const title of ["Personal first", "Personal second"]) {
      expect(personal.getByText(title)).toBeDefined();
      expect(work.queryByText(title)).toBeNull();
    }
    for (const title of ["Work first", "Work second"]) {
      expect(work.getByText(title)).toBeDefined();
      expect(personal.queryByText(title)).toBeNull();
    }
    expect(screen.queryByRole("heading", { name: "In Progress" })).toBeNull();
    const snapshot = within(sortableSection("Snapshot").row);
    expect(snapshot.getByText("In Progress").parentElement!.parentElement!.textContent).toContain("4");
    expect(screen.getByRole("button", { name: "Reorder Personal first" }).getAttribute("aria-describedby")).toBe("dashboard-in-progress-personal");
    expect(screen.getByRole("button", { name: "Reorder Work first" }).getAttribute("aria-describedby")).toBe("dashboard-in-progress-work");
  });

  test.each(["PERSONAL", "WORK"] as const)("shows the other group's empty state with a %s task", (boardGroup) => {
    render(<DashboardOverview data={dashboardSnapshot({ inProgressTasks: [taskSummary({ boardGroup })] })} />);
    const label = boardGroup === "WORK" ? "Work Tasks - In Progress" : "Personal Tasks - In Progress";
    const otherLabel = boardGroup === "WORK" ? "Personal Tasks - In Progress" : "Work Tasks - In Progress";
    expect(within(sortableSection(label).row).getByText("Draft launch checklist")).toBeDefined();
    expect(within(sortableSection(label).row).queryByText("Nothing in progress right now.")).toBeNull();
    expect(within(sortableSection(otherLabel).row).getByText("Nothing in progress right now.")).toBeDefined();
  });

  test.each(["Personal", "Work"])("reorders only %s ids while the other card keeps its own state", async (group) => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    render(<DashboardOverview data={dashboardSnapshot({ inProgressTasks: groupedTasks() })} />);
    const first = sortableTaskRow(`${group} first`);
    const second = sortableTaskRow(`${group} second`);
    await dragFirstRowAfterSecond(first.row, second.row, first.handle);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/dashboard/in-progress/reorder");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ taskIds: [`${group.toLowerCase()}-second`, `${group.toLowerCase()}-first`] });
    const other = group === "Personal" ? "Work" : "Personal";
    expect(within(sortableSection(`${other} Tasks - In Progress`).row).getAllByRole("button", { name: /^Reorder / }).map((button) => button.getAttribute("aria-label"))).toEqual([
      `Reorder ${other} Tasks - In Progress section`, `Reorder ${other} first`, `Reorder ${other} second`,
    ]);
    expect(within(sortableSection(`${group} Tasks - In Progress`).row).getAllByRole("button", { name: /^Reorder / }).map((button) => button.getAttribute("aria-label"))).toEqual([
      `Reorder ${group} Tasks - In Progress section`, `Reorder ${group} second`, `Reorder ${group} first`,
    ]);
  });

  test.each(["Personal", "Work"])("mark-done and Undo restore only the %s card", async (group) => {
    fetchMock.mockResolvedValue(apiResponse({ ok: true }));
    render(<ToastProvider><DashboardOverview data={dashboardSnapshot({ inProgressTasks: groupedTasks() })} /></ToastProvider>);
    fireEvent.click(screen.getByRole("button", { name: `Mark ${group} first done` }));
    await screen.findByRole("button", { name: "Undo" });
    expect(screen.queryByText(`${group} first`)).toBeNull();
    const other = group === "Personal" ? "Work" : "Personal";
    expect(within(sortableSection(`${other} Tasks - In Progress`).row).getByText(`${other} first`)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(within(sortableSection(`${group} Tasks - In Progress`).row).getByText(`${group} first`)).toBeDefined());
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/tasks/${group.toLowerCase()}-first/done`);
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/tasks/${group.toLowerCase()}-first`);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ status: "IN_PROGRESS" });
    expect(inProgressTaskOrder()).toEqual(["Work first", "Work second", "Personal first", "Personal second"]);
  });

  test.each(["Personal", "Work"])("reorder errors remain in the %s card", async (group) => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));
    render(<DashboardOverview data={dashboardSnapshot({ inProgressTasks: groupedTasks() })} />);
    const first = sortableTaskRow(`${group} first`);
    const second = sortableTaskRow(`${group} second`);
    await dragFirstRowAfterSecond(first.row, second.row, first.handle);
    const own = within(sortableSection(`${group} Tasks - In Progress`).row);
    expect(await own.findByText("Unable to save the new order.")).toBeDefined();
    const other = group === "Personal" ? "Work" : "Personal";
    expect(within(sortableSection(`${other} Tasks - In Progress`).row).queryByText("Unable to save the new order.")).toBeNull();
    expect(inProgressTaskOrder()).toEqual(["Work first", "Work second", "Personal first", "Personal second"]);
  });
});

test("rows with and without subtasks reserve the same leading width", () => {
  render(
    <DashboardOverview
      data={dashboardSnapshot({
        inProgressTasks: [
          taskSummary({
            id: "task-parent",
            subtasks: [{ id: "subtask-one", isComplete: false, title: "First step" }],
            title: "Parent task",
          }),
          taskSummary({ id: "task-plain", title: "Plain task" }),
        ],
      })}
    />,
  );

  const caret = screen.getByRole("button", { name: "Show subtasks for Parent task" });
  const spacer = screen.getByRole("button", { name: "Reorder Plain task" }).previousElementSibling as HTMLElement;

  expect(spacer.getAttribute("aria-hidden")).toBe("true");
  for (const size of ["h-6", "w-6", "shrink-0"]) {
    expect(caret.classList.contains(size)).toBe(true);
    expect(spacer.classList.contains(size)).toBe(true);
  }
});
