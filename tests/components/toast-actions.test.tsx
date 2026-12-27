// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { expectCancelledOnUnmount, trackTimeoutCallbacks } from "../helpers/timer-callbacks";
import { BlueprintDialog } from "@/components/blueprint/dialog";
import { ToastProvider, useToast } from "@/components/providers/toast-provider";

const action = vi.fn();
function Controls() {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => showToast("Action notice", "success", { label: "Undo", onAction: action })}>Action</button>
    <button onClick={() => showToast("Plain notice")}>Plain</button>
    <button onClick={() => showToast("Failure", "error")}>Error</button>
    <button onClick={() => setOpen(true)}>Open</button>
    {open ? <BlueprintDialog label="Example" className="" onClose={() => setOpen(false)}><button onClick={() => showToast("Action notice", "success", { label: "Undo", onAction: action })}>Inside</button></BlueprintDialog> : null}
  </>;
}
beforeEach(() => { vi.useFakeTimers(); action.mockClear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
test("action renders, runs once, and dismisses immediately", () => {
  render(<ToastProvider><Controls /></ToastProvider>);
  fireEvent.click(screen.getByText("Action"));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(action).toHaveBeenCalledOnce();
  expect(screen.queryByText("Action notice")).toBeNull();
});
test("action lives eight seconds and ordinary toast lives four", () => {
  render(<ToastProvider><Controls /></ToastProvider>);
  fireEvent.click(screen.getByText("Action")); fireEvent.click(screen.getByText("Plain"));
  act(() => vi.advanceTimersByTime(3999));
  expect(screen.getByText("Plain notice")).toBeDefined();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText("Plain notice")).toBeNull();
  act(() => vi.advanceTimersByTime(3999));
  expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText("Action notice")).toBeNull();
});
test("error alerts are assertive and successes remain polite", () => {
  render(<ToastProvider><Controls /></ToastProvider>);
  fireEvent.click(screen.getByText("Error")); fireEvent.click(screen.getByText("Plain"));
  expect(screen.getByRole("alert").textContent).toContain("Failure");
  expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
});
test.each([true, false])("toast is above, outside inert background and keyboard operable with dialog (existing=%s)", (existing) => {
  const { container } = render(<ToastProvider><Controls /></ToastProvider>);
  if (existing) fireEvent.click(screen.getByText("Action"));
  fireEvent.click(screen.getByText("Open"));
  if (!existing) fireEvent.click(screen.getByText("Inside"));
  const undo = screen.getByRole("button", { name: "Undo" });
  const region = undo.closest("[data-toast-region]") as HTMLElement;
  expect(region.className).toContain("z-[70]");
  expect(region.style.position).toBe("fixed");
  expect(region.style.zIndex).toBe("70");
  expect(screen.getByRole("dialog").parentElement!.style.position).toBe("fixed");
  expect(screen.getByRole("dialog").parentElement!.style.zIndex).toBe("60");
  expect(region.inert).toBeFalsy();
  expect(container.inert).toBe(true);
  undo.focus(); expect(document.activeElement).toBe(undo);
  const inside = screen.getByText("Inside");
  inside.focus(); fireEvent.keyDown(inside, { key: "Tab", shiftKey: true });
  const dismiss = screen.getByRole("button", { name: "Dismiss notification" });
  expect(document.activeElement).toBe(dismiss);
  fireEvent.keyDown(dismiss, { key: "Tab" }); expect(document.activeElement).toBe(inside);
  undo.focus(); fireEvent.click(undo); expect(action).toHaveBeenCalledOnce();
  fireEvent.keyDown(inside, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});
test("no provider accepts action without running it", () => {
  render(<Controls />); fireEvent.click(screen.getByText("Action"));
  expect(action).not.toHaveBeenCalled(); expect(screen.queryByText("Action notice")).toBeNull();
});


test.each(["Action", "Plain"])("cancels the %s toast callback on provider unmount", async (label) => {
  const callbacks = trackTimeoutCallbacks(label === "Action" ? 8000 : 4000);
  const { unmount } = render(<ToastProvider><Controls /></ToastProvider>);
  fireEvent.click(screen.getByText(label));
  await expectCancelledOnUnmount(unmount, callbacks);
});

test.each(["Undo", "Dismiss notification"])("early dismissal via %s leaves no timer", (name) => {
  render(<ToastProvider><Controls /></ToastProvider>);
  fireEvent.click(screen.getByText("Action"));
  expect(vi.getTimerCount()).toBe(1);
  fireEvent.click(screen.getByRole("button", { name }));
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(9000));
  expect(screen.queryByText("Action notice")).toBeNull();
});

test("dismissing one toast preserves the other toast's timer", () => {
  render(<ToastProvider><Controls /></ToastProvider>);
  fireEvent.click(screen.getByText("Action"));
  fireEvent.click(screen.getByText("Plain"));
  expect(vi.getTimerCount()).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(vi.getTimerCount()).toBe(1);
  act(() => vi.advanceTimersByTime(3999));
  expect(screen.getByText("Plain notice")).toBeDefined();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText("Plain notice")).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

test("unmount cancels all stacked toast timers", () => {
  const { unmount } = render(<ToastProvider><Controls /></ToastProvider>);
  fireEvent.click(screen.getByText("Action"));
  fireEvent.click(screen.getByText("Plain"));
  expect(vi.getTimerCount()).toBe(2);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(9000));
});
