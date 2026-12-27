import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import { checkRateLimit, parseJsonPayload, rateLimitKey, requireApiUser } from "@/lib/api";
import { updateBoardNote } from "@/lib/data";
import { noteSchema } from "@/lib/validators";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const user = await requireApiUser(request);

  if (!user.ok) {
    return user.response;
  }

  const rateLimitResponse = await checkRateLimit({
    key: rateLimitKey(request, "board-note", user.data.id),
    limit: 60,
    windowMs: 60_000,
  });

  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const { slug } = await params;
  const payload = await parseJsonPayload(request, noteSchema, "Unable to save notes.");

  if (!payload.ok) {
    return payload.response;
  }

  try {
    const conflict = await updateBoardNote(user.data.id, slug, payload.data.content, payload.data.base);

    if (conflict) {
      return NextResponse.json(
        { message: "These notes changed elsewhere.", content: conflict.content },
        { status: 409 },
      );
    }

    revalidatePath(`/boards/${slug}`);

    return NextResponse.json({ ok: true });
  } catch (error) {
    /* v8 ignore next */
    return NextResponse.json(
      { message: error instanceof Error ? error.message : "Unable to save notes." },
      { status: 400 },
    );
  }
}
