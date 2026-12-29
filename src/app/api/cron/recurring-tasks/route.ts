import { NextResponse } from "next/server";

import { purgeExpiredDemoUsers, rolloverDueRecurringTasks, startDueTasks } from "@/lib/data";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { rolledOverTaskIds, skippedTaskIds } = await rolloverDueRecurringTasks();

  let startedTaskIds: string[] = [];
  let startError: string | null = null;

  try {
    ({ startedTaskIds } = await startDueTasks());
  } catch (error) {
    startError = error instanceof Error ? error.message : "Unable to start due tasks.";
  }

  let purgedDemoUserCount: number | null = null;
  let purgeError: string | null = null;

  try {
    purgedDemoUserCount = await purgeExpiredDemoUsers();
  } catch (error) {
    purgeError = error instanceof Error ? error.message : "Unable to purge expired demo accounts.";
  }

  return NextResponse.json({
    startedCount: startedTaskIds.length,
    startedTaskIds,
    startError,
    purgeError,
    purgedDemoUserCount,
    rolledOverCount: rolledOverTaskIds.length,
    rolledOverTaskIds,
    skippedCount: skippedTaskIds.length,
    skippedTaskIds,
  });
}
