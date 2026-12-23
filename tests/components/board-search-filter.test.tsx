// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BoardWorkspace } from "@/components/board-workspace";
import { ToastProvider } from "@/components/providers/toast-provider";
import type { BoardSnapshot, SerializedTask } from "@/lib/data";
const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

function task(overrides: Partial<SerializedTask> = {}): SerializedTask {
  return { id: "a", title: "Launch review", description: null, priority: "HIGH", dueDate: null,
    status: "ON_DECK", sortOrder: 0, completedAt: null, archivedAt: null, recurrence: "NONE", subtasks: [], ...overrides };
}
function board(tasks: SerializedTask[], slug = "test-board"): BoardSnapshot {
  return { id: slug, slug, name: "Test Board", description: null, iconKey: "briefcase", noteContent: "", tasks };
}
function response(body: unknown) { return new Response(JSON.stringify(body), { status: 200 }); }
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear(); replace.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  window.history.replaceState(null, "", "/boards/test-board");
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  fetchMock = vi.fn().mockResolvedValue(response({ ok: true })); vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function show(tasks = [task(), task({ id: "b", title: "Other task", status: "IN_PROGRESS", priority: "LOW" })], initialTaskId?: string) {
  return render(<ToastProvider><BoardWorkspace board={board(tasks)} initialTaskId={initialTaskId} /></ToastProvider>);
}
function search() { return screen.getByRole("searchbox", { name: "Search tasks" }); }
function query(value: string) { fireEvent.change(search(), { target: { value } }); }
function summary(value: string) { const text = screen.getByText(value); expect(text.parentElement!.getAttribute("aria-live")).toBe("polite"); }
function section(name: string) { return screen.getByRole("heading", { name }).closest(".blueprint-surface-flat") as HTMLElement; }

test.each(["Board", "List"])("%s typing updates tasks, lane counts, empty matches, summary and clear focus without requests", async (view) => {
  show(); await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: view }));
  query("  LAUNCH ");
  expect(screen.queryByRole("button", { name: "Rename Other task" })).toBeNull();
  expect(screen.getByRole("button", { name: "Rename Launch review" })).toBeDefined();
  expect(within(section("Up Next")).getByText("1")).toBeDefined();
  expect(within(section("In Progress")).getByText("0")).toBeDefined();
  expect(within(section("In Progress")).getByText("No matching tasks")).toBeDefined();
  expect(within(section("In Progress")).getByRole("button", { name: "Add task to In Progress" })).toBeDefined();
  summary("Showing 1 of 2 tasks");
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(document.activeElement).toBe(search());
  expect(screen.getByRole("button", { name: "Rename Other task" })).toBeDefined();
  expect(screen.queryByText(/Showing .* tasks/)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("priority, due and distinct labels combine; Archived changes both totals", async () => {
  const label = { id: "l", text: "Support", color: "red", sortOrder: 0 };
  show([task({ labels: [label] }), task({ id: "b", priority: "LOW", labels: [{ ...label, id: "l2" }] }), task({ id: "c", title: "Old launch", status: "ARCHIVED", labels: [{ ...label, id: "l3" }] })]);
  await act(async () => {}); search();
  expect(within(screen.getByRole("combobox", { name: "Label" })).getAllByRole("option").map((option) => option.textContent)).toEqual(["All labels", "Support"]);
  fireEvent.change(screen.getByRole("combobox", { name: "Priority" }), { target: { value: "HIGH" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Due" }), { target: { value: "none" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Label" }), { target: { value: "Support" } });
  summary("Showing 1 of 2 tasks");
  fireEvent.click(screen.getByRole("button", { name: "Show" }));
  summary("Showing 2 of 3 tasks");
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  for (const name of ["Priority", "Due", "Label"]) expect((screen.getByRole("combobox", { name }) as HTMLSelectElement).value).toBe("");
  expect((search() as HTMLInputElement).value).toBe("");
});

test("label select is absent without board labels; slash respects fields, editable ancestors, menus and dialogs", async () => {
  const { container } = show(); await act(async () => {});
  const input = search(); expect(screen.queryByRole("combobox", { name: "Label" })).toBeNull();
  const workspace = container.querySelector('[data-board-filter-bar]')!.parentElement!;
  fireEvent.keyDown(window, { key: "/" }); expect(document.activeElement).toBe(input);
  fireEvent.click(screen.getByRole("button", { name: "Show notes" }));
  for (const element of [input, screen.getByRole("combobox", { name: "Priority" }), screen.getByPlaceholderText("Drop links, decisions, and follow-ups here. Saved automatically.")]) {
    (element as HTMLElement).focus(); fireEvent.keyDown(element, { key: "/" }); expect(document.activeElement).toBe(element);
  }
  const editable = document.createElement("div"); editable.contentEditable = "true"; editable.setAttribute("contenteditable", "true"); editable.tabIndex = 0;
  workspace.append(editable); editable.focus(); fireEvent.keyDown(editable, { key: "/" }); expect(document.activeElement).toBe(editable); editable.remove();
  const trigger = screen.getByRole("button", { name: "Rename Launch review" }); trigger.focus();
  const menu = document.createElement("div"); menu.setAttribute("role", "menu"); workspace.append(menu);
  fireEvent.keyDown(trigger, { key: "/" }); expect(document.activeElement).toBe(trigger); menu.remove();
  fireEvent.keyDown(trigger, { key: "x" }); expect(document.activeElement).toBe(trigger);
  trigger.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
  fireEvent.keyDown(trigger, { key: "/" }); expect(document.activeElement).toBe(trigger);
  fireEvent.click(within(section("Up Next")).getByRole("button", { name: "Edit task details" }));
  const title = within(screen.getByRole("dialog")).getByRole("textbox", { name: "Task title" });
  title.focus(); fireEvent.keyDown(title, { key: "/" }); expect(document.activeElement).toBe(title);
  fireEvent.keyDown(window, { key: "/" }); expect(document.activeElement).toBe(title);
});

test.each(["Board", "List"])("%s search Escape clears query and consumes Escape before the open subtask layer", async (view) => {
  show(); await act(async () => {}); fireEvent.click(screen.getByRole("button", { name: view }));
  search(); fireEvent.click(within(section("Up Next")).getByRole("button", { name: "Open subtasks menu" }));
  query("Launch"); search().focus();
  expect(fireEvent.keyDown(search(), { key: "Escape" })).toBe(false);
  expect((search() as HTMLInputElement).value).toBe("");
  expect(screen.getByRole("button", { name: "Close subtasks menu" })).toBeDefined();
  fireEvent.keyDown(search(), { key: "Enter" });
  fireEvent.keyDown(search(), { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Close subtasks menu" })).toBeNull();
});

test("filter criteria reset on board changes, survive same-board updates and never enter storage or URL", async () => {
  const tasks = [task()]; const { rerender } = show(tasks); await act(async () => {});
  query("Launch");
  rerender(<ToastProvider><BoardWorkspace board={board([...tasks])} /></ToastProvider>);
  expect((search() as HTMLInputElement).value).toBe("Launch");
  rerender(<ToastProvider><BoardWorkspace board={board(tasks, "second")} /></ToastProvider>);
  expect((search() as HTMLInputElement).value).toBe("");
  rerender(<ToastProvider><BoardWorkspace board={board(tasks)} /></ToastProvider>);
  expect((search() as HTMLInputElement).value).toBe("");
  expect(window.location.search).toBe(""); expect(localStorage.length).toBe(0);
});

// Real dnd-kit sensors and callbacks, including the queued persistence boundary.
type DragEvent = { active: { id: string }; over: { id: string } | null };
type Handlers = { onDragStart: (event: DragEvent) => void; onDragOver: (event: DragEvent) => void; onDragEnd: (event: DragEvent) => Promise<void> };
function handlers(node: HTMLElement): Handlers {
  const key = Object.keys(node).find((key) => key.startsWith("__reactFiber$"))!;
  let fiber = (node as unknown as Record<string, { memoizedProps: Handlers; return: unknown }>)[key];
  while (fiber) {
    if (typeof fiber.memoizedProps?.onDragStart === "function" && typeof fiber.memoizedProps?.onDragOver === "function") return fiber.memoizedProps;
    fiber = fiber.return as typeof fiber;
  }
  throw new Error("Missing DndContext");
}
const move = { active: { id: "a" }, over: { id: "column:IN_PROGRESS" } };
function rect(left: number, top: number, width = 200, height = 80): DOMRect { return { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }; }
async function mouseDrag(handle: HTMLElement) {
  fireEvent.mouseDown(handle, { clientX: 20, clientY: 20, button: 0 });
  for (const clientX of [100, 200, 300, 350, 350]) fireEvent.mouseMove(document, { clientX, clientY: 100 });
  fireEvent.mouseUp(document, { clientX: 350, clientY: 100, button: 0 });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
}
test.each(["Board", "List"])("%s blocks real drag and keyboard attempts with filters; clear restores real drag persistence", async (view) => {
  show(); await act(async () => {}); fireEvent.click(screen.getByRole("button", { name: view }));
  query("task"); query(" "); // whitespace must re-enable reorder
  let handle = screen.getByRole("button", { name: "Drag Launch review" }); expect(handle.getAttribute("aria-disabled")).not.toBe("true");
  query("launch"); handle = screen.getByRole("button", { name: "Drag Launch review" });
  expect(handle.getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(handle.getAttribute("aria-describedby")!)!.textContent).toBe("Clear filters to reorder");
  await mouseDrag(handle); handle.focus();
  fireEvent.keyDown(handle, { key: " ", code: "Space" }); fireEvent.keyDown(document, { key: "ArrowDown", code: "ArrowDown" }); fireEvent.keyDown(document, { key: " ", code: "Space" });
  const callbacks = handlers(handle);
  await act(async () => { callbacks.onDragStart(move); callbacks.onDragOver(move); await callbacks.onDragEnd(move); });
  expect(within(section("Up Next")).getByRole("button", { name: "Rename Launch review" })).toBeDefined();
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  handle = screen.getByRole("button", { name: "Drag Launch review" }); expect(handle.getAttribute("aria-disabled")).not.toBe("true");
  const source = section("Up Next"); const destination = section("In Progress");
  const dropSource = view === "Board" ? source.querySelector(".blueprint-scrollbar")! : source.lastElementChild!;
  const dropDestination = view === "Board" ? destination.querySelector(".blueprint-scrollbar")! : destination.lastElementChild!;
  dropSource.getBoundingClientRect = () => rect(0, 0, 200, 400); dropDestination.getBoundingClientRect = () => rect(300, 0, 200, 400);
  handle.closest(".relative.isolate")!.getBoundingClientRect = () => rect(0, 0);
  screen.getByRole("button", { name: "Drag Other task" }).closest(".relative.isolate")!.getBoundingClientRect = () => rect(300, 0);
  handle.getBoundingClientRect = () => rect(10, 10, 20, 20);
  await mouseDrag(handle);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/tasks/reorder", expect.objectContaining({ method: "POST" })));
});

test("enabling a filter mid-drag cancels the optimistic movement", async () => {
  show(); await act(async () => {}); search();
  const callbacks = handlers(screen.getByRole("button", { name: "Drag Launch review" }));
  await act(async () => { callbacks.onDragStart(move); });
  await act(async () => { callbacks.onDragOver(move); });
  query("launch");
  await act(async () => { await callbacks.onDragEnd(move); });
  expect(within(section("Up Next")).getByRole("button", { name: "Rename Launch review" })).toBeDefined();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a queued reorder never sends a request after filters become active", async () => {
  show(); await act(async () => {}); search();
  let resolve!: (value: Response) => void; fetchMock.mockReturnValueOnce(new Promise<Response>((r) => { resolve = r; }));
  let first!: Promise<void>; let second!: Promise<void>;
  const callbacks = handlers(screen.getByRole("button", { name: "Drag Launch review" }));
  await act(async () => { callbacks.onDragStart(move); first = callbacks.onDragEnd(move); await Promise.resolve(); });
  const next = { active: { id: "b" }, over: { id: "column:DONE" } };
  await act(async () => { callbacks.onDragStart(next); second = callbacks.onDragEnd(next); await Promise.resolve(); });
  query("launch");
  await act(async () => { resolve(response({ ok: true })); await first; await second; });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a filtered task stays editable after it stops matching, then delete returns focus to its lane", async () => {
  show(); await act(async () => {}); query("Launch");
  fireEvent.click(within(section("Up Next")).getByRole("button", { name: "Edit task details" }));
  const dialog = screen.getByRole("dialog");
  fetchMock.mockResolvedValueOnce(response({ task: task({ title: "Renamed" }) }));
  const title = within(dialog).getByRole("textbox", { name: "Task title" });
  await waitFor(() => expect((title as HTMLInputElement).value).toBe("Launch review"));
  fireEvent.change(title, { target: { value: "Renamed" } }); fireEvent.blur(title);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Rename Launch review" })).toBeNull());
  expect(screen.getByRole("dialog")).toBe(dialog); summary("Showing 0 of 2 tasks");
  fetchMock.mockResolvedValueOnce(response({ ok: true }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete task" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add task to Up Next" }));
});

test("a task deep link opens from the full list despite a non-matching filter", async () => {
  const tasks = [task(), task({ id: "b", title: "Other task" })];
  const { rerender } = show(tasks); await act(async () => {}); query("Launch");
  window.history.replaceState(null, "", "/boards/test-board?task=b");
  rerender(<ToastProvider><BoardWorkspace board={board(tasks)} initialTaskId="b" /></ToastProvider>);
  await waitFor(() => expect(screen.getByRole("dialog")).toBeDefined());
  await waitFor(() => expect((within(screen.getByRole("dialog")).getByRole("textbox", { name: "Task title" }) as HTMLInputElement).value).toBe("Other task"));
  expect(screen.queryByRole("button", { name: "Rename Other task" })).toBeNull();
});

test("overdue filtering removes a completed task and Undo restores it from the full list", async () => {
  const overdue = task({ dueDate: "2020-01-01T00:00:00Z" }); show([overdue]); await act(async () => {}); search();
  fireEvent.change(screen.getByRole("combobox", { name: "Due" }), { target: { value: "overdue" } });
  fetchMock.mockResolvedValueOnce(response({ task: { ...overdue, status: "DONE", completedAt: new Date().toISOString() } }));
  fireEvent.click(screen.getByRole("button", { name: "Mark Launch review done" }));
  await screen.findByRole("button", { name: "Undo" }); summary("Showing 0 of 1 tasks");
  fetchMock.mockResolvedValueOnce(response({ task: overdue })); fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByRole("button", { name: "Mark Launch review done" }); summary("Showing 1 of 1 tasks");
  expect(fetchMock).toHaveBeenLastCalledWith("/api/tasks/a", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ status: "ON_DECK" }) }));
});

test.each([true, false])("new task hidden=%s has the appropriate toast and clear action", async (hidden) => {
  show(); await act(async () => {}); query("Launch");
  const title = hidden ? "Fresh task" : "Launch next";
  fetchMock.mockResolvedValueOnce(response({ task: task({ id: "new", title }) }));
  fireEvent.click(screen.getByRole("button", { name: "Add task to Up Next" }));
  const input = screen.getByRole("textbox", { name: "Add task to Up Next" });
  fireEvent.change(input, { target: { value: title } }); fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Add task to Up Next" })).toBeNull());
  if (hidden) {
    const toast = screen.getByText("Task added. Hidden by current filters.").parentElement!;
    expect(screen.queryByRole("button", { name: `Rename ${title}` })).toBeNull();
    fireEvent.click(within(toast).getByRole("button", { name: "Clear filters" }));
    expect(document.activeElement).toBe(search());
  } else expect(screen.queryByText("Task added. Hidden by current filters.")).toBeNull();
  expect(screen.getByRole("button", { name: `Rename ${title}` })).toBeDefined();
});

test.each(["Board", "List"])("%s keeps subtask keyboard reordering available under a task filter", async (view) => {
  const subtasks = [
    { id: "s1", title: "First child", priority: "NONE" as const, isComplete: false, sortOrder: 0 },
    { id: "s2", title: "Second child", priority: "NONE" as const, isComplete: false, sortOrder: 1 },
  ];
  show([task({ subtasks })]); await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: view })); query("Launch");
  fireEvent.click(screen.getByRole("button", { name: "Open subtasks menu" }));
  const grips = screen.getAllByRole("button", { name: "Reorder subtask" });
  grips.forEach((grip, i) => {
    grip.closest(".group")!.getBoundingClientRect = () => rect(0, i * 60, 200, 50);
    grip.getBoundingClientRect = () => rect(10, i * 60 + 10, 20, 20);
  });
  fetchMock.mockResolvedValueOnce(response({ task: task({ subtasks: [{ ...subtasks[1], sortOrder: 0 }, { ...subtasks[0], sortOrder: 1 }] }) }));
  grips[0].focus(); fireEvent.keyDown(grips[0], { code: "Space", key: " " });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  fireEvent.keyDown(document, { code: "ArrowDown", key: "ArrowDown" }); fireEvent.keyDown(document, { code: "Space", key: " " });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/tasks/a/subtasks/reorder", expect.objectContaining({ body: JSON.stringify({ subtaskIds: ["s2", "s1"] }) })));
  expect(fetchMock.mock.calls.some(([url]) => url === "/api/tasks/reorder")).toBe(false);
});
