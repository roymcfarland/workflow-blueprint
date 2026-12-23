// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { BoardWorkspace } from "@/components/board-workspace";
import type { BoardSnapshot, SerializedSubtask, SerializedTask } from "@/lib/data";

// Deliberately NOT mocking @dnd-kit/core, @dnd-kit/sortable, or @dnd-kit/utilities —
// these tests exercise the subtask panel's real sensors, collision detection, and handlers.

let fetchMock: ReturnType<typeof vi.fn>;

function subtask(overrides: Partial<SerializedSubtask> = {}): SerializedSubtask {
  return {
    id: "subtask-1",
    isComplete: false,
    priority: "LOW",
    sortOrder: 0,
    title: "Draft outline",
    ...overrides,
  };
}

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
    subtasks: [subtask()],
    title: "Visible task",
    ...overrides,
  };
}

function boardSnapshot(nextTask: SerializedTask): BoardSnapshot {
  return {
    description: null,
    iconKey: "briefcase",
    id: "board-test",
    name: "Test Board",
    noteContent: "",
    slug: "test-board",
    tasks: [nextTask],
  };
}

function apiResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

function requestJsonBody(init: unknown) {
  if (!init || typeof init !== "object" || !("body" in init)) {
    return null;
  }

  const body = (init as RequestInit).body;
  return typeof body === "string" ? JSON.parse(body) : null;
}

function rect(overrides: Partial<DOMRect>): DOMRect {
  return {
    x: 0,
    y: 0,
    width: 200,
    height: 50,
    top: 0,
    left: 0,
    right: 200,
    bottom: 50,
    toJSON() {
      return this;
    },
    ...overrides,
  } as DOMRect;
}

function positionSubtaskRows(handles: HTMLElement[]) {
  handles.forEach((handle, index) => {
    const top = index * 60;
    const row = handle.closest(".group") as HTMLElement;
    row.getBoundingClientRect = vi.fn(() =>
      rect({ left: 0, right: 200, top, bottom: top + 50 }),
    );
    handle.getBoundingClientRect = vi.fn(() =>
      rect({ left: 10, right: 30, top: top + 10, bottom: top + 30 }),
    );
  });
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
    writable: true,
  });
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});


test("keyboard subtask reorder persists, while drag Escape leaves the panel open", async () => {
  fetchMock.mockResolvedValueOnce(apiResponse({ task: task({ subtasks: [subtask({ sortOrder: 1 }), subtask({ id: "subtask-2", title: "Check copy", sortOrder: 0 })] }) }));
  render(<BoardWorkspace board={boardSnapshot(task({ subtasks: [subtask(), subtask({ id: "subtask-2", title: "Check copy", sortOrder: 1 })] }))} />);
  fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
  const handles = screen.getAllByRole("button", { name: "Reorder subtask" });
  positionSubtaskRows(handles);
  handles[0].focus();
  fireEvent.keyDown(handles[0], { code: "Space", key: " " });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  fireEvent.keyDown(document, { code: "ArrowDown", key: "ArrowDown" });
  fireEvent.keyDown(document, { code: "Space", key: " " });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls[0][0]).toBe("/api/tasks/task-active/subtasks/reorder");
  expect(requestJsonBody(fetchMock.mock.calls[0][1])).toEqual({ subtaskIds: ["subtask-2", "subtask-1"] });
  await waitFor(() => expect(screen.getAllByLabelText("Subtask title").map((input) => (input as HTMLTextAreaElement).value)).toEqual(["Check copy", "Draft outline"]));

  const first = screen.getAllByRole("button", { name: "Reorder subtask" })[0];
  first.focus();
  fireEvent.keyDown(first, { code: "Space", key: " " });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  fireEvent.keyDown(document, { code: "Escape", key: "Escape" });
  expect(screen.getByRole("button", { name: "Close subtasks menu" })).toBeDefined();
  expect(fetchMock).toHaveBeenCalledOnce();
});

test("Escape cancels the subtask edit, then closes only the dialog, then the panel", () => {
  render(<BoardWorkspace board={boardSnapshot(task())} />);
  fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
  const input = screen.getByLabelText("Subtask title");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Discard me" } });
  fireEvent.keyDown(input, { key: "Escape" });
  expect((input as HTMLTextAreaElement).value).toBe("Draft outline");
  expect(screen.getByRole("button", { name: "Close subtasks menu" })).toBeDefined();
  const opener = screen.getByRole("button", { name: "Edit task details" });
  opener.focus();
  fireEvent.click(opener);
  fireEvent.keyDown(screen.getByLabelText("Task title"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
  expect(screen.getByRole("button", { name: "Close subtasks menu" })).toBeDefined();
  fireEvent.keyDown(opener, { key: "Escape" });
  expect(screen.getByRole("button", { name: "Open subtasks menu" })).toBeDefined();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("task dialog initially focuses the title, wraps Tab both ways, isolates background and restores focus and scroll", () => {
  const { container } = render(<BoardWorkspace board={boardSnapshot(task())} />);
  document.body.style.overflow = "auto";
  const opener = screen.getByRole("button", { name: "Edit task details" });
  opener.focus();
  fireEvent.click(opener);
  const title = screen.getByLabelText("Task title");
  expect(document.activeElement).toBe(title);
  expect(document.body.style.overflow).toBe("hidden");
  expect(container.inert).toBe(true);
  expect(screen.getByRole("dialog").className).toContain("100dvh");
  fireEvent.keyDown(title, { key: "Tab", shiftKey: true });
  const last = screen.getByRole("button", { name: "Delete task" });
  expect(document.activeElement).toBe(last);
  fireEvent.keyDown(last, { key: "Tab" });
  expect(document.activeElement).toBe(title);
  opener.focus();
  expect(document.activeElement).toBe(title);
  fireEvent.click(screen.getByRole("button", { name: "Close details" }));
  expect(document.activeElement).toBe(opener);
  expect(document.body.style.overflow).toBe("auto");
  expect(container.inert).toBeFalsy();
  document.body.style.overflow = "";
});

test.each(["Escape", "Enter", "blur"])("task rename returns focus after %s", async (route) => {
  fetchMock.mockResolvedValue(apiResponse({ task: task({ title: "Renamed task" }) }));
  render(<BoardWorkspace board={boardSnapshot(task())} />);
  fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
  const opener = screen.getByRole("button", { name: "Rename Visible task" });
  opener.focus();
  fireEvent.click(opener);
  const input = screen.getByLabelText("Task title for Visible task");
  fireEvent.change(input, { target: { value: "Renamed task" } });
  if (route === "blur") fireEvent.blur(input);
  else fireEvent.keyDown(input, { key: route });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: `Rename ${route === "Escape" ? "Visible task" : "Renamed task"}` })));
  expect(screen.getByRole("button", { name: "Close subtasks menu" })).toBeDefined();
});

test.each(["Escape", "Enter", "blur"])("quick-add restores its replacement after %s", async (route) => {
  fetchMock.mockResolvedValue(apiResponse({ task: task({ id: "task-new", title: "New task" }) }));
  render(<BoardWorkspace board={boardSnapshot(task())} />);
  const opener = screen.getByRole("button", { name: "Add task to Up Next" });
  opener.focus();
  fireEvent.click(opener);
  const input = screen.getByRole("textbox", { name: "Add task to Up Next" });
  if (route !== "blur") fireEvent.change(input, { target: { value: "New task" } });
  if (route === "blur") fireEvent.blur(input);
  else fireEvent.keyDown(input, { key: route });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add task to Up Next" })));
});

test("header quick-add restores the still-connected header trigger", async () => {
  render(<BoardWorkspace board={boardSnapshot(task())} />);
  const opener = screen.getByRole("button", { name: /^New task$/i });
  opener.focus();
  fireEvent.click(opener);
  fireEvent.keyDown(screen.getByRole("textbox", { name: /Add task to/ }), { key: "Escape" });
  expect(document.activeElement).toBe(opener);
});
