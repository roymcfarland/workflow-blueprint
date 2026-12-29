// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ToastProvider } from "@/components/providers/toast-provider";
import { AppShell } from "@/components/app-shell";
import { BoardWorkspace } from "@/components/board-workspace";
import { OFFLINE_MESSAGE, SIGNED_OUT_MESSAGE, UNREACHABLE_MESSAGE } from "@/lib/client-fetch";
import { NOTE_DRAFTS_CLEARED_EVENT } from "@/lib/board-note-draft";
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
  id: "user-1",
  avatarLabel: null, email: "alex@example.test", isDemo: false,
  name: "Alex Test", role: "ADMIN" as const, themePreference: "day" as const,
  timeZone: "UTC" as string | null,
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
async function workspace(snapshot = board, notesAlreadyOpen = false) {
  const result = render(<AppShell boards={[{ name: "Alpha", slug: "alpha", iconKey: "briefcase" }]} user={user}>
    <BoardWorkspace board={snapshot} />
  </AppShell>);
  await advance(0);
  if (!notesAlreadyOpen) fireEvent.click(screen.getByRole("button", { name: "Show notes" }));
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
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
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
    method: "PATCH", body: JSON.stringify({ content: "Another unsaved draft", base: "" }),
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
    method: "PATCH", body: JSON.stringify({ content: "Current draft", base: "" }),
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
  expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ content: "Newer draft during retry", base: "Current draft" }));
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
  expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ content: "Newer draft after failure", base: "" }));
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
  expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ content: "", base: "Current draft" }));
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
    keepalive: true, body: JSON.stringify({ content: "Latest pagehide draft", base: "" }),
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
  expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ content: "Latest queued draft", base: "Current draft" }));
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


test.each(["unmount", "pagehide"])("saved padded note sends exactly one PATCH through %s", async (event) => {
  const result = await workspace();
  edit("abc ");
  await advance(800);
  expect(noteStatus().textContent).toBe("Saved");
  expect(beforeUnload()).toBe(false);
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
  if (event === "unmount") result.unmount();
  else fireEvent(window, new Event("pagehide"));
  await advance(0);
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/boards/alpha/note", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ content: "abc ", base: "" }),
  }));
});

test("typing only surrounding whitespace after saving sends nothing and writes no copy", async () => {
  const result = await workspace();
  edit("abc");
  await advance(800);
  fetchMock.mockClear();
  const writes = vi.spyOn(Storage.prototype, "setItem");
  edit("  abc ");
  expect(beforeUnload()).toBe(false);
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
  expect(writes).not.toHaveBeenCalled();
  await advance(800);
  fireEvent(window, new Event("pagehide"));
  result.unmount();
  await advance(0);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("failed padded note edited to its newly confirmed text is not unsaved", async () => {
  await workspace();
  await failSave("abc ");
  expect(beforeUnload()).toBe(true);
  fireEvent(window, new Event("pagehide"));
  await advance(0);
  edit("abc");
  await advance(800);
  expect(beforeUnload()).toBe(false);
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("returning to trimmed confirmed text unblocks navigation during a pending flush", async () => {
  await workspace();
  edit("abc");
  await advance(800);
  await failSave("Failed newer draft");
  const flush = deferred();
  fetchMock.mockImplementationOnce(() => flush.promise);
  fireEvent(window, new Event("pagehide"));
  edit(" abc ");
  expect(beforeUnload()).toBe(false);
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
  expect(window.confirm).not.toHaveBeenCalled();
  expect(navigation.push).toHaveBeenCalledExactlyOnceWith("/dashboard");
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
  await act(async () => { flush.resolve(response(500)); await flush.promise; });
});

test("device copy stores the signed-in user ID and no email", async () => {
  await workspace();
  edit("Unsaved owner-tagged note");
  const raw = localStorage.getItem("wb.note-draft.board-alpha")!;
  expect(JSON.parse(raw)).toEqual({ draft: "Unsaved owner-tagged note", base: "", owner: user.id });
  expect(raw).not.toContain(user.email);
});

test("shell mount removes foreign and ownerless copies before restoring the owner's copy", async () => {
  const own = JSON.stringify({ draft: "My restored note", base: "", owner: user.id });
  localStorage.setItem("wb.note-draft.board-alpha", own);
  localStorage.setItem("wb.note-draft.own-other", own);
  localStorage.setItem("wb.note-draft.foreign", JSON.stringify({ draft: "Private other note", base: "", owner: "other-user" }));
  localStorage.setItem("wb.note-draft.ownerless", JSON.stringify({ draft: "Legacy note", base: "" }));
  localStorage.setItem("unrelated", "keep");
  render(<ToastProvider><AppShell boards={[]} user={user}><BoardWorkspace board={board} /></AppShell></ToastProvider>);
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBe(own);
  expect(localStorage.getItem("wb.note-draft.own-other")).toBe(own);
  expect(localStorage.getItem("wb.note-draft.foreign")).toBeNull();
  expect(localStorage.getItem("wb.note-draft.ownerless")).toBeNull();
  expect(localStorage.getItem("unrelated")).toBe("keep");
  await advance(0);
  expect((screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement).value).toBe("My restored note");
  expect(screen.getByText("Restored unsaved notes from this device.")).toBeTruthy();
  await advance(800);
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/boards/alpha/note", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ content: "My restored note", base: "" }),
  }));
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
  expect(localStorage.getItem("wb.note-draft.own-other")).toBe(own);
});

test.each([401, 500, "offline"] as const)("logout %s retains the required message, copies and navigation outcome", async (status) => {
  const result = await workspace();
  await failSave();
  localStorage.setItem("wb.note-draft.other-board", JSON.stringify({ draft: "Other", base: "", owner: user.id }));
  if (status === "offline") fetchMock.mockRejectedValueOnce(new TypeError("offline"));
  else fetchMock.mockResolvedValueOnce(response(status));
  vi.mocked(window.confirm).mockReturnValue(true);
  account();
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await advance(0);
  if (status === 401) {
    expect(screen.queryByText(SIGNED_OUT_MESSAGE)).toBeNull();
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith("/");
    expect(navigation.refresh).toHaveBeenCalledOnce();
    expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
    expect(localStorage.getItem("wb.note-draft.other-board")).toBeNull();
  } else {
    expect(screen.getByText(status === 500 ? "Unable to sign out." : OFFLINE_MESSAGE).textContent)
      .toBe(status === 500 ? "Unable to sign out." : OFFLINE_MESSAGE);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(navigation.refresh).not.toHaveBeenCalled();
    expect(localStorage.getItem("wb.note-draft.board-alpha")).not.toBeNull();
    expect(localStorage.getItem("wb.note-draft.other-board")).not.toBeNull();
  }
  fetchMock.mockResolvedValue(response(500));
  result.unmount();
  await advance(0);
  expect(localStorage.getItem("wb.note-draft.board-alpha") === null).toBe(status === 401);
});


test("logout 403 shows the sign-out failure and keeps device copies without navigation", async () => {
  const result = await workspace();
  await failSave();
  const other = JSON.stringify({ draft: "Other", base: "", owner: user.id });
  localStorage.setItem("wb.note-draft.other-board", other);
  const current = localStorage.getItem("wb.note-draft.board-alpha");
  fetchMock.mockResolvedValueOnce(response(403));
  vi.mocked(window.confirm).mockReturnValue(true);
  account();
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await advance(0);
  expect(screen.getByText("Unable to sign out.").textContent).toBe("Unable to sign out.");
  expect(screen.queryByText(SIGNED_OUT_MESSAGE)).toBeNull();
  expect(navigation.push).not.toHaveBeenCalled();
  expect(navigation.refresh).not.toHaveBeenCalled();
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBe(current);
  expect(localStorage.getItem("wb.note-draft.other-board")).toBe(other);
  fetchMock.mockResolvedValue(response(500));
  result.unmount();
  await advance(0);
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBe(current);
  expect(localStorage.getItem("wb.note-draft.other-board")).toBe(other);
});


test("online note failure stays unsaved with the unreachable message and retries on visibilitychange", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await workspace();
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  edit("Online unsaved draft");
  await advance(800);
  expect(noteStatus().textContent).toBe(`Not saved. ${UNREACHABLE_MESSAGE}`);
  expect(screen.queryByText(OFFLINE_MESSAGE)).toBeNull();
  expect(beforeUnload()).toBe(true);
  expect((screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement).value).toBe("Online unsaved draft");
  expect(JSON.parse(localStorage.getItem("wb.note-draft.board-alpha")!).draft).toBe("Online unsaved draft");
  expect(navigation.push).not.toHaveBeenCalled();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1]).toEqual(["/api/boards/alpha/note", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ content: "Online unsaved draft", base: "" }),
  })]);
  expect(noteStatus().textContent).toBe("Saved");
  expect(beforeUnload()).toBe(false);
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
});

async function timedWorkspace() {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  return workspace();
}

async function unreachableSave(content = "Current timed draft") {
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  edit(content);
  await advance(800);
  expect(noteStatus().textContent).toBe(`Not saved. ${UNREACHABLE_MESSAGE}`);
}

test("timed unreachable retries send the current draft at 10, 30, 60 and 60 seconds", async () => {
  await timedWorkspace();
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  edit("Current timed draft");
  await advance(800);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  for (const [index, delay] of [10_000, 30_000, 60_000, 60_000].entries()) {
    await advance(delay - 1);
    expect(fetchMock).toHaveBeenCalledTimes(index + 1);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(index + 2);
    expect(fetchMock.mock.lastCall).toEqual(["/api/boards/alpha/note", expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ content: "Current timed draft", base: "" }),
    })]);
    expect(noteStatus().textContent).toBe(`Not saved. ${UNREACHABLE_MESSAGE}`);
  }
});

test("a timed 500 retry saves, removes the device copy and sends nothing for 120 seconds", async () => {
  await timedWorkspace();
  await failSave("Timed server failure");
  expect(localStorage.getItem("wb.note-draft.board-alpha")).not.toBeNull();
  await advance(9999);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(noteStatus().textContent).toBe("Saved");
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

test.each([401, 400, 403, new Error("Unexpected failure"), "unknown"])(
  "no timed retry after a non-retryable failure: %s", async (failure) => {
    await timedWorkspace();
    if (typeof failure === "number") fetchMock.mockResolvedValueOnce(response(failure));
    else fetchMock.mockRejectedValueOnce(failure);
    edit();
    await advance(800);
    expect(noteStatus().textContent).toContain("Not saved. ");
    await advance(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  },
);

test.each(["offline", "hidden"])("a timed retry stops when %s and resumes on its event", async (state) => {
  await timedWorkspace();
  await unreachableSave();
  if (state === "offline") vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  else vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await advance(10_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockRejectedValueOnce(new TypeError("Still unavailable"));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  if (state === "offline") fireEvent(window, new Event("online"));
  else fireEvent(document, new Event("visibilitychange"));
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await advance(29_999);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(noteStatus().textContent).toBe("Saved");
});

test("an offline failure can retry on a timer once the browser reports online", async () => {
  await timedWorkspace();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fetchMock.mockRejectedValueOnce(new TypeError("Offline"));
  edit();
  await advance(800);
  expect(noteStatus().textContent).toBe(`Not saved. ${OFFLINE_MESSAGE}`);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await advance(10_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(noteStatus().textContent).toBe("Saved");
});

test("editing cancels a pending retry immediately and restarts at 10 seconds after autosave fails", async () => {
  await timedWorkspace();
  await unreachableSave();
  fetchMock.mockRejectedValueOnce(new TypeError("Second failure"));
  await advance(10_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await advance(29_600);
  edit("Newest edited draft");
  expect(vi.getTimerCount()).toBe(1); // Only the new 800 ms autosave.
  await advance(799);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fetchMock.mockRejectedValueOnce(new TypeError("New edit failure"));
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await advance(9999);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(fetchMock.mock.lastCall![1].body).toBe(JSON.stringify({ content: "Newest edited draft", base: "" }));
});

test("returning to confirmed text cancels the retry and the failure sequence", async () => {
  await timedWorkspace();
  await unreachableSave();
  edit("  ");
  expect(vi.getTimerCount()).toBe(0);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
  await unreachableSave("Another timed draft");
  await advance(10_000);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(noteStatus().textContent).toBe("Saved");
});

test.each(["online", "pagehide"])("success of an %s save cancels the pending timer and resets the delay", async (event) => {
  await timedWorkspace();
  await unreachableSave();
  fireEvent(window, new Event(event));
  await advance(1600);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await unreachableSave("Next failure after success");
  await advance(10_000);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(noteStatus().textContent).toBe("Saved");
});

test.each(["online", "pagehide"])("the timed retry never overlaps an in-flight %s request", async (event) => {
  await timedWorkspace();
  await unreachableSave();
  const pending = deferred();
  fetchMock.mockImplementationOnce(() => pending.promise);
  fireEvent(window, new Event(event));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await advance(10_000);
  fireEvent(window, new Event("online"));
  fireEvent(document, new Event("visibilitychange"));
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => { pending.resolve(response()); await pending.promise; });
  expect(noteStatus().textContent).toBe("Saved");
});

test("timed retries are single flight even with repeated recovery events", async () => {
  await timedWorkspace();
  await unreachableSave();
  const pending = deferred();
  fetchMock.mockImplementationOnce(() => pending.promise);
  await advance(10_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(noteStatus().textContent).toBe(`Not saved. ${UNREACHABLE_MESSAGE}`);
  fireEvent(window, new Event("online"));
  fireEvent(document, new Event("visibilitychange"));
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(noteStatus().textContent).toBe(`Not saved. ${UNREACHABLE_MESSAGE}`);
  await act(async () => { pending.resolve(response()); await pending.promise; });
  expect(noteStatus().textContent).toBe("Saved");
});

test("an old retry failure after editing cannot advance the new draft's delay", async () => {
  await timedWorkspace();
  await unreachableSave();
  const pending = deferred();
  fetchMock.mockImplementationOnce(() => pending.promise);
  fireEvent(window, new Event("online"));
  edit("New draft while retry pending");
  await advance(800);
  fetchMock.mockRejectedValueOnce(new TypeError("New draft failed"));
  await act(async () => { pending.resolve(response(500)); await pending.promise; });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await advance(9999);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(fetchMock.mock.lastCall![1].body).toBe(JSON.stringify({ content: "New draft while retry pending", base: "" }));
});

test("a non-retryable recovery failure cancels an earlier retryable failure's timer", async () => {
  await timedWorkspace();
  await unreachableSave();
  fetchMock.mockResolvedValueOnce(response(400));
  fireEvent(window, new Event("online"));
  await advance(0);
  expect(vi.getTimerCount()).toBe(0);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("unmount cancels the pending timed retry beyond the existing flush", async () => {
  const result = await timedWorkspace();
  await unreachableSave();
  result.unmount();
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.lastCall![1].keepalive).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test.each(["timed", "online"])("a failed flush restores warnings and timed recovery after aborting a %s retry", async (source) => {
  await timedWorkspace();
  await unreachableSave("Flush recovery draft");
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  if (source === "timed") await advance(10_000);
  else fireEvent(window, new Event("online"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(beforeUnload()).toBe(false);
  const flush = deferred();
  fetchMock.mockImplementationOnce(() => flush.promise);
  fireEvent(window, new Event("pagehide"));
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
  expect(fetchMock.mock.calls[2][1].keepalive).toBe(true);
  await act(async () => {
    retry.reject(new Error("Aborted retry"));
    flush.reject(new TypeError("Failed to fetch"));
    await Promise.allSettled([retry.promise, flush.promise]);
  });
  expect(noteStatus().textContent).toBe(`Not saved. ${UNREACHABLE_MESSAGE}`);
  expect(beforeUnload()).toBe(true);
  expect(navigator.onLine).toBe(true);
  expect(document.visibilityState).toBe("visible");
  await advance(29_999); // The flush is the second consecutive failure.
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(noteStatus().textContent).toBe(`Not saved. ${UNREACHABLE_MESSAGE}`);
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(fetchMock.mock.lastCall![1].body).toBe(JSON.stringify({ content: "Flush recovery draft", base: "" }));
  expect(noteStatus().textContent).toBe("Saved");
  expect(beforeUnload()).toBe(false);
  expect(localStorage.getItem("wb.note-draft.board-alpha")).toBeNull();
});

test("a 400 flush restores the failed state and warning without a timed retry", async () => {
  await timedWorkspace();
  await unreachableSave();
  const retry = deferred();
  fetchMock.mockImplementationOnce(() => retry.promise);
  fireEvent(window, new Event("online"));
  fetchMock.mockResolvedValueOnce(response(400, "Flush rejected."));
  fireEvent(window, new Event("pagehide"));
  await act(async () => { retry.reject(new Error("Aborted")); await retry.promise.catch(() => {}); });
  expect(noteStatus().textContent).toBe("Not saved. Flush rejected.");
  expect(beforeUnload()).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  fireEvent(document, new Event("visibilitychange"));
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(noteStatus().textContent).toBe("Saved");
});

test.each(["response", "throw"])("a stale flush failure cannot overwrite a newer edit or advance its schedule: %s", async (failure) => {
  await timedWorkspace();
  await unreachableSave("Older flushed draft");
  const flush = deferred();
  fetchMock.mockImplementationOnce(() => flush.promise);
  fireEvent(window, new Event("pagehide"));
  edit("New draft after flush started");
  expect(beforeUnload()).toBe(false);
  await advance(400);
  await act(async () => {
    if (failure === "response") flush.resolve(response(500, "Stale flush failure."));
    else flush.reject(new Error("Stale flush failure."));
    await flush.promise.catch(() => {});
  });
  expect(noteStatus().textContent).toBe(`Not saved. ${UNREACHABLE_MESSAGE}`);
  expect(beforeUnload()).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await advance(399);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fetchMock.mockRejectedValueOnce(new TypeError("New draft failure"));
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.lastCall![1].body).toBe(JSON.stringify({ content: "New draft after flush started", base: "" }));
  expect(beforeUnload()).toBe(true);
  await advance(9999);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(noteStatus().textContent).toBe("Saved");
});

test.each(["response", "throw"])("an unmounted failed flush sets no state and schedules nothing: %s", async (failure) => {
  const result = await timedWorkspace();
  await unreachableSave();
  const flush = deferred();
  fetchMock.mockImplementationOnce(() => flush.promise);
  result.unmount();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => {
    if (failure === "response") flush.resolve(response(500));
    else flush.reject(new TypeError("Failed after unmount"));
    await flush.promise.catch(() => {});
  });
  expect(vi.getTimerCount()).toBe(0);
  expect(beforeUnload()).toBe(false);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test.each(["server", "invalid-json", "offline", "signed-out", "error", "unknown"])(
  "flush failures use the autosave message and retry classification: %s", async (failure) => {
    await timedWorkspace();
    edit("Flush-only draft");
    let message: string;
    if (failure === "server") {
      fetchMock.mockResolvedValueOnce(response(500, "Server flush failure."));
      message = "Server flush failure.";
    } else if (failure === "invalid-json") {
      fetchMock.mockResolvedValueOnce(new Response("not JSON", { status: 503 }));
      message = "Unable to save notes.";
    } else if (failure === "offline") {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      fetchMock.mockRejectedValueOnce(new TypeError("Network failure"));
      message = OFFLINE_MESSAGE;
    } else if (failure === "signed-out") {
      fetchMock.mockResolvedValueOnce(response(401));
      message = SIGNED_OUT_MESSAGE;
    } else if (failure === "error") {
      fetchMock.mockRejectedValueOnce(new Error("Unexpected flush failure."));
      message = "Unexpected flush failure.";
    } else {
      fetchMock.mockRejectedValueOnce("Unknown flush failure");
      message = "Unable to save notes.";
    }
    fireEvent(window, new Event("pagehide"));
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(noteStatus().textContent).toBe(`Not saved. ${message}`);
    expect(beforeUnload()).toBe(true);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    if (["server", "invalid-json", "offline"].includes(failure)) {
      await advance(9999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(noteStatus().textContent).toBe("Saved");
    } else {
      await advance(120_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  },
);

test("clearing device copies cancels a pending retry timer and sends no note request for 120 seconds", async () => {
  await timedWorkspace();
  await unreachableSave();
  expect(vi.getTimerCount()).toBe(1);
  fireEvent(window, new CustomEvent(NOTE_DRAFTS_CLEARED_EVENT, { detail: board.id }));
  expect(vi.getTimerCount()).toBe(0);
  await advance(120_000);
  fireEvent(window, new Event("online"));
  fireEvent(document, new Event("visibilitychange"));
  fireEvent(window, new Event("pagehide"));
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

const conflictNotice = "These notes were changed somewhere else. Your version has not been saved.";
const draftKey = "wb.note-draft.board-alpha";
function conflictResponse(content = "Other tab's notes") {
  return new Response(JSON.stringify({ message: "These notes changed elsewhere.", content }), { status: 409 });
}
async function conflictingWorkspace() {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const result = await workspace();
  fetchMock.mockResolvedValueOnce(conflictResponse());
  edit("My conflicting draft");
  await advance(800);
  return result;
}
function expectNoteRequest(index: number, content: string, base: string) {
  expect(fetchMock.mock.calls[index]).toEqual(["/api/boards/alpha/note", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ content, base }),
  })]);
}

test("409 preserves the draft, device copy and leave warning without retrying for 120 seconds", async () => {
  await conflictingWorkspace();
  expect(screen.getByText(conflictNotice)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Keep my version" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Use the other version" })).toBeTruthy();
  expect((screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement).value).toBe("My conflicting draft");
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toEqual({ draft: "My conflicting draft", base: "", owner: user.id });
  expect(beforeUnload()).toBe(true);
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
  expect(window.confirm).toHaveBeenCalledWith(warning);
  expect(navigation.push).not.toHaveBeenCalled();
  await advance(120_000);
  expect(vi.getTimerCount()).toBe(0);
  fireEvent(window, new Event("online"));
  fireEvent(document, new Event("visibilitychange"));
  fireEvent(window, new Event("pagehide"));
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expectNoteRequest(0, "My conflicting draft", "");
});

test("editing an open conflict keeps the notice and copy without autosave or flush", async () => {
  const result = await conflictingWorkspace();
  edit("Latest edit while conflicted");
  expect(screen.getByText(conflictNotice)).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toEqual({ draft: "Latest edit while conflicted", base: "", owner: user.id });
  await advance(120_000);
  expect(beforeUnload()).toBe(true);
  result.unmount();
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(draftKey)).not.toBeNull();
});

test("Keep my version sends the current draft against the returned server text and clears the notice", async () => {
  await conflictingWorkspace();
  edit("Edited version to keep");
  fireEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expectNoteRequest(1, "Edited version to keep", "Other tab's notes");
  expect(screen.queryByText(conflictNotice)).toBeNull();
  expect(noteStatus().textContent).toBe("Saved");
  expect(localStorage.getItem(draftKey)).toBeNull();
  expect(beforeUnload()).toBe(false);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("a second 409 updates the server base used by Keep my version", async () => {
  await conflictingWorkspace();
  fetchMock.mockResolvedValueOnce(conflictResponse("Even newer server text"));
  fireEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await advance(0);
  expectNoteRequest(1, "My conflicting draft", "Other tab's notes");
  expect(screen.getByText(conflictNotice)).toBeTruthy();
  expect(beforeUnload()).toBe(true);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await advance(0);
  expectNoteRequest(2, "My conflicting draft", "Even newer server text");
  expect(screen.queryByText(conflictNotice)).toBeNull();
  expect(beforeUnload()).toBe(false);
});

test.each(["Other tab's notes", ""])("Use the other version adopts %j, removes the copy and unblocks leaving", async (serverText) => {
  await conflictingWorkspace();
  fetchMock.mockResolvedValueOnce(conflictResponse(serverText));
  fireEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await advance(0);
  fireEvent.click(screen.getByRole("button", { name: "Use the other version" }));
  expect((screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement).value).toBe(serverText);
  expect(localStorage.getItem(draftKey)).toBeNull();
  expect(screen.queryByText(conflictNotice)).toBeNull();
  expect(beforeUnload()).toBe(false);
  fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
  expect(window.confirm).not.toHaveBeenCalled();
  expect(navigation.push).toHaveBeenCalledWith("/dashboard");
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  edit("Next edit");
  await advance(800);
  expectNoteRequest(2, "Next edit", serverText);
});

test("returning to the old base during a conflict still retains the copy and leave warning", async () => {
  await conflictingWorkspace();
  edit("");
  await advance(120_000);
  expect(screen.getByText(conflictNotice)).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toEqual({ draft: "", base: "", owner: user.id });
  expect(beforeUnload()).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test.each(["pagehide", "unmount"])("a %s flush receiving 409 retains the device copy for existing recovery", async (event) => {
  const result = await workspace();
  const pending = deferred();
  fetchMock.mockImplementationOnce(() => pending.promise);
  edit("Draft leaving the page");
  if (event === "unmount") result.unmount();
  else fireEvent(window, new Event("pagehide"));
  expectNoteRequest(0, "Draft leaving the page", "");
  expect(fetchMock.mock.calls[0][1].keepalive).toBe(true);
  await act(async () => { pending.resolve(conflictResponse()); await pending.promise; });
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toEqual({ draft: "Draft leaving the page", base: "", owner: user.id });
  if (event === "pagehide") {
    expect(screen.getByText(conflictNotice)).toBeTruthy();
    expect(beforeUnload()).toBe(true);
    result.unmount();
  }
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await workspace({ ...board, noteContent: "Other tab's notes" }, true);
  expect(screen.getByText("An unsaved draft from this device was not restored because these notes changed elsewhere.")).toBeTruthy();
  expect(screen.queryByText(conflictNotice)).toBeNull();
  expect(localStorage.getItem(draftKey)).not.toBeNull();
});

test("a conflict from a retry cancels its timer and requires a choice", async () => {
  await timedWorkspace();
  await unreachableSave();
  fetchMock.mockResolvedValueOnce(conflictResponse());
  await advance(10_000);
  expect(screen.getByText(conflictNotice)).toBeTruthy();
  expect(beforeUnload()).toBe(true);
  await advance(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expectNoteRequest(1, "Current timed draft", "");
});

test("Keep my version is single flight, preserves edits during saving, and autosaves them against success", async () => {
  await conflictingWorkspace();
  const pending = deferred();
  fetchMock.mockImplementationOnce(() => pending.promise);
  const button = screen.getByRole("button", { name: "Keep my version" });
  act(() => { button.click(); button.click(); });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Use the other version" }).disabled).toBe(true);
  edit("New edit during the choice save");
  await advance(800);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => { pending.resolve(response()); await pending.promise; });
  await advance(800);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expectNoteRequest(2, "New edit during the choice save", "My conflicting draft");
  expect(localStorage.getItem(draftKey)).toBeNull();
  expect(beforeUnload()).toBe(false);
});

test("an immediate pagehide conflict before the first debounce preserves recovery and blocks saving", async () => {
  const result = await workspace();
  fetchMock.mockResolvedValueOnce(conflictResponse());
  await act(async () => {
    edit("Immediate leaving draft");
    window.dispatchEvent(new Event("pagehide"));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(screen.getByText(conflictNotice)).toBeTruthy();
  expectNoteRequest(0, "Immediate leaving draft", "");
  expect(fetchMock.mock.calls[0][1].keepalive).toBe(true);
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toEqual({ draft: "Immediate leaving draft", base: "", owner: user.id });
  expect(beforeUnload()).toBe(true);
  await advance(120_000);
  result.unmount();
  await advance(0);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
