import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { deleteBoardForUser, deleteTaskForUser, updateSubtaskForUser } from "@/lib/data";
import * as db from "@/lib/db";
import { preparePgConnection } from "@/lib/pg-tls";
import { createTestBoard, createTestUser, resetDatabase } from "./helpers/database";

const { prisma } = db;

async function maySetDeadlockTimeout() {
  const probe = new Client({
    ...preparePgConnection(process.env.DATABASE_URL!),
    connectionTimeoutMillis: 5_000,
    query_timeout: 5_000,
  });
  try {
    await probe.connect();
    await probe.query("SET deadlock_timeout = '1s'");
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "42501") {
      return false;
    }
    throw error;
  } finally {
    await probe.end();
  }
}

const canSetDeadlockTimeout = await maySetDeadlockTimeout();

function outcome<T>(promise: Promise<T>) {
  return promise.then(
    (value) => ({ status: "fulfilled" as const, value }),
    (reason: unknown) => ({ status: "rejected" as const, reason }),
  );
}

function errorShape(error: unknown) {
  const details = error as {
    constructor: { name: string };
    message: string;
    code?: string;
    meta?: unknown;
  };
  return {
    class: details.constructor.name,
    message: details.message,
    code: details.code,
    meta: details.meta,
  };
}

async function waitForDeletionBlock(deleter: string, updater: string) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity d, pg_stat_activity u
        WHERE d.application_name = ${deleter} AND u.application_name = ${updater}
          AND u.pid = ANY(pg_blocking_pids(d.pid))
          AND d.wait_event_type = 'Lock'
      ) AS blocked
    `;
    if (rows[0].blocked) return;
  }
  throw new Error("Deletion never waited for the updater's transaction lock.");
}

describe("deletion deadlock recovery", () => {
  beforeEach(resetDatabase);
  afterEach(() => vi.restoreAllMocks());

  for (const parent of ["task", "board"] as const) {
    for (const victim of ["deletion", "updater"] as const) {
      const permissionNote = victim === "updater" ? " (requires permission to SET deadlock_timeout)" : "";
      test.skipIf(victim === "updater" && !canSetDeadlockTimeout)(
        `retries ${parent} deletion with ${victim} as the deadlock victim${permissionNote}`, async () => {
        const user = await createTestUser();
        const board = await createTestBoard(user.id);
        const task = await prisma.task.create({
          data: {
            id: randomUUID(),
            boardId: board.id,
            title: "Deadlock parent",
            sortOrder: 0,
            status: "ON_DECK",
            priority: "NONE",
            subtasks: { create: { id: randomUUID(), title: "Deadlock child", sortOrder: 0 } },
          },
          include: { subtasks: true },
        });
        const updaterName = `updater-${randomUUID()}`;
        const deleterName = `deleter-${randomUUID()}`;
        // Deletion starts waiting first, so its detector fires first with equal
        // default timeouts. Only forcing an updater victim needs privileged GUCs.
        const makeClient = (name: string, isVictim: boolean) => new PrismaClient({
          adapter: new PrismaPg({
            connectionString: process.env.DATABASE_URL,
            connectionTimeoutMillis: 5_000,
            options: `-c application_name=${name}${victim === "updater"
              ? ` -c deadlock_timeout=${isVictim ? "1s" : "1h"}` : ""}`,
          }),
          transactionOptions: { timeout: 20_000 },
        });
        const updaterBase = makeClient(updaterName, victim === "updater");
        const deleterBase = makeClient(deleterName, victim === "deletion");
        const locked = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        const errors: Array<{ side: string; error: unknown }> = [];
        let paused = false;
        const updater = updaterBase.$extends({
          query: {
            subtask: {
              async updateMany({ args, query }) {
                const result = await query(args);
                if (!paused) {
                  paused = true;
                  locked.resolve();
                  await resume.promise;
                }
                return result;
              },
              async update({ args, query }) {
                try {
                  return await query(args);
                } catch (error) {
                  errors.push({ side: "updater", error });
                  throw error;
                }
              },
            },
          },
        });
        const deleter = deleterBase.$extends({
          query: {
            async $allOperations({ args, query }) {
              try {
                return await query(args);
              } catch (error) {
                errors.push({ side: "deletion", error });
                throw error;
              }
            },
          },
        });
        // Route the production helpers to independent real sessions. The extension
        // pauses after the updater's first write; all SQL remains production SQL.
        const routed = new Proxy(prisma, {
          get(target, property) {
            if (property === "$transaction") return updater.$transaction.bind(updater);
            if (property === "task") return deleter.task;
            if (property === "board") return deleter.board;
            return Reflect.get(target, property);
          },
        });
        const spy = vi.spyOn(db, "prisma", "get").mockReturnValue(routed);
        const operations: Array<Promise<unknown>> = [];
        try {
          // Force both connections to authenticate before waiting on any gate.
          await Promise.all([
            updaterBase.$queryRaw`SELECT 1`,
            deleterBase.$queryRaw`SELECT 1`,
          ]);
          const update = outcome(updateSubtaskForUser(user.id, task.subtasks[0].id, { isComplete: true }));
          operations.push(update);
          await Promise.race([
            locked.promise,
            update.then((result) => {
              if (result.status === "rejected") throw result.reason;
              throw new Error("Updater finished before acquiring the expected child lock.");
            }),
          ]);
          const deletion = outcome(parent === "task"
            ? deleteTaskForUser(user.id, task.id)
            : deleteBoardForUser(user.id, board.slug));
          operations.push(deletion);
          // The cascade holds the parent Task row and waits on the child's xid.
          // The sortOrder update's FK check needs KEY SHARE on that parent,
          // closing the cycle (confirmed by PostgreSQL's deadlock CONTEXT).
          await waitForDeletionBlock(deleterName, updaterName);
          resume.resolve();
          const [deleted, updated] = await Promise.all([deletion, update]);
          console.info("deadlock outcomes", JSON.stringify({
            parent, victim, errors: errors.map(({ side, error }) => ({ side, ...errorShape(error) })),
            deleted: deleted.status === "rejected" ? errorShape(deleted.reason) : deleted.status,
            updated: updated.status === "rejected" ? errorShape(updated.reason) : updated.status,
          }));
          expect(errors).toHaveLength(1);
          expect(errors[0].side).toBe(victim);
          expect(errors[0].error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
          expect(errors[0].error).toMatchObject({
            code: "P2034",
            meta: {
              modelName: victim === "updater" ? "Subtask" : parent === "task" ? "Task" : "Board",
              driverAdapterError: {
                name: "DriverAdapterError",
                cause: {
                  kind: "TransactionWriteConflict",
                  originalCode: "40P01",
                  originalMessage: "deadlock detected",
                },
              },
            },
          });
          expect(deleted).toEqual({ status: "fulfilled", value: undefined });
          if (updated.status === "rejected") {
            expect(updated.reason).toEqual(new Error("Subtask not found."));
          } else {
            expect(updated.value.subtasks).toEqual([
              expect.objectContaining({ id: task.subtasks[0].id, isComplete: true }),
            ]);
          }
          await expect(prisma.task.findUnique({ where: { id: task.id } })).resolves.toBeNull();
          await expect(prisma.subtask.findUnique({ where: { id: task.subtasks[0].id } })).resolves.toBeNull();
          if (parent === "board") {
            await expect(prisma.board.findUnique({ where: { id: board.id } })).resolves.toBeNull();
          }
        } finally {
          resume.resolve();
          await Promise.all(operations);
          spy.mockRestore();
          await Promise.all([updaterBase.$disconnect(), deleterBase.$disconnect()]);
        }
      });
    }
  }
});
