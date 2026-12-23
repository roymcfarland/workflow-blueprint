import type { SerializedTask } from "@/lib/data";
import type { ItemPriority } from "@/lib/domain";

export type TaskFilterCriteria = {
  query: string;
  priority: ItemPriority | "";
  due: "overdue" | "today" | "next7" | "none" | "";
  label: string;
};

export const EMPTY_TASK_FILTER: TaskFilterCriteria = {
  query: "", priority: "", due: "", label: "",
};

// Due dates are stored as UTC-midnight, date-only values. Express "today" on the
// same UTC-midnight basis (built from the viewer's local calendar day) so the
// overdue / due-soon comparison compares calendar days, not instants.
export function startOfTodayUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

export function isOverdue(task: SerializedTask) {
  if (!task.dueDate || task.completedAt || !["ON_DECK", "IN_PROGRESS", "DONE"].includes(task.status)) {
    return false;
  }
  return new Date(task.dueDate) < startOfTodayUtc();
}

export function hasTaskFilters(criteria: TaskFilterCriteria): boolean {
  return Boolean(criteria.query.trim() || criteria.priority || criteria.due || criteria.label);
}

export function filterTasks<T extends SerializedTask>(tasks: T[], criteria: TaskFilterCriteria): T[] {
  const query = criteria.query.trim().toLowerCase();
  const today = startOfTodayUtc();
  const lastDay = new Date(today);
  lastDay.setUTCDate(today.getUTCDate() + 6);

  return tasks.filter((task) => {
    if (query && ![
      task.title, task.description ?? "", ...task.subtasks.map((subtask) => subtask.title),
      ...(task.labels ?? []).map((label) => label.text),
    ].some((text) => text.toLowerCase().includes(query))) return false;
    if (criteria.priority && task.priority !== criteria.priority) return false;
    if (criteria.label && !task.labels?.some((label) => label.text === criteria.label)) return false;
    switch (criteria.due) {
      case "overdue": return isOverdue(task);
      case "none": return !task.dueDate;
      case "today": return Boolean(task.dueDate && new Date(task.dueDate).getTime() === today.getTime());
      case "next7": return Boolean(task.dueDate && new Date(task.dueDate) >= today && new Date(task.dueDate) <= lastDay);
      default: return true;
    }
  });
}
