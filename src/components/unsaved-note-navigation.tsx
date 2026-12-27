"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

const UnsavedNoteContext = createContext<{
  isBlocked: boolean;
  setIsBlocked: (blocked: boolean) => void;
}>({
  isBlocked: false,
  setIsBlocked: () => {},
});

export function UnsavedNoteProvider({ children }: { children: ReactNode }) {
  const [isBlocked, setIsBlocked] = useState(false);
  return (
    <UnsavedNoteContext.Provider value={{ isBlocked, setIsBlocked }}>
      {children}
    </UnsavedNoteContext.Provider>
  );
}

export function useUnsavedNoteNavigation() {
  const context = useContext(UnsavedNoteContext);
  const confirmLeave = () => !context.isBlocked || window.confirm(
    "Your notes on this board have not been saved. Leave anyway?",
  );
  const guardNavigation = (event: { preventDefault: () => void }) => {
    if (!confirmLeave()) event.preventDefault();
  };
  return { ...context, confirmLeave, guardNavigation };
}
