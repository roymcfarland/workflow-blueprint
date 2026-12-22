"use client";

import { useCallback, useLayoutEffect, useReducer, useRef } from "react";

import { SUBTASK_COMPLETION_MOVE_ANIMATION_MS } from "@/lib/subtask-order";

export function getSubtaskMoveDeltas(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>) {
  const deltas = new Map<string, number>();
  after.forEach((top, key) => {
    const oldTop = before.get(key);
    if (oldTop !== undefined && oldTop !== top) {
      deltas.set(key, oldTop - top);
    }
  });
  return deltas;
}

// Only prepareMove arms the next commit; ordinary renders never start a FLIP.
export function useSubtaskMoveAnimation() {
  const elementsRef = useRef(new Map<string, HTMLElement>());
  const beforeRef = useRef<Map<string, number> | null>(null);
  const animationsRef = useRef(new Set<Animation>());
  const [, requestCommit] = useReducer((version: number) => version + 1, 0);

  const setRowRef = useCallback((key: string, element: HTMLElement | null) => {
    if (element) {
      elementsRef.current.set(key, element);
    } else {
      elementsRef.current.delete(key);
    }
  }, []);

  const cancelAnimations = useCallback(() => {
    beforeRef.current = null;
    animationsRef.current.forEach((animation) => animation.cancel());
    animationsRef.current.clear();
  }, []);

  const prepareMove = useCallback(() => {
    // Rects include an in-flight animation's transform. Read before cancelling it.
    const before = new Map<string, number>();
    elementsRef.current.forEach((element, key) => before.set(key, element.getBoundingClientRect().top));
    cancelAnimations();
    beforeRef.current = before;
    // Consume the snapshot even when the caller's order update is a React no-op.
    requestCommit();
  }, [cancelAnimations]);

  useLayoutEffect(() => {
    const before = beforeRef.current;
    if (!before) return;
    beforeRef.current = null;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const after = new Map<string, number>();
    elementsRef.current.forEach((element, key) => after.set(key, element.getBoundingClientRect().top));
    getSubtaskMoveDeltas(before, after).forEach((delta, key) => {
      const element = elementsRef.current.get(key)!;
      if (typeof element.animate !== "function") return;
      const animation = element.animate(
        [{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }],
        { duration: SUBTASK_COMPLETION_MOVE_ANIMATION_MS, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      );
      const animations = animationsRef.current;
      animations.add(animation);
      animation.onfinish = animation.oncancel = () => { animations.delete(animation); };
    });
  });

  useLayoutEffect(() => cancelAnimations, [cancelAnimations]);

  return { setRowRef, prepareMove, cancelAnimations };
}
