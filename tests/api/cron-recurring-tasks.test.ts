import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data")>();

  return {
    ...actual,
    purgeExpiredDemoUsers: vi.fn(actual.purgeExpiredDemoUsers),
    startDueTasks: vi.fn(actual.startDueTasks),
  };
});

import { GET } from "@/app/api/cron/recurring-tasks/route";
import { createTaskForBoard, purgeExpiredDemoUsers as purgeExpiredDemoUsersData, startDueTasks } from "@/lib/data";
import { prisma } from "@/lib/db";
import { starterBoard } from "@/lib/domain";
import { createTestBoard, createTestUser, resetDatabase } from "../helpers/database";

function cronRequest(authorization?: string) {
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? "http://127.0.0.1:3000";

  return new Request(new URL("/api/cron/recurring-tasks", origin), {
    headers: authorization ? { authorization } : {},
    method: "GET",
  });
}

describe("GET /api/cron/recurring-tasks", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  test("rejects a request with no Authorization header", async () => {
    const response = await GET(cronRequest());

    expect(response.status).toBe(401);
  });

  test("rejects a request with the wrong secret", async () => {
    const response = await GET(cronRequest("Bearer wrong-secret"));

    expect(response.status).toBe(401);
  });

  test("rolls over due recurring tasks when the secret matches", async () => {
    const user = await createTestUser();
    await createTestBoard(user.id);
    const expiredDemoUser = await createTestUser({ email: "expired-demo@example.test" });
    await prisma.user.update({
      data: { demoExpiresAt: new Date(Date.now() - 60_000) },
      where: { id: expiredDemoUser.id },
    });

    const task = await createTaskForBoard(user.id, starterBoard.slug, {
      description: null,
      dueDate: "2026-01-01",
      priority: "NONE",
      recurrence: "DAILY",
      status: "IN_PROGRESS",
      subtasks: [],
      title: "Stale daily task",
    });

    const pending = await prisma.task.create({ data: {
      id: "due-one-off", boardId: (await prisma.board.findFirstOrThrow({ where: { userId: user.id } })).id,
      title: "Due one-off", status: "ICE_BOX", sortOrder: 0, dueDate: new Date("2026-01-01"),
    } });
    const response = await GET(cronRequest(`Bearer ${process.env.CRON_SECRET}`));
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toEqual({
      startError: null,
      startedCount: 1,
      startedTaskIds: [pending.id],
      purgeError: null,
      purgedDemoUserCount: 1,
      rolledOverCount: 1,
      rolledOverTaskIds: [task.id],
      skippedCount: 0,
      skippedTaskIds: [],
    });
    const rolled = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(rolled.autoStartedDueDate).toEqual(rolled.dueDate);
    await expect(
      prisma.user.findUnique({ where: { id: expiredDemoUser.id } }),
    ).resolves.toBeNull();
  });

  test("keeps a completed rollover when demo purging fails", async () => {
    const user = await createTestUser();
    await createTestBoard(user.id);
    const task = await createTaskForBoard(user.id, starterBoard.slug, {
      description: null,
      dueDate: "2026-01-01",
      priority: "NONE",
      recurrence: "DAILY",
      status: "DONE",
      subtasks: [],
      title: "Completed stale daily task",
    });
    vi.mocked(purgeExpiredDemoUsersData).mockRejectedValueOnce(new Error("Demo purge failed."));

    const pending = await prisma.task.create({ data: {
      id: "due-one-off", boardId: (await prisma.board.findFirstOrThrow({ where: { userId: user.id } })).id,
      title: "Due one-off", status: "ICE_BOX", sortOrder: 0, dueDate: new Date("2026-01-01"),
    } });
    const response = await GET(cronRequest(`Bearer ${process.env.CRON_SECRET}`));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      startError: null,
      startedCount: 1,
      startedTaskIds: [pending.id],
      purgeError: "Demo purge failed.",
      purgedDemoUserCount: null,
      rolledOverCount: 1,
      rolledOverTaskIds: [task.id],
      skippedCount: 0,
      skippedTaskIds: [],
    });

    await expect(
      prisma.task.findUniqueOrThrow({
        select: { completedAt: true, dueDate: true, status: true },
        where: { id: task.id },
      }),
    ).resolves.toEqual({
      completedAt: null,
      dueDate: new Date(new Date().setUTCHours(0, 0, 0, 0)),
      status: "IN_PROGRESS",
    });
  });

  test("reports a fallback message when demo purging rejects with a non-Error", async () => {
    vi.mocked(purgeExpiredDemoUsersData).mockRejectedValueOnce("Demo purge failed.");

    const response = await GET(cronRequest(`Bearer ${process.env.CRON_SECRET}`));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      startError: null,
      startedCount: 0,
      startedTaskIds: [],
      purgeError: "Unable to purge expired demo accounts.",
      purgedDemoUserCount: null,
      rolledOverCount: 0,
      rolledOverTaskIds: [],
      skippedCount: 0,
      skippedTaskIds: [],
    });
  });

  test.each([
    [new Error("Start failed."), "Start failed."],
    ["failure", "Unable to start due tasks."],
  ])("still purges when starting rejects with %s", async (error, message) => {
    const expired = await createTestUser();
    await prisma.user.update({ where: { id: expired.id }, data: { demoExpiresAt: new Date(0) } });
    vi.mocked(startDueTasks).mockRejectedValueOnce(error);
    const response = await GET(cronRequest(`Bearer ${process.env.CRON_SECRET}`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      startError: message, startedCount: 0, startedTaskIds: [],
      purgeError: null, purgedDemoUserCount: 1,
      rolledOverCount: 0, rolledOverTaskIds: [], skippedCount: 0, skippedTaskIds: [],
    });
    expect(await prisma.user.findUnique({ where: { id: expired.id } })).toBeNull();
  });

});
