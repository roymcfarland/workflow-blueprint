"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

const UnsavedNoteContext = createContext<{
  ownerId: string | null;
  isBlocked: boolean;
  setIsBlocked: (blocked: boolean) => void;
}>({
  ownerId: null,
  isBlocked: false,
  setIsBlocked: () => {},
});

export function UnsavedNoteProvider({ children, ownerId }: { children: ReactNode; ownerId: string }) {
  const [isBlocked, setIsBlocked] = useState(false);
  return (
    <UnsavedNoteContext.Provider value={{ ownerId, isBlocked, setIsBlocked }}>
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
