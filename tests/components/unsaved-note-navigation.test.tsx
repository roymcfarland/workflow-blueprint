// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AppShell } from "@/components/app-shell";
import { BoardWorkspace } from "@/components/board-workspace";
import type { BoardSnapshot } from "@/lib/data";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), setTheme: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/boards/alpha", useRouter: () => navigation }));
vi.mock("@/components/providers/theme-provider", () => ({ useBlueprintTheme: () => navigation }));
// Model Link's documented client-navigation boundary, including modified clicks.
vi.mock("next/link", () => ({
  default: ({ children, href, onNavigate, onClick, ...props }: {
    children: ReactNode; href: string; onNavigate?: (event: { preventDefault: () => void }) => void;
  } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} href={href} onClick={(event) => {
      onClick?.(event);
      if (!event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        onNavigate?.(event);
        if (!event.defaultPrevented) navigation.push(href);
      }
      event.preventDefault();
    }}>{children}</a>
  ),
}));

const board: BoardSnapshot = {
  id: "board-alpha", slug: "alpha", name: "Alpha", description: null,
  iconKey: "briefcase", noteContent: "", tasks: [],
};
const user = {
  avatarLabel: null, email: "alex@example.test", isDemo: false,
  name: "Alex Test", role: "ADMIN" as const, themePreference: "day" as const,
};
const placeholder = "Drop links, decisions, and follow-ups here. Saved automatically.";
const warning = "Your notes on this board have not been saved. Leave anyway?";
let fetchMock: ReturnType<typeof vi.fn>;

function response(status = 200, message = "Unable to save notes.") {
  return new Response(JSON.stringify({ message }), { status });
}
function deferred() {
  let resolve!: (value: Response) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<Response>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function advance(ms: number) { await act(() => vi.advanceTimersByTimeAsync(ms)); }
function beforeUnload() {
  const event = new Event("beforeunload", { cancelable: true });
  fireEvent(window, event);
  return event.defaultPrevented;
}
async function workspace() {
  const result = render(<AppShell boards={[{ name: "Alpha", slug: "alpha", iconKey: "briefcase" }]} user={user}>
    <BoardWorkspace board={board} />
  </AppShell>);
  await advance(0);
  fireEvent.click(screen.getByRole("button", { name: "Show notes" }));
  return result;
}
function edit(content = "Current draft") {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: content } });
}
function noteStatus() {
  return within(screen.getByRole("heading", { name: "Notes" }).parentElement!.parentElement!).getByRole("status");
}
async function failSave(content = "Current draft") {
  fetchMock.mockResolvedValueOnce(response(500));
  edit(content);
  await advance(800);
  expect(noteStatus().textContent).toBe("Not saved. Unable to save notes.");
}
function account() { fireEvent.click(screen.getByRole("button", { name: "Account menu" })); }

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
  fetchMock = vi.fn().mockImplementation(() => Promise.resolve(response()));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(window, "confirm").mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

test("Not saved survives the previous success's 1600 ms reset and stays until success", async () => {
  await workspace();
  edit("First saved note");
  await advance(800);
  expect(noteStatus().textContent).toBe("Saved");
  await failSave();
  await advance(1600);
  expect(noteStatus().textContent).toBe("Not saved. Unable to save notes.");
  expect(beforeUnload()).toBe(true);
  fireEvent(window, new Event("online"));
  await advance(0);
  expect(noteStatus().textContent).toBe("Saved");
  expect(beforeUnload()).toBe(false);
});

test("restoring the last saved note after failure clears the error without a request", async () => {
  await workspace();
  edit("Last saved note");
  await advance(800);
  expect(noteStatus().textContent).toBe("Saved");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await failSave();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  edit("Last saved note");
  const panel = within(screen.getByRole("heading", { name: "Notes" }).parentElement!.parentElement!);
  expect(panel.queryByRole("status")).toBeNull();
  expect(panel.queryByText(/Not saved\./)).toBeNull();
  await advance(1600);
  fireEvent(window, new Event("online"));
  fireEvent(document, new Event("visibilitychange"));
  fireEvent(window, new Event("pagehide"));
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(panel.queryByRole("status")).toBeNull();
});

test("restoring saved text after failure removes sidebar, sign-out and unload warnings", async () => {
  await workspace();
  await failSave();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  edit("");
  await advance(800);
  expect(beforeUnload()).toBe(false);
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
  expect(window.confirm).not.toHaveBeenCalled();
  expect(navigation.push).toHaveBeenCalledExactlyOnceWith("/dashboard");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  account();
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await advance(0);
  expect(window.confirm).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1]).toEqual(["/api/auth/sign-out", { method: "POST" }]);
  expect(navigation.push).toHaveBeenLastCalledWith("/");
});

test("another failed edit after restoring saved text brings the error and warnings back", async () => {
  await workspace();
  await failSave();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  edit("");
  await advance(1600);
  expect(beforeUnload()).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockResolvedValueOnce(response(500, "Second save failure."));
  edit("Another unsaved draft");
  await advance(799);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1]).toEqual(["/api/boards/alpha/note", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ content: "Another unsaved draft" }),
  })]);
  expect(noteStatus().textContent).toBe("Not saved. Second save failure.");
  expect(beforeUnload()).toBe(true);
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
  expect(window.confirm).toHaveBeenCalledExactlyOnceWith(warning);
  account();
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  expect(window.confirm).toHaveBeenCalledTimes(2);
  expect(navigation.push).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("restoring saved text leaves the status alone while a pagehide flush is pending", async () => {
  await workspace();
  await failSave();
  const flush = deferred();
  fetchMock.mockImplementationOnce(() => flush.promise);
  fireEvent(window, new Event("pagehide"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  edit("");
  await advance(800);
  expect(noteStatus().textContent).toBe("Not saved. Unable to save notes.");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => { flush.resolve(response()); await flush.promise; });
  expect(noteStatus().textContent).toBe("Saving…");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("debounce and pending saves never warn or attach beforeunload", async () => {
  const add = vi.spyOn(window, "addEventListener");
  const pending = deferred();
  fetchMock.mockImplementationOnce(() => pending.promise);
  await workspace();
  edit();
  expect(beforeUnload()).toBe(false);
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
  expect(window.confirm).not.toHaveBeenCalled();
  await advance(800);
  expect(beforeUnload()).toBe(false);
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
  expect(window.confirm).not.toHaveBeenCalled();
  expect(add.mock.calls.filter(([name]) => name === "beforeunload")).toHaveLength(0);
  await act(async () => { pending.resolve(response()); await pending.promise; });
  expect(noteStatus().textContent).toBe("Saved");
});

test("online retries once with the current draft, including repeated events while pending", async () => {
  await workspace();
  await failSave();
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  act(() => {
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
  });
  fireEvent(window, new Event("online"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1]).toEqual(["/api/boards/alpha/note", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ content: "Current draft" }),
  })]);
  expect(noteStatus().textContent).toBe("Not saved. Unable to save notes.");
  await act(async () => { retry.resolve(response()); await retry.promise; });
  expect(noteStatus().textContent).toBe("Saved");
  expect(beforeUnload()).toBe(false);
  fireEvent(window, new Event("online"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("visibility retries only when visible and shares the online in-flight guard", async () => {
  await workspace();
  await failSave();
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => { retry.resolve(response()); await retry.promise; });
  expect(noteStatus().textContent).toBe("Saved");
});

test("an edit during retry waits for it and saves the newer draft last", async () => {
  await workspace();
  await failSave();
  const retry = deferred();
  const latest = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise).mockImplementationOnce(() => latest.promise);
  fireEvent(window, new Event("online"));
  edit("Newer draft during retry");
  await advance(800);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => { retry.resolve(response()); await retry.promise; });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ content: "Newer draft during retry" }));
  expect(noteStatus().textContent).toBe("Saving…");
  await act(async () => { latest.resolve(response()); await latest.promise; });
  expect(noteStatus().textContent).toBe("Saved");
  expect((screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement).value).toBe("Newer draft during retry");
  expect(beforeUnload()).toBe(false);
});

test.each(["Workflow Blueprint home", "Dashboard", "Alpha", "Profile", "Invitations", "API tokens"])(
  "%s guards client navigation: Cancel preserves the draft, OK proceeds", async (name) => {
    await workspace();
    await failSave();
    if (["Profile", "Invitations", "API tokens"].includes(name)) account();
    fireEvent.click(screen.getByRole(name === "Profile" || name === "Invitations" || name === "API tokens" ? "menuitem" : "link", { name }));
    expect(window.confirm).toHaveBeenCalledExactlyOnceWith(warning);
    expect(navigation.push).not.toHaveBeenCalled();
    expect((screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement).value).toBe("Current draft");
    vi.mocked(window.confirm).mockReturnValue(true);
    if (["Profile", "Invitations", "API tokens"].includes(name)) account();
    fireEvent.click(screen.getByRole(name === "Profile" || name === "Invitations" || name === "API tokens" ? "menuitem" : "link", { name }));
    expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(navigation.push).toHaveBeenCalledOnce();
  },
);

test.each(["metaKey", "ctrlKey", "shiftKey", "altKey"])("%s clicks do not ask to leave", async (modifier) => {
  await workspace();
  await failSave();
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }), { [modifier]: true });
  expect(window.confirm).not.toHaveBeenCalled();
});

test("sign-out guards before the request: Cancel preserves the draft, OK signs out", async () => {
  await workspace();
  await failSave();
  account();
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  expect(window.confirm).toHaveBeenCalledExactlyOnceWith(warning);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(navigation.push).not.toHaveBeenCalled();
  expect((screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement).value).toBe("Current draft");
  vi.mocked(window.confirm).mockReturnValue(true);
  account();
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await advance(0);
  expect(fetchMock.mock.calls[1]).toEqual(["/api/auth/sign-out", { method: "POST" }]);
  expect(navigation.push).toHaveBeenCalledExactlyOnceWith("/");
  expect(navigation.refresh).toHaveBeenCalledOnce();
});

test("saved notes never prompt for links or sign-out", async () => {
  await workspace();
  edit();
  await advance(800);
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
  account();
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await advance(0);
  expect(window.confirm).not.toHaveBeenCalled();
});

test("beforeunload is attached only while unsaved and removed on success and unmount", async () => {
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  const { unmount } = await workspace();
  expect(beforeUnload()).toBe(false);
  await failSave();
  expect(beforeUnload()).toBe(true);
  fireEvent(window, new Event("online"));
  await advance(0);
  expect(beforeUnload()).toBe(false);
  expect(remove.mock.calls.filter(([name]) => name === "beforeunload")).toHaveLength(1);
  await failSave("Another failed draft");
  unmount();
  expect(beforeUnload()).toBe(false);
  const unloadAdds = add.mock.calls.filter(([name]) => name === "beforeunload");
  for (const [, handler] of unloadAdds) expect(remove).toHaveBeenCalledWith("beforeunload", handler);
  fireEvent(window, new Event("online"));
});

test.each([false, true])("edits during a %s retry failure keep the debounce and latest draft", async (network) => {
  await workspace();
  await failSave();
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  fireEvent(window, new Event("online"));
  edit("Newer draft after failure");
  await act(async () => {
    if (network) retry.reject(new TypeError("offline"));
    else retry.resolve(response(500));
    await retry.promise.catch(() => {});
  });
  expect(beforeUnload()).toBe(false);
  expect(noteStatus().textContent).toMatch(/^Not saved\. /);
  await advance(799);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ content: "Newer draft after failure" }));
  expect(noteStatus().textContent).toBe("Saved");
});

test("reverting to the saved text during retry still saves that newer draft last", async () => {
  await workspace();
  await failSave();
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  fireEvent(window, new Event("online"));
  edit("");
  await advance(800);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => { retry.resolve(response()); await retry.promise; });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ content: "" }));
  expect((screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement).value).toBe("");
  expect(noteStatus().textContent).toBe("Saved");
});

test.each([200, 500])("an aborted retry's late %s response cannot replace the pagehide flush", async (status) => {
  await workspace();
  await failSave();
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  fireEvent(window, new Event("online"));
  edit("Latest pagehide draft");
  fireEvent(window, new Event("pagehide"));
  expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
  expect(fetchMock.mock.calls[2][1]).toMatchObject({
    keepalive: true, body: JSON.stringify({ content: "Latest pagehide draft" }),
  });
  await advance(0);
  expect(noteStatus().textContent).toBe("Saved");
  await act(async () => { retry.resolve(response(status, "Stale failure")); await retry.promise; });
  expect(noteStatus().textContent).toBe("Saved");
  expect(beforeUnload()).toBe(false);
});

test("retry listeners and controller are cleaned up on unmount", async () => {
  const { unmount } = await workspace();
  await failSave();
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  fireEvent(window, new Event("online"));
  unmount();
  const calls = fetchMock.mock.calls.length;
  expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
  fireEvent(window, new Event("online"));
  fireEvent(document, new Event("visibilitychange"));
  expect(fetchMock).toHaveBeenCalledTimes(calls);
  expect(beforeUnload()).toBe(false);
  await act(async () => { retry.reject(new Error("aborted")); await retry.promise.catch(() => {}); });
});

test("a pending pagehide flush defers event retries until it settles", async () => {
  await workspace();
  await failSave();
  const flush = deferred();
  fetchMock.mockImplementationOnce(() => flush.promise);
  fireEvent(window, new Event("pagehide"));
  fireEvent(window, new Event("online"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => { flush.resolve(response()); await flush.promise; });
  expect(noteStatus().textContent).toBe("Saved");
  expect(beforeUnload()).toBe(false);
});

test("a draft superseded while waiting for retry is never sent", async () => {
  await workspace();
  await failSave();
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  fireEvent(window, new Event("online"));
  edit("Superseded queued draft");
  await advance(800);
  edit("Latest queued draft");
  await advance(800);
  await act(async () => { retry.resolve(response()); await retry.promise; });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ content: "Latest queued draft" }));
  expect(noteStatus().textContent).toBe("Saved");
});

test.each([false, true])("a pagehide save's status reset preserves a newer failure: %s", async (newFailure) => {
  await workspace();
  await failSave();
  fireEvent(window, new Event("pagehide"));
  await advance(0);
  expect(noteStatus().textContent).toBe("Saved");
  if (newFailure) {
    await failSave("New failure after pagehide");
    await advance(800);
    expect(noteStatus().textContent).toBe("Not saved. Unable to save notes.");
    expect(beforeUnload()).toBe(true);
  } else {
    await advance(1600);
    expect(within(screen.getByRole("heading", { name: "Notes" }).parentElement!.parentElement!).queryByRole("status")).toBeNull();
  }
});

test.each([200, 500, "offline"] as const)("sign-out %s clears all device copies only on success, including after unmount", async (status) => {
  const result = await workspace();
  await failSave();
  localStorage.setItem("wb.note-draft.other-board", JSON.stringify({ draft: "Other", base: "" }));
  if (status === "offline") fetchMock.mockRejectedValueOnce(new TypeError("offline"));
  else fetchMock.mockResolvedValueOnce(response(status));
  vi.mocked(window.confirm).mockReturnValue(true);
  account();
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await advance(0);
  expect(localStorage.getItem("wb.note-draft.board-alpha") === null).toBe(status === 200);
  expect(localStorage.getItem("wb.note-draft.other-board") === null).toBe(status === 200);
  expect(navigation.push).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  fetchMock.mockResolvedValueOnce(response(500));
  result.unmount();
  await advance(0);
  expect(localStorage.getItem("wb.note-draft.board-alpha") === null).toBe(status === 200);
});
