// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { getSubtaskMoveDeltas, useSubtaskMoveAnimation } from "@/lib/subtask-move-animation";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test("deltas skip unchanged, added and removed rows, including a zero starting top", () => {
  expect(getSubtaskMoveDeltas(
    new Map([["a", 0], ["b", 40], ["same", 80], ["removed", 120]]),
    new Map([["b", 0], ["a", 40], ["same", 80], ["added", 120]]),
  )).toEqual(new Map([["b", 40], ["a", -40]]));
});

function setup() {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  const tops = [0, 40];
  const nodes = tops.map((_, i) => {
    const node = document.createElement("div");
    node.getBoundingClientRect = () => ({ top: tops[i] }) as DOMRect;
    node.animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null, oncancel: null }) as unknown as Animation);
    return node;
  });
  const hook = renderHook(useSubtaskMoveAnimation);
  nodes.forEach((node, i) => hook.result.current.setRowRef(String(i), node));
  function move() {
    act(() => {
      hook.result.current.prepareMove();
      tops.reverse();
    });
  }
  return { ...hook, nodes, tops, move };
}

test("overlapping moves capture visual tops before cancelling and finish at the new layout", () => {
  const hook = setup();
  hook.move();
  const first = hook.nodes.map((node) => vi.mocked(node.animate).mock.results[0].value as Animation);
  first.forEach((animation, index) => {
    vi.mocked(animation.cancel).mockImplementation(() => { hook.tops[index] = index === 0 ? 40 : 0; });
  });
  // Halfway through the first move, rects include its live transform.
  hook.tops.splice(0, 2, 10, 30);
  act(() => {
    hook.result.current.prepareMove();
    hook.tops.splice(0, 2, 0, 40);
  });
  first.forEach((animation) => expect(animation.cancel).toHaveBeenCalledTimes(1));
  hook.nodes.forEach((node, index) => {
    expect(vi.mocked(node.animate).mock.calls[1][0]).toEqual([
      { transform: `translateY(${index === 0 ? 10 : -10}px)` }, { transform: "translateY(0)" },
    ]);
    const animation = vi.mocked(node.animate).mock.results[1].value as Animation;
    animation.onfinish!.call(animation, {} as AnimationPlaybackEvent);
    expect(node.getAttribute("style")).toBeNull();
  });
  hook.unmount();
  hook.nodes.forEach((node) => expect(vi.mocked(node.animate).mock.results[1].value.cancel).not.toHaveBeenCalled());
});

test("an externally cancelled animation is removed from cleanup tracking", () => {
  const hook = setup(); hook.move();
  const animation = vi.mocked(hook.nodes[0].animate).mock.results[0].value as Animation;
  animation.oncancel!.call(animation, {} as AnimationPlaybackEvent);
  hook.unmount();
  expect(animation.cancel).not.toHaveBeenCalled();
});

test("cancelling an armed move before its commit prevents animation", () => {
  const hook = setup();
  act(() => { hook.result.current.prepareMove(); hook.result.current.cancelAnimations(); });
  hook.tops.reverse(); hook.rerender();
  hook.nodes.forEach((node) => expect(node.animate).not.toHaveBeenCalled());
});

test("removed row refs are excluded and new row refs do not animate", () => {
  const hook = setup();
  act(() => {
    hook.result.current.prepareMove();
    hook.result.current.setRowRef("0", null);
    hook.result.current.setRowRef("new", hook.nodes[0]);
  });
  hook.nodes.forEach((node) => expect(node.animate).not.toHaveBeenCalled());
});

test("a no-op delayed order consumes its snapshot before an unrelated render", () => {
  const hook = setup();
  act(() => hook.result.current.prepareMove());
  hook.tops.reverse(); hook.rerender();
  hook.nodes.forEach((node) => expect(node.animate).not.toHaveBeenCalled());
});
