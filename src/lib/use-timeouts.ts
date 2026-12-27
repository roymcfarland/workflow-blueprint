"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";

/** Component-owned timeouts: replacing a key cancels its previous callback. */
export function useTimeouts<Key>() {
  const timers = useRef(new Map<Key, ReturnType<typeof setTimeout>>());
  const mounted = useRef(true);

  const cancel = useCallback((key: Key) => {
    const timer = timers.current.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.current.delete(key);
    }
  }, []);

  const schedule = useCallback((key: Key, callback: () => void, delay: number) => {
    if (!mounted.current) return;
    cancel(key);
    timers.current.set(key, setTimeout(() => {
      timers.current.delete(key);
      callback();
    }, delay));
  }, [cancel]);

  useEffect(() => {
    mounted.current = true;
    const ownedTimers = timers.current;
    return () => {
      mounted.current = false;
      for (const timer of ownedTimers.values()) clearTimeout(timer);
      ownedTimers.clear();
    };
  }, []);

  return useMemo(() => ({ schedule, cancel }), [schedule, cancel]);
}
