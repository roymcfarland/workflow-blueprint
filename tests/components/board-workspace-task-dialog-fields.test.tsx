// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { BoardWorkspace } from "@/components/board-workspace";
import { ToastProvider } from "@/components/providers/toast-provider";
import type { BoardSnapshot, SerializedTask } from "@/lib/data";

function task(overrides: Partial<SerializedTask> = {}): SerializedTask {
  return {
    archivedAt: null,
    completedAt: null,
    description: "First description",
    dueDate: "2026-08-20T00:00:00.000Z",
    id: "task-first",
    priority: "HIGH",
    recurrence: "WEEKLY",
    sortOrder: 0,
    status: "ON_DECK",
    subtasks: [],
    title: "First task",
    ...overrides,
  };
}

function show(tasks = [task()]) {
  const board: BoardSnapshot = {
    description: null,
    iconKey: "briefcase",
    id: "board-test",
    name: "Test Board",
    noteContent: "",
    slug: "test-board",
    tasks,
  };
  return render(<ToastProvider><BoardWorkspace board={board} /></ToastProvider>);
}

function open(index = 0) {
  fireEvent.click(screen.getAllByRole("button", { name: "Edit task details" })[index]);
}

function fields() {
  return Object.fromEntries([
    "Task title", "Task status", "Task priority", "Due date", "Task recurrence", "Description",
  ].map((name) => [name, (screen.getByLabelText(name) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value]));
}

function expectedFields(value: SerializedTask) {
  return {
    "Task title": value.title,
    "Task status": value.status,
    "Task priority": value.priority,
    "Due date": value.dueDate?.slice(0, 10) ?? "",
    "Task recurrence": value.recurrence,
    Description: value.description ?? "",
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("a blur after the queued seed runs but before its state commits cannot leave a title error", () => {
  const pending: VoidFunction[] = [];
  vi.spyOn(globalThis, "queueMicrotask").mockImplementation((callback) => pending.push(callback));
  show();
  open();
  const title = screen.getByLabelText("Task title") as HTMLInputElement;
  expect(document.activeElement).toBe(title);

  act(() => {
    // Run the seed's setters without allowing React to commit them yet. A blur
    // at this point used the previous render's empty title, after setError(null).
    while (pending.length) pending.splice(0).forEach((callback) => callback());
    title.blur();
  });

  expect(title.value).toBe("First task");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  task(),
  task({ description: null, dueDate: null, priority: "NONE", recurrence: "NONE", status: "IN_PROGRESS" }),
])("the first dialog render and initial focus see every seeded field ($status)", (initial) => {
  show([initial]);
  const seen: ReturnType<typeof fields>[] = [];
  const capture = (event: FocusEvent) => {
    if ((event.target as Element).matches('[aria-label="Task title"]')) seen.push(fields());
  };
  document.addEventListener("focusin", capture);
  try {
    open();
  } finally {
    document.removeEventListener("focusin", capture);
  }
  expect(seen).toEqual([expectedFields(initial)]);
  expect(fields()).toEqual(expectedFields(initial));
});

test("blurring immediately after opening does not validate an empty intermediate title", () => {
  show();
  open();
  act(() => (screen.getByLabelText("Task title") as HTMLInputElement).blur());
  expect(fields()["Task title"]).toBe("First task");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test("switching the open task synchronously seeds every field and clears the previous error", () => {
  const second = task({
    id: "task-second",
    title: "Second task",
    status: "IN_PROGRESS",
    priority: "LOW",
    dueDate: "2026-09-21T00:00:00.000Z",
    recurrence: "DAILY",
    description: "Second description",
    sortOrder: 1,
  });
  show([task(), second]);
  const opener = screen.getAllByRole("button", { name: "Edit task details" })[0];
  act(() => opener.focus());
  open();
  fireEvent.change(screen.getByLabelText("Task title"), { target: { value: " " } });
  fireEvent.blur(screen.getByLabelText("Task title"));
  expect(screen.getByRole("alert").textContent).toBe("Task title is required.");
  // Dispatch the workspace's existing open action while the first editor is
  // mounted, exercising a direct task-id change rather than close/reopen.
  open(1);
  expect(fields()).toEqual(expectedFields(second));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText("Task title"));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close details" }));
  expect(document.activeElement).toBe(opener);
});

test("a same-task server refresh preserves the focused description and the editor's other fields", async () => {
  const refreshed = task({
    title: "Server title",
    status: "DONE",
    priority: "LOW",
    recurrence: "DAILY",
    dueDate: "2026-09-21T00:00:00.000Z",
    description: "Server description",
  });
  let resolve!: (response: Response) => void;
  vi.mocked(fetch).mockReturnValue(new Promise<Response>((done) => { resolve = done; }));
  show();
  // Start a board request before opening the dialog; its response can arrive
  // while the description is being edited, without a modal field save.
  fireEvent.click(screen.getByRole("button", { name: "Mark First task done" }));
  open();
  const description = screen.getByLabelText("Description") as HTMLTextAreaElement;
  act(() => description.focus());
  fireEvent.change(description, { target: { value: "Unsaved description" } });

  await act(async () => {
    resolve(new Response(JSON.stringify({ task: refreshed }), {
      headers: { "Content-Type": "application/json" },
    }));
  });

  expect(screen.getByRole("dialog", { name: "Details for Server title" })).toBeDefined();
  expect(document.activeElement).toBe(description);
  expect(fields()).toEqual({
    ...expectedFields(task()),
    "Task status": "DONE",
    Description: "Unsaved description",
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith("/api/tasks/task-first/done", { method: "POST" });
});

test("an intentionally empty title still restores the task title and shows the validation message", () => {
  show();
  open();
  fireEvent.change(screen.getByLabelText("Task title"), { target: { value: "  " } });
  act(() => (screen.getByLabelText("Task title") as HTMLInputElement).blur());
  expect(fields()["Task title"]).toBe("First task");
  expect(screen.getByRole("alert").textContent).toBe("Task title is required.");
  expect(fetch).not.toHaveBeenCalled();
});
