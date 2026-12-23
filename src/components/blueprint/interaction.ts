"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";

type EscapeLayer = { priority: number; close: () => void };
const escapeLayers: EscapeLayer[] = [];

function handleEscape(event: KeyboardEvent) {
  // dnd-kit's document listener and inline editors get the first opportunity.
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const layer = escapeLayers.reduce((top, candidate) =>
    candidate.priority >= top.priority ? candidate : top);
  event.preventDefault();
  event.stopImmediatePropagation();
  layer.close();
}

export function useEscapeLayer(enabled: boolean, priority: number, onClose: () => void) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!enabled) return;
    const layer = { priority, close: () => close() };
    escapeLayers.push(layer);
    window.addEventListener("keydown", handleEscape);
    return () => {
      escapeLayers.splice(escapeLayers.indexOf(layer), 1);
      if (!escapeLayers.length) window.removeEventListener("keydown", handleEscape);
    };
  }, [enabled, priority]);
}

// Retry after commits: an async save can initially render a disabled replacement,
// and the React compiler may keep its callback ref stable when it becomes enabled.
export function useEditReturnFocus() {
  const returning = useRef<HTMLElement | boolean>(false);
  const trigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = trigger.current;
    if (element && returning.current) {
      const target = returning.current instanceof HTMLElement && returning.current.isConnected
        ? returning.current : element;
      target.focus();
      if (document.activeElement === target) returning.current = false;
    }
  });
  return {
    returnFocus: (opener?: HTMLElement) => { returning.current = opener ?? true; },
    triggerRef: (element: HTMLElement | null) => { trigger.current = element; },
  };
}

export function useMenu(open: boolean, onClose: () => void) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);
  useEscapeLayer(open, 3, () => {
    onClose();
    triggerRef.current?.focus();
  });

  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current!;
    const items = () => Array.from(menu.querySelectorAll<HTMLElement>(
      '[role="menuitem"], button:not(:disabled)',
    ));
    items()[0]?.focus();
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!menu.contains(target) && !triggerRef.current?.contains(target)) close();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        // Continue the normal Tab sequence from the trigger after removing the menu.
        triggerRef.current?.focus();
        close();
        return;
      }
      const entries = items();
      const index = entries.indexOf(document.activeElement as HTMLElement);
      let next: number;
      switch (event.key) {
        case "ArrowDown": next = (index + 1) % entries.length; break;
        case "ArrowUp": next = (index - 1 + entries.length) % entries.length; break;
        case "Home": next = 0; break;
        case "End": next = entries.length - 1; break;
        default: return;
      }
      event.preventDefault();
      entries[next]?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("click", outside);
    menu.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("click", outside);
      menu.removeEventListener("keydown", keydown);
    };
  }, [open]);
  return { triggerRef, menuRef };
}

export function useMobileDrawer(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  const { returnFocus, triggerRef } = useEditReturnFocus();
  useEscapeLayer(open, 0, () => {
    returnFocus();
    onClose();
  });
  useEffect(() => {
    const sidebar = ref.current!;
    const sync = () => { sidebar.inert = !open && window.innerWidth < 1024; };
    sync();
    window.addEventListener("resize", sync);
    return () => { window.removeEventListener("resize", sync); };
  }, [ref, open]);
  return triggerRef;
}
