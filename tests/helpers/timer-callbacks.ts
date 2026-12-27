import { act } from "@testing-library/react";
import { expect, vi } from "vitest";

/** Wrap the actual scheduled callbacks so silent post-unmount state writes are observable. */
export function trackTimeoutCallbacks(delay: number) {
  const callbacks: ReturnType<typeof vi.fn>[] = [];
  const setTimeout = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation((callback, timeout, ...args) => {
    if (timeout === delay) {
      const tracked = vi.fn(callback);
      callbacks.push(tracked);
      return setTimeout(tracked, timeout, ...args);
    }
    return setTimeout(callback, timeout, ...args);
  });
  return callbacks;
}

export async function expectCancelledOnUnmount(
  unmount: () => void,
  callbacks: ReturnType<typeof vi.fn>[],
) {
  expect(callbacks.length).toBeGreaterThan(0);
  const error = vi.spyOn(console, "error");
  const warn = vi.spyOn(console, "warn");
  unmount();
  await act(() => vi.advanceTimersByTimeAsync(9000));
  for (const callback of callbacks) expect(callback).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
}
