import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createTaskForBoard, getDashboardSnapshot, getShellSnapshot, updateTaskFieldsForUser } from "@/lib/data";
import { prisma } from "@/lib/db";
import { createTestBoard, createTestUser, resetDatabase } from "./helpers/database";

beforeEach(async () => {
  await resetDatabase();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-29T04:30:00Z"));
});
afterEach(() => vi.useRealTimers());

async function setup(timeZone: string | null) {
  const user = await createTestUser();
  await prisma.user.update({ where: { id: user.id }, data: { timeZone } });
  const board = await createTestBoard(user.id);
  return { user, board };
}
const input = { title: "Calendar task", description: null, priority: "NONE" as const,
  status: "ON_DECK" as const, recurrence: "NONE" as const, subtasks: [] };

describe("profile time zone server day", () => {
  test.each(["America/Denver", null])("dashboard buckets and week windows follow %s", async timeZone => {
    const { user, board } = await setup(timeZone);
    const dueDays = ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-31", "2027-01-01", "2027-01-04", "2027-01-05", "2027-01-06"];
    for (const dueDate of dueDays) {
      await prisma.task.create({ data: { id: randomUUID(), boardId: board.id, title: dueDate,
        status: "ON_DECK", sortOrder: 0, dueDate: new Date(dueDate) } });
    }
    const snapshot = await getDashboardSnapshot(user.id);
    const denver = timeZone !== null;
    expect(snapshot.today).toBe(denver ? "2026-12-28" : "2026-12-29");
    expect(snapshot.dueTodayTasks.map(t => t.title)).toEqual([denver ? "2026-12-28" : "2026-12-29"]);
    expect(snapshot.overdueTasks.map(t => t.title)).toEqual(denver ? ["2026-12-27"] : ["2026-12-27", "2026-12-28"]);
    expect(snapshot.dueSoonTasks.map(t => t.title)).toEqual(denver ? ["2026-12-29", "2026-12-31"] : ["2026-12-31", "2027-01-01"]);
    expect(snapshot.upcomingTasks.map(t => t.title)).toEqual(denver ? dueDays.slice(1, 6) : dueDays.slice(2, 7));
    expect(snapshot.weekDayCounts).toEqual(denver ? [1, 1, 0, 1, 1, 0, 0] : [1, 0, 1, 1, 0, 0, 1]);
    expect(snapshot.boardHealth[0].overdueCount).toBe(denver ? 1 : 2);
    expect(snapshot.dueTodayCount).toBe(1);
    expect(snapshot.dueSoonCount).toBe(2);
    expect(snapshot.overdueCount).toBe(denver ? 1 : 2);
    expect((await getShellSnapshot(user.id))?.user.timeZone).toBe(timeZone);
  });

  test.each(["America/Denver", null])("create auto-start uses %s", async timeZone => {
    const { user, board } = await setup(timeZone);
    for (const dueDate of ["2026-12-28", "2026-12-29"]) {
      const task = await createTaskForBoard(user.id, board.slug, { ...input, dueDate });
      expect(task.status).toBe(timeZone && dueDate === "2026-12-29" ? "ON_DECK" : "IN_PROGRESS");
      const stored = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
      expect(stored.autoStartedDueDate).toEqual(task.status === "ON_DECK" ? null : new Date(dueDate));
    }
  });

  test.each(["America/Denver", null])("changed-date auto-start uses %s", async timeZone => {
    const { user, board } = await setup(timeZone);
    for (const dueDate of ["2026-12-28", "2026-12-29"]) {
      const task = await createTaskForBoard(user.id, board.slug, { ...input, dueDate: null });
      const updated = await updateTaskFieldsForUser(user.id, task.id, { dueDate });
      expect(updated.status).toBe(timeZone && dueDate === "2026-12-29" ? "ON_DECK" : "IN_PROGRESS");
      const stored = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
      expect(stored.autoStartedDueDate).toEqual(updated.status === "ON_DECK" ? null : new Date(dueDate));
    }
  });
});
