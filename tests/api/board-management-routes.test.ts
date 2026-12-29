import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { POST as createTask } from "@/app/api/boards/[slug]/tasks/route";
import { DELETE as deleteBoard, PATCH as updateBoard } from "@/app/api/boards/manage/[slug]/route";
import { POST as createBoard } from "@/app/api/boards/manage/route";
import { prisma } from "@/lib/db";
import { starterBoard } from "@/lib/domain";
import { createTestUser, resetDatabase } from "../helpers/database";
import { jsonRequest } from "../helpers/requests";

type AuthUser = {
  id: string;
  name: string;
  email: string;
  avatarLabel: string | null;
  role: "ADMIN" | "USER";
  themePreference: "day" | "night" | "system";
  passwordChangedAt: Date;
};

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

const authState = vi.hoisted(() => ({
  user: null as AuthUser | null,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: vi.fn(async () => authState.user),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

function authenticate(user: TestUser) {
  authState.user = {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarLabel: user.avatarLabel,
    role: user.role,
    themePreference: "day",
    passwordChangedAt: user.passwordChangedAt,
  };
}

async function seedRateLimit(scope: string, user: TestUser, limit: number) {
  await prisma.rateLimitBucket.create({
    data: {
      key: `${scope}:local:${user.id.toLowerCase()}`,
      count: limit,
      resetAt: new Date(Date.now() + 60_000),
    },
  });
}

function expectRateLimited(response: Response) {
  expect(response.status).toBe(429);
  expect(response.headers.has("Retry-After")).toBe(true);
}

function seedBoard(userId: string, slug: string, sortOrder = 0) {
  return prisma.board.create({
    data: {
      description: starterBoard.description,
      iconKey: starterBoard.iconKey,
      id: randomUUID(),
      name: slug,
      slug,
      sortOrder,
      userId,
    },
  });
}

function slugParams(slug: string) {
  return { params: Promise.resolve({ slug }) };
}

function requestWithoutBody(path: string, method: string) {
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? "http://127.0.0.1:3000";

  return new Request(new URL(path, origin), {
    headers: {
      "content-type": "application/json",
      origin,
    },
    method,
  });
}

function validTaskBody(overrides: Record<string, unknown> = {}) {
  return {
    title: "New task",
    description: null,
    status: "ON_DECK",
    dueDate: null,
    priority: "NONE",
    recurrence: "NONE",
    subtasks: [],
    ...overrides,
  };
}

beforeEach(async () => {
  await resetDatabase();
  authState.user = null;
  vi.mocked(revalidatePath).mockClear();
});

describe("POST /api/boards/[slug]/tasks", () => {
  test("returns 401 when unauthenticated", async () => {
    const response = await createTask(
      jsonRequest("/api/boards/nonexistent/tasks", validTaskBody()),
      slugParams("nonexistent"),
    );

    expect(response.status).toBe(401);
  });

  test("returns 403 for a cross-origin request", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await createTask(
      jsonRequest("/api/boards/nonexistent/tasks", validTaskBody(), {
        headers: { origin: "https://evil.example" },
      }),
      slugParams("nonexistent"),
    );

    expect(response.status).toBe(403);
  });

  test("returns 429 when the tasks-create rate limit is exceeded", async () => {
    const user = await createTestUser();
    authenticate(user);
    await prisma.rateLimitBucket.create({
      data: {
        key: `tasks-create:local:${user.id.toLowerCase()}`,
        count: 120,
        resetAt: new Date(Date.now() + 60_000),
      },
    });

    const response = await createTask(
      jsonRequest("/api/boards/nonexistent/tasks", validTaskBody()),
      slugParams("nonexistent"),
    );

    expect(response.status).toBe(429);
    expect(response.headers.has("Retry-After")).toBe(true);
  });

  test("creates a task on the caller's board", async () => {
    const user = await createTestUser();
    const board = await seedBoard(user.id, "launch");
    authenticate(user);

    const response = await createTask(
      jsonRequest(`/api/boards/${board.slug}/tasks`, validTaskBody({ title: "Ship it" })),
      slugParams(board.slug),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.task.title).toBe("Ship it");
    expect(revalidatePath).toHaveBeenCalledWith(`/boards/${board.slug}`);
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  test("rejects an empty title", async () => {
    const user = await createTestUser();
    const board = await seedBoard(user.id, "launch");
    authenticate(user);

    const response = await createTask(
      jsonRequest(`/api/boards/${board.slug}/tasks`, validTaskBody({ title: "   " })),
      slugParams(board.slug),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ message: "Task title is required." });
  });

  test("returns 400 for another user's board", async () => {
    const owner = await createTestUser({ email: "owner@example.test" });
    const board = await seedBoard(owner.id, "launch");
    const otherUser = await createTestUser({ email: "other@example.test" });
    authenticate(otherUser);

    const response = await createTask(
      jsonRequest(`/api/boards/${board.slug}/tasks`, validTaskBody()),
      slugParams(board.slug),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ message: "Board not found." });
  });
});

describe("POST /api/boards/manage", () => {
  test("returns 403 for a cross-origin request", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await createBoard(
      jsonRequest(
        "/api/boards/manage",
        { name: "New Board" },
        { headers: { origin: "https://evil.example" } },
      ),
    );

    expect(response.status).toBe(403);
  });

  test("returns 401 when unauthenticated", async () => {
    const response = await createBoard(
      jsonRequest("/api/boards/manage", { name: "New Board" }),
    );

    expect(response.status).toBe(401);
  });

  test("returns 429 when the create-board rate limit is exceeded", async () => {
    const user = await createTestUser();
    authenticate(user);
    await seedRateLimit("create-board", user, 20);

    const response = await createBoard(
      jsonRequest("/api/boards/manage", { name: "New Board" }),
    );

    expectRateLimited(response);
  });

  test("creates a board for the caller", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await createBoard(jsonRequest("/api/boards/manage", { name: "New Board" }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.board).toMatchObject({ name: "New Board", slug: "new-board" });
  });

  test("rejects an empty name", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await createBoard(jsonRequest("/api/boards/manage", { name: "   " }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ message: "Board name is required." });
  });

  test("rejects a duplicate board name for the same user", async () => {
    const user = await createTestUser();
    await seedBoard(user.id, "new-board");
    authenticate(user);

    const response = await createBoard(jsonRequest("/api/boards/manage", { name: "New Board" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: "A board with that name already exists.",
    });
  });
});

describe("PATCH /api/boards/manage/[slug]", () => {
  test("returns 403 for a cross-origin request", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await updateBoard(
      jsonRequest(
        "/api/boards/manage/some-slug",
        { description: "Updated description" },
        { method: "PATCH", headers: { origin: "https://evil.example" } },
      ),
      slugParams("some-slug"),
    );

    expect(response.status).toBe(403);
  });

  test("returns 401 when unauthenticated", async () => {
    const response = await updateBoard(
      jsonRequest(
        "/api/boards/manage/some-slug",
        { description: "Updated description" },
        { method: "PATCH" },
      ),
      slugParams("some-slug"),
    );

    expect(response.status).toBe(401);
  });

  test("returns 429 when the update-board rate limit is exceeded", async () => {
    const user = await createTestUser();
    authenticate(user);
    await seedRateLimit("update-board", user, 30);

    const response = await updateBoard(
      jsonRequest(
        "/api/boards/manage/some-slug",
        { description: "Updated description" },
        { method: "PATCH" },
      ),
      slugParams("some-slug"),
    );

    expectRateLimited(response);
  });

  test("returns 400 for an invalid payload", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await updateBoard(
      jsonRequest(
        "/api/boards/manage/some-slug",
        { name: "   " },
        { method: "PATCH" },
      ),
      slugParams("some-slug"),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ message: "Board name is required." });
  });

  test("updates a non-name field without changing the board slug", async () => {
    const user = await createTestUser();
    const board = await seedBoard(user.id, "unchanged-slug");
    authenticate(user);

    const response = await updateBoard(
      jsonRequest(
        `/api/boards/manage/${board.slug}`,
        { description: "Updated description" },
        { method: "PATCH" },
      ),
      slugParams(board.slug),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.board.slug).toBe(board.slug);
    expect(revalidatePath).toHaveBeenCalledWith(`/boards/${board.slug}`);
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
    expect(
      vi.mocked(revalidatePath).mock.calls.filter(([path]) => path.startsWith("/boards/")),
    ).toEqual([[`/boards/${board.slug}`]]);
  });

  test("renames a board and revalidates both the old and new slug", async () => {
    const user = await createTestUser();
    const board = await seedBoard(user.id, "old-name");
    authenticate(user);

    const response = await updateBoard(
      jsonRequest(`/api/boards/manage/${board.slug}`, { name: "Renamed Board" }, { method: "PATCH" }),
      slugParams(board.slug),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.board.slug).toBe("renamed-board");
    expect(revalidatePath).toHaveBeenCalledWith("/boards/old-name");
    expect(revalidatePath).toHaveBeenCalledWith("/boards/renamed-board");
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  test("rejects a rename that collides with another of the caller's boards", async () => {
    const user = await createTestUser();
    const board = await seedBoard(user.id, "board-a", 0);
    await seedBoard(user.id, "board-b", 1);
    authenticate(user);

    const response = await updateBoard(
      jsonRequest(`/api/boards/manage/${board.slug}`, { name: "Board B" }, { method: "PATCH" }),
      slugParams(board.slug),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: "A board with that name already exists.",
    });
  });

  test("returns 400 for another user's board", async () => {
    const owner = await createTestUser({ email: "owner@example.test" });
    const board = await seedBoard(owner.id, "launch");
    const otherUser = await createTestUser({ email: "other@example.test" });
    authenticate(otherUser);

    const response = await updateBoard(
      jsonRequest(`/api/boards/manage/${board.slug}`, { name: "Hijacked" }, { method: "PATCH" }),
      slugParams(board.slug),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ message: "Board not found." });
  });
});

describe("DELETE /api/boards/manage/[slug]", () => {
  test("returns 403 for a cross-origin request", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await deleteBoard(
      jsonRequest(
        "/api/boards/manage/some-slug",
        {},
        { method: "DELETE", headers: { origin: "https://evil.example" } },
      ),
      slugParams("some-slug"),
    );

    expect(response.status).toBe(403);
  });

  test("returns 401 when unauthenticated", async () => {
    const response = await deleteBoard(
      requestWithoutBody("/api/boards/manage/some-slug", "DELETE"),
      slugParams("some-slug"),
    );

    expect(response.status).toBe(401);
  });

  test("returns 429 when the delete-board rate limit is exceeded", async () => {
    const user = await createTestUser();
    authenticate(user);
    await seedRateLimit("delete-board", user, 10);

    const response = await deleteBoard(
      requestWithoutBody("/api/boards/manage/some-slug", "DELETE"),
      slugParams("some-slug"),
    );

    expectRateLimited(response);
  });

  test("deletes the board", async () => {
    const user = await createTestUser();
    const board = await seedBoard(user.id, "launch");
    authenticate(user);

    const response = await deleteBoard(
      requestWithoutBody(`/api/boards/manage/${board.slug}`, "DELETE"),
      slugParams(board.slug),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    await expect(prisma.board.findUnique({ where: { id: board.id } })).resolves.toBeNull();
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  test("returns 400 for another user's board", async () => {
    const owner = await createTestUser({ email: "owner@example.test" });
    const board = await seedBoard(owner.id, "launch");
    const otherUser = await createTestUser({ email: "other@example.test" });
    authenticate(otherUser);

    const response = await deleteBoard(
      requestWithoutBody(`/api/boards/manage/${board.slug}`, "DELETE"),
      slugParams(board.slug),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ message: "Board not found." });
  });
});


test.each([undefined, "PERSONAL", "WORK"])("board management routes persist dashboard group %s", async (dashboardGroup) => {
  const user = await createTestUser();
  authenticate(user);
  const created = await createBoard(jsonRequest("/api/boards/manage", { name: "Group route", ...(dashboardGroup ? { dashboardGroup } : {}) }));
  expect(created.status).toBe(200);
  const where = { userId_slug: { userId: user.id, slug: "group-route" } };
  expect((await prisma.board.findUniqueOrThrow({ where })).dashboardGroup).toBe(dashboardGroup ?? "PERSONAL");
  const next = dashboardGroup === "WORK" ? "PERSONAL" : "WORK";
  const updated = await updateBoard(jsonRequest("/api/boards/manage/group-route", { dashboardGroup: next }, { method: "PATCH" }), slugParams("group-route"));
  expect(updated.status).toBe(200);
  expect((await prisma.board.findUniqueOrThrow({ where })).dashboardGroup).toBe(next);
});
