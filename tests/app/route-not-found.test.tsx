// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { connection } from "next/server";

import AppNotFound from "@/app/(app)/not-found";
import NotFound, { metadata } from "@/app/not-found";

vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe.each([
  { name: "app not found", Component: AppNotFound, destination: "/dashboard", link: "Back to dashboard", mainCount: 0 },
  { name: "root not found", Component: NotFound, destination: "/", link: "Back to home", mainCount: 1 },
])("$name", ({ Component, destination, link, mainCount }) => {
  test(`renders ${mainCount} main landmarks`, async () => {
    const view = render(await Component());
    expect(view.container.querySelectorAll("main")).toHaveLength(mainCount);
  });

  test("explains the missing page and links to recovery", async () => {
    render(await Component());
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeDefined();
    expect(screen.getByText("This board or page may have been deleted, or the link may be incorrect.")).toBeDefined();
    expect(screen.getByRole("link", { name: link }).getAttribute("href")).toBe(destination);
  });
});

test("root not found sets its title and prevents indexing", () => {
  expect(metadata).toEqual({ title: "Page not found", robots: { index: false } });
});

test("root not found waits for a request so framework scripts receive the CSP nonce", async () => {
  await NotFound();
  expect(connection).toHaveBeenCalledTimes(1);
});
