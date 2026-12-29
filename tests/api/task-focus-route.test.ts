import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { PATCH } from "@/app/api/tasks/[taskId]/focus/route";
import { setTaskFocusForUser } from "@/lib/data";
import { prisma } from "@/lib/db";
import { createTestBoard, createTestUser, resetDatabase } from "../helpers/database";
import { jsonRequest } from "../helpers/requests";
const auth = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => auth.user) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/data", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/data")>();
  return { ...actual, setTaskFocusForUser: vi.fn(actual.setTaskFocusForUser) };
});
beforeEach(async () => { await resetDatabase(); auth.user = null; vi.mocked(revalidatePath).mockClear(); });
afterEach(() => vi.restoreAllMocks());
async function setup() {
  const user = await createTestUser();
  auth.user = { ...user, themePreference: "day" };
  const board = await createTestBoard(user.id);
  const task = await prisma.task.create({ data: { id: randomUUID(), boardId: board.id, title: "Focus", status: "IN_PROGRESS", sortOrder: 0 } });
  return { user, task };
}
function request(id: string, body: unknown = { focused: true }, headers?: Record<string, string>) {
  return PATCH(jsonRequest(`/api/tasks/${id}/focus`, body, { method: "PATCH", headers }), { params: Promise.resolve({ taskId: id }) });
}
test("focus route focuses and unfocuses the owner's task and revalidates the dashboard", async () => {
  const { task } = await setup();
  for (const focused of [true, false]) {
    const response = await request(task.id, { focused });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const saved = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(saved.focusedAt !== null).toBe(focused);
    expect(saved.updatedAt).toEqual(task.updatedAt);
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
  }
});
test.each([{}, { focused: "true" }, { focused: 1 }, { focused: null }])("rejects invalid focus payload %j", async body => {
  const { task } = await setup();
  expect((await request(task.id, body)).status).toBe(400);
});
test("unknown or foreign task is 404", async () => {
  const { task } = await setup();
  expect((await request("missing")).status).toBe(404);
  auth.user = { ...await createTestUser({ email: "other@example.test" }), themePreference: "day" };
  const response = await request(task.id);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ message: "Task not found." });
  expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).focusedAt).toBeNull();
});
test.each(["ICE_BOX", "ON_DECK", "DONE", "ARCHIVED"] as const)("%s returns 409", async status => {
  const { task } = await setup();
  await prisma.task.update({ where: { id: task.id }, data: { status } });
  const response = await request(task.id);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ message: "Only visible In Progress tasks can be added to Focus." });
});
test("hidden task returns 409", async () => {
  const { task } = await setup();
  await prisma.task.update({ where: { id: task.id }, data: { visibleAt: new Date(Date.now() + 60_000) } });
  expect((await request(task.id)).status).toBe(409);
});
test("unauthenticated request returns 401", async () => { expect((await request("missing")).status).toBe(401); });
test("cross-origin request returns 403", async () => {
  const { task } = await setup();
  expect((await request(task.id, { focused: true }, { origin: "https://foreign.test" })).status).toBe(403);
});
test("rate limited request returns 429", async () => {
  const { user, task } = await setup();
  await prisma.rateLimitBucket.create({ data: { key: `tasks-focus:local:${user.id.toLowerCase()}`, count: 120, resetAt: new Date(Date.now() + 60_000) } });
  const response = await request(task.id);
  expect(response.status).toBe(429);
  expect(response.headers.has("Retry-After")).toBe(true);
  expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).focusedAt).toBeNull();
});
test.each([new Error("Database unavailable."), "unexpected"])("handles unexpected mutation failures: %s", async error => {
  const { task } = await setup();
  vi.mocked(setTaskFocusForUser).mockRejectedValueOnce(error);
  const response = await request(task.id);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ message: error instanceof Error ? error.message : "Unable to update focus." });
});
