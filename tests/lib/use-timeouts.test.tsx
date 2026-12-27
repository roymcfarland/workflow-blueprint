// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useTimeouts } from "@/lib/use-timeouts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("cancels every callback on unmount and rejects late scheduling", () => {
  const callback = vi.fn();
  const { result, unmount } = renderHook(() => useTimeouts<string>());
  const { schedule } = result.current;
  schedule("task", callback, 1800);
  schedule("note", callback, 1600);
  expect(vi.getTimerCount()).toBe(2);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  schedule("late response", callback, 1);
  act(() => vi.advanceTimersByTime(9000));
  expect(callback).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test("rescheduling cancels only the previous callback for the same key", () => {
  const older = vi.fn();
  const newer = vi.fn();
  const independent = vi.fn();
  const { result, rerender } = renderHook(() => useTimeouts<string>());
  const original = result.current;
  result.current.schedule("task", older, 1800);
  result.current.schedule("note", independent, 1600);
  act(() => vi.advanceTimersByTime(1000));
  rerender();
  expect(result.current).toBe(original);
  result.current.schedule("task", newer, 1800);
  act(() => vi.advanceTimersByTime(900));
  expect(older).not.toHaveBeenCalled();
  expect(newer).not.toHaveBeenCalled();
  expect(independent).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(900));
  expect(newer).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test("explicit cancellation removes one timer and tolerates missing or expired keys", () => {
  const callback = vi.fn();
  const { result } = renderHook(() => useTimeouts<number>());
  result.current.cancel(99);
  result.current.schedule(1, callback, 4000);
  result.current.schedule(2, callback, 8000);
  result.current.cancel(1);
  expect(vi.getTimerCount()).toBe(1);
  act(() => vi.advanceTimersByTime(8000));
  expect(callback).toHaveBeenCalledOnce();
  result.current.cancel(2);
  expect(vi.getTimerCount()).toBe(0);
});

test("schedules normally after StrictMode replays effect cleanup", () => {
  const callback = vi.fn();
  const { result } = renderHook(() => useTimeouts<string>(), { wrapper: StrictMode });
  result.current.schedule("saved", callback, 1);
  act(() => vi.advanceTimersByTime(1));
  expect(callback).toHaveBeenCalledOnce();
});
