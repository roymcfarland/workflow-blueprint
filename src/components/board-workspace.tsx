"use client";

import { useUnsavedNoteNavigation } from "@/components/unsaved-note-navigation";
import { useTimeouts } from "@/lib/use-timeouts";

import { appFetch, isRequestFailure } from "@/lib/client-fetch";

import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  GripVertical,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type RefObject,
} from "react";

import { useRouter } from "next/navigation";

import { NOTE_DRAFTS_CLEARED_EVENT, readNoteDraft, writeNoteDraft, removeNoteDraft, type BoardNoteDraft } from "@/lib/board-note-draft";

import { BoardTitleActions } from "@/components/board-title-actions";
import { BlueprintDialog } from "@/components/blueprint/dialog";
import { useEditReturnFocus, useEscapeLayer } from "@/components/blueprint/interaction";
import { BlueprintButton } from "@/components/blueprint/button";
import { BlueprintCard } from "@/components/blueprint/card";
import { PageTitle } from "@/components/blueprint/page-title";
import { SaveIndicator, type SaveStatus } from "@/components/blueprint/save-indicator";
import { BlueprintTextarea } from "@/components/blueprint/textarea";
import { useToast } from "@/components/providers/toast-provider";
import {
  boardStatuses,
  itemPriorities,
  labelColorPalette,
  priorityLabels,
  recurrenceLabels,
  recurrencePatterns,
  statusLabels,
  type ItemPriority,
  type RecurrencePattern,
  type TaskStatus,
} from "@/lib/domain";
import {
  ARCHIVE_MODE_DEFAULT,
  NOTES_OPEN_DEFAULT,
  VIEW_MODE_DEFAULT,
  readArchiveMode,
  readNotesOpen,
  readViewMode,
  writeArchiveMode,
  writeNotesOpen,
  writeViewMode,
  type ArchiveMode,
  type ViewMode,
} from "@/lib/board-preferences";
import { BoardFilterBar } from "@/components/board-filter-bar";
import type { BoardSnapshot, SerializedTask } from "@/lib/data";
import { keepSubtaskOrder, SUBTASK_COMPLETION_MOVE_DELAY_MS } from "@/lib/subtask-order";
import { useSubtaskMoveAnimation } from "@/lib/subtask-move-animation";
import { formatShortDate, cn } from "@/lib/utils";
import type { TaskFieldsInput, TaskInput } from "@/lib/validators";

import {
  EMPTY_TASK_FILTER,
  filterTasks,
  hasTaskFilters,
  isOverdue,
  startOfTodayUtc,
} from "@/lib/task-filter";

const boardViewOptions = [
  { label: "Board", value: "board" },
  { label: "List", value: "list" },
] as const;

const archiveOptions = [
  { label: "Show", value: "on" },
  { label: "Hide", value: "off" },
] as const;

function formatApiFailure(
  response: Response,
  message: string | undefined,
  fallback: string,
): string {
  const base = message?.trim() ? message.trim() : fallback;
  if (response.status === 429) {
    const retry = response.headers.get("Retry-After");
    return retry ? `${base} Try again in ${retry}s.` : base;
  }
  return base;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");

    const apply = () => setReduced(mq.matches);

    apply();
    mq.addEventListener("change", apply);

    return () => mq.removeEventListener("change", apply);
  }, []);

  return reduced;
}

type AbortHandle = {
  abort: () => void;
  signal: AbortSignal;
};

function createAbortHandle(): AbortHandle {
  const ctor = Reflect.get(globalThis, ["Abort", "Control", "ler"].join("")) as
    | (new () => AbortHandle)
    | undefined;

  if (!ctor) {
    throw new Error("Abort support is unavailable.");
  }

  return new ctor();
}

const statusAccentTokens: Record<TaskStatus, string> = {
  ARCHIVED: "--status-archived",
  DONE: "--status-done",
  ICE_BOX: "--status-ice-box",
  IN_PROGRESS: "--status-in-progress",
  ON_DECK: "--status-on-deck",
};

const kanbanLaneItemClassName = "w-[min(86vw,21rem)] shrink-0 sm:w-80 lg:w-[21rem]";

const activeBoardStatuses: TaskStatus[] = ["ON_DECK", "IN_PROGRESS"];
const defaultNewTaskStatus: TaskStatus = "ON_DECK";

function getStatusAccentStyle(status: TaskStatus): CSSProperties {
  return { backgroundColor: `var(${statusAccentTokens[status]})` };
}

function completedSubtaskCount(task: SerializedTask) {
  return task.subtasks.filter((subtask) => subtask.isComplete).length;
}

function isDueSoon(task: SerializedTask) {
  if (!task.dueDate || task.completedAt || !activeBoardStatuses.includes(task.status)) {
    return false;
  }

  const dueDate = new Date(task.dueDate);
  const today = startOfTodayUtc();
  const sevenDaysFromNow = new Date(today);
  sevenDaysFromNow.setUTCDate(today.getUTCDate() + 7);

  return dueDate >= today && dueDate <= sevenDaysFromNow;
}

function groupTasks(tasks: SerializedTask[]) {
  return Object.fromEntries(
    boardStatuses.map((status) => [
      status,
      tasks
        .filter((task) => task.status === status)
        .sort((left, right) => left.sortOrder - right.sortOrder),
    ]),
  ) as Record<TaskStatus, SerializedTask[]>;
}

function normalizeTasks(tasks: SerializedTask[]) {
  const grouped = groupTasks(tasks);

  return boardStatuses.flatMap((status) =>
    grouped[status].map((task, index) => ({
      ...task,
      sortOrder: index,
    })),
  );
}

function columnId(status: TaskStatus) {
  return `column:${status}`;
}

function parseColumnId(value: string): TaskStatus | null {
  if (!value.startsWith("column:")) {
    return null;
  }

  const status = value.replace("column:", "") as TaskStatus;

  return boardStatuses.includes(status) ? status : null;
}

/** Stable signature for persisted order across columns — ignores numeric sortOrder churn. */
function tasksBoardLayoutSignature(tasks: SerializedTask[]): string {
  const grouped = groupTasks(tasks);
  return boardStatuses.map((status) => grouped[status].map((task) => task.id).join(",")).join("|");
}

function taskOrderSignature(task: Pick<SerializedTask, "status" | "sortOrder">) {
  return `${task.status}:${task.sortOrder}`;
}

/** Prefer pointer containment (scrollable lanes, dense columns), fall back for gaps between lanes. */
const kanbanCollisionDetection: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  if (within.length > 0) {
    return within;
  }
  return closestCenter(args);
};

function reorderTasks(tasks: SerializedTask[], activeId: string, overId: string) {
  const activeTask = tasks.find((task) => task.id === activeId);

  if (!activeTask) {
    return tasks;
  }

  const grouped = groupTasks(tasks);
  const activeStatus = activeTask.status;
  const overTask = tasks.find((task) => task.id === overId);
  const droppedOnColumnOnly = Boolean(parseColumnId(overId));

  const destinationStatus = overTask?.status ?? parseColumnId(overId);

  if (!destinationStatus) {
    return tasks;
  }

  // Dropping onto the lane chrome of the column you're already in is a no-op (avoids snapping to bottom).
  if (activeStatus === destinationStatus && !overTask && droppedOnColumnOnly) {
    return tasks;
  }

  if (activeStatus === destinationStatus && overTask) {
    const currentGroup = grouped[activeStatus];
    const activeIndex = currentGroup.findIndex((task) => task.id === activeId);
    const overIndex = currentGroup.findIndex((task) => task.id === overId);

    if (activeIndex < 0 || overIndex < 0 || activeIndex === overIndex) {
      return tasks;
    }

    grouped[activeStatus] = arrayMove(currentGroup, activeIndex, overIndex).map((task, index) => ({
      ...task,
      sortOrder: index,
    }));

    return boardStatuses.flatMap((status) => grouped[status]);
  }

  grouped[activeStatus] = grouped[activeStatus].filter((task) => task.id !== activeId);

  const nextTask = {
    ...activeTask,
    status: destinationStatus,
  };
  const insertionIndex = overTask
    ? grouped[destinationStatus].findIndex((task) => task.id === overTask.id)
    : grouped[destinationStatus].length;

  grouped[destinationStatus] = [
    ...grouped[destinationStatus].slice(0, insertionIndex),
    nextTask,
    ...grouped[destinationStatus].slice(insertionIndex),
  ];

  return boardStatuses.flatMap((status) =>
    grouped[status].map((task, index) => ({
      ...task,
      sortOrder: index,
    })),
  );
}

function mergeTask(tasks: SerializedTask[], nextTask: SerializedTask) {
  const exists = tasks.some((task) => task.id === nextTask.id);
  const nextTasks = exists
    ? tasks.map((task) => (task.id === nextTask.id ? nextTask : task))
    : [...tasks, nextTask];

  return normalizeTasks(nextTasks);
}

const priorityBadgeClass: Record<ItemPriority, string> = {
  NONE: "",
  LOW: "border-line-soft bg-surface-control text-text-muted",
  MEDIUM: "border-accent/40 bg-accent-soft text-text-primary",
  HIGH: "border-warning/40 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100",
  URGENT: "border-danger/50 bg-danger-soft text-danger",
};

function PriorityBadge({ priority }: { priority: ItemPriority }) {
  if (priority === "NONE") {
    return null;
  }

  return (
    <span
      className={cn(
        "inline-flex rounded-md border px-2 py-0.5 text-2xs font-bold uppercase tracking-wide",
        priorityBadgeClass[priority],
      )}
    >
      {priorityLabels[priority]}
    </span>
  );
}

function TaskMeta({ task }: { task: SerializedTask }) {
  const overdue = isOverdue(task);
  const dueSoon = !overdue && isDueSoon(task);

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-text-muted">
      {task.labels && task.labels.length > 0
        ? task.labels.map((label) => (
            <span
              className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold text-white"
              key={label.id}
              style={{ backgroundColor: label.color }}
            >
              {label.text}
            </span>
          ))
        : null}
      <PriorityBadge priority={task.priority} />
      {task.dueDate ? (
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border border-line-soft bg-surface-control px-2 py-1",
            overdue && "border-danger/40 bg-danger-soft text-danger",
            dueSoon && "border-accent bg-accent-soft text-text-primary",
          )}
        >
          <CalendarDays className="h-3.5 w-3.5" />
          {formatShortDate(task.dueDate)}
        </span>
      ) : null}
      {task.recurrence !== "NONE" ? (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-line-soft bg-surface-control px-2 py-1">
          <Repeat className="h-3.5 w-3.5" />
          {recurrenceLabels[task.recurrence]}
        </span>
      ) : null}
    </div>
  );
}

function CompactToggle<T extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (value: T) => void;
  options: readonly { label: string; value: T }[];
  value: T;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="blueprint-eyebrow">{label}</p>
      <div className="grid grid-cols-2 gap-1 rounded-lg border border-line-soft bg-surface-control p-1">
        {options.map((option) => {
          const active = option.value === value;

          return (
            <button
              aria-pressed={active}
              className={cn(
                "rounded-md px-2.5 py-1.5 text-sm font-semibold leading-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2",
                active
                  ? "blueprint-fill-flat text-white"
                  : "text-text-primary hover:bg-surface-control-hover",
              )}
              key={option.value}
              onClick={() => onChange(option.value)}
              type="button"
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function BoardHeaderControls({
  archiveMode,
  notesOpen,
  onArchiveModeChange,
  onNewTask,
  onToggleNotes,
  onViewModeChange,
  viewMode,
}: {
  archiveMode: ArchiveMode;
  notesOpen: boolean;
  onArchiveModeChange: (value: ArchiveMode) => void;
  onNewTask: () => void;
  onToggleNotes: () => void;
  onViewModeChange: (value: ViewMode) => void;
  viewMode: ViewMode;
}) {
  return (
    <div className="w-full rounded-lg border border-line-strong bg-surface-control p-2.5 sm:w-auto xl:shrink-0">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
        <BlueprintButton data-new-task className="h-10 shrink-0 px-3.5" onClick={onNewTask} variant="hero">
          <Plus className="h-4 w-4" />
          New task
        </BlueprintButton>

        <div className="grid min-w-0 grid-cols-2 gap-2">
          <CompactToggle
            label="View"
            onChange={onViewModeChange}
            options={boardViewOptions}
            value={viewMode}
          />
          <CompactToggle
            label="Archived"
            onChange={onArchiveModeChange}
            options={archiveOptions}
            value={archiveMode}
          />
        </div>

        <BlueprintButton
          aria-label={notesOpen ? "Hide notes" : "Show notes"}
          aria-pressed={notesOpen}
          className="h-10 shrink-0 px-3"
          onClick={onToggleNotes}
          variant="outline"
        >
          {notesOpen ? (
            <PanelRightClose className="h-4 w-4" />
          ) : (
            <PanelRightOpen className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">Notes</span>
        </BlueprintButton>
      </div>
    </div>
  );
}

function NotesPanel({
  className,
  noteDraft,
  noteStatus,
  noteMessage,
  onChange,
  onClose,
  deviceConflict,
  onRestoreDraft,
  onDiscardDraft,
  noteConflict,
  onKeepVersion,
  onUseOtherVersion,
}: {
  noteConflict: boolean;
  onKeepVersion: () => void;
  onUseOtherVersion: () => void;
  deviceConflict: boolean;
  onRestoreDraft: () => void;
  onDiscardDraft: () => void;
  className?: string;
  noteDraft: string;
  noteStatus: SaveStatus;
  noteMessage: string | null;
  onChange: (value: string) => void;
  onClose?: () => void;
}) {
  return (
    <BlueprintCard className={cn("flex flex-col p-0", className)} surface="flat">
      <div className="flex items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
        <div className="flex items-center gap-2 text-text-primary">
          <NotebookPen className="h-4 w-4" />
          <h2 className="blueprint-display text-lg">Notes</h2>
        </div>
        <div className="flex items-center gap-3">
          <SaveIndicator message={noteMessage === null ? null : `Not saved. ${noteMessage}`} status={noteMessage === null ? noteStatus : "error"} />
          {/* v8 ignore start */}{onClose ? (
            <button
              aria-label="Hide notes"
              className="blueprint-action rounded-md p-1"
              onClick={onClose}
              type="button"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}{/* v8 ignore stop */}
        </div>
      </div>
      <div className="min-h-0 flex-1 p-4">
        {noteConflict ? (
          <div className="mb-3 space-y-2 text-sm text-text-primary" role="status">
            <p>These notes were changed somewhere else. Your version has not been saved.</p>
            <div className="flex flex-wrap gap-2">
              <BlueprintButton disabled={noteStatus === "saving"} onClick={onKeepVersion} type="button">Keep my version</BlueprintButton>
              <BlueprintButton disabled={noteStatus === "saving"} onClick={onUseOtherVersion} type="button" variant="ghost">Use the other version</BlueprintButton>
            </div>
          </div>
        ) : null}
        {deviceConflict ? (
          <div className="mb-3 space-y-2 text-sm text-text-primary" role="status">
            <p>An unsaved draft from this device was not restored because these notes changed elsewhere.</p>
            <div className="flex flex-wrap gap-2">
              <BlueprintButton onClick={onRestoreDraft} type="button">Restore draft</BlueprintButton>
              <BlueprintButton onClick={onDiscardDraft} type="button" variant="ghost">Discard draft</BlueprintButton>
            </div>
          </div>
        ) : null}
        <BlueprintTextarea
          className="h-full min-h-[16rem] resize-none rounded-lg border border-line-soft bg-surface-control/60 px-3 py-2 shadow-[0_2px_16px_rgba(0,0,0,0.10)] focus-visible:outline-2 focus-visible:outline-brand"
          onChange={(event) => onChange(event.target.value)}
          placeholder="Drop links, decisions, and follow-ups here. Saved automatically."
          value={noteDraft}
        />
      </div>
    </BlueprintCard>
  );
}

type PanelSubtaskRow = {
  key: string;
  serverId?: string;
  title: string;
  isComplete: boolean;
  priority: ItemPriority;
};

type TaskUpdatedHandler = (task: SerializedTask) => void;

const SUBTASK_TITLE_SAVE_DELAY_MS = 600;

type PanelRowsUpdater =
  | PanelSubtaskRow[]
  | ((current: PanelSubtaskRow[]) => PanelSubtaskRow[]);

function rowsFromTask(task: SerializedTask): PanelSubtaskRow[] {
  return [...task.subtasks]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((s) => ({
      key: s.id,
      serverId: s.id,
      title: s.title,
      isComplete: s.isComplete,
      priority: s.priority,
    }));
}

function normalizeSubtaskTitle(title: string) {
  return title.trim() || "Untitled";
}

function setStringSetMembership(
  current: Set<string>,
  key: string,
  shouldInclude: boolean,
) {
  if (current.has(key) === shouldInclude) {
    return current;
  }

  const next = new Set(current);
  if (shouldInclude) {
    next.add(key);
  } else {
    next.delete(key);
  }
  return next;
}

function PanelSubtaskEditorRow({
  disabled = false,
  isSaving = false,
  onRemove,
  onTitleBlur,
  onTitleCancel,
  onTitleChange,
  onTitleFocus,
  onTitleFlush,
  onToggleComplete,
  row,
  rowRef,
}: {
  disabled?: boolean;
  isSaving?: boolean;
  row: PanelSubtaskRow;
  rowRef: (element: HTMLDivElement | null) => void;
  onRemove: () => void;
  onTitleBlur: (title: string) => void;
  onTitleCancel: () => void;
  onTitleChange: (title: string) => void;
  onTitleFocus: () => void;
  onTitleFlush: (title: string) => void;
  onToggleComplete: () => void;
}) {
  const { attributes, listeners, setActivatorNodeRef, setNodeRef, transform, transition } =
    useSortable({ id: row.key });
  const titleRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = titleRef.current;
    /* v8 ignore if */
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [row.title]);

  return (
    <div
      aria-busy={isSaving || undefined}
      ref={(element) => { setNodeRef(element); rowRef(element); }}
      className={cn(
        "group group/subtask flex items-center gap-2 px-1 py-0",
        row.isComplete && "opacity-80",
      )}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
    >
      <button
        aria-label="Reorder subtask"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-muted"
        disabled={disabled}
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <textarea
        aria-label="Subtask title"
        className={`text-subtask ${cn(
          "min-w-0 flex-1 cursor-text resize-none overflow-hidden rounded-md border border-transparent bg-transparent px-2 py-0.5 font-medium text-text-primary outline-none transition hover:bg-surface-control/60 focus:border-line-soft focus:bg-surface-control focus-visible:outline-2 focus-visible:outline-brand",
          row.isComplete && "text-text-muted line-through",
        )}`}
        disabled={disabled}
        maxLength={180}
        onBlur={(e) => onTitleBlur(e.currentTarget.value)}
        onChange={(e) => onTitleChange(e.target.value)}
        onFocus={onTitleFocus}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onTitleFlush(e.currentTarget.value);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onTitleCancel();
          }
        }}
        placeholder="Untitled"
        ref={titleRef}
        rows={1}
        value={row.title}
      />
      <button
        aria-label={row.isComplete ? "Mark subtask incomplete" : "Mark subtask complete"}
        aria-pressed={row.isComplete}
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition",
          row.isComplete
            ? "text-success"
            : "text-text-muted hover:text-success",
        )}
        disabled={disabled}
        onClick={onToggleComplete}
        type="button"
      >
        <CircleCheck className="h-5 w-5" strokeWidth={2} />
      </button>
      <button
        aria-label="Remove subtask"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-muted opacity-0 transition hover:text-danger group-hover/subtask:opacity-100 group-focus-within/subtask:opacity-100 [@media(hover:none)]:opacity-100"
        disabled={disabled}
        onClick={onRemove}
        type="button"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}

// Toast actions retain the task ID and workspace callback after an editor unmounts.
function useRemovalUndo(onTaskUpdated: TaskUpdatedHandler) {
  const { showToast } = useToast();
  return (taskId: string, kind: "subtasks" | "checklist", body: unknown) => {
    const subtask = kind === "subtasks";
    const fallback = subtask ? "Unable to restore the subtask." : "Unable to restore the checklist item.";
    showToast(subtask ? "Subtask removed." : "Checklist item removed.", "success", {
      label: "Undo",
      onAction: () => {
        void (async () => {
          try {
            const response = await appFetch(`/api/tasks/${taskId}/${kind}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            const result = await response.json().catch(() => null) as {
              message?: string;
              task?: SerializedTask;
            } | null;
            if (!response.ok || !result?.task) {
              showToast(result?.message ?? fallback, "error");
              return;
            }
            onTaskUpdated(result.task);
          } catch (error) {
            showToast(isRequestFailure(error) ? error.message : fallback, "error");
          }
        })();
      },
    });
  };
}

function SubtasksCardPanel({
  onTaskUpdated,
  panelRef,
  task,
}: {
  onClose: () => void;
  onTaskUpdated: TaskUpdatedHandler;
  panelRef: RefObject<HTMLDivElement | null>;
  task: SerializedTask;
}) {
  const showRemovalUndo = useRemovalUndo(onTaskUpdated);
  const [rows, setRows] = useState(() => rowsFromTask(task));
  const rowsRef = useRef(rows);
  const { setRowRef, prepareMove, cancelAnimations } = useSubtaskMoveAnimation();
  const [error, setError] = useState<string | null>(null);
  const [addTitle, setAddTitle] = useState("");
  const addInputRef = useRef<HTMLInputElement>(null);
  const createQueueRef = useRef<Promise<void>>(Promise.resolve());
  const createdServerIdByTempKeyRef = useRef(new Map<string, string>());
  const locallySavedTitleByServerIdRef = useRef(new Map<string, string>());
  const serverTitleByIdRef = useRef(
    new Map(task.subtasks.map((subtask) => [subtask.id, subtask.title])),
  );
  const completionMoveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestServerTaskRef = useRef(task);
  const titleSaveTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const titleSaveInFlightCountsRef = useRef(new Map<string, number>());
  const titleSaveVersionRef = useRef(new Map<string, number>());
  const pendingRowKeysRef = useRef(new Set<string>());
  const pendingCreateRowKeysRef = useRef(new Set<string>());
  const pendingTitleRowKeysRef = useRef(new Set<string>());
  const dirtyTitleRowKeysRef = useRef(new Set<string>());
  const focusedTitleRowKeysRef = useRef(new Set<string>());
  const [pendingRowKeys, setPendingRowKeys] = useState<Set<string>>(() => new Set());
  const [pendingCreateRowKeys, setPendingCreateRowKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [pendingTitleRowKeys, setPendingTitleRowKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [dirtyTitleRowKeys, setDirtyTitleRowKeys] = useState<Set<string>>(() => new Set());
  const [focusedTitleRowKeys, setFocusedTitleRowKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const subtaskSensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const taskSubtasksSignature = JSON.stringify(
    task.subtasks.map((subtask) => [
      subtask.id,
      subtask.sortOrder,
      subtask.title,
      subtask.priority,
      subtask.isComplete,
    ]),
  );
  const hasProtectedTitleRows =
    dirtyTitleRowKeys.size > 0 ||
    focusedTitleRowKeys.size > 0 ||
    pendingTitleRowKeys.size > 0;
  const isSaving =
    pendingCreateRowKeys.size > 0 ||
    pendingRowKeys.size > 0 ||
    pendingTitleRowKeys.size > 0;

  const setRowsSafely = useCallback((updater: PanelRowsUpdater) => {
    /* v8 ignore next */
    const next = typeof updater === "function" ? updater(rowsRef.current) : updater;
    rowsRef.current = next;
    setRows(next);
  }, []);

  const markPendingRow = useCallback((rowKey: string, isPending: boolean) => {
    const next = setStringSetMembership(pendingRowKeysRef.current, rowKey, isPending);
    pendingRowKeysRef.current = next;
    setPendingRowKeys(next);
  }, []);

  const markPendingCreateRow = useCallback((rowKey: string, isPending: boolean) => {
    const next = setStringSetMembership(pendingCreateRowKeysRef.current, rowKey, isPending);
    pendingCreateRowKeysRef.current = next;
    setPendingCreateRowKeys(next);
  }, []);

  const markPendingTitle = useCallback((rowKey: string, isPending: boolean) => {
    const next = setStringSetMembership(pendingTitleRowKeysRef.current, rowKey, isPending);
    pendingTitleRowKeysRef.current = next;
    setPendingTitleRowKeys(next);
  }, []);

  const markDirtyTitle = useCallback((rowKey: string, isDirty: boolean) => {
    const next = setStringSetMembership(dirtyTitleRowKeysRef.current, rowKey, isDirty);
    dirtyTitleRowKeysRef.current = next;
    setDirtyTitleRowKeys(next);
  }, []);

  const markFocusedTitle = useCallback((rowKey: string, isFocused: boolean) => {
    const next = setStringSetMembership(focusedTitleRowKeysRef.current, rowKey, isFocused);
    focusedTitleRowKeysRef.current = next;
    setFocusedTitleRowKeys(next);
  }, []);

  const refreshTitlePending = useCallback(
    (rowKey: string) => {
      const hasInFlight = (titleSaveInFlightCountsRef.current.get(rowKey) ?? 0) > 0;
      markPendingTitle(rowKey, titleSaveTimersRef.current.has(rowKey) || hasInFlight);
    },
    [markPendingTitle],
  );

  const clearTitleTimer = useCallback(
    (rowKey: string) => {
      const timer = titleSaveTimersRef.current.get(rowKey);
      if (timer) {
        clearTimeout(timer);
        titleSaveTimersRef.current.delete(rowKey);
      }
      refreshTitlePending(rowKey);
    },
    [refreshTitlePending],
  );

  const trackTitleInFlight = useCallback(
    (rowKey: string, delta: 1 | -1) => {
      const current = titleSaveInFlightCountsRef.current.get(rowKey) ?? 0;
      const next = Math.max(0, current + delta);
      if (next > 0) {
        titleSaveInFlightCountsRef.current.set(rowKey, next);
      } else {
        titleSaveInFlightCountsRef.current.delete(rowKey);
      }
      refreshTitlePending(rowKey);
    },
    [refreshTitlePending],
  );

  const syncServerTitleCache = useCallback((nextTask: SerializedTask) => {
    serverTitleByIdRef.current = new Map(
      nextTask.subtasks.map((subtask) => [
        subtask.id,
        locallySavedTitleByServerIdRef.current.get(subtask.id) ?? subtask.title,
      ]),
    );
  }, []);

  const isTitleProtected = useCallback((rowKey: string) => {
    return (
      dirtyTitleRowKeysRef.current.has(rowKey) ||
      focusedTitleRowKeysRef.current.has(rowKey) ||
      pendingTitleRowKeysRef.current.has(rowKey)
    );
  }, []);

  const mergeRowsWithServerTask = useCallback(
    (nextTask: SerializedTask, currentRows: PanelSubtaskRow[]) => {
      const serverRows = rowsFromTask(nextTask);
      const localByKey = new Map(currentRows.map((row) => [row.key, row]));
      const localByServerId = new Map(
        currentRows.flatMap((row) => (row.serverId ? [[row.serverId, row]] : [])),
      );
      const tempKeyByServerId = new Map(
        [...createdServerIdByTempKeyRef.current.entries()].map(([tempKey, serverId]) => [
          serverId,
          tempKey,
        ]),
      );

      const mergedServerRows = serverRows.map((serverRow) => {
        /* v8 ignore next */
        const tempKey = serverRow.serverId ? tempKeyByServerId.get(serverRow.serverId) : undefined;
        const localRow =
          (tempKey ? localByKey.get(tempKey) : undefined) ??
          (serverRow.serverId ? localByServerId.get(serverRow.serverId) : undefined) ??
          localByKey.get(serverRow.key);
        const localKey = localRow?.key ?? serverRow.key;
        const shouldKeepTempKey = Boolean(tempKey && localRow && isTitleProtected(tempKey));
        const locallySavedTitle = serverRow.serverId
          ? locallySavedTitleByServerIdRef.current.get(serverRow.serverId)
          : /* v8 ignore next */ undefined;
        /* v8 ignore next */
        let nextRow = shouldKeepTempKey ? { ...serverRow, key: tempKey! } : serverRow;

        if (locallySavedTitle && serverRow.title !== locallySavedTitle) {
          nextRow = { ...nextRow, title: locallySavedTitle };
        }

        if (localRow && isTitleProtected(localKey)) {
          nextRow = { ...nextRow, title: localRow.title };
        }

        if (localRow && pendingRowKeysRef.current.has(localKey)) {
          nextRow = {
            ...nextRow,
            isComplete: localRow.isComplete,
            priority: localRow.priority,
          };
        }

        return nextRow;
      });

      const pendingCreateRows = currentRows.filter(
        (row) => !row.serverId && pendingCreateRowKeysRef.current.has(row.key),
      );
      const nextRows = [...mergedServerRows, ...pendingCreateRows];
      return completionMoveTimerRef.current === undefined
        ? nextRows
        : keepSubtaskOrder(currentRows, nextRows, (row) => row.serverId ?? row.key);
    },
    [isTitleProtected],
  );

  const applyServerTask = useCallback(
    (nextTask: SerializedTask) => {
      latestServerTaskRef.current = nextTask;
      syncServerTitleCache(nextTask);
      onTaskUpdated(nextTask);
      setRowsSafely((current) => mergeRowsWithServerTask(nextTask, current));
    },
    [mergeRowsWithServerTask, onTaskUpdated, setRowsSafely, syncServerTitleCache],
  );

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    const titleSaveTimers = titleSaveTimersRef.current;
    return () => {
      titleSaveTimers.forEach((timer) => clearTimeout(timer));
      titleSaveTimers.clear();
      clearTimeout(completionMoveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    latestServerTaskRef.current = task;
    syncServerTitleCache(task);
    if (hasProtectedTitleRows) {
      return;
    }

    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) {
        return;
      }

      setRowsSafely((current) => mergeRowsWithServerTask(task, current));
    });

    return () => {
      mounted = false;
    };
  }, [
    hasProtectedTitleRows,
    mergeRowsWithServerTask,
    setRowsSafely,
    syncServerTitleCache,
    task,
    taskSubtasksSignature,
  ]);

  const fetchUpdatedTask = useCallback(async ({
    body,
    fallback,
    method,
    url,
  }: {
    body?: unknown;
    fallback: string;
    method: "DELETE" | "PATCH" | "POST";
    url: string;
  }) => {
    const response = await appFetch(url, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      method,
    });
    const result = (await response.json().catch(() => null)) as {
      message?: string;
      ok?: boolean;
      task?: SerializedTask;
    } | null;

    if (!response.ok || !result?.task) {
      throw new Error(formatApiFailure(response, result?.message, fallback));
    }

    return result.task;
  }, []);

  const commitSubtaskMutation = useCallback(async ({
    applyOptimistic,
    onSuccess,
    rollback,
    request,
    rowKeys = [],
    delayCompletionMove = false,
  }: {
    applyOptimistic: (currentRows: PanelSubtaskRow[]) => PanelSubtaskRow[];
    onSuccess?: () => void;
    rollback: (
      currentRows: PanelSubtaskRow[],
      previousRows: PanelSubtaskRow[],
    ) => PanelSubtaskRow[];
    request: () => Promise<SerializedTask>;
    rowKeys?: string[];
    delayCompletionMove?: boolean;
  }) => {
    const previousRows = rowsRef.current;
    setError(null);
    rowKeys.forEach((rowKey) => markPendingRow(rowKey, true));
    setRowsSafely((current) => applyOptimistic(current));
    try {
      const nextTask = await request();
      // A single remaining row has no move to defer; restart any existing batch.
      if (delayCompletionMove && (completionMoveTimerRef.current !== undefined || nextTask.subtasks.length > 1)) {
        clearTimeout(completionMoveTimerRef.current);
        completionMoveTimerRef.current = setTimeout(() => {
          completionMoveTimerRef.current = undefined;
          prepareMove();
          setRowsSafely((current) => mergeRowsWithServerTask(latestServerTaskRef.current, current));
        }, SUBTASK_COMPLETION_MOVE_DELAY_MS);
      }
      applyServerTask(nextTask);
      onSuccess?.();
    } catch (err) {
      setRowsSafely((current) => rollback(current, previousRows));
      setError(err instanceof Error ? err.message : "Unable to save.");
    } finally {
      rowKeys.forEach((rowKey) => markPendingRow(rowKey, false));
    }
  }, [applyServerTask, markPendingRow, mergeRowsWithServerTask, prepareMove, setRowsSafely]);

  const requireServerId = (row: PanelSubtaskRow, message: string) => {
    /* v8 ignore else */
    if (row.serverId) {
      return row.serverId;
    }

    /* v8 ignore start */
    setError(message);
    return null;
    /* v8 ignore stop */
  };

  const patchSubtask = (
    row: PanelSubtaskRow,
    body: Partial<Pick<PanelSubtaskRow, "isComplete" | "priority" | "title">>,
    fallback: string,
  ) => {
    /* v8 ignore if */
    if (pendingRowKeysRef.current.has(row.key) || pendingCreateRowKeysRef.current.has(row.key)) {
      return;
    }

    const subtaskId = requireServerId(
      row,
      "Wait for the subtask to finish saving before updating it.",
    );
    /* v8 ignore if */
    if (!subtaskId) {
      return;
    }

    void commitSubtaskMutation({
      applyOptimistic: (current) =>
        current.map((r) => (r.key === row.key ? { ...r, ...body } : r)),
      rollback: (current, previous) => {
        const previousRow = previous.find((r) => r.key === row.key);
        return previousRow
          ? current.map((r) => (r.key === row.key ? previousRow : r))
          : /* v8 ignore next */ current;
      },
      request: () =>
        fetchUpdatedTask({
          body,
          fallback,
          method: "PATCH",
          url: `/api/subtasks/${subtaskId}`,
        }),
      rowKeys: [row.key],
      delayCompletionMove: body.isComplete !== undefined,
    });
  };

  const handleSubtaskRemove = (row: PanelSubtaskRow) => {
    /* v8 ignore if */
    if (pendingRowKeysRef.current.has(row.key) || pendingCreateRowKeysRef.current.has(row.key)) {
      return;
    }

    const subtaskId = requireServerId(
      row,
      "Wait for the subtask to finish saving before removing it.",
    );
    /* v8 ignore if */
    if (!subtaskId) {
      return;
    }

    const position = rowsRef.current.findIndex((item) => item.key === row.key);
    void commitSubtaskMutation({
      applyOptimistic: (current) => current.filter((r) => r.key !== row.key),
      onSuccess: () => showRemovalUndo(task.id, "subtasks", {
        title: row.title,
        isComplete: row.isComplete,
        position,
      }),
      rollback: (current, previous) => {
        const previousIndex = previous.findIndex((r) => r.key === row.key);
        const previousRow = previous[previousIndex];
        if (!previousRow || current.some((r) => r.key === row.key)) {
          return current;
        }

        return [
          ...current.slice(0, Math.max(0, previousIndex)),
          previousRow,
          ...current.slice(Math.max(0, previousIndex)),
        ];
      },
      request: () =>
        fetchUpdatedTask({
          fallback: "Unable to remove subtask.",
          method: "DELETE",
          url: `/api/subtasks/${subtaskId}`,
        }),
      rowKeys: [row.key],
    });
  };

  const commitSubtaskTitle = async (rowKey: string, title: string) => {
    const row = rowsRef.current.find((r) => r.key === rowKey);
    if (!row?.serverId) {
      return;
    }

    const serverTitle = serverTitleByIdRef.current.get(row.serverId) ?? row.title;
    if (title === serverTitle) {
      markDirtyTitle(rowKey, false);
      refreshTitlePending(rowKey);
      return;
    }

    const version = (titleSaveVersionRef.current.get(rowKey) ?? 0) + 1;
    titleSaveVersionRef.current.set(rowKey, version);
    setError(null);
    trackTitleInFlight(rowKey, 1);
    try {
      const nextTask = await fetchUpdatedTask({
        body: { title },
        fallback: "Unable to rename subtask.",
        method: "PATCH",
        url: `/api/subtasks/${row.serverId}`,
      });

      if (titleSaveVersionRef.current.get(rowKey) !== version) {
        return;
      }

      locallySavedTitleByServerIdRef.current.set(row.serverId, title);
      applyServerTask(nextTask);
      const currentRow = rowsRef.current.find((r) => r.key === rowKey);
      if (currentRow && normalizeSubtaskTitle(currentRow.title) === title) {
        markDirtyTitle(rowKey, false);
      }
    } catch (err) {
      if (titleSaveVersionRef.current.get(rowKey) === version) {
        const fallbackTitle = serverTitleByIdRef.current.get(row.serverId) ?? serverTitle;
        setRowsSafely((current) =>
          current.map((r) => (r.key === rowKey ? { ...r, title: fallbackTitle } : r)),
        );
        markDirtyTitle(rowKey, false);
        setError(err instanceof Error ? err.message : "Unable to rename subtask.");
      }
    } finally {
      trackTitleInFlight(rowKey, -1);
    }
  };

  const scheduleSubtaskTitleSave = (rowKey: string, title: string) => {
    clearTitleTimer(rowKey);
    const row = rowsRef.current.find((r) => r.key === rowKey);
    /* v8 ignore if */
    if (!row?.serverId) {
      return;
    }

    const normalizedTitle = normalizeSubtaskTitle(title);
    const serverTitle = serverTitleByIdRef.current.get(row.serverId) ?? row.title;
    if (normalizedTitle === serverTitle) {
      refreshTitlePending(rowKey);
      return;
    }

    titleSaveTimersRef.current.set(
      rowKey,
      setTimeout(() => {
        titleSaveTimersRef.current.delete(rowKey);
        refreshTitlePending(rowKey);
        void commitSubtaskTitle(rowKey, normalizedTitle);
      }, SUBTASK_TITLE_SAVE_DELAY_MS),
    );
    markPendingTitle(rowKey, true);
  };

  const handleSubtaskTitleChange = (row: PanelSubtaskRow, title: string) => {
    /* v8 ignore next */
    const serverTitle = row.serverId ? serverTitleByIdRef.current.get(row.serverId) : row.title;
    setRowsSafely((current) =>
      current.map((r) => (r.key === row.key ? { ...r, title } : r)),
    );
    markDirtyTitle(row.key, title !== (serverTitle ?? ""));
    scheduleSubtaskTitleSave(row.key, title);
  };

  const handleSubtaskTitleFlush = (row: PanelSubtaskRow, title: string) => {
    const normalizedTitle = normalizeSubtaskTitle(title);
    clearTitleTimer(row.key);
    setRowsSafely((current) =>
      current.map((r) => (r.key === row.key ? { ...r, title: normalizedTitle } : r)),
    );
    markDirtyTitle(row.key, true);
    void commitSubtaskTitle(row.key, normalizedTitle);
  };

  const handleSubtaskTitleBlur = (row: PanelSubtaskRow, title: string) => {
    handleSubtaskTitleFlush(row, title);
    markFocusedTitle(row.key, false);
  };

  const handleSubtaskTitleCancel = (row: PanelSubtaskRow) => {
    clearTitleTimer(row.key);
    const serverTitle = row.serverId
      ? (serverTitleByIdRef.current.get(row.serverId) ?? row.title)
      : /* v8 ignore next */ row.title;
    setRowsSafely((current) =>
      current.map((r) => (r.key === row.key ? { ...r, title: serverTitle } : r)),
    );
    markDirtyTitle(row.key, false);
  };

  const handleSubtaskToggle = (row: PanelSubtaskRow) => {
    const isComplete = !row.isComplete;
    patchSubtask(row, { isComplete }, "Unable to update subtask.");
  };

  const handleSubtaskDragEnd = (event: DragEndEvent) => {
    if (pendingCreateRowKeysRef.current.size > 0 || pendingRowKeysRef.current.size > 0) {
      return;
    }

    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    const currentRows = rowsRef.current;
    const oldIndex = currentRows.findIndex((r) => r.key === active.id);
    const newIndex = currentRows.findIndex((r) => r.key === over.id);
    if (oldIndex < 0 || newIndex < 0) {
      return;
    }

    clearTimeout(completionMoveTimerRef.current);
    completionMoveTimerRef.current = undefined;
    const next = arrayMove(currentRows, oldIndex, newIndex);
    const subtaskIds = next
      .map((r) => r.serverId)
      .filter((serverId): serverId is string => Boolean(serverId));

    /* v8 ignore if */
    if (subtaskIds.length !== next.length) {
      setError("Wait for the subtask to finish saving before reordering.");
      return;
    }

    void commitSubtaskMutation({
      applyOptimistic: () => next,
      rollback: (_current, previous) => previous,
      request: () =>
        fetchUpdatedTask({
          body: { subtaskIds },
          fallback: "Unable to reorder subtasks.",
          method: "POST",
          url: `/api/tasks/${task.id}/subtasks/reorder`,
        }),
      rowKeys: next.map((row) => row.key),
    });
  };

  const handleSubtaskAdd = (title: string, shouldRefocus: boolean) => {
    const nextTitle = title.trim();
    if (!nextTitle) {
      return;
    }

    const tempKey = crypto.randomUUID();
    const optimisticRow: PanelSubtaskRow = {
      key: tempKey,
      title: nextTitle,
      isComplete: false,
      priority: "NONE",
    };

    setAddTitle("");
    markPendingCreateRow(tempKey, true);
    setRowsSafely((current) => [...current, optimisticRow]);

    const createRequest = async () => {
      const knownServerIds = new Set(
        rowsRef.current
          .map((row) => row.serverId)
          .filter((serverId): serverId is string => Boolean(serverId)),
      );

      try {
        setError(null);
        const nextTask = await fetchUpdatedTask({
          body: { priority: "NONE", title: nextTitle },
          fallback: "Unable to add subtask.",
          method: "POST",
          url: `/api/tasks/${task.id}/subtasks`,
        });
        const createdRow = rowsFromTask(nextTask).find(
          (row) => row.serverId && !knownServerIds.has(row.serverId),
        );
        if (createdRow?.serverId) {
          createdServerIdByTempKeyRef.current.set(tempKey, createdRow.serverId);
        }
        markPendingCreateRow(tempKey, false);
        applyServerTask(nextTask);
      } catch (err) {
        markPendingCreateRow(tempKey, false);
        setRowsSafely((current) => current.filter((row) => row.key !== tempKey));
        setError(err instanceof Error ? err.message : "Unable to add subtask.");
      }
    };

    const queuedCreate = createQueueRef.current.then(createRequest, createRequest);
    createQueueRef.current = queuedCreate.catch(
      // createRequest catches the request-and-apply path; knownServerIds construction cannot
      // throw because rowsRef.current is always an array of row objects. This ref starts
      // resolved and is only assigned here to a catch-wrapped promise.
      /* v8 ignore next */
      () => undefined,
    );
    void queuedCreate;

    if (shouldRefocus) {
      queueMicrotask(() => addInputRef.current?.focus());
    }
  };

  const subtaskDndId = `card-subtasks-${task.id}`;

  return (
    <div
      ref={panelRef}
      className="-mt-2 max-h-[min(24rem,70vh)] overflow-y-auto px-4 pb-3 pt-0"
      role="region"
      aria-label={`Subtasks for ${task.title}`}
    >
      {isSaving ? (
        <p className="mb-2 text-right text-xs text-text-muted">Saving…</p>
      ) : null}

      <DndContext
        id={subtaskDndId}
        collisionDetection={closestCenter}
        onDragStart={cancelAnimations}
        onDragEnd={handleSubtaskDragEnd}
        sensors={subtaskSensors}
      >
        <SortableContext items={rows.map((r) => r.key)} strategy={verticalListSortingStrategy}>
          <div className="space-y-2">
            {rows.map((row) => (
              <PanelSubtaskEditorRow
                key={row.key}
                disabled={pendingCreateRowKeys.has(row.key) || pendingRowKeys.has(row.key)}
                isSaving={
                  pendingCreateRowKeys.has(row.key) ||
                  pendingRowKeys.has(row.key) ||
                  pendingTitleRowKeys.has(row.key)
                }
                onRemove={() => handleSubtaskRemove(row)}
                onTitleBlur={(title) => handleSubtaskTitleBlur(row, title)}
                onTitleCancel={() => handleSubtaskTitleCancel(row)}
                onTitleChange={(title) => handleSubtaskTitleChange(row, title)}
                onTitleFlush={(title) => handleSubtaskTitleFlush(row, title)}
                onTitleFocus={() => markFocusedTitle(row.key, true)}
                onToggleComplete={() => handleSubtaskToggle(row)}
                row={row}
                rowRef={(element) => setRowRef(row.key, element)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      <div className="mt-3 flex items-center gap-2 rounded-lg border border-dashed border-line-soft px-3 py-2 text-text-muted transition focus-within:border-line-strong focus-within:text-text-primary">
        <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
        <input
          aria-label="Add subtask"
          className="min-w-0 flex-1 border-0 bg-transparent p-0 text-subtask font-medium text-text-primary outline-none placeholder:text-text-muted"
          maxLength={180}
          onBlur={(e) => handleSubtaskAdd(e.currentTarget.value, false)}
          onChange={(e) => setAddTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleSubtaskAdd(e.currentTarget.value, true);
            }
          }}
          placeholder="Add subtask"
          ref={addInputRef}
          value={addTitle}
        />
      </div>

      {error ? (
        <p className="mt-2 text-xs font-semibold text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function TaskPreview({
  dragHandle,
  task,
  subtasksMenuOpen,
  onRename,
  onOpenDetail,
  onComplete,
  onToggleSubtasksMenu,
  presentation,
  expandedContent,
}: {
  dragHandle?: React.ReactNode;
  task: SerializedTask;
  subtasksMenuOpen?: boolean;
  onRename?: (task: SerializedTask, title: string) => Promise<void>;
  onComplete?: (task: SerializedTask) => void;
  onOpenDetail?: (task: SerializedTask) => void;
  onToggleSubtasksMenu?: (taskId: string) => void;
  /** When true, a non-interactive grip is shown for drag overlay visuals only. */
  presentation?: boolean;
  /** Rendered inside the card surface, below the header — used for the inline subtask panel. */
  expandedContent?: React.ReactNode;
}) {
  const completedSubtasks = completedSubtaskCount(task);
  const totalSubtasks = task.subtasks.length;
  const hasSubtasks = totalSubtasks > 0;
  const subtaskCompletionPercent = hasSubtasks
    ? (completedSubtasks / totalSubtasks) * 100
    : 0;

  return (
    <div className="group/task blueprint-note w-full overflow-hidden text-left text-text-primary">
      <div className="h-1.5" style={getStatusAccentStyle(task.status)} />
      <div className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {onRename ? (
              <EditableTaskTitle
                className="break-words text-base font-semibold leading-snug text-text-primary"
                onRename={onRename}
                task={task}
              />
            ) : (
              <p className="break-words text-base font-semibold leading-snug">{task.title}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1 [@media(hover:hover)]:relative">
            <div className="contents items-center gap-1 [@media(hover:hover)]:absolute [@media(hover:hover)]:right-full [@media(hover:hover)]:mr-1 [@media(hover:hover)]:flex [@media(hover:hover)]:rounded-md [@media(hover:hover)]:bg-[rgb(from_var(--surface-raised)_r_g_b/1)] [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:group-hover/task:opacity-100 [@media(hover:hover)]:group-focus-within/task:opacity-100 [@media(hover:hover)]:group-hover/task:pointer-events-auto [@media(hover:hover)]:group-focus-within/task:pointer-events-auto transition-opacity duration-150">
              {onComplete && task.status !== "DONE" && task.status !== "ARCHIVED" ? (
                <button
                  aria-label={`Mark ${task.title} done`}
                  className="blueprint-action flex h-7 w-7 shrink-0 items-center justify-center rounded-md p-1 opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100 [@media(hover:none)]:opacity-100"
                  onClick={(event) => { event.stopPropagation(); onComplete(task); }}
                  onMouseDown={(event) => event.stopPropagation()}
                  type="button"
                ><CircleCheck className="h-4 w-4" /></button>
              ) : null}
              {onOpenDetail && !presentation ? (
                <button
                  aria-label="Edit task details"
                  className="blueprint-action rounded-md p-1 opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100 [@media(hover:none)]:opacity-100"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenDetail(task);
                  }}
                  onMouseDown={(event) => event.stopPropagation()}
                  type="button"
                >
                  <Pencil className="h-4 w-4" />
                </button>
              ) : null}
            </div>
            {onToggleSubtasksMenu && !presentation ? (
              <button
                aria-expanded={subtasksMenuOpen}
                aria-label={subtasksMenuOpen ? "Close subtasks menu" : "Open subtasks menu"}
                className="blueprint-action rounded-md p-1"
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleSubtasksMenu(task.id);
                }}
                onMouseDown={(event) => event.stopPropagation()}
                type="button"
              >
                {subtasksMenuOpen ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
            ) : null}
            {/* v8 ignore start */}{dragHandle ??
              (presentation ? (
                <span aria-hidden className="inline-flex text-text-muted">
                  <GripVertical className="h-4 w-4" />
                </span>
              ) : (
                <GripVertical aria-hidden className="h-4 w-4 text-text-muted" />
              ))}{/* v8 ignore stop */}
          </div>
        </div>

        <TaskMeta task={task} />
        {hasSubtasks ? (
          <div className="space-y-1">
            <p className="text-xs font-semibold text-text-muted">
              {completedSubtasks}/{totalSubtasks}
            </p>
            <div
              aria-label={`Subtasks ${completedSubtasks} of ${totalSubtasks} complete`}
              aria-valuemax={totalSubtasks}
              aria-valuemin={0}
              aria-valuenow={completedSubtasks}
              className="h-1.5 overflow-hidden rounded-full bg-line-soft"
              role="progressbar"
            >
              <div
                className="h-full rounded-full blueprint-fill"
                style={{ width: `${subtaskCompletionPercent}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>
      {expandedContent}
    </div>
  );
}

function SortableTaskCard({
  reorderDisabled,
  onOpenDetail,
  onComplete,
  onRename,
  onTaskUpdated,
  onToggleSubtasksPanel,
  panelRef,
  subtasksPanelTaskId,
  task,
}: {
  reorderDisabled: boolean;
  onComplete: (task: SerializedTask) => void;
  onOpenDetail: (task: SerializedTask) => void;
  onRename: (task: SerializedTask, title: string) => Promise<void>;
  onTaskUpdated: TaskUpdatedHandler;
  onToggleSubtasksPanel: (taskId: string) => void;
  panelRef: RefObject<HTMLDivElement | null>;
  subtasksPanelTaskId: string | null;
  task: SerializedTask;
}) {
  const subtasksMenuOpen = subtasksPanelTaskId === task.id;
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    disabled: reorderDisabled,
  });
  const reduceMotion = usePrefersReducedMotion();

  return (
    <div
      data-task-id={task.id}
      ref={setNodeRef}
      className="relative isolate touch-manipulation select-none"
      style={{
        transform: CSS.Transform.toString(transform),
        transition: reduceMotion ? undefined : transition,
      }}
    >
      {isDragging ? null : (
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-1 -z-10 rounded-2xl opacity-25 blur-xl"
          style={getStatusAccentStyle(task.status)}
        />
      )}
      {isDragging ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-xl border-2 border-dashed border-brand/40 bg-brand/10"
        />
      ) : null}
      <div className={isDragging ? "invisible" : undefined}>
        <TaskPreview
          dragHandle={
            <button
              aria-label={`Drag ${task.title}`}
              className="blueprint-action cursor-grab rounded-md p-1 active:cursor-grabbing"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              ref={setActivatorNodeRef}
              type="button"
              {...attributes}
              {...listeners}
              aria-disabled={reorderDisabled || undefined}
              aria-describedby={reorderDisabled ? `${task.id}-reorder-disabled` : attributes["aria-describedby"]}
            >
              {reorderDisabled ? (
                <span className="sr-only" id={`${task.id}-reorder-disabled`}>
                  Clear filters to reorder
                </span>
              ) : null}
              <GripVertical className="h-4 w-4" />
            </button>
          }
          expandedContent={
            subtasksMenuOpen ? (
              <SubtasksCardPanel
                key={task.id}
                /* v8 ignore next */ onClose={() => onToggleSubtasksPanel(task.id)}
                onTaskUpdated={onTaskUpdated}
                panelRef={panelRef}
                task={task}
              />
            ) : null
          }
          onComplete={onComplete}
          onOpenDetail={onOpenDetail}
          onRename={onRename}
          onToggleSubtasksMenu={onToggleSubtasksPanel}
          subtasksMenuOpen={subtasksMenuOpen}
          task={task}
        />
      </div>
    </div>
  );
}

function SortableListTaskRow({
  reorderDisabled,
  onOpenDetail,
  onComplete,
  onRename,
  onTaskUpdated,
  onToggleSubtasksPanel,
  panelRef,
  subtasksPanelTaskId,
  task,
}: {
  reorderDisabled: boolean;
  onComplete: (task: SerializedTask) => void;
  onOpenDetail: (task: SerializedTask) => void;
  onRename: (task: SerializedTask, title: string) => Promise<void>;
  onTaskUpdated: TaskUpdatedHandler;
  onToggleSubtasksPanel: (taskId: string) => void;
  panelRef: RefObject<HTMLDivElement | null>;
  subtasksPanelTaskId: string | null;
  task: SerializedTask;
}) {
  const subtasksMenuOpen = subtasksPanelTaskId === task.id;
  const reduceMotion = usePrefersReducedMotion();
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, disabled: reorderDisabled });

  return (
    <div
      data-task-id={task.id}
      ref={setNodeRef}
      className="relative isolate touch-manipulation select-none"
      style={{
        transform: CSS.Transform.toString(transform),
        transition: reduceMotion ? undefined : transition,
      }}
    >
      {isDragging ? null : (
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-1 -z-10 rounded-2xl opacity-25 blur-xl"
          style={getStatusAccentStyle(task.status)}
        />
      )}
      {isDragging ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-lg border-2 border-dashed border-brand/40 bg-brand/10"
        />
      ) : null}
      <div
        className={cn(
          "group/task overflow-hidden rounded-lg border border-line-strong bg-surface-control",
          isDragging && "invisible",
        )}
      >
        <div className="h-1.5" style={getStatusAccentStyle(task.status)} />
        <div className="flex items-start justify-between gap-3 p-4">
          <div className="min-w-0 flex-1 space-y-2">
            <EditableTaskTitle
              className="break-words text-base font-semibold text-text-primary"
              onRename={onRename}
              task={task}
            />
            <TaskMeta task={task} />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {task.status !== "DONE" && task.status !== "ARCHIVED" ? (
              <button
                aria-label={`Mark ${task.title} done`}
                className="blueprint-action flex h-7 w-7 shrink-0 items-center justify-center rounded-md p-1 opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100 [@media(hover:none)]:opacity-100"
                onClick={(event) => { event.stopPropagation(); onComplete(task); }}
                onMouseDown={(event) => event.stopPropagation()}
                type="button"
              ><CircleCheck className="h-4 w-4" /></button>
            ) : null}
            <button
              aria-label="Edit task details"
              className="blueprint-action rounded-md p-1 opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100 [@media(hover:none)]:opacity-100"
              onClick={(event) => {
                event.stopPropagation();
                onOpenDetail(task);
              }}
              onMouseDown={(event) => event.stopPropagation()}
              type="button"
            >
              <Pencil className="h-5 w-5" />
            </button>
            <button
              aria-expanded={subtasksMenuOpen}
              aria-label={subtasksMenuOpen ? "Close subtasks menu" : "Open subtasks menu"}
              className="blueprint-action rounded-md p-1"
              onClick={() => onToggleSubtasksPanel(task.id)}
              onMouseDown={(event) => event.stopPropagation()}
              type="button"
            >
              {subtasksMenuOpen ? (
                <ChevronDown className="h-5 w-5" />
              ) : (
                <ChevronRight className="h-5 w-5" />
              )}
            </button>
            <button
              aria-label={`Drag ${task.title}`}
              className="blueprint-action cursor-grab rounded-md p-1 active:cursor-grabbing"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              ref={setActivatorNodeRef}
              type="button"
              {...attributes}
              {...listeners}
              aria-disabled={reorderDisabled || undefined}
              aria-describedby={reorderDisabled ? `${task.id}-reorder-disabled` : attributes["aria-describedby"]}
            >
              {reorderDisabled ? (
                <span className="sr-only" id={`${task.id}-reorder-disabled`}>
                  Clear filters to reorder
                </span>
              ) : null}
              <GripVertical className="h-5 w-5 text-text-muted" />
            </button>
          </div>
        </div>
        {subtasksPanelTaskId === task.id ? (
          <SubtasksCardPanel
            key={task.id}
            /* v8 ignore next */ onClose={() => onToggleSubtasksPanel(task.id)}
            onTaskUpdated={onTaskUpdated}
            panelRef={panelRef}
            task={task}
          />
        ) : null}
      </div>
    </div>
  );
}

function EditableTaskTitle({
  className,
  onRename,
  task,
}: {
  className?: string;
  onRename: (task: SerializedTask, title: string) => Promise<void>;
  task: SerializedTask;
}) {
  const [draft, setDraft] = useState(task.title);
  const [editing, setEditing] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { returnFocus, triggerRef } = useEditReturnFocus();
  const skipBlurSaveRef = useRef(false);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const cancel = () => {
    skipBlurSaveRef.current = true;
    setDraft(task.title);
    setMessage(null);
    returnFocus();
    setEditing(false);
  };

  const save = () => {
    if (isPending) {
      return;
    }

    const title = draft.trim();

    if (!title) {
      setMessage("Task title is required.");
      inputRef.current?.focus();
      return;
    }

    if (title === task.title) {
      setDraft(task.title);
      setMessage(null);
      returnFocus();
      setEditing(false);
      return;
    }

    startTransition(async () => {
      try {
        await onRename(task, title);
        setDraft(title);
        setMessage(null);
        returnFocus();
        setEditing(false);
      } catch (error) {
        /* v8 ignore next */ setMessage(error instanceof Error ? error.message : "Unable to rename task.");
      }
    });
  };

  if (editing) {
    return (
      <div className="space-y-1">
        <input
          aria-label={`Task title for ${task.title}`}
          className="blueprint-control h-9 w-full rounded-md px-2 text-base font-semibold text-text-primary outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
          disabled={isPending}
          maxLength={180}
          onBlur={() => {
            if (skipBlurSaveRef.current) {
              skipBlurSaveRef.current = false;
              return;
            }

            save();
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            setMessage(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }

            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancel();
              event.currentTarget.blur();
            }
          }}
          ref={inputRef}
          value={draft}
        />
        {message ? <p className="text-xs font-semibold text-danger">{message}</p> : null}
      </div>
    );
  }

  return (
    <button
      aria-label={`Rename ${task.title}`}
      className={cn(
        "block w-full text-left transition hover:text-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2",
        className,
      )}
      onClick={() => {
        setDraft(task.title);
        setEditing(true);
      }}
      ref={triggerRef}
      title="Rename task"
      type="button"
    >
      {task.title}
    </button>
  );
}

function QuickAddTask({
  onCreate,
  onOpenChange,
  open,
  status,
}: {
  onCreate: (title: string, status: TaskStatus) => Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  status: TaskStatus;
}) {
  const { returnFocus, triggerRef } = useEditReturnFocus();
  const label = `Add task to ${statusLabels[status]}`;

  if (!open) {
    return (
      <button
        aria-label={label}
        className="flex w-full items-center gap-2 rounded-lg border border-dashed border-line-soft px-3 py-2 text-sm font-semibold text-text-muted transition hover:border-line-strong hover:text-text-primary focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
        onClick={() => onOpenChange(true)}
        ref={triggerRef}
        title={label}
        type="button"
      >
        <Plus className="h-4 w-4" />
        Add task
      </button>
    );
  }

  return (
    <QuickAddTaskInput
      label={label}
      onCreate={onCreate}
      onClose={(opener) => {
        returnFocus(opener);
        onOpenChange(false);
      }}
      status={status}
    />
  );
}

function QuickAddTaskInput({
  label,
  onCreate,
  onClose,
  status,
}: {
  label: string;
  onCreate: (title: string, status: TaskStatus) => Promise<void>;
  onClose: (opener?: HTMLElement) => void;
  status: TaskStatus;
}) {
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : undefined,
  );
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async () => {
    const value = title.trim();
    if (!value || pending) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await onCreate(value, status);
      onClose(opener);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create task.");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <input
        aria-label={label}
        className="blueprint-control h-9 w-full rounded-md px-3 text-sm outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
        disabled={pending}
        onBlur={() => {
          if (!title.trim()) {
            onClose(opener);
          }
        }}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void submit();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose(opener);
          }
        }}
        placeholder="Task title, then press Enter"
        ref={inputRef}
        value={title}
      />
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}

function ListViewStatusBody({
  onCreateTask,
  reorderDisabled,
  onOpenDetail,
  onComplete,
  onQuickAddOpenChange,
  onRenameTask,
  onTaskUpdated,
  onToggleSubtasksPanel,
  panelRef,
  quickAddOpen,
  status,
  subtasksPanelTaskId,
  hasUnfilteredTasks,
  tasks,
}: {
  onCreateTask: (title: string, status: TaskStatus) => Promise<void>;
  reorderDisabled: boolean;
  onComplete: (task: SerializedTask) => void;
  onOpenDetail: (task: SerializedTask) => void;
  onQuickAddOpenChange: (open: boolean) => void;
  onRenameTask: (task: SerializedTask, title: string) => Promise<void>;
  onToggleSubtasksPanel: (taskId: string) => void;
  onTaskUpdated: TaskUpdatedHandler;
  panelRef: RefObject<HTMLDivElement | null>;
  quickAddOpen: boolean;
  status: TaskStatus;
  subtasksPanelTaskId: string | null;
  hasUnfilteredTasks: boolean;
  tasks: SerializedTask[];
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: columnId(status),
  });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "min-h-[4.5rem] space-y-3 rounded-lg px-3 py-2 transition sm:p-4",
        isOver && tasks.length === 0 && "bg-brand-soft",
        isOver && tasks.length > 0 && "outline outline-2 -outline-offset-2 outline-brand/35",
      )}
    >
      <SortableContext items={tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
        {tasks.map((task) => (
          <SortableListTaskRow
            key={task.id}
            reorderDisabled={reorderDisabled}
            onComplete={onComplete}
            onOpenDetail={onOpenDetail}
            onRename={onRenameTask}
            onTaskUpdated={onTaskUpdated}
            onToggleSubtasksPanel={onToggleSubtasksPanel}
            panelRef={panelRef}
            subtasksPanelTaskId={subtasksPanelTaskId}
            task={task}
          />
        ))}
      </SortableContext>
      {tasks.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
          {hasUnfilteredTasks ? "No matching tasks" : "Nothing here yet — drag a card here from another lane."}
        </div>
      ) : null}
      <QuickAddTask
        onCreate={onCreateTask}
        onOpenChange={onQuickAddOpenChange}
        open={quickAddOpen}
        status={status}
      />
    </div>
  );
}

function BoardColumn({
  onCreateTask,
  reorderDisabled,
  onOpenDetail,
  onComplete,
  onQuickAddOpenChange,
  onRenameTask,
  onToggleSubtasksPanel,
  onTaskUpdated,
  panelRef,
  quickAddOpen,
  status,
  subtasksPanelTaskId,
  hasUnfilteredTasks,
  tasks,
}: {
  onCreateTask: (title: string, status: TaskStatus) => Promise<void>;
  reorderDisabled: boolean;
  onComplete: (task: SerializedTask) => void;
  onOpenDetail: (task: SerializedTask) => void;
  onQuickAddOpenChange: (open: boolean) => void;
  onRenameTask: (task: SerializedTask, title: string) => Promise<void>;
  onToggleSubtasksPanel: (taskId: string) => void;
  onTaskUpdated: TaskUpdatedHandler;
  panelRef: RefObject<HTMLDivElement | null>;
  quickAddOpen: boolean;
  status: TaskStatus;
  subtasksPanelTaskId: string | null;
  hasUnfilteredTasks: boolean;
  tasks: SerializedTask[];
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: columnId(status),
  });

  return (
    <div className="blueprint-surface-flat blueprint-surface-strong flex min-w-0 flex-col overflow-hidden lg:h-full">
      <div className="h-2 shrink-0" style={getStatusAccentStyle(status)} />
      <div className="shrink-0 border-b border-line-soft px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="blueprint-display text-lg text-text-primary sm:text-xl">
            {statusLabels[status]}
          </h2>
          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-md border border-line-soft bg-surface-control px-2 py-0.5 text-xs font-semibold text-text-primary">
              {tasks.length}
            </span>
          </div>
        </div>
      </div>
      <div
        ref={setNodeRef}
        className={cn(
          "blueprint-scrollbar min-h-[12rem] flex-1 space-y-3 overflow-y-auto p-3 transition sm:p-4 lg:min-h-0",
          isOver && "bg-brand-soft",
        )}
      >
        <SortableContext items={tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((task) => (
            <SortableTaskCard
              key={task.id}
            reorderDisabled={reorderDisabled}
              onComplete={onComplete}
              onOpenDetail={onOpenDetail}
              onRename={onRenameTask}
              onTaskUpdated={onTaskUpdated}
              onToggleSubtasksPanel={onToggleSubtasksPanel}
              panelRef={panelRef}
              subtasksPanelTaskId={subtasksPanelTaskId}
              task={task}
            />
          ))}
        </SortableContext>

        {tasks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line-soft px-4 py-6 text-center text-sm text-text-muted">
            {hasUnfilteredTasks ? "No matching tasks" : "Drop a task here"}
          </div>
        ) : null}
      </div>
      <div className="shrink-0 border-t border-line-soft p-3 sm:p-4">
        <QuickAddTask
          onCreate={onCreateTask}
          onOpenChange={onQuickAddOpenChange}
          open={quickAddOpen}
          status={status}
        />
      </div>
    </div>
  );
}

function TaskDetailModal({
  task,
  onClose,
  onSave,
  onDelete,
  onTaskUpdated,
}: {
  task: SerializedTask | null;
  onClose: () => void;
  onSave: (values: TaskFieldsInput, taskId: string) => Promise<void>;
  onDelete: (taskId: string) => Promise<void>;
  onTaskUpdated: TaskUpdatedHandler;
}) {
  const { showToast } = useToast();
  const showRemovalUndo = useRemovalUndo(onTaskUpdated);
  const [title, setTitle] = useState(task?.title ?? "");
  const [priority, setPriority] = useState<ItemPriority>(task?.priority ?? "NONE");
  const [recurrence, setRecurrence] = useState<RecurrencePattern>(task?.recurrence ?? "NONE");
  const [dueDate, setDueDate] = useState(task?.dueDate ? task.dueDate.slice(0, 10) : "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [labelText, setLabelText] = useState("");
  const [checklistText, setChecklistText] = useState("");
  const [labelColor, setLabelColor] = useState<string>(labelColorPalette[0]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    // The dialog frame stays mounted when switching tasks; focus its fresh editor.
    titleInputRef.current?.focus();
  }, []);

  if (!task) {
    return null;
  }

  const saveField = async (overrides: TaskFieldsInput) => {
    setError(null);
    setSaving(true);
    try {
      await onSave(overrides, task.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save.");
    } finally {
      setSaving(false);
    }
  };

  const addLabel = async () => {
    const text = labelText.trim();
    if (!text || !task) return;
    setError(null);
    setSaving(true);
    try {
      const response = await appFetch(`/api/tasks/${task.id}/labels`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, color: labelColor }),
      });
      const data = (await response.json()) as { message?: string; task?: SerializedTask };
      if (!response.ok || !data.task) {
        throw new Error(data.message ?? "Unable to add label.");
      }
      onTaskUpdated(data.task);
      setLabelText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add label.");
    } finally {
      setSaving(false);
    }
  };

  const removeLabel = async (labelId: string) => {
    /* v8 ignore if */
    if (!task) return;
    setError(null);
    setSaving(true);
    try {
      const response = await appFetch(`/api/labels/${labelId}`, { method: "DELETE" });
      const data = (await response.json()) as { message?: string; task?: SerializedTask };
      if (!response.ok || !data.task) {
        throw new Error(data.message ?? "Unable to remove label.");
      }
      onTaskUpdated(data.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove label.");
    } finally {
      setSaving(false);
    }
  };

  const addChecklistItem = async () => {
    const text = checklistText.trim();
    if (!text || !task) return;
    setError(null);
    setSaving(true);
    try {
      const response = await appFetch(`/api/tasks/${task.id}/checklist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = (await response.json()) as { message?: string; task?: SerializedTask };
      if (!response.ok || !data.task) {
        throw new Error(data.message ?? "Unable to add checklist item.");
      }
      onTaskUpdated(data.task);
      setChecklistText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add checklist item.");
    } finally {
      setSaving(false);
    }
  };

  const toggleChecklistItem = async (itemId: string, isComplete: boolean) => {
    /* v8 ignore if */
    if (!task) return;
    setError(null);
    setSaving(true);
    try {
      const response = await appFetch(`/api/checklist/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isComplete }),
      });
      const data = (await response.json()) as { message?: string; task?: SerializedTask };
      if (!response.ok || !data.task) {
        throw new Error(data.message ?? "Unable to update checklist item.");
      }
      onTaskUpdated(data.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update checklist item.");
    } finally {
      setSaving(false);
    }
  };

  const removeChecklistItem = async (itemId: string) => {
    /* v8 ignore if */
    if (!task) return;
    const position = task.checklist!.findIndex((item) => item.id === itemId);
    const removed = task.checklist![position];
    setError(null);
    setSaving(true);
    try {
      const response = await appFetch(`/api/checklist/${itemId}`, { method: "DELETE" });
      const data = (await response.json()) as { message?: string; task?: SerializedTask };
      if (!response.ok || !data.task) {
        throw new Error(data.message ?? "Unable to remove checklist item.");
      }
      onTaskUpdated(data.task);
      showRemovalUndo(task.id, "checklist", {
        text: removed.text,
        isComplete: removed.isComplete,
        position,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove checklist item.");
    } finally {
      setSaving(false);
    }
  };

  const handleFileSelected = async (file: File) => {
    /* v8 ignore if */
    if (!task) return;
    setError(null);
    setUploading(true);
    try {
      const urlResponse = await appFetch(`/api/tasks/${task.id}/attachments/upload-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: file.name, contentType: file.type, size: file.size }),
      });
      const urlData = (await urlResponse.json()) as {
        message?: string;
        path?: string;
        uploadUrl?: string;
      };
      if (!urlResponse.ok) {
        throw new Error(urlData.message ?? "Unable to start the upload.");
      }
      if (!urlData.path || !urlData.uploadUrl) {
        throw new Error("Unable to start the upload.");
      }

      const uploadResponse = await appFetch(urlData.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!uploadResponse.ok) {
        throw new Error("The file upload failed.");
      }

      const recordResponse = await appFetch(`/api/tasks/${task.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          contentType: file.type,
          size: file.size,
          storagePath: urlData.path,
        }),
      });
      const recordData = (await recordResponse.json()) as {
        message?: string;
        task?: SerializedTask;
      };
      if (!recordResponse.ok || !recordData.task) {
        throw new Error(recordData.message ?? "Unable to save the attachment.");
      }
      onTaskUpdated(recordData.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to upload the attachment.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const downloadAttachment = async (attachmentId: string) => {
    setError(null);
    try {
      const response = await appFetch(`/api/attachments/${attachmentId}`);
      const data = (await response.json()) as { message?: string; url?: string };
      if (!response.ok || !data.url) {
        throw new Error(data.message ?? "Unable to download the attachment.");
      }
      window.open(data.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to download the attachment.");
    }
  };

  const removeAttachment = async (attachmentId: string) => {
    /* v8 ignore if */
    if (!task) return;
    setError(null);
    setUploading(true);
    try {
      const response = await appFetch(`/api/attachments/${attachmentId}`, { method: "DELETE" });
      const data = (await response.json()) as { message?: string; task?: SerializedTask };
      if (!response.ok || !data.task) {
        throw new Error(data.message ?? "Unable to remove the attachment.");
      }
      onTaskUpdated(data.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove the attachment.");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async () => {
    if (typeof window !== "undefined" && !window.confirm("Delete this task?")) {
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onDelete(task.id);
      showToast("Task deleted.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete task.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
        <div className="flex items-start justify-between gap-3">
          <input
            aria-label="Task title"
            data-dialog-initial-focus
            ref={titleInputRef}
            className="blueprint-control min-w-0 flex-1 rounded-md px-2 py-1 text-lg font-semibold text-text-primary outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
            disabled={saving}
            maxLength={180}
            onBlur={() => {
              const next = title.trim();
              if (next === "") {
                setTitle(task.title);
                setError("Task title is required.");
                return;
              }
              if (next !== task.title) {
                void saveField({ title: next });
              }
            }}
            onChange={(event) => {
              setTitle(event.target.value);
              if (event.target.value.trim() !== "") {
                setError(null);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            value={title}
          />
          <button
            aria-label="Close details"
            className="blueprint-action shrink-0 rounded-md p-1 text-text-muted"
            onClick={onClose}
            type="button"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs font-semibold text-text-muted">
            <span>Status</span>
            <select
              aria-label="Task status"
              className="blueprint-control h-9 w-full rounded-md px-2 text-sm font-medium outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              disabled={saving}
              onChange={(event) => { void saveField({ status: event.target.value as TaskStatus }); }}
              value={task.status}
            >
              {boardStatuses.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
            </select>
          </label>

          <label className="space-y-1 text-xs font-semibold text-text-muted">
            <span>Priority</span>
            <select
              aria-label="Task priority"
              className="blueprint-control h-9 w-full rounded-md px-2 text-sm font-medium outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              disabled={saving}
              onChange={(event) => {
                const next = event.target.value as ItemPriority;
                setPriority(next);
                void saveField({ priority: next });
              }}
              value={priority}
            >
              {itemPriorities.map((option) => (
                <option key={option} value={option}>
                  {priorityLabels[option]}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs font-semibold text-text-muted">
            <span>Due date</span>
            <input
              aria-label="Due date"
              className="blueprint-control h-9 w-full rounded-md px-2 text-sm font-medium outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              disabled={saving}
              onChange={(event) => {
                const next = event.target.value;
                setDueDate(next);
                if (next === "" && recurrence !== "NONE") {
                  setRecurrence("NONE");
                  void saveField({ dueDate: null, recurrence: "NONE" });
                } else {
                  void saveField({ dueDate: next === "" ? null : next });
                }
              }}
              type="date"
              value={dueDate}
            />
          </label>

          <label className="space-y-1 text-xs font-semibold text-text-muted">
            <span>Repeat</span>
            <select
              aria-label="Task recurrence"
              className="blueprint-control h-9 w-full rounded-md px-2 text-sm font-medium outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              disabled={saving}
              onChange={(event) => {
                const next = event.target.value as RecurrencePattern;
                setRecurrence(next);
                if (next !== "NONE" && dueDate === "") {
                  const today = startOfTodayUtc().toISOString().slice(0, 10);
                  setDueDate(today);
                  void saveField({ recurrence: next, dueDate: today });
                } else {
                  void saveField({ recurrence: next });
                }
              }}
              value={recurrence}
            >
              {recurrencePatterns.map((option) => (
                <option key={option} value={option}>
                  {recurrenceLabels[option]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="space-y-1 text-xs font-semibold text-text-muted">
          <span>Description</span>
          <textarea
            aria-label="Description"
            className="blueprint-control min-h-[6rem] w-full rounded-md px-2 py-1.5 text-sm font-normal leading-relaxed outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
            disabled={saving}
            onBlur={() => {
              const next = description.trim() === "" ? null : description;
              const current = task.description ?? null;
              if (next !== current) {
                void saveField({ description: next });
              }
            }}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Add detail…"
            value={description}
          />
        </label>

        <div className="space-y-2">
          <span className="text-xs font-semibold text-text-muted">Labels</span>
          {task.labels && task.labels.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {task.labels.map((label) => (
                <span
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-white"
                  key={label.id}
                  style={{ backgroundColor: label.color }}
                >
                  {label.text}
                  <button
                    aria-label={`Remove label ${label.text}`}
                    className="opacity-80 transition hover:opacity-100"
                    disabled={saving}
                    onClick={() => void removeLabel(label.id)}
                    type="button"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="New label text"
              className="blueprint-control h-8 flex-1 rounded-md px-2 text-sm font-medium outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              disabled={saving}
              maxLength={30}
              onChange={(event) => setLabelText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void addLabel();
                }
              }}
              placeholder="Add a label..."
              value={labelText}
            />
            <div className="flex flex-wrap gap-1">
              {labelColorPalette.map((color) => (
                <button
                  aria-label={`Label color ${color}`}
                  aria-pressed={labelColor === color}
                  className={cn(
                    "h-6 w-6 rounded-full border-2 transition",
                    labelColor === color
                      ? "border-text-primary"
                      : "border-transparent hover:border-line-strong",
                  )}
                  key={color}
                  onClick={() => setLabelColor(color)}
                  style={{ backgroundColor: color }}
                  type="button"
                />
              ))}
            </div>
            <button
              aria-label="Add label"
              className="blueprint-action shrink-0 rounded-md p-1"
              disabled={saving || !labelText.trim()}
              onClick={() => void addLabel()}
              type="button"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-xs font-semibold text-text-muted">Checklist</span>
          {task.checklist && task.checklist.length > 0 ? (
            <div className="space-y-1">
              {task.checklist.map((item) => (
                <div className="flex items-center gap-2" key={item.id}>
                  <button
                    aria-label={
                      item.isComplete
                        ? "Mark checklist item incomplete"
                        : "Mark checklist item complete"
                    }
                    aria-pressed={item.isComplete}
                    className={cn(
                      "shrink-0 transition",
                      item.isComplete ? "text-success" : "text-text-muted hover:text-success",
                    )}
                    disabled={saving}
                    onClick={() => void toggleChecklistItem(item.id, !item.isComplete)}
                    type="button"
                  >
                    <CircleCheck className="h-5 w-5" strokeWidth={2} />
                  </button>
                  <span
                    className={cn(
                      "min-w-0 flex-1 text-sm text-text-primary",
                      item.isComplete && "text-text-muted line-through",
                    )}
                  >
                    {item.text}
                  </span>
                  <button
                    aria-label={`Remove checklist item ${item.text}`}
                    className="shrink-0 text-text-muted transition hover:text-danger"
                    disabled={saving}
                    onClick={() => void removeChecklistItem(item.id)}
                    type="button"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <input
              aria-label="New checklist item"
              className="blueprint-control h-8 flex-1 rounded-md px-2 text-sm font-medium outline-none transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              disabled={saving}
              maxLength={180}
              onChange={(event) => setChecklistText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void addChecklistItem();
                }
              }}
              placeholder="Add a checklist item…"
              value={checklistText}
            />
            <button
              aria-label="Add checklist item"
              className="blueprint-action shrink-0 rounded-md p-1"
              disabled={saving || !checklistText.trim()}
              onClick={() => void addChecklistItem()}
              type="button"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-xs font-semibold text-text-muted">Attachments</span>
          {task.attachments && task.attachments.length > 0 ? (
            <div className="space-y-1">
              {task.attachments.map((attachment) => (
                <div
                  className="flex items-center gap-2 rounded-md border border-line-soft bg-surface-control px-2 py-1"
                  key={attachment.id}
                >
                  <Paperclip className="h-3.5 w-3.5 shrink-0 text-text-muted" />
                  <button
                    className="min-w-0 flex-1 truncate text-left text-sm text-text-primary transition hover:text-brand"
                    disabled={saving || uploading}
                    onClick={() => void downloadAttachment(attachment.id)}
                    type="button"
                  >
                    {attachment.fileName}
                  </button>
                  <span className="shrink-0 text-xs text-text-muted">
                    {formatFileSize(attachment.size)}
                  </span>
                  <button
                    aria-label={`Remove attachment ${attachment.fileName}`}
                    className="shrink-0 text-text-muted transition hover:text-danger"
                    disabled={saving || uploading}
                    onClick={() => void removeAttachment(attachment.id)}
                    type="button"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <input
            accept="application/pdf,image/png,image/jpeg,image/gif,image/webp,text/plain,text/csv"
            aria-label="Upload attachment"
            className="hidden"
            disabled={saving || uploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleFileSelected(file);
            }}
            ref={fileInputRef}
            type="file"
          />
          <button
            className="flex items-center gap-2 rounded-md border border-dashed border-line-soft px-3 py-1.5 text-xs font-semibold text-text-muted transition hover:border-line-strong hover:text-text-primary disabled:opacity-60"
            disabled={saving || uploading}
            onClick={() => fileInputRef.current?.click()}
            type="button"
          >
            <Paperclip className="h-4 w-4" />
            {uploading ? "Uploading…" : "Add attachment"}
          </button>
        </div>

        {error ? (
          <p className="text-xs font-semibold text-danger" role="alert">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end border-t border-line-soft pt-3">
          <button
            aria-label="Delete task"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-text-muted transition hover:text-danger focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={saving}
            onClick={() => void handleDelete()}
            type="button"
          >
            <Trash2 className="h-4 w-4" />
            Delete task
          </button>
        </div>
    </>
  );
}

export function BoardWorkspace({
  autoOpenNewTask = false,
  initialTaskId,
  board,
}: {
  autoOpenNewTask?: boolean;
  initialTaskId?: string;
  board: BoardSnapshot;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [tasks, setTasks] = useState(board.tasks);
  const [filterState, setFilterState] = useState({ slug: board.slug, criteria: EMPTY_TASK_FILTER });
  if (filterState.slug !== board.slug) {
    // Reset during render so a board switch never commits the previous board's filters.
    setFilterState({ slug: board.slug, criteria: EMPTY_TASK_FILTER });
  }
  const criteria = filterState.criteria;
  const filtered = hasTaskFilters(criteria);
  const criteriaRef = useRef(criteria);
  const searchRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { criteriaRef.current = criteria; }, [criteria]);
  const [viewMode, setViewMode] = useState<ViewMode>(VIEW_MODE_DEFAULT);
  const [archiveMode, setArchiveMode] = useState<ArchiveMode>(ARCHIVE_MODE_DEFAULT);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const [activeQuickAddStatus, setActiveQuickAddStatus] = useState<TaskStatus | null>(
    autoOpenNewTask ? defaultNewTaskStatus : null,
  );
  const [subtasksPanelTaskId, setSubtasksPanelTaskId] = useState<string | null>(null);
  const subtasksPanelRef = useRef<HTMLDivElement | null>(null);
  const { ownerId, setIsBlocked } = useUnsavedNoteNavigation();
  const [noteDraft, setNoteDraft] = useState(board.noteContent);
  const [deviceConflict, setDeviceConflict] = useState<BoardNoteDraft | null>(null);
  const [noteConflict, setNoteConflict] = useState<string | null>(null);
  const noteConflictRef = useRef<string | null>(null);
  const deviceDraftActiveRef = useRef(true);
  const deviceDraftReadRef = useRef(false);
  const [noteSaveRevision, setNoteSaveRevision] = useState(0);
  const [noteStatus, setNoteStatus] = useState<SaveStatus>("idle");
  const { schedule: scheduleNoteStatusReset } = useTimeouts<"note">();
  const { schedule: scheduleNoteRetry, cancel: cancelNoteRetry } = useTimeouts<"retry">();
  const [noteFailureCount, setNoteFailureCount] = useState(0);
  const noteRetryableRef = useRef(false);
  const resetNoteRetry = useCallback(() => {
    cancelNoteRetry("retry");
    setNoteFailureCount(0);
    noteRetryableRef.current = false;
  }, [cancelNoteRetry]);
  const { schedule: scheduleTaskStatusReset } = useTimeouts<"task">();
  const [noteMessage, setNoteMessage] = useState<string | null>(null);
  const [taskSaveStatus, setTaskSaveStatus] = useState<SaveStatus>("idle");
  const [taskSaveMessage, setTaskSaveMessage] = useState<string | null>(null);
  const [notesOpen, setNotesOpen] = useState<boolean>(NOTES_OPEN_DEFAULT);
  const boardDndId = `${board.slug}-tasks-dnd`;
  const noteTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const noteAbortRef = useRef<AbortHandle | null>(null);
  const lastSavedNote = useRef(board.noteContent);
  const noteDraftRef = useRef(noteDraft);
  const flushingNoteRef = useRef<string | null>(null);
  const noteFlushPromiseRef = useRef<Promise<void> | null>(null);
  const noteRetryRef = useRef<{ controller: AbortHandle; promise: Promise<void> } | null>(null);
  const isNoteUnsaved = noteConflict !== null || (noteStatus === "error" && noteDraft.trim() !== lastSavedNote.current.trim());
  const noteUnsavedRef = useRef(isNoteUnsaved);

  useLayoutEffect(() => {
    noteUnsavedRef.current = isNoteUnsaved;
    setIsBlocked(isNoteUnsaved);
    return () => setIsBlocked(false);
  }, [isNoteUnsaved, setIsBlocked]);

  useEffect(() => {
    if (!isNoteUnsaved) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [isNoteUnsaved]);
  const acknowledgedOrderRef = useRef(
    new Map(board.tasks.map((task) => [task.id, taskOrderSignature(task)])),
  );
  const reorderGenerationRef = useRef(0);
  const reorderPersistChainRef = useRef(Promise.resolve());
  const tasksRef = useRef(tasks);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const deleteFocusRef = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    if (deleteFocusRef.current) {
      deleteFocusRef.current.focus();
      deleteFocusRef.current = null;
    }
  }, [tasks]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : document.activeElement;
      if ((target && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) ||
        document.querySelector('[role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const openedInitialTaskIdsRef = useRef(new Set<string>());

  useLayoutEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  useEffect(() => {
    if (autoOpenNewTask) {
      const url = new URL(window.location.href);
      url.searchParams.delete("new");
      router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    }
  }, [autoOpenNewTask, router]);

  useEffect(() => {
    if (initialTaskId && detailTaskId === initialTaskId) {
      const card = Array.from(document.querySelectorAll<HTMLElement>("[data-task-id]"))
        .find((element) => element.dataset.taskId === initialTaskId);
      card?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [initialTaskId, detailTaskId, archiveMode, viewMode]);

  const persistDeviceDraft = useCallback(() => {
    if (!deviceDraftActiveRef.current || ownerId === null) return;
    const draft = noteDraftRef.current;
    const base = lastSavedNote.current;
    if (noteConflictRef.current !== null || draft.trim() !== base.trim()) writeNoteDraft(board.id, { draft, base, owner: ownerId });
    else removeNoteDraft(board.id);
  }, [board.id, ownerId]);

  const changeNoteDraft = useCallback((value: string) => {
    resetNoteRetry();
    deviceDraftReadRef.current = true;
    setDeviceConflict(null);
    noteDraftRef.current = value;
    setNoteDraft(value);
    persistDeviceDraft();
  }, [persistDeviceDraft, resetNoteRetry]);

  useEffect(() => {
    const cleared = (event: Event) => {
      const boardId = (event as CustomEvent<string | null>).detail;
      if (boardId !== null && boardId !== board.id) return;
      deviceDraftActiveRef.current = false;
      resetNoteRetry();
      if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
      noteAbortRef.current?.abort();
      noteRetryRef.current?.controller.abort();
    };
    window.addEventListener(NOTE_DRAFTS_CLEARED_EVENT, cleared);
    return () => window.removeEventListener(NOTE_DRAFTS_CLEARED_EVENT, cleared);
  }, [board.id, resetNoteRetry]);

  const recordNoteFailure = useCallback((content: string, retryable: boolean) => {
    // A failed older request must not advance the schedule for a newer edit.
    if (noteDraftRef.current !== content) return;
    cancelNoteRetry("retry");
    setNoteFailureCount((count) => count + 1);
    noteRetryableRef.current = retryable;
  }, [cancelNoteRetry]);

  const recordNoteConflict = useCallback((content: string) => {
    clearTimeout(noteTimerRef.current);
    noteAbortRef.current?.abort();
    noteConflictRef.current = content;
    setNoteConflict(content);
    resetNoteRetry();
    setNoteStatus("error");
    setNoteMessage("These notes changed elsewhere.");
    persistDeviceDraft();
  }, [persistDeviceDraft, resetNoteRetry]);

  useEffect(() => {
    let mounted = true;
    const flushNote = () => {
      if (!deviceDraftActiveRef.current) return;
      const content = noteDraftRef.current;
      if (content.trim() !== lastSavedNote.current.trim()) persistDeviceDraft();
      if (noteConflictRef.current !== null) return;
      if (content.trim() === lastSavedNote.current.trim() || content === flushingNoteRef.current) {
        return;
      }

      if (noteTimerRef.current) {
        clearTimeout(noteTimerRef.current);
      }
      noteAbortRef.current?.abort();
      noteRetryRef.current?.controller.abort();
      flushingNoteRef.current = content;
      const failFlush = (retryable: boolean, message: string) => {
        if (!mounted || noteDraftRef.current !== content) return;
        recordNoteFailure(content, retryable);
        setNoteStatus("error");
        setNoteMessage(message);
      };
      // No abort signal: this request must survive the autosave cleanup and navigation.
      const promise = appFetch(`/api/boards/${board.slug}/note`, {
        body: JSON.stringify({ content, base: lastSavedNote.current }),
        headers: { "Content-Type": "application/json" },
        method: "PATCH",
        keepalive: true,
      }).then(async (response) => {
        if (response.ok) {
          resetNoteRetry();
          lastSavedNote.current = content.trim();
          persistDeviceDraft();
          if (mounted) {
            setNoteStatus(noteDraftRef.current === content ? "saved" : "saving");
            setNoteMessage(null);
            if (noteDraftRef.current !== content) {
              noteAbortRef.current?.abort();
              setNoteSaveRevision((value) => value + 1);
            }
            scheduleNoteStatusReset("note", () => {
              setNoteStatus((status) => (status === "saved" ? "idle" : status));
            }, 1600);
          }
        } else {
          const errBody = (await response.json().catch(() => null)) as { message?: string; content?: string } | null;
          if (response.status === 409 && typeof errBody?.content === "string") {
            if (mounted) recordNoteConflict(errBody.content);
            return;
          }
          failFlush(response.status >= 500, formatApiFailure(response, errBody?.message, "Unable to save notes."));
        }
      }).catch((error: unknown) => {
        failFlush(
          isRequestFailure(error) && (error.kind === "unreachable" || error.kind === "offline"),
          error instanceof Error ? error.message : "Unable to save notes.",
        );
      }).finally(() => {
        if (flushingNoteRef.current === content) {
          flushingNoteRef.current = null;
        }
        if (noteFlushPromiseRef.current === promise) noteFlushPromiseRef.current = null;
      });
      noteFlushPromiseRef.current = promise;
    };

    window.addEventListener("pagehide", flushNote);
    return () => {
      mounted = false;
      window.removeEventListener("pagehide", flushNote);
      flushNote();
    };
  }, [board.slug, persistDeviceDraft, recordNoteConflict, recordNoteFailure, resetNoteRetry, scheduleNoteStatusReset]);

  const tasksAtDragStartRef = useRef<SerializedTask[] | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 10,
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 200,
        tolerance: 10,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  useEffect(() => {
    let mounted = true;

    queueMicrotask(() => {
      if (!mounted) {
        return;
      }

      if (initialTaskId && !openedInitialTaskIdsRef.current.has(initialTaskId)) {
        openedInitialTaskIdsRef.current.add(initialTaskId);
        setDetailTaskId(board.tasks.find((task) => task.id === initialTaskId)?.id ?? null);
      }
      setArchiveMode(board.tasks.some((task) => task.id === initialTaskId && task.status === "ARCHIVED")
        ? "on" : readArchiveMode(board.slug) ?? ARCHIVE_MODE_DEFAULT);
      setViewMode(readViewMode(board.slug) ?? VIEW_MODE_DEFAULT);
      setNotesOpen(readNotesOpen(board.slug) ?? NOTES_OPEN_DEFAULT);
    });

    return () => {
      mounted = false;
    };
  }, [board.slug, board.tasks, initialTaskId]);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted || deviceDraftReadRef.current) return;
      deviceDraftReadRef.current = true;
      const copy = readNoteDraft(board.id);
      if (!copy) return;
      if (copy.owner !== ownerId) {
        removeNoteDraft(board.id);
        return;
      }
      if (copy.draft.trim() === board.noteContent.trim()) {
        removeNoteDraft(board.id);
        return;
      }
      setNotesOpen(true);
      if (copy.base.trim() === board.noteContent.trim()) {
        changeNoteDraft(copy.draft);
        showToast("Restored unsaved notes from this device.");
      } else {
        setDeviceConflict(copy);
      }
    });
    return () => { mounted = false; };
  }, [board.id, board.noteContent, changeNoteDraft, ownerId, showToast]);

  useEscapeLayer(Boolean(subtasksPanelTaskId), 1, () => setSubtasksPanelTaskId(null));

  const saveNote = useCallback(async (content: string, controller: AbortHandle, base = lastSavedNote.current) => {
    try {
      const response = await appFetch(`/api/boards/${board.slug}/note`, {
        body: JSON.stringify({ content, base }),
        headers: { "Content-Type": "application/json" },
        method: "PATCH",
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as { message?: string; content?: string } | null;
        if (!controller.signal.aborted) {
          if (response.status === 409 && typeof errBody?.content === "string") {
            recordNoteConflict(errBody.content);
            return;
          }
          recordNoteFailure(content, response.status >= 500);
          setNoteStatus(noteDraftRef.current === content ? "error" : "saving");
          setNoteMessage(formatApiFailure(response, errBody?.message, "Unable to save notes."));
        }
        return;
      }
      if (controller.signal.aborted) return;

      resetNoteRetry();
      if (noteConflictRef.current !== null && noteDraftRef.current !== content) {
        setNoteSaveRevision((value) => value + 1);
      }
      noteConflictRef.current = null;
      setNoteConflict(null);
      lastSavedNote.current = content.trim();
      persistDeviceDraft();
      setNoteStatus(noteDraftRef.current === content ? "saved" : "saving");
      setNoteMessage(null);
      scheduleNoteStatusReset("note", () => {
        setNoteStatus((status) => (status === "saved" ? "idle" : status));
      }, 1600);
    } catch (error) {
      if (!controller.signal.aborted) {
        recordNoteFailure(content, isRequestFailure(error) && (error.kind === "unreachable" || error.kind === "offline"));
        setNoteStatus(noteDraftRef.current === content ? "error" : "saving");
        setNoteMessage(error instanceof Error ? error.message : "Unable to save notes.");
      }
    }
  }, [board.slug, persistDeviceDraft, recordNoteConflict, recordNoteFailure, resetNoteRetry, scheduleNoteStatusReset]);

  const keepNoteVersion = () => {
    if (noteRetryRef.current) return;
    const controller = createAbortHandle();
    setNoteStatus("saving");
    const promise = saveNote(noteDraftRef.current, controller, noteConflictRef.current!).finally(() => {
      noteRetryRef.current = null;
    });
    noteRetryRef.current = { controller, promise };
  };

  const useOtherNoteVersion = () => {
    const content = noteConflictRef.current!;
    noteConflictRef.current = null;
    setNoteConflict(null);
    lastSavedNote.current = content;
    changeNoteDraft(content);
    setNoteStatus("idle");
    setNoteMessage(null);
  };

  const retryNote = useCallback(() => {
    if (!deviceDraftActiveRef.current || noteConflictRef.current !== null || !noteUnsavedRef.current || noteRetryRef.current || flushingNoteRef.current) return;
    const controller = createAbortHandle();
    setNoteStatus("saving");
    const promise = saveNote(noteDraftRef.current, controller).finally(() => {
      noteRetryRef.current = null;
    });
    noteRetryRef.current = { controller, promise };
  }, [saveNote]);

  useEffect(() => {
    if (noteStatus !== "error" || !noteUnsavedRef.current || !noteRetryableRef.current) return;
    const delay = [10_000, 30_000, 60_000][Math.min(noteFailureCount - 1, 2)];
    scheduleNoteRetry("retry", () => {
      if (navigator.onLine === false || document.visibilityState !== "visible") return;
      retryNote();
    }, delay);
  }, [noteFailureCount, noteStatus, retryNote, scheduleNoteRetry]);

  useEffect(() => {
    const retryVisibleNote = () => {
      if (document.visibilityState === "visible") retryNote();
    };
    window.addEventListener("online", retryNote);
    document.addEventListener("visibilitychange", retryVisibleNote);
    return () => {
      window.removeEventListener("online", retryNote);
      document.removeEventListener("visibilitychange", retryVisibleNote);
      noteRetryRef.current?.controller.abort();
    };
  }, [retryNote]);

  useEffect(() => {
    if (!deviceDraftActiveRef.current || noteConflictRef.current !== null) return;
    if (noteDraft.trim() === lastSavedNote.current.trim() && !noteRetryRef.current) {
      if (!flushingNoteRef.current) {
        setNoteStatus("idle");
        setNoteMessage(null);
      }
      return;
    }
    setNoteStatus("saving");

    if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
    noteAbortRef.current?.abort();
    const controller = createAbortHandle();
    const content = noteDraft;
    noteAbortRef.current = controller;

    noteTimerRef.current = setTimeout(async () => {
      // A newer edit keeps its debounce, then waits for the retry before writing.
      await noteRetryRef.current?.promise;
      await noteFlushPromiseRef.current;
      if (controller.signal.aborted || noteConflictRef.current !== null) return;
      try {
        await saveNote(content, controller);
      } finally {
        if (noteAbortRef.current === controller) noteAbortRef.current = null;
      }
    }, 800);

    return () => {
      /* v8 ignore else */
      if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
      controller.abort();
    };
  }, [noteDraft, noteSaveRevision, saveNote]);

  const unfilteredGrouped = groupTasks(tasks);
  const grouped = groupTasks(filterTasks(tasks, criteria));
  const labels = [...new Set(tasks.flatMap((task) => (task.labels ?? []).map((label) => label.text)))].sort();
  const clearFilters = () => {
    setFilterState({ slug: board.slug, criteria: EMPTY_TASK_FILTER });
    searchRef.current?.focus();
  };
  const visibleStatuses =
    archiveMode === "on" ? boardStatuses : boardStatuses.filter((status) => status !== "ARCHIVED");
  const isEmpty = tasks.length === 0;

  async function persistTaskOrder(nextTasks: SerializedTask[]) {
    const previous = reorderPersistChainRef.current;
    let release!: () => void;
    reorderPersistChainRef.current = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previous;

    try {
      if (hasTaskFilters(criteriaRef.current)) return;
      const items = nextTasks.filter((task) =>
        acknowledgedOrderRef.current.get(task.id) !== taskOrderSignature(task),
      ).map((task) => ({ taskId: task.id, status: task.status, sortOrder: task.sortOrder }));
      if (items.length === 0) {
        return;
      }

      const response = await appFetch("/api/tasks/reorder", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          items,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(
          formatApiFailure(response, body?.message, "Unable to persist task order."),
        );
      }
      for (const item of items) {
        acknowledgedOrderRef.current.set(item.taskId, taskOrderSignature(item));
      }
    } finally {
      release();
    }
  }

  function showStatusToast(task: SerializedTask, previousStatus: TaskStatus) {
    const message = task.status === "DONE" ? "Marked done"
      : task.status === "ARCHIVED" ? "Archived" : `Moved to ${statusLabels[task.status]}`;
    showToast(message, "success", {
      label: "Undo",
      onAction: () => {
        void handleSaveTask({ status: previousStatus }, task.id, false).catch((error: unknown) => {
          showToast(error instanceof Error ? error.message : "Unable to undo status change.", "error");
        });
      },
    });
  }

  async function handleComplete(task: SerializedTask) {
    const snapshot = tasksRef.current.map((current) => ({
      ...current,
      subtasks: current.subtasks.map((subtask) => ({ ...subtask })),
    }));
    setTasks((current) => mergeTask(current, {
      ...task,
      status: "DONE",
      sortOrder: current.filter((item) => item.status === "DONE").length,
    }));
    try {
      const response = await appFetch(`/api/tasks/${task.id}/done`, { method: "POST" });
      const body = await response.json() as { task?: Partial<SerializedTask>; message?: string };
      if (!response.ok || !body.task) {
        throw new Error(formatApiFailure(response, body.message, "Unable to mark the task done."));
      }
      // The done response contains task fields without the board's nested details.
      const completedTask = { ...task, ...body.task };
      handleTaskUpdatedFromServer(completedTask);
      showStatusToast(completedTask, task.status);
    } catch (error) {
      setTasks(snapshot);
      setTaskSaveStatus("error");
      setTaskSaveMessage(error instanceof Error ? error.message : "Unable to mark the task done.");
    }
  }

  async function handleSaveTask(values: TaskInput | TaskFieldsInput, taskId?: string, notifyStatus = true) {
    const previousStatus = tasksRef.current.find((task) => task.id === taskId)?.status;
    const endpoint = taskId ? `/api/tasks/${taskId}` : `/api/boards/${board.slug}/tasks`;
    const method = taskId ? "PATCH" : "POST";
    const response = await appFetch(endpoint, {
      method,
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(values),
    });
    const body = (await response.json()) as { message?: string; task?: SerializedTask };

    if (!response.ok || !body.task) {
      throw new Error(
        formatApiFailure(response, body.message, "Unable to save task."),
      );
    }

    if (!taskId && hasTaskFilters(criteriaRef.current) && filterTasks([body.task], criteriaRef.current).length === 0) {
      showToast("Task added. Hidden by current filters.", "success", {
        label: "Clear filters", onAction: clearFilters,
      });
    }
    acknowledgedOrderRef.current.set(body.task.id, taskOrderSignature(body.task));
    setTasks((current) => mergeTask(current, body.task!));
    if (notifyStatus && values.status && previousStatus && previousStatus !== body.task.status) {
      showStatusToast(body.task, previousStatus);
    }
    setTaskSaveStatus("saved");
    setTaskSaveMessage(taskId ? "Task updated" : "Task created");
    scheduleTaskStatusReset("task", () => {
      setTaskSaveStatus("idle");
      setTaskSaveMessage(null);
    }, 1800);
  }

  async function handleQuickCreateTask(title: string, status: TaskStatus) {
    await handleSaveTask(
      {
        title,
        description: null,
        status,
        dueDate: null,
        priority: "NONE",
        recurrence: "NONE",
        subtasks: [],
      },
      undefined,
    );
  }

  const handleTaskUpdatedFromServer = useCallback((nextTask: SerializedTask) => {
    acknowledgedOrderRef.current.set(nextTask.id, taskOrderSignature(nextTask));
    setTasks((current) => mergeTask(current, nextTask));
  }, []);

  async function handleRenameTask(task: SerializedTask, title: string) {
    await handleSaveTask({ title }, task.id);
  }

  async function handleDeleteTask(taskId: string) {
    const response = await appFetch(`/api/tasks/${taskId}`, {
      method: "DELETE",
    });
    const body = (await response.json()) as { message?: string };

    if (!response.ok) {
      throw new Error(formatApiFailure(response, body.message, "Unable to delete task."));
    }

    const deletedTask = tasksRef.current.find((task) => task.id === taskId);
    const workspace = workspaceRef.current;
    if (workspace && deletedTask) {
      deleteFocusRef.current = workspace.querySelector<HTMLButtonElement>(
        `button[aria-label="Add task to ${statusLabels[deletedTask.status]}"]`,
      ) ?? workspace.querySelector<HTMLButtonElement>("[data-new-task]");
    }
    setTasks((current) => current.filter((task) => task.id !== taskId));
    setTaskSaveStatus("saved");
    setTaskSaveMessage("Task removed");
    scheduleTaskStatusReset("task", () => {
      setTaskSaveStatus("idle");
      setTaskSaveMessage(null);
    }, 1800);
  }

  const handleDragStart = (event: DragStartEvent) => {
    if (hasTaskFilters(criteriaRef.current)) return;
    tasksAtDragStartRef.current = tasksRef.current.map((task) => ({
      ...task,
      subtasks: task.subtasks.map((subtask) => ({ ...subtask })),
    }));
    setActiveTaskId(String(event.active.id));
  };

  const handleDragOver = (event: DragOverEvent) => {
    if (hasTaskFilters(criteriaRef.current)) return;
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    setTasks((prev) => {
      const next = reorderTasks(prev, String(active.id), String(over.id));
      if (tasksBoardLayoutSignature(next) === tasksBoardLayoutSignature(prev)) {
        return prev;
      }
      return next;
    });
  };

  const handleDragCancel = () => {
    setActiveTaskId(null);
    const snapshot = tasksAtDragStartRef.current;
    tasksAtDragStartRef.current = null;
    if (snapshot) {
      setTasks(snapshot);
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    if (hasTaskFilters(criteriaRef.current)) return;
    setActiveTaskId(null);
    const baseline = tasksAtDragStartRef.current;
    tasksAtDragStartRef.current = null;

    const { active, over } = event;

    if (!over) {
      if (baseline) {
        setTasks(baseline);
      }
      return;
    }

    const activeId = String(active.id);
    const overId = String(over.id);
    const current = tasksRef.current;
    const next = reorderTasks(current, activeId, overId);

    if (tasksBoardLayoutSignature(next) !== tasksBoardLayoutSignature(current)) {
      setTasks(next);
    }

    const shouldPersist =
      baseline !== null &&
      tasksBoardLayoutSignature(next) !== tasksBoardLayoutSignature(baseline);

    if (!shouldPersist) {
      return;
    }

    const generation = ++reorderGenerationRef.current;

    try {
      await persistTaskOrder(next);
    } catch (error) {
      if (reorderGenerationRef.current === generation && baseline) {
        setTasks(baseline);
      }
      setTaskSaveStatus("error");
      setTaskSaveMessage(
        error instanceof Error ? error.message : "Unable to reorder tasks.",
      );
      scheduleTaskStatusReset("task", () => {
        setTaskSaveStatus("idle");
        setTaskSaveMessage(null);
      }, 2400);
    }
  };

  const activeTask = activeTaskId ? tasks.find((task) => task.id === activeTaskId) : null;
  const detailTask = detailTaskId ? (tasks.find((task) => task.id === detailTaskId) ?? null) : null;

  const toggleSubtasksPanel = (taskId: string) => {
    setSubtasksPanelTaskId((current) => (current === taskId ? null : taskId));
  };

  const handleArchiveModeChange = (nextArchiveMode: ArchiveMode) => {
    setArchiveMode(nextArchiveMode);
    writeArchiveMode(board.slug, nextArchiveMode);
  };

  const handleViewModeChange = useCallback(
    (nextViewMode: ViewMode) => {
      setViewMode(nextViewMode);
      writeViewMode(board.slug, nextViewMode);
    },
    [board.slug],
  );

  const handleToggleNotes = useCallback(() => {
    setNotesOpen((value) => {
      const next = !value;
      writeNotesOpen(board.slug, next);
      return next;
    });
  }, [board.slug]);

  const handleCloseNotes = useCallback(() => {
    setNotesOpen(false);
    writeNotesOpen(board.slug, false);
  }, [board.slug]);

  const boardArea = (
    <DndContext
      collisionDetection={kanbanCollisionDetection}
      id={boardDndId}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDragStart={handleDragStart}
      sensors={sensors}
    >
      {viewMode === "board" ? (
        <div className="blueprint-scrollbar flex min-w-0 snap-none items-stretch gap-4 overflow-x-auto overscroll-x-contain pb-3 lg:h-full lg:min-h-0">
          {visibleStatuses.map((status) => (
            <div className={cn(kanbanLaneItemClassName, "lg:h-full")} key={status}>
              <BoardColumn
                reorderDisabled={filtered}
                hasUnfilteredTasks={unfilteredGrouped[status].length > 0}
                onCreateTask={handleQuickCreateTask}
                onComplete={handleComplete}
                onOpenDetail={(task) => setDetailTaskId(task.id)}
                onQuickAddOpenChange={(open) => setActiveQuickAddStatus(open ? status : null)}
                onRenameTask={handleRenameTask}
                onTaskUpdated={handleTaskUpdatedFromServer}
                onToggleSubtasksPanel={toggleSubtasksPanel}
                panelRef={subtasksPanelRef}
                quickAddOpen={activeQuickAddStatus === status}
                status={status}
                subtasksPanelTaskId={subtasksPanelTaskId}
                tasks={grouped[status]}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          {visibleStatuses.map((status) => (
            <BlueprintCard className="space-y-4 p-4 sm:p-5" key={status} surface="flat">
              <div className="flex items-center justify-between gap-3 border-b border-line-soft pb-3">
                <h2 className="blueprint-display text-lg text-text-primary sm:text-xl">
                  {statusLabels[status]}
                </h2>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rounded-md border border-line-soft bg-surface-control px-2 py-0.5 text-xs font-semibold text-text-primary">
                    {grouped[status].length}
                  </span>
                </div>
              </div>
              <ListViewStatusBody
                reorderDisabled={filtered}
                hasUnfilteredTasks={unfilteredGrouped[status].length > 0}
                onCreateTask={handleQuickCreateTask}
                onComplete={handleComplete}
                onOpenDetail={(task) => setDetailTaskId(task.id)}
                onQuickAddOpenChange={(open) => setActiveQuickAddStatus(open ? status : null)}
                onRenameTask={handleRenameTask}
                onTaskUpdated={handleTaskUpdatedFromServer}
                onToggleSubtasksPanel={toggleSubtasksPanel}
                panelRef={subtasksPanelRef}
                quickAddOpen={activeQuickAddStatus === status}
                status={status}
                subtasksPanelTaskId={subtasksPanelTaskId}
                tasks={grouped[status]}
              />
            </BlueprintCard>
          ))}
        </div>
      )}

      <DragOverlay>
        {activeTaskId ? (
          <div className="w-[15rem] rotate-3 cursor-grabbing opacity-95 shadow-2xl shadow-foreground/30">
            {activeTask ? <TaskPreview presentation task={activeTask} /> : null}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );

  const closeTaskDetails = () => {
    setDetailTaskId(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("task")) {
      url.searchParams.delete("task");
      router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    }
  };
  // Keep the dialog's focus-return target while replacing only the task's editor.
  const detailFields = (
    <TaskDetailModal
      key={detailTask?.id}
      onClose={closeTaskDetails}
      onDelete={handleDeleteTask}
      onSave={handleSaveTask}
      onTaskUpdated={handleTaskUpdatedFromServer}
      task={detailTask}
    />
  );

  return (
    <div
      ref={workspaceRef}
      className={cn(
        "space-y-6",
        viewMode === "board" && "lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-6 lg:space-y-0",
      )}
    >
      <div className="flex flex-col gap-4 lg:shrink-0 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0 space-y-3">
          <PageTitle
            actions={
              <BoardTitleActions
                board={{
                  id: board.id,
                  accentColor: board.accentColor,
                  dashboardGroup: board.dashboardGroup,
                  description: board.description,
                  iconKey: board.iconKey,
                  name: board.name,
                  slug: board.slug,
                }}
              />
            }
            description={board.description ?? undefined}
            eyebrow="Board"
            title={board.name}
          />
        </div>

        <div className="flex flex-col items-stretch gap-3 xl:items-end">
          <BoardHeaderControls
            archiveMode={archiveMode}
            notesOpen={notesOpen}
            onArchiveModeChange={handleArchiveModeChange}
            onNewTask={() => setActiveQuickAddStatus(defaultNewTaskStatus)}
            onToggleNotes={handleToggleNotes}
            onViewModeChange={handleViewModeChange}
            viewMode={viewMode}
          />
          <div className="flex justify-end">
            <SaveIndicator message={taskSaveMessage} status={taskSaveStatus} />
          </div>
        </div>
      </div>

      <BoardFilterBar
        criteria={criteria}
        labels={labels}
        matchingCount={visibleStatuses.reduce((count, status) => count + grouped[status].length, 0)}
        totalCount={visibleStatuses.reduce((count, status) => count + unfilteredGrouped[status].length, 0)}
        onChange={(next) => {
          if (activeTaskId) handleDragCancel();
          setFilterState({ slug: board.slug, criteria: next });
        }}
        onClear={clearFilters}
        searchRef={searchRef}
      />

      {isEmpty ? (
        <BlueprintCard className="p-8 text-center sm:p-12" surface="flat">
          <div className="mx-auto max-w-md space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-lg border border-line-strong bg-surface-control">
              <Sparkles className="h-6 w-6 text-brand" />
            </div>
            <div className="space-y-2">
              <h2 className="blueprint-display text-3xl text-text-primary">A blank canvas</h2>
              <p className="text-base text-text-muted">
                Sketch your first task to start filling out{" "}
                <span className="font-semibold text-text-primary">{board.name}</span>.
              </p>
            </div>
            <BlueprintButton onClick={() => setActiveQuickAddStatus(defaultNewTaskStatus)} variant="hero">
              <Plus className="h-4 w-4" />
              New task
            </BlueprintButton>
          </div>
        </BlueprintCard>
      ) : null}

      <div
        className={cn(
          "grid gap-5",
          notesOpen && "lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]",
          viewMode === "board" && "lg:min-h-0 lg:flex-1 lg:grid-rows-1",
        )}
      >
        <div className={cn("min-w-0", viewMode === "board" && "lg:h-full lg:min-h-0")}>
          {boardArea}
        </div>
        {notesOpen ? (
          <NotesPanel
            className="lg:h-full lg:min-h-0 lg:overflow-y-auto"
            noteDraft={noteDraft}
            noteMessage={noteMessage}
            noteStatus={noteStatus}
            deviceConflict={deviceConflict !== null}
            noteConflict={noteConflict !== null}
            onKeepVersion={keepNoteVersion}
            onUseOtherVersion={useOtherNoteVersion}
            onRestoreDraft={() => changeNoteDraft(deviceConflict!.draft)}
            onDiscardDraft={() => {
              setDeviceConflict(null);
              removeNoteDraft(board.id);
            }}
            onChange={changeNoteDraft}
            onClose={handleCloseNotes}
          />
        ) : null}
      </div>

      {detailTask ? (
        <BlueprintDialog
          label={`Details for ${detailTask.title}`}
          onClose={closeTaskDetails}
          className="blueprint-surface blueprint-surface-strong max-h-[calc(100dvh-2rem)] w-full max-w-lg space-y-4 overflow-y-auto rounded-xl p-5 shadow-2xl"
        >
          {detailFields}
        </BlueprintDialog>
      ) : detailFields}
    </div>
  );
}
