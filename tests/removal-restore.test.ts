import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ApiTokenScope } from "@/generated/prisma/client";
import { POST as postSubtask } from "@/app/api/tasks/[taskId]/subtasks/route";
import { POST as postChecklist } from "@/app/api/tasks/[taskId]/checklist/route";
import { POST as postExternalSubtask } from "@/app/api/external/v1/tasks/[id]/subtasks/route";
import { createApiToken, createSubtaskForUser, createChecklistItemForTask } from "@/lib/data";
import { prisma } from "@/lib/db";
import { checklistCreateSchema, subtaskCreateSchema } from "@/lib/validators";
import { createTestBoard, createTestUser, resetDatabase } from "./helpers/database";
import { jsonRequest } from "./helpers/requests";

const auth = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => auth.user }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

beforeEach(async () => {
  await resetDatabase();
  auth.user = null;
});

async function fixture() {
  const user = await createTestUser();
  const board = await createTestBoard(user.id);
  const task = await prisma.task.create({ data: {
    id: randomUUID(), boardId: board.id, title: "Parent", sortOrder: 0,
    status: "ON_DECK", priority: "NONE",
  } });
  auth.user = { ...user, themePreference: "day" };
  return { user, task };
}

for (const kind of ["subtasks", "checklist"] as const) {
  const isSubtask = kind === "subtasks";
  const schema = isSubtask ? subtaskCreateSchema : checklistCreateSchema;
  const body = (name: string) => isSubtask ? { title: name } : { text: name };
  const create = (userId: string, taskId: string, name: string, extra: { position?: number; isComplete?: boolean } = {}) =>
    isSubtask
      ? createSubtaskForUser(userId, taskId, { title: name, ...extra })
      : createChecklistItemForTask(userId, taskId, { text: name, ...extra });
  const names = (items: { title?: string; text?: string }[]) => items.map((item) => item.title ?? item.text);

  describe(`${kind} restoration`, () => {
    test("validates optional completion and nonnegative integer position without adding defaults", () => {
      expect(schema.parse(body(" Item "))).toEqual(body("Item"));
      expect(schema.parse({ ...body("Item"), isComplete: true, position: 0 })).toEqual({ ...body("Item"), isComplete: true, position: 0 });
      expect(schema.parse({ ...body("Item"), isComplete: false, position: 8 })).toEqual({ ...body("Item"), isComplete: false, position: 8 });
      for (const position of [-1, 0.5]) expect(schema.safeParse({ ...body("Item"), position }).success).toBe(false);
      expect(schema.safeParse({ ...body("Item"), isComplete: "true" }).success).toBe(false);
    });

    test.each([0, 1, 2, 99])("inserts at %i and renumbers every sibling on PostgreSQL", async (position) => {
      const { user, task } = await fixture();
      await create(user.id, task.id, "First");
      await create(user.id, task.id, "Last");
      // Deletions can leave gaps; restore must normalize the entire list.
      if (isSubtask) await prisma.subtask.updateMany({ where: { taskId: task.id }, data: { sortOrder: { increment: 5 } } });
      else await prisma.checklistItem.updateMany({ where: { taskId: task.id }, data: { sortOrder: { increment: 5 } } });
      const result = await create(user.id, task.id, "Restored", { position, isComplete: false });
      const items = result[kind]!;
      const expected = ["First", "Last"];
      expected.splice(Math.min(position, 2), 0, "Restored");
      expect(names(items)).toEqual(expected);
      expect(items.map((item) => item.sortOrder)).toEqual([0, 1, 2]);
      expect(items[Math.min(position, 2)].isComplete).toBe(false);
      const persisted = isSubtask
        ? await prisma.subtask.findMany({ where: { taskId: task.id }, orderBy: { sortOrder: "asc" } })
        : await prisma.checklistItem.findMany({ where: { taskId: task.id }, orderBy: { sortOrder: "asc" } });
      expect(names(persisted)).toEqual(expected);
      expect(persisted.map((item) => item.sortOrder)).toEqual([0, 1, 2]);
    });

    test("preserves completed state when restoring at an interior index", async () => {
      const { user, task } = await fixture();
      await create(user.id, task.id, "First", { isComplete: true });
      await create(user.id, task.id, "Last", { isComplete: true });
      const result = await create(user.id, task.id, "Restored", { position: 1, isComplete: true });
      expect(names(result[kind]!)).toEqual(["First", "Restored", "Last"]);
      expect(result[kind]!.map((item) => item.isComplete)).toEqual([true, true, true]);
    });

    test("plain create still appends at maximum sortOrder plus one and defaults incomplete", async () => {
      const { user, task } = await fixture();
      await create(user.id, task.id, "Complete", { isComplete: true });
      if (isSubtask) await prisma.subtask.updateMany({ where: { taskId: task.id }, data: { sortOrder: 8 } });
      else await prisma.checklistItem.updateMany({ where: { taskId: task.id }, data: { sortOrder: 8 } });
      const result = await create(user.id, task.id, "Plain");
      expect(names(result[kind]!)).toEqual(["Complete", "Plain"]);
      expect(result[kind]!.map((item) => [item.sortOrder, item.isComplete])).toEqual([[8, true], [9, false]]);
    });

    test("rejects wrong ownership and a full task even with restoration fields", async () => {
      const { user, task } = await fixture();
      const other = await createTestUser({ email: "other@example.test" });
      await expect(create(other.id, task.id, "Denied", { position: 0, isComplete: true })).rejects.toThrow("Task not found.");
      const items = Array.from({ length: 50 }, (_, sortOrder) => ({ id: randomUUID(), taskId: task.id, sortOrder, isComplete: false }));
      if (isSubtask) await prisma.subtask.createMany({ data: items.map((item) => ({ ...item, title: "Existing" })) });
      else await prisma.checklistItem.createMany({ data: items.map((item) => ({ ...item, text: "Existing" })) });
      await expect(create(user.id, task.id, "Denied", { position: 0 })).rejects.toThrow("up to 50");
      expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id }, include: { subtasks: true, checklist: true } }))[kind]).toHaveLength(50);
    });

    test("the internal create route restores state and position", async () => {
      const { user, task } = await fixture();
      await create(user.id, task.id, "Last", { isComplete: true });
      const path = `/api/tasks/${task.id}/${kind}`;
      const response = await (isSubtask ? postSubtask : postChecklist)(jsonRequest(path, { ...body("Restored"), isComplete: true, position: 0 }), { params: Promise.resolve({ taskId: task.id }) });
      expect(response.status).toBe(200);
      const result = await response.json();
      expect(names(result.task[kind])).toEqual(["Restored", "Last"]);
      expect(result.task[kind].map((item: { isComplete: boolean; sortOrder: number }) => [item.isComplete, item.sortOrder])).toEqual([[true, 0], [true, 1]]);
    });
  });
}

test.each([false, true])("subtask restoration clamps into its completion group (%s)", async (isComplete) => {
  const { user, task } = await fixture();
  for (const [title, complete] of [["Active A", false], ["Active B", false], ["Done A", true], ["Done B", true]] as const) {
    await createSubtaskForUser(user.id, task.id, { title, isComplete: complete });
  }
  const result = await createSubtaskForUser(user.id, task.id, { title: "Restored", isComplete, position: isComplete ? 0 : 99 });
  expect(result.subtasks.map((item) => item.title)).toEqual(["Active A", "Active B", "Restored", "Done A", "Done B"]);
  expect(result.subtasks.map((item) => item.isComplete)).toEqual([false, false, isComplete, true, true]);
  expect(result.subtasks.map((item) => item.sortOrder)).toEqual([0, 1, 2, 3, 4]);
});

test("visibleOnly still rejects a hidden task when restoring a subtask", async () => {
  const { user, task } = await fixture();
  await prisma.task.update({ where: { id: task.id }, data: { visibleAt: new Date(Date.now() + 86_400_000) } });
  await expect(createSubtaskForUser(user.id, task.id, { title: "Denied", position: 0, isComplete: true }, { visibleOnly: true })).rejects.toThrow("Task not found.");
  expect(await prisma.subtask.count({ where: { taskId: task.id } })).toBe(0);
});

test.each([{ isComplete: true }, { position: 0 }, { isComplete: true, position: 0 }])("external creates keep ignoring internal restore fields: %j", async (extra) => {
  const { user, task } = await fixture();
  await createSubtaskForUser(user.id, task.id, { title: "Existing" });
  const { token } = await createApiToken({ createdById: user.id, label: "Test writer", scopes: [ApiTokenScope.SUBTASKS_WRITE] });
  const response = await postExternalSubtask(new Request(`http://127.0.0.1:3000/api/external/v1/tasks/${task.id}/subtasks`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ title: "External", ...extra }),
  }), { params: Promise.resolve({ id: task.id }) });
  expect(response.status).toBe(201);
  const { data } = await response.json();
  expect(data.subtasks.map((item: { title: string; isComplete: boolean; sortOrder: number }) => [item.title, item.isComplete, item.sortOrder])).toEqual([["Existing", false, 0], ["External", false, 1]]);
});


test.each([false, true])("a positioned subtask restore regroups siblings left by plain appends (%s)", async (isComplete) => {
  const { user, task } = await fixture();
  await createSubtaskForUser(user.id, task.id, { title: "Done", isComplete: true });
  await createSubtaskForUser(user.id, task.id, { title: "Active A" });
  await createSubtaskForUser(user.id, task.id, { title: "Active B" });
  const result = await createSubtaskForUser(user.id, task.id, { title: "Restored", isComplete, position: isComplete ? 0 : 99 });
  expect(result.subtasks.map((item) => item.title)).toEqual(["Active A", "Active B", "Restored", "Done"]);
  expect(result.subtasks.map((item) => item.isComplete)).toEqual([false, false, isComplete, true]);
  expect(result.subtasks.map((item) => item.sortOrder)).toEqual([0, 1, 2, 3]);
});
