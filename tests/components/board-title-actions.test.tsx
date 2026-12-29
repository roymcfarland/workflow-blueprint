// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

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

function openDeleteDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Delete Launch Plan" }));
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

describe("BoardTitleActions", () => {
  test("renders edit and delete buttons without a dialog", () => {
    render(<BoardTitleActions board={board} />);

    expect(screen.getByRole("button", { name: "Edit Launch Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Delete Launch Plan" })).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("opens the edit dialog with the current board name", () => {
    render(<BoardTitleActions board={board} />);

    openEditDialog();

    expect(screen.getByRole("dialog", { name: "Edit Launch Plan" })).toBeDefined();
    expect(screen.getByPlaceholderText("Board name").getAttribute("value")).toBe("Launch Plan");
  });

  test("keeps board dialogs scrollable within short viewports", () => {
    render(<BoardTitleActions board={board} />);

    openEditDialog();
    const dialog = screen.getByRole("dialog", { name: "Edit Launch Plan" });
    expect(dialog.className).toContain("max-h-");
    expect(dialog.className).toContain("overflow-y-auto");
  });

  test("refreshes without pushing when an edit keeps the same slug", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ board: { slug: "launch-plan" }, ok: true }));
    render(<BoardTitleActions board={board} />);

    openEditDialog();
    fireEvent.change(screen.getByPlaceholderText("Board name"), {
      target: { value: "Launch Plan Updated" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/boards/manage/launch-plan");
    expect(request.method).toBe("PATCH");
    expect(request.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(request.body as string)).toEqual({
      dashboardGroup: "PERSONAL",
      description: "",
      iconKey: "briefcase",
      name: "Launch Plan Updated",
    });
    await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(1));
    expect(navigationMock.push).not.toHaveBeenCalled();
  });

  test("pushes without refreshing when an edit changes the slug", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ board: { slug: "renamed-plan" }, ok: true }));
    render(<BoardTitleActions board={board} />);

    openEditDialog();
    fireEvent.change(screen.getByPlaceholderText("Board name"), {
      target: { value: "Renamed Plan" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(navigationMock.push).toHaveBeenCalledWith("/boards/renamed-plan"),
    );
    expect(navigationMock.refresh).not.toHaveBeenCalled();
  });

  test("keeps the edit dialog open and avoids navigation when an edit fails", async () => {
    fetchMock.mockResolvedValueOnce(
      apiResponse({ message: "A board with that name already exists." }, 409),
    );
    render(<BoardTitleActions board={board} />);

    openEditDialog();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("A board with that name already exists.")).toBeDefined();
    expect(screen.getByRole("dialog", { name: "Edit Launch Plan" })).toBeDefined();
    expect(navigationMock.push).not.toHaveBeenCalled();
    expect(navigationMock.refresh).not.toHaveBeenCalled();
  });

  test("uses the update fallback when an edit failure has no message", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));
    render(<BoardTitleActions board={board} />);

    openEditDialog();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Unable to update board.")).toBeDefined();
    expect(screen.getByRole("dialog", { name: "Edit Launch Plan" })).toBeDefined();
  });

  test("submits selected icon and accent color and falls back to the current slug", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    render(<BoardTitleActions board={board} />);

    openEditDialog();
    const calendarIcon = screen.getByTitle("Calendar");
    const accentColor = screen.getAllByRole("button", { name: /Accent color/ })[0];
    fireEvent.click(calendarIcon);
    fireEvent.click(accentColor);

    expect(calendarIcon.className).toContain("border-brand");
    expect(accentColor.getAttribute("aria-pressed")).toBe("true");
    expect(accentColor.className).toContain("border-text-primary");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(request.body as string)).toEqual({
      dashboardGroup: "PERSONAL",
      description: "",
      accentColor: accentColor.getAttribute("title"),
      iconKey: "calendar",
      name: "Launch Plan",
    });
    await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(1));
    expect(navigationMock.push).not.toHaveBeenCalled();
  });

  test("deletes the board, returns to the dashboard, and refreshes", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    render(<BoardTitleActions board={board} />);

    openDeleteDialog();
    expect(screen.getByText("Launch Plan")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Delete Board" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/boards/manage/launch-plan", { method: "DELETE" });
    await waitFor(() => expect(navigationMock.push).toHaveBeenCalledWith("/dashboard"));
    expect(navigationMock.refresh).toHaveBeenCalledTimes(1);
  });

  test("keeps the delete dialog open and avoids navigation when deletion fails", async () => {
    fetchMock.mockResolvedValueOnce(
      apiResponse({ message: "A board with that name already exists." }, 409),
    );
    render(<BoardTitleActions board={board} />);

    openDeleteDialog();
    fireEvent.click(screen.getByRole("button", { name: "Delete Board" }));

    expect(await screen.findByText("A board with that name already exists.")).toBeDefined();
    expect(screen.getByRole("dialog", { name: "Delete Launch Plan" })).toBeDefined();
    expect(navigationMock.push).not.toHaveBeenCalled();
    expect(navigationMock.refresh).not.toHaveBeenCalled();
  });

  test("uses the delete fallback when a deletion failure has no message", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));
    render(<BoardTitleActions board={board} />);

    openDeleteDialog();
    fireEvent.click(screen.getByRole("button", { name: "Delete Board" }));

    expect(await screen.findByText("Unable to delete board.")).toBeDefined();
    expect(screen.getByRole("dialog", { name: "Delete Launch Plan" })).toBeDefined();
  });

  test("closes an open dialog when Escape is pressed", () => {
    render(<BoardTitleActions board={board} />);

    openEditDialog();
    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("keeps an open dialog when a non-Escape key is pressed", () => {
    render(<BoardTitleActions board={board} />);

    openEditDialog();
    fireEvent.keyDown(window, { key: "a" });

    expect(screen.getByRole("dialog", { name: "Edit Launch Plan" })).toBeDefined();
  });

  test("keeps dialogs open for inner clicks and closes them from backdrop clicks", () => {
    render(<BoardTitleActions board={board} />);

    openDeleteDialog();
    const dialog = screen.getByRole("dialog", { name: "Delete Launch Plan" });
    fireEvent.click(screen.getByRole("heading", { name: "Delete board" }));

    expect(screen.getByRole("dialog", { name: "Delete Launch Plan" })).toBeDefined();
    fireEvent.click(dialog.parentElement!);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("shows a success toast after editing a board", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ board: { slug: "launch-plan" }, ok: true }));
    render(
      <ToastProvider>
        <BoardTitleActions board={board} />
      </ToastProvider>,
    );

    openEditDialog();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Board updated.")).toBeDefined();
  });

  test("shows a success toast after deleting a board", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    render(
      <ToastProvider>
        <BoardTitleActions board={board} />
      </ToastProvider>,
    );

    openDeleteDialog();
    fireEvent.click(screen.getByRole("button", { name: "Delete Board" }));

    expect(await screen.findByText("Board deleted.")).toBeDefined();
  });
});

describe("board edit description", () => {
  test.each(["Updated context", ""])("starts with the current description and sends the edited value (%j)", async (description) => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    render(<BoardTitleActions board={{ ...board, description: "Existing context" }} />);
    openEditDialog();
    const field = screen.getByRole("textbox", { name: "Description (optional)" }) as HTMLTextAreaElement;
    expect(field.tagName).toBe("TEXTAREA");
    expect(field.maxLength).toBe(200);
    expect(field.value).toBe("Existing context");
    fireEvent.change(field, { target: { value: description } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(navigationMock.refresh).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ dashboardGroup: "PERSONAL", name: board.name, iconKey: board.iconKey, description });
  });

  test("retains the edited description after a failed save", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ message: "Try again" }, 400));
    render(<BoardTitleActions board={{ ...board, description: "Existing context" }} />);
    openEditDialog();
    const field = screen.getByRole("textbox", { name: "Description (optional)" }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Try again")).toBeDefined();
    expect(field.value).toBe("Keep this draft");
  });
});

describe("device draft cleanup on board deletion", () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); localStorage.clear(); });
  test.each([200, 500, "offline"] as const)("deletion %s removes only this board's copy, and only on success", async (status) => {
    localStorage.setItem("wb.note-draft.board-launch", JSON.stringify({ draft: "Draft", base: "" }));
    localStorage.setItem("wb.note-draft.other-board", JSON.stringify({ draft: "Other", base: "" }));
    if (status === "offline") fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    else fetchMock.mockResolvedValueOnce(apiResponse({ message: "Delete failed" }, status));
    render(<BoardTitleActions board={board} />);
    openDeleteDialog();
    fireEvent.click(screen.getByRole("button", { name: "Delete Board" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(localStorage.getItem("wb.note-draft.board-launch") === null).toBe(status === 200);
    expect(localStorage.getItem("wb.note-draft.other-board")).not.toBeNull();
    expect(navigationMock.push).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });
});

test.each([undefined, "PERSONAL", "WORK"] as const)("preselects Dashboard group %s and sends a changed group", async (dashboardGroup) => {
  fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
  render(<BoardTitleActions board={{ ...board, dashboardGroup }} />);
  openEditDialog();
  const initial = dashboardGroup === "WORK" ? "Work" : "Personal";
  const next = dashboardGroup === "WORK" ? "Personal" : "Work";
  expect(screen.getByText("Dashboard group")).toBeDefined();
  expect(screen.getByRole("button", { name: initial, pressed: true })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: next, pressed: false }));
  expect(screen.getByRole("button", { name: next, pressed: true })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock.mock.calls[0][0]).toBe("/api/boards/manage/launch-plan");
  expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: board.name, iconKey: board.iconKey, description: "", dashboardGroup: next.toUpperCase() });
});
