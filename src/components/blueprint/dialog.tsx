"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useEscapeLayer } from "@/components/blueprint/interaction";

export function BlueprintDialog({ children, className, label, onClose }: {
  children: ReactNode;
  className: string;
  label: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  // Capture before descendants' autoFocus runs during the commit.
  const [opener] = useState(() => document.activeElement as HTMLElement);
  useEscapeLayer(true, 2, onClose);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const overlay = dialog.parentElement!;
    const background = Array.from(document.body.children)
      .filter((element): element is HTMLElement => element instanceof HTMLElement && element !== overlay && !element.hasAttribute("data-toast-region"))
      .map((element) => ({ element, inert: element.inert }));
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    background.forEach(({ element }) => { element.inert = true; });
    const focusable = () => [dialog, ...document.querySelectorAll<HTMLElement>("[data-toast-region]")]
      .flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>(
      'button, a[href], input:not([type="hidden"]), select, textarea, [tabindex]',
    ))).filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") &&
      !element.closest('[hidden], [inert]') && getComputedStyle(element).display !== "none" &&
      getComputedStyle(element).visibility !== "hidden");
    const initial = dialog.querySelector<HTMLElement>("[data-dialog-initial-focus]");
    if (initial) initial.focus();
    else if (!dialog.contains(document.activeElement)) (focusable()[0] ?? dialog).focus();

    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const entries = focusable();
      const first = entries[0] ?? dialog;
      const last = entries[entries.length - 1] ?? dialog;
      if ((!dialog.contains(document.activeElement) && !document.activeElement?.closest("[data-toast-region]")) ||
        (event.shiftKey ? document.activeElement === first : document.activeElement === last) ||
        document.activeElement === dialog) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    const containFocus = (event: FocusEvent) => {
      if (!dialog.contains(event.target as Node) && !(event.target as Element).closest("[data-toast-region]")) (focusable()[0] ?? dialog).focus();
    };
    window.addEventListener("keydown", trap);
    document.addEventListener("focusin", containFocus);
    return () => {
      window.removeEventListener("keydown", trap);
      document.removeEventListener("focusin", containFocus);
      document.body.style.overflow = overflow;
      background.forEach(({ element, inert }) => { element.inert = inert; });
      if (opener.isConnected) opener.focus();
    };
  }, [opener]);

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-foreground/40 p-4 backdrop-blur-sm"
      onClick={onClose}
      style={{ position: "fixed", zIndex: 60 }}
    >
      <div
        aria-label={label}
        aria-modal="true"
        className={className}
        onClick={(event) => event.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
