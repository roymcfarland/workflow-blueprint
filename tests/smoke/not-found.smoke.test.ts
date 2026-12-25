import { afterAll, beforeAll, expect, test } from "vitest";

import { startNextServer } from "./next-server";

let server: Awaited<ReturnType<typeof startNextServer>>;

beforeAll(async () => {
  server = await startNextServer();
});

afterAll(async () => {
  await server?.stop();
});

test("an unknown top-level URL returns 404 with Page not found", async () => {
  const response = await fetch(server.url("/does-not-exist"));
  expect(response.status).toBe(404);
  await expect(response.text()).resolves.toContain("Page not found");
});
