import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { TaskStatus } from "@/lib/domain";
import {
  createTaskForBoard, getDashboardSnapshot, markTaskDoneForUser, reorderTasksForUser,
  rolloverDueRecurringTasks, setTaskFocusForUser, updateTaskFieldsForUser,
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
    expect(await stored(task.id)).toMatchObject({ focusedAt: now, updatedAt });
    vi.setSystemTime(new Date(now.getTime() + 60_000));
    await setTaskFocusForUser(user.id, task.id, true);
    expect(await stored(task.id)).toMatchObject({ focusedAt: now, updatedAt });
    await setTaskFocusForUser(user.id, task.id, false);
    expect(await stored(task.id)).toMatchObject({ focusedAt: null, updatedAt });
  });
  test.each(["ICE_BOX", "ON_DECK", "DONE", "ARCHIVED"] as const)("refuses focusing %s but permits unfocusing", async status => {
    const { user, task } = await setup();
    await prisma.task.update({ where: { id: task.id }, data: { status, focusedAt, updatedAt } });
    await expect(setTaskFocusForUser(user.id, task.id, true)).rejects.toThrow("Only visible In Progress");
    expect(await stored(task.id)).toMatchObject({ status, focusedAt, updatedAt });
    await setTaskFocusForUser(user.id, task.id, false);
    expect(await stored(task.id)).toMatchObject({ focusedAt: null, updatedAt });
  });
  test("refuses hidden tasks, permits visibleAt equal to now or earlier, and can unfocus hidden tasks", async () => {
    const { user, task } = await setup();
    await prisma.task.update({ where: { id: task.id }, data: { visibleAt: new Date(now.getTime() + 1), focusedAt } });
    await expect(setTaskFocusForUser(user.id, task.id, true)).rejects.toThrow("Only visible In Progress");
    await setTaskFocusForUser(user.id, task.id, false);
    expect((await stored(task.id)).focusedAt).toBeNull();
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
    expect((await stored(task.id)).focusedAt).toBeNull();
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
      await prisma.task.update({ where: { id: task.id }, data: { focusedAt } });
      await move(user.id, task.id, status);
      expect((await stored(task.id)).focusedAt).toBeNull();
    });
    test("marking done keeps focus", async () => {
      const { user, task } = await setup();
      await prisma.task.update({ where: { id: task.id }, data: { focusedAt } });
      await move(user.id, task.id, "DONE");
      expect(await stored(task.id)).toMatchObject({ status: "DONE", focusedAt, completedAt: now });
    });
    test.each([0, 86_399_999, 86_400_000, 86_400_001, null])("reopening with completion age %s respects the 24-hour boundary", async age => {
      const { user, task } = await setup();
      const completedAt = age === null ? null : new Date(now.getTime() - age);
      await prisma.task.update({ where: { id: task.id }, data: { status: "DONE", completedAt, focusedAt } });
      await move(user.id, task.id, "IN_PROGRESS");
      expect(await stored(task.id)).toMatchObject({ status: "IN_PROGRESS", completedAt: null,
        focusedAt: age !== null && age < 86_400_000 ? focusedAt : null });
    });
    test("unchanged status does not touch focus", async () => {
      const { user, task } = await setup();
      await prisma.task.update({ where: { id: task.id }, data: { focusedAt } });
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
      expect((await stored(task.id)).focusedAt).toBeNull();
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
  await prisma.task.update({ where: { id: task.id }, data: { focusedAt, recurrence: "DAILY", dueDate: new Date("2026-12-27"), status: "DONE", completedAt: now } });
  expect((await rolloverDueRecurringTasks()).rolledOverTaskIds).toContain(task.id);
  expect(await stored(task.id)).toMatchObject({ status: "IN_PROGRESS", focusedAt: null });
});

test.each(["ICE_BOX", "ON_DECK", "IN_PROGRESS", "DONE", "ARCHIVED"] as const)("new %s tasks start unfocused without exposing focusedAt in SerializedTask", async status => {
  const { user, board } = await setup();
  const task = await createTaskForBoard(user.id, board.slug, { title: "New", status, description: null, dueDate: null, priority: "NONE", recurrence: "NONE", subtasks: [] });
  expect((await stored(task.id)).focusedAt).toBeNull();
  expect(task).not.toHaveProperty("focusedAt");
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
