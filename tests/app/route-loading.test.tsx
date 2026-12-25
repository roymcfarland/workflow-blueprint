// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import Loading from "@/app/(app)/loading";

afterEach(cleanup);

test("loading exposes one named status and hides every skeleton block from assistive technology", () => {
  render(<Loading />);
  const status = screen.getByRole("status", { name: "Loading" });
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(status.classList.contains("route-loading")).toBe(true);
  expect(status.children).toHaveLength(2);
  for (const group of status.children) {
    expect(group.getAttribute("aria-hidden")).toBe("true");
  }
  const blocks = status.querySelectorAll(".bg-line-soft");
  expect(blocks).toHaveLength(6);
  for (const block of blocks) {
    expect(block.closest('[aria-hidden="true"]')).not.toBeNull();
  }
});

test("loading fades in after 150ms and disables animation for reduced motion", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  expect(css).toMatch(/\.route-loading\s*\{\s*opacity: 0;\s*animation: route-loading-appear 150ms ease-out 150ms forwards;/);
  expect(css).toMatch(/@keyframes route-loading-appear\s*\{\s*to\s*\{\s*opacity: 1;/);
  expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.route-loading\s*\{\s*opacity: 1;\s*animation: none;/);
});
