import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { TaskStatus } from "@/lib/domain";
import {
  createTaskForBoard, getDashboardSnapshot, markTaskDoneForUser, reorderTasksForUser,
  reorderFocusForUser, rolloverDueRecurringTasks, setTaskFocusForUser, updateTaskFieldsForUser,
} from "@/lib/data";
import { prisma } from "@/lib/db";
import { createTestBoard, createTestUser, resetDatabase } from "./helpers/database";

const now = new Date("2026-12-29T04:30:00Z");
const focusedAt = new Date("2026-12-27T12:00:00Z");
const updatedAt = new Date("2026-11-01T00:00:00Z");
beforeEach(async () => {
  await resetDatabase();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());
async function setup() {
  const user = await createTestUser();
  const board = await createTestBoard(user.id);
  const task = await prisma.task.create({ data: {
    id: randomUUID(), boardId: board.id, title: "Focus task", status: "IN_PROGRESS", sortOrder: 0, updatedAt,
  } });
  return { user, board, task };
}
const stored = (id: string) => prisma.task.findUniqueOrThrow({ where: { id } });

describe("task focus toggle", () => {
  test("focus, re-focus and unfocus preserve updatedAt and the first focus time", async () => {
    const { user, task } = await setup();
    await setTaskFocusForUser(user.id, task.id, true);
    expect(await stored(task.id)).toMatchObject({ focusedAt: now, focusSortOrder: null, updatedAt });
    await reorderFocusForUser(user.id, [task.id]);
    vi.setSystemTime(new Date(now.getTime() + 60_000));
    await setTaskFocusForUser(user.id, task.id, true);
    expect(await stored(task.id)).toMatchObject({ focusedAt: now, focusSortOrder: 0, updatedAt });
    await setTaskFocusForUser(user.id, task.id, false);
    expect(await stored(task.id)).toMatchObject({ focusedAt: null, focusSortOrder: null, updatedAt });
  });
  test.each(["ICE_BOX", "ON_DECK", "DONE", "ARCHIVED"] as const)("refuses focusing %s but permits unfocusing", async status => {
    const { user, task } = await setup();
    await prisma.task.update({ where: { id: task.id }, data: { status, focusedAt, updatedAt } });
    await expect(setTaskFocusForUser(user.id, task.id, true)).rejects.toThrow("Only visible In Progress");
    expect(await stored(task.id)).toMatchObject({ status, focusedAt, updatedAt });
    await setTaskFocusForUser(user.id, task.id, false);
    expect(await stored(task.id)).toMatchObject({ focusedAt: null, focusSortOrder: null, updatedAt });
  });
  test("refuses hidden tasks, permits visibleAt equal to now or earlier, and can unfocus hidden tasks", async () => {
    const { user, task } = await setup();
    await prisma.task.update({ where: { id: task.id }, data: { visibleAt: new Date(now.getTime() + 1), focusedAt } });
    await expect(setTaskFocusForUser(user.id, task.id, true)).rejects.toThrow("Only visible In Progress");
    await setTaskFocusForUser(user.id, task.id, false);
    expect(await stored(task.id)).toMatchObject({ focusedAt: null, focusSortOrder: null });
    for (const visibleAt of [now, new Date(now.getTime() - 1)]) {
      await prisma.task.update({ where: { id: task.id }, data: { visibleAt } });
      await setTaskFocusForUser(user.id, task.id, true);
      expect((await stored(task.id)).focusedAt).toEqual(now);
    }
  });
  test("unknown and foreign tasks are not found, even when unfocusing", async () => {
    const { user, task } = await setup();
    const other = await createTestUser({ email: "other@example.test" });
    for (const focused of [true, false]) {
      await expect(setTaskFocusForUser(user.id, "missing", focused)).rejects.toThrow("Task not found.");
      await expect(setTaskFocusForUser(other.id, task.id, focused)).rejects.toThrow("Task not found.");
    }
    expect(await stored(task.id)).toMatchObject({ focusedAt: null, focusSortOrder: null });
  });
});

for (const path of ["fields", "reorder"] as const) {
  describe(`focus status rules through ${path}`, () => {
    async function move(userId: string, id: string, status: TaskStatus) {
      if (path === "fields") await updateTaskFieldsForUser(userId, id, { status });
      else await reorderTasksForUser(userId, { items: [{ taskId: id, status, sortOrder: 0 }] });
    }
    test.each(["ICE_BOX", "ON_DECK", "ARCHIVED"] as const)("moving to %s clears focus", async status => {
      const { user, task } = await setup();
      await prisma.task.update({ where: { id: task.id }, data: { focusedAt, focusSortOrder: 7 } });
      await move(user.id, task.id, status);
      expect(await stored(task.id)).toMatchObject({ focusedAt: null, focusSortOrder: null });
    });
    test("marking done keeps focus", async () => {
      const { user, task } = await setup();
      await prisma.task.update({ where: { id: task.id }, data: { focusedAt, focusSortOrder: 7 } });
      await move(user.id, task.id, "DONE");
      expect(await stored(task.id)).toMatchObject({ status: "DONE", focusedAt, focusSortOrder: 7, completedAt: now });
    });
    test.each([0, 86_399_999, 86_400_000, 86_400_001, null])("reopening with completion age %s respects the 24-hour boundary", async age => {
      const { user, task } = await setup();
      const completedAt = age === null ? null : new Date(now.getTime() - age);
      await prisma.task.update({ where: { id: task.id }, data: { status: "DONE", completedAt, focusedAt, focusSortOrder: 7 } });
      await move(user.id, task.id, "IN_PROGRESS");
      expect(await stored(task.id)).toMatchObject({ status: "IN_PROGRESS", completedAt: null,
        focusedAt: age !== null && age < 86_400_000 ? focusedAt : null,
        focusSortOrder: age !== null && age < 86_400_000 ? 7 : null });
    });
    test("unchanged status does not touch focus", async () => {
      const { user, task } = await setup();
      await prisma.task.update({ where: { id: task.id }, data: { focusedAt, focusSortOrder: 7 } });
      await move(user.id, task.id, "IN_PROGRESS");
      expect((await stored(task.id)).focusedAt).toEqual(focusedAt);
      // A same-status write must not 'repair' the focus marker, even in an old record.
      await prisma.task.update({ where: { id: task.id }, data: { focusedAt, status: "ON_DECK" } });
      await move(user.id, task.id, "ON_DECK");
      expect((await stored(task.id)).focusedAt).toEqual(focusedAt);
    });
    test("moving into In Progress from another open status does not set focus", async () => {
      const { user, task } = await setup();
      await prisma.task.update({ where: { id: task.id }, data: { status: "ON_DECK" } });
      await move(user.id, task.id, "IN_PROGRESS");
      expect(await stored(task.id)).toMatchObject({ focusedAt: null, focusSortOrder: null });
    });
  });
}

test("done action preserves focus including repeat done, and a title-only edit leaves it alone", async () => {
  const { user, task } = await setup();
  await setTaskFocusForUser(user.id, task.id, true);
  await updateTaskFieldsForUser(user.id, task.id, { title: "Renamed" });
  expect((await stored(task.id)).focusedAt).toEqual(now);
  await markTaskDoneForUser(user.id, task.id);
  await markTaskDoneForUser(user.id, task.id);
  expect(await stored(task.id)).toMatchObject({ focusedAt: now, status: "DONE", completedAt: now });
  await updateTaskFieldsForUser(user.id, task.id, { status: "IN_PROGRESS" });
  expect((await stored(task.id)).focusedAt).toEqual(now);
});

test("rollover starts a new occurrence unfocused", async () => {
  const { task } = await setup();
  await prisma.task.update({ where: { id: task.id }, data: { focusedAt, focusSortOrder: 7, recurrence: "DAILY", dueDate: new Date("2026-12-27"), status: "DONE", completedAt: now } });
  expect((await rolloverDueRecurringTasks()).rolledOverTaskIds).toContain(task.id);
  expect(await stored(task.id)).toMatchObject({ status: "IN_PROGRESS", focusedAt: null, focusSortOrder: null });
});

test.each(["ICE_BOX", "ON_DECK", "IN_PROGRESS", "DONE", "ARCHIVED"] as const)("new %s tasks start unfocused without exposing focusedAt in SerializedTask", async status => {
  const { user, board } = await setup();
  const task = await createTaskForBoard(user.id, board.slug, { title: "New", status, description: null, dueDate: null, priority: "NONE", recurrence: "NONE", subtasks: [] });
  expect(await stored(task.id)).toMatchObject({ focusedAt: null, focusSortOrder: null });
  expect(task).not.toHaveProperty("focusedAt");
  expect(task).not.toHaveProperty("focusSortOrder");
});

test("focus snapshot orders open and completed tasks, respects visibility and the Denver calendar day", async () => {
  const { user, board, task } = await setup();
  await prisma.user.update({ where: { id: user.id }, data: { timeZone: "America/Denver" } });
  // Distinct createdAt values: the In Progress order ties on createdAt, and rows created in the same millisecond have no stable order.
  let created = 0;
  const create = async (id: string, status: TaskStatus, focus: Date | null, completedAt: Date | null = null, visibleAt: Date | null = null) =>
    prisma.task.create({ data: { id, boardId: board.id, title: id, status, sortOrder: 0, focusedAt: focus, completedAt, visibleAt, createdAt: new Date(Date.UTC(2030, 0, 1) + 1000 * created++) } });
  await create("focus-new", "IN_PROGRESS", now);
  await create("focus-old", "IN_PROGRESS", focusedAt);
  await create("hidden", "IN_PROGRESS", focusedAt, null, new Date(now.getTime() + 86_400_000));
  await create("today-latest", "DONE", focusedAt, new Date("2026-12-29T04:00:00Z"));
  await create("today-earlier", "DONE", focusedAt, new Date("2026-12-28T07:00:00Z"));
  await create("yesterday-local", "DONE", focusedAt, new Date("2026-12-28T06:59:59Z"));
  await create("unfocused-done", "DONE", null, now);
  await create("done-without-date", "DONE", focusedAt);
  await create("on-deck", "ON_DECK", focusedAt);
  const snapshot = await getDashboardSnapshot(user.id);
  expect(snapshot.today).toBe("2026-12-28");
  expect(snapshot.focusTasks.map(t => t.id)).toEqual(["focus-old", "focus-new"]);
  expect(snapshot.focusDoneTodayTasks.map(t => t.id)).toEqual(["today-latest", "today-earlier"]);
  expect(snapshot.focusTasks.every(t => t.focused)).toBe(true);
  expect(snapshot.focusDoneTodayTasks.every(t => t.focused)).toBe(true);
  expect(snapshot.inProgressTasks.find(t => t.id === task.id)?.focused).toBe(false);
  expect(snapshot.inProgressTasks.filter(t => t.focused).map(t => t.id).sort()).toEqual(["focus-new", "focus-old"]);
  expect(snapshot.inProgressTasks.some(t => t.id === "hidden")).toBe(false);
  await setTaskFocusForUser(user.id, "focus-old", false);
  const after = await getDashboardSnapshot(user.id);
  expect(after.inProgressTasks.map(t => t.id)).toEqual(snapshot.inProgressTasks.map(t => t.id));
  vi.setSystemTime(new Date("2026-12-29T07:00:00Z"));
  const nextDay = await getDashboardSnapshot(user.id);
  expect(nextDay.focusDoneTodayTasks).toEqual([]);
  expect(nextDay.focusTasks.map(t => t.id)).toEqual(["focus-new"]);
});

async function orderedSetup() {
  const { user, board } = await setup();
  const tasks = [];
  for (let index = 0; index < 5; index++) {
    tasks.push(await prisma.task.create({ data: {
      id: randomUUID(), boardId: board.id, title: `Ordered ${index}`, status: "IN_PROGRESS", sortOrder: index + 10,
      dashboardSortOrder: 5 - index, focusSortOrder: [null, 2, 0, 2, null][index],
      focusedAt: new Date(focusedAt.getTime() + index * 1000),
      createdAt: new Date(Date.UTC(2030, 0, 1) + index * 1000), updatedAt,
    } }));
  }
  return { user, tasks };
}

test("Focus saved order sorts nulls last and ties by focusedAt without changing In Progress", async () => {
  const { user, tasks } = await orderedSetup();
  const before = await getDashboardSnapshot(user.id);
  expect(before.focusTasks.map(t => t.id)).toEqual([2, 1, 3, 0, 4].map(i => tasks[i].id));
  expect(before.focusTasks[0]).not.toHaveProperty("focusSortOrder");
  await reorderFocusForUser(user.id, [tasks[4].id, tasks[0].id, tasks[3].id, tasks[1].id, tasks[2].id]);
  const after = await getDashboardSnapshot(user.id);
  expect(after.focusTasks.map(t => t.id)).toEqual([4, 0, 3, 1, 2].map(i => tasks[i].id));
  expect(after.inProgressTasks).toEqual(before.inProgressTasks);
  expect(after.focusDoneTodayTasks).toEqual(before.focusDoneTodayTasks);
  for (const [index, id] of [4, 0, 3, 1, 2].map(i => tasks[i].id).entries()) {
    const original = tasks.find(t => t.id === id)!;
    expect(await stored(id)).toEqual({ ...original, focusSortOrder: index });
  }
  await setTaskFocusForUser(user.id, tasks[4].id, false);
  await setTaskFocusForUser(user.id, tasks[4].id, true);
  expect((await getDashboardSnapshot(user.id)).focusTasks.at(-1)?.id).toBe(tasks[4].id);
});

test.each(["foreign", "unfocused", "ON_DECK", "ICE_BOX", "DONE", "ARCHIVED", "unknown"] as const)("Focus reorder rejects %s atomically", async invalid => {
  const { user, tasks } = await orderedSetup();
  const bad = tasks[4];
  if (invalid === "foreign") {
    const other = await createTestUser({ email: "other@example.test" });
    const board = await createTestBoard(other.id);
    await prisma.task.update({ where: { id: bad.id }, data: { boardId: board.id } });
  } else if (invalid === "unfocused") {
    await prisma.task.update({ where: { id: bad.id }, data: { focusedAt: null, focusSortOrder: null } });
  } else if (invalid !== "unknown") {
    await prisma.task.update({ where: { id: bad.id }, data: { status: invalid } });
  }
  const before = await prisma.task.findMany({ orderBy: { id: "asc" } });
  await expect(reorderFocusForUser(user.id, [tasks[0].id, invalid === "unknown" ? "missing" : bad.id]))
    .rejects.toThrow("One or more focused tasks could not be found.");
  expect(await prisma.task.findMany({ orderBy: { id: "asc" } })).toEqual(before);
});

test("Done and Undo retain the saved Focus position", async () => {
  const { user, tasks } = await orderedSetup();
  const task = tasks[1];
  await markTaskDoneForUser(user.id, task.id);
  expect(await stored(task.id)).toMatchObject({ focusSortOrder: task.focusSortOrder, focusedAt: task.focusedAt });
  await updateTaskFieldsForUser(user.id, task.id, { status: "IN_PROGRESS" });
  expect((await getDashboardSnapshot(user.id)).focusTasks.map(t => t.id)).toEqual([2, 1, 3, 0, 4].map(i => tasks[i].id));
});
