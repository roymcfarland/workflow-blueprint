import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "vitest";

import { prisma } from "@/lib/db";
import { createTestBoard, createTestUser, resetDatabase } from "./helpers/database";

const sql = readFileSync(join(process.cwd(), "prisma/migrations/20261222214051_regroup_completed_subtasks/migration.sql"), "utf8");
const runMigration = () => prisma.$executeRawUnsafe(sql);

async function fixture(prefix: string, states: boolean[], orders = states.map((_, index) => index)) {
  const user = await createTestUser({ email: `${prefix}@example.test` });
  const board = await createTestBoard(user.id);
  const task = await prisma.task.create({ data: {
    id: prefix, boardId: board.id, title: prefix, status: "ARCHIVED", sortOrder: 0,
    visibleAt: new Date("2099-01-01"),
  } });
  await prisma.subtask.createMany({ data: states.map((isComplete, index) => ({
    id: `${prefix}-${index}`, taskId: task.id, title: `Step ${index}`, isComplete,
    sortOrder: orders[index], createdAt: new Date("2026-01-01"), updatedAt: new Date("2026-02-01"),
  })) });
  return task;
}

const rowsFor = (taskId: string) => prisma.subtask.findMany({ where: { taskId }, orderBy: { sortOrder: "asc" } });
function expectOrder(rows: Awaited<ReturnType<typeof rowsFor>>, ids: string[]) {
  expect(rows.map((row) => row.id)).toEqual(ids);
  expect(rows.map((row) => row.sortOrder)).toEqual(ids.map((_, index) => index));
}

describe("shipped regroup_completed_subtasks migration", () => {
  beforeEach(resetDatabase);

  test("M1 groups interleaved subtasks stably and touches only sortOrder", async () => {
    const task = await fixture("interleaved", [true, false, true, false]);
    const before = await rowsFor(task.id);
    const parentBefore = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(await runMigration()).toBe(4);
    const after = await rowsFor(task.id);
    expectOrder(after, ["interleaved-1", "interleaved-3", "interleaved-0", "interleaved-2"]);
    for (const row of after) {
      expect({ ...row, sortOrder: 0 }).toEqual({ ...before.find((old) => old.id === row.id), sortOrder: 0 });
    }
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toEqual(parentBefore);
  });

  test("M2 closes gaps and breaks duplicate orders by createdAt then id deterministically", async () => {
    const task = await fixture("ties", [false, false, false, true], [8, 8, 8, 25]);
    await prisma.subtask.update({ where: { id: "ties-2" }, data: { createdAt: new Date("2025-01-01") } });
    await runMigration();
    expectOrder(await rowsFor(task.id), ["ties-2", "ties-0", "ties-1", "ties-3"]);
  });

  test("M3 leaves an already grouped task and all updatedAt values unchanged", async () => {
    const task = await fixture("grouped", [false, false, true, true]);
    const before = await rowsFor(task.id);
    expect(await runMigration()).toBe(0);
    expect(await rowsFor(task.id)).toEqual(before);
  });

  test("M4 renumbers two users' hidden archived tasks independently", async () => {
    const first = await fixture("first", [true, false, true, false]);
    const second = await fixture("second", [true, false, false], [9, 20, 30]);
    await runMigration();
    expectOrder(await rowsFor(first.id), ["first-1", "first-3", "first-0", "first-2"]);
    expectOrder(await rowsFor(second.id), ["second-1", "second-2", "second-0"]);
  });

  test("M5 a second execution affects zero rows", async () => {
    await fixture("idempotent", [true, false, true, false]);
    expect(await runMigration()).toBe(4);
    expect(await runMigration()).toBe(0);
  });
});
