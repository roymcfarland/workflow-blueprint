import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { EMPTY_TASK_FILTER, filterTasks, hasTaskFilters, type TaskFilterCriteria } from "@/lib/task-filter";
import type { SerializedTask } from "@/lib/data";

function task(overrides: Partial<SerializedTask> = {}): SerializedTask {
  return { id: "a", title: "Launch review", description: null, priority: "HIGH", dueDate: null,
    status: "ON_DECK", sortOrder: 0, completedAt: null, archivedAt: null, recurrence: "NONE", subtasks: [], ...overrides };
}
function criteria(overrides: Partial<TaskFilterCriteria>): TaskFilterCriteria { return { ...EMPTY_TASK_FILTER, ...overrides }; }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 23, 13)); });
afterEach(() => vi.useRealTimers());

test.each(["", " \t\n "])("unset query %j preserves input order and task references", (query) => {
  const tasks = [task({ id: "z", sortOrder: 9 }), task({ id: "a", sortOrder: 1 })];
  expect(filterTasks(tasks, criteria({ query }))).toEqual(tasks);
  expect(filterTasks(tasks, criteria({ query }))[0]).toBe(tasks[0]);
  expect(hasTaskFilters(criteria({ query }))).toBe(false);
});
test.each([
  { query: "  LAUNCH  " }, { query: "REVIEW" }, { query: "needle" },
  { query: "child" }, { query: "support" }, { priority: "HIGH" }, { label: "Support" }, { due: "none" },
] satisfies Partial<TaskFilterCriteria>[])("criterion matches: %j", (value) => {
  const matching = task({ description: "A needle here", subtasks: [{ id: "s", title: "Child plan", priority: "NONE", isComplete: false, sortOrder: 0 }], labels: [{ id: "l", text: "Support", color: "red", sortOrder: 0 }] });
  const other = task({ id: "b", title: "Other", priority: "LOW", dueDate: "2026-12-23T00:00:00.000Z" });
  expect(filterTasks([matching, other], criteria(value))).toEqual([matching]);
  expect(hasTaskFilters(criteria(value))).toBe(true);
});
test("all criteria intersect and label matching is exact", () => {
  const matching = task({ labels: [{ id: "l", text: "Support", color: "red", sortOrder: 0 }], dueDate: "2026-12-23T00:00:00.000Z" });
  const all = criteria({ query: "launch", priority: "HIGH", due: "today", label: "Support" });
  expect(filterTasks([matching, task(), { ...matching, id: "b", priority: "LOW" }], all)).toEqual([matching]);
  expect(filterTasks([matching], { ...all, label: "support" })).toEqual([]);
  expect(filterTasks([matching], { ...all, label: "Supp" })).toEqual([]);
});
test("null descriptions and absent labels are searchable without throwing", () => {
  expect(filterTasks([task()], criteria({ query: "missing" }))).toEqual([]);
  expect(filterTasks([task()], criteria({ label: "missing" }))).toEqual([]);
});
test.each([
  ["overdue", ["yesterday", "old-done-unfinished"]],
  ["today", ["today", "completed"]],
  ["next7", ["today", "six", "completed"]],
  ["none", ["undated"]],
] as const)("due %s includes exact boundaries and the board's completion rules", (due, ids) => {
  const tasks = [
    task({ id: "yesterday", dueDate: "2026-12-22T00:00:00.000Z" }),
    task({ id: "today", dueDate: "2026-12-23T00:00:00.000Z" }),
    task({ id: "six", dueDate: "2026-12-29T00:00:00.000Z" }),
    task({ id: "seven", dueDate: "2026-12-30T00:00:00.000Z" }),
    task({ id: "undated" }),
    task({ id: "completed", status: "DONE", completedAt: "2026-12-23T13:00:00Z", dueDate: "2026-12-23T00:00:00.000Z" }),
    task({ id: "old-completed", status: "DONE", completedAt: "2026-12-22T13:00:00Z", dueDate: "2026-12-22T00:00:00.000Z" }),
    task({ id: "old-done-unfinished", status: "DONE", dueDate: "2026-12-22T00:00:00.000Z" }),
    task({ id: "backlog", status: "ICE_BOX", dueDate: "2026-12-22T00:00:00.000Z" }),
    task({ id: "archived", status: "ARCHIVED", dueDate: "2026-12-22T00:00:00.000Z" }),
  ];
  expect(filterTasks(tasks, criteria({ due })).map((item) => item.id)).toEqual(ids);
});
test("next7 crosses a month/year boundary using the same calendar day", () => {
  vi.setSystemTime(new Date(2026, 11, 30, 23, 59));
  expect(filterTasks([task({ id: "last", dueDate: "2027-01-05T00:00:00Z" }), task({ id: "outside", dueDate: "2027-01-06T00:00:00Z" })], criteria({ due: "next7" })).map((item) => item.id)).toEqual(["last"]);
});

test("filters a generated 1,000-task board without changing task identity or order", () => {
  vi.useRealTimers();
  const tasks = Array.from({ length: 1000 }, (_, index) => task({
    id: String(index), title: `Task ${index}`,
    subtasks: [{ id: `s${index}`, title: index % 10 === 0 ? "Needle child" : "Child plan", priority: "NONE", isComplete: false, sortOrder: 0 }],
    labels: [{ id: `l${index}`, text: "Support", color: "red", sortOrder: 0 }],
  }));
  const all = criteria({ query: "  NEEDLE  ", priority: "HIGH", due: "none", label: "Support" });
  const samples: number[] = [];
  for (let index = 0; index < 101; index++) {
    const start = performance.now();
    const result = filterTasks(tasks, all);
    samples.push(performance.now() - start);
    expect(result).toEqual(tasks.filter((_, index) => index % 10 === 0));
    expect(result[0]).toBe(tasks[0]);
  }
  const cold = samples.shift(); samples.sort((left, right) => left - right);
  process.stdout.write(JSON.stringify({ taskFilterBenchmark: { tasks: tasks.length, matches: 100, firstMs: cold, medianMs: samples[50], p95Ms: samples[95], scope: "pure filtering; excludes React render" } }) + "\n");
});
