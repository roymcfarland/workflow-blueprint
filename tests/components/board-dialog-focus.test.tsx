// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { BoardTitleActions } from "@/components/board-title-actions";
import { ToastProvider } from "@/components/providers/toast-provider";

const navigationMock = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: navigationMock.push,
    refresh: navigationMock.refresh,
  }),
}));

const board = {
  id: "board-launch",
  accentColor: null,
  iconKey: "briefcase",
  name: "Launch Plan",
  slug: "launch-plan",
};

let fetchMock: ReturnType<typeof vi.fn>;

function apiResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

function openEditDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Edit Launch Plan" }));
}

beforeEach(() => {
  fetchMock = vi.fn();
  navigationMock.push.mockReset();
  navigationMock.refresh.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});


test.each(["edit", "delete"])("%s dialog traps focus and restores opener and background on Escape", (kind) => {
  const { container } = render(<BoardTitleActions board={board} />);
  const opener = screen.getByRole("button", { name: `${kind === "edit" ? "Edit" : "Delete"} Launch Plan` });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog");
  const first = screen.getByRole("button", { name: "Close" });
  const last = screen.getByRole("button", { name: "Cancel" });
  expect(document.activeElement).toBe(kind === "edit" ? screen.getByPlaceholderText("Board name") : first);
  expect(document.body.style.overflow).toBe("hidden");
  expect(container.inert).toBe(true);
  expect(dialog.className).toContain("100dvh");
  first.focus();
  fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(last);
  fireEvent.keyDown(last, { key: "Tab" });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: "Escape" });
  expect(document.activeElement).toBe(opener);
  expect(document.body.style.overflow).toBe("");
  expect(container.inert).toBeFalsy();
});

test.each(["backdrop", "cancel", "save"])("board dialog returns focus when closed by %s", async (route) => {
  fetchMock.mockResolvedValue(apiResponse({ board: { slug: board.slug } }));
  render(<ToastProvider><BoardTitleActions board={board} /></ToastProvider>);
  const opener = screen.getByRole("button", { name: "Edit Launch Plan" });
  opener.focus();
  openEditDialog();
  if (route === "backdrop") fireEvent.click(screen.getByRole("dialog").parentElement!);
  else fireEvent.click(screen.getByRole("button", { name: route === "cancel" ? "Cancel" : "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(opener);
});
