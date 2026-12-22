export const SUBTASK_COMPLETION_MOVE_DELAY_MS = 3000;
export const SUBTASK_COMPLETION_MOVE_ANIMATION_MS = 350;

// Keep surviving rows in their displayed positions; append new rows in server order.
export function keepSubtaskOrder<T>(current: T[], incoming: T[], key: (row: T) => string): T[] {
  const positions = new Map(current.map((row, index) => [key(row), index]));
  return [...incoming].sort(
    (a, b) => (positions.get(key(a)) ?? current.length) - (positions.get(key(b)) ?? current.length),
  );
}
