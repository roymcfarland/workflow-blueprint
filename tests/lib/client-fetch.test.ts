import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";

import {
  appFetch,
  isRequestFailure,
  OFFLINE_MESSAGE,
  RequestFailure,
  SIGNED_OUT_MESSAGE,
  UNREACHABLE_MESSAGE,
} from "@/lib/client-fetch";

afterEach(() => vi.unstubAllGlobals());

test("maps TypeError to a recognizable offline error with the original cause", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  const original = new TypeError("Failed to fetch");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(original));
  const error = await appFetch("/api/tasks").catch((error: unknown) => error);
  expect(error).toBeInstanceOf(RequestFailure);
  expect(error).toMatchObject({ kind: "offline", message: OFFLINE_MESSAGE, cause: original });
  expect(isRequestFailure(error)).toBe(true);
});

test.each([true, undefined])("maps TypeError to unreachable with the original cause when onLine is %s", async (onLine) => {
  vi.stubGlobal("navigator", { onLine });
  const original = new TypeError("Failed to fetch");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(original));
  await expect(appFetch("/api/tasks")).rejects.toMatchObject({
    kind: "unreachable", message: UNREACHABLE_MESSAGE, cause: original,
  });
});

test("maps TypeError to unreachable when navigator is undefined", async () => {
  vi.stubGlobal("navigator", undefined);
  const original = new TypeError("Failed to fetch");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(original));
  await expect(appFetch("/api/tasks")).rejects.toMatchObject({
    kind: "unreachable", message: UNREACHABLE_MESSAGE, cause: original,
  });
});

test("keeps the exact unreachable message", () => {
  expect(UNREACHABLE_MESSAGE).toBe("Could not reach the server. That change was not saved. Check your connection and try again.");
});

test.each([
  ["string", "network down"],
  ["plain Error", new Error("Existing failure")],
  ["AbortError", new DOMException("Cancelled", "AbortError")],
])("preserves %s rejections by identity", async (_, original) => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(original));
  await expect(appFetch("/api/tasks")).rejects.toBe(original);
  expect(isRequestFailure(original)).toBe(false);
});

test("maps 401 to a recognizable signed-out error without reading the response", async () => {
  const response = new Response("do not consume", { status: 401 });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  await expect(appFetch("/api/tasks")).rejects.toMatchObject({
    kind: "signed-out", message: SIGNED_OUT_MESSAGE,
  });
  expect(response.bodyUsed).toBe(false);
});

test("honors signedOutOn401 false and preserves the response", async () => {
  const response = new Response(null, { status: 401 });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  expect(await appFetch("/api/auth/sign-in", undefined, { signedOutOn401: false })).toBe(response);
});

test.each([200, 400, 403, 429, 500])("returns %s responses by identity without consuming the body", async (status) => {
  const response = new Response("untouched", { status });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  expect(await appFetch("/api/tasks", undefined, {})).toBe(response);
  expect(response.bodyUsed).toBe(false);
});

test("reads globalThis.fetch at call time, including after import and replacement", async () => {
  const first = new Response();
  const second = new Response();
  const firstFetch = vi.fn().mockResolvedValue(first);
  vi.stubGlobal("fetch", firstFetch);
  expect(await appFetch("/first")).toBe(first);
  const secondFetch = vi.fn().mockResolvedValue(second);
  vi.stubGlobal("fetch", secondFetch);
  expect(await appFetch("/second")).toBe(second);
  expect(firstFetch).toHaveBeenCalledExactlyOnceWith("/first");
  expect(secondFetch).toHaveBeenCalledExactlyOnceWith("/second");
});

test("forwards an explicitly undefined init while omitting helper options", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", fetchMock);
  await appFetch("/api/tasks", undefined, { signedOutOn401: false });
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/tasks", undefined);
});

test.each(["https://example.test/api", new URL("https://example.test/api"), new Request("https://example.test/api")])(
  "forwards input and init unchanged: %s", async (input) => {
    const init = { method: "PATCH", body: "draft", signal: new AbortController().signal };
    const fetchMock = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", fetchMock);
    await appFetch(input, init);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(input);
    expect(fetchMock.mock.calls[0][1]).toBe(init);
  },
);

test.each([null, undefined, {}, new Error(OFFLINE_MESSAGE), { kind: "offline", message: OFFLINE_MESSAGE }])(
  "does not recognize unrelated values as RequestFailure: %s", (value) => {
    expect(isRequestFailure(value)).toBe(false);
  },
);

test("every component request uses appFetch instead of bare fetch", () => {
  function bareFetchFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return bareFetchFiles(path);
      return /\.[cm]?[jt]sx?$/.test(path) && /\bfetch\s*\(/.test(readFileSync(path, "utf8")) ? [path] : [];
    });
  }
  expect(bareFetchFiles(join(process.cwd(), "src/components"))).toEqual([]);
});
