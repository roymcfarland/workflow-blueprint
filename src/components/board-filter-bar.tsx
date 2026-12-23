import type { RefObject } from "react";
import { itemPriorities, priorityLabels } from "@/lib/domain";
import { hasTaskFilters, type TaskFilterCriteria } from "@/lib/task-filter";

const controlClass = "blueprint-control h-8 min-h-7 min-w-0 w-full rounded-md px-2 text-sm outline-none focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2";

export function BoardFilterBar({ criteria, onChange, onClear, labels, matchingCount, totalCount, searchRef }: {
  criteria: TaskFilterCriteria;
  onChange: (criteria: TaskFilterCriteria) => void;
  onClear: () => void;
  labels: string[];
  matchingCount: number;
  totalCount: number;
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="space-y-2 lg:shrink-0" data-board-filter-bar>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 basis-full space-y-1 text-xs font-semibold text-text-muted sm:min-w-48 sm:flex-1 sm:basis-auto">
          <span>Search tasks</span>
          <input
            className={controlClass}
            onChange={(event) => onChange({ ...criteria, query: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape" && criteria.query !== "") {
                event.preventDefault();
                onChange({ ...criteria, query: "" });
              }
            }}
            placeholder="Search tasks"
            ref={searchRef}
            type="search"
            value={criteria.query}
          />
        </label>
        <label className="min-w-0 flex-1 space-y-1 text-xs font-semibold text-text-muted sm:max-w-40">
          <span>Priority</span>
          <select className={controlClass} value={criteria.priority} onChange={(event) => onChange({ ...criteria, priority: event.target.value as TaskFilterCriteria["priority"] })}>
            <option value="">All priorities</option>
            {itemPriorities.map((priority) => <option key={priority} value={priority}>{priorityLabels[priority]}</option>)}
          </select>
        </label>
        <label className="min-w-0 flex-1 space-y-1 text-xs font-semibold text-text-muted sm:max-w-40">
          <span>Due</span>
          <select className={controlClass} value={criteria.due} onChange={(event) => onChange({ ...criteria, due: event.target.value as TaskFilterCriteria["due"] })}>
            <option value="">Any due date</option>
            <option value="overdue">Overdue</option>
            <option value="today">Today</option>
            <option value="next7">Next 7 days</option>
            <option value="none">No due date</option>
          </select>
        </label>
        {labels.length > 0 ? (
          <label className="min-w-0 flex-1 space-y-1 text-xs font-semibold text-text-muted sm:max-w-40">
            <span>Label</span>
            <select className={controlClass} value={criteria.label} onChange={(event) => onChange({ ...criteria, label: event.target.value })}>
              <option value="">All labels</option>
              {labels.map((label) => <option key={label} value={label}>{label}</option>)}
            </select>
          </label>
        ) : null}
      </div>
      <div aria-live="polite" className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
        {hasTaskFilters(criteria) ? <>
          <span>Showing {matchingCount} of {totalCount} tasks</span>
          <button className="blueprint-action min-h-7 rounded-md px-2 text-sm font-semibold" onClick={onClear} type="button">Clear filters</button>
        </> : null}
      </div>
    </div>
  );
}
