import { expect, test } from "vitest";
import { keepSubtaskOrder } from "@/lib/subtask-order";

test("retains surviving positions, removes absent rows, and appends new rows in incoming order", () => {
  const current = ["a", "removed", "b", "c"];
  const incoming = ["c", "new1", "b", "new2", "a"];
  expect(keepSubtaskOrder(current, incoming, (id) => id)).toEqual(["a", "b", "c", "new1", "new2"]);
  expect(incoming).toEqual(["c", "new1", "b", "new2", "a"]);
});
