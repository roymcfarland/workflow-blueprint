// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import AppError from "@/app/(app)/error";
import RootError from "@/app/error";
import GlobalError from "@/app/global-error";

afterEach(() => {
  cleanup();
  document.querySelectorAll("iframe").forEach((frame) => frame.remove());
});

describe.each([
  { name: "app error", Component: AppError, destination: "/dashboard", mainCount: 0 },
  { name: "root error", Component: RootError, destination: "/", mainCount: 1 },
  { name: "global error", Component: GlobalError, destination: "/", mainCount: 1 },
])("$name", ({ name, Component, destination, mainCount }) => {
  function show(error: unknown, retry = vi.fn()) {
    if (name === "global error") {
      const frame = document.createElement("iframe");
      document.body.appendChild(frame);
      const doc = frame.contentDocument!;
      return { ...render(<Component error={error} retry={retry} />, { container: doc, baseElement: doc.documentElement }), doc };
    }
    return { ...render(<Component error={error} retry={retry} />), doc: document };
  }

  test(`renders ${mainCount} main landmarks`, () => {
    const view = show(new Error("private landmark error"));
    expect(view.doc.querySelectorAll("main")).toHaveLength(mainCount);
  });

  test("focuses the heading on mount", () => {
    const view = show(new Error("private focus error"));
    expect(view.doc.activeElement).toBe(view.getByRole("heading", { name: "Something went wrong" }));
    expect(view.getByText("This page could not be loaded; any work already saved is still on the server.")).toBeDefined();
  });

  test("Try again calls retry exactly once", () => {
    const retry = vi.fn();
    const view = show(new Error("private retry error"), retry);
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  test("shows only the digest and never the error message or stack", () => {
    const secret = "unique-private-route-error-8765";
    const error = Object.assign(new Error(secret), { digest: "reference-123" });
    error.stack = "unique-private-stack-4321";
    const view = show(error);
    expect(view.getByText("Reference: reference-123")).toBeDefined();
    expect(view.doc.documentElement.outerHTML).not.toContain(secret);
    expect(view.doc.documentElement.outerHTML).not.toContain(error.stack);
  });

  test.each([
    { label: "missing", error: new Error("private missing digest") },
    { label: "empty", error: Object.assign(new Error("private empty digest"), { digest: "" }) },
    { label: "non-string", error: Object.assign(new Error("private object digest"), { digest: { detail: "private digest object" } }) },
    { label: "thrown string", error: "private thrown string" },
    { label: "null", error: null },
  ])("omits a $label reference without leaking details", ({ error }) => {
    const view = show(error);
    expect(view.queryByText(/Reference:/)).toBeNull();
    expect(view.doc.body.textContent).not.toContain("private");
  });

  test("links to the recovery destination", () => {
    const view = show(new Error("private link error"));
    expect(view.getByRole("link", { name: destination === "/dashboard" ? "Back to dashboard" : "Back to home" }).getAttribute("href")).toBe(destination);
  });
});

test("global error supplies an English document and independent CSP-safe theme styles", () => {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  const view = render(<GlobalError error={new Error("private document error")} retry={vi.fn()} />, { container: doc, baseElement: doc.documentElement });
  expect(doc.documentElement.getAttribute("lang")).toBe("en");
  expect(doc.body.contains(view.getByRole("main"))).toBe(true);
  expect(doc.title).toBe("Something went wrong | Workflow Blueprint");
  const styles = doc.querySelector("style")!.textContent;
  expect(styles).toContain("color-scheme: light dark");
  expect(styles).toContain("prefers-color-scheme: dark");
  expect(styles).toContain("--background: #f7f9fd");
  expect(styles).toContain("--background: #11151d");
  expect(doc.body.querySelector("[style]")).toBeNull();
});
