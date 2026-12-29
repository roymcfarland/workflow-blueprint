import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  createTaskForBoard,
  rolloverDueRecurringTasks,
  startDueTasks,
  updateTaskFieldsForUser,
} from "@/lib/data";
import { prisma } from "@/lib/db";
import type { TaskStatus } from "@/lib/domain";
import { createTestBoard, createTestUser, resetDatabase } from "./helpers/database";

const now = new Date("2026-07-08T23:59:59.000Z");
const today = new Date("2026-07-08T00:00:00.000Z");
const yesterday = new Date("2026-07-07T00:00:00.000Z");
const tomorrow = new Date("2026-07-09T00:00:00.000Z");
const input = {
  title: "Due task", description: null, dueDate: "2026-07-08", priority: "HIGH" as const,
  recurrence: "NONE" as const, status: "ON_DECK" as const, subtasks: [],
};

async function setup() {
  const user = await createTestUser();
  const board = await createTestBoard(user.id);
  return { user, board };
}

async function rawTask(boardId: string, data: {
  dueDate?: Date | null;
  status?: TaskStatus;
  visibleAt?: Date | null;
  recurrence?: "NONE" | "DAILY" | "WEEKLY";
  sortOrder?: number;
  autoStartedDueDate?: Date | null;
  completedAt?: Date | null;
  archivedAt?: Date | null;
} = {}) {
  return prisma.task.create({
    data: { id: randomUUID(), boardId, title: "Existing task", status: "ON_DECK",
      sortOrder: 0, dueDate: today, ...data },
  });
}

beforeEach(async () => {
  await resetDatabase();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());

describe("startDueTasks", () => {
  test("moves visible due tasks once per date, appending distinct orders and preserving other fields", async () => {
    const { board, user } = await setup();
    const existing = await rawTask(board.id, { status: "IN_PROGRESS", sortOrder: 8 });
    const moved = [];
    for (const status of ["ICE_BOX", "ON_DECK"] as const) {
      for (const recurrence of ["NONE", "WEEKLY"] as const) {
        for (const dueDate of [today, yesterday]) {
          moved.push(await rawTask(board.id, { status, recurrence, dueDate,
            completedAt: yesterday, archivedAt: yesterday,
            visibleAt: recurrence === "WEEKLY" ? now : null }));
        }
      }
    }
    const untouched = await Promise.all([
      rawTask(board.id, { dueDate: tomorrow }),
      rawTask(board.id, { dueDate: null }),
      rawTask(board.id, { status: "DONE" }),
      rawTask(board.id, { status: "ARCHIVED" }),
      rawTask(board.id, { visibleAt: tomorrow }),
      rawTask(board.id, { status: "ICE_BOX", autoStartedDueDate: today }),
    ]);
    const result = await startDueTasks(now);
    expect(result.startedTaskIds.sort()).toEqual(moved.map(t => t.id).sort());
    const orders = [];
    for (const task of moved) {
      const stored = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
      expect(stored).toEqual({ ...task, status: "IN_PROGRESS", sortOrder: stored.sortOrder,
        autoStartedDueDate: task.dueDate, updatedAt: stored.updatedAt });
      orders.push(stored.sortOrder);
    }
    expect(orders.sort((a, b) => a - b)).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    for (const task of untouched) {
      expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toEqual(task);
    }
    expect((await prisma.task.findUniqueOrThrow({ where: { id: existing.id } })).autoStartedDueDate).toEqual(today);
    await expect(startDueTasks(now)).resolves.toEqual({ startedTaskIds: [] });
    await updateTaskFieldsForUser(user.id, moved[0].id, { status: "ON_DECK" });
    await expect(startDueTasks(now)).resolves.toEqual({ startedTaskIds: [] });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: moved[0].id } })).status).toBe("ON_DECK");
    // Direct persisted-date changes must also be picked up by the nightly step.
    await prisma.task.update({ where: { id: moved[0].id }, data: { dueDate: new Date("2026-07-06") } });
    await expect(startDueTasks(now)).resolves.toEqual({ startedTaskIds: [moved[0].id] });
  });

  test("marks in-progress tasks without changing updatedAt and respects later user moves", async () => {
    const { board, user } = await setup();
    const task = await rawTask(board.id, { status: "IN_PROGRESS", visibleAt: tomorrow });
    const oldUpdatedAt = new Date("2026-06-01T12:00:00Z");
    await prisma.task.update({ where: { id: task.id }, data: { updatedAt: oldUpdatedAt } });
    await expect(startDueTasks(now)).resolves.toEqual({ startedTaskIds: [] });
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toEqual({
      ...task, autoStartedDueDate: today, updatedAt: oldUpdatedAt,
    });
    await updateTaskFieldsForUser(user.id, task.id, { status: "ON_DECK" });
    await prisma.task.update({ where: { id: task.id }, data: { visibleAt: null } });
    await expect(startDueTasks(now)).resolves.toEqual({ startedTaskIds: [] });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("ON_DECK");
  });

  test("marks a rolled-over task handled after rollover without another move", async () => {
    const { board } = await setup();
    const task = await rawTask(board.id, { recurrence: "DAILY", status: "DONE", dueDate: yesterday });
    await expect(rolloverDueRecurringTasks(now)).resolves.toEqual({ rolledOverTaskIds: [task.id], skippedTaskIds: [] });
    const rolled = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    await expect(startDueTasks(now)).resolves.toEqual({ startedTaskIds: [] });
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toEqual({ ...rolled, autoStartedDueDate: today });
  });

  test("uses the current day when no reference date is supplied and scopes sorting to each board", async () => {
    const { board } = await setup();
    const other = await createTestUser({ email: "other@example.test" });
    const otherBoard = await createTestBoard(other.id);
    const tasks = await Promise.all([rawTask(board.id), rawTask(otherBoard.id)]);
    expect((await startDueTasks()).startedTaskIds.sort()).toEqual(tasks.map(t => t.id).sort());
    for (const task of tasks) {
      expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).sortOrder).toBe(0);
    }
  });
});

describe("due dates on create", () => {
  test.each(["ICE_BOX", "ON_DECK", "IN_PROGRESS"] as const)("handles due creation in %s and leaves a later user move alone", async (status) => {
    const { board, user } = await setup();
    await rawTask(board.id, { status: "IN_PROGRESS", sortOrder: 3 });
    const task = await createTaskForBoard(user.id, board.slug, { ...input, status });
    expect(task).toMatchObject({ status: "IN_PROGRESS", sortOrder: 4, dueDate: "2026-07-08T00:00:00.000Z", completedAt: null, archivedAt: null });
    expect(task).not.toHaveProperty("autoStartedDueDate");
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).autoStartedDueDate).toEqual(today);
    await updateTaskFieldsForUser(user.id, task.id, { status: "ON_DECK" });
    await expect(startDueTasks(now)).resolves.toEqual({ startedTaskIds: [] });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("ON_DECK");
  });

  test.each([
    ["ICE_BOX", null], ["ON_DECK", "2026-07-09"], ["IN_PROGRESS", "2026-07-09"],
    ["DONE", "2026-07-07"], ["ARCHIVED", "2026-07-08"],
  ] as const)("preserves %s created with date %s", async (status, dueDate) => {
    const { board, user } = await setup();
    const task = await createTaskForBoard(user.id, board.slug, { ...input, status, dueDate });
    expect(task.status).toBe(status);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).autoStartedDueDate).toBeNull();
  });
});

describe("due dates on update", () => {
  test.each(["ICE_BOX", "ON_DECK"] as const)("starts %s when its due date changes, only once", async status => {
    const { board, user } = await setup();
    await rawTask(board.id, { status: "IN_PROGRESS", sortOrder: 5 });
    const task = await rawTask(board.id, { status, dueDate: tomorrow });
    const updated = await updateTaskFieldsForUser(user.id, task.id, { dueDate: "2026-07-07" });
    expect(updated).toMatchObject({ status: "IN_PROGRESS", sortOrder: 6, completedAt: null, archivedAt: null });
    expect(updated).not.toHaveProperty("autoStartedDueDate");
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).autoStartedDueDate).toEqual(yesterday);
    await updateTaskFieldsForUser(user.id, task.id, { status: "ON_DECK" });
    await expect(startDueTasks(now)).resolves.toEqual({ startedTaskIds: [] });
    expect((await updateTaskFieldsForUser(user.id, task.id, { dueDate: "2026-07-08" })).status).toBe("IN_PROGRESS");
  });

  test("uses the requested status and clears completion dates when starting a changed due date", async () => {
    const { board, user } = await setup();
    const task = await createTaskForBoard(user.id, board.slug, { ...input, status: "ARCHIVED", dueDate: null });
    expect(task.archivedAt).not.toBeNull();
    const updated = await updateTaskFieldsForUser(user.id, task.id, { status: "ICE_BOX", dueDate: "2026-07-08" });
    expect(updated).toMatchObject({ status: "IN_PROGRESS", completedAt: null, archivedAt: null });
  });

  test("can handle a changed date while already in progress without changing sort order", async () => {
    const { board, user } = await setup();
    const task = await rawTask(board.id, { status: "IN_PROGRESS", dueDate: null, sortOrder: 7 });
    const updated = await updateTaskFieldsForUser(user.id, task.id, { status: "ON_DECK", dueDate: "2026-07-08" });
    expect(updated).toMatchObject({ status: "IN_PROGRESS", sortOrder: 7 });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).autoStartedDueDate).toEqual(today);
  });

  test.each([
    { status: "ON_DECK" as const },
    { dueDate: "2026-07-08" },
    { dueDate: "2026-07-08", status: "ON_DECK" as const },
    { dueDate: "2026-07-09" },
    { dueDate: null },
    { title: "Renamed task" },
    { dueDate: "2026-07-07", status: "DONE" as const },
    { dueDate: "2026-07-07", status: "ARCHIVED" as const },
    { dueDate: "2026-07-07", status: "IN_PROGRESS" as const },
  ])("preserves ordinary update semantics for %j", async fields => {
    const { board, user } = await setup();
    const task = await rawTask(board.id, { status: "ICE_BOX", sortOrder: 3 });
    const updated = await updateTaskFieldsForUser(user.id, task.id, fields);
    expect(updated.status).toBe(fields.status ?? "ICE_BOX");
    expect(updated.title).toBe(fields.title ?? task.title);
    expect(updated.dueDate).toBe(fields.dueDate === undefined ? today.toISOString() :
      fields.dueDate === null ? null : new Date(fields.dueDate).toISOString());
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).autoStartedDueDate).toBeNull();
  });

  test("does not treat null sent for an already absent date as a change", async () => {
    const { board, user } = await setup();
    const task = await rawTask(board.id, { dueDate: null });
    expect((await updateTaskFieldsForUser(user.id, task.id, { dueDate: null })).status).toBe("ON_DECK");
  });
});
