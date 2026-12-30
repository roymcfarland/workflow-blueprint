import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { POST } from "@/app/api/dashboard/focus/reorder/route";
import { prisma } from "@/lib/db";
import { createTestBoard, createTestUser, resetDatabase } from "../helpers/database";
import { jsonRequest } from "../helpers/requests";
const auth = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => auth.user) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/data", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/data")>();
  return { ...actual, reorderFocusForUser: vi.fn(actual.reorderFocusForUser) };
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

function request(body: unknown = { taskIds: ["missing"] }, headers?: Record<string, string>) {
  return POST(jsonRequest("/api/dashboard/focus/reorder", body, { headers }));
}
test("unauthenticated Focus reorder is 401", async () => { expect((await request()).status).toBe(401); });
test.each([{}, { taskIds: "wrong" }, { taskIds: [] }, { taskIds: [1] }, { taskIds: ["same", "same"] }])("invalid reorder body %j is 400", async body => {
  await setup();
  expect((await request(body)).status).toBe(400);
  expect(revalidatePath).not.toHaveBeenCalled();
});
test("Focus reorder saves and revalidates", async () => {
  const { task } = await setup();
  await prisma.task.update({ where: { id: task.id }, data: { focusedAt: new Date() } });
  const response = await request({ taskIds: [task.id] });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).focusSortOrder).toBe(0);
  expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/dashboard");
});
test("failed Focus reorder returns 400 with its message", async () => {
  await setup();
  const response = await request();
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ message: "One or more focused tasks could not be found." });
  expect(revalidatePath).not.toHaveBeenCalled();
});
test("cross-origin Focus reorder is 403", async () => {
  await setup();
  expect((await request(undefined, { origin: "https://foreign.test" })).status).toBe(403);
});
test("rate limited Focus reorder is 429", async () => {
  const { user } = await setup();
  await prisma.rateLimitBucket.create({ data: { key: `focus-reorder:local:${user.id.toLowerCase()}`, count: 180, resetAt: new Date(Date.now() + 60_000) } });
  expect((await request()).status).toBe(429);
});
