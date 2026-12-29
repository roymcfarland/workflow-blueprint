// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { UserRole } from "@/generated/prisma/client";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AppShell } from "@/components/app-shell";
import type { BoardNavItem } from "@/lib/data";


const navigationMock = vi.hoisted(() => ({
  pathname: "/dashboard",
  push: vi.fn(),
  refresh: vi.fn(),
  setTheme: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navigationMock.pathname,
  useRouter: () => ({
    push: navigationMock.push,
    refresh: navigationMock.refresh,
  }),
}));

vi.mock("@/components/providers/theme-provider", () => ({
  useBlueprintTheme: () => ({
    setTheme: navigationMock.setTheme,
  }),
}));

const boards: BoardNavItem[] = [
  { iconKey: "briefcase", name: "Launch Plan", slug: "launch-plan" },
  { iconKey: "calendar", name: "Release Plan", slug: "release-plan" },
];

const user = {
  id: "user-1",
  avatarLabel: null,
  email: "alex@example.test",
  isDemo: false,
  name: "Alex Blueprint",
  role: "USER" as UserRole,
  themePreference: "day" as const,
  timeZone: "UTC" as string | null,
};


function renderShell(shellUser = user, shellBoards = boards) {
  return render(
    <AppShell boards={shellBoards} user={shellUser}>
      <div>Shell content</div>
    </AppShell>,
  );
}

beforeEach(() => {
  localStorage.clear();
  navigationMock.pathname = "/dashboard";
  navigationMock.push.mockReset();
  navigationMock.refresh.mockReset();
  navigationMock.setTheme.mockReset();
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1280,
    writable: true,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});


test("account menu focuses and navigates every action, closes on Escape, Tab, and outside click or tap", () => {
  renderShell();
  const trigger = screen.getByRole("button", { name: "Account menu" });
  expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  trigger.focus();
  fireEvent.click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  const first = screen.getByRole("button", { name: "Day" });
  const last = screen.getByRole("menuitem", { name: "Sign out" });
  expect(document.activeElement).toBe(first);
  expect(first.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "Night" }).getAttribute("aria-pressed")).toBe("false");
  for (const [key, expected] of [["ArrowUp", last], ["ArrowDown", first], ["End", last], ["Home", first], ["ArrowDown", screen.getByRole("button", { name: "Night" })]] as const) {
    fireEvent.keyDown(document.activeElement!, { key });
    expect(document.activeElement).toBe(expected);
  }
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(trigger);
  fireEvent.keyDown(screen.getByRole("button", { name: "Day" }), { key: "Tab" });
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByText("Shell content"));
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
});

test("theme pills remain operable and expose the selected state", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));
  renderShell();
  fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
  const night = screen.getByRole("button", { name: "Night" });
  fireEvent.click(night);
  await waitFor(() => expect(night.getAttribute("aria-pressed")).toBe("true"));
  expect(screen.getByRole("button", { name: "Day" }).getAttribute("aria-pressed")).toBe("false");
  expect(navigationMock.setTheme).toHaveBeenCalledWith("night");
  vi.unstubAllGlobals();
});

test("closed mobile drawer is inert, follows the breakpoint, and Escape returns to the hamburger after closing only the menu first", () => {
  window.innerWidth = 375;
  const { container } = renderShell();
  const drawer = container.querySelector("aside")!.parentElement!;
  expect(drawer.inert).toBe(true);
  const trigger = screen.getByRole("button", { name: "Open mobile navigation" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(drawer.inert).toBe(false);
  const menuTrigger = screen.getByRole("button", { name: "Account menu" });
  fireEvent.click(menuTrigger);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getByRole("button", { name: "Close navigation" })).toBeDefined();
  expect(document.activeElement).toBe(menuTrigger);
  fireEvent.keyDown(menuTrigger, { key: "Escape" });
  expect(drawer.inert).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open mobile navigation" }));
  window.innerWidth = 1024;
  fireEvent(window, new Event("resize"));
  expect(drawer.inert).toBe(false);
  window.innerWidth = 375;
  fireEvent(window, new Event("resize"));
  expect(drawer.inert).toBe(true);
});

test.each(["/dashboard", "/boards/launch-plan", "/boards/launch-plan/tasks"])("only the active sidebar route has aria-current for %s", (pathname) => {
  navigationMock.pathname = pathname;
  renderShell();
  const active = screen.getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page");
  expect(active).toHaveLength(1);
  expect(active[0]).toBe(screen.getByRole("link", { name: pathname === "/dashboard" ? "Dashboard" : "Launch Plan" }));
});
