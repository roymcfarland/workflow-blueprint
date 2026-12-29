import { revalidatePath } from "next/cache";
import { Client } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { PATCH as patchBoardNote } from "@/app/api/boards/[slug]/note/route";
import { PATCH as patchProfile } from "@/app/api/profile/route";
import { PATCH as patchTimeZone } from "@/app/api/time-zone/route";
import { PATCH as patchTheme } from "@/app/api/theme/route";
import { rateLimitKey } from "@/lib/api";
import { prisma } from "@/lib/db";
import { evaluateRateLimit } from "@/lib/rate-limit";
import { createTestBoard, createTestUser, resetDatabase } from "../helpers/database";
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
  createSessionToken: vi.fn(async () => "test-session-token"),
  getCurrentUser: vi.fn(async () => authState.user),
  setSessionCookie: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

function boardParams(slug: string) {
  return {
    params: Promise.resolve({ slug }),
  };
}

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

function authenticateWithoutRow(id: string) {
  authState.user = {
    id,
    name: "Profile Rate Limit",
    email: "profile-rate-limit@example.test",
    avatarLabel: "PR",
    role: "USER",
    themePreference: "day",
    passwordChangedAt: new Date("2024-01-01T00:00:00Z"),
  };
}

async function fillRateLimitBucket({
  limit,
  request,
  scope,
  userId,
}: {
  limit: number;
  request: Request;
  scope: string;
  userId: string;
}) {
  const key = rateLimitKey(request, scope, userId);

  for (let count = 0; count < limit; count += 1) {
    await evaluateRateLimit({ key, limit, windowMs: 60_000 });
  }
}

async function expectTooManyRequests(response: Response) {
  expect(response.status).toBe(429);
  expect(response.headers.has("Retry-After")).toBe(true);
  await expect(response.json()).resolves.toEqual({
    message: "Too many attempts. Please try again shortly.",
  });
}

describe("user write route handlers", () => {
  beforeEach(async () => {
    await resetDatabase();
    authState.user = null;
    vi.mocked(revalidatePath).mockClear();
  });

  test("PATCH /api/time-zone requires authentication", async () => {
    expect((await patchTimeZone(jsonRequest("/api/time-zone", { timeZone: "UTC" }, { method: "PATCH" }))).status).toBe(401);
  });

  test("PATCH /api/time-zone rejects an invalid zone", async () => {
    authenticate(await createTestUser());
    expect((await patchTimeZone(jsonRequest("/api/time-zone", { timeZone: "Invalid/Zone" }, { method: "PATCH" }))).status).toBe(400);
  });

  test("PATCH /api/time-zone saves only when empty and returns the stored zone", async () => {
    const user = await createTestUser();
    authenticate(user);
    const request = (timeZone: string) => jsonRequest("/api/time-zone", { timeZone }, { method: "PATCH" });
    const saved = await patchTimeZone(request("America/Denver"));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ ok: true, timeZone: "America/Denver" });
    expect(await (await patchTimeZone(request("Pacific/Auckland"))).json()).toEqual({ ok: true, timeZone: "America/Denver" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).timeZone).toBe("America/Denver");
    const rateLimitedRequest = request("UTC");
    await fillRateLimitBucket({ limit: 60, request: rateLimitedRequest, scope: "time-zone-detect", userId: user.id });
    await expectTooManyRequests(await patchTimeZone(rateLimitedRequest));
  });

  test("PATCH /api/theme returns 401 when unauthenticated", async () => {
    const response = await patchTheme(
      jsonRequest(
        "/api/theme",
        { themePreference: "night" },
        { method: "PATCH" },
      ),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      message: "Authentication is required.",
    });
  });

  test("PATCH /api/theme returns 400 for an invalid payload", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await patchTheme(
      jsonRequest(
        "/api/theme",
        { themePreference: "twilight" },
        { method: "PATCH" },
      ),
    );

    expect(response.status).toBe(400);
  });

  test("PATCH /api/theme updates a real user and rate-limits theme writes", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await patchTheme(
      jsonRequest(
        "/api/theme",
        { themePreference: "night" },
        { method: "PATCH" },
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      themePreference: "night",
    });

    const rateLimitedRequest = jsonRequest(
      "/api/theme",
      { themePreference: "day" },
      {
        headers: { "x-forwarded-for": "203.0.113.10" },
        method: "PATCH",
      },
    );

    await fillRateLimitBucket({
      limit: 60,
      request: rateLimitedRequest,
      scope: "theme-update",
      userId: user.id,
    });

    await expectTooManyRequests(await patchTheme(rateLimitedRequest));
  });

  test("PATCH /api/boards/[slug]/note returns 401 when unauthenticated", async () => {
    const response = await patchBoardNote(
      jsonRequest(
        "/api/boards/missing-board/note",
        { content: "Launch notes" },
        { method: "PATCH" },
      ),
      boardParams("missing-board"),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      message: "Authentication is required.",
    });
  });

  test("PATCH /api/boards/[slug]/note returns 400 for an invalid payload", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await patchBoardNote(
      jsonRequest(
        "/api/boards/missing-board/note",
        { content: "x".repeat(5001) },
        { method: "PATCH" },
      ),
      boardParams("missing-board"),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: "Notes should stay under 5000 characters.",
    });
  });

  test("PATCH /api/boards/[slug]/note returns 400 when the board is not found", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await patchBoardNote(
      jsonRequest(
        "/api/boards/missing-board/note",
        { content: "Launch notes" },
        { method: "PATCH" },
      ),
      boardParams("missing-board"),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ message: "Board not found." });
  });

  test("PATCH /api/boards/[slug]/note updates a board note and rate-limits note writes", async () => {
    const user = await createTestUser();
    const board = await createTestBoard(user.id);
    authenticate(user);

    const response = await patchBoardNote(
      jsonRequest(
        `/api/boards/${board.slug}/note`,
        { content: "Launch notes" },
        { method: "PATCH" },
      ),
      boardParams(board.slug),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    await expect(
      prisma.boardNote.findUnique({ where: { boardId: board.id } }),
    ).resolves.toMatchObject({
      content: "Launch notes",
    });

    const rateLimitedRequest = jsonRequest(
      `/api/boards/${board.slug}/note`,
      { content: "Rate limited notes" },
      {
        headers: { "x-forwarded-for": "203.0.113.20" },
        method: "PATCH",
      },
    );

    await fillRateLimitBucket({
      limit: 60,
      request: rateLimitedRequest,
      scope: "board-note",
      userId: user.id,
    });

    await expectTooManyRequests(
      await patchBoardNote(rateLimitedRequest, boardParams(board.slug)),
    );
  });

  test("PATCH /api/profile rate-limits profile writes before profile persistence", async () => {
    const userId = "user_profile_rate_limit";
    authenticateWithoutRow(userId);
    const request = jsonRequest(
      "/api/profile",
      {
        email: "profile-rate-limit@example.test",
        name: "Profile Rate Limit",
        themePreference: "day",
      },
      { method: "PATCH" },
    );

    await fillRateLimitBucket({
      limit: 30,
      request,
      scope: "profile-update",
      userId,
    });

    await expectTooManyRequests(await patchProfile(request));
  });

  async function noteFixture(stored?: string) {
    const user = await createTestUser();
    const board = await createTestBoard(user.id);
    authenticate(user);
    if (stored !== undefined) {
      await prisma.boardNote.create({ data: { id: "note", boardId: board.id, content: stored } });
    }
    const save = (content: string, base?: string) => patchBoardNote(
      jsonRequest(`/api/boards/${board.slug}/note`, { content, base }, { method: "PATCH" }),
      boardParams(board.slug),
    );
    return { board, save };
  }

  test("matching base saves trimmed content and revalidates the board", async () => {
    const { board, save } = await noteFixture("Confirmed");
    const result = await save("  New note \n", " Confirmed ");
    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toEqual({ ok: true });
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toMatchObject({ content: "New note" });
    expect(revalidatePath).toHaveBeenCalledWith(`/boards/${board.slug}`);
  });

  test("stale base returns 409 with stored text and leaves the whole row unchanged", async () => {
    const { board, save } = await noteFixture("Newer note");
    const before = await prisma.boardNote.findUnique({ where: { boardId: board.id } });
    const result = await save("My draft", "Older note");
    expect(result.status).toBe(409);
    await expect(result.json()).resolves.toEqual({ message: "These notes changed elsewhere.", content: "Newer note" });
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toEqual(before);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  test("stale base with already stored content succeeds after a lost response", async () => {
    const { board, save } = await noteFixture("Already saved");
    const before = await prisma.boardNote.findUnique({ where: { boardId: board.id } });
    const result = await save("Already saved", "Old base");
    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toEqual({ ok: true });
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toEqual(before);
  });

  test("padded stored note accepts its trimmed text as base", async () => {
    const { board, save } = await noteFixture(" \tabc \n");
    const result = await save("New content", "abc");
    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toEqual({ ok: true });
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toMatchObject({ content: "New content" });
  });

  test("padded stored note returns its exact text on conflict and accepts it as the next base", async () => {
    const { board, save } = await noteFixture(" \tabc \n");
    const before = await prisma.boardNote.findUnique({ where: { boardId: board.id } });
    const result = await save("My draft", "Stale base");
    expect(result.status).toBe(409);
    const conflict = await result.json();
    expect(conflict).toEqual({ message: "These notes changed elsewhere.", content: " \tabc \n" });
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toEqual(before);
    expect(revalidatePath).not.toHaveBeenCalled();

    const retry = await save("My draft", conflict.content);
    expect(retry.status).toBe(200);
    await expect(retry.json()).resolves.toEqual({ ok: true });
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toMatchObject({ content: "My draft" });
  });

  test("padded stored note with matching trimmed content succeeds without changing the row", async () => {
    const { board, save } = await noteFixture(" \tabc \n");
    const before = await prisma.boardNote.findUnique({ where: { boardId: board.id } });
    const result = await save("abc", "Stale base");
    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toEqual({ ok: true });
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toEqual(before);
  });

  test("empty base creates a first note", async () => {
    const { board, save } = await noteFixture();
    expect((await save("First note", "")).status).toBe(200);
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toMatchObject({ content: "First note" });
  });

  test("nonempty base conflicts with a missing note", async () => {
    const { board, save } = await noteFixture();
    const result = await save("First note", "Missing base");
    expect(result.status).toBe(409);
    await expect(result.json()).resolves.toEqual({ message: "These notes changed elsewhere.", content: "" });
    expect(await prisma.boardNote.count({ where: { boardId: board.id } })).toBe(0);
  });

  test("absent base still overwrites existing notes", async () => {
    const { board, save } = await noteFixture("Newer note");
    expect((await save("Unconditional overwrite")).status).toBe(200);
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toMatchObject({ content: "Unconditional overwrite" });
  });

  test.each([undefined, ""])("base %s preserves another user's board-not-found response", async (base) => {
    const { board, save } = await noteFixture("Private note");
    authenticate(await createTestUser({ email: "other@example.test" }));
    const result = await save("Intruder", base);
    expect(result.status).toBe(400);
    await expect(result.json()).resolves.toEqual({ message: "Board not found." });
    expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toMatchObject({ content: "Private note" });
  });

  test.each([null, 1, "x".repeat(5001)])("rejects invalid note base %j", async (base) => {
    const { board } = await noteFixture();
    const result = await patchBoardNote(
      jsonRequest(`/api/boards/${board.slug}/note`, { content: "Note", base }, { method: "PATCH" }),
      boardParams(board.slug),
    );
    expect(result.status).toBe(400);
    expect(await prisma.boardNote.count()).toBe(0);
  });

  test("simultaneous first saves with the same empty base produce one 200 and one 409", async () => {
    const { board, save } = await noteFixture();
    const results = await Promise.all([save("First contender", ""), save("Second contender", "")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const stored = await prisma.boardNote.findUniqueOrThrow({ where: { boardId: board.id } });
    await expect(results.find((r) => r.status === 409)!.json()).resolves.toEqual({ message: "These notes changed elsewhere.", content: stored.content });
    expect(await prisma.boardNote.count()).toBe(1);
  });

  test("overlapping saves serialize the base comparison with the write", async () => {
    const { board, save } = await noteFixture("Shared base");
    const blocker = new Client({ connectionString: process.env.DATABASE_URL });
    await blocker.connect();
    let saves: Promise<Response[]> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query('SELECT "id" FROM "BoardNote" WHERE "boardId" = $1 FOR UPDATE', [board.id]);
      saves = Promise.all([save("Contender A", "Shared base"), save("Contender B", "Shared base")]);
      const deadline = Date.now() + 5000;
      let blocked = 0;
      while (Date.now() < deadline) {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        const { rows } = await blocker.query<{ count: string }>(`
          SELECT count(*) FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock'
            AND (query LIKE '%"Board"%' OR query LIKE '%"BoardNote"%')
        `);
        blocked = Number(rows[0].count);
        if (blocked === 2) break;
      }
      expect(blocked).toBe(2);
      await blocker.query("ROLLBACK");
      const results = await saves;
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const stored = await prisma.boardNote.findUniqueOrThrow({ where: { boardId: board.id } });
      expect(stored.content).toBe(results[0].status === 200 ? "Contender A" : "Contender B");
      await expect(results.find((r) => r.status === 409)!.json()).resolves.toEqual({ message: "These notes changed elsewhere.", content: stored.content });
    } finally {
      await blocker.query("ROLLBACK");
      await blocker.end();
      await saves;
    }
  });

  test("task insert completes while a note save holds the board lock", async () => {
    const { board, save } = await noteFixture("Shared base");
    const blocker = new Client({ connectionString: process.env.DATABASE_URL });
    const taskWriter = new Client({ connectionString: process.env.DATABASE_URL });
    await blocker.connect();
    await taskWriter.connect();
    const { rows: [{ pid: blockerPid }] } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const { rows: [{ pid: taskPid }] } = await taskWriter.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    let saving: Promise<Response> | undefined;
    let inserting: Promise<unknown> | undefined;
    let saveFinished = false;
    let taskFinished = false;
    try {
      await blocker.query("BEGIN");
      await blocker.query('SELECT "id" FROM "BoardNote" WHERE "boardId" = $1 FOR UPDATE', [board.id]);
      saving = save("New content", "Shared base").then((response) => {
        saveFinished = true;
        return response;
      });
      // The save has taken its Board lock before it waits to upsert BoardNote.
      const deadline = Date.now() + 5000;
      let savePid: number | undefined;
      while (Date.now() < deadline) {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        const { rows } = await blocker.query<{ pid: number }>(`
          SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock' AND query LIKE '%"BoardNote"%'
            AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
        `);
        if (rows.length === 1) {
          savePid = rows[0].pid;
          break;
        }
      }
      expect(savePid).toBeDefined();
      inserting = taskWriter.query(`
        INSERT INTO "Task" ("id", "boardId", "title", "status", "sortOrder", "updatedAt")
        VALUES ('task-during-note-save', $1, 'Concurrent task', 'ON_DECK', 0, NOW())
      `, [board.id]).then(() => { taskFinished = true; });
      const insertDeadline = Date.now() + 5000;
      let taskBlockers: number[] = [];
      while (Date.now() < insertDeadline && !taskFinished) {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        const { rows } = await blocker.query<{ blockers: number[] }>(`
          SELECT pg_blocking_pids(pid) AS blockers FROM pg_stat_activity
          WHERE pid = $1 AND wait_event_type = 'Lock'
        `, [taskPid]);
        if (rows.length > 0) {
          taskBlockers = rows[0].blockers;
          break;
        }
      }
      expect(taskBlockers).toEqual([]);
      expect(taskFinished).toBe(true);
      expect(saveFinished).toBe(false);
      expect(await prisma.task.findUnique({ where: { id: "task-during-note-save" } })).toMatchObject({ boardId: board.id });
      const { rows } = await blocker.query<{ blockers: number[] }>("SELECT pg_blocking_pids($1) AS blockers", [savePid]);
      expect(rows[0].blockers).toContain(blockerPid);
      await blocker.query("ROLLBACK");
      expect((await saving).status).toBe(200);
      expect(await prisma.boardNote.findUnique({ where: { boardId: board.id } })).toMatchObject({ content: "New content" });
    } finally {
      await blocker.query("ROLLBACK");
      await Promise.all([saving, inserting]);
      await taskWriter.end();
      await blocker.end();
    }
  });

  test("PATCH /api/profile returns 400 for an invalid payload", async () => {
    const user = await createTestUser();
    authenticate(user);

    const response = await patchProfile(
      jsonRequest(
        "/api/profile",
        {
          email: "invalid-email",
          name: "Profile User",
          themePreference: "day",
        },
        { method: "PATCH" },
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: "Enter a valid email address.",
    });
  });

  test("PATCH /api/profile rejects unauthenticated profile writes", async () => {
    authState.user = null;

    const response = await patchProfile(
      jsonRequest(
        "/api/profile",
        {
          email: "anonymous@example.test",
          name: "Anonymous User",
          themePreference: "day",
        },
        { method: "PATCH" },
      ),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      message: "Authentication is required.",
    });
  });
});
