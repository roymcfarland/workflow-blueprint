import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import { checkRateLimit, parseJsonPayload, rateLimitKey, requireApiUser } from "@/lib/api";
import { setTaskFocusForUser } from "@/lib/data";
import { taskFocusSchema } from "@/lib/validators";

export async function PATCH(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const user = await requireApiUser(request);
  if (!user.ok) return user.response;
  const rateLimitResponse = await checkRateLimit({
    key: rateLimitKey(request, "tasks-focus", user.data.id), limit: 120, windowMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;
  const { taskId } = await params;
  const payload = await parseJsonPayload(request, taskFocusSchema, "Unable to update focus.");
  if (!payload.ok) return payload.response;
  try {
    await setTaskFocusForUser(user.data.id, taskId, payload.data.focused);
    revalidatePath("/dashboard");
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update focus.";
    const status = message === "Task not found." ? 404 :
      message === "Only visible In Progress tasks can be added to Focus." ? 409 : 400;
    return NextResponse.json({ message }, { status });
  }
}
