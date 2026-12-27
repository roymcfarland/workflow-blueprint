export const OFFLINE_MESSAGE =
  "You appear to be offline. That change was not saved. Check your connection and try again.";
export const UNREACHABLE_MESSAGE =
  "Could not reach the server. That change was not saved. Check your connection and try again.";
export const SIGNED_OUT_MESSAGE =
  "You have been signed out. That change was not saved. Sign in again in another tab, then retry here.";

export class RequestFailure extends Error {
  constructor(public readonly kind: "offline" | "unreachable" | "signed-out", cause?: unknown) {
    super(
      kind === "offline" ? OFFLINE_MESSAGE : kind === "unreachable" ? UNREACHABLE_MESSAGE : SIGNED_OUT_MESSAGE,
      { cause },
    );
    this.name = "RequestFailure";
  }
}

export function isRequestFailure(error: unknown): error is RequestFailure {
  return error instanceof RequestFailure;
}

export async function appFetch(
  input: Parameters<typeof globalThis.fetch>[0],
  init?: Parameters<typeof globalThis.fetch>[1],
  { signedOutOn401 = true }: { signedOutOn401?: boolean } = {},
): Promise<Response> {
  let response: Response;
  try {
    response = await (arguments.length < 2
      ? globalThis.fetch(input)
      : globalThis.fetch(input, init));
  } catch (error) {
    if (error instanceof TypeError) {
      throw new RequestFailure(
        typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "unreachable",
        error,
      );
    }
    throw error;
  }

  if (response.status === 401 && signedOutOn401) {
    throw new RequestFailure("signed-out");
  }
  return response;
}
