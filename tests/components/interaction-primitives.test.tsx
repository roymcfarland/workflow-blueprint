// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { BlueprintDialog } from "@/components/blueprint/dialog";
import { useEditReturnFocus, useEscapeLayer, useMenu, useMobileDrawer } from "@/components/blueprint/interaction";

afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
});

function Layer({ priority, enabled = true, close }: { priority: number; enabled?: boolean; close: () => void }) {
  useEscapeLayer(enabled, priority, close);
  return null;
}

test("Escape chooses the highest layer regardless of mount order, breaks ties by recency, and respects consumed keys", () => {
  const lower = vi.fn();
  const upper = vi.fn();
  const recent = vi.fn();
  const disabled = vi.fn();
  const { rerender, unmount } = render(<><Layer priority={3} close={upper} /><Layer priority={1} close={lower} /><Layer priority={3} close={recent} /><Layer priority={9} enabled={false} close={disabled} /></>);
  fireEvent.keyDown(window, { key: "Enter" });
  expect(recent).not.toHaveBeenCalled();
  const consumed = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
  consumed.preventDefault();
  fireEvent(window, consumed);
  expect(recent).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(recent).toHaveBeenCalledOnce();
  expect(upper).not.toHaveBeenCalled();
  expect(lower).not.toHaveBeenCalled();
  expect(disabled).not.toHaveBeenCalled();
  rerender(<Layer priority={1} close={lower} />);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(lower).toHaveBeenCalledOnce();
  unmount();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(lower).toHaveBeenCalledOnce();
});

function EmptyMenu({ trigger = true, empty = true }: { trigger?: boolean; empty?: boolean }) {
  const [open, setOpen] = useState(true);
  const { menuRef, triggerRef } = useMenu(open, () => setOpen(false));
  return <>
    {trigger && <button ref={triggerRef}>Trigger</button>}
    {open && <div role="menu" ref={menuRef}>{!empty && <button role="menuitem">Item</button>}</div>}
  </>;
}

test("menus tolerate no entries, leave unrelated keys alone, and do not dismiss inside interactions", () => {
  render(<EmptyMenu />);
  const menu = screen.getByRole("menu");
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  fireEvent.keyDown(menu, { key: "ArrowUp" });
  fireEvent.keyDown(menu, { key: "Home" });
  fireEvent.keyDown(menu, { key: "End" });
  fireEvent.keyDown(menu, { key: "a" });
  fireEvent.pointerDown(menu);
  fireEvent.click(menu);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Trigger" }));
  expect(screen.getByRole("menu")).toBe(menu);
  fireEvent.keyDown(menu, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
});

test.each(["Tab", "Escape"])("a detached menu trigger is safe when closing with %s", (key) => {
  render(<EmptyMenu trigger={false} empty={false} />);
  fireEvent.keyDown(screen.getByRole("menuitem"), { key });
  expect(screen.queryByRole("menu")).toBeNull();
});

test("dialog with no controls focuses its surface, traps Tab, and preserves prior inert and scroll state", () => {
  const background = document.createElement("div");
  background.inert = true;
  document.body.append(background);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  document.body.append(svg);
  document.body.style.overflow = "clip";
  const { unmount } = render(<BlueprintDialog label="Empty" className="" onClose={() => {}}>
    <button disabled>Disabled</button><input type="hidden" />
    <button tabIndex={-1}>Negative</button>
    <div hidden><button>Hidden parent</button></div>
    <div inert><button>Inert parent</button></div>
    <button style={{ display: "none" }}>Not displayed</button>
    <button style={{ visibility: "hidden" }}>Not visible</button>
  </BlueprintDialog>);
  const dialog = screen.getByRole("dialog");
  expect(document.activeElement).toBe(dialog);
  fireEvent.keyDown(dialog, { key: "Tab" });
  expect(document.activeElement).toBe(dialog);
  fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(dialog);
  const outside = document.createElement("button");
  document.body.append(outside);
  outside.focus();
  expect(document.activeElement).toBe(dialog);
  outside.remove();
  unmount();
  expect(background.inert).toBe(true);
  expect(document.body.style.overflow).toBe("clip");
  background.remove();
  svg.remove();
});

test("dialog handles a removed opener and respects prevented Tab while allowing interior Tab", () => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const { unmount } = render(<BlueprintDialog label="Focus" className="" onClose={() => {}}>
    <button onKeyDown={(event) => { if (event.key === "Tab") event.preventDefault(); }}>First</button>
    <button>Middle</button><button>Last</button>
  </BlueprintDialog>);
  const first = screen.getByRole("button", { name: "First" });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: "Tab" });
  expect(document.activeElement).toBe(first);
  const middle = screen.getByRole("button", { name: "Middle" });
  middle.focus();
  expect(fireEvent.keyDown(middle, { key: "Tab" })).toBe(true);
  opener.remove();
  unmount();
  expect(document.body.style.overflow).toBe("");
});

function Drawer() {
  const ref = useRef<HTMLDivElement>(null);
  useMobileDrawer(ref, true, () => {});
  return <div ref={ref}>Drawer</div>;
}

test("drawer Escape is safe before the replacement trigger is rendered", () => {
  render(<Drawer />);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.getByText("Drawer")).toBeDefined();
});

test("dialog preserves an existing autoFocus target without a marker", () => {
  render(<BlueprintDialog label="Autofocus" className="" onClose={() => {}}><button>First</button><input aria-label="Existing autofocus" autoFocus /></BlueprintDialog>);
  expect(document.activeElement).toBe(screen.getByLabelText("Existing autofocus"));
});

function DelayedEdit() {
  const [editing, setEditing] = useState(true);
  const [disabled, setDisabled] = useState(true);
  const { returnFocus, triggerRef } = useEditReturnFocus();
  // Match the compiler's stable-ref behavior even in the uncompiled test runner.
  const [stableRef] = useState(() => triggerRef);
  return editing ? <button onClick={() => { returnFocus(); setEditing(false); }}>Finish edit</button> : <>
    <button disabled={disabled} ref={stableRef}>Replacement</button>
    <button onClick={() => setDisabled(false)}>Save settled</button>
  </>;
}

test("focus returns after a saved edit's replacement becomes enabled with a stable callback ref", () => {
  render(<DelayedEdit />);
  fireEvent.click(screen.getByRole("button", { name: "Finish edit" }));
  const replacement = screen.getByRole("button", { name: "Replacement" });
  expect(document.activeElement).not.toBe(replacement);
  fireEvent.click(screen.getByRole("button", { name: "Save settled" }));
  expect(document.activeElement).toBe(replacement);
});
